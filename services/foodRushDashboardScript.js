// This scenario is mapped to the FoodRush dashboard source reviewed by QA.
const SESSION = 'FOODRUSH_ADMIN_SESSION';
const ADMIN_EMAIL = 'FOODRUSH_ADMIN_EMAIL';
const ADMIN_PASSWORD = 'FOODRUSH_ADMIN_PASSWORD';
const DASHBOARD = 'admin/admin-panel.php';
const AUTH = 'auth.php';

function isOriginalFoodRushUrl(value) {
  const url = URL.parse(String(value || ''));
  return Boolean(url && ['localhost', '127.0.0.1', 'host.docker.internal'].includes(url.hostname)
    && !url.port && /^\/foodrush(?:\/|$)/i.test(url.pathname));
}

function matchesFoodRushDashboard(testCase) {
  if (testCase.testSteps?.length !== 1 ||
      !testCase.e2e?.routeCoverage?.some((route) => /(?:^|\/)admin\/admin-panel\.php$/i.test(route))) return false;
  const title = testCase.title?.trim().toLowerCase();
  const expected = testCase.testSteps[0].expectedResult || '';
  if (title === 'verify top restaurants display') return /(?:\b5\b).*(?:nhà hàng|restaurants?).*(?:đơn hàng|orders?)/iu.test(expected);
  return title === 'verify revenue calculation for delivered orders'
    && /(?:doanh thu|revenue).*(?:đã giao|delivered)/iu.test(expected);
}

function inspectRanking(root = document) {
  const heading = Array.from(root.querySelectorAll('h2'))
    .find((element) => element.textContent.trim() === 'Top Restaurants');
  const table = heading?.parentElement?.parentElement?.querySelector('table');
  if (!table || !table.getClientRects().length) return 'Không thấy bảng Top Restaurants.';
  const headers = Array.from(table.querySelectorAll('thead th'), (cell) => cell.textContent.trim());
  if (headers[1] !== 'Restaurant' || headers[2] !== 'Orders') return 'Bảng thiếu cột Restaurant hoặc Orders.';
  const rows = Array.from(table.querySelectorAll('tbody tr'));
  if (rows.length !== 5) return 'Bảng phải hiển thị đúng 5 nhà hàng.';
  let previousCount = Infinity;
  for (const [index, row] of rows.entries()) {
    const [rank, name, orders] = Array.from(row.cells, (cell) => cell.textContent.trim());
    if (rank !== String(index + 1) || !name || !/^\d[\d,]*$/.test(orders || '')) {
      return 'Hạng, tên nhà hàng hoặc số đơn không hợp lệ.';
    }
    const count = Number(orders.replace(/,/g, ''));
    if (count > previousCount) return 'Số đơn phải được xếp giảm dần.';
    previousCount = count;
  }
  return 'OK';
}

async function inspectRevenue(root = document) {
  const win = root.defaultView;
  const cards = Array.from(root.querySelectorAll('.stat-card'));
  const valueFor = (label) => cards.find((card) => card.querySelector('.label')?.textContent.trim() === label)
    ?.querySelector('.value')?.textContent.trim();
  const orderCount = valueFor('Total Orders');
  const revenue = valueFor('Total Revenue');
  if (!orderCount || !revenue) return 'Thiếu số đơn hàng hoặc doanh thu trên dashboard.';
  const ordersUrl = new URL('./orders.php', root.URL);
  const response = await win.fetch(ordersUrl.href, { credentials: 'same-origin' });
  if (!response.ok || response.url !== ordersUrl.href) return 'Không mở được danh sách đơn hàng Admin.';
  const orders = new win.DOMParser().parseFromString(await response.text(), 'text/html');
  const table = orders.querySelector('table.data-table');
  const columns = Array.from(table?.querySelectorAll('thead th') || [], (cell) => cell.textContent.trim());
  const totalColumn = columns.indexOf('Total');
  const statusColumn = columns.indexOf('Status');
  if (totalColumn < 0 || statusColumn < 0) return 'Thiếu cột giá tiền hoặc trạng thái đơn hàng.';
  const rows = Array.from(table.querySelectorAll('tbody tr')).filter((row) => row.cells.length === columns.length);
  const expectedCount = Number(orderCount.replace(/,/g, ''));
  if (rows.length !== expectedCount) return 'Danh sách chỉ chứa một phần đơn hàng. Cần dữ liệu kiểm thử có danh sách đầy đủ để đối chiếu doanh thu.';
  let cents = 0;
  for (const row of rows) {
    if (row.cells[statusColumn].textContent.trim() !== 'Delivered') continue;
    const amount = row.cells[totalColumn].textContent.trim().replace(/,/g, '');
    if (!/^\$\d+\.\d{2}$/.test(amount)) return 'Định dạng giá tiền của đơn đã giao không hợp lệ.';
    cents += Number(amount.slice(1).replace('.', ''));
  }
  const expected = '$' + Math.round(cents / 100).toLocaleString('en-US');
  return revenue === expected ? 'OK' : `Doanh thu hiển thị ${revenue}, tổng đơn đã giao phải là ${expected}.`;
}

function compileFoodRushDashboard(engine, testCase) {
  const title = JSON.stringify(testCase.title);
  const base = JSON.stringify(testCase.targetUrl);
  const check = (testCase.title.trim().toLowerCase() === 'verify revenue calculation for delivered orders'
    ? inspectRevenue : inspectRanking).toString();
  const scriptUrls = `const base = new URL(process.env.TARGET_URL || ${base});
if (!base.pathname.endsWith('/')) base.pathname += '/';
const dashboard = new URL('${DASHBOARD}', base);
const session = process.env.${SESSION};
if (!session) throw new Error('Thiếu phiên Admin FoodRush');
const cookie = { name: 'PHPSESSID', value: session, path: '/', httpOnly: true };`;
  if (engine === 'Playwright') return `import { test, expect } from '@playwright/test';
${scriptUrls}
test(${title}, async ({ page, context }) => {
  await context.addCookies([{ ...cookie, domain: base.hostname }]);
  await page.goto(dashboard.href);
  await expect(page, 'Phiên Admin đã hết hạn hoặc không có quyền').toHaveURL(dashboard.href);
  expect(await page.evaluate(${check})).toBe('OK');
});
`;
  if (engine === 'Cypress') return `describe(${title}, () => {
  it('kiểm tra kết quả trên dashboard', () => {
    const base = new URL(Cypress.env('TARGET_URL') || ${base});
    if (!base.pathname.endsWith('/')) base.pathname += '/';
    const dashboard = new URL('${DASHBOARD}', base);
    cy.visit(new URL('${AUTH}', base).href);
    const session = Cypress.env('${SESSION}');
    if (!session) throw new Error('Thiếu phiên Admin FoodRush');
    cy.setCookie('PHPSESSID', session, { path: '/', httpOnly: true, log: false });
    cy.visit(dashboard.href);
    cy.url().should('eq', dashboard.href);
    cy.document().then(async doc => {
      expect(await (${check})(doc)).to.equal('OK');
    });
  });
});
`;
  if (engine === 'RobotFramework') return `*** Settings ***
Library    SeleniumLibrary

*** Variables ***
\${TARGET_URL}    %{TARGET_URL=${testCase.targetUrl}}

*** Test Cases ***
${testCase.title}
    \${base}=    Evaluate    $TARGET_URL.rstrip('/') + '/'
    Open Browser    \${base}${AUTH}    chrome    remote_url=%{SELENIUM_REMOTE_URL}
    Set Log Level    NONE
    \${selenium}=    Get Library Instance    SeleniumLibrary
    \${driver}=    Evaluate    $selenium.driver
    \${cookie}=    Create Dictionary    name=PHPSESSID    value=%{${SESSION}}    path=/    httpOnly=\${TRUE}
    Call Method    \${driver}    add_cookie    \${cookie}
    Set Log Level    INFO
    Go To    \${base}${DASHBOARD}
    Location Should Be    \${base}${DASHBOARD}
    \${ranking}=    Execute Javascript    return (${check.replace(/\\/g, '\\\\').replace(/\s*\n\s*/g, ' ')})();
    Should Be Equal    \${ranking}    OK
    [Teardown]    Close All Browsers
`;
  if (engine === 'Selenium') return `const { Builder } = require('selenium-webdriver');
const assert = require('node:assert/strict');
${scriptUrls}
(async () => {
  const driver = await new Builder().usingServer(process.env.SELENIUM_REMOTE_URL || 'http://127.0.0.1:4444/wd/hub').forBrowser('chrome').build();
  try {
    await driver.get(new URL('${AUTH}', base).href);
    await driver.manage().addCookie(cookie);
    await driver.get(dashboard.href);
    assert.equal(await driver.getCurrentUrl(), dashboard.href, 'Phiên Admin không hợp lệ');
    assert.equal(await driver.executeScript(${check}), 'OK');
  } finally {
    await driver.quit();
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
`;
  if (engine === 'WebdriverIO') return `const assert = require('node:assert/strict');
${scriptUrls}
(async () => {
  const { remote } = await import('webdriverio');
  const connection = process.env.ETMS_DESKTOP_RUNNER === '1' ? {} : {
    hostname: process.env.SELENIUM_HOST || '127.0.0.1', port: 4444, path: '/wd/hub',
  };
  const browser = await remote({ ...connection, logLevel: 'silent', capabilities: { browserName: 'chrome' } });
  try {
    await browser.url(new URL('${AUTH}', base).href);
    await browser.setCookies(cookie);
    await browser.url(dashboard.href);
    assert.equal(await browser.getUrl(), dashboard.href, 'Phiên Admin không hợp lệ');
    assert.equal(await browser.execute(${check}), 'OK');
  } finally {
    await browser.deleteSession();
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
`;
  throw new Error('Automation engine không được hỗ trợ.');
}

function usesFoodRushAdminSession(code) {
  return /\bfunction (?:inspectRanking|inspectRevenue)\(/.test(code) && code.includes(SESSION);
}

function foodRushSessionVariables(code, values, engine) {
  if (!usesFoodRushAdminSession(code)) return {};
  const session = values['secret:' + SESSION];
  if (!/^[a-zA-Z0-9,-]{1,256}$/.test(session || '')) {
    throw new Error('Thiếu hoặc sai giá trị FOODRUSH_ADMIN_SESSION. Hãy cập nhật cookie PHPSESSID của phiên Admin.');
  }
  return { [SESSION]: session, ...(engine === 'Cypress' ? { ['CYPRESS_' + SESSION]: session } : {}) };
}

async function loginFoodRushAdmin(targetUrl, values) {
  const base = new URL(targetUrl);
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  const response = await fetch(new URL('api/auth-action.php', base), {
    method: 'POST',
    body: new URLSearchParams({ action: 'login', email: values['secret:' + ADMIN_EMAIL], password: values['secret:' + ADMIN_PASSWORD] }),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  }).catch(() => { throw new Error('Không kết nối được trang đăng nhập FoodRush. Kiểm tra Environment.'); });
  const result = await response.json().catch(() => null);
  const dashboard = new URL(DASHBOARD, base);
  if (!response.ok || !result?.success || typeof result.redirect !== 'string' ||
      URL.parse(result.redirect, base)?.href !== dashboard.href) {
    throw new Error('Đăng nhập Admin thất bại. Kiểm tra tài khoản thử nghiệm và vai trò Admin trong Environment.');
  }
  const cookie = response.headers.getSetCookie().map((value) => /^PHPSESSID=([a-zA-Z0-9,-]{1,256});/i.exec(value)).find(Boolean);
  if (!cookie) throw new Error('FoodRush không trả về phiên đăng nhập Admin.');
  return cookie[1];
}

module.exports = { SESSION, ADMIN_EMAIL, ADMIN_PASSWORD, isOriginalFoodRushUrl, matchesFoodRushDashboard, compileFoodRushDashboard, usesFoodRushAdminSession, foodRushSessionVariables, loginFoodRushAdmin };
