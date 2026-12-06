const { test } = require('node:test');
const assert = require('node:assert/strict');
const { coverageSource, coverageEvidence, removeCoveredFindings } = require('../../manual-browser/codegen');
const { sanitizeRecording, seleniumRecordingSteps } = require('../../manual-browser/codegen');
const { options } = require('../../services/automationScriptService');

test('coverage evidence distinguishes recorded actions from explicit login assertions', () => {
  const source = coverageSource(`
    test('rejects incorrect credentials', async ({ page }) => {
      await page.goto(process.env.TARGET_URL || "https://www.saucedemo.com/");
      await page.locator('#username').fill('sample-user');
      await page.locator('#password').fill('$secret:CODEGEN_INPUT_2');
      await page.locator('#login').click();
      const error = page.locator('[data-test="error"]');
      await expect(error).toBeVisible();
      await expect(error).toContainText('Username and password do not match');
      await expect(page).toHaveURL(process.env.TARGET_URL || 'https://www.saucedemo.com/');
      await expect(page).not.toHaveURL(process.env.TARGET_URL || 'https://www.saucedemo.com/');
      await expect(page).toHaveURL('/inventory.html');
    });
  `);
  assert.doesNotMatch(source, /sample-user|CODEGEN_INPUT_2/);

  const { actions, assertions } = coverageEvidence(source);
  assert.deepEqual(actions.map(action => action.method), ['goto', 'fill', 'fill', 'click']);
  assert.deepEqual(assertions.map(assertion => assertion.matcher), ['toBeVisible', 'toContainText', 'toHaveURL', 'not.toHaveURL', 'toHaveURL']);
  assert.equal(assertions[2].matchesStartingUrlAtLine, actions[0].line);
  assert.equal(assertions[2].afterClickAtLine, actions[3].line);
  assert.equal(assertions[3].matchesStartingUrlAtLine, undefined);
  assert.equal(assertions[4].matchesStartingUrlAtLine, undefined);
  const lines = source.split('\n');
  for (const { line, matcher } of assertions) assert.ok(lines[line - 1].includes(matcher));

  const steps = [
    { stepNumber: 1, action: 'Nhập tên đăng nhập' },
    { stepNumber: 2, action: 'Nhập mật khẩu' },
    { stepNumber: 3, action: 'Bấm nút Login' },
  ];
  const findings = [
    { stepNumber: 1, kind: 'MissingAssertion', detail: 'Thiếu xác nhận tên đăng nhập.' },
    { stepNumber: 2, kind: 'MissingAssertion', detail: 'Thiếu xác nhận mật khẩu.' },
    { stepNumber: 3, kind: 'MissingAssertion', detail: 'Thiếu xác nhận rằng người dùng vẫn ở trang đăng nhập sau khi bấm nút Login.' },
    { stepNumber: 3, kind: 'MissingAssertion', detail: 'Thiếu xác nhận thông báo lỗi.' },
  ];
  assert.deepEqual(removeCoveredFindings(findings, steps, { assertions }), [findings[0], findings[1], findings[3]]);
  const withoutLogin = coverageEvidence(source.replace('#login', '#cancel'));
  assert.deepEqual(removeCoveredFindings(findings, steps, withoutLogin), findings);
});

test('review preserves masked value equality and drops only covered field findings', () => {
  const code = `
    test('login fields', async ({ page }) => {
      await page.locator('#username').fill("$secret:CODEGEN_INPUT_1");
      await expect(page.locator('#username')).toHaveValue("$secret:CODEGEN_INPUT_1");
      await page.locator('#password').fill("$secret:CODEGEN_INPUT_2");
      await expect(page.locator('#password')).toHaveValue("different-value");
    });
  `;
  const steps = [{ stepNumber: 1, action: 'Nhập tên đăng nhập' }, { stepNumber: 2, action: 'Nhập mật khẩu' }];
  const findings = [
    { stepNumber: 1, kind: 'MissingAssertion', detail: 'Thiếu xác nhận rằng tên đăng nhập đã được nhập vào trường tương ứng.' },
    { stepNumber: 2, kind: 'MissingAssertion', detail: 'Thiếu xác nhận rằng mật khẩu đã được nhập vào trường tương ứng.' },
  ];
  const source = coverageSource(code);
  assert.doesNotMatch(source, /CODEGEN_INPUT|different-value/);
  assert.deepEqual(removeCoveredFindings(findings, steps, coverageEvidence(source)), [findings[1]]);
  const matched = coverageEvidence(coverageSource(code.replace('different-value', '$secret:CODEGEN_INPUT_2')));
  assert.deepEqual(removeCoveredFindings(findings, steps, matched), []);
});

test('the same recording preserves test data for Playwright and generates executable Selenium code', async () => {
  const url = 'https://example.test/';
  const recording = sanitizeRecording(`
    import { test } from '@playwright/test';
    test('login', async ({ page }) => {
      await page.goto('${url}');
      await page.locator('[data-test="username"]').fill('standard_user');
      await page.locator('[data-test="password"]').fill('wrong_password');
      await page.locator('[data-test="login-button"]').click();
    });
  `, url);
  const selenium = options.Selenium.compile(seleniumRecordingSteps(recording, url));
  const actions = [];
  const driver = {
    manage: () => ({ setTimeouts: async () => {} }),
    get: async value => actions.push(['goto', value]),
    findElement: async selector => ({
      clear: async () => {},
      sendKeys: async value => actions.push(['fill', selector, value]),
      click: async () => actions.push(['click', selector]),
    }),
    quit: async () => {},
  };
  class Builder {
    usingServer() { return this; }
    forBrowser() { return this; }
    async build() { return driver; }
  }
  await require('node:vm').runInNewContext(selenium, {
    process: { env: {} },
    require: name => name === 'selenium-webdriver' ? { Builder, By: { css: value => value } } : {},
  });
  assert.deepEqual(actions, [
    ['goto', url],
    ['fill', '[data-test="username"]', 'standard_user'],
    ['fill', '[data-test="password"]', 'wrong_password'],
    ['click', '[data-test="login-button"]'],
  ]);
  assert.doesNotMatch(recording + selenium, /CODEGEN_INPUT/);
  assert.doesNotMatch(coverageSource(selenium, 'Selenium'), /standard_user|wrong_password/);
  assert.throws(() => seleniumRecordingSteps(recording.replace("locator('[data-test=\"login-button\"]')", "getByRole('button', { name: 'Login' })"), url), /Dòng \d+:.*Selenium/);
});

test('Selenium review recognizes the field and URL assertions from the recorded login script', () => {
  const code = `
    async function test() {
      await driver.get(targetUrl);
      { const input = await driver.findElement(By.css('#username')); await input.clear(); const value = 'st'; if (value !== '') await input.sendKeys(value); }
      { const input = await driver.findElement(By.css('#username')); await input.clear(); const value = 'standard_user'; if (value !== '') await input.sendKeys(value); }
      assert.strictEqual(await (await driver.findElement(By.css('#username'))).getAttribute('value'), 'standard_user');
      { const input = await driver.findElement(By.css('#password')); await input.clear(); const value = 'wrong_password'; if (value !== '') await input.sendKeys(value); }
      assert.strictEqual(await (await driver.findElement(By.css('#password'))).getAttribute('value'), 'wrong_password');
      await (await driver.findElement(By.css('#login-button'))).click();
      assert.strictEqual(await driver.getCurrentUrl(), new URL(targetUrl).href);
    }
  `;
  const steps = [{ stepNumber: 1, action: 'Nhập tên đăng nhập' }, { stepNumber: 2, action: 'Nhập mật khẩu' }, { stepNumber: 3, action: 'Bấm nút Login' }];
  const findings = [
    { stepNumber: 1, kind: 'MissingAssertion', detail: 'Thiếu xác nhận rằng tên đăng nhập đã được nhập vào trường tương ứng.' },
    { stepNumber: 2, kind: 'MissingAssertion', detail: 'Thiếu xác nhận rằng mật khẩu đã được nhập vào trường tương ứng.' },
    { stepNumber: 3, kind: 'MissingAssertion', detail: 'Thiếu xác nhận rằng người dùng vẫn ở trang đăng nhập sau khi bấm nút Login.' },
    { stepNumber: 3, kind: 'MissingAssertion', detail: 'Thiếu xác nhận thông báo lỗi.' },
  ];
  const source = coverageSource(code, 'Selenium');
  assert.doesNotMatch(source, /standard_user|wrong_password/);
  assert.deepEqual(removeCoveredFindings(findings, steps, coverageEvidence(source, 'Selenium')), [findings[3]]);
  const wrong = code.replace("getAttribute('value'), 'wrong_password'", "getAttribute('value'), 'different'").replace('new URL(targetUrl)', 'new URL(otherUrl)');
  const unmatched = coverageEvidence(coverageSource(wrong, 'Selenium'), 'Selenium');
  assert.deepEqual(removeCoveredFindings(findings, steps, unmatched), findings.slice(1));
});
