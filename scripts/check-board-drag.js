// Browser regression check against isolated mock data; never writes to a real project.
const express = require('express');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

async function main() {
  const app = express();
  app.use('/studio', express.static(path.resolve(__dirname, '../public/studio')));
  app.use((_req, res) => res.sendFile(path.resolve(__dirname, '../public/studio/index.html')));
  const server = await new Promise((resolve) => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  let browser;
  try {
    browser = await chromium.launch({ headless: true }).catch((error) => {
      if (process.platform === 'win32') return chromium.launch({ headless: true, channel: 'msedge' });
      throw error;
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(15000);
    const user = { _id: 'qa', fullName: 'QA Demo', role: { name: 'User', permissions: ['project:read'] } };
    await page.addInitScript((user) => {
      localStorage.setItem('etms_token', 'mock-token');
      localStorage.setItem('etms-react-auth', JSON.stringify({ state: { token: 'mock-token', user }, version: 0 }));
    }, user);
    let moves = 0;
    let rejectMove = false;
    let createdRun;
    let newRun;
    const run = { _id: 'manual-run', name: 'Lượt Manual', executionMode: 'Manual' };
    const suite = { _id: 'suite1', name: 'Nộp bài OOP' };
    const items = [1, 2, 3, 4].map((n) => ({
      _id: `item${n}`, cycle: 'c1', status: n === 2 ? 'InProgress' : 'Todo', reviewState: 'Approved',
      ...(n <= 2 && { testPlan: { _id: 'manual-plan' }, testRun: run, executionResult: 'Passed' }),
      testCase: { _id: `tc${n}`, title: `Nộp bài OOP ${n}`, status: 'Approved', testSuite: suite, priority: 'High', testSteps: [] },
    }));
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const endpoint = url.pathname.replace('/api/v1', '');
      let data = [];
      if (endpoint === '/auth/me') data = user;
      else if (endpoint === '/projects') data = [{ _id: 'p1', name: 'CTU e-Learning', key: 'CTU', currentRole: 'Owner' }];
      else if (endpoint === '/workspaces') data = [{ _id: 'w1', name: 'QA', currentRole: 'Owner' }];
      else if (endpoint === '/cycles') data = [{ _id: 'c1', name: 'Sprint 1 · OOP', status: 'Active' }];
      else if (endpoint === '/test-environments') data = [{ _id: 'env1', name: 'Sandbox', status: 'Ready', targetUrl: 'https://example.test' }];
      else if (/\/board-items\/.*\/move/.test(endpoint)) {
        moves++;
        if (rejectMove) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Kiểm tra hoàn tác' }) });
        const item = items.find((item) => endpoint.includes(item._id));
        Object.assign(item, route.request().postDataJSON());
        data = item;
      } else if (endpoint === '/board-items/create-plan') {
        createdRun = route.request().postDataJSON();
        newRun = { _id: 'new-run', name: 'Lượt mới', executionMode: createdRun.executionMode, totalCases: createdRun.boardItemIds.length };
        items.filter((item) => createdRun.boardItemIds.includes(item._id)).forEach((item) => {
          item.testPlan = { _id: 'new-plan' };
          item.testRun = newRun;
        });
        data = { plan: { _id: 'new-plan' }, run: newRun };
      } else if (endpoint === '/test-runs') data = [run, newRun].filter(Boolean);
      else if (endpoint === '/test-runs/new-run') data = { run: newRun, executions: [], scripts: [], automationJobs: [] };
      else if (endpoint === '/test-runs/manual-run') data = { run, executions: [], scripts: [], automationJobs: [] };
      else if (endpoint === '/board-items') data = { items, columns: Object.fromEntries(['Backlog', 'Todo', 'InProgress', 'InReview', 'Done'].map((s) => [s, items.filter((i) => i.status === s)])) };
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${origin}/studio/board?project=p1&cycle=c1`);
    const openSuite = () => page.getByRole('button', { name: /Mở Kanban của Suite/ });
    const prepare = () => page.getByRole('button', { name: 'Chuẩn bị thực thi', exact: true });
    const automate = () => page.getByRole('button', { name: /Tạo lượt Automation/ });
    await openSuite().waitFor();
    await page.getByRole('button', { name: /Mở Test Run.*Manual/ }).waitFor();
    await page.getByRole('button', { name: 'Bắt đầu thực thi' }).waitFor();
    await automate().click();
    const automationDialog = page.getByRole('dialog', { name: 'Tạo lượt Automation' });
    assert.equal(await automationDialog.getByRole('checkbox', { checked: true }).count(), 2);
    assert.equal(await automationDialog.getByRole('button', { name: 'Tạo Test Run' }).isEnabled(), false);
    await automationDialog.getByRole('combobox', { name: /Test Environment Ready/ }).selectOption('env1');
    assert.equal(await automationDialog.getByRole('button', { name: 'Tạo Test Run' }).isEnabled(), true, 'A Ready environment allows planning at 0/2 scripts');
    await automationDialog.getByRole('button', { name: 'Hủy' }).click();
    await prepare().click();
    const preparationDialog = page.getByRole('dialog', { name: 'Chuẩn bị thực thi' });
    await preparationDialog.getByRole('checkbox', { name: /Nộp bài OOP 4/ }).uncheck();
    await preparationDialog.getByRole('button', { name: 'Tạo Test Run' }).click();
    await page.waitForURL((url) => url.pathname.endsWith('/test-execution') && url.searchParams.get('run') === 'new-run' && url.searchParams.get('project') === 'p1');
    await page.getByRole('heading', { name: 'Lượt mới', exact: true }).waitFor();
    assert.deepEqual(createdRun.boardItemIds, ['item3']);
    await page.goBack();
    await page.getByRole('button', { name: /Lượt mới.*Manual/ }).waitFor();
    await openSuite().click();
    await page.locator('[data-card="item1"]').waitFor();
    assert.equal(await page.getByRole('button', { name: /Mở Test Run/ }).count(), 0);
    assert.equal(await prepare().count(), 0);
    assert.equal(await automate().count(), 0);
    assert.equal(await page.locator('nav').count(), 0, 'Board must be separate from sidebar layout');
    assert.equal(await page.locator('body').evaluate((el) => el.scrollHeight <= innerHeight), true, 'Board fits viewport vertically');
    const handle = () => page.getByRole('button', { name: 'Kéo thẻ Nộp bài OOP 1', exact: true });
    const column = (status) => page.locator(`[data-column="${status}"]`);
    await handle().dragTo(column('Done'));
    assert.equal(moves, 0, 'Invalid transitions must not send a move request');
    await handle().dragTo(column('InProgress').locator('[data-card="item2"]'));
    await column('InProgress').locator('[data-card="item1"]').waitFor();
    await page.locator('main[aria-busy="false"]').waitFor();
    assert.equal(items[0].status, 'InProgress');
    await handle().dragTo(column('InReview'));
    await column('InReview').locator('[data-card="item1"]').waitFor();
    await page.locator('main[aria-busy="false"]').waitFor();
    assert.equal(items[0].status, 'InReview');
    rejectMove = true;
    await handle().dragTo(column('InProgress'));
    await page.getByText('Kiểm tra hoàn tác', { exact: true }).waitFor();
    await column('InReview').locator('[data-card="item1"]').waitFor();
    assert.equal(moves, 3);
    assert.equal(items[0].status, 'InReview');
    await page.goto(`${origin}/studio/cycles?tab=board&project=p1&cycle=c1`);
    await openSuite().waitFor();
    assert.ok(page.url().includes('/studio/board?'));
    assert.ok(page.url().includes('cycle=c1'));
    if (process.env.BOARD_QA_SCREENSHOT) await page.screenshot({ path: process.env.BOARD_QA_SCREENSHOT, fullPage: true });
    await page.getByRole('button', { name: /Lượt Manual/ }).click();
    await page.waitForURL((url) => url.pathname.endsWith('/test-execution') && url.searchParams.get('run') === 'manual-run');
    await page.goto(`${origin}/studio/test-execution?project=p1&step=execution`);
    await page.getByText(/Quản lý kế hoạch và Test Run · 0 kế hoạch · 2 đợt chạy/).click();
    await page.getByText('Lượt Manual', { exact: true }).locator('..').getByRole('button', { name: 'Mở Test Run' }).click();
    await page.waitForURL((url) => url.searchParams.get('run') === 'manual-run');
    console.log('PASS: Suite Test Run controls, drag and rollback, legacy Board navigation, and historical Manual Run without a matching profile or plan.');
  } finally { if (browser) await browser.close(); server.close(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
