const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { AutomationRun, AutomationScript, AutomationResult, TestEnvironment, TestExecution } = require('../models');
const { normalizeEvidence } = require('./evidenceNormalizerService');
const resources = require('./automationResourcesService');
const { foodRushSessionVariables } = require('./foodRushDashboardScript');
const { isScriptCurrent } = require('./automationScriptService');
const { recalculateRun } = require('./testRunProgressService');
const { Health } = require('../models/execution-automation/AutomationResources');

const root = path.resolve(__dirname, '..');
const runsRoot = path.join(root, 'storage', 'desktop-runs');
const statusFile = path.join(root, 'storage', 'desktop-runner', 'status.json');
const activeChildren = new Map();
const machine = `${os.hostname()} · Windows Desktop`;
const codeHash = (script) => createHash('sha256').update(script.code).digest('hex');

function moduleReady(name) { try { require.resolve(name, { paths: [root] }); return true; } catch { return false; } }
function commandReady(command, args) { try { return spawnSync(command, args, { windowsHide: true, timeout: 5000 }).status === 0; } catch { return false; } }
function pythonCommand() {
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [path.join(local, 'Programs', 'Python', 'Python312', 'python.exe'), path.join(local, 'Programs', 'Python', 'Python313', 'python.exe'), 'py'];
  return candidates.find((candidate) => commandReady(candidate, candidate === 'py' ? ['-3.12', '--version'] : ['--version'])) || 'py';
}
function capabilities() {
  return {
    Playwright: { ready: moduleReady('@playwright/test'), detail: 'Chrome/Edge/Firefox/WebKit ở chế độ headed' },
    Cypress: { ready: moduleReady('cypress'), detail: 'Cypress headed bằng Chrome' },
    Selenium: { ready: moduleReady('selenium-webdriver'), detail: 'Selenium Manager + Chrome cục bộ' },
    WebdriverIO: { ready: moduleReady('webdriverio'), detail: 'WebdriverIO standalone + Chrome cục bộ' },
    RobotFramework: { ready: commandReady(pythonCommand(), ['-c', 'import robot, SeleniumLibrary']), detail: 'Robot Framework + SeleniumLibrary' },
  };
}

async function writeStatus(extra = {}) {
  await fs.mkdir(path.dirname(statusFile), { recursive: true });
  const temporary = `${statusFile}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  const status = { online: true, machine, pid: process.pid, platform: process.platform, updatedAt: new Date().toISOString(), capabilities: capabilities(), ...extra };
  await fs.writeFile(temporary, JSON.stringify(status, null, 2));
  await fs.rename(temporary, statusFile);
  await Health.findOneAndUpdate({ name: `desktop:${os.hostname()}` }, { kind: 'Desktop', lastSeen: new Date(), hostname: os.hostname(), pid: process.pid, platform: process.platform, capabilities: status.capabilities, activeRun: status.activeRun || '', engine: status.engine || '' }, { upsert: true });
}

function desktopUrl(value) {
  try { const url = new URL(value); if (url.hostname === 'host.docker.internal') url.hostname = 'localhost'; return url.toString(); } catch { return value; }
}

function prepareCode(engine, code) {
  if (engine === 'Selenium') return code.replace(/\.usingServer\(process\.env\.SELENIUM_REMOTE_URL \|\| ['"]http:\/\/127\.0\.0\.1:4444\/wd\/hub['"]\)/g, '');
  if (engine === 'WebdriverIO') return code.replace(/remote\(\{ hostname: process\.env\.SELENIUM_HOST \|\| ['"]127\.0\.0\.1['"], port: 4444, path: ['"]\/wd\/hub['"], capabilities: \{ browserName: ['"]chrome['"] \} \}\)/g, "remote({ capabilities: { browserName: 'chrome' } })");
  if (engine === 'RobotFramework') return code.replace(/\s+remote_url=%\{SELENIUM_REMOTE_URL\}/g, '');
  return code;
}

async function commandFor(run, script, directory) {
  const filename = path.basename(script.filename);
  if (run.engine === 'Playwright') {
    const browser = run.matrix?.browser || 'chrome';
    const browserName = ['chrome', 'edge'].includes(browser) ? 'chromium' : browser;
    const channel = browser === 'edge' ? 'msedge' : browser === 'chrome' ? 'chrome' : undefined;
    const config = { timeout: 300000, workers: 1, retries: 0, reporter: [['line']], use: { browserName, ...(channel ? { channel } : {}), headless: false, launchOptions: { slowMo: Number(process.env.DESKTOP_RUNNER_SLOW_MO || 350) }, viewport: { width: 1440, height: 900 }, screenshot: 'only-on-failure', video: 'retain-on-failure', trace: 'retain-on-failure' } };
    await fs.writeFile(path.join(directory, 'playwright.desktop.config.cjs'), `module.exports=${JSON.stringify(config)};`);
    return { command: process.execPath, args: [path.join(path.dirname(require.resolve('@playwright/test/package.json')), 'cli.js'), 'test', filename, '--config', 'playwright.desktop.config.cjs'] };
  }
  if (run.engine === 'Cypress') {
    await fs.writeFile(path.join(directory, 'cypress.desktop.config.cjs'), "module.exports={video:true,screenshotOnRunFailure:true,e2e:{supportFile:false,specPattern:'**/*.cy.js'}};");
    return { command: process.execPath, args: [path.join(path.dirname(require.resolve('cypress/package.json')), 'bin', 'cypress'), 'run', '--headed', '--browser', 'chrome', '--spec', filename, '--config-file', 'cypress.desktop.config.cjs'] };
  }
  if (run.engine === 'RobotFramework') return { command: pythonCommand(), args: ['-m', 'robot', '--outputdir', 'results', filename] };
  return { command: process.execPath, args: [filename] };
}

function runProcess(command, args, options, timeoutMs, runId) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, windowsHide: false, shell: false });
    activeChildren.set(String(runId), child);
    let stdout = ''; let stderr = ''; let settled = false;
    const finish = (error, code) => { if (settled) return; settled = true; clearTimeout(timer); activeChildren.delete(String(runId)); error ? reject(Object.assign(error, { stdout, stderr })) : resolve({ code, stdout, stderr }); };
    child.stdout.on('data', (data) => { stdout += data; if (stdout.length > 2_000_000) stdout = stdout.slice(-2_000_000); });
    child.stderr.on('data', (data) => { stderr += data; if (stderr.length > 2_000_000) stderr = stderr.slice(-2_000_000); });
    child.on('error', (error) => finish(error)); child.on('close', (code) => finish(null, code));
    const timer = setTimeout(() => { if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }); else child.kill('SIGKILL'); finish(new Error('Desktop Runner timeout')); }, timeoutMs);
  });
}

async function syncExecution(run, result) {
  if (!run.testExecution) return;
  const execution = await TestExecution.findById(run.testExecution).select('testRun'); if (!execution) return;
  await TestExecution.updateOne({ _id: execution._id }, { result, executedAt: new Date(), executedBy: run.requestedBy });
  await recalculateRun(execution.testRun);
}

async function executeDesktopRun(runId) {
  const run = await AutomationRun.findById(runId); if (!run || run.executionTarget !== 'Desktop' || run.status === 'Cancelled') return;
  const [script, environment] = await Promise.all([AutomationScript.findById(run.script), TestEnvironment.findById(run.environment)]);
  const testCase = script && await require('../models').TestCase.findById(script.testCase);
  if (!script || !environment || environment.status !== 'Ready' || environment.targetUrl !== run.targetUrl || script.status !== 'Approved' || !isScriptCurrent(script, testCase) || codeHash(script) !== run.approvedCodeHash) throw new Error('Script, Test Case hoặc Environment không còn khớp bản đã duyệt.');
  const capability = capabilities()[run.engine]; if (!capability?.ready) throw new Error(`${run.engine} chưa được cài trên Desktop Runner. ${capability?.detail || ''}`);
  const attempt = run.attempt + 1; const directory = path.join(runsRoot, String(run._id), `attempt-${attempt}`); await fs.mkdir(directory, { recursive: true });
  const values = await resources.runtimeData(run);
  const sessionVariables = foodRushSessionVariables(script.code, values, run.engine);
  const code = prepareCode(run.engine, resources.substitute(script.code, values, run.engine)); const filename = path.basename(script.filename); await fs.writeFile(path.join(directory, filename), code);
  const targetUrl = desktopUrl(environment.targetUrl);
  const result = await AutomationResult.create({ suiteName: filename, framework: run.engine === 'RobotFramework' ? 'Robot' : run.engine, status: 'Running', triggeredBy: run.triggeredBy, project: run.project, testCase: run.testCase, targetUrl, testEnvironment: environment._id, requestedBy: run.requestedBy, startedAt: new Date(), testExecution: run.testExecution });
  run.result = result._id; run.status = 'Running'; run.startedAt = new Date(); run.attempt = attempt; run.runnerMachine = machine; run.runnerHeartbeatAt = new Date(); await run.save();
  let processResult;
  try {
    await resources.applyFixture(run.fixture, 'setup', targetUrl, values);
    const spec = await commandFor(run, script, directory);
    processResult = await runProcess(spec.command, spec.args, { cwd: directory, env: { ...process.env, ...sessionVariables, TARGET_URL: targetUrl, CYPRESS_TARGET_URL: targetUrl, ETMS_DESKTOP_RUNNER: '1' } }, 20 * 60 * 1000, run._id);
    if ((await AutomationRun.findById(run._id).select('status'))?.status === 'Cancelled') {
      result.status = 'Cancelled'; result.completedAt = new Date(); result.errorLogs = 'Người dùng đã dừng Desktop Runner.'; await result.save();
      return;
    }
    run.status = 'Collecting'; await run.save();
    await fs.writeFile(path.join(directory, 'runner.log'), `${processResult.stdout}\n${processResult.stderr}`);
    const evidence = await normalizeEvidence({ directory, project: run.project, automationResult: result._id, source: `${run.engine} Desktop`, environment: environment._id });
    const passed = processResult.code === 0; run.status = passed ? 'Passed' : 'Failed'; run.completedAt = new Date(); result.status = run.status; result.completedAt = run.completedAt; result.duration = result.completedAt - result.startedAt; result.totalTests = 1; result.passed = passed ? 1 : 0; result.failed = passed ? 0 : 1; result.errorLogs = passed ? null : `${processResult.stdout}\n${processResult.stderr}`.slice(-20000); result.artifacts = evidence.normalized.byType;
    await Promise.all([run.save(), result.save()]); await syncExecution(run, result.status); return run;
  } catch (error) {
    if ((await AutomationRun.findById(run._id).select('status'))?.status === 'Cancelled') {
      result.status = 'Cancelled'; result.completedAt = new Date(); result.errorLogs = 'Người dùng đã dừng Desktop Runner.'; await result.save();
      return;
    }
    run.status = 'Error'; run.error = error.message; run.completedAt = new Date(); result.status = 'Error'; result.errorLogs = `${error.message}\n${error.stdout || ''}\n${error.stderr || ''}`.slice(-20000); result.completedAt = run.completedAt; await Promise.all([run.save(), result.save()]); await syncExecution(run, 'Blocked'); throw error;
  } finally { await resources.applyFixture(run.fixture, 'teardown', targetUrl, values).catch(() => {}); }
}

async function claimNext() {
  return AutomationRun.findOneAndUpdate({ executionTarget: 'Desktop', status: 'Queued' }, { $set: { status: 'Preparing', runnerMachine: machine, runnerHeartbeatAt: new Date() } }, { new: true, sort: { createdAt: 1 } });
}

function cancelDesktopRun(runId) {
  const child = activeChildren.get(String(runId)); if (!child) return false;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }); else child.kill('SIGTERM');
  return true;
}

module.exports = { machine, statusFile, capabilities, writeStatus, claimNext, executeDesktopRun, cancelDesktopRun };
