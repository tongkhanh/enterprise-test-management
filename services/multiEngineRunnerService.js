const path = require('node:path');
const { browserLoginVariables, usesNativeLogin } = require('./automationBrowserLogin');
const { setTimeout: wait } = require('node:timers/promises');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const Docker = require('dockerode');
const { AutomationRun, AutomationScript, AutomationProfile, AutomationResult, TestEnvironment, TestExecution, TestRun, EnvironmentSecret } = require('../models');
const { AppError } = require('../utils/http');
const { normalizeEvidence } = require('./evidenceNormalizerService');
const resources = require('./automationResourcesService');
const { SESSION, ADMIN_EMAIL, ADMIN_PASSWORD, isOriginalFoodRushUrl, usesFoodRushAdminSession, foodRushSessionVariables, loginFoodRushAdmin } = require('./foodRushDashboardScript');
const { isScriptCurrent } = require('./automationScriptService');
const { recalculateRun } = require('./testRunProgressService');
const { Dataset, Fixture } = require('../models/execution-automation/AutomationResources');
const docker = new Docker(process.env.DOCKER_HOST ? { host: process.env.DOCKER_HOST } : undefined);
const root = path.resolve(path.join(__dirname, '..', 'storage', 'multi-engine'));
const legacyPlaywright = { image: 'mcr.microsoft.com/playwright:v1.55.0-noble', command: ['sh', '-lc', 'cd /workspace && npm init -y >/dev/null 2>&1 && npm i @playwright/test@1.55.0 >/dev/null 2>&1 && npx playwright test "$SCRIPT_FILE" --reporter=line'] };
const defaults = {
  Playwright: { image: 'etms-playwright-runner:local', command: ['sh', '-lc', 'cd /workspace && ln -s /app/node_modules node_modules && node /app/node_modules/@playwright/test/cli.js test "$SCRIPT_FILE"'] },
  Cypress: { image: 'cypress/included:13.15.0', command: ['sh', '-lc', 'cd /workspace && cypress run --spec "$SCRIPT_FILE" --browser chrome'] },
  Selenium: { image: 'node:22-bookworm', command: ['sh', '-lc', 'cd /workspace && npm init -y >/dev/null 2>&1 && npm i selenium-webdriver >/dev/null 2>&1 && node "$SCRIPT_FILE"'] },
  WebdriverIO: { image: 'node:22-bookworm', command: ['sh', '-lc', 'cd /workspace && npm init -y >/dev/null 2>&1 && npm i webdriverio >/dev/null 2>&1 && node "$SCRIPT_FILE"'] },
  RobotFramework: { image: 'python:3.12-slim', command: ['sh', '-lc', 'pip install --disable-pip-version-check robotframework robotframework-seleniumlibrary >/dev/null 2>&1 && robot --outputdir /workspace/results "$SCRIPT_FILE"'] },
};
const adapters = Object.fromEntries(Object.keys(defaults).map((engine) => [engine, {
  prepare: async ({ directory, script }) => fs.writeFile(path.join(directory, script.filename), script.code, 'utf8'),
  validate: ({ profile }) => { if (!profile.image || !profile.command?.length) throw new AppError(`Profile ${engine} thiếu image/command.`, 422); },
  collectArtifacts: async () => [], cleanup: async () => {},
}]));

async function ensureDefaultProfile({ project, engine, userId }) {
  let profile = await AutomationProfile.findOne({ project, engine, isDefault: true });
  if (!profile) profile = await AutomationProfile.create({ project, engine, name: `${engine} default`, ...defaults[engine], isDefault: true, createdBy: userId });
  else if (engine === 'Playwright' && profile.image === legacyPlaywright.image && JSON.stringify(profile.command) === JSON.stringify(legacyPlaywright.command)) {
    // Upgrade only our exact legacy default. Custom runner profiles keep their behavior.
    profile.image = defaults.Playwright.image; profile.command = defaults.Playwright.command; await profile.save();
  }
  return profile;
}

async function ensureLivePlaywrightProfile({ project, userId }) {
  const name = 'Playwright live view';
  let profile = await AutomationProfile.findOne({ project, engine: 'Playwright', name });
  if (!profile) {
    profile = await AutomationProfile.create({
      project,
      engine: 'Playwright',
      name,
      ...defaults.Playwright,
      isDefault: false,
      createdBy: userId,
    });
  } else if (profile.image !== defaults.Playwright.image || JSON.stringify(profile.command) !== JSON.stringify(defaults.Playwright.command)) {
    // This profile is owned by ETMS and must keep the command that enables
    // the live reporter. User-created/default profiles remain untouched.
    profile.image = defaults.Playwright.image;
    profile.command = defaults.Playwright.command;
    await profile.save();
  }
  return profile;
}
const codeHash = (script) => createHash('sha256').update(script.code).digest('hex');
const activeStatuses = ['Queued', 'Preparing', 'Running', 'Collecting'];

async function lockEnvironmentForFixture(run) {
  if (!run.fixture) return null;
  const { connection } = require('./queueService');
  if (!connection) throw new AppError('Runner cần Redis để tránh thay đổi dữ liệu đồng thời.', 503);
  const key = `etms:automation:fixture:${run.environment}`;
  const token = require('node:crypto').randomUUID();
  const deadline = Date.now() + 20 * 60 * 1000;
  while (Date.now() < deadline) {
    if (await AutomationRun.exists({ _id: run._id, status: 'Cancelled' })) throw new AppError('Lượt chạy đã hủy.', 499);
    if (await connection.set(key, token, 'PX', 30 * 60 * 1000, 'NX')) {
      return () => connection.eval("if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) end return 0", 1, key, token);
    }
    await wait(2000);
  }
  throw new AppError('Environment đang bận chuẩn bị dữ liệu cho lượt khác.', 409);
}

async function syncTestExecution(run, result) {
  if (!run.testExecution) return;
  const execution = await TestExecution.findOne({ _id: run.testExecution, automationRun: run._id }).select('testRun');
  if (!execution) return;
  const timing = run.result ? await AutomationResult.findById(run.result).select('duration').lean() : null;
  await TestExecution.updateOne({ _id: execution._id, automationRun: run._id, qaVerdict: null }, {
    result, executedAt: new Date(), executedBy: run.requestedBy, ...(timing ? { duration: Math.round(timing.duration / 60) / 1000 } : {}),
  });
  await recalculateRun(execution.testRun);
}

async function createAutomationRun({ scriptId, environmentId, profileId, userId, dataset, fixture, matrix, dataRow = 0, groupId, schedule, triggeredBy = 'Manual', execution, preferLive = false, executionTarget = 'Docker', trial = false }) {
  if (executionTarget !== 'Docker') throw new AppError('Automation chỉ chạy trên web.', 400);
  const script = await AutomationScript.findById(scriptId); if (!script) throw new AppError('Automation Script không tồn tại.', 404);
  if (script.archivedAt) throw new AppError('Automation Script đã được lưu trữ.', 409);
  if (script.status !== (trial ? 'Validated' : 'Approved')) {
    throw new AppError(trial ? 'Lưu & Validate revision trước khi chạy thử.' : 'Automation Script phải được QA Manager duyệt trước khi chạy.', 409);
  }
  const environment = await TestEnvironment.findById(environmentId); if (!environment || environment.status !== 'Ready') throw new AppError('Test Environment phải ở trạng thái Ready.', 409);
  if (isOriginalFoodRushUrl(environment.targetUrl)) throw new AppError('Hãy chọn FoodRush Sandbox để chạy kiểm thử.', 422);
  if (String(environment.project) !== String(script.project)) throw new AppError('Script và Environment phải cùng Project.', 409);
  if (script.runtimeUrl && script.runtimeUrl !== environment.targetUrl) throw new AppError('Script cần được sinh và duyệt cho Environment đang chọn.', 409);
  if (script.preparation) {
    if (String(script.generationEnvironment) !== String(environment._id)) throw new AppError('Chọn đúng Environment đã dùng để chạy thử revision.', 422);
    if ((dataset && String(dataset) !== String(script.preparation.dataset)) || (fixture && String(fixture) !== String(script.preparation.fixture)) || dataRow !== 0) {
      throw new AppError('Dữ liệu của revision đã được gán ở bước chuẩn bị. Hãy sinh revision mới để đổi cấu hình.', 422);
    }
    dataset = script.preparation.dataset;
    fixture = script.preparation.fixture;
    dataRow = script.preparation.dataRow || 0;
    const prepared = await require('./automationPreparationService').resolvePreparation({ environment, input: script.preparation, engine: script.engine, project: script.project });
    if (prepared.inputHash !== script.preparation.inputHash) throw new AppError('Đầu vào đã thay đổi. Hãy sinh và chạy thử revision mới.', 409);
  }
  if (usesFoodRushAdminSession(script.code)) {
    const names = await EnvironmentSecret.distinct('name', { environment: environment._id, name: { $in: [SESSION, ADMIN_EMAIL, ADMIN_PASSWORD] } });
    if (!(names.includes(ADMIN_EMAIL) && names.includes(ADMIN_PASSWORD)) && !names.includes(SESSION)) {
      throw new AppError('Vào Môi trường → Builds & Secrets, lưu FOODRUSH_ADMIN_EMAIL và FOODRUSH_ADMIN_PASSWORD để runner tự đăng nhập bằng tài khoản thử nghiệm.', 422);
    }
  }
  if (execution) {
    if (String(execution.testCase) !== String(script.testCase)) throw new AppError('Script không thuộc Test Case của lượt chạy.', 409);
    if (execution.automationRun && await AutomationRun.exists({ _id: execution.automationRun, status: { $in: activeStatuses } })) throw new AppError('Test Case đang được chạy tự động.', 409);
    if (dataset && !await Dataset.exists({ _id: dataset, project: script.project })) throw new AppError('Dataset không thuộc Project.', 409);
    if (fixture && !await Fixture.exists({ _id: fixture, project: script.project, environment: environment._id })) throw new AppError('Fixture không thuộc Environment.', 409);
  }
  const profile = preferLive && script.engine === 'Playwright'
    ? await ensureLivePlaywrightProfile({ project: script.project, userId })
    : profileId
      ? await AutomationProfile.findById(profileId)
      : await ensureDefaultProfile({ project: script.project, engine: script.engine, userId });
  if (!profile || String(profile.project) !== String(script.project) || profile.engine !== script.engine) throw new AppError('Profile không thuộc Project/engine.', 409);
  const tc = await require('../models').TestCase.findById(script.testCase);
  if (!tc || !isScriptCurrent(script, tc)) throw new AppError('Test Case chưa được duyệt hoặc script không còn khớp Test Case; hãy sinh và duyệt script mới.', 409);
  if (tc.quarantined) throw new AppError('Test Case đang bị quarantine.', 409);
  const scenarioIssues = require('./automationScriptService').validateScenarioCode({ code: script.code, engine: script.engine, testCase: tc, preparation: script.preparation });
  if (scenarioIssues.length) throw new AppError(`${scenarioIssues[0].message} Hãy sửa script và duyệt revision mới.`, 409);
  const approvedCodeHash = codeHash(script);
  if (script.codeHash && script.codeHash !== approvedCodeHash) throw new AppError('Nội dung script không khớp bản đã được phê duyệt.', 409);
  const run = await AutomationRun.create({ project: script.project, testCase: script.testCase, script: script._id, scriptRevision: script.revision || 1, scriptRoot: script.rootScript || script._id, profile: profile._id, environment: environment._id, commitSha: environment.repository?.commitSha, targetUrl: environment.targetUrl, engine: script.engine, requestedBy: userId, dataset, fixture, matrix, dataRow, groupId, schedule, triggeredBy, testExecution: execution?._id, approvedCodeHash, executionTarget, trial });
  if (execution) {
    const linked = await TestExecution.updateOne({ _id: execution._id, automationRun: execution.automationRun || null }, { automationRun: run._id, automationScript: script._id, qaVerdict: null, qaReviewedAt: null, qaReviewedBy: null, qaAutomationRun: null, triage: null, result: 'NotRun' });
    if (!linked.matchedCount) {
      await run.deleteOne();
      throw new AppError('Test Case vừa được đưa vào lượt chạy khác.', 409);
    }
    await TestRun.updateOne({ _id: execution.testRun }, { $set: { 'completionReview.reviewedAt': null } });
    await recalculateRun(execution.testRun);
  }
  let job;
  try {
    job = await require('./queueService').enqueueAutomationRun(run._id);
  } catch (error) {
    await AutomationRun.updateOne({ _id: run._id }, { status: 'Error', error: error.message, completedAt: new Date() });
    await syncTestExecution(run, 'Blocked');
    throw error;
  }
  if (execution) await TestRun.updateOne({ _id: execution.testRun, status: { $in: ['NotStarted', 'Aborted'] } }, { status: 'InProgress', startedAt: new Date(), completedAt: null });
  if (job) { run.jobId = job.id; await run.save(); }
  else setImmediate(() => executeWithRetries(run._id).catch(console.error));
  return run;
}
async function executeAutomationRun(runId, progress = async () => {}) {
  const run = await AutomationRun.findById(runId); if (!run) throw new Error('AutomationRun không tồn tại.');
  if (run.status === 'Cancelled') return { runId: run._id, status: 'Cancelled' };
  const [script, profile, environment] = await Promise.all([AutomationScript.findById(run.script), AutomationProfile.findById(run.profile), TestEnvironment.findById(run.environment)]);
  const adapter = adapters[run.engine]; if (!adapter || !script || !profile || !environment) throw new Error('Automation run configuration không đầy đủ.');
  const testCase = await require('../models').TestCase.findById(script.testCase);
  if (script.archivedAt || script.status !== (run.trial ? 'Validated' : 'Approved') || !testCase || !isScriptCurrent(script, testCase) || environment.status !== 'Ready') throw new AppError('Script, Test Case hoặc Environment không còn sẵn sàng.', 409);
  if (run.approvedCodeHash !== codeHash(script) || (script.runtimeUrl && script.runtimeUrl !== environment.targetUrl) || run.targetUrl !== environment.targetUrl) throw new AppError('Script hoặc URL đã thay đổi sau khi xếp hàng.', 409);
  const preparationService = require('./automationPreparationService');
  const prepared = script.preparation && await preparationService.resolvePreparation({ environment, input: script.preparation, engine: script.engine, project: script.project });
  if (prepared && prepared.inputHash !== script.preparation.inputHash) throw new AppError('Đầu vào đã thay đổi sau khi xếp hàng.', 409);
  const nativeLogin = Boolean(prepared?.loginProfile && usesNativeLogin(script.code));
  if (prepared?.loginProfile && !nativeLogin && run.engine !== 'Playwright') throw new AppError('Sinh lại revision để thêm hồ sơ đăng nhập cho engine đã chọn.', 422);
  adapter.validate({ profile }); const values = await resources.runtimeData(run);
  if (usesFoodRushAdminSession(script.code) && values['secret:' + ADMIN_EMAIL] && values['secret:' + ADMIN_PASSWORD]) {
    values['secret:' + SESSION] = await loginFoodRushAdmin(environment.targetUrl, values);
  }
  const sessionVariables = foodRushSessionVariables(script.code, values, run.engine);
  const directory = path.join(root, String(run._id), `attempt-${run.attempt + 1}`); await fs.mkdir(directory, { recursive: true }); await adapter.prepare({ directory, script: { filename: script.filename, code: resources.substitute(script.code, values, run.engine) }, environment, profile });
  const liveEnabled = run.engine === 'Playwright' && profile.image === defaults.Playwright.image && JSON.stringify(profile.command) === JSON.stringify(defaults.Playwright.command);
  const showBrowser = liveEnabled && [undefined, 'chromium', 'chrome', 'edge'].includes(run.matrix?.browser);
  if (run.engine === 'Playwright') {
    const matrix = run.matrix || {}; const browserName = ['chrome', 'edge'].includes(matrix.browser) ? 'chromium' : matrix.browser || 'chromium';
    const channel = matrix.browser === 'chrome' ? 'chrome' : matrix.browser === 'edge' ? 'msedge' : undefined;
    if (liveEnabled) await fs.copyFile(path.resolve(__dirname, '../automation/playwrightLiveReporter.cjs'), path.join(directory, 'etms-live-reporter.cjs'));
    await fs.writeFile(path.join(directory, 'playwright.config.cjs'), `const {devices}=require('@playwright/test'); const storageState=process.env.ETMS_BROWSER_STATE; module.exports=${JSON.stringify({ timeout: Math.min(profile.timeoutMs, 300000), retries: 0, ...(liveEnabled ? { workers: 1, reporter: [['line'], ['./etms-live-reporter.cjs']] } : {}), use: { browserName, channel, ...(showBrowser ? { headless: false, launchOptions: { slowMo: 350, args: ['--remote-debugging-port=9222', '--remote-debugging-address=127.0.0.1'] } } : {}), viewport: matrix.device ? require('playwright').devices[matrix.device]?.viewport : { width: matrix.width || 1440, height: matrix.height || 900 }, screenshot: 'only-on-failure', video: 'on', trace: (prepared?.loginProfile || Object.keys(sessionVariables).length) ? 'off' : 'on' } }).replace('"use":{', `"use":{...(devices[${JSON.stringify(matrix.device || '')}]||{}),...(storageState?{storageState:JSON.parse(storageState)}:{}),`)};`);
  }
  if (run.engine === 'Cypress') await fs.writeFile(path.join(directory, 'cypress.config.js'), "module.exports={video:true,screenshotOnRunFailure:true,e2e:{supportFile:false,specPattern:'**/*.cy.js'}};");
  const execution = run.testExecution ? await TestExecution.findById(run.testExecution).populate('testRun', 'testPlan') : null;
  const result = await AutomationResult.create({ suiteName: script.filename, framework: run.engine === 'RobotFramework' ? 'Robot' : run.engine, status: 'Running', triggeredBy: run.triggeredBy, project: run.project, testCase: run.testCase, targetUrl: environment.targetUrl, testEnvironment: environment._id, requestedBy: run.requestedBy, startedAt: new Date(), testExecution: execution?._id, testRun: execution?.testRun?._id, testPlan: execution?.testRun?.testPlan });
  run.result = result._id; run.status = 'Preparing'; run.startedAt = new Date(); run.attempt += 1; await run.save(); await progress(20);
  let container; let sidecar; let network; let seleniumHost = 'selenium'; let timeout; let releaseFixture;
  try {
    releaseFixture = await lockEnvironmentForFixture(run);
    await resources.applyFixture(run.fixture, 'setup', environment.targetUrl, values);
    if (nativeLogin) {
      Object.assign(sessionVariables, await browserLoginVariables(environment, prepared.loginProfile, run.engine));
    } else if (prepared?.loginProfile) {
      const login = await preparationService.loginConfiguration(environment._id, prepared.loginProfile);
      const state = await require('./webAnalyzerService').analyzeWebPage({ targetUrl: environment.targetUrl, login, sessionOnly: true });
      sessionVariables.ETMS_BROWSER_STATE = JSON.stringify(state);
    }
    if (profile.image === defaults.Playwright.image) {
      try { await docker.getImage(profile.image).inspect(); }
      catch { throw new AppError('Playwright runner image chưa được build. Chạy docker compose -f docker-compose.yml build playwright-runner-image.', 503); }
    } else await docker.pull(profile.image).then((stream) => new Promise((resolve, reject) => docker.modem.followProgress(stream, (error) => error ? reject(error) : resolve())));
    if (['Selenium', 'WebdriverIO', 'RobotFramework'].includes(run.engine)) { await docker.pull('selenium/standalone-chrome:latest').then((stream) => new Promise((resolve, reject) => docker.modem.followProgress(stream, (error) => error ? reject(error) : resolve()))); network = await docker.createNetwork({ Name: `etms-run-${run._id}` }); seleniumHost = `selenium-${run._id}`; sidecar = await docker.createContainer({ Image: 'selenium/standalone-chrome:latest', name: seleniumHost, HostConfig: { AutoRemove: true, ShmSize: 2 * 1024 * 1024 * 1024, NetworkMode: network.id } }); await sidecar.start(); await new Promise((resolve) => setTimeout(resolve, 5000)); }
    // Docker-in-Docker socket mounts must use the shared named volume, not an API-container path on the host.
    const volume = process.env.RUNNER_STORAGE_VOLUME;
    const workingDir = '/workspace';
    const command = profile.command.map((part) => part.replace(/cd \/workspace\b/g, 'cd "$WORKSPACE_DIR"').replace(/--outputdir \/workspace\/results/g, '--outputdir "$WORKSPACE_DIR/results"'));
    if (showBrowser) command[2] = command[2].replace('&& node ', '&& xvfb-run -a -s "-screen 0 1920x1080x24 -nolisten tcp" node ');
    const cypressShell = run.engine === 'Cypress' && command[0] === 'sh' && command[1] === '-lc';
    container = await docker.createContainer({ Image: profile.image, ...(cypressShell ? { Entrypoint: ['/bin/sh', '-lc'], Cmd: [command[2]] } : { Cmd: command }), Labels: { 'etms.automation.run': String(run._id) }, Env: [...Object.entries(sessionVariables).map(([name, value]) => name + "=" + value), `TARGET_URL=${prepared?.entryPath || environment.targetUrl}`, `CYPRESS_TARGET_URL=${prepared?.entryPath || environment.targetUrl}`, `SCRIPT_FILE=${script.filename}`, `WORKSPACE_DIR=${workingDir}`, ...(['Selenium', 'RobotFramework'].includes(run.engine) ? [`SELENIUM_REMOTE_URL=http://${seleniumHost}:4444/wd/hub`] : []), ...(run.engine === 'WebdriverIO' ? [`SELENIUM_HOST=${seleniumHost}`] : [])], WorkingDir: workingDir, HostConfig: { AutoRemove: false, ...(volume ? { Mounts: [{ Type: 'volume', Source: volume, Target: '/workspace', VolumeOptions: { Subpath: `multi-engine/${run._id}/attempt-${run.attempt}` } }] } : { Binds: [`${directory}:/workspace`] }), PidsLimit: 256, SecurityOpt: ['no-new-privileges'], CapDrop: ['ALL'], Memory: profile.resourceLimits.memoryMb * 1024 * 1024, NanoCpus: profile.resourceLimits.cpus * 1e9, ...(network ? { NetworkMode: network.id } : {}) } });
    await container.start(); run.status = 'Running'; await run.save(); await progress(45);
    const wait = await Promise.race([container.wait(), new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Automation timeout')), Math.min(profile.timeoutMs || 300000, 1200000)); })]); clearTimeout(timeout); run.status = 'Collecting'; await run.save();
    if (await AutomationRun.exists({ _id: run._id, status: 'Cancelled' })) throw new AppError('Automation đã được hủy.', 499);
    const rawLogs = await container.logs({ stdout: true, stderr: true });
    let logText = rawLogs.toString('utf8'); for (const value of Object.values(values)) if (String(value).length >= 4) logText = logText.split(String(value)).join('[REDACTED]');
    const logs = Buffer.from(logText); const logPath = path.join(directory, 'runner.log'); await fs.writeFile(logPath, logs);
    const evidence = await normalizeEvidence({ directory, project: run.project, automationResult: result._id, source: run.engine, environment: environment._id });
    let outcome = wait.StatusCode === 0 ? 'Passed' : 'Failed';
    if (liveEnabled) {
      const state = await fs.readFile(path.join(directory, '.etms-live/state.json'), 'utf8').then(JSON.parse).catch(() => null);
      outcome = state && ['Passed', 'Failed', 'Error', 'Skipped'].includes(state.status) ? state.status : 'Error';
      if (wait.StatusCode !== 0 && outcome === 'Passed') outcome = 'Error';
    }
    const passed = outcome === 'Passed'; run.status = outcome; run.completedAt = new Date();
    if (outcome === 'Error') run.error = 'Lỗi script, dữ liệu hoặc môi trường; QA cần triage trước khi tạo Product Bug.';
    result.status = outcome; result.completedAt = new Date(); result.duration = result.completedAt - result.startedAt; result.totalTests = 1; result.passed = passed ? 1 : 0; result.failed = outcome === 'Failed' ? 1 : 0; result.skipped = outcome === 'Skipped' ? 1 : 0; result.errorLogs = passed ? null : logs.toString('utf8').slice(-20000); result.artifacts = evidence.normalized.byType;
    await result.save();
    const testCase = await require('../models').TestCase.findById(run.testCase);
    if (['Failed', 'Error'].includes(outcome) && run.attempt <= (testCase?.retryLimit || 0)) { run.status = 'Queued'; await run.save(); return { retry: true, runId: run._id }; }
    await syncTestExecution(run, outcome === 'Error' ? 'Blocked' : result.status);
    await run.save();
    if (!passed && run.schedule) await require('../models').Notification.create({ recipient: run.requestedBy, type: 'System', title: 'Scheduled test thất bại', message: `${script.filename}: ${run.status}`, link: '/studio/automation-operations' }).catch(() => null);
    if (!passed && environment.autoAnalyze !== false) await require('./rootCauseService').analyzeRootCause({ resultId: result._id, user: { _id: run.requestedBy } }).catch((error) => console.warn('RCA tự động thất bại:', error.message));
    await progress(100); return { runId: run._id, resultId: result._id, status: run.status };
  } catch (error) { const cancelled = error.statusCode === 499 || await AutomationRun.exists({ _id: run._id, status: 'Cancelled' }); run.status = cancelled ? 'Cancelled' : 'Error'; run.error = cancelled ? '' : error.message; run.completedAt = new Date(); result.status = cancelled ? 'Cancelled' : 'Error'; result.errorLogs = cancelled ? 'Automation đã được người dùng hủy.' : error.message; result.completedAt = new Date(); await Promise.all([run.save(), result.save()]); if (!cancelled) throw error; return { runId: run._id, resultId: result._id, status: 'Cancelled' }; }
  finally { clearTimeout(timeout); if (releaseFixture) { await resources.applyFixture(run.fixture, 'teardown', environment.targetUrl, values).catch((error) => console.warn('Fixture teardown:', error.message)); await releaseFixture().catch((error) => console.warn('Fixture lock:', error.message)); } if (container) await container.remove({ force: true }).catch(() => null); if (sidecar) await sidecar.remove({ force: true }).catch(() => null); if (network) await network.remove().catch(() => null); await fs.unlink(path.join(directory, script.filename)).catch(() => null); await adapter.cleanup({ directory }).catch(() => null); }
}
async function executeWithRetries(id, progress) {
  try {
    const run = await AutomationRun.findById(id); if (!run) throw new Error('Run không tồn tại.');
    const user = await require('../models').User.findById(run.requestedBy).populate('role');
    await require('./projectAccessService').assertProjectAccess(user, run.project, { permission: 'execution:execute' });
    let result; do { result = await executeAutomationRun(id, progress); } while (result?.retry); return result;
  } catch (error) {
    const failedRun = await AutomationRun.findOneAndUpdate({ _id: id, status: { $ne: 'Cancelled' } }, { status: 'Error', error: error.message, completedAt: new Date() }, { new: true });
    if (failedRun) await syncTestExecution(failedRun, 'Blocked');
    throw error;
  }
}
async function cancelAutomationRun(runId) {
  const run = await AutomationRun.findById(runId); if (!run) throw new AppError('Automation Run không tồn tại.', 404);
  if (!activeStatuses.includes(run.status)) return run;
  run.status = 'Cancelled'; run.completedAt = new Date(); run.error = ''; await run.save();
  const queue = require('./queueService').queues?.automation;
  if (queue && run.jobId) { const job = await queue.getJob(run.jobId); if (job) await job.remove().catch(() => null); }
  const containers = await docker.listContainers({ all: true, filters: { label: [`etms.automation.run=${run._id}`] } }).catch(() => []);
  await Promise.all(containers.map((item) => docker.getContainer(item.Id).stop({ t: 2 }).catch(() => null)));
  return run;
}
module.exports = { adapters, defaults, ensureDefaultProfile, ensureLivePlaywrightProfile, createAutomationRun, executeAutomationRun, executeWithRetries, cancelAutomationRun };
