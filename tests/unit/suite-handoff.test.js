const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { BoardItem, SystemProfile, TestCase, TestPlan, TestSuite } = require('../../models');
const { previewSuiteHandoffs, publishSuiteHandoff } = require('../../services/suiteHandoffService');

test('Suite handoff requires the previewed approved membership and preserves Board progress on repeat and update', async (context) => {
  const project = 'project';
  const suite = 'suite';
  const actor = 'owner';
  const profile = { _id: 'round', project, workflow: { testBasisSelection: { confirmed: true }, suiteHandoffs: {} } };
  const plan = { _id: 'plan', name: 'FoodRush' };
  const original = { _id: 'case-a', testSuite: suite, testCaseId: 'TC-1', title: 'Checkout', estimatedTime: 5 };
  const second = { _id: 'case-b', testSuite: suite, testCaseId: 'TC-2', title: 'Order history' };
  let cases = [];
  const query = (data) => ({ select() { return this; }, sort() { return this; }, session() { return this; }, lean: async () => data });
  context.mock.method(TestPlan, 'findOne', (filter) => {
    assert.equal(filter.approvalStatus, 'Approved');
    assert.equal(filter.systemProfile, profile._id);
    return query(plan);
  });
  context.mock.method(TestSuite, 'find', (filter) => {
    assert.deepEqual(filter.isDesignIntake, { $ne: true });
    assert.equal(filter.project, project);
    return query([{ _id: suite, name: 'Orders' }]);
  });
  context.mock.method(TestCase, 'find', (filter) => {
    assert.equal(filter.status, 'Approved');
    assert.equal(filter['e2e.testPlan'], plan._id);
    return query(cases);
  });
  context.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (callback) => callback(), endSession() {} }));
  context.mock.method(SystemProfile, 'findOne', () => query(profile));
  context.mock.method(SystemProfile, 'updateOne', async (filter, update) => {
    assert.equal(filter._id, profile._id);
    const key = `workflow.suiteHandoffs.${suite}`;
    profile.workflow.suiteHandoffs[suite] = update.$set[key];
    return { matchedCount: 1 };
  });
  context.mock.method(BoardItem, 'findOne', () => ({ sort() { return this; }, select() { return this; }, session: async () => ({ position: 4000 }) }));
  const saveCases = context.mock.method(BoardItem, 'bulkWrite', async (ops) => {
    for (const { updateOne } of ops) {
      assert.equal(updateOne.upsert, true);
      assert.equal(updateOne.update.$set.studioHandoffManaged, true);
      for (const key of ['cycle', 'status', 'position', 'testRun', 'statusHistory', 'assignee']) assert(!Object.hasOwn(updateOne.update.$set, key));
    }
  });
  const withdraw = context.mock.method(BoardItem, 'updateMany', async (filter) => {
    assert.equal(filter.cycle, null);
    assert.equal(filter.assignee, null);
    assert.equal(filter.testRun, null);
    assert.equal(filter.testPlan, null);
    assert.equal(filter.status, 'Backlog');
  });
  assert.deepEqual(await previewSuiteHandoffs(profile, null), []);
  await assert.rejects(publishSuiteHandoff(profile._id, project, suite, '', actor), /đã duyệt/);
  cases = [original];
  const [first] = await previewSuiteHandoffs(profile, null);
  assert.deepEqual(first.added.map((item) => item.id), ['case-a']);
  assert.equal((await publishSuiteHandoff(profile._id, project, suite, first.token, actor)).revision, 1);
  assert.deepEqual(await publishSuiteHandoff(profile._id, project, suite, first.token, actor), { suiteId: suite, revision: 1, unchanged: true });
  assert.equal(saveCases.mock.callCount(), 1);
  cases = [second];
  const [diff] = await previewSuiteHandoffs(profile, null);
  assert.deepEqual(diff.added.map((item) => item.id), ['case-b']);
  assert.deepEqual(diff.removed.map((item) => item.id), ['case-a']);
  await assert.rejects(publishSuiteHandoff(profile._id, project, suite, first.token, actor), /đã thay đổi/);
  assert.equal((await publishSuiteHandoff(profile._id, project, suite, diff.token, actor)).revision, 2);
  assert.equal(withdraw.mock.callCount(), 1);
  assert.deepEqual(profile.workflow.suiteHandoffs[suite].cases.map((item) => item.id), ['case-b']);
});
