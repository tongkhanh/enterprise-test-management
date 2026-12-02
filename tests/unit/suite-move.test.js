const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Types: { ObjectId } } = require('mongoose');
const { TestSuite, TestCase } = require('../../models');
const { SuiteInput } = require('../../services/automationInputService');
const projectAccess = require('../../services/projectAccessService');

test('moving existing cases is scoped and preserves revision timestamps and execution inputs', async (context) => {
  const project = new ObjectId();
  const profile = new ObjectId();
  const source = { _id: new ObjectId(), project, systemProfile: profile };
  const destination = { _id: new ObjectId(), project, systemProfile: profile };
  const id = new ObjectId().toString();
  let saved = [];
  context.mock.method(projectAccess, 'assertProjectAccess', async (_, target, options) => {
    assert.equal(target, project);
    assert.equal(options.permission, 'testcase:update');
  });
  context.mock.method(TestSuite, 'findById', async (value) => String(value) === String(source._id) ? source : destination);
  const query = (value) => ({ select: () => ({ lean: async () => value() }) });
  const item = { _id: id, e2e: { systemProfile: profile }, status: 'Draft' };
  context.mock.method(TestCase, 'find', () => query(() => [item]));
  context.mock.method(SuiteInput, 'find', () => query(() => saved));
  const write = context.mock.method(TestCase, 'updateMany', async () => ({ modifiedCount: 1 }));
  const { moveCasesToSuite } = require('../../controllers/testDesignController');
  const req = { params: { id: String(destination._id) }, body: { sourceSuiteId: String(source._id), testCases: [id] } };
  let result;
  for (const status of ['Draft', 'NeedsReview', 'Rejected']) {
    item.status = status;
    await assert.rejects(moveCasesToSuite(req, {}), /Chỉ Test Case đã duyệt/);
  }
  assert.equal(write.mock.callCount(), 0);
  item.status = 'Approved';
  await moveCasesToSuite(req, { status() { return this; }, json(value) { result = value.data; } });
  assert.deepEqual(result, { moved: 1 });
  assert.deepEqual(write.mock.calls[0].arguments, [
    { _id: { $in: [id] }, testSuite: source._id, status: 'Approved' },
    { $set: { testSuite: destination._id } }, { timestamps: false },
  ]);
  saved = [{ caseFields: { [id]: [{ name: 'email' }] } }];
  await assert.rejects(moveCasesToSuite(req, {}), /bảo toàn cấu hình/);
  destination.project = new ObjectId();
  await assert.rejects(moveCasesToSuite(req, {}), /cùng Project/);
  assert.equal(write.mock.callCount(), 1);
});
