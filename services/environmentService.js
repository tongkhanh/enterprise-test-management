const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const Docker = require('dockerode');
const yaml = require('js-yaml');
const { TestEnvironment, EnvironmentBuild, EnvironmentSecret, ExecutionArtifact, IntegrationConnection } = require('../models');
const { decryptCredential } = require('./integrationCredentialService');
const { AppError } = require('../utils/http');
const run = promisify(execFile);
const docker = new Docker(process.env.DOCKER_HOST ? { host: process.env.DOCKER_HOST } : undefined);
const workRoot = path.resolve(process.env.ENVIRONMENT_WORK_ROOT || path.join(__dirname, '..', 'storage', 'environment-workspaces'));
const artifactRoot = path.resolve(path.join(__dirname, '..', 'storage', 'environment-artifacts'));
const generatedNodeDockerfile = 'ETMS.generated.Node.Dockerfile';
const command = (file, args, options = {}) => run(file, args, { timeout: options.timeout || 120000, maxBuffer: 20 * 1024 * 1024, ...options });
const safeLog = (value) => String(value || '').replace(/(Authorization:\s*Basic\s+|Bearer|token|password|secret)\s*[^\s]+/gi, '$1***').slice(-450000);
const append = async (build, text) => { build.logs = `${build.logs || ''}${safeLog(text)}\n`.slice(-450000); await build.save({ validateBeforeSave: false }); };
const ensureBuildActive = async (build) => { if (await EnvironmentBuild.exists({ _id: build._id, status: 'Cancelled' })) { const error = new Error('Environment build đã được hủy.'); error.cancelled = true; throw error; } };
// GitHub's smart-HTTP Git endpoint expects Basic authentication. Keep the PAT
// only in Git's in-memory request header; never place it in the clone URL.
const githubGitAuthConfig = (token) => `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;

async function dockerStatus() {
  try { const info = await docker.info(); return { available: true, version: (await docker.version()).Version, containers: info.Containers, images: info.Images }; }
  catch { return { available: false, error: 'Docker Engine chưa sẵn sàng. Hãy cài/mở Docker Desktop rồi thử lại.' }; }
}
async function githubRequest(integrationId, endpoint) {
  const integration = await IntegrationConnection.findById(integrationId).select('+credentialCiphertext');
  if (!integration || integration.provider !== 'GitHub') throw new AppError('GitHub integration không tồn tại.', 404);
  const token = decryptCredential(integration.credentialCiphertext);
  const response = await fetch(`https://api.github.com${endpoint}`, { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'ETMS-Automation-Lab' } });
  if (!response.ok) throw new AppError(`GitHub API ${response.status}: ${(await response.text()).slice(0, 300)}`, 502);
  return response.json();
}
async function detectRuntime(dir, preferred = {}) {
  const exists = (name) => fs.access(path.join(dir, name)).then(() => true).catch(() => false);
  const selected = preferred.dockerfile || '';
  if (selected && /(^|\/)(docker-)?compose\.ya?ml$/i.test(selected) && await exists(selected)) { const parsed = yaml.load(await fs.readFile(path.join(dir, selected), 'utf8')) || {}; const service = Object.keys(parsed.services || {})[0]; if (!service) throw new Error('Compose file không có service.'); validateComposePolicy(parsed); return { mode: 'compose', composeFile: selected, service }; }
  const candidates = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'];
  const composeFile = (await Promise.all(candidates.map(async (name) => (await exists(name) ? name : null)))).find(Boolean);
  if (composeFile) { const parsed = yaml.load(await fs.readFile(path.join(dir, composeFile), 'utf8')) || {}; const service = Object.keys(parsed.services || {})[0]; if (!service) throw new Error('Compose file không có service.'); validateComposePolicy(parsed); return { mode: 'compose', composeFile, service }; }
  const dockerfile = preferred.dockerfile || 'Dockerfile';
  if (await exists(dockerfile)) return { mode: 'dockerfile', dockerfile, context: preferred.context || '.' };
  throw new Error('Không tìm thấy Dockerfile hoặc Docker Compose trong repository.');
}
function validateComposePolicy(compose = {}) {
  for (const [name, service] of Object.entries(compose.services || {})) {
    if (service.privileged) throw new Error(`Compose service ${name}: privileged không được phép.`);
    for (const key of ['network_mode', 'pid', 'ipc', 'userns_mode']) if (String(service[key] || '').toLowerCase() === 'host') throw new Error(`Compose service ${name}: ${key}=host không được phép.`);
    if (service.devices?.length) throw new Error(`Compose service ${name}: devices không được phép.`);
    if (service.cap_add?.length) throw new Error(`Compose service ${name}: cap_add không được phép.`);
    const build = typeof service.build === 'string' ? { context: service.build } : (service.build || {});
    for (const value of [build.context, build.dockerfile]) if (value && (/^(?:[A-Za-z]:)?[\\/]/.test(value) || String(value).split(/[\\/]/).includes('..'))) throw new Error(`Compose service ${name}: build path phải nằm trong repository.`);
    for (const volume of service.volumes || []) {
      if (typeof volume === 'string' && (/^[A-Za-z]:[\\/]/.test(volume) || /^\//.test(volume))) throw new Error(`Compose service ${name}: host path không được phép.`);
      const source = typeof volume === 'string' ? volume.split(':')[0] : volume.source;
      const type = typeof volume === 'object' ? volume.type : '';
      if (!source) continue;
      if (/^(?:[A-Za-z]:)?[\\/]/.test(source) || String(source).split(/[\\/]/).includes('..') || /docker\.sock/i.test(source) || type === 'bind') throw new Error(`Compose service ${name}: chỉ cho phép named volume hoặc đường dẫn tương đối an toàn.`);
    }
  }
  return true;
}
async function createGeneratedNodeDockerfile(dir) {
  let pkg;
  try { pkg = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8')); } catch { throw new Error('Không thể tạo cấu hình Node.js tạm: repository không có package.json hợp lệ.'); }
  const scripts = pkg.scripts || {}; const command = scripts.start ? 'npm run start -- --host 0.0.0.0' : scripts.dev ? 'npm run dev -- --host 0.0.0.0' : '';
  if (!command) throw new Error('Không thể tạo cấu hình Node.js tạm: package.json cần có script start hoặc dev.');
  const source = `FROM node:20-alpine\nWORKDIR /app\nCOPY package*.json ./\nRUN npm ci --omit=dev || npm install\nCOPY . .\nENV HOST=0.0.0.0\nEXPOSE 3000\nCMD ["sh", "-c", "${command}"]\n`;
  await fs.writeFile(path.join(dir, generatedNodeDockerfile), source, { mode: 0o600 });
  return generatedNodeDockerfile;
}
const healthUrl = (env) => env.healthCheckPath ? new URL(env.healthCheckPath, env.targetUrl).toString() : env.targetUrl;
async function healthCheck(url, build, timeoutMs = 90000, expectedStatus = 200, expectedText = '') {
  const started = Date.now(); let lastError = '';
  while (Date.now() - started < timeoutMs) {
    try { const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5000) }); if (response.status !== expectedStatus) lastError = `HTTP ${response.status}, mong đợi ${expectedStatus}`; else if (expectedText) { const body = (await response.text()).slice(0, 100000); if (body.includes(expectedText)) return { ok: true, status: response.status }; lastError = `Response không chứa nội dung mong đợi: ${expectedText}`; } else return { ok: true, status: response.status }; } catch (error) { lastError = error.message; }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  await append(build, `Health check failed: ${lastError}`); return { ok: false, error: lastError };
}
async function createEnvironmentBuild({ environment, source = 'Manual', ref, commitSha, pullRequestNumber, requestedBy }) {
  // Mongo ObjectId values are objects too. Only reuse `environment` when it
  // is an already loaded Environment document; otherwise resolve the ID so
  // the Build always receives its required project reference.
  const env = environment?.project ? environment : await TestEnvironment.findById(environment); if (!env) throw new AppError('Environment không tồn tại.', 404);
  // Static URL environments have no Git repository. Provisioning them only
  // performs a health check, so repository metadata must remain optional.
  const repository = env.repository || {};
  const build = await EnvironmentBuild.create({ environment: env._id, project: env.project, source, ref: ref || repository.ref || '', commitSha: commitSha || repository.commitSha || '', pullRequestNumber: pullRequestNumber || (source === 'Manual' ? repository.pullRequestNumber : null) || null, requestedBy });
  const job = await require('./queueService').enqueueEnvironmentBuild(build._id);
  if (job) { build.jobId = job.id; await build.save(); } else setImmediate(() => provisionBuild(build._id).catch(console.error));
  return build;
}
async function provisionBuild(buildId, progress = async () => {}) {
  const build = await EnvironmentBuild.findById(buildId); if (!build) throw new Error('EnvironmentBuild không tồn tại.');
  const env = await TestEnvironment.findById(build.environment); if (!env) throw new Error('TestEnvironment không tồn tại.');
  const started = Date.now(); build.startedAt = new Date(); env.status = 'Provisioning'; env.lastError = ''; await Promise.all([build.save(), env.save()]); let dir;
  try {
    if (env.kind === 'StaticUrl') { build.status = 'HealthChecking'; build.progress = 70; await build.save(); const health = await healthCheck(healthUrl(env), build, 20000, Number(env.healthExpectedStatus || 200), env.healthExpectedText || ''); if (!health.ok) throw new Error(`Target URL không healthy: ${health.error}`); }
    else {
      if (!(await dockerStatus()).available) throw new Error('Docker Engine chưa sẵn sàng.');
      const integration = await IntegrationConnection.findById(env.integration).select('+credentialCiphertext'); if (!integration) throw new Error('Thiếu GitHub integration.');
      const token = decryptCredential(integration.credentialCiphertext); dir = path.join(workRoot, String(build._id)); await fs.mkdir(workRoot, { recursive: true }); await fs.rm(dir, { recursive: true, force: true });
      build.status = 'Cloning'; build.progress = 10; await build.save(); await progress(10);
      const authArg = githubGitAuthConfig(token);
      const cloneArgs = build.pullRequestNumber ? ['-c', authArg, 'clone', '--depth', '50', env.repository.cloneUrl, dir] : ['-c', authArg, 'clone', '--depth', '50', '--branch', build.ref || 'main', env.repository.cloneUrl, dir];
      const clone = await command('git', cloneArgs, { timeout: 240000 }); await append(build, clone.stdout || clone.stderr); await ensureBuildActive(build);
      if (build.pullRequestNumber) { await command('git', ['-c', authArg, 'fetch', 'origin', `pull/${build.pullRequestNumber}/head`], { cwd: dir }); await command('git', ['checkout', 'FETCH_HEAD'], { cwd: dir }); }
      else if (build.commitSha) await command('git', ['checkout', build.commitSha], { cwd: dir });
      const actualSha = (await command('git', ['rev-parse', 'HEAD'], { cwd: dir })).stdout.trim(); build.commitSha = actualSha; env.repository.commitSha = actualSha;
      if (env.docker?.dockerfile === generatedNodeDockerfile) { await createGeneratedNodeDockerfile(dir); await append(build, 'Generated temporary Node.js Dockerfile from package.json.'); }
      const runtime = await detectRuntime(dir, env.docker || {}); await append(build, `Detected ${runtime.mode}: ${runtime.composeFile || runtime.dockerfile}`);
      build.status = 'Building'; build.progress = 30; await build.save(); await progress(30);
      const name = `etms-${String(env._id).toLowerCase()}`; const networkName = `${name}-net`;
      await docker.getContainer(name).remove({ force: true }).catch(() => null); await docker.getNetwork(networkName).remove().catch(() => null); await docker.createNetwork({ Name: networkName, Driver: 'bridge' });
      const secrets = await EnvironmentSecret.find({ environment: env._id }).select('+valueCiphertext'); const secretValues = Object.fromEntries(secrets.map((item) => [item.name, decryptCredential(item.valueCiphertext)])); const envArgs = Object.entries(secretValues).flatMap(([key, value]) => ['-e', `${key}=${value}`]); let containerId;
      if (runtime.mode === 'compose') { const composeEnv = { ...process.env, ...secretValues }; const sourceCompose = yaml.load(await fs.readFile(path.join(dir, runtime.composeFile), 'utf8')) || {}; const securityFile = '.etms.compose.security.yml'; const securityServices = Object.fromEntries(Object.keys(sourceCompose.services || {}).map((service) => [service, { mem_limit: '1g', cpus: 1, pids_limit: 256, security_opt: ['no-new-privileges:true'], cap_drop: ['ALL'], ...(service === runtime.service && Object.keys(secretValues).length ? { environment: Object.fromEntries(Object.keys(secretValues).map((key) => [key, `\${${key}}`])) } : {}) }])); await fs.writeFile(path.join(dir, securityFile), yaml.dump({ services: securityServices }), { mode: 0o600 }); const composeArgs = ['compose', '-f', runtime.composeFile, '-f', securityFile, '-p', name]; const result = await command('docker', [...composeArgs, 'up', '-d', '--build'], { cwd: dir, timeout: 1200000, env: composeEnv }); await append(build, result.stdout || result.stderr); containerId = (await command('docker', [...composeArgs, 'ps', '-q', runtime.service], { cwd: dir, env: composeEnv })).stdout.trim(); }
      else { const imageTag = `${name}:${actualSha.slice(0, 12)}`; build.imageTag = imageTag; const result = await command('docker', ['build', '-f', runtime.dockerfile, '-t', imageTag, runtime.context], { cwd: dir, timeout: 1200000 }); await append(build, result.stdout || result.stderr); containerId = (await command('docker', ['run', '-d', '--name', name, '--network', networkName, '--memory', '1g', '--cpus', '1', '--pids-limit', '256', '--security-opt', 'no-new-privileges', ...envArgs, '-p', `127.0.0.1::${env.docker.containerPort}`, imageTag])).stdout.trim(); }
      await ensureBuildActive(build); if (!containerId) throw new Error('Không xác định được container ID.');
      build.status = 'Starting'; build.progress = 65; build.containerId = containerId; build.networkId = networkName; await build.save(); await progress(65);
      const container = docker.getContainer(containerId); const info = await container.inspect(); const binding = info.NetworkSettings.Ports?.[`${env.docker.containerPort}/tcp`]?.[0]; if (!binding?.HostPort) throw new Error(`Container chưa publish port ${env.docker.containerPort}.`);
      env.docker.containerId = containerId; env.docker.hostPort = Number(binding.HostPort); env.docker.imageTag = build.imageTag; env.docker.networkName = networkName;
      env.targetUrl = `http://${process.env.DOCKER_TARGET_HOST || '127.0.0.1'}:${binding.HostPort}/`; build.status = 'HealthChecking'; build.progress = 80; await Promise.all([build.save(), env.save()]); await progress(80);
      const health = await healthCheck(healthUrl(env), build, Number(env.healthCheckTimeoutMs || 90000), Number(env.healthExpectedStatus || 200), env.healthExpectedText || ''); if (!health.ok) throw new Error(`Health check thất bại: ${health.error}`);
      const rawLogs = await container.logs({ stdout: true, stderr: true, tail: 1000 }); let logText = rawLogs.toString('utf8'); for (const value of Object.values(secretValues)) if (String(value).length >= 4) logText = logText.split(String(value)).join('[REDACTED]'); const logs = Buffer.from(logText); await fs.mkdir(artifactRoot, { recursive: true }); const logPath = path.join(artifactRoot, `${build._id}-container.log`); await fs.writeFile(logPath, logs);
      await ExecutionArtifact.create({ project: env.project, environmentBuild: build._id, source: 'Docker', artifactType: 'Log', name: 'container.log', mimeType: 'text/plain', uri: logPath, size: logs.length, checksum: crypto.createHash('sha256').update(logs).digest('hex') });
    }
    await ensureBuildActive(build); build.status = 'Ready'; build.progress = 95; env.status = 'Ready'; env.readyAt = new Date(); env.lastHealthCheckAt = new Date(); env.healthCheckStatus = 'Healthy';
    if (env.autoAnalyze) { try { env.latestWebAnalysis = await require('./webAnalyzerService').analyzeWebPage({ targetUrl: env.targetUrl, artifactNamespace: String(env._id), allowPrivate: env.kind === 'DockerGitHub' }); } catch (error) { await append(build, `Web Analyzer warning: ${error.message}`); } }
    build.progress = 100; build.completedAt = new Date(); build.durationMs = Date.now() - started; await Promise.all([build.save(), env.save()]); await progress(100);
    if (env.expiresAt) require('./queueService').enqueueEnvironmentCleanup(env._id, Math.max(0, new Date(env.expiresAt).getTime() - Date.now())).catch(console.error);
    if (env.autoRetest) {
      const { AutomationScript } = require('../models');
      const { isScriptCurrent } = require('./automationScriptService');
      const scripts = await AutomationScript.find({ project: env.project, status: 'Approved', archivedAt: null })
        .populate('testCase', 'status updatedAt e2e.systemProfile quarantined')
        .sort({ revision: -1, approvedAt: -1 });
      const latest = new Map();
      for (const script of scripts) {
        const testCase = script.testCase;
        if (!testCase || testCase.quarantined || !isScriptCurrent(script, testCase)) continue;
        if (script.runtimeUrl && script.runtimeUrl !== env.targetUrl) continue;
        const key = `${testCase._id}:${script.engine}`;
        if (!latest.has(key)) latest.set(key, script);
      }
      for (const script of latest.values()) await require('./multiEngineRunnerService').createAutomationRun({ scriptId: script._id, environmentId: env._id, userId: env.createdBy });
    }
    return { environmentId: env._id, buildId: build._id, targetUrl: env.targetUrl };
  } catch (error) { const cancelled = error.cancelled || await EnvironmentBuild.exists({ _id: build._id, status: 'Cancelled' }); build.status = cancelled ? 'Cancelled' : 'Failed'; build.error = cancelled ? '' : safeLog(error.stderr || error.message); build.completedAt = new Date(); build.durationMs = Date.now() - started; env.status = cancelled ? 'Draft' : 'Failed'; env.lastError = cancelled ? '' : build.error; env.healthCheckStatus = cancelled ? 'Unknown' : 'Unhealthy'; await append(build, cancelled ? 'CANCELLED by user.' : `FAILED: ${build.error}`); await Promise.all([build.save(), env.save()]); if (!cancelled) throw error; return { environmentId: env._id, buildId: build._id, status: 'Cancelled' }; }
  finally { if (dir && String(process.env.KEEP_ENVIRONMENT_SOURCE).toLowerCase() !== 'true') await fs.rm(dir, { recursive: true, force: true }).catch(() => null); }
}
async function cleanupEnvironment(environmentId) { const env = await TestEnvironment.findById(environmentId); if (!env) return { removed: false }; const projectName = `etms-${String(env._id).toLowerCase()}`; if (env.docker?.containerId) await docker.getContainer(env.docker.containerId).remove({ force: true, v: true }).catch(() => null); const composeContainers = await docker.listContainers({ all: true, filters: { label: [`com.docker.compose.project=${projectName}`] } }).catch(() => []); await Promise.all(composeContainers.map((x) => docker.getContainer(x.Id).remove({ force: true, v: true }).catch(() => null))); if (env.docker?.networkName) await docker.getNetwork(env.docker.networkName).remove().catch(() => null); const composeNetworks = await docker.listNetworks({ filters: { label: [`com.docker.compose.project=${projectName}`] } }).catch(() => []); await Promise.all(composeNetworks.map((x) => docker.getNetwork(x.Id).remove().catch(() => null))); if (env.docker?.imageTag) await docker.getImage(env.docker.imageTag).remove({ force: true }).catch(() => null); env.status = 'Stopped'; if (env.kind !== 'StaticUrl') env.targetUrl = ''; await env.save(); return { removed: true }; }
const enqueueProvision = async (environmentId, requestedBy) => createEnvironmentBuild({ environment: environmentId, requestedBy });
async function cancelEnvironmentBuild(buildId) { const build = await EnvironmentBuild.findById(buildId); if (!build) throw new AppError('Environment Build không tồn tại.', 404); if (!['Queued', 'Cloning', 'Building', 'Starting', 'HealthChecking'].includes(build.status)) return build; build.status = 'Cancelled'; build.completedAt = new Date(); await build.save(); const queue = require('./queueService').queues?.environment; if (queue && build.jobId) { const job = await queue.getJob(build.jobId); if (job) await job.remove().catch(() => null); } const env = await TestEnvironment.findById(build.environment); if (env) { await cleanupEnvironment(env._id); env.status = 'Draft'; env.lastError = ''; env.healthCheckStatus = 'Unknown'; await env.save(); } return build; }
module.exports = { dockerStatus, githubRequest, detectRuntime, validateComposePolicy, healthCheck, healthUrl, githubGitAuthConfig, createGeneratedNodeDockerfile, createEnvironmentBuild, provisionBuild, cancelEnvironmentBuild, cleanupEnvironment, enqueueProvision, stopEnvironment: cleanupEnvironment };
