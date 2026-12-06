const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { normalizeInputs, mergeInputs, bindInputs } = require('../../services/automationInputService');
const { options, resolveAuthoredSteps, validateSyntax, validateExecutableCode } = require('../../services/automationScriptService');
const { substitute } = require('../../services/automationResourcesService');
const { createProjectArchive } = require('../../services/automationProjectExport');
const { jpegFrames } = require('../../services/automationLiveCapture');

test('suite bindings combine confirmed values, overrides, secrets and explicit empty values', () => {
  const shared = [{ name: 'email', state: 'value', value: 'qa@example.test' }, { name: 'password', state: 'secret', value: 'QA_PASSWORD' }];
  const overrides = [{ name: 'email', state: 'empty' }, { name: 'unused', state: 'skip' }, { name: 'voucher', state: 'missing' }];
  const values = bindInputs(mergeInputs(shared, overrides), { 'secret:QA_PASSWORD': 'dummy-secret' });
  assert.equal(values.email, '');
  assert.equal(values.password, 'dummy-secret');
  assert.equal(Object.hasOwn(values, 'voucher'), false);
  assert.equal(Object.hasOwn(values, 'unused'), false);
  assert.equal(bindInputs(mergeInputs(shared), {}).email, 'qa@example.test');
  assert.throws(() => normalizeInputs([{ name: 'email', state: 'value', value: '' }]), /Để trống/);
});

test('all three compilers emit authenticated role switches and validated browser actions', async () => {
  const targetUrl = 'https://example.test/';
  const testCase = { title: 'Submit and review', targetUrl, testSteps: [{ stepNumber: 1 }, { stepNumber: 2 }], preparation: { role: 'guest', extraRoles: ['Admin'], inputMode: 'confirmed' } };
  const authored = [
    { sourceStep: 1, action: 'fill', selector: '#email', value: '$email' },
    { sourceStep: 1, action: 'fill', selector: '#optional', inputState: 'empty' },
    { sourceStep: 1, action: 'click', selector: '#submit' },
    { sourceStep: 2, action: 'session', value: 'Admin' },
    { sourceStep: 2, action: 'assertText', selector: '#result', value: 'Submitted' },
  ];
  const steps = resolveAuthoredSteps(authored, testCase, targetUrl);
  assert.equal(steps[1].value, '');
  assert.throws(() => resolveAuthoredSteps([{ ...authored[0], value: 'AI guess' }, ...authored.slice(1)], testCase, targetUrl), /tham chiếu/);
  for (const [engine, session] of [['Playwright', 'browser.newContext'], ['Selenium', 'driver = await createDriver()'], ['Cypress', 'cy.session']]) {
    const code = options[engine].compile({ ...testCase, testSteps: steps });
    assert(code.includes(session), engine);
    assert(code.includes('ETMS_BROWSER_LOGIN_1'), engine);
    assert.deepEqual(await validateSyntax({ code, engine }), [], engine);
    assert.deepEqual(validateExecutableCode(code), [], engine);
    assert.throws(() => substitute(code, {}, engine), /email/);
    assert(substitute(code, { email: 'qa@example.test' }, engine).includes('qa@example.test'));
  }
});

test('missing values remain draft placeholders and cannot bind during a run', () => {
  const targetUrl = 'https://example.test/';
  const prepared = { title: 'Complete form', targetUrl, testSteps: [{ stepNumber: 1 }], preparation: { inputMode: 'confirmed' } };
  const steps = resolveAuthoredSteps([{ sourceStep: 1, action: 'fill', selector: '#email' }, { sourceStep: 1, action: 'assertVisible', selector: '#saved' }], prepared, targetUrl);
  const code = options.Playwright.compile({ ...prepared, testSteps: steps });
  assert.match(code, /REQUIRED_INPUT_1/);
  assert.throws(() => substitute(code, {}, 'Playwright'), /REQUIRED_INPUT_1/);
});

test('project ZIP tracks multiple cases and exposes only references to secrets', async () => {
  for (const engine of ['Playwright', 'Selenium', 'Cypress']) {
    const scripts = ['a', 'b'].map((id) => ({
      _id: id, engine, revision: 4, status: 'Validated',
      testCase: { _id: id, testCaseId: 'TC-' + id, title: 'Case ' + id },
      preparation: { inputs: [{ name: 'email', state: 'value', value: 'qa@example.test' }, { name: 'password', state: 'secret', value: 'STAGING_PASSWORD' }] },
      code: 'fill("$email"); fill("$password"); fill("$secret:TOKEN");',
    }));
    const zip = await JSZip.loadAsync(await createProjectArchive({ suite: { _id: 'suite', name: 'Login' }, scripts }));
    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    assert.equal(manifest.tests.length, 2);
    assert.equal(manifest.tests[0].testCaseId, 'TC-a');
    assert.equal(manifest.tests[1].revision, 4);
    if (engine !== 'Selenium') assert.equal(manifest.tests[0].file, manifest.tests[1].file);
    assert(zip.file('runtime.cjs'));
    assert.match(await zip.file('.env.example').async('string'), /STAGING_PASSWORD=/);
    assert.doesNotMatch(await zip.file('inputs.json').async('string'), /STAGING_PASSWORD/);
    assert.match(await zip.file(manifest.tests[0].file).async('string'), /readInput/);
  }
});

test('capture reassembles JPEG frames across Docker stream chunks', () => {
  const observed = [];
  const accept = jpegFrames((value) => observed.push([...value]));
  for (const bytes of [[0, 255], [216, 44, 255], [217, 255, 216, 99], [255, 217]]) accept(Buffer.from(bytes));
  assert.deepEqual(observed, [[255, 216, 44, 255, 217], [255, 216, 99, 255, 217]]);
});

test('Board creates Manual and Automation Test Runs directly with approved plan and bound script', async (context) => {
  const mongoose = require('mongoose');
  const models = require('../../models');
  const access = require('../../services/projectAccessService');
  const activity = require('../../services/projectActivityService');
  context.mock.method(access, 'assertProjectAccess', async () => ({}));
  context.mock.method(activity, 'recordProjectActivity', async () => {});
  const { createPlanFromBoard } = require('../../controllers/boardController');
  const createdPlans = [];
  const executions = [];
  const stamp = new Date();
  const testEnvironment = '601eda492e3a0d1042cfe8ab';
  const item = { _id: 'item', reviewState: 'Approved', testCase: { _id: 'case', title: 'Submit', status: 'Approved', updatedAt: stamp } };
  const chained = { select() { return this; }, sort() { return this; }, async lean() { return [{ _id: 'script', engine: 'Playwright', testCase: 'case', status: 'Approved', sourceCaseUpdatedAt: stamp }]; } };
  context.mock.method(models.BoardItem, 'find', () => ({ populate: async () => [item] }));
  context.mock.method(models.AutomationScript, 'find', () => chained);
  context.mock.method(models.TestEnvironment, 'findOne', async () => ({ _id: testEnvironment, name: 'Staging' }));
  context.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (save) => save(), endSession: async () => {} }));
  context.mock.method(models.TestPlan, 'create', async ([data]) => { createdPlans.push(data); return [{ _id: 'plan', ...data }]; });
  context.mock.method(models.TestRun, 'create', async ([data]) => [{ _id: 'run', ...data }]);
  context.mock.method(models.TestExecution, 'insertMany', async (rows) => executions.push(...rows));
  context.mock.method(models.BoardItem, 'updateMany', async () => ({ matchedCount: 1 }));
  for (const executionMode of ['Manual', 'Automation']) {
    const req = { user: { _id: 'tester' }, body: { project: 'project', boardItemIds: ['item'], runName: 'Named test run', executionMode, ...(executionMode === 'Automation' && { testEnvironment }) } };
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await createPlanFromBoard(req, res);
    assert.equal(res.code, 201);
    assert.equal(res.body.data.run.name, 'Named test run');
    assert.equal(res.body.data.run.executionMode, executionMode);
  }
  assert(createdPlans.every((plan) => plan.approvalStatus === 'Approved'));
  assert.deepEqual(executions.map((item) => [item.executionMode, item.automationScript]), [['Manual', null], ['Automation', 'script']]);
  await assert.rejects(createPlanFromBoard({ user: {}, body: { project: 'project', boardItemIds: ['item'], executionMode: 'Mixed' } }, {}), /Manual hoặc Automation/);
});
