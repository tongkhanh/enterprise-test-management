const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { BoardItem, TestPlan, TestRun, TestExecution, AutomationScript, TestEnvironment } = require('../../models');
const projectAccess = require('../../services/projectAccessService');
const activity = require('../../services/projectActivityService');

test('a new Suite Automation run replaces Board links and keeps the Manual run history', async (t) => {
  const id = () => new mongoose.Types.ObjectId();
  const project = id();
  const cycle = id();
  const user = id();
  const environment = { _id: id(), name: 'Staging', targetUrl: 'https://example.test' };
  const manual = { _id: id(), testPlan: id() };
  const secondManual = { _id: id(), testPlan: id() };
  const items = [manual, secondManual].map((run, index) => ({
    _id: id(), cycle, testPlan: run.testPlan, testRun: run._id,
    status: index === 0 ? 'InProgress' : 'Todo',
    reviewState: 'Approved',
    testCase: { _id: id(), title: 'Approved case', status: 'Approved', updatedAt: new Date() },
  }));
  const scripts = items.map(({ testCase }) => ({
    _id: id(), testCase: testCase._id, status: 'Approved', sourceCaseUpdatedAt: testCase.updatedAt,
  }));
  const query = (value) => ({ select() { return this; }, sort() { return this; }, lean: async () => value() });
  let readyScripts = [];
  let sourceRuns = [manual, secondManual];
  let matchedCount = 2;
  const session = { withTransaction: async (callback) => callback(), endSession: async () => {} };
  t.mock.method(projectAccess, 'assertProjectAccess', async (_, value) => assert.equal(value, project));
  t.mock.method(activity, 'recordProjectActivity', async () => {});
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(BoardItem, 'find', () => ({ populate: async () => items }));
  t.mock.method(TestRun, 'find', (filter) => {
    assert.deepEqual(filter.executionMode, { $in: ['Manual', null] });
    return query(() => sourceRuns);
  });
  t.mock.method(TestEnvironment, 'findOne', async () => environment);
  t.mock.method(AutomationScript, 'find', () => query(() => readyScripts));
  const createPlan = t.mock.method(TestPlan, 'create', async ([plan]) => [{ ...plan, _id: id() }]);
  const createRun = t.mock.method(TestRun, 'create', async ([run]) => [{ ...run, _id: id() }]);
  const saveExecutions = t.mock.method(TestExecution, 'insertMany', async () => {});
  const boardWrites = t.mock.method(BoardItem, 'bulkWrite', async () => ({ matchedCount }));

  const { createPlanFromBoard } = require('../../controllers/boardController');
  const req = { user: { _id: user }, body: {
    project, cycle, boardItemIds: items.map((item) => item._id), executionMode: 'Automation',
    manualRunIds: [manual._id, secondManual._id].map(String), testEnvironment: String(environment._id),
  } };
  let result;
  const res = { status(code) { assert.equal(code, 201); return this; }, json(payload) { result = payload.data; } };
  await assert.rejects(createPlanFromBoard({ ...req, body: { ...req.body, testEnvironment: '' } }, res), /Test Environment đang Ready/);
  assert.equal(createPlan.mock.callCount(), 0);

  await createPlanFromBoard(req, res);
  assert.equal(createRun.mock.callCount(), 1);
  assert.equal(result.run.executionMode, 'Automation');
  assert.equal(result.run.totalCases, 2);
  const [executions, executionOptions] = saveExecutions.mock.calls[0].arguments;
  assert.equal(executionOptions.session, session);
  assert.deepEqual(executions.map((execution) => execution.automationScript), [null, null]);
  assert.ok(executions.every((execution) => execution.testRun === result.run._id && execution.result === 'NotRun'));
  const [writes, boardOptions] = boardWrites.mock.calls[0].arguments;
  assert.equal(boardOptions.session, session);
  assert.deepEqual(writes.map(({ updateOne }) => updateOne.filter.testRun), [manual._id, secondManual._id]);
  assert.ok(writes.every(({ updateOne }) => updateOne.update.$set.testRun === result.run._id));
  assert.equal(writes[0].updateOne.update.$push.statusHistory.from, 'InProgress');
  assert.equal(writes[0].updateOne.update.$set.status, 'Todo');
  assert.equal(writes[1].updateOne.update.$push, undefined);

  readyScripts = scripts.slice(0, 1);
  await createPlanFromBoard(req, res);
  assert.deepEqual(saveExecutions.mock.calls[1].arguments[0].map((execution) => execution.automationScript), [scripts[0]._id, null]);
  matchedCount = 1;
  await assert.rejects(createPlanFromBoard(req, res), /Thông tin Test Run trên Board đã thay đổi/);
  sourceRuns = [];
  await assert.rejects(createPlanFromBoard(req, res), /không còn thuộc lượt Manual/);
  assert.equal(createRun.mock.callCount(), 3);
});
