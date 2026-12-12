const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const access = require('../../services/projectAccessService');
const originalAccess = access.assertProjectAccess;
access.assertProjectAccess = async () => ({});
const { rollbackImportBatch } = require('../../controllers/documentImportController');
access.assertProjectAccess = originalAccess;
const models = require('../../models');

const batchId = '1'.repeat(24);
const projectId = '2'.repeat(24);
const storyId = '3'.repeat(24);
const userId = '4'.repeat(24);
const response = () => ({ status(code) { this.code = code; return this; }, json(body) { this.body = body; } });

function setup(t, { references = 0, approvalStatus = 'Draft', purpose = 'Import' } = {}) {
  const batch = {
    _id: batchId, project: projectId, status: 'Completed', artifactType: 'UserStory', purpose,
    createdArtifactIds: [], save: async () => {},
  };
  const calls = { deleted: 0, updated: null, query: null };
  t.mock.method(models.DocumentImportBatch, 'findById', async () => batch);
  t.mock.method(models.UserStory, 'find', (query) => {
    calls.query = query;
    return { select: async () => [{ _id: storyId, status: 'Backlog', approvalStatus, sourceRevision: 1 }] };
  });
  t.mock.method(models.UserStory, 'deleteMany', async () => { calls.deleted++; });
  t.mock.method(models.UserStory, 'updateMany', async (_query, update) => { calls.updated = update; });
  for (const name of ['UseCase', 'TestPlan', 'TestCase', 'SystemProfile', 'Bug', 'AutomationResult', 'UserStoryDocument', 'DesignMockup', 'Comment', 'DerivedTestBasis']) {
    t.mock.method(models[name], 'countDocuments', async () => name === 'TestCase' ? references : 0);
  }
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (operation) => operation(), endSession: async () => {},
  }));
  return { batch, calls };
}

test('rollback deletes an unreferenced imported User Story draft from a legacy batch', async (t) => {
  const { batch, calls } = setup(t);
  const res = response();
  await rollbackImportBatch({ params: { id: batchId }, user: { _id: userId } }, res);
  assert.equal(String(calls.query['sourceDocument.importBatch']), batchId);
  assert.equal(calls.deleted, 1);
  assert.equal(calls.updated, null);
  assert.equal(batch.status, 'RolledBack');
  assert.equal(res.body.data.mode, 'Deleted');
});

test('rollback keeps a linked User Story and cancels the whole import batch', async (t) => {
  const { batch, calls } = setup(t, { references: 1 });
  const res = response();
  await rollbackImportBatch({ params: { id: batchId }, user: { _id: userId } }, res);
  assert.equal(calls.deleted, 0);
  assert.equal(calls.updated.$set.status, 'Cancelled');
  assert.equal(batch.status, 'Retired');
  assert.equal(res.body.data.referenceCount, 1);
});

test('rollback preserves an approved User Story even without downstream links', async (t) => {
  const { batch, calls } = setup(t, { approvalStatus: 'Approved' });
  await rollbackImportBatch({ params: { id: batchId }, user: { _id: userId } }, response());
  assert.equal(calls.deleted, 0);
  assert.equal(calls.updated.$set.status, 'Cancelled');
  assert.equal(batch.status, 'Retired');
});

test('rollback rejects User Story revision batches', async (t) => {
  setup(t, { purpose: 'Revision' });
  await assert.rejects(
    rollbackImportBatch({ params: { id: batchId }, user: { _id: userId } }, response()),
    (error) => error.statusCode === 409,
  );
});
