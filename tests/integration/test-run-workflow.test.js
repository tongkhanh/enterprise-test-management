const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const Docker = require('dockerode');
const Modem = require('docker-modem');

const testUri = process.env.TEST_MONGODB_URI;

test('a Test Run records manual results and runs the reviewed script while retaining QA overrides', { skip: !testUri, timeout: 90000 }, async (t) => {
  const uri = new URL(testUri);
  assert.match(uri.pathname, /^\/etms_test(?:_[a-z0-9-]+)?$/);
  uri.pathname = `/etms_test_${new mongoose.Types.ObjectId()}`;
  process.env.MONGODB_URI = uri.toString();
  process.env.JWT_SECRET = 'test-run-workflow-only';
  process.env.REDIS_URL = '';

  const ai = require('../../services/aiService');
  const analyzer = require('../../services/webAnalyzerService');
  const queue = require('../../services/queueService');
  const url = 'https://example.test/login';
  const { sanitizeRecording } = require('../../manual-browser/codegen');
  const recording = sanitizeRecording(`import { test, expect } from '@playwright/test';
test('recording', async ({ page }) => {
  await page.goto('${url}');
  await page.locator('#password').fill('synthetic-recording-password');
  await page.getByRole('button', { name: 'Login' }).click();
});`, url);
  const brokerCalls = [];
  t.mock.method(require('../../manual-browser/urlPolicy'), 'validateBrowserUrl', async () => new URL(url));
  t.mock.method(require('../../services/manualBrowserService'), 'requestBrowser', async (identity, method, path, body) => {
    brokerCalls.push({ identity, method, path, body });
    return Response.json(path === '/recording' ? { code: recording } : { status: 'Ready' });
  });
  let aiConfigured = false;
  const severitySuggestion = { classification: 'ProductBug', rootCause: '', severity: 'Major', severityReason: 'Users relying on alternate login cannot sign in.' };
  let draftSteps = [
    { action: 'click', sourceStep: 1, control: 0 },
    { action: 'assertText', sourceStep: 1, control: 1, value: 'Alternate login' },
  ];
  let pageInputs = [];
  t.mock.method(ai, 'isAiConfigured', () => aiConfigured);
  t.mock.method(ai, 'isEmbeddingConfigured', () => false);
  t.mock.method(ai, 'complete', async ({ prompt }) => {
    if (prompt.startsWith('Trả JSON {"findings"')) {
      assert.match(prompt, /getByRole/);
      assert.doesNotMatch(prompt, /synthetic-recording-password|CODEGEN_INPUT_1/);
      return { text: JSON.stringify({ findings: [{ stepNumber: 3, kind: 'MissingAssertion', detail: 'Kiểm tra thông báo lỗi.' }] }) };
    }
    return { text: JSON.stringify(prompt.includes('severityReason') ? severitySuggestion : { steps: draftSteps }) };
  });
  t.mock.method(analyzer, 'analyzeWebPage', async () => ({
    finalUrl: url, page: { inputs: pageInputs, buttons: [{ text: 'Alternate login', locator: { strategy: 'role', role: 'button', name: 'Alternate login' } }], links: [] },
  }));
  t.mock.method(queue, 'enqueueAutomationRun', async () => ({ id: 'integration-job' }));
  t.mock.method(Docker.prototype, 'pull', async () => ({}));
  t.mock.method(Docker.prototype, 'getImage', () => ({ inspect: async () => ({}) }));
  t.mock.method(Modem.prototype, 'followProgress', (_stream, done) => done());
  t.mock.method(Docker.prototype, 'createContainer', async (options) => {
    const directory = options.HostConfig.Binds[0].slice(0, -'/workspace'.length - 1);
    const scriptName = options.Env.find((value) => value.startsWith('SCRIPT_FILE=')).slice('SCRIPT_FILE='.length);
    const code = await fs.readFile(path.join(directory, scriptName), 'utf8');
    assert.match(code, /Alternate login completed/);
    return {
      start: async () => {},
      wait: async () => { await fs.mkdir(path.join(directory, '.etms-live'), { recursive: true }); await fs.writeFile(path.join(directory, '.etms-live/state.json'), JSON.stringify({ status: 'Failed' })); return { StatusCode: 1 }; },
      logs: async () => Buffer.from('Expected alternate login confirmation was absent'),
      remove: async () => {},
    };
  });
  process.env.RUNNER_STORAGE_VOLUME = '';
  const { app } = require('../../server');
  const m = require('../../models');
  const { executeWithRetries } = require('../../services/multiEngineRunnerService');
  await mongoose.connect(uri.toString());
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  let automationRunId;
  try {
    const role = await m.Role.create({ name: 'User', permissions: ['*'] });
    const owner = await m.User.create({ fullName: 'Test Owner', email: 'owner@example.test', passwordHash: 'unused', role: role._id });
    const workspace = await m.Workspace.create({ name: 'Test Workspace', slug: 'test-workflow', owner: owner._id });
    const project = await m.Project.create({ name: 'Test Project', key: 'WORKFLOW', workspace: workspace._id, lead: owner._id });
    const session = await m.UserSession.create({ user: owner._id, token: 'workflow-test', ipAddress: '127.0.0.1', expiresAt: new Date(Date.now() + 600000) });
    const token = jwt.sign({ id: owner._id, sessionId: session._id }, process.env.JWT_SECRET);
    const tester = await m.User.create({ fullName: 'Tester', email: 'tester@example.test', passwordHash: 'unused', role: role._id });
    await m.WorkspaceMembership.create({ workspace: workspace._id, user: tester._id, role: 'Tester' });
    const testerSession = await m.UserSession.create({ user: tester._id, token: 'tester-workflow', ipAddress: '127.0.0.1', expiresAt: new Date(Date.now() + 600000) });
    const testerToken = jwt.sign({ id: tester._id, sessionId: testerSession._id }, process.env.JWT_SECRET);
    const request = async (route, method = 'GET', body, status = 200, requestToken = token) => {
      const response = await fetch(base + route, { method, headers: { Authorization: `Bearer ${requestToken}`, 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
      const json = await response.json();
      assert.equal(response.status, status, JSON.stringify(json));
      return json.data;
    };
    // Document drafts persist before there is any runtime Environment.
    const draftProfile = await m.SystemProfile.create({ project: project._id, name: 'Document scope', mode: 'SystemProfile', createdBy: owner._id });
    const story = await m.UserStory.create({ project: project._id, title: 'Login', description: 'Login to Products', approvalStatus: 'Approved', acceptanceCriteria: [{ criteria: 'Given login When valid Then Products' }], e2e: { systemProfile: draftProfile._id }, createdBy: owner._id });
    draftProfile.workflow.testBasisSelection = { requirements: [], useCases: [], userStories: [story._id], scopeSummary: 'Login', confirmed: true, confirmedBy: owner._id, confirmedAt: new Date() };
    await draftProfile.save();
    const feature = await request('/test-plans', 'POST', { project: project._id, systemProfile: draftProfile._id, userStories: [story._id], kind: 'TestPlan', name: 'Saved Feature draft', approvalStatus: 'Draft' }, 201);
    assert.equal(feature.approvalStatus, 'Draft');
    assert.equal((await m.TestPlan.findById(feature._id)).name, 'Saved Feature draft');
    await request(`/test-plans/${feature._id}`, 'PATCH', { name: 'Corrected draft', testData: 'Public test data', approvalStatus: 'Draft' });
    assert.equal((await m.TestPlan.findById(feature._id)).testData, 'Public test data');
    await request(`/test-plans/${feature._id}`, 'PATCH', { approvalStatus: 'PendingApproval' }, 400);
    await request(`/test-plans/${feature._id}`, 'PATCH', { approvalStatus: 'Approved' }, 400);
    const submitted = await request(`/test-plans/${feature._id}`, 'PATCH', { scope: 'Login', objectives: ['Products'], testStrategy: 'Functional', entryCriteria: ['Approved story'], exitCriteria: ['Results recorded'], testLevels: ['System'], testTypes: ['Functional'], coverageTargets: ['Acceptance Criteria'], environment: 'Select runtime before execution', approvalStatus: 'PendingApproval' });
    assert.equal(submitted.approvalStatus, 'PendingApproval');
    assert.equal(await m.TestPlan.countDocuments({ systemProfile: draftProfile._id }), 1);
    const environment = await m.TestEnvironment.create({ project: project._id, name: 'Test staging', targetUrl: url, status: 'Ready', autoAnalyze: false, createdBy: owner._id });
    const profile = await m.SystemProfile.create({ project: project._id, name: 'Login', mode: 'SystemProfile', environment: environment._id, createdBy: owner._id });
    const suite = await m.TestSuite.create({ project: project._id, name: 'Login Suite', createdBy: owner._id });
    const functionalGroup = 'Alternate authentication';
    const testCase = await m.TestCase.create({ title: 'Alternate login', functionalGroup, type: 'Automated', status: 'Approved', testSuite: suite._id, createdBy: owner._id, e2e: { systemProfile: profile._id }, testSteps: [{ stepNumber: 1, action: 'Choose alternate login', expectedResult: 'Alternate login completed', automationAction: 'manual' }] });
    const exportResponse = await fetch(base + '/test-cases/export', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ testCaseIds: [testCase._id] }) });
    assert.equal(exportResponse.status, 200);
    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await exportResponse.arrayBuffer()));
    const exportedCases = workbook.getWorksheet(functionalGroup);
    assert.ok(exportedCases, 'The workbook should group the exported case by its functional group.');
    const storedTestCase = await m.TestCase.findById(testCase._id);
    assert.match(String(exportedCases.getCell('A2').value), /^TC-/);
    assert.ok(workbook.getWorksheet('Summary & Coverage'));
    assert.ok(!storedTestCase.targetUrl);
    const plan = await m.TestPlan.create({ name: 'Execution Plan', project: project._id, kind: 'ExecutionPlan', approvalStatus: 'Approved', createdBy: owner._id, testCases: [testCase._id] });
    const manual = await request('/test-runs', 'POST', { testPlan: plan._id, name: 'Manual run' }, 201);
    const auto = await request('/test-runs', 'POST', { testPlan: plan._id, name: 'Auto run', executionMode: 'Automation' }, 201);
    const manualDetail = await request(`/test-runs/${manual._id}`);
    const manualExecution = manualDetail.executions[0];
    assert.equal(manualExecution.runtimeUrl, url);
    await request(`/test-executions/${manualExecution._id}`, 'PATCH', { result: 'Failed', actualResult: 'Alternate login missing' });
    assert.equal((await request(`/test-runs/${manual._id}`)).executions[0].actualResult, 'Alternate login missing');
    aiConfigured = true;
    const triagePath = `/test-executions/${manualExecution._id}`;
    const suggested = await request(`${triagePath}/root-cause/analyze`, 'POST', {});
    assert.equal(suggested.severity, 'Major');
    assert.equal(suggested.rootCause, '');
    assert.equal(suggested.severityReason, severitySuggestion.severityReason);
    const pendingTriage = (await request(`/test-runs/${manual._id}`)).executions[0].triage;
    assert.equal(pendingTriage.severity, undefined, 'AI cannot set the QA severity');
    const confirmed = await request(`${triagePath}/triage`, 'PATCH', { ...severitySuggestion, severity: 'Minor', aiDecision: 'Edited' });
    assert.equal(confirmed.severity, 'Minor');
    assert.equal((await request(`${triagePath}/bug-draft`)).severity, 'Minor');
    aiConfigured = false;
    const { bug } = await request('/bugs', 'POST', { project: project._id, testExecution: manualExecution._id, title: 'Missing confirmation', description: 'No login confirmation', severity: 'Major', priority: 'Medium' }, 201);
    assert.equal(String((await m.TestExecution.findById(manualExecution._id)).bugReported), bug._id);
    assert.equal((await m.TestRun.findById(manual._id)).failedCount, 1);

    const execution = (await request(`/test-runs/${auto._id}`)).executions[0];
    await request('/automation-scripts', 'POST', { testCase: testCase._id, engine: 'Playwright' }, 422);
    aiConfigured = true;
    const generated = await request('/automation-scripts', 'POST', { testCase: testCase._id, engine: 'Playwright' }, 201);
    assert.match(generated.code, /getByRole\("button"/);
    assert.doesNotMatch(generated.code, /TODO manual/);
    assert.equal((await m.TestCase.findById(testCase._id)).testSteps[0].automationAction, 'manual');
    const blockedReadiness = await request(`/test-executions/${execution._id}/automation-preflight?scriptId=${generated._id}`);
    assert.equal(blockedReadiness.ready, false);
    assert.equal(blockedReadiness.checks.find((item) => item.name === 'Script').ready, false);
    await request(`/test-executions/${execution._id}/auto`, 'POST', { scriptId: generated._id }, 409);
    const code = generated.code.replace('toContainText("Alternate login")', 'toContainText("Alternate login completed")');
    const validated = await request(`/automation-scripts/${generated._id}/validate`, 'POST', { code });
    assert.equal(validated.status, 'Validated');
    const approveAfterTrial = async (id) => {
      await request(`/automation-scripts/${id}/review`, 'PATCH', { status: 'Approved' }, 409);
      const trial = await request(`/automation-scripts/${id}/trial`, 'POST', {}, 202);
      assert.equal(trial.trial, true);
      assert.equal(trial.environment, String(environment._id));
      // The mocked queue does not start a worker. Record the successful trial result.
      await m.AutomationRun.updateOne({ _id: trial._id }, { status: 'Passed', completedAt: new Date() });
      const queue = await request('/approval-inbox/script/submit', 'POST', { ids: [id, id] }, 200, testerToken);
      assert.equal(queue.summary.succeeded, 1);
      const item = (await request('/approval-inbox/items')).find(entry => entry.type === 'script' && entry._id === id);
      assert.equal(item.status, 'Pending');
      assert.equal(item.canDecide, true);
      const submitted = (await request('/approval-inbox/items', 'GET', undefined, 200, testerToken)).find(entry => entry._id === id);
      assert.equal(submitted.submitted, true);
      assert.equal(submitted.canDecide, false);
      await request(`/automation-scripts/${id}/review`, 'PATCH', { status: 'Approved', approvalVersion: item.version }, 403, testerToken);
      await request(`/automation-scripts/${id}/review`, 'PATCH', { status: 'Approved', approvalVersion: '2020-01-01' }, 409);
      await request(`/automation-scripts/${id}/review`, 'PATCH', { status: 'Approved', approvalVersion: item.version });
    };
    await approveAfterTrial(generated._id);
    const runBeforeExecution = await request(`/test-runs/${auto._id}`);
    assert.equal(runBeforeExecution.scripts.find((script) => script._id === generated._id)?.status, 'Approved');
    assert.equal((await request(`/test-executions/${execution._id}/automation-preflight?scriptId=${generated._id}`)).ready, true);
    const queued = await request(`/test-executions/${execution._id}/auto`, 'POST', { scriptId: generated._id }, 202);
    automationRunId = queued._id;
    await request(`/test-executions/${execution._id}/auto`, 'POST', { scriptId: generated._id }, 409);
    await request(`/test-executions/${execution._id}`, 'PATCH', { result: 'Passed', actualResult: 'Premature verdict' }, 409);
    await executeWithRetries(automationRunId);
    const pendingQa = await m.TestExecution.findById(execution._id);
    assert.equal(pendingQa.qaReviewedAt, null, 'runner outcomes are not QA confirmations');
    const bugDraft = await request(`/test-executions/${execution._id}/bug-draft`);
    assert.ok(bugDraft.attachments.some((item) => item.fileUrl.startsWith('/api/v1/execution-artifacts/')));
    await request(`/test-executions/${execution._id}`, 'PATCH', { result: 'Passed', actualResult: 'QA verified alternate login' });
    const detail = await request(`/test-runs/${auto._id}`);
    assert.equal(detail.run.passedCount, 1);
    assert.equal(detail.executions[0].qaVerdict, 'Passed');
    assert.equal(detail.executions[0].actualResult, 'QA verified alternate login');
    assert.equal(detail.executions[0].result, 'Passed');
    assert.equal(detail.executions[0].automationRun.status, 'Failed');
    assert.equal(detail.automationJobs[0].status, 'Failed');
    assert.ok(detail.automationJobs[0].artifacts.Log[0].url);
    const readiness = await request(`/test-executions/${execution._id}/automation-preflight?scriptId=${generated._id}`);
    assert.equal(readiness.history[0]._id, automationRunId);
    const monitored = await fetch(`${base}/test-executions/${execution._id}/automation-live`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(monitored.status, 200);
    assert.match(await monitored.text(), /"status":"Failed"/);
    assert.equal((await request(`/automation-runs/${automationRunId}`)).progress, 100, 'a finished Automation Lab job must not show 0%');
    const standalone = await m.AutomationRun.create({ project: project._id, testCase: testCase._id, script: generated._id, profile: queued.profile, environment: environment._id, engine: 'Playwright', status: 'Passed', attempt: 1, requestedBy: owner._id });
    const standalonePath = path.resolve('storage/multi-engine', String(standalone._id), 'attempt-1/.etms-live');
    try {
      await fs.mkdir(standalonePath, { recursive: true });
      await fs.writeFile(path.join(standalonePath, 'state.json'), JSON.stringify({ status: 'Passed', assertions: [{ number: 1, status: 'Passed' }] }));
      await fs.writeFile(path.join(standalonePath, 'frame.jpg'), Buffer.from([255, 216, 255, 217]));
      const labStream = await fetch(`${base}/automation-runs/${standalone._id}/live`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(labStream.status, 200);
      const events = await labStream.text();
      assert.match(events, /"percent":100/); assert.match(events, /event: frame/);
      assert.equal((await fetch(`${base}/automation-runs/${standalone._id}/live`)).status, 401);
      const otherProject = await m.Project.create({ name: 'Other private project', key: 'OTHER', workspace: new mongoose.Types.ObjectId(), lead: new mongoose.Types.ObjectId() });
      await m.AutomationRun.updateOne({ _id: standalone._id }, { project: otherProject._id });
      await request(`/automation-runs/${standalone._id}/live`, 'GET', undefined, 403);
    } finally {
      const cleanupRoot = path.resolve('storage/multi-engine');
      const cleanupPath = path.resolve(cleanupRoot, String(standalone._id));
      if (path.dirname(cleanupPath) === cleanupRoot) await fs.rm(cleanupPath, { recursive: true, force: true });
    }
    await m.AutomationRun.updateOne({ _id: automationRunId }, { status: 'Passed', attempt: 2 });
    const historical = await fetch(`${base}/test-executions/${execution._id}/automation-live?attempt=1`, { headers: { Authorization: `Bearer ${token}` } });
    assert.match(await historical.text(), /"status":"Failed"/, 'an older attempt must retain its own outcome instead of inheriting the latest retry');
    await m.AutomationRun.updateOne({ _id: automationRunId }, { status: 'Failed', attempt: 1 });
    await request(`/test-executions/${manualExecution._id}/automation-live?run=${automationRunId}`, 'GET', undefined, 404);
    const reported = await request('/bugs', 'POST', { project: project._id, testExecution: execution._id, title: 'Runner discrepancy', description: 'Runner did not see the confirmation', severity: 'Minor', priority: 'Low' }, 201);
    assert.equal(reported.bug.automationResult, detail.automationJobs[0]._id);
    const replacement = await request('/automation-scripts', 'POST', { testCase: testCase._id, engine: 'Playwright' }, 201);
    await request(`/test-executions/${execution._id}/auto`, 'POST', { scriptId: replacement._id }, 409);
    await request(`/automation-scripts/${replacement._id}/validate`, 'POST', { code });
    await approveAfterTrial(replacement._id);
    const retest = await request(`/test-executions/${execution._id}/auto`, 'POST', { scriptId: replacement._id }, 202);
    assert.notEqual(retest._id, automationRunId);
    const awaitingRetest = await m.TestExecution.findById(execution._id);
    assert.equal(awaitingRetest.qaVerdict, null);
    assert.equal(awaitingRetest.qaReviewedAt, null);
    assert.equal(awaitingRetest.triage, null);
    assert.equal(awaitingRetest.qaReviews.length, 1, 'new attempts retain prior QA review history');
    assert.equal(String((await m.TestExecution.findById(execution._id)).automationScript), replacement._id);
    assert.equal((await m.AutomationRun.findById(automationRunId)).status, 'Failed', 'Retest must preserve the prior attempt and outcome');

    const negative = await m.TestCase.create({
      title: 'Incorrect password', type: 'Automated', status: 'Approved', testSuite: suite._id, createdBy: owner._id,
      e2e: { systemProfile: profile._id },
      testSteps: [
        { stepNumber: 1, action: 'Enter username', expectedResult: 'Username entered', automationAction: 'fill', value: 'standard_user' },
        { stepNumber: 2, action: 'Enter wrong password', expectedResult: 'Password entered', automationAction: 'fill', value: 'wrong_password' },
        { stepNumber: 3, action: 'Click Login and check the error', expectedResult: 'Incorrect credentials', automationAction: 'assertText', value: 'Incorrect credentials' },
      ],
    });
    pageInputs = [
      { type: 'text', label: 'Username', locator: { strategy: 'css', value: '#user-name' } },
      { type: 'password', label: 'Password', locator: { strategy: 'css', value: '#password' } },
    ];
    draftSteps = [
      { action: 'fill', sourceStep: 1, control: 0, value: 'standard_user' },
      { action: 'fill', sourceStep: 2, control: 1, value: 'wrong_password' },
      { action: 'click', sourceStep: 3, control: 2 },
      { action: 'assertText', sourceStep: 3, control: 3, value: 'Incorrect credentials' },
    ];
    const repaired = await request('/automation-scripts', 'POST', { testCase: negative._id, engine: 'Playwright' }, 201);
    assert.equal(repaired.status, 'Validated');
    assert.match(repaired.code, /locator\("#user-name"\)\.fill\("standard_user"\)/);
    assert.match(repaired.code, /locator\("#password"\)\.fill\("wrong_password"\)/);
    assert.ok(repaired.code.indexOf('.click()') < repaired.code.indexOf('.toContainText('));
    assert.doesNotMatch(repaired.code, /TODO|locator\("body"\)\.fill/);
    assert.equal((await request(`/automation-scripts/${repaired._id}/validate`, 'POST', { code: repaired.code })).status, 'Validated');
    const unchanged = await m.TestCase.findById(negative._id);
    assert.equal(unchanged.status, 'Approved');
    assert.equal(unchanged.testSteps[0].locator, null);
    const recordingPath = `/automation-recordings/${negative._id}/${environment._id}/${require('node:crypto').randomUUID()}`;
    await request(recordingPath, 'POST', {}, 201);
    assert.deepEqual(brokerCalls.at(-1).body, { targetUrl: url, recording: true });
    await request(recordingPath + '/input', 'POST', { events: [{ type: 'text', text: 'synthetic-fixture' }] });
    assert.equal(brokerCalls.at(-1).path, '/input');
    const draft = await request(recordingPath + '/finish', 'POST', {}, 201);
    assert.equal(draft.status, 'Generated');
    assert.match(draft.code, /synthetic-recording-password/);
    assert.doesNotMatch(draft.code, /CODEGEN_INPUT/);
    assert.equal(draft.revision, repaired.revision + 1);
    assert.equal((await request(recordingPath + '/finish', 'POST', {}))._id, draft._id);
    const review = await request(`/automation-scripts/${draft._id}/review-coverage`, 'POST', {});
    assert.equal(review.findings[0].kind, 'MissingAssertion');
    assert.equal((await m.AutomationScript.findById(draft._id)).code, draft.code);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (/^[a-f0-9]{24}$/.test(automationRunId || '')) {
      const root = path.resolve(__dirname, '../../storage/multi-engine');
      const directory = path.resolve(root, automationRunId);
      if (path.dirname(directory) === root) await fs.rm(directory, { recursive: true, force: true });
    }
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
