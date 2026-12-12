const { assertApprovalVersion, assertInboxManager } = require('../services/approvalRequestService');
const { AutomationScript, TestEnvironment, Project, TestCase, TestSuite, IntegrationConnection, EnvironmentSecret } = require('../models');
const { AppError, send } = require('../utils/http');
const { generateScript, validateScript, validateScenarioCode, resolveAuthoredSteps, hashCode, isScriptCurrent, options: automationEngines } = require('../services/automationScriptService');
const { dockerStatus, githubRequest, enqueueProvision, stopEnvironment } = require('../services/environmentService');
const { assertProjectAccess } = require('../services/projectAccessService');
const { assertWorkspaceAccess } = require('../services/workspaceAccessService');
const { ROLE_NAMES } = require('../config/roles');
const { listRepositoryFiles } = require('../services/repositoryContextService');
const { assertGithubConnectionForProject } = require('../services/integrationScopeService');

async function access(req, projectId) {
  return (await assertProjectAccess(req.user, projectId)).project;
}
async function assertCurrentForApproval(script) {
  const testCase = await TestCase.findById(script.testCase);
  if (!testCase || !isScriptCurrent(script, testCase)) throw new AppError('Test Case đã thay đổi hoặc chưa được duyệt; hãy sinh và kiểm tra revision mới.', 409);
  const { AutomationRun } = require('../models');
  const environment = await TestEnvironment.findById(script.generationEnvironment);
  if (script.preparation) {
    const prepared = await require('../services/automationPreparationService').resolvePreparation({
      environment, input: script.preparation, engine: script.engine, project: script.project,
    });
    if (prepared.inputHash !== script.preparation.inputHash) throw new AppError('Đầu vào đã thay đổi. Hãy sinh và chạy thử revision mới.', 409);
  }
  const trial = await AutomationRun.findOne({
    script: script._id,
    trial: true,
    approvedCodeHash: hashCode(script.code),
    environment: script.generationEnvironment,
    targetUrl: script.runtimeUrl,
    engine: script.engine,
  }).sort({ createdAt: -1, _id: -1 }).select('status commitSha');
  if (trial?.status !== 'Passed' || environment?.status !== 'Ready' ||
      environment.targetUrl !== script.runtimeUrl ||
      (trial.commitSha || '') !== (environment.repository?.commitSha || '')) {
    throw new AppError('Chạy thử revision này trên Environment đã chọn và xác nhận kết quả Passed trước khi duyệt.', 409);
  }
}
async function githubAccess(req) { const connection = await IntegrationConnection.findById(req.params.integrationId); if (!connection || connection.provider !== 'GitHub') throw new AppError('GitHub integration không tồn tại.', 404); await assertWorkspaceAccess(req.user, connection.workspace, { permission: 'integration:read' }); }
const runtimeNames = new Set(['Dockerfile', 'compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml']);
const generatedNodeDockerfile = 'ETMS.generated.Node.Dockerfile';
const normalizeStaticTargetUrl = (value) => {
  try {
    const target = new URL(String(value || '').trim());
    const bridgeHost = String(process.env.DOCKER_TARGET_HOST || '').trim();
    if (bridgeHost && ['localhost', '127.0.0.1', '::1'].includes(target.hostname)) target.hostname = bridgeHost;
    return target.toString();
  } catch {
    throw new AppError('Target URL không đúng định dạng.', 400);
  }
};
const environmentStages = new Set(['Local', 'Development', 'Staging', 'Production']);
const normalizeHealth = (body = {}) => {
  const healthCheckPath = String(body.healthCheckPath || '').trim();
  if (healthCheckPath && !healthCheckPath.startsWith('/')) throw new AppError('Health-check path phải để trống hoặc bắt đầu bằng /.', 400);
  const healthExpectedStatus = Number(body.healthExpectedStatus || 200);
  if (!Number.isInteger(healthExpectedStatus) || healthExpectedStatus < 100 || healthExpectedStatus > 599) throw new AppError('HTTP status mong đợi phải từ 100 đến 599.', 400);
  return { healthCheckPath, healthExpectedStatus, healthExpectedText: String(body.healthExpectedText || '').trim().slice(0, 500) };
};
const findRuntimeFiles = async (integrationId, owner, repo, ref = 'HEAD') => {
  const tree = await githubRequest(integrationId, `/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  const files = (tree.tree || []).filter((item) => runtimeNames.has(item.path.split('/').pop())).map((item) => ({ path: item.path, type: item.path.toLowerCase().includes('compose') ? 'Compose' : 'Dockerfile', sha: item.sha }));
  if (!files.length && (tree.tree || []).some((item) => item.path === 'package.json')) files.push({ path: generatedNodeDockerfile, type: 'GeneratedNode', sha: '' });
  return files;
};

const listScripts = async (req, res) => {
  if (!req.query.project) throw new AppError('project là bắt buộc.', 400);
  await access(req, req.query.project);
  const query = { project: req.query.project };
  if (req.query.includeArchived !== 'true') query.archivedAt = null;
  const scripts = await AutomationScript.find(query)
    .populate('testCase', 'testCaseId title status updatedAt testSteps e2e.systemProfile e2e.routeCoverage')
    .populate('generationEnvironment', 'name status targetUrl')
    .populate('createdBy approvedBy archivedBy', 'fullName email')
    .sort('-createdAt').limit(500).lean();
  send(res, scripts.map((script) => ({ ...script, scenarioIssues: validateScenarioCode({ code: script.code, engine: script.engine, testCase: script.testCase, preparation: script.preparation }) })));
};
const createScript = async (req, res) => {
  const testCase = await TestCase.findById(req.body.testCase).populate('testSuite', 'project');
  if (!testCase) throw new AppError('Test Case không tồn tại.', 404);
  await access(req, testCase.testSuite.project);
  const script = await generateScript({ testCaseId: req.body.testCase, engine: req.body.engine, environmentId: req.body.environment, userId: req.user._id, preparation: req.body.environment ? { ...req.body.preparation, inputMode: 'confirmed' } : undefined });
  send(res, script, 201);
};
const downloadScript = async (req, res) => {
  const script = await AutomationScript.findById(req.params.id);
  if (!script) throw new AppError('Script không tồn tại.', 404);
  await access(req, script.project); res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="${script.filename}"`); res.send(script.code);
};
const validate = async (req, res) => {
  let script = await AutomationScript.findById(req.params.id); if (!script) throw new AppError('Script không tồn tại.', 404);
  await access(req, script.project);
  if (script.archivedAt) throw new AppError('Script đã lưu trữ. Hãy khôi phục trước khi Validate.', 409);
  const nextCode = typeof req.body.code === 'string' ? req.body.code : script.code;
  if (['Approved', 'Rejected'].includes(script.status) && hashCode(nextCode) !== hashCode(script.code)) {
    const rootScript = script.rootScript || script._id;
    const latest = await AutomationScript.findOne({ rootScript }).sort('-revision').select('revision');
    script = await AutomationScript.create({ project: script.project, testCase: script.testCase, sourceCaseUpdatedAt: script.sourceCaseUpdatedAt, generationEnvironment: script.generationEnvironment, runtimeUrl: script.runtimeUrl, preparation: script.preparation, engine: script.engine, language: script.language, filename: script.filename, code: nextCode, codeHash: hashCode(nextCode), rootScript, supersedes: script._id, revision: (latest?.revision || script.revision || 1) + 1, status: 'Generated', createdBy: req.user._id });
  } else script.code = nextCode;
  send(res, await validateScript(script));
};
const reviewScript = async (req, res) => { const script = await AutomationScript.findById(req.params.id); if (!script) throw new AppError('Script không tồn tại.', 404); const { workspaceRole } = await assertProjectAccess(req.user, script.project); assertInboxManager(req.body, workspaceRole); assertApprovalVersion(req.body, script); if (script.archivedAt) throw new AppError('Script đã lưu trữ. Hãy khôi phục trước khi duyệt.', 409); if (script.status === 'Approved') throw new AppError('Revision đã duyệt là bất biến. Hãy tạo revision mới để thay đổi.', 409); if (!['Approved', 'Rejected'].includes(req.body.status)) throw new AppError('status phải là Approved hoặc Rejected.', 400); if (req.body.status === 'Approved' && script.status !== 'Validated') throw new AppError('Script phải Validate thành công trước khi duyệt.', 409); if (req.body.status === 'Rejected' && !String(req.body.reviewNote || '').trim()) throw new AppError('Cần nhập lý do từ chối.', 400); if (req.body.status === 'Approved') await assertCurrentForApproval(script); script.status = req.body.status; script.codeHash = hashCode(script.code); script.reviewNote = String(req.body.reviewNote || '').trim().slice(0, 2000); script.approvedBy = req.body.status === 'Approved' ? req.user._id : null; script.approvedAt = req.body.status === 'Approved' ? new Date() : null; await script.save(); send(res, script); };

const setScriptArchive = async (req, res, archived) => {
  const script = await AutomationScript.findById(req.params.id);
  if (!script) throw new AppError('Script không tồn tại.', 404);
  await access(req, script.project);
  const root = script.rootScript || script._id;
  const family = { project: script.project, $or: [{ _id: root }, { rootScript: root }] };
  const update = archived
    ? { archivedAt: new Date(), archivedBy: req.user._id }
    : { archivedAt: null, archivedBy: null };
  const result = await AutomationScript.updateMany(family, { $set: update });
  send(res, { rootScript: root, archived, updated: result.modifiedCount });
};
const archiveScript = async (req, res) => setScriptArchive(req, res, true);
const restoreScript = async (req, res) => setScriptArchive(req, res, false);

const uniqueIds = (value, field, limit = 50) => {
  if (!Array.isArray(value) || !value.length) throw new AppError(`${field} phải là danh sách không rỗng.`, 400);
  const ids = [...new Set(value.map(String).filter(Boolean))];
  if (ids.length > limit) throw new AppError(`Mỗi lần chỉ xử lý tối đa ${limit} ${field}.`, 400);
  return ids;
};
const summarize = (items) => ({ total: items.length, succeeded: items.filter((item) => item.ok).length, failed: items.filter((item) => !item.ok).length });
const runBulk = async (ids, worker, key) => {
  const results = [];
  for (const id of ids) {
    try { results.push({ [key]: id, ok: true, value: await worker(id) }); }
    catch (error) { results.push({ [key]: id, ok: false, error: error.message || 'Không thể xử lý.' }); }
  }
  return { summary: summarize(results), items: results };
};
async function suiteInputs(req, suiteId, environmentId) {
  const { SuiteInput } = require('../services/automationInputService');
  if (!suiteId || !environmentId) throw new AppError('Chọn Test Suite và môi trường.', 422);
  const suite = await TestSuite.findById(suiteId);
  if (!suite) throw new AppError('Test Suite không tồn tại.', 404);
  await access(req, suite.project);
  if (!await TestEnvironment.exists({ _id: environmentId, project: suite.project })) throw new AppError('Môi trường không thuộc Project của Suite.', 422);
  return { SuiteInput, key: { suite: suite._id, environment: environmentId } };
}

const getSuiteInputs = async (req, res) => {
  const { SuiteInput, key } = await suiteInputs(req, req.params.suite, req.query.environment);
  const saved = await SuiteInput.findOne(key).lean();
  send(res, { shared: saved?.fields || [], cases: saved?.caseFields || {} });
};
const saveSuiteInputs = async (req, res) => {
  const { SuiteInput, key } = await suiteInputs(req, req.params.suite, req.body.environment);
  const fields = require('../services/automationInputService').normalizeInputs(req.body.fields);
  await SuiteInput.updateOne(key, { $set: { fields } }, { upsert: true });
  send(res, fields);
};

const saveCaseInputs = async (req, res) => {
  const { SuiteInput, key } = await suiteInputs(req, req.params.suite, req.body.environment);
  const caseId = req.params.testCase;
  if (!await TestCase.exists({ _id: caseId, testSuite: key.suite })) throw new AppError('Test Case không thuộc Suite.', 422);
  const fields = require('../services/automationInputService').normalizeInputs(req.body.fields);
  await SuiteInput.updateOne(key, { $set: { ['caseFields.' + caseId]: fields } }, { upsert: true });
  send(res, fields);
};
const exportSuite = async (req, res) => {
  const ids = uniqueIds(req.body.scripts, 'revision', 500);
  const suite = await TestSuite.findById(req.params.suite);
  if (!suite) throw new AppError('Test Suite không tồn tại.', 404);
  await access(req, suite.project);
  const rows = await AutomationScript.find({ _id: { $in: ids }, project: suite.project, archivedAt: null })
    .populate('testCase', 'testCaseId title testSuite').lean();
  if (rows.length !== ids.length || rows.some((script) => String(script.testCase?.testSuite) !== String(suite._id))) {
    throw new AppError('Mọi revision phải thuộc cùng Test Suite và còn hiệu lực.', 422);
  }
  if (new Set(rows.map((script) => String(script.testCase._id))).size !== rows.length) throw new AppError('Chọn một revision cho mỗi Test Case.', 422);
  const archive = await require('../services/automationProjectExport').createProjectArchive({ suite, scripts: rows });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="automation-suite.zip"');
  res.send(archive);
};

async function casePreparation(preparation, id, suiteId, environment) {
  const { SuiteInput, mergeInputs } = require('../services/automationInputService');
  const input = preparation?.cases?.[id] || {};
  const saved = (preparation?.shared === undefined || input.inputs === undefined) ? await SuiteInput.findOne({ suite: suiteId, environment }).lean() : null;
  const shared = preparation?.shared ?? saved?.fields;
  return {
    ...input, systemProfile: preparation?.systemProfile, inputMode: 'confirmed',
    inputs: mergeInputs(shared, input.inputs ?? saved?.caseFields?.[id]),
    extraRoles: (Array.isArray(input.steps) ? input.steps : []).filter((step) => step?.action === 'session').map((step) => step.value),
  };
}

const bulkGenerate = async (req, res) => {
  if (!req.body.environment) throw new AppError('Hãy chọn Environment Ready dùng để phân tích giao diện.', 400);
  const ids = uniqueIds(req.body.testCases, 'Test Case');
  const engine = Object.hasOwn(automationEngines, req.body.engine) ? req.body.engine : 'Playwright';
  const result = await runBulk(ids, async (id) => {
    const testCase = await TestCase.findById(id).populate('testSuite', 'project');
    if (!testCase) throw new AppError('Test Case không tồn tại.', 404);
    if (!testCase.testSuite?.project) throw new AppError('Test Case chưa thuộc Test Suite hợp lệ.', 409);
    await access(req, testCase.testSuite.project);
    if (req.body.project && String(testCase.testSuite.project) !== String(req.body.project)) throw new AppError('Test Case không thuộc Project đang chọn.', 400);
    const preparation = await casePreparation(req.body.preparation, id, testCase.testSuite._id, req.body.environment);
    return generateScript({ testCaseId: id, engine, environmentId: req.body.environment, userId: req.user._id, preparation, manualOnly: req.body.manualOnly === true });
  }, 'testCase');
  send(res, result, result.summary.failed ? 207 : 201);
};
const checkInputs = async (req, res) => {
  const { resolvePreparation } = require('../services/automationPreparationService');
  const { project, environment, engine, preparation = {} } = req.body;
  await access(req, project);
  if (!environment || !Object.hasOwn(automationEngines, engine)) throw new AppError('Chọn Environment Ready và engine.', 422);
  const env = await TestEnvironment.findOne({ _id: environment, project });
  if (require('../services/foodRushDashboardScript').isOriginalFoodRushUrl(env?.targetUrl)) throw new AppError('Chọn FoodRush Sandbox để kiểm thử.', 422);
  const ids = uniqueIds(req.body.testCases, 'Test Case');
  if (req.body.observe === true && ids.length !== 1) throw new AppError('Chọn một Test Case để quan sát giao diện.', 422);
  const verified = new Map();
  let environmentSecrets;
  send(res, await runBulk(ids, async (id) => {
    const testCase = await TestCase.findById(id).populate('testSuite', 'project');
    if (String(testCase?.testSuite?.project) !== String(project) || !['Approved', 'Active'].includes(testCase.status)) {
      throw new AppError('Test Case chưa được duyệt hoặc chưa thuộc Project.', 422);
    }
    const input = await casePreparation(preparation, id, testCase.testSuite._id, environment);
    const resolved = await resolvePreparation({ environment: env, input, engine, testCase, project });
    if (req.body.observe === true) {
      return require('../services/automationObservationService').observePreparation(env, resolved, input.steps || []);
    }
    const commands = resolveAuthoredSteps(input.steps, { ...testCase.toObject(), preparation: resolved }, resolved.entryPath);
    const missing = new Set(resolved.inputs.filter((field) => field.state === 'missing').map((field) => field.name));
    const available = new Set(resolved.inputs.filter((field) => !['missing', 'skip'].includes(field.state)).map((field) => field.name));
    for (const [index, command] of (commands || []).entries()) {
      if (!['fill', 'select'].includes(command.automationAction) || !command.value.startsWith('$')) continue;
      const reference = command.value.slice(1);
      if (reference.startsWith('secret:')) {
        environmentSecrets ||= EnvironmentSecret.find({ environment: env._id }).distinct('name').exec();
        if (!(await environmentSecrets).includes(reference.slice(7))) missing.add(reference);
      } else if (!available.has(reference)) {
        missing.add(reference.startsWith('REQUIRED_INPUT_') ? 'dữ liệu cho lệnh ' + (index + 1) : reference);
      }
    }
    if (missing.size) throw new AppError('Chưa cung cấp: ' + [...missing].join(', '), 422);
    const key = JSON.stringify([resolved.systemProfile, resolved.role, resolved.entryPath, resolved.setup?.selector, resolved.setup?.expected]);
    if (!verified.has(key)) {
      verified.set(key, (async () => {
        const login = await require('../services/automationPreparationService').loginConfiguration(env._id, resolved.loginProfile);
        await require('../services/webAnalyzerService').analyzeWebPage({ targetUrl: resolved.entryPath, login, sessionOnly: true, verification: resolved.setup });
      })());
    }
    await verified.get(key);
    return { role: resolved.role, entryPath: resolved.entryPath };
  }, 'testCase'));
};

const preparationProfiles = async (req, res) => {
  const { SystemProfile } = require('../models');
  await access(req, req.query.project);
  send(res, await SystemProfile.find({ project: req.query.project, status: { $ne: 'Archived' } }).select('name roles status').sort('name'));
};

const createPreparationProfile = async (req, res) => {
  const { SystemProfile } = require('../models');
  await access(req, req.body.project);
  const name = String(req.body.name || '').trim();
  const roles = [...new Set((Array.isArray(req.body.roles) ? req.body.roles : []).map((role) => String(role.name || '').trim()))];
  if (!name || name.length > 200 || roles.length > 20 || roles.some((role) => !role || role.length > 100 || /^guest$/i.test(role))) throw new AppError('Kiểm tra tên hệ thống và tên các vai trò.', 422);
  send(res, await SystemProfile.create({
    project: req.body.project, name, roles: roles.map((role) => ({ name: role })), mode: 'SystemProfile', status: 'Ready',
    workflow: { status: 'Paused', lastStep: 'runtime' }, createdBy: req.user._id,
  }), 201);
};

const configureLogin = async (req, res) => {
  const { systemProfileFor, sameOriginUrl } = require('../services/automationPreparationService');
  const environment = await TestEnvironment.findById(req.params.id);
  if (!environment) throw new AppError('Environment không tồn tại.', 404);
  await access(req, environment.project);
  const profile = await systemProfileFor(environment.project, req.body.systemProfile);
  const login = { systemProfile: profile._id, role: String(req.body.role || '').trim() };
  if (!profile.roles?.some((item) => item.name === login.role) || login.role === 'guest') throw new AppError('Chọn vai trò trong System Profile.', 422);
  for (const key of ['loginPath', 'successPath', 'usernameSelector', 'passwordSelector', 'submitSelector', 'successSelector', 'usernameSecret', 'passwordSecret']) {
    login[key] = String(req.body[key] || '').trim();
    if (!login[key] || login[key].length > 500) throw new AppError('Điền đầy đủ hồ sơ đăng nhập.', 422);
  }
  login.loginPath = sameOriginUrl(login.loginPath, environment.targetUrl).href;
  login.successPath = sameOriginUrl(login.successPath, environment.targetUrl).href;
  if (![login.usernameSecret, login.passwordSecret].every((name) => /^[A-Z][A-Z0-9_]{0,63}$/.test(name))) throw new AppError('Chọn tên secret đã lưu trong Environment.', 422);
  const existing = environment.loginProfiles.findIndex((item) => String(item.systemProfile) === String(profile._id) && item.role === login.role);
  if (existing < 0) environment.loginProfiles.push(login);
  else environment.loginProfiles.set(existing, login);
  await environment.save();
  send(res, environment.loginProfiles);
};

const checkLogin = async (req, res) => {
  const { resolvePreparation, loginConfiguration } = require('../services/automationPreparationService');
  const env = await TestEnvironment.findById(req.params.id);
  if (!env) throw new AppError('Environment không tồn tại.', 404);
  await access(req, env.project);
  if (require('../services/foodRushDashboardScript').isOriginalFoodRushUrl(env.targetUrl)) throw new AppError('Chọn FoodRush Sandbox để kiểm thử.', 422);
  const { loginProfile } = await resolvePreparation({ environment: env, input: req.body, engine: 'Playwright', project: env.project });
  if (!loginProfile) throw new AppError('Chọn hồ sơ đăng nhập cần kiểm tra.', 422);
  const login = await loginConfiguration(env._id, loginProfile);
  await require('../services/webAnalyzerService').analyzeWebPage({ targetUrl: env.targetUrl, login, sessionOnly: true });
  send(res, { verified: true });
};
const inspectLogin = async (req, res) => {
  const { sameOriginUrl } = require('../services/automationPreparationService');
  const env = await TestEnvironment.findById(req.params.id);
  if (!env) throw new AppError('Environment không tồn tại.', 404);
  await access(req, env.project);
  const url = sameOriginUrl(req.body.loginPath, env.targetUrl);
  if (require('../services/foodRushDashboardScript').isOriginalFoodRushUrl(url.href)) throw new AppError('Chọn FoodRush Sandbox để kiểm thử.', 422);
  const { page, finalUrl } = await require('../services/webAnalyzerService').analyzeWebPage({
    targetUrl: url.href, artifactNamespace: String(req.user._id),
  });
  sameOriginUrl(finalUrl, env.targetUrl);
  const controls = [...page.inputs, ...page.buttons].filter((item) => !item.disabled && item.cssLocator)
    .map((item) => ({ selector: item.cssLocator, label: item.label || item.text || item.cssLocator, type: item.type }));
  send(res, controls);
};
const bulkValidate = async (req, res) => {
  const ids = uniqueIds(req.body.scripts, 'script');
  const result = await runBulk(ids, async (id) => {
    const script = await AutomationScript.findById(id);
    if (!script) throw new AppError('Script không tồn tại.', 404);
    await access(req, script.project);
    if (script.archivedAt) throw new AppError('Script đã lưu trữ.', 409);
    if (req.body.project && String(script.project) !== String(req.body.project)) throw new AppError('Script không thuộc Project đang chọn.', 400);
    return validateScript(script);
  }, 'script');
  send(res, result, result.summary.failed ? 207 : 200);
};
const bulkReview = async (req, res) => {
  const ids = uniqueIds(req.body.scripts, 'script');
  if (!['Approved', 'Rejected'].includes(req.body.status)) throw new AppError('status phải là Approved hoặc Rejected.', 400);
  const note = String(req.body.reviewNote || '').trim().slice(0, 2000);
  if (req.body.status === 'Rejected' && !note) throw new AppError('Cần nhập lý do từ chối.', 400);
  const result = await runBulk(ids, async (id) => {
    const script = await AutomationScript.findById(id);
    if (!script) throw new AppError('Script không tồn tại.', 404);
    await access(req, script.project);
    if (script.archivedAt) throw new AppError('Script đã lưu trữ.', 409);
    if (req.body.project && String(script.project) !== String(req.body.project)) throw new AppError('Script không thuộc Project đang chọn.', 400);
    if (req.body.status === 'Approved' && script.status !== 'Validated') throw new AppError('Chỉ script đã Validate thành công mới được duyệt.', 409);
    if (script.status === 'Approved') throw new AppError('Revision đã duyệt là bất biến. Hãy tạo revision mới để thay đổi.', 409);
    if (req.body.status === 'Approved') await assertCurrentForApproval(script);
    script.status = req.body.status;
    script.codeHash = hashCode(script.code);
    script.reviewNote = note;
    script.approvedBy = req.body.status === 'Approved' ? req.user._id : null;
    script.approvedAt = req.body.status === 'Approved' ? new Date() : null;
    return script.save();
  }, 'script');
  send(res, result, result.summary.failed ? 207 : 200);
};
const listEnvironments = async (req, res) => {
  if (!req.query.project) throw new AppError('project là bắt buộc.', 400);
  await access(req, req.query.project);
  send(res, await TestEnvironment.find({ project: req.query.project }).populate('integration', 'displayName status').sort('-createdAt'));
};
const createEnvironment = async (req, res) => {
  await access(req, req.body.project);
  if (!req.body.name || !req.body.kind) throw new AppError('name và kind là bắt buộc.', 400);
  if (req.body.kind === 'StaticUrl' && !/^https?:\/\//i.test(req.body.targetUrl || '')) throw new AppError('Target URL phải bắt đầu bằng http:// hoặc https://.', 400);
  let repository; let docker;
  if (req.body.kind === 'DockerGitHub') {
    const fullName = String(req.body.repository?.fullName || '');
    const ref = String(req.body.repository?.ref || 'main');
    if (!req.body.integration || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName)) throw new AppError('GitHub integration và repository hợp lệ là bắt buộc.', 400);
    const [connection, project] = await Promise.all([
      IntegrationConnection.findById(req.body.integration),
      Project.findById(req.body.project).select('workspace'),
    ]);
    assertGithubConnectionForProject(connection, project, { connected: true });
    if (!/^(?!-)[A-Za-z0-9._\/-]+$/.test(ref) || ref.includes('..')) throw new AppError('Tên branch/ref không hợp lệ.', 400);
    const dockerfile = String(req.body.docker?.dockerfile || 'Dockerfile');
    const context = String(req.body.docker?.context || '.');
    if (dockerfile.includes('..') || context.includes('..') || /^[/\\]/.test(dockerfile) || /^[/\\]/.test(context)) throw new AppError('Docker path phải nằm trong repository.', 400);
    const [owner, repo] = fullName.split('/'); const runtimeFiles = await findRuntimeFiles(connection._id, owner, repo, ref);
    if (!runtimeFiles.length) throw new AppError('Repository chưa có Dockerfile/Compose hoặc package.json để tạo cấu hình Node.js tạm thời. Hãy thêm cấu hình chạy, hoặc dùng URL staging có sẵn.', 422);
    if (!runtimeFiles.some((item) => item.path === dockerfile)) throw new AppError(`Không tìm thấy ${dockerfile} trong repository tại branch ${ref}.`, 422);
    const commitSha = String(req.body.repository?.commitSha || ''); if (commitSha && !/^[a-f0-9]{7,40}$/i.test(commitSha)) throw new AppError('Commit SHA không hợp lệ.', 400);
    repository = { fullName, cloneUrl: `https://github.com/${fullName}.git`, ref, commitSha, pullRequestNumber: req.body.repository?.pullRequestNumber || null };
    docker = { dockerfile, context, containerPort: Number(req.body.docker?.containerPort || 3000) };
  }
  const targetUrl = req.body.kind === 'StaticUrl' ? normalizeStaticTargetUrl(req.body.targetUrl) : '';
  const stage = environmentStages.has(req.body.stage) ? req.body.stage : 'Staging';
  const env = await TestEnvironment.create({ project: req.body.project, name: req.body.name, kind: req.body.kind, stage, targetUrl, integration: req.body.integration || null, repository, docker, ...normalizeHealth(req.body), expiresAt: req.body.expiresAt || null, autoBuildOnPush: req.body.autoBuildOnPush !== false, autoBuildOnPullRequest: req.body.autoBuildOnPullRequest !== false, autoRetest: Boolean(req.body.autoRetest), autoAnalyze: req.body.autoAnalyze !== false, createdBy: req.user._id });
  send(res, env, 201);
};
const updateEnvironment = async (req, res) => {
  const env = await TestEnvironment.findById(req.params.id);
  if (!env) throw new AppError('Environment không tồn tại.', 404);
  await access(req, env.project);
  if (env.status === 'Provisioning') throw new AppError('Không thể sửa khi Environment đang Provision.', 409);
  if (env.kind !== 'StaticUrl') throw new AppError('Chỉ môi trường dùng website có sẵn mới được sửa URL tại đây.', 409);
  const name = String(req.body.name || '').trim();
  const rawTargetUrl = String(req.body.targetUrl || '').trim();
  if (!name) throw new AppError('Tên môi trường là bắt buộc.', 400);
  if (!/^https?:\/\//i.test(rawTargetUrl)) throw new AppError('Target URL phải bắt đầu bằng http:// hoặc https://.', 400);
  env.name = name;
  env.targetUrl = normalizeStaticTargetUrl(rawTargetUrl);
  if (req.body.stage && !environmentStages.has(req.body.stage)) throw new AppError('Loại môi trường không hợp lệ.', 400);
  env.stage = req.body.stage || env.stage;
  Object.assign(env, normalizeHealth({ healthCheckPath: req.body.healthCheckPath ?? env.healthCheckPath, healthExpectedStatus: req.body.healthExpectedStatus ?? env.healthExpectedStatus, healthExpectedText: req.body.healthExpectedText ?? env.healthExpectedText }));
  env.status = 'Draft';
  env.lastError = '';
  env.healthCheckStatus = 'Unknown';
  env.readyAt = null;
  await env.save();
  send(res, env);
};
const provisionEnvironment = async (req, res) => {
  const env = await TestEnvironment.findById(req.params.id); if (!env) throw new AppError('Environment không tồn tại.', 404);
  await access(req, env.project); if (env.status === 'Provisioning') throw new AppError('Environment đang được dựng.', 409);
  env.status = 'Draft'; await env.save(); const build = await enqueueProvision(env._id, req.user._id); send(res, { environment: env, build }, 202, { message: 'Đã đưa EnvironmentBuild vào hàng đợi.' });
};
const stop = async (req, res) => { const env = await TestEnvironment.findById(req.params.id); if (!env) throw new AppError('Environment không tồn tại.', 404); await access(req, env.project); send(res, await stopEnvironment(env)); };
const status = async (_req, res) => send(res, await dockerStatus());
const repos = async (req, res) => {
  await githubAccess(req);
  const page = Math.max(1, Number(req.query.page) || 1);
  const perPage = Math.min(48, Math.max(12, Number(req.query.perPage) || 24));
  const items = await githubRequest(req.params.integrationId, `/user/repos?per_page=${perPage}&page=${page}&sort=updated`);
  send(res, { items: items.map((x) => ({ id: x.id, fullName: x.full_name, cloneUrl: x.clone_url, defaultBranch: x.default_branch, private: x.private })), page, perPage, hasMore: items.length === perPage });
};
const branches = async (req, res) => { await githubAccess(req); send(res, (await githubRequest(req.params.integrationId, `/repos/${req.params.owner}/${req.params.repo}/branches?per_page=100`)).map((x) => ({ name: x.name, sha: x.commit.sha }))); };
const commits = async (req, res) => { await githubAccess(req); send(res, (await githubRequest(req.params.integrationId, `/repos/${req.params.owner}/${req.params.repo}/commits?per_page=50${req.query.sha ? `&sha=${encodeURIComponent(req.query.sha)}` : ''}`)).map((x) => ({ sha: x.sha, message: x.commit.message, authoredAt: x.commit.author?.date, author: x.author?.login || x.commit.author?.name, url: x.html_url }))); };
const pulls = async (req, res) => { await githubAccess(req); send(res, (await githubRequest(req.params.integrationId, `/repos/${req.params.owner}/${req.params.repo}/pulls?state=open&per_page=50`)).map((x) => ({ number: x.number, title: x.title, headRef: x.head.ref, headSha: x.head.sha, baseRef: x.base.ref, author: x.user?.login, url: x.html_url }))); };
const runtimeFiles = async (req, res) => { await githubAccess(req); send(res, await findRuntimeFiles(req.params.integrationId, req.params.owner, req.params.repo, req.query.ref || 'HEAD')); };
const sourceFiles = async (req, res) => { await githubAccess(req); const system = req.query.purpose === 'system'; send(res, await listRepositoryFiles({ integrationId: req.params.integrationId, owner: req.params.owner, repo: req.params.repo, ref: req.query.ref || 'HEAD', purpose: system ? 'system' : 'requirements', includeMetadata: system })); };

module.exports = { assertCurrentForApproval, exportSuite, getSuiteInputs, saveSuiteInputs, saveCaseInputs, preparationProfiles, createPreparationProfile, checkInputs, configureLogin, checkLogin, inspectLogin, listScripts, createScript, bulkGenerate, downloadScript, validate, bulkValidate, reviewScript, bulkReview, archiveScript, restoreScript, listEnvironments, createEnvironment, updateEnvironment, provisionEnvironment, stop, status, repos, branches, commits, pulls, runtimeFiles, sourceFiles };
