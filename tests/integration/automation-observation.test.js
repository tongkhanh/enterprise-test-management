const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { observePreparation } = require('../../services/automationObservationService');

test('reads real controls after a confirmed click and opens a fresh session on role switch', { skip: process.env.TEST_BROWSER !== 'true', timeout: 60000 }, async () => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.url === '/destination') {
      res.setHeader('Set-Cookie', 'visited=1; Path=/');
      res.end('<h1 id="destination">Đơn hàng</h1>');
    } else {
      res.end(req.headers.cookie ? '<h1 id="dirty">Phiên cũ</h1>' : '<h1 id="fresh">Phiên mới</h1><input id="note"><a id="continue" href="/destination">Tiếp tục</a>');
    }
  });
  const previous = process.env.WEB_ANALYZER_ALLOW_PRIVATE;
  process.env.WEB_ANALYZER_ALLOW_PRIVATE = 'true';
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port;
    const resolved = { entryPath: url, role: 'guest', roleProfiles: new Map(), extraRoles: ['guest'] };
    const result = await observePreparation({ targetUrl: url }, resolved, [
      { action: 'fill', selector: '#note', inputState: 'empty' },
      { action: 'click', selector: '#continue' },
      { action: 'assertText', selector: '#destination', value: 'Đơn hàng' },
      { action: 'session', value: 'guest' },
      { action: 'assertVisible', selector: '#fresh' },
    ]);
    assert.ok(result.screens.some((screen) => screen.afterCommand === 2 && screen.path === '/destination' && screen.controls.some((control) => control.selector === '#destination')));
    assert.equal(result.screens.at(-1).path, '/');
    assert.ok(result.screens.at(-1).controls.some((control) => control.selector === '#fresh'));
  } finally {
    if (previous === undefined) delete process.env.WEB_ANALYZER_ALLOW_PRIVATE;
    else process.env.WEB_ANALYZER_ALLOW_PRIVATE = previous;
    await new Promise((resolve) => server.close(resolve));
  }
});
