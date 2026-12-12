const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { chromium } = require('playwright');
const { createRuntime } = require('../../manual-browser/runtime');

const launch = () => chromium.launch({ headless: true }).catch((error) => {
  if (process.platform === 'win32' && /Executable doesn't exist/.test(error.message)) return chromium.launch({ headless: true, channel: 'msedge' });
  throw error;
});

test('remote browser interacts with a frame-blocked website, reconnects without losing login and isolates sessions', { skip: process.env.TEST_BROWSER !== 'true', timeout: 60000 }, async () => {
  const fixture = http.createServer((_req, res) => {
    res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.end('<html><body><h1>Manual fixture</h1><input id="name" style="position:absolute;left:20px;top:100px"><button id="login" style="position:absolute;left:20px;top:160px" onclick="localStorage.setItem(\'user\',document.querySelector(\'#name\').value);document.querySelector(\'h1\').textContent=\'Welcome \'+localStorage.user">Login</button></body></html>');
  });
  await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
  const targetUrl = `http://127.0.0.1:${fixture.address().port}`;
  const runtimes = [];
  try {
    for (const token of ['first-secret', 'second-secret']) {
      const runtime = await createRuntime({ token, targetUrl, launch, validateUrl: async () => {} });
      await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve)); runtimes.push(runtime);
    }
    const runtime = runtimes[0]; const base = `http://127.0.0.1:${runtime.server.address().port}`;
    const headers = { Authorization: 'Bearer first-secret', 'Content-Type': 'application/json' };
    assert.equal((await fetch(`${base}/health`)).status, 401);
    assert.equal((await fetch(`${base}/health`, { headers: { Authorization: 'Bearer second-secret' } })).status, 401);
    const page = runtime.browser.contexts()[0].pages()[0]; await page.locator('#name').waitFor();
    const input = async (events) => { const r = await fetch(`${base}/input`, { method: 'POST', headers, body: JSON.stringify({ events }) }); assert.equal(r.status, 200); };
    await input([{ type: 'pointer', event: 'down', x: 45, y: 110 }, { type: 'pointer', event: 'up', x: 45, y: 110 }, { type: 'text', text: 'QA tester' }, { type: 'pointer', event: 'down', x: 45, y: 170 }, { type: 'pointer', event: 'up', x: 45, y: 170 }]);
    assert.equal(await page.locator('h1').textContent(), 'Welcome QA tester');
    const screenshot = await fetch(`${base}/screenshot`, { headers });
    assert.equal(screenshot.headers.get('Content-Type'), 'image/png'); assert.ok((await screenshot.arrayBuffer()).byteLength > 1000);
    const abort = new AbortController(); const stream = await fetch(`${base}/stream`, { headers, signal: abort.signal });
    const reader = stream.body.getReader(); let data = '';
    while (!data.includes('event: frame')) data += Buffer.from((await reader.read()).value).toString();
    abort.abort();
    assert.equal((await fetch(`${base}/health`, { headers })).status, 200);
    assert.equal(await page.evaluate(() => localStorage.user), 'QA tester');
    const otherPage = runtimes[1].browser.contexts()[0].pages()[0];
    assert.equal(await otherPage.evaluate(() => localStorage.user), undefined);
  } finally {
    for (const runtime of runtimes) { await runtime.close(); await new Promise((resolve) => runtime.server.close(resolve)); }
    await new Promise((resolve) => fixture.close(resolve));
  }
});

test('Codegen streams typed test data before saving and restores the preview on reconnect', { skip: process.env.TEST_BROWSER !== 'true', timeout: 30000 }, async (t) => {
  const fixture = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<input aria-label="Password" type="password" style="position:absolute;left:20px;top:100px"><button style="position:absolute;left:20px;top:160px">Login</button>');
  });
  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  const targetUrl = `http://127.0.0.1:${fixture.address().port}`;
  t.after(() => { fixture.closeAllConnections(); return new Promise(resolve => fixture.close(resolve)); });
  const runtime = await createRuntime({ token: 'recording-test', targetUrl, recording: true, launch, validateUrl: async () => {} });
  await new Promise(resolve => runtime.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await runtime.close();
    runtime.server.closeAllConnections();
    await new Promise(resolve => runtime.server.close(resolve));
  });
  const base = `http://127.0.0.1:${runtime.server.address().port}`;
  const headers = { Authorization: 'Bearer recording-test' };
  async function input(events) {
    const response = await fetch(base + '/input', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events }),
    });
    assert.equal(response.status, 200);
    await response.json();
  }
  const click = (y) => [
    { type: 'pointer', event: 'down', x: 40, y },
    { type: 'pointer', event: 'up', x: 40, y },
  ];
  async function previewUntil(pattern) {
    const signal = AbortSignal.timeout(9000);
    const response = await fetch(base + '/stream', { headers, signal });
    assert.equal(response.status, 200);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) throw new Error('Recording stream ended before code arrived.');
        buffer += value;
        let end;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          const event = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (!event.startsWith('event: recording-code\n')) continue;
          const { code } = JSON.parse(event.split('\n')[1].slice(6));
          assert.doesNotMatch(code, /CODEGEN_INPUT/);
          if (pattern.test(code)) return code;
        }
      }
    } catch (error) {
      throw new Error(`Preview did not reach ${pattern}: ${error.message}`, { cause: error });
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  const page = runtime.browser.contexts()[0].pages()[0];
  await page.getByLabel('Password').waitFor({ timeout: 8000 });
  await input(click(110));
  await page.waitForFunction(() => document.activeElement === document.querySelector('input'), undefined, { timeout: 5000 });
  await input([{ type: 'text', text: 'sample-private-value' }]);
  assert.equal(await page.locator('input').inputValue(), 'sample-private-value');
  const filled = await previewUntil(/sample-private-value/);
  assert.match(filled, /page\.goto/);
  await input([{ type: 'recording-mode', mode: 'assertingValue' }]);
  await page.waitForFunction(async () => (await window.__pw_recorderState()).mode === 'assertingValue');
  await input(click(110));
  await previewUntil(/\.toHaveValue\(/);
  await input([{ type: 'recording-mode', mode: 'assertingVisibility' }]);
  await page.waitForFunction(async () => (await window.__pw_recorderState()).mode === 'assertingVisibility');
  await input(click(170));
  await previewUntil(/\.toBeVisible\(/);
  await page.waitForFunction(async () => (await window.__pw_recorderState()).mode === 'recording');
  const loginClick = /Login.*\.click\(/;
  assert.doesNotMatch(filled, loginClick);
  await input(click(170));
  const clicked = await previewUntil(loginClick);
  assert.equal(await previewUntil(loginClick), clicked);
  const saved = await fetch(base + '/recording', { headers, method: 'POST' });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).code, clicked);
});
