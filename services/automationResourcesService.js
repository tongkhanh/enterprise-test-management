const crypto = require('node:crypto');
const cron = require('node-cron');
const { Dataset, Fixture, Schedule, Health } = require('../models/execution-automation/AutomationResources');
const { AutomationScript, TestCase, TestEnvironment, EnvironmentSecret, AutomationRun, Notification } = require('../models');
const { encryptCredential, decryptCredential } = require('./integrationCredentialService');
const { normalizeMatrix } = require('./automationPolicyService');
const { assertProjectAccess } = require('./projectAccessService');
const { AppError } = require('../utils/http');
const { isScriptCurrent } = require('./automationScriptService');

async function checkResource(Model, id, project) {
  if (!id) return null;
  const item = await Model.findById(id);
  if (!item || String(item.project) !== String(project)) throw new AppError('Tài nguyên không thuộc Project.', 409);
  return item;
}
async function createBatch({ project, scripts, environment, dataset, fixture, matrix, executionTarget = 'Docker', user, schedule }) {
  await assertProjectAccess(user, project, { permission: 'execution:execute' });
  if (executionTarget !== 'Docker') throw new AppError('Automation chỉ chạy trên web.', 400);
  const env = await checkResource(TestEnvironment, environment, project);
  if (!env || env.status !== 'Ready') throw new AppError('Environment phải Ready.', 409);
  const data = await checkResource(Dataset, dataset, project);
  const setup = await checkResource(Fixture, fixture, project);
  if (setup && String(setup.environment) !== String(environment)) throw new AppError('Fixture không thuộc Environment này.', 409);
  const targets = normalizeMatrix(matrix);
  if (!Array.isArray(scripts) || !scripts.length || scripts.length > 100) throw new AppError('Chọn 1–100 script.', 400);
  const selected = await AutomationScript.find({ _id: { $in: scripts }, project, status: 'Approved', archivedAt: null });
  if (selected.length !== new Set(scripts.map(String)).size) throw new AppError('Mọi script phải thuộc Project và đã Approved.', 409);
  const caseEngines = selected.map((script) => `${script.testCase}:${script.engine}`);
  if (new Set(caseEngines).size !== caseEngines.length) throw new AppError('Mỗi Test Case và engine chỉ chọn một revision trong một batch.', 409);
  const rowCount = data?.rowCount || 1;
  const jobCount = selected.reduce((total, script) => total + (script.preparation ? 1 : rowCount), 0) * targets.length;
  if (jobCount > 500) throw new AppError('Một batch tối đa 500 jobs.', 400);
  const groupId = crypto.randomUUID(); const runs = [];
  for (const script of selected) for (const target of targets) if (script.engine !== 'Playwright' && (target.browser !== 'chromium' || target.device)) throw new AppError('Matrix mobile/Firefox/WebKit hiện yêu cầu Playwright.', 422);
  for (const script of selected) {
    const tc = await TestCase.findById(script.testCase);
    if (tc?.quarantined) continue;
    for (const target of targets) {
      if (script.engine !== 'Playwright' && (target.browser !== 'chromium' || target.device)) throw new AppError('Matrix mobile/Firefox/WebKit hiện yêu cầu Playwright.', 422);
      const count = script.preparation ? 1 : rowCount;
      for (let dataRow = 0; dataRow < count; dataRow += 1) {
        runs.push(await require('./multiEngineRunnerService').createAutomationRun({
          scriptId: script._id, environmentId: environment, userId: user._id,
          dataset: script.preparation ? undefined : dataset, fixture: script.preparation ? undefined : fixture,
          matrix: target, dataRow, groupId, schedule, preferLive: !schedule && target.browser === 'chromium', triggeredBy: schedule ? 'Scheduled' : 'Manual', executionTarget,
        }));
      }
    }
  }
  return { groupId, runs };
}
async function runtimeData(run) {
  const dataset = run.dataset ? await Dataset.findById(run.dataset).select('+encryptedRows') : null;
  const rows = dataset ? JSON.parse(decryptCredential(dataset.encryptedRows)) : [{}];
  const testCase = !run.inputMode && run.testCase ? await TestCase.findById(run.testCase).select('generatedTestData').lean() : null;
  const defaults = Object.fromEntries(Object.entries(testCase?.generatedTestData || {}).filter(([key, value]) =>
    /^[\w.-]+$/.test(key) && ['string', 'number', 'boolean'].includes(typeof value)
  ));
  const secrets = await EnvironmentSecret.find({ environment: run.environment }).select('+valueCiphertext');
  if (run.inputMode === 'confirmed') {
    const secretValues = Object.fromEntries(secrets.map((item) => ['secret:' + item.name, decryptCredential(item.valueCiphertext)]));
    return { ...secretValues, ...require('./automationInputService').bindInputs(run.inputs, secretValues) };
  }
  const values = { ...defaults, ...(rows[run.dataRow] || {}), ...Object.fromEntries(secrets.map((x) => [`secret:${x.name}`, decryptCredential(x.valueCiphertext)])) };
  for (const [key, value] of Object.entries(values)) if (typeof value === 'string' && value.startsWith('$secret:')) { const reference = value.slice(1); if (!(reference in values)) throw new AppError(`Secret chưa được cấu hình: ${reference}`, 422); values[key] = values[reference]; }
  return values;
}
function substitute(code, values, engine) {
  if (engine === 'RobotFramework') return code.replace(/\$\{data:([\w:.-]+)\}/g, (_, key) => { if (!(key in values)) throw new AppError(`Thiếu biến dataset/secret: ${key}`, 422); return String(values[key]).replace(/[\r\n\t]/g, ' ').replace(/ {2,}/g, ' '); });
  return code.replace(/"\$([\w:.-]+)"/g, (_, key) => { if (!(key in values)) throw new AppError(`Thiếu biến dataset/secret: ${key}`, 422); return JSON.stringify(String(values[key])); });
}
async function applyFixture(fixtureId, stage, targetUrl, values) {
  if (!fixtureId) return;
  const fixture = await Fixture.findById(fixtureId);
  const origin = new URL(targetUrl).origin;
  for (const step of fixture?.[stage] || []) {
    const url = new URL(step.path, origin);
    if (url.origin !== origin || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(step.method)) throw new AppError('Fixture chỉ gọi endpoint trên cùng application.', 400);
    const bind = (value) => {
      if (Array.isArray(value)) return value.map(bind);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, bind(item)]));
      if (typeof value !== 'string') return value;
      return value.replace(/\$([\w:.-]+)/g, (_, key) => { if (!(key in values)) throw new AppError(`Thiếu biến fixture: ${key}`, 422); return String(values[key]); });
    };
    const body = JSON.stringify(bind(step.body || {}));
    const response = await fetch(url, { method: step.method, headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new AppError(`Fixture ${stage}: HTTP ${response.status}`, 422);
  }
}
async function triggerSchedule(schedule, user) {
  await assertProjectAccess(user, schedule.project, { manage: true });
  const query = { project: schedule.project, status: 'Approved' };
  let allowedPairs = null;
  if (schedule.scripts.length) {
    const selected = await AutomationScript.find({ _id: { $in: schedule.scripts }, project: schedule.project }).select('testCase engine');
    allowedPairs = new Set(selected.map((script) => `${script.testCase}:${script.engine}`));
    query.testCase = { $in: [...new Set(selected.map((script) => String(script.testCase)))] };
  } else if (schedule.suite) query.testCase = { $in: await TestCase.find({ testSuite: schedule.suite }).distinct('_id') };
  if (schedule.cycle) { const { AgileIssue } = require('../models'); const caseIds = await AgileIssue.find({ project: schedule.project, cycle: schedule.cycle, approvalStatus: 'Approved', testCase: { $ne: null } }).distinct('testCase'); query.testCase = query.testCase ? { $in: query.testCase.$in.filter((id) => caseIds.some((c) => String(c) === String(id))) } : { $in: caseIds }; }
  const environment = await TestEnvironment.findById(schedule.environment);
  const candidates = await AutomationScript.find({ ...query, archivedAt: null })
    .populate('testCase', 'status updatedAt e2e.systemProfile quarantined')
    .sort({ revision: -1, approvedAt: -1 });
  const latest = new Map();
  for (const script of candidates) {
    const testCase = script.testCase;
    if (!testCase || testCase.quarantined || !isScriptCurrent(script, testCase)) continue;
    if (script.runtimeUrl && script.runtimeUrl !== environment?.targetUrl) continue;
    const key = `${testCase._id}:${script.engine}`;
    if (allowedPairs && !allowedPairs.has(key)) continue;
    if (!latest.has(key)) latest.set(key, script._id);
  }
  if (!latest.size) throw new AppError('Lịch chạy không có script đã duyệt còn khớp Test Case và Environment.', 409);
  return createBatch({ project: schedule.project, scripts: [...latest.values()], environment: schedule.environment, dataset: schedule.dataset, fixture: schedule.fixture, matrix: schedule.matrix, user, schedule: schedule._id });
}
function initializeAutomationSchedules() {
  const tasks = new Map();
  async function refresh() {
    const schedules = await Schedule.find({ active: true }); const active = new Set(schedules.map((x) => String(x._id)));
    for (const [id, entry] of tasks) if (!active.has(id)) { entry.task.stop(); tasks.delete(id); }
    for (const schedule of schedules) {
      const id = String(schedule._id); const signature = `${schedule.cron}:${schedule.timezone}:${schedule.updatedAt}`;
      if (tasks.get(id)?.signature === signature) continue;
      tasks.get(id)?.task.stop();
      const task = cron.schedule(schedule.cron, async () => {
        const locked = await Schedule.findOneAndUpdate({ _id: id, active: true, $or: [{ leaseUntil: { $lt: new Date() } }, { leaseUntil: null }] }, { leaseUntil: new Date(Date.now() + 60000), lastTriggeredAt: new Date() }, { new: true });
        if (!locked) return;
        try { const user = await require('../models').User.findById(locked.createdBy).populate('role'); await triggerSchedule(locked, user); }
        catch (error) { await Schedule.updateOne({ _id: id }, { lastError: error.message }); await Notification.create({ recipient: locked.createdBy, type: 'System', title: 'Lịch automation thất bại', message: error.message, link: '/studio/automation-operations' }).catch(() => null); }
      }, { timezone: schedule.timezone });
      tasks.set(id, { signature, task });
    }
  }
  refresh().catch(console.error); const timer = setInterval(() => refresh().catch(console.error), 30000); timer.unref();
}
const monitoredWorkers = ['environment', 'automation', 'integration'].map((name) => 'service:' + name);
function startHeartbeat(name) {
  const os = require('node:os');
  // One heartbeat represents the availability of the service across restarts and replicas.
  const beat = () => Health.findOneAndUpdate({ name: 'service:' + name }, {
    $set: { lastSeen: new Date(), hostname: os.hostname(), pid: process.pid, lastAlertAt: null },
    $setOnInsert: { kind: 'Service' },
  }, { upsert: true }).catch(console.error);
  beat(); const timer = setInterval(beat, 15000); timer.unref(); return timer;
}
async function checkWorkerHealth(now = new Date()) {
  const pending = { lastSeen: { $lt: new Date(now.getTime() - 60000) }, lastAlertAt: null };
  const stale = await Health.find({ ...pending, name: { $in: monitoredWorkers } }).select('_id');
  if (!stale.length) return;
  const { User, Role } = require('../models');
  const adminRole = await Role.findOne({ name: 'System_Admin' }).select('_id');
  const admins = adminRole ? await User.find({ role: adminRole._id, status: 'active' }).select('_id') : [];
  if (!admins.length) return;
  for (const { _id } of stale) {
    const worker = await Health.findOneAndUpdate({ _id, ...pending }, { $set: { lastAlertAt: now } }, { new: true });
    if (!worker) continue;
    await Notification.insertMany(admins.map((admin) => ({
      recipient: admin._id, type: 'System', title: 'Worker ETMS không phản hồi',
      message: `${worker.name.slice('service:'.length)} mất heartbeat hơn 60 giây.`, link: '/studio/automation-operations',
    })));
  }
}
let watchdogTimer;
function startWorkerWatchdog() {
  if (watchdogTimer) return watchdogTimer;
  const check = () => checkWorkerHealth().catch(console.error);
  check();
  watchdogTimer = setInterval(check, 30000);
  watchdogTimer.unref();
  return watchdogTimer;
}
module.exports = { createBatch, checkResource, runtimeData, substitute, applyFixture, triggerSchedule, initializeAutomationSchedules, startHeartbeat, checkWorkerHealth, startWorkerWatchdog, encryptCredential };
