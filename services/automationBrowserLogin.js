const { loginConfiguration, sameOriginUrl } = require('./automationPreparationService');

const marker = 'ETMS_BROWSER_LOGIN';
const usesNativeLogin = (code) => code.includes(marker);
const needsLogin = (testCase) => Boolean(testCase.preparation?.role && testCase.preparation.role !== 'guest');

async function browserLoginVariables(environment, profile, engine, translate = (url) => url, suffix = '') {
  const { username, password } = await loginConfiguration(environment._id, profile);
  const config = {
    loginUrl: translate(sameOriginUrl(profile.loginPath, environment.targetUrl).href),
    successUrl: translate(sameOriginUrl(profile.successPath, environment.targetUrl).href),
    usernameSelector: profile.usernameSelector,
    passwordSelector: profile.passwordSelector,
    submitSelector: profile.submitSelector,
    successSelector: profile.successSelector,
    username,
    password,
  };
  return { [(engine === 'Cypress' ? 'CYPRESS_' : '') + marker + suffix]: JSON.stringify(config) };
}

const snippets = {
  Playwright: `const login = JSON.parse(process.env.ETMS_BROWSER_LOGIN || 'null');
  if (!login) throw new Error('Thiếu hồ sơ đăng nhập Environment.');
  try {
    await page.goto(login.loginUrl);
    if (new URL(page.url()).origin !== new URL(login.loginUrl).origin) throw new Error();
    await page.locator(login.usernameSelector).fill(login.username);
    await page.locator(login.passwordSelector).fill(login.password);
    await page.locator(login.submitSelector).click();
    const success = new URL(login.successUrl);
    await page.waitForURL(url => url.origin === success.origin && url.pathname === success.pathname);
    await page.locator(login.successSelector).first().waitFor({ state: 'visible' });
  } catch {
    throw new Error('Đăng nhập thất bại. Kiểm tra tài khoản, control và trang xác nhận.');
  }`,
  Selenium: `const login = JSON.parse(process.env.ETMS_BROWSER_LOGIN || 'null');
    if (!login) throw new Error('Thiếu hồ sơ đăng nhập Environment.');
    try {
      await driver.get(login.loginUrl);
      if (new URL(await driver.getCurrentUrl()).origin !== new URL(login.loginUrl).origin) throw new Error();
      const control = selector => driver.wait(until.elementLocated(By.css(selector)), 10000);
      await (await control(login.usernameSelector)).sendKeys(login.username);
      await (await control(login.passwordSelector)).sendKeys(login.password);
      await (await control(login.submitSelector)).click();
      const success = new URL(login.successUrl);
      await driver.wait(async () => {
        const url = new URL(await driver.getCurrentUrl());
        return url.origin === success.origin && url.pathname === success.pathname;
      }, 10000);
      await driver.wait(until.elementIsVisible(await control(login.successSelector)), 10000);
    } catch {
      throw new Error('Đăng nhập thất bại. Kiểm tra tài khoản, control và trang xác nhận.');
    }`,
  WebdriverIO: `const login = JSON.parse(process.env.ETMS_BROWSER_LOGIN || 'null');
    if (!login) throw new Error('Thiếu hồ sơ đăng nhập Environment.');
    try {
      await browser.url(login.loginUrl);
      if (new URL(await browser.getUrl()).origin !== new URL(login.loginUrl).origin) throw new Error();
      await (await browser.$(login.usernameSelector)).setValue(login.username);
      await (await browser.$(login.passwordSelector)).setValue(login.password);
      await (await browser.$(login.submitSelector)).click();
      const success = new URL(login.successUrl);
      await browser.waitUntil(async () => {
        const url = new URL(await browser.getUrl());
        return url.origin === success.origin && url.pathname === success.pathname;
      }, { timeout: 10000 });
      await (await browser.$(login.successSelector)).waitForDisplayed({ timeout: 10000 });
    } catch {
      throw new Error('Đăng nhập thất bại. Kiểm tra tài khoản, control và trang xác nhận.');
    }`,
  Cypress: `const raw = Cypress.env('ETMS_BROWSER_LOGIN');
    const login = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!login) throw new Error('Thiếu hồ sơ đăng nhập Environment.');
    cy.visit(login.loginUrl, { log: false });
    cy.location('origin', { log: false }).then(origin => {
      if (origin !== new URL(login.loginUrl).origin) throw new Error('Trang đăng nhập đã chuyển sang website khác.');
    });
    cy.get(login.usernameSelector, { log: false }).clear({ log: false }).type(login.username, { log: false, parseSpecialCharSequences: false });
    cy.get(login.passwordSelector, { log: false }).clear({ log: false }).type(login.password, { log: false, parseSpecialCharSequences: false });
    cy.get(login.submitSelector, { log: false }).click({ log: false });
    const success = new URL(login.successUrl);
    cy.location({ timeout: 10000, log: false }).should(location => {
      if (location.origin !== success.origin || location.pathname !== success.pathname) throw new Error('Chưa đến trang xác nhận đăng nhập.');
    });
    cy.get(login.successSelector, { log: false }).first({ log: false }).should('be.visible');`,
  RobotFramework: `    \${previous_log_level}=    Set Log Level    NONE
    TRY
        \${login}=    Evaluate    json.loads(os.environ['ETMS_BROWSER_LOGIN'])    modules=json,os
        Go To    \${login}[loginUrl]
        \${current}=    Get Location
        \${correct_origin}=    Evaluate    urllib.parse.urlsplit($current)[:2] == urllib.parse.urlsplit($login['loginUrl'])[:2]    modules=urllib.parse
        Should Be True    \${correct_origin}
        Wait Until Element Is Visible    css:\${login}[usernameSelector]    10s
        Input Text    css:\${login}[usernameSelector]    \${login}[username]
        Input Password    css:\${login}[passwordSelector]    \${login}[password]
        Click Element    css:\${login}[submitSelector]
        Wait Until Keyword Succeeds    10s    250ms    Xác nhận trang đăng nhập    \${login}[successUrl]
        Wait Until Element Is Visible    css:\${login}[successSelector]    10s
    EXCEPT
        Fail    Đăng nhập thất bại. Kiểm tra tài khoản, control và trang xác nhận.
    FINALLY
        Set Log Level    \${previous_log_level}
        Register Keyword To Run On Failure    Capture Page Screenshot
    END`,
};

function browserLoginSource(engine, testCase, suffix = '') {
  if (!needsLogin(testCase)) return '';
  const prefix = engine === 'RobotFramework' ? '    #' : '    //';
  return `${prefix} Bắt đầu đăng nhập Environment\n${snippets[engine].replaceAll(marker, marker + suffix)}\n${prefix} Kết thúc đăng nhập Environment\n`;
}

const robotLoginKeyword = `\n*** Keywords ***
Xác nhận trang đăng nhập
    [Arguments]    \${expected}
    \${current}=    Get Location
    \${match}=    Evaluate    urllib.parse.urlsplit($current)[:3] == urllib.parse.urlsplit($expected)[:3]    modules=urllib.parse
    Should Be True    \${match}
`;

function businessSource(code) {
  return code.replace(/^[ \t]*(?:#|\/\/) Bắt đầu đăng nhập Environment\r?\n[\s\S]*?^[ \t]*(?:#|\/\/) Kết thúc đăng nhập Environment\r?\n/gm, '');
}

module.exports = { browserLoginSource, browserLoginVariables, businessSource, needsLogin, robotLoginKeyword, usesNativeLogin };
