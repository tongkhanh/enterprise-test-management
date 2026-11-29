const { test } = require('node:test');
const assert = require('node:assert/strict');
const { selectRuntime } = require('../../services/e2eRuntimeService');
const { generateScript, validateTestCase, validateSyntax, validateExecutableCode, validateScenarioCode, hashCode, isScriptCurrent, resolveGenerationRuntime, options } = require('../../services/automationScriptService');
const { resolveDraftSteps } = require('../../services/automationStepDraftService');
const { AutomationScript, TestCase, TestEnvironment } = require('../../models');

test('script generation uses an explicitly selected Ready Environment from the same Project', async () => {
  const originalFindById = TestEnvironment.findById;
  const testCase = { testSuite: { project: 'project-a' } };
  try {
    TestEnvironment.findById = () => ({ select: async () => ({ _id: 'env-a', project: 'project-a', name: 'Staging', status: 'Ready', targetUrl: 'https://staging.example' }) });
    assert.deepEqual(await resolveGenerationRuntime(testCase, 'env-a'), { targetUrl: 'https://staging.example', environmentId: 'env-a' });
    TestEnvironment.findById = () => ({ select: async () => ({ _id: 'env-b', project: 'project-b', status: 'Ready', targetUrl: 'https://other.example' }) });
    await assert.rejects(resolveGenerationRuntime(testCase, 'env-b'), /không thuộc cùng Project/);
    TestEnvironment.findById = () => ({ select: async () => ({ _id: 'env-a', project: 'project-a', status: 'Draft', targetUrl: 'https://staging.example' }) });
    await assert.rejects(resolveGenerationRuntime(testCase, 'env-a'), /trạng thái Ready/);
  } finally { TestEnvironment.findById = originalFindById; }
});

test('missing website evidence does not save another TODO script revision', async () => {
  const draftService = require('../../services/automationStepDraftService');
  const original = { findCase: TestCase.findById, findEnvironment: TestEnvironment.findById, draft: draftService.draftAutomationSteps, create: AutomationScript.create };
  let created = false;
  try {
    TestCase.findById = () => ({ populate: async () => ({
      _id: 'case-a', status: 'Approved', testSuite: { project: 'project-a' }, e2e: {},
      testSteps: [{ stepNumber: 1, automationAction: 'manual', action: 'Fill form' }],
      toObject() { return { title: 'Incomplete form', testSteps: this.testSteps, targetUrl: '' }; },
    }) });
    TestEnvironment.findById = () => ({ select: async () => ({ _id: 'env-a', project: 'project-a', status: 'Ready', targetUrl: 'https://example.test' }) });
    draftService.draftAutomationSteps = async () => ({ note: 'Specify which required field is omitted.' });
    AutomationScript.create = async () => { created = true; };
    await assert.rejects(generateScript({ testCaseId: 'case-a', engine: 'Playwright', environmentId: 'env-a', userId: 'user-a' }), /Specify which required field is omitted/);
    assert.equal(created, false);
  } finally {
    TestCase.findById = original.findCase;
    TestEnvironment.findById = original.findEnvironment;
    draftService.draftAutomationSteps = original.draft;
    AutomationScript.create = original.create;
  }
});

test('E2E runtime follows the bound environment and never reuses a stale URL', () => {
  const profile = { project: 'project-a', environment: 'env-a', baseUrl: 'https://old.example' };
  assert.deepEqual(selectRuntime({ profile, environment: { _id: 'env-a', project: 'project-a', status: 'Ready', targetUrl: 'https://new.example' }, testCaseUrl: 'https://old.example' }), { targetUrl: 'https://new.example', environmentId: 'env-a' });
  assert.equal(selectRuntime({ profile, environment: { _id: 'env-a', project: 'project-a', status: 'Stopped', targetUrl: 'https://new.example' }, testCaseUrl: 'https://old.example' }), null);
  assert.equal(selectRuntime({ profile, environment: { _id: 'env-a', project: 'project-b', status: 'Ready', targetUrl: 'https://new.example' } }), null);
  assert.equal(selectRuntime({ profile: { project: 'project-a', baseUrl: 'https://static.example' } }).targetUrl, 'https://static.example');
});

test('a runtime alone does not make source-only test steps executable', () => {
  const issues = validateTestCase({ targetUrl: 'https://staging.example', testSteps: [{ stepNumber: 1, automationAction: 'manual' }, { stepNumber: 2, automationAction: 'click', locator: null }] });
  assert.equal(issues.filter((issue) => issue.level === 'error').length, 2);
  assert.deepEqual(validateTestCase({ targetUrl: 'https://staging.example', testSteps: [{ stepNumber: 1, automationAction: 'goto', value: '/login' }, { stepNumber: 2, automationAction: 'click', locator: { strategy: 'css', value: '#submit' } }] }), []);
});


test('generated browser scripts resolve relative paths against the selected runtime', () => {
  const testCase = { title: 'Login', targetUrl: 'https://old.example', testSteps: [{ automationAction: 'goto', value: '/login' }] };
  for (const engine of ['Playwright', 'Selenium', 'Cypress', 'WebdriverIO']) {
    const code = options[engine].compile(testCase);
    assert.match(code, /new URL\("\/login"/);
    assert.match(code, /TARGET_URL/);
  }
  assert.match(options.RobotFramework.compile(testCase), /urllib\.parse\.urljoin\(\$TARGET_URL/);
});


test('an approved script becomes stale when its E2E case changes or loses approval', () => {
  const updatedAt = new Date('2026-10-18T00:00:00Z');
  const script = { sourceCaseUpdatedAt: updatedAt };
  const tc = { e2e: { systemProfile: 'profile' }, status: 'Approved', updatedAt };
  assert.equal(isScriptCurrent(script, tc), true);
  assert.equal(isScriptCurrent(script, { ...tc, status: 'Draft' }), false);
  assert.equal(isScriptCurrent(script, { ...tc, updatedAt: new Date(updatedAt.getTime() + 1) }), false);
  assert.equal(isScriptCurrent({}, tc), false);
});

test('runtime drafts use observed controls and credential references and require an assertion', () => {
  const controls = [{ type: 'password', locator: { strategy: 'css', value: '#password' } }];
  const routes = ['/account'];
  const references = ['$secret:test-password'];
  const fill = { action: 'fill', control: 0, value: references[0] };
  const assertion = { action: 'assertUrl', value: routes[0] };
  const draft = (steps) => resolveDraftSteps(steps, controls, routes, references);
  assert.equal(draft([fill, assertion]).length, 2);
  assert.deepEqual(draft([fill]), []);
  assert.deepEqual(draft([{ ...fill, control: 5 }, assertion]), []);
  assert.deepEqual(draft([{ ...fill, value: 'invented-password' }, assertion]), []);
  assert.deepEqual(draft([fill, { ...assertion, value: 'https://outside.example/account' }]), []);
  assert.equal(resolveDraftSteps([{ ...fill, value: 'wrong_password' }, assertion], controls, routes, references, ['wrong_password']).length, 2);
});

test('runtime draft cannot reuse a control after navigating to an unobserved page', () => {
  const controls = [{ type: 'search', locator: { strategy: 'role', role: 'textbox', name: 'Search restaurants' } }];
  const routes = ['/foodrush/', '/foodrush/admin/admin-panel.php'];
  const steps = [
    { action: 'goto', value: '/foodrush/admin/admin-panel.php' },
    { action: 'assertVisible', control: 0, value: '' },
  ];
  assert.deepEqual(resolveDraftSteps(steps, controls, routes, [], [], '/foodrush/'), []);
  assert.equal(resolveDraftSteps([{ action: 'assertVisible', control: 0, value: '' }], controls, routes, [], [], '/foodrush/').length, 1);
  assert.equal(resolveDraftSteps([{ action: 'goto', value: '/foodrush/admin/admin-panel.php' }, { action: 'assertUrl', value: '/foodrush/' }], controls, routes, [], [], '/foodrush/').length, 2);
});

test('Playwright compilation marks missing locators instead of filling the document body', () => {
  const code = options.Playwright.compile({
    title: 'Login', targetUrl: 'https://example.test',
    testSteps: [{ stepNumber: 1, automationAction: 'fill', locator: null, value: 'standard_user' }],
  });
  assert.match(code, /TODO/);
  assert.doesNotMatch(code, /locator\("body"\)\.fill/);
});

test('every engine rejects navigation-only scripts for a business Test Case', () => {
  const testCase = {
    title: 'Verify Revenue Calculation for Delivered Orders',
    targetUrl: 'https://example.test',
    testSteps: [{ action: 'Calculate revenue', expectedResult: 'The displayed revenue matches delivered orders' }],
  };
  for (const engine of Object.keys(options)) {
    const code = options[engine].compile({ ...testCase, testSteps: [{ automationAction: 'goto', value: '/admin' }, { automationAction: 'assertUrl', value: '/login' }] });
    assert.equal(validateScenarioCode({ code, engine, testCase })[0]?.code, 'SCENARIO_NOT_COVERED', engine);
  }
});

test('all engines compile a read-only result count from the same structured case', async () => {
  const testCase = {
    title: 'Verify catalog count', targetUrl: 'https://example.test/',
    testSteps: [
      { automationAction: 'goto', value: '/catalog' },
      { automationAction: 'assertCount', locator: { strategy: 'css', value: '[data-testid="catalog-item"]' }, value: '5' },
    ],
  };
  for (const [engine, config] of Object.entries(options)) {
    const code = config.compile(testCase);
    assert.match(code, /catalog-item/);
    assert.deepEqual(validateExecutableCode(code), [], engine);
    assert.deepEqual(validateScenarioCode({ code, engine, testCase }), [], engine);
    assert.deepEqual(await validateSyntax({ code, engine }), [], engine);
  }
  assert.equal(validateTestCase({ ...testCase, testSteps: [{ ...testCase.testSteps[1], value: '' }] })[0].code, 'ASSERTION_VALUE_MISSING');
});

test('explicit access denial may be checked by redirect, while business actions require an actual control', () => {
  const accessCase = { testSteps: [{ expectedResult: 'Unauthorized user is redirected to the login page' }] };
  const code = options.Playwright.compile({ title: 'Unauthorized access', targetUrl: 'https://example.test', testSteps: [{ automationAction: 'goto', value: '/admin' }, { automationAction: 'assertUrl', value: '/login' }] });
  assert.deepEqual(validateScenarioCode({ code, engine: 'Playwright', testCase: accessCase }), []);
  const businessCase = { testSteps: [{ expectedResult: 'Revenue total is displayed' }] };
  const actionCode = options.Playwright.compile({ title: 'Revenue', targetUrl: 'https://example.test', testSteps: [{ automationAction: 'click', locator: { strategy: 'css', value: '#calculate' } }, { automationAction: 'assertText', locator: { strategy: 'css', value: '#total' }, value: '100' }] });
  assert.deepEqual(validateScenarioCode({ code: actionCode, engine: 'Playwright', testCase: businessCase }), []);
});

test('observed CSS controls remain usable by all non-Playwright generators', () => {
  const controls = [{ type: 'button', locator: { strategy: 'css', value: '[data-testid="calculate"]' } }];
  const steps = resolveDraftSteps([
    { action: 'click', control: 0, value: '' },
    { action: 'assertVisible', control: 0, value: '' },
  ], controls, [], []);
  assert.equal(steps[0].locator.value, '[data-testid="calculate"]');
  for (const engine of ['Selenium', 'Cypress', 'WebdriverIO', 'RobotFramework']) {
    const code = options[engine].compile({ title: 'Calculate', targetUrl: 'https://example.test', testSteps: steps });
    assert.match(code, /calculate/, engine);
    assert.doesNotMatch(code, /By\.css\("body"\)|cy\.get\("body"\)|browser\.\$\("body"\)|Click Element    css:body/, engine);
  }
});

test('automation validation uses a real JavaScript parser and rejects TODO-only scripts', async () => {
  assert.deepEqual(await validateSyntax({ engine: 'Playwright', code: "import { test } from '@playwright/test'; const retries: number = 1; test('ok', async () => { void retries; });" }), []);
  const syntax = await validateSyntax({ engine: 'Cypress', code: "describe('broken', () => {" });
  assert.equal(syntax[0].code, 'SYNTAX_ERROR');
  assert.ok(validateExecutableCode('// TODO implement').some((item) => item.level === 'error'));
  assert.ok(validateExecutableCode('// TODO implement').some((item) => item.code === 'TODO_INCOMPLETE'));
  assert.ok(validateExecutableCode("test('no assertion', async () => {})").some((item) => item.code === 'ASSERTION_MISSING'));
  assert.equal(hashCode('same'), hashCode('same'));
  assert.notEqual(hashCode('same'), hashCode('changed'));
});
