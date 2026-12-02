const { test } = require('node:test');
const assert = require('node:assert/strict');
const access = require('../../services/projectAccessService');
const originalAccess = access.assertProjectAccess;
access.assertProjectAccess = async () => ({});
const controller = require('../../controllers/e2eController');
access.assertProjectAccess = originalAccess;
const { SystemProfile, Requirement, UseCase, UserStory, TestSuite, TestCase, TestPlan } = require('../../models');
const ai = require('../../services/aiService');

test('workflow progress saves both the Use Case source tab and the optional AI workspace', async (t) => {
  const profile = {
    _id: '2'.repeat(24), project: '1'.repeat(24),
    workflow: { lastStep: 'requirement' },
    toObject() { return { workflow: this.workflow }; },
    save: t.mock.fn(async () => {}),
  };
  t.mock.method(SystemProfile, 'findById', async () => profile);
  for (const model of [Requirement, UseCase, UserStory, TestPlan, TestSuite, TestCase]) {
    t.mock.method(model, 'aggregate', async () => []);
  }
  const req = { params: { id: profile._id }, user: { _id: '3'.repeat(24) } };
  let response;
  const res = { status() { return this; }, json(body) { response = body; } };
  for (const lastStep of ['usecase', 'derived', 'usecase']) {
    await controller.updateWorkflowProgress({ ...req, body: { lastStep } }, res);
    assert.equal(response.data.workflow.lastStep, lastStep);
  }
  await assert.rejects(controller.updateWorkflowProgress({ ...req, body: { lastStep: 'unknown' } }, res), /Bước workflow không hợp lệ/);
  assert.equal(profile.save.mock.callCount(), 3);
});

test('manual and GitHub profiles can create document drafts without a runtime', async (t) => {
  const originals = { create: SystemProfile.create, countProfiles: SystemProfile.countDocuments, updateProfiles: SystemProfile.updateMany, findUseCase: UseCase.findById, findStory: UserStory.findById, findPlan: TestPlan.findById, insert: TestCase.insertMany, complete: ai.complete };
  const id = (digit) => digit.repeat(24);
  const project = id('1'); const profileId = id('2'); const useCaseId = id('3'); const storyId = id('4'); const suiteId = id('5'); const planId = id('6');
  let response; let inserted;
  const res = { status(code) { this.code = code; return this; }, json(data) { response = data; return data; } };
  try {
    SystemProfile.create = async (body) => body;
    SystemProfile.countDocuments = async () => 2;
    SystemProfile.updateMany = async () => ({ modifiedCount: 1 });
    await controller.createProfile({ user: { _id: id('7') }, body: { project, name: 'Manual system', mode: 'SystemProfile', description: 'A student submits an assignment.', baseUrl: '' } }, res);
    assert.equal(res.code, 201);
    assert.equal(response.data.baseUrl, '');
    assert.match(response.data.description, /student/);
    assert.equal(response.data.workflow.runNumber, 3);
    assert.equal(response.data.workflow.status, 'Active');
    assert.equal(response.data.workflow.lastStep, 'requirement');

    const story = { _id: storyId, project, approvalStatus: 'Approved', acceptanceCriteria: [{ criteria: 'Submission is saved' }], toObject() { return this; } };
    UserStory.findById = async () => story;
    t.mock.method(TestSuite, 'findOneAndUpdate', async (filter, { $setOnInsert }, options) => {
      assert.equal(filter.project, project);
      assert.equal(filter.systemProfile, profileId);
      assert.equal($setOnInsert.isDesignIntake, true);
      assert.equal(options.upsert, true);
      return { _id: suiteId, ...filter, ...$setOnInsert };
    });
    TestPlan.findById = async () => ({ kind: 'TestPlan', approvalStatus: 'Approved', project, systemProfile: profileId, userStories: [storyId] });
    TestCase.insertMany = async (rows) => { inserted = rows; return rows; };
    ai.complete = async () => ({ text: JSON.stringify({ testCases: [{ title: 'Submit', testSteps: [{ action: 'Open submission', expectedResult: 'Submission page appears', automationAction: 'goto', locator: { strategy: 'css', value: '#invented' } }] }] }) });
    for (const mode of ['SystemProfile', 'GitHubE2E']) {
      const profile = { _id: profileId, project, mode, baseUrl: '', environment: null, roles: [], toObject() { return this; } };
      const useCase = { _id: useCaseId, project, status: 'Approved', name: 'Submit', systemProfile: profile, toObject() { return this; } };
      UseCase.findById = () => ({ populate: async () => useCase });
      await controller.generateCases({ user: { _id: id('7') }, params: { useCaseId }, body: { userStoryId: storyId, testPlanId: planId } }, res);
      assert.equal(res.code, 201);
      assert.equal(inserted[0].testSuite, suiteId);
      assert.equal(inserted[0].targetUrl, '');
      assert.ok(inserted[0].tags.includes('NeedsRuntimeBinding'));
      assert.equal(inserted[0].testSteps[0].automationAction, 'manual');
      assert.equal(inserted[0].testSteps[0].locator, null);
    }
  } finally {
    SystemProfile.create = originals.create; SystemProfile.countDocuments = originals.countProfiles; SystemProfile.updateMany = originals.updateProfiles; UseCase.findById = originals.findUseCase; UserStory.findById = originals.findStory; TestPlan.findById = originals.findPlan; TestCase.insertMany = originals.insert; ai.complete = originals.complete;
  }
});
