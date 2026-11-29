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
    assert.equal(validateExecutableCode(loginOnly).some((issue) => issue.code === 'ASSERTION_MISSING'), true);
    assert.equal(validateScenarioCode({ code: loginOnly, engine, testCase, preparation }).some((issue) => issue.code === 'ASSERTION_MISSING'), true);
    assert.equal(usesNativeLogin(compiler.compile({ ...testCase, preparation: { role: 'guest' } })), false);
  });
}
