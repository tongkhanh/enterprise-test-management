const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const Docker = require('dockerode');
const models = require('../../models');
const { options } = require('../../services/automationScriptService');

test('ETMS Docker live runners type, click, navigate and assert on the fixture', { skip: process.env.TEST_DOCKER_LIVE !== 'true', timeout: 480000 }, async (context) => {
  const docker = new Docker();
  const fixture = await docker.createContainer({
    Image: 'etms-app:local',
    Entrypoint: ['node', '-e'],
    Cmd: [`require('node:http').createServer((req, res) => {
      if (req.url === '/favicon.ico') return res.writeHead(404).end();
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      const url = new URL(req.url, 'http://localhost');
      res.end(url.pathname === '/complete'
        ? '<h1 id="result">' + (url.searchParams.get('name') === 'qa-check' ? 'Confirmed' : 'Invalid') + '</h1>'
        : '<form action="/complete"><input id="name" name="name"><button id="continue">Continue</button></form>');
    }).listen(43123, '0.0.0.0')`],
    ExposedPorts: { '43123/tcp': {} },
    HostConfig: { PortBindings: { '43123/tcp': [{ HostPort: '' }] } },
  });
  try {
    await fixture.start();
    const port = (await fixture.inspect()).NetworkSettings.Ports['43123/tcp'][0].HostPort;
    const targetUrl = `http://host.docker.internal:${port}/`;
    const now = new Date();
    const caseDoc = { status: 'Approved', updatedAt: now };
    const env = { targetUrl, status: 'Ready', autoAnalyze: false };
    const result = { save: async () => {}, startedAt: now };
    let activeRun;
    let activeScript;
    let activeProfile;
    context.mock.method(models.AutomationRun, 'findById', async () => activeRun);
    context.mock.method(models.AutomationRun, 'exists', async () => false);
    context.mock.method(models.AutomationScript, 'findById', async () => activeScript);
    context.mock.method(models.AutomationProfile, 'findById', async () => activeProfile);
    context.mock.method(models.TestEnvironment, 'findById', async () => env);
    context.mock.method(models.TestCase, 'findById', async () => caseDoc);
    context.mock.method(models.AutomationResult, 'create', async () => result);
    context.mock.method(require('../../services/automationResourcesService'), 'runtimeData', async () => ({}));
    context.mock.method(require('../../services/evidenceNormalizerService'), 'normalizeEvidence', async () => ({ normalized: { byType: {} } }));
    const { executeAutomationRun, defaults } = require('../../services/multiEngineRunnerService');
    for (const [engine, filename] of [['Playwright', 'demo.spec.ts'], ['Selenium', 'demo.test.js'], ['Cypress', 'demo.cy.js']]) {
      if (process.env.TEST_DOCKER_LIVE_ENGINE && process.env.TEST_DOCKER_LIVE_ENGINE !== engine) continue;
      await context.test(engine, async () => {
        const steps = [
          ['fill', '#name', 'qa-check'],
          ['click', '#continue'],
          ['assertText', '#result', 'Confirmed'],
        ].map(([automationAction, selector, value]) => ({ automationAction, locator: { strategy: 'css', value: selector }, value }));
        const code = options[engine].compile({ title: 'Complete form', targetUrl, testSteps: steps, preparation: { inputMode: 'confirmed' } });
        activeScript = { engine, filename, code, status: 'Validated', sourceCaseUpdatedAt: now };
        activeProfile = { ...defaults[engine], timeoutMs: 100000, resourceLimits: { memoryMb: 1536, cpus: 2 } };
        activeRun = {
          _id: new models.AutomationRun()._id, engine, targetUrl, status: 'Queued', trial: true, attempt: 0,
          matrix: { browser: 'chromium' }, approvedCodeHash: createHash('sha256').update(code).digest('hex'),
          save: async () => {}, toObject: () => ({}),
        };
        const directory = path.resolve(__dirname, '../../storage/multi-engine', String(activeRun._id));
        const liveDirectory = path.join(directory, 'attempt-1', '.etms-live');
        let settled = false;
        const task = executeAutomationRun(activeRun._id).finally(() => { settled = true; });
        task.catch(() => {});
        let frame;
        try {
          while (!settled) {
            const state = await fs.readFile(path.join(liveDirectory, 'state.json'), 'utf8').then(JSON.parse).catch(() => null);
            if (state?.status === 'Running') {
              frame = await fs.readFile(path.join(liveDirectory, 'frame.jpg')).catch(() => null);
              if (frame?.length > 1000) break;
            }
            await delay(100);
          }
          const completed = await task;
          assert.equal(completed.status, 'Passed', activeRun.error || result.errorLogs);
          assert.ok(frame?.length > 1000, 'expected a browser frame while the run was active');
        } finally {
          await task.catch(() => {});
          await fs.rm(directory, { recursive: true, force: true });
        }
      });
    }
  } finally {
    await fixture.remove({ force: true }).catch(() => {});
  }
});
