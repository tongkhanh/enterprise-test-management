const test = require('node:test');
const assert = require('node:assert/strict');
const {
  options, validateSyntax, validateScenarioCode, validateExecutableCode,
} = require('../../services/automationScriptService');
const { usesNativeLogin } = require('../../services/automationBrowserLogin');

for (const [engine, compiler] of Object.entries(options)) {
  test(`${engine} compiles authenticated and guest revisions without confusing login with the business assertion`, async () => {
    const testCase = {
      title: 'Dashboard total',
      targetUrl: 'https://test.example/dashboard',
      testSteps: [{ automationAction: 'assertText', locator: { strategy: 'css', value: '#total' }, value: '120' }],
    };
    const preparation = { role: 'Admin' };
    const code = compiler.compile({ ...testCase, preparation });
    assert.equal(usesNativeLogin(code), true);
    assert.deepEqual(await validateSyntax({ code, engine }), []);
    assert.deepEqual(validateExecutableCode(code), []);
    assert.deepEqual(validateScenarioCode({ code, engine, testCase, preparation }), []);
    const loginOnly = compiler.compile({ ...testCase, preparation, testSteps: [] });
    assert.equal(validateExecutableCode(loginOnly).find((issue) => issue.code === 'ASSERTION_MISSING')?.level, 'warning');
    assert.equal(validateScenarioCode({ code: loginOnly, engine, testCase, preparation }).find((issue) => issue.code === 'SCENARIO_NOT_COVERED')?.level, 'error');
    assert.equal(usesNativeLogin(compiler.compile({ ...testCase, preparation: { role: 'guest' } })), false);
  });
}

test('a recorded Playwright interaction can be validated and run without an assertion', async () => {
  const code = `import { test } from '@playwright/test';
test('opens a form', async ({ page }) => {
  await page.goto('https://example.test');
  await page.getByRole('button', { name: 'Open form' }).click();
});`;
  const testCase = { testSteps: [{ action: 'Bấm mở biểu mẫu', expectedResult: 'Biểu mẫu hiển thị.' }] };
  assert.deepEqual(await validateSyntax({ code, engine: 'Playwright' }), []);
  assert.equal(validateExecutableCode(code).every((issue) => issue.level === 'warning'), true);
  assert.deepEqual(validateScenarioCode({ code, engine: 'Playwright', testCase, preparation: { role: 'guest' } }), []);
});
