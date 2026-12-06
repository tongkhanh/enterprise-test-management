const { AutomationScript, TestCase, TestEnvironment } = require('../models');
const { browserLoginSource, businessSource, needsLogin, robotLoginKeyword, usesNativeLogin } = require('./automationBrowserLogin');
const { isOriginalFoodRushUrl, matchesFoodRushDashboard, compileFoodRushDashboard, usesFoodRushAdminSession } = require('./foodRushDashboardScript');
const { createHash } = require('node:crypto');
const { Script } = require('node:vm');
const ts = require('typescript');
const { AppError } = require('../utils/http');
const { supportedEngines } = require('./automationRuntimeEngines');
const { resolveCaseRuntime } = require('./e2eRuntimeService');

const q = (value) => JSON.stringify(String(value ?? ''));
const hashCode = (code) => createHash('sha256').update(String(code || '')).digest('hex');
const slug = (value) => String(value || 'test').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60) || 'test';
const locatorValue = (locator = {}) => locator.value || locator.selector || locator.testId || locator.text || '';
const inputActions = new Set(['fill', 'select']);
const assertionActions = new Set(['assertText', 'assertVisible', 'assertUrl', 'assertCount']);
const requiresRuntimeDraft = (testCase) => validateTestCase(testCase).some((issue) => issue.level === 'error') || !assertionActions.has(testCase.testSteps?.at(-1)?.automationAction);
const cssLocator = (locator = {}) => {
  if (locator.strategy === 'testId' || locator.testId) return `[data-testid=${q(locatorValue(locator))}]`;
  if (locator.strategy === 'role' && locator.role) return `[role=${q(locator.role)}]`;
  return locatorValue(locator) || 'body';
};
const pwLocator = (locator = {}) => {
  const value = locatorValue(locator);
  if (locator.strategy === 'role' || locator.role) return `page.getByRole(${q(locator.role || value)}, ${locator.name ? `{ name: ${q(locator.name)} }` : '{}'})`;
  if (locator.strategy === 'testId' || locator.testId) return `page.getByTestId(${q(value)})`;
  if (locator.strategy === 'text') return `page.getByText(${q(value)})`;
  return `page.locator(${q(value || 'body')})`;
};

function isScriptCurrent(script, testCase) {
  return ['Approved', 'Active'].includes(testCase?.status) && Boolean(script.sourceCaseUpdatedAt && testCase.updatedAt) && new Date(script.sourceCaseUpdatedAt).getTime() === new Date(testCase.updatedAt).getTime();
}

function validateTestCase(testCase) {
  const issues = [];
  if (!testCase.targetUrl) issues.push({ level: 'error', code: 'TARGET_URL_MISSING', message: 'Test Case chưa có targetUrl.' });
  if (!testCase.testSteps?.length) issues.push({ level: 'error', code: 'STEPS_MISSING', message: 'Test Case chưa có bước kiểm thử.' });
  for (const step of testCase.testSteps || []) {
    if (!step.automationAction || step.automationAction === 'manual') issues.push({ level: 'error', code: 'MANUAL_STEP', stepNumber: step.stepNumber, message: 'Bước manual cần Tester hoàn thiện.' });
    if (!['goto', 'assertUrl', 'manual', 'waitForResponse', 'session'].includes(step.automationAction) && !locatorValue(step.locator || {}) && !step.locator?.role) issues.push({ level: 'error', code: 'LOCATOR_MISSING', stepNumber: step.stepNumber, message: 'Thiếu locator.' });
    if (['assertText', 'assertUrl'].includes(step.automationAction) && !String(step.value || '').trim()) {
      issues.push({ level: 'error', code: 'ASSERTION_VALUE_MISSING', stepNumber: step.stepNumber, message: 'Nhập nội dung hoặc đường dẫn mong đợi.' });
    }
    if (step.automationAction === 'assertCount' && !isExpectedCount(step.value)) {
      issues.push({ level: 'error', code: 'ASSERTION_VALUE_MISSING', stepNumber: step.stepNumber, message: 'Nhập số lượng phần tử mong đợi, có thể là 0.' });
    }
  }
  return issues;
}

function resolveAuthoredSteps(steps, testCase, targetUrl) {
  if (steps == null || (Array.isArray(steps) && !steps.length)) return null;
  if (!Array.isArray(steps) || steps.length > 50) throw new AppError('Mỗi kịch bản có tối đa 50 lệnh trình duyệt.', 422);

  const caseNumbers = testCase.testSteps.map((step) => step.stepNumber);
  const actions = new Set(['goto', 'click', 'fill', 'select', 'check', 'uncheck', 'press', 'session', ...assertionActions]);
  const valuesRequired = new Set(['goto', 'select', 'press', 'assertText', 'assertUrl', 'assertCount', 'session']);
  let previous = -1;
  const result = steps.map((step, index) => {
    const number = caseNumbers.indexOf(Number(step?.sourceStep));
    const action = step?.action;
    const selector = typeof step?.selector === 'string' ? step.selector.trim() : '';
    const value = typeof step?.value === 'string' ? step.value : '';
    const invalid = (message) => { throw new AppError('Lệnh ' + (index + 1) + ' · ' + message, 422); };
    if (number < 0 || number < previous || number > previous + 1) invalid('Chọn bước Test Case theo đúng thứ tự.');
    previous = number;
    if (!actions.has(action)) invalid('Chọn thao tác hoặc kết quả cần kiểm tra.');
    if (testCase.preparation?.inputMode && inputActions.has(action) && value && !/^\$[\w:.-]+$/.test(value)) invalid('Chọn tham chiếu dữ liệu đã xác nhận.');
    if (value.length > 500 || selector.length > 500 || /[\r\n\t]/.test(value + selector)) invalid('Nhập locator và giá trị trên một dòng, tối đa 500 ký tự.');
    if (valuesRequired.has(action) && !value.trim()) invalid('Nhập giá trị hoặc đường dẫn cần kiểm tra.');
    if (action === 'session' && !testCase.preparation?.extraRoles?.includes(value)) invalid('Chưa cấu hình hồ sơ cho vai trò này.');
    if (action === 'goto' || action === 'assertUrl') {
      require('./automationPreparationService').sameOriginUrl(value, targetUrl);
    } else if (action !== 'session' && !selector) invalid('Nhập CSS selector của phần tử trên trang.');
    return {
      stepNumber: caseNumbers[number], automationAction: action,
      locator: selector ? { strategy: 'css', value: selector } : undefined,
      value: testCase.preparation?.inputMode && inputActions.has(action) && !value && step.inputState !== 'empty'
        ? '$REQUIRED_INPUT_' + (index + 1) : value,
    };
  });
  if (previous !== caseNumbers.length - 1 || !assertionActions.has(result.at(-1).automationAction)) {
    throw new AppError('Ánh xạ tất cả các bước Test Case và kết thúc bằng một kiểm tra kết quả.', 422);
  }
  const issues = validateTestCase({ targetUrl, testSteps: result });
  if (issues.length) throw new AppError(issues[0].message, 422);
  return result;
}

function isExpectedCount(value) {
  return /^\d+$/.test(String(value ?? '')) && Number.isSafeInteger(Number(value));
}

function validateCode({ code, engine }) {
  const issues = [];
  const source = String(code || '');
  if (!source.trim()) return [{ level: 'error', message: 'Script không được để trống.' }];
  if (source.length > 500000) issues.push({ level: 'error', message: 'Script vượt quá 500.000 ký tự.' });
  const required = {
    Playwright: ['@playwright/test', 'test('], Selenium: ['selenium-webdriver', 'new Builder'],
    Cypress: ['describe(', 'cy.'], WebdriverIO: ['webdriverio', 'remote('], RobotFramework: ['*** Test Cases ***'],
  }[engine] || [];
  required.filter((token) => !source.includes(token)).forEach((token) => issues.push({ level: 'error', message: `Script ${engine} thiếu cấu trúc bắt buộc: ${token}` }));
  if (/\b(eval|Function)\s*\(/.test(source)) issues.push({ level: 'error', message: 'Không cho phép eval/Function trong script automation.' });
  if (/TODO manual|# TODO manual/.test(source)) issues.push({ level: 'warning', code: 'MANUAL_TODO', message: 'Script còn bước manual cần QA hoàn thiện.' });
  return issues;
}

function validateExecutableCode(code) {
  code = businessSource(String(code || ''));
  const issues = [];
  if (/\bTODO\b/i.test(code)) issues.push({ level: 'error', code: 'TODO_INCOMPLETE', message: 'Script còn bước TODO cần hoàn thiện.' });
  if (!/\bexpect\s*\(|\bassert\.|\.should\s*\(|Element Should|Location Should|Should Be Equal As Integers/.test(code)) issues.push({ level: 'error', code: 'ASSERTION_MISSING', message: 'Script thiếu assertion kiểm tra kết quả nghiệp vụ.' });
  return issues;
}

// A navigation-only script can pass by reaching the login page without
// exercising the business behavior described by the Test Case. Apply the
// same guard to generated and previously approved scripts, for every engine.
function scenarioNeedsInteraction(testCase) {
  const interactions = new Set(['click', 'fill', 'select', 'check', 'uncheck', 'press']);
  return (testCase?.testSteps || []).some((step) => interactions.has(step.automationAction) ||
    /(?:\b(?:click|fill|submit|press|toggle|type|select)\b|bấm|nhấn|nhập|chọn|tích|gửi biểu mẫu)/iu.test(step.action || ''));
}

function validateScenarioCode({ code, engine, testCase, preparation }) {
  const source = businessSource(String(code || ''));
  if (preparation?.role && preparation.role !== 'guest' && engine !== 'Playwright' && !usesNativeLogin(String(code || ''))) {
    return [{ level: 'error', code: 'LOGIN_MISSING', message: 'Sinh lại revision để thêm đăng nhập Environment cho engine này.' }];
  }
  if (!preparation && matchesFoodRushDashboard(testCase)) {
    const check = /revenue/i.test(testCase.title) ? 'inspectRevenue' : 'inspectRanking';
    if (usesFoodRushAdminSession(source) && source.includes(`function ${check}(`)) return [];
    return [{ level: 'error', code: 'SCENARIO_NOT_COVERED', message: 'Hãy sinh revision mới để kiểm tra kết quả nghiệp vụ trên dashboard trong phiên Admin.' }];
  }
  const actions = engine === 'RobotFramework'
    ? /\b(?:Click Element|Click Button|Input Text|Select From List|Select Checkbox|Unselect Checkbox|Press Keys)\b/i
    : /\.(?:click|fill|sendKeys|setValue|type|selectOption|selectByVisibleText|select|check|uncheck|press)\s*\(/i;
  if (preparation) {
    const assertions = {
      Playwright: /\bexpect\s*\(.*|\b(?:assertText|assertCount)\s*\(/,
      Selenium: /\bassert(?:\.|\()/,
      Cypress: /\.(?:should|and)\s*\(|\bexpect\s*\(/,
      WebdriverIO: /\bassert(?:\.|\()/,
      RobotFramework: /\b(?:Should Be Equal|Should Contain|Element Should|Location Should)\b/,
    };
    if (!assertions[engine]?.test(source)) return [{ level: 'error', code: 'ASSERTION_MISSING', message: 'Thiếu kiểm tra kết quả mong đợi.' }];
    const readOnlyAssertion = /toBeVisible\s*\(|toContainText\s*\(|toHaveCount\s*\(|Element Should|\.should\s*\(|assert\.(?:ok|equal)\s*\(/;
    if (readOnlyAssertion.test(source) && !scenarioNeedsInteraction(testCase)) return [];
  }
  if (actions.test(source)) return [];
  const countAssertion = /\btoHaveCount\s*\(|\.to\.have\.length\(|assert\.equal\(\(await (?:driver\.findElements|browser\.\$\$)|Should Be Equal As Integers/;
  if (countAssertion.test(source) && (!preparation || !scenarioNeedsInteraction(testCase))) return [];
  const expected = (testCase?.testSteps || []).map((step) => step.expectedResult || '').join(' ');
  const explicitlyChecksRedirect = /(?:redirect|chuyển hướng|điều hướng|unauthorized|không có quyền|từ chối truy cập|access denied)/i.test(expected);
  const urlAssertion = engine === 'Playwright' ? /toHaveURL\s*\(/ : engine === 'RobotFramework' ? /Location Should (?:Be|Contain)/i : /getCurrentUrl\s*\(|getUrl\s*\(|cy\.url\s*\(/;
  if (explicitlyChecksRedirect && urlAssertion.test(source) && (!preparation || !scenarioNeedsInteraction(testCase))) return [];
  return [{ level: 'error', code: 'SCENARIO_NOT_COVERED', message: 'Script chỉ mở trang hoặc kiểm tra URL, chưa thực hiện thao tác và xác nhận kết quả nghiệp vụ của Test Case.' }];
}

async function validateSyntax({ code, engine }) {
  if (engine === 'RobotFramework') {
    const lines = String(code || '').split(/\r?\n/);
    const testCases = lines.findIndex((line) => line.trim() === '*** Test Cases ***');
    return testCases < 0 || !lines.slice(testCases + 1).some((line) => /^\S/.test(line))
      ? [{ level: 'error', code: 'ROBOT_PARSE', message: 'Robot Framework chưa có Test Case thực thi.' }]
      : [];
  }
  if (engine === 'Playwright') {
    const result = ts.transpileModule(String(code || ''), { fileName: 'script.spec.ts', reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, strict: true } });
    return (result.diagnostics || []).filter((item) => item.category === ts.DiagnosticCategory.Error).map((item) => {
      const position = item.file && Number.isInteger(item.start) ? item.file.getLineAndCharacterOfPosition(item.start) : null;
      return { level: 'error', code: `TS${item.code}`, line: position ? position.line + 1 : undefined, column: position ? position.character + 1 : undefined, message: ts.flattenDiagnosticMessageText(item.messageText, '\n') };
    });
  }
  try {
    new Script(String(code || ''), { filename: 'script.cjs' });
    return [];
  } catch (error) {
    const position = String(error.stack || '').match(/script\.cjs:(\d+)/);
    return [{ level: 'error', code: 'SYNTAX_ERROR', line: Number(position?.[1]) || undefined, message: error.message || 'Script có lỗi cú pháp.' }];
  }
}

function switchSession(engine, testCase, role) {
  const slot = testCase.preparation.extraRoles.indexOf(role) + 1;
  const login = browserLoginSource(engine, { preparation: { role } }, '_' + slot);
  if (engine === 'Playwright') return `if (extraContext) await extraContext.close(); extraContext = await browser.newContext(); page = await extraContext.newPage();\n${role === 'guest' ? 'await page.goto(targetUrl);' : '{\n' + login + '}'}`;
  if (engine === 'Selenium') return `await driver.quit(); driver = await createDriver(); await driver.manage().setTimeouts({ implicit: 10000 });\n${role === 'guest' ? 'await driver.get(targetUrl);' : '{\n' + login + '}'}`;
  if (role === 'guest') return 'cy.clearAllCookies(); cy.clearAllLocalStorage(); cy.clearAllSessionStorage(); cy.visit(targetUrl);';
  return `cy.session(${q('etms-role-' + slot)}, () => {\n${login}});\ncy.then(() => { const raw = Cypress.env(${q('ETMS_BROWSER_LOGIN_' + slot)}); return cy.visit((typeof raw === 'string' ? JSON.parse(raw) : raw).successUrl); });`;
}

function prepareBrowserSteps(testCase) {
  const setup = testCase.preparation?.setup;
  if (!setup?.selector) return testCase.testSteps || [];
  return [{
    automationAction: setup.expected ? 'assertText' : 'assertVisible',
    locator: { strategy: 'css', value: setup.selector },
    value: setup.expected,
  }, ...(testCase.testSteps || [])];
}

function playwright(testCase) {
  const switches = testCase.testSteps?.some((step) => step.automationAction === 'session');
  const lines = prepareBrowserSteps(testCase).map((s, index) => {
    if (s.automationAction === 'session') return switchSession('Playwright', testCase, s.value);
    if (s.automationAction !== 'manual' && validateTestCase({ targetUrl: testCase.targetUrl, testSteps: [s] }).length) {
      return `// TODO: Hoàn thiện bước ${s.stepNumber || ''}: thiếu action hoặc locator.`;
    }
    const l = pwLocator(s.locator || {}); const v = q(testCase.preparation?.inputMode ? s.value : (s.value || s.testData));
    const statement = ({ goto: `await page.goto(new URL(${q(s.value || "")}, targetUrl).toString());`, click: `await ${l}.click();`, fill: `await ${l}.fill(${v});`, select: `await ${l}.selectOption(${v});`, check: `await ${l}.check();`, uncheck: `await ${l}.uncheck();`, press: `await ${l}.press(${v});`, assertText: `await expect(${l}).toContainText(${v});`, assertCount: `await expect(${l}).toHaveCount(${Number(s.value)});`, assertVisible: `await expect(${l}).toBeVisible();`, assertUrl: `await expect(page).toHaveURL(new URL(${v}, targetUrl).toString());`, waitForResponse: `await page.waitForResponse(response => response.url().includes(${v}));`, manual: `// TODO manual: ${String(s.action).replace(/\r?\n/g, ' ')}` })[s.automationAction] || `// TODO: ${s.action}`;
    if (statement.startsWith('// TODO')) return statement;
    return `await test.step(${q(`Bước ${s.stepNumber || index + 1} · ${s.automationAction}`)}, async () => { ${statement} });`;
  });
  return `import { test, expect } from '@playwright/test';\n\nconst targetUrl = process.env.TARGET_URL || ${q(testCase.targetUrl)};\ntest(${q(testCase.title)}, async (${switches ? '{ page: firstPage, browser }' : '{ page }'}) => {\n${switches ? '  let page = firstPage;\n  let extraContext: import("@playwright/test").BrowserContext | undefined;\n  try {\n' : ''}${browserLoginSource('Playwright', testCase)}  await page.goto(targetUrl);\n${lines.map((x) => `  ${x}`).join('\n')}\n${switches ? '  } finally { await extraContext?.close(); }\n' : ''}});\n`;
}

function selenium(testCase) {
  const lines = prepareBrowserSteps(testCase).map((s) => {
    if (s.automationAction === 'session') return switchSession('Selenium', testCase, s.value);
    const selector = q(cssLocator(s.locator || {})); const v = q(testCase.preparation?.inputMode ? s.value : (s.value || s.testData));
    const el = `await driver.findElement(By.css(${selector}))`;
    return ({ goto: `await driver.get(new URL(${q(s.value || "")}, process.env.TARGET_URL || ${q(testCase.targetUrl)}).toString());`, click: `await (${el}).click();`, fill: `{ const input = ${el}; await input.clear(); const value = ${v}; if (value !== '') await input.sendKeys(value); }`, select: `await new Select(${el}).selectByVisibleText(${v});`, check: `if (!(await (${el}).isSelected())) await (${el}).click();`, uncheck: `if (await (${el}).isSelected()) await (${el}).click();`, press: `await (${el}).sendKeys(${v});`, assertText: `assert.ok(await driver.wait(async () => (await (${el}).getText()).includes(${v}), 10000).catch(error => { if (error.name !== 'TimeoutError') throw error; return false; }), 'Nội dung không khớp');`, assertCount: `assert.equal((await driver.findElements(By.css(${selector}))).length, ${Number(s.value)});`, assertVisible: `assert.ok(await (${el}).isDisplayed());`, assertUrl: `assert.ok((await driver.getCurrentUrl()).includes(${v}));`, waitForResponse: `// Selenium WebDriver không theo dõi network trực tiếp: ${s.action}`, manual: `// TODO manual: ${s.action}` })[s.automationAction] || `// TODO: ${s.action}`;
  });
  return `const { Builder, By, until } = require('selenium-webdriver');\nconst { Select } = require('selenium-webdriver/lib/select');\nconst assert = require('node:assert');\n\n(async function test() {\n  const createDriver = () => new Builder().usingServer(process.env.SELENIUM_REMOTE_URL || 'http://127.0.0.1:4444/wd/hub').forBrowser('chrome').build();\n  const targetUrl = process.env.TARGET_URL || ${q(testCase.targetUrl)};\n  let driver = await createDriver();\n  try {\n    await driver.manage().setTimeouts({ implicit: 10000 });\n${browserLoginSource('Selenium', testCase)}    await driver.get(targetUrl);\n${lines.map((x) => `    ${x}${testCase.preparation?.inputMode ? '\n    if (process.env.ETMS_STEP_PAUSE) await driver.sleep(Number(process.env.ETMS_STEP_PAUSE));' : ''}`).join('\n')}\n  } finally { await driver.quit(); }\n})();\n`;
}

function cypress(testCase) {
  const lines = prepareBrowserSteps(testCase).map((s) => {
    if (s.automationAction === 'session') return switchSession('Cypress', testCase, s.value);
    const el = `cy.get(${q(cssLocator(s.locator || {}))})`; const v = q(testCase.preparation?.inputMode ? s.value : (s.value || s.testData));
    return ({ goto: `cy.visit(new URL(${q(s.value || "")}, Cypress.env('TARGET_URL') || ${q(testCase.targetUrl)}).toString())`, click: `${el}.click()`, fill: `{ const value = ${v}; ${el}.clear({ log: false }); if (value !== '') ${el}.type(value, { log: false, parseSpecialCharSequences: false }); }`, select: `${el}.select(${v})`, check: `${el}.check()`, uncheck: `${el}.uncheck()`, press: `${el}.type(${v})`, assertText: `${el}.should('contain.text', ${v})`, assertCount: `cy.get('body').should(($body) => { expect($body.find(${q(cssLocator(s.locator || {}))})).to.have.length(${Number(s.value)}) })`, assertVisible: `${el}.should('be.visible')`, assertUrl: `cy.url().should('include', ${v})`, waitForResponse: `// TODO cy.intercept trước hành động: ${s.action}`, manual: `// TODO manual: ${s.action}` })[s.automationAction] || `// TODO: ${s.action}`;
  });
  return `describe(${q(testCase.title)}, () => {\n  it('executes generated scenario', () => {\n    const targetUrl = Cypress.env('TARGET_URL') || ${q(testCase.targetUrl)};\n${browserLoginSource('Cypress', testCase)}    cy.visit(targetUrl);\n${lines.map((x) => `    ${x}${testCase.preparation?.inputMode ? '\n    if (Cypress.env("ETMS_STEP_PAUSE")) cy.wait(Number(Cypress.env("ETMS_STEP_PAUSE")), { log: false });' : ''}`).join('\n')}\n  })\n})\n`;
}

function webdriverio(testCase) {
  const lines = (testCase.testSteps || []).map((s) => {
    const el = `browser.$(${q(cssLocator(s.locator || {}))})`; const v = q(testCase.preparation?.inputMode ? s.value : (s.value || s.testData));
    return ({ goto: `await browser.url(new URL(${q(s.value || "")}, process.env.TARGET_URL || ${q(testCase.targetUrl)}).toString());`, click: `await (await ${el}).click();`, fill: `await (await ${el}).setValue(${v});`, select: `await (await ${el}).selectByVisibleText(${v});`, check: `if (!(await (await ${el}).isSelected())) await (await ${el}).click();`, uncheck: `if (await (await ${el}).isSelected()) await (await ${el}).click();`, press: `await browser.keys(${v});`, assertText: `assert.ok((await (await ${el}).getText()).includes(${v}));`, assertCount: `assert.equal((await browser.$$(${q(cssLocator(s.locator || {}))})).length, ${Number(s.value)});`, assertVisible: `assert.ok(await (await ${el}).isDisplayed());`, assertUrl: `assert.ok((await browser.getUrl()).includes(${v}));`, waitForResponse: `// TODO: ${s.action}`, manual: `// TODO manual: ${s.action}` })[s.automationAction] || `// TODO: ${s.action}`;
  });
  return `const { remote } = require('webdriverio');\nconst assert = require('node:assert');\n(async () => {\n  const connection = process.env.ETMS_DESKTOP_RUNNER === '1' ? {} : { hostname: process.env.SELENIUM_HOST || '127.0.0.1', port: 4444, path: '/wd/hub' };\n  const browser = await remote({ ...connection, logLevel: 'silent', capabilities: { browserName: 'chrome' } });\n  try {\n${browserLoginSource('WebdriverIO', testCase)}    await browser.url(process.env.TARGET_URL || ${q(testCase.targetUrl)});\n${lines.map((x) => `    ${x}`).join('\n')}\n  } finally { await browser.deleteSession(); }\n})();\n`;
}

function robot(testCase) {
  const lines = (testCase.testSteps || []).map((s) => {
    const el = `css:${cssLocator(s.locator || {})}`;
    const value = s.value || s.testData || '';
    const v = /^\$[\w:.-]+$/.test(value) ? '${data:' + value.slice(1) + '}' : value || '${EMPTY}';
    return ({ goto: s.value ? `${'${destination}'}=    Evaluate    urllib.parse.urljoin($TARGET_URL, ${q(s.value)})    modules=urllib.parse\n    Go To    ${'${destination}'}` : 'Go To    ${TARGET_URL}', click: `Click Element    ${el}`, fill: `Input Text    ${el}    ${v}`, select: `Select From List By Label    ${el}    ${v}`, check: `Select Checkbox    ${el}`, uncheck: `Unselect Checkbox    ${el}`, press: `Press Keys    ${el}    ${v}`, assertText: `Element Should Contain    ${el}    ${v}`, assertCount: `${'${count}'}=    Get Element Count    ${el}\n    Should Be Equal As Integers    ${'${count}'}    ${Number(s.value)}`, assertVisible: `Element Should Be Visible    ${el}`, assertUrl: `Location Should Contain    ${v}`, waitForResponse: `# TODO network wait: ${s.action}`, manual: `# TODO manual: ${s.action}` })[s.automationAction] || `# TODO: ${s.action}`;
  });
  return `*** Settings ***\nLibrary    SeleniumLibrary\n\n*** Variables ***\n${'${TARGET_URL}'}    %{TARGET_URL=${testCase.targetUrl}}\n\n*** Test Cases ***\n${testCase.title}\n    Open Browser    about:blank    chrome    remote_url=%{SELENIUM_REMOTE_URL}\n${needsLogin(testCase) ? '    Register Keyword To Run On Failure    NONE\n' : ''}${browserLoginSource('RobotFramework', testCase)}    Go To    ${'${TARGET_URL}'}\n${lines.map((x) => `    ${x}`).join('\n')}\n    [Teardown]    Close All Browsers\n${needsLogin(testCase) ? robotLoginKeyword : ''}`;
}

const options = {
  Playwright: { language: 'TypeScript', ext: 'spec.ts', compile: playwright },
  Selenium: { language: 'JavaScript', ext: 'selenium.js', compile: selenium },
  Cypress: { language: 'JavaScript', ext: 'cy.js', compile: cypress },
  WebdriverIO: { language: 'JavaScript', ext: 'wdio.js', compile: webdriverio },
  RobotFramework: { language: 'Robot', ext: 'robot', compile: robot },
};

async function resolveGenerationRuntime(testCase, environmentId) {
  if (!environmentId) return resolveCaseRuntime(testCase);
  const environment = await TestEnvironment.findById(environmentId).select('project name status targetUrl');
  if (!environment) throw new AppError('Environment dùng để phân tích không tồn tại.', 404);
  if (String(environment.project) !== String(testCase.testSuite.project)) throw new AppError('Environment không thuộc cùng Project với Test Case.', 400);
  if (environment.status !== 'Ready' || !environment.targetUrl) throw new AppError('Environment dùng để phân tích phải ở trạng thái Ready và có URL.', 409);
  return { targetUrl: environment.targetUrl, environmentId: environment._id };
}

async function generateScript({ testCaseId, engine, userId, environmentId, preparation, manualOnly = false }) {
  const config = options[engine];
  if (!config) throw new AppError('Automation engine không được hỗ trợ.', 400);
  const testCase = await TestCase.findById(testCaseId).populate('testSuite', 'project');
  if (!testCase) throw new AppError('Test Case không tồn tại.', 404);
  if (!['Approved', 'Active'].includes(testCase.status)) throw new AppError('Test Case phải được duyệt trước khi tạo script.', 409);
  const runtime = await resolveGenerationRuntime(testCase, environmentId);
  if (testCase.e2e?.systemProfile && !runtime) throw new AppError('System Profile chưa có runtime sẵn sàng.', 409);
  const resolvedCase = { ...testCase.toObject(), targetUrl: runtime?.targetUrl || testCase.targetUrl || '' };
  if (isOriginalFoodRushUrl(resolvedCase.targetUrl)) {
    throw new AppError('Hãy chọn FoodRush Sandbox. Bản FoodRush gốc chỉ dùng để đọc mã nguồn.', 422);
  }
  const confirmed = preparation?.inputMode === 'confirmed';
  if (confirmed && !supportedEngines.includes(engine)) throw new AppError('Chọn Playwright, Selenium hoặc Cypress.', 422);
  let prepared;
  let generationNote = '';
  let suggestions = [];
  if (preparation) {
    const { resolvePreparation, loginConfiguration } = require('./automationPreparationService');
    const environment = await TestEnvironment.findById(runtime?.environmentId);
    try {
      prepared = await resolvePreparation({ environment, input: preparation, engine, testCase, project: testCase.testSuite.project });
      resolvedCase.targetUrl = prepared.entryPath;
      runtime.login = await loginConfiguration(environment._id, prepared.loginProfile);
    } catch (error) {
      if (!confirmed || !error.isOperational) throw error;
      generationNote = error.message;
      prepared = { inputMode: 'confirmed', role: 'guest', entryPath: resolvedCase.targetUrl, blockedPreparation: generationNote };
    }
    resolvedCase.preparation = prepared;
    runtime.preparation = prepared;
    runtime.image = preparation.image;
  }
  let authoredSteps;
  if (!generationNote) {
    try { authoredSteps = resolveAuthoredSteps(preparation?.steps, resolvedCase, resolvedCase.targetUrl); }
    catch (error) {
      if (!confirmed || !error.isOperational) throw error;
      generationNote = error.message;
    }
  }
  if (authoredSteps) resolvedCase.testSteps = authoredSteps;
  const foodRushDashboard = !prepared && matchesFoodRushDashboard(resolvedCase);
  if (foodRushDashboard) {
    if (!runtime?.environmentId) throw new AppError('Hãy chọn Environment FoodRush ở trạng thái Ready.', 422);
    const target = URL.parse(runtime.targetUrl);
    if (!target || target.username || target.password || !['localhost', '127.0.0.1', 'host.docker.internal'].includes(target.hostname) || !/^\/foodrush\/?$/i.test(target.pathname)) {
      throw new AppError('Hãy chọn Environment FoodRush cục bộ có Base URL trỏ tới thư mục /foodrush/.', 422);
    }
  }
  const needsDraft = !generationNote && !foodRushDashboard && ((confirmed && !authoredSteps) || requiresRuntimeDraft(resolvedCase));
  if (needsDraft && manualOnly) throw new AppError('Hãy khai báo đầy đủ thao tác, locator và kiểm tra kết quả trước khi tạo script.', 422);
  if (needsDraft && !runtime?.targetUrl) throw new AppError('Test Case chưa có locator và assertion. Hãy chọn Environment Ready để phân tích website trước khi sinh script.', 422);
  if (needsDraft) {
    let draft;
    try {
      draft = await require('./automationStepDraftService').draftAutomationSteps(resolvedCase, runtime, userId, engine);
    } catch (error) {
      if (confirmed) {
        draft = { note: 'Không đọc được giao diện hoặc AI chưa trả được các bước. Xác nhận locator và thao tác trong bản nháp.' };
      } else {
        if (require('./aiService').isGeminiQuotaExhausted(error)) throw new AppError('AI đã đạt giới hạn sử dụng. Hãy thử lại khi quota được khôi phục.', 503);
        const detail = String(error.message || 'Lỗi không xác định');
        if (/ERR_CONNECTION_REFUSED|ECONNREFUSED|ERR_NAME_NOT_RESOLVED|ENOTFOUND|Timeout|timed out/i.test(detail)) {
          throw new AppError(`Không truy cập được website của Environment (${runtime.targetUrl}). Hãy mở website, kiểm tra lại Environment rồi thử sinh script. ${detail.slice(0, 160)}`, 409);
        }
        throw new AppError(`Không thể phân tích website để sinh script: ${detail.slice(0, 300)}`, 422);
      }
    }
    suggestions = draft?.suggestions || [];
    if (!draft?.steps?.length && confirmed) generationNote = draft?.note || 'Thiếu thao tác hoặc kết quả mong đợi có thể xác minh.';
    else if (!draft?.steps?.length) throw new AppError(`Chưa đủ dữ liệu để sinh script cho Test Case này: ${draft?.note || 'Thiếu thao tác hoặc kết quả mong đợi có thể xác minh.'} Hãy bổ sung Test Case hoặc cấu hình đăng nhập rồi thử lại.`, 422);
    else resolvedCase.testSteps = draft.steps;
  }
  if (generationNote) resolvedCase.testSteps = resolvedCase.testSteps.map((step) => ({ automationAction: 'manual', action: ('Bước ' + step.stepNumber + ' · ' + String(step.action || '') + ' → ' + String(step.expectedResult || '')).replace(/[\r\n\u2028\u2029]+/g, ' ') }));
  if (!foodRushDashboard && engine !== 'Playwright') {
    const unsupportedLocator = resolvedCase.testSteps.find((step) => ['role', 'text'].includes(step.locator?.strategy)
      || (!step.locator?.strategy && step.locator?.role));
    if (unsupportedLocator) {
      const stepLabel = unsupportedLocator.stepNumber ? `Bước ${unsupportedLocator.stepNumber}` : 'Test Case';
      throw new AppError(`${stepLabel} dùng locator theo role hoặc text. Chọn CSS hoặc test ID để chạy trên ${engine}.`, 422);
    }
  }
  const code = foodRushDashboard ? compileFoodRushDashboard(engine, resolvedCase) : config.compile(resolvedCase, config.language);
  const inputIssues = [];
  if (generationNote) inputIssues.push({ level: 'error', code: 'NEEDS_INPUT', message: generationNote });
  if (runtime?.environmentId && !generationNote) {
    const resources = require('./automationResourcesService');
    const values = await resources.runtimeData({ ...prepared, testCase: testCase._id, environment: runtime.environmentId });
    try { resources.substitute(code, values, engine); }
    catch (error) {
      if (!confirmed || !error.isOperational) throw error;
      inputIssues.push({ level: 'error', code: 'NEEDS_INPUT', message: error.message });
    }
  }
  const validation = [...inputIssues, ...(foodRushDashboard ? [] : validateTestCase(resolvedCase)), ...validateCode({ code, engine })];
  validation.push(...await validateSyntax({ code, engine }));
  validation.push(...validateExecutableCode(code));
  validation.push(...validateScenarioCode({ code, engine, testCase, preparation: prepared }));
  const generationErrors = validation.filter((issue) => issue.level === 'error');
  if (!confirmed && generationErrors.length) throw new AppError(generationErrors.map((issue) => `${issue.stepNumber ? 'Bước ' + issue.stepNumber + ' · ' : ''}${issue.message}`).join(' '), 422);
  const latest = await AutomationScript.findOne({ testCase: testCase._id, engine }).sort('-createdAt').select('rootScript revision');
  const script = await AutomationScript.create({ project: testCase.testSuite.project, testCase: testCase._id, sourceCaseUpdatedAt: testCase.updatedAt, generationEnvironment: runtime?.environmentId || null, runtimeUrl: runtime?.targetUrl || '', generationNote, generationSuggestions: suggestions, preparation: prepared, engine, language: config.language, filename: `${slug(testCase.title)}.${config.ext}`, code, codeHash: hashCode(code), rootScript: latest?.rootScript || latest?._id || null, supersedes: latest?._id || null, revision: latest ? (latest.revision || 1) + 1 : 1, validation, status: validation.some((x) => x.level === 'error') ? 'Generated' : 'Validated', createdBy: userId });
  if (!script.rootScript) { script.rootScript = script._id; await script.save(); }
  return script;
}

async function validateScript(script) {
  if (script.status === 'Approved') return script;
  const testCase = await TestCase.findById(script.testCase);
  if (!testCase) throw new AppError('Test Case không tồn tại.', 404);
  let runtime = null;
  if (script.generationEnvironment) {
    const environment = await TestEnvironment.findById(script.generationEnvironment).select('status targetUrl');
    if (environment?.status === 'Ready' && environment.targetUrl) runtime = { targetUrl: environment.targetUrl, environmentId: environment._id };
  } else runtime = await resolveCaseRuntime(testCase);
  const resolvedCase = { ...testCase.toObject(), targetUrl: runtime?.targetUrl || script.runtimeUrl || testCase.targetUrl || '' };
  script.validation = validateCode({ code: script.code, engine: script.engine });
  script.validation.push(...await validateSyntax({ code: script.code, engine: script.engine }));
  script.validation.push(...validateExecutableCode(script.code));
  script.validation.push(...validateScenarioCode({ code: script.code, engine: script.engine, testCase, preparation: script.preparation }));
  if (script.runtimeUrl || requiresRuntimeDraft(resolvedCase)) {
    if (!runtime || (script.runtimeUrl && script.runtimeUrl !== runtime.targetUrl)) script.validation.push({ level: 'error', message: 'Môi trường đã thay đổi hoặc chưa sẵn sàng. Hãy sinh script mới.' });
    else script.runtimeUrl = runtime.targetUrl;
  } else {
    script.validation.push(...validateTestCase(resolvedCase));
  }
  if (!isScriptCurrent(script, testCase)) script.validation.push({ level: 'error', message: 'Test Case đã thay đổi hoặc chưa được duyệt; cần sinh script mới sau khi duyệt.' });
  if (script.preparation?.blockedPreparation) script.validation.push({ level: 'error', code: 'NEEDS_INPUT', message: script.preparation.blockedPreparation + ' Bổ sung trong Auto Test rồi sinh lại.' });
  if (runtime?.environmentId && script.preparation?.inputMode === 'confirmed') {
    const resources = require('./automationResourcesService');
    try {
      const values = await resources.runtimeData({ ...script.preparation.toObject(), environment: runtime.environmentId });
      resources.substitute(script.code, values, script.engine);
    } catch (error) {
      if (!error.isOperational) throw error;
      script.validation.push({ level: 'error', code: 'NEEDS_INPUT', message: error.message });
    }
  }
  script.codeHash = hashCode(script.code);
  script.status = script.validation.some((item) => item.level === 'error') ? 'Generated' : 'Validated';
  if (script.status === 'Validated') script.generationNote = '';
  script.approvedBy = null; script.approvedAt = null; script.reviewNote = '';
  await script.save();
  return script;
}

module.exports = { generateScript, validateScript, validateTestCase, validateCode, validateSyntax, validateExecutableCode, validateScenarioCode, hashCode, isScriptCurrent, resolveGenerationRuntime, options, resolveAuthoredSteps };
