const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Health } = require('../../models/execution-automation/AutomationResources');
const { Notification, Role, User } = require('../../models');
const { checkWorkerHealth } = require('../../services/automationResourcesService');

test('worker watchdog claims an outage once and alerts again only after recovery', async (context) => {
  const start = new Date('2026-11-30T10:00:00Z');
  const worker = { _id: 'worker', name: 'service:automation', lastSeen: new Date(start - 120000), lastAlertAt: null };
  const alerts = [];
  const pending = (query) => worker.lastAlertAt === null && worker.lastSeen < query.lastSeen.$lt;
  context.mock.method(Health, 'find', (query) => ({
    select: async () => {
      assert.deepEqual(query.name.$in, ['service:environment', 'service:automation', 'service:integration']);
      return pending(query) ? [{ _id: worker._id }] : [];
    },
  }));
  const claim = context.mock.method(Health, 'findOneAndUpdate', async (query, update) => {
    if (!pending(query)) return null;
    worker.lastAlertAt = update.$set.lastAlertAt;
    return worker;
  });
  context.mock.method(Role, 'findOne', () => ({ select: async () => ({ _id: 'admin-role' }) }));
  context.mock.method(User, 'find', () => ({ select: async () => [{ _id: 'admin' }] }));
  context.mock.method(Notification, 'insertMany', async (rows) => alerts.push(...rows));

  await Promise.all([checkWorkerHealth(start), checkWorkerHealth(start)]);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].recipient, 'admin');
  assert.match(alerts[0].message, /^automation /);
  await checkWorkerHealth(new Date(start.getTime() + 600000));
  assert.equal(alerts.length, 1);
  worker.lastAlertAt = null;
  worker.lastSeen = new Date(start.getTime() + 600000);
  await checkWorkerHealth(new Date(start.getTime() + 610000));
  assert.equal(alerts.length, 1);
  await checkWorkerHealth(new Date(start.getTime() + 720000));
  assert.equal(alerts.length, 2);
  assert.equal(claim.mock.callCount(), 3);
});
