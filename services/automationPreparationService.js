const { createHash } = require('node:crypto');
const { SystemProfile, EnvironmentSecret, UseCase } = require('../models');
const { Dataset, Fixture } = require('../models/execution-automation/AutomationResources');
const { decryptCredential } = require('./integrationCredentialService');
const { AppError } = require('../utils/http');
const { normalizeInputs } = require('./automationInputService');

function sameOriginUrl(value, base) {
  const url = URL.parse(value, base);
  if (!url || url.origin !== new URL(base).origin || url.username || url.password) {
    throw new AppError('URL phải thuộc cùng website với Environment.', 422);
  }
  return url;
}

async function systemProfileFor(project, id) {
  const profile = id && await SystemProfile.findOne({ _id: id, project, status: { $ne: 'Archived' } }).lean();
  if (!profile) throw new AppError('Chọn hoặc tạo System Profile cho Project này.', 422);
  return profile;
}

async function resolvePreparation({ environment, input, engine, testCase, project }) {
  if (!environment?.targetUrl || environment.status !== 'Ready') throw new AppError('Chọn Environment Ready trước khi kiểm tra đầu vào.', 422);
  const profileId = input.systemProfile || testCase?.e2e?.systemProfile;
  const profile = profileId ? await systemProfileFor(project, profileId) : null;
  const useCase = input.role ? null : testCase?.e2e?.useCase && await UseCase.findById(testCase.e2e.useCase).select('actor').lean();
  const actor = String(useCase?.actor || '').trim();
  const matchedRole = profile?.roles?.find((item) => String(item.name || '').toLowerCase() === actor.toLowerCase());
  const inheritedRole = /^(guest|khách|anonymous)$/iu.test(actor) ? 'guest' : matchedRole?.name;
  const role = input.role || inheritedRole || 'guest';

  const loginProfile = role === 'guest' ? null : environment.loginProfiles?.find(
    (item) => item.role === role && String(item.systemProfile) === String(profile?._id),
  );
  if (role !== 'guest' && !profile?.roles?.some((item) => item.name === role)) throw new AppError('Vai trò không thuộc System Profile đã chọn.', 422);
  if (role !== 'guest' && !loginProfile) throw new AppError(`Thiếu hồ sơ đăng nhập “${role}” trong Environment.`, 422);
  if (testCase && !testCase.testSteps?.some((step) => String(step.expectedResult || '').trim())) {
    throw new AppError('Test Case thiếu kết quả mong đợi. Bổ sung kết quả cần kiểm tra trước khi sinh script.', 422);
  }
  const incompleteStep = testCase?.testSteps?.find((step) => !String(step.action || '').trim() || !String(step.expectedResult || '').trim());
  if (incompleteStep) throw new AppError(`Bước ${incompleteStep.stepNumber} cần thao tác và kết quả mong đợi.`, 422);
  const inputMode = input.inputMode === 'confirmed' ? 'confirmed' : undefined;
  const inputs = inputMode ? normalizeInputs(input.inputs) : undefined;
  const extraRoles = inputMode ? [...new Set(input.extraRoles || [])] : [];
  if (extraRoles.length > 10 || extraRoles.some((name) => !['guest', ...profile?.roles?.map((item) => item.name) || []].includes(name))) {
    throw new AppError('Chọn vai trò của từng chặng từ hồ sơ môi trường.', 422);
  }
  const roleProfiles = new Map(extraRoles.filter((name) => name !== 'guest').map((name) => [name, environment.loginProfiles?.find(
    (item) => item.role === name && String(item.systemProfile) === String(profile?._id),
  )]));
  for (const [name, entry] of roleProfiles) if (!entry) throw new AppError('Thiếu hồ sơ đăng nhập “' + name + '”.', 422);
  const setup = inputMode && input.setup && (input.setup.note || input.setup.selector) ? {
    note: String(input.setup.note || '').trim().slice(0, 1000),
    confirmed: input.setup.confirmed === true,
    selector: String(input.setup.selector || '').trim().slice(0, 500),
    expected: String(input.setup.expected || '').trim().slice(0, 500),
  } : undefined;
  if (setup && !setup.confirmed && !setup.selector) throw new AppError('Xác nhận đã chuẩn bị dữ liệu hoặc cung cấp CSS selector để kiểm tra điều kiện trước khi chạy.', 422);
  const entryPath = input.entryPath || testCase?.e2e?.routeCoverage?.find((value) => typeof value === 'string' && (value.startsWith('/') || /^https?:/i.test(value))) || '';
  const entryUrl = sameOriginUrl(entryPath || environment.targetUrl, environment.targetUrl);
  const [dataset, fixture, secrets] = await Promise.all([
    input.dataset && Dataset.findOne({ _id: input.dataset, project }).lean(),
    input.fixture && Fixture.findOne({ _id: input.fixture, project, environment: environment._id }).lean(),
    loginProfile && EnvironmentSecret.find({ environment: environment._id, name: { $in: [loginProfile.usernameSecret, loginProfile.passwordSecret] } }).select('name rotatedAt').lean(),
  ]);
  if (input.dataset && !dataset?.rowCount) throw new AppError('Bộ dữ liệu đã chọn không có dòng dùng được trong Project.', 422);
  const dataRow = Number(input.dataRow || 0);
  if (!Number.isInteger(dataRow) || dataRow < 0 || dataRow >= (dataset?.rowCount || 1)) throw new AppError('Dòng dữ liệu không nằm trong bộ dữ liệu đã chọn.', 422);
  if (input.fixture && !fixture) throw new AppError('Cách chuẩn bị và dọn dữ liệu phải thuộc Environment đã chọn.', 422);
  if (loginProfile && ![loginProfile.usernameSecret, loginProfile.passwordSecret].every((name) => secrets.some((item) => item.name === name))) {
    throw new AppError(`Hồ sơ “${role}” thiếu secret tài khoản hoặc mật khẩu.`, 422);
  }
  const namedSecrets = [...new Set([
    ...(inputs || []).filter((field) => field.state === 'secret').map((field) => field.value),
    ...[...roleProfiles.values()].flatMap((entry) => [entry.usernameSecret, entry.passwordSecret]),
  ])].sort();
  const inputSecrets = namedSecrets.length ? await EnvironmentSecret.find({ environment: environment._id, name: { $in: namedSecrets } }).select('name rotatedAt').lean() : [];
  for (const name of namedSecrets) if (!inputSecrets.some((secret) => secret.name === name)) throw new AppError('Thiếu secret ' + name + ' trong môi trường.', 422);
  const inputHash = createHash('sha256').update(JSON.stringify({
    environment: String(environment._id), url: environment.targetUrl, role, entry: entryUrl.href,
    ...(inputMode && { inputs, setup, roles: [...roleProfiles], inputSecrets: inputSecrets.sort((a, b) => a.name.localeCompare(b.name)).map((item) => [item.name, item.rotatedAt]) }),
    login: loginProfile?.toObject?.() || loginProfile,
    dataset: [String(dataset?._id || ''), dataset?.updatedAt, dataRow], fixture: [String(fixture?._id || ''), fixture?.updatedAt],
    secrets: (secrets || []).sort((a, b) => a.name.localeCompare(b.name)).map((item) => [item.name, item.rotatedAt]),
  })).digest('hex');
  return { systemProfile: profile?._id, role, entryPath: entryUrl.href, dataset: dataset?._id, fixture: fixture?._id,
    inputHash, loginProfile, dataRow, datasetColumns: dataset?.columns || [], inputMode, inputs, setup, extraRoles, roleProfiles };
}

async function loginConfiguration(environmentId, profile) {
  if (!profile) return undefined;
  const names = [profile.usernameSecret, profile.passwordSecret];
  const secrets = await EnvironmentSecret.find({ environment: environmentId, name: { $in: names } }).select('+valueCiphertext');
  const read = (name) => decryptCredential(secrets.find((item) => item.name === name)?.valueCiphertext);
  const username = read(names[0]);
  const password = read(names[1]);
  if (!username || !password) throw new AppError('Hồ sơ đăng nhập thiếu secret. Kiểm tra cấu hình Environment.', 422);
  return { ...(profile.toObject?.() || profile), username, password };
}

module.exports = { resolvePreparation, systemProfileFor, sameOriginUrl, loginConfiguration };
