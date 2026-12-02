const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Types: { ObjectId } } = require('mongoose');
const { Requirement, SystemProfile, TestPlan, TestSuite, TestCase, UseCase, UserStory } = require('../../models');
const access = require('../../services/projectAccessService');
const ai = require('../../services/aiService');
const { SuiteInput } = require('../../services/automationInputService');

test('design Suite creation is scoped, reuses a name and moves legacy cases without invalidating revisions', async (context) => {
  const project = new ObjectId();
  const profile = new ObjectId();
  const user = new ObjectId();
  const sourceSuiteId = new ObjectId();
  const oldCase = new ObjectId();
  let preparedInputs = [];
  let operations;
  const suites = new Map();
  context.mock.method(access, 'assertProjectAccess', async (_, actual) => assert.equal(actual, project));
  context.mock.method(SystemProfile, 'findById', async () => ({ _id: profile, project }));
  context.mock.method(TestSuite, 'findOne', (filter) => {
    if (filter._id) return { _id: sourceSuiteId, systemProfile: profile, project };
    assert.equal(filter.project, project);
    assert.equal(filter.systemProfile, profile);
    return { collation: async () => suites.get(filter.name.toLowerCase()) };
  });
  context.mock.method(TestSuite, 'findOneAndUpdate', async (filter, update) => {
    const row = { _id: new ObjectId(), ...update.$setOnInsert };
    suites.set(filter.designKey, row);
    return row;
  });
  context.mock.method(SuiteInput, 'find', () => ({ select: () => ({ lean: async () => preparedInputs }) }));
  let caseStatus = 'Draft';
  context.mock.method(TestCase, 'find', (filter) => {
    assert.equal(filter.status, 'Approved');
    return { select: () => ({ lean: async () => filter.status === caseStatus ? [{ _id: oldCase }] : [] }) };
  });
  context.mock.method(TestCase, 'bulkWrite', async (rows) => { operations = rows; return { modifiedCount: rows.length }; });

  const { ensureDesignSuite, regroupLegacySuite } = require('../../controllers/e2eController');
  const call = async (controller, body) => {
    let saved;
    const response = { status() { return this; }, json(value) { saved = value.data; } };
    await controller({ user: { _id: user }, params: { profileId: String(profile) }, body }, response);
    return saved;
  };
  const checkout = await call(ensureDesignSuite, { name: 'Checkout' });
  const auth = await call(ensureDesignSuite, { name: 'Authentication' });
  assert.notEqual(checkout._id, auth._id);
  assert.equal((await call(ensureDesignSuite, { name: 'checkout' }))._id, checkout._id);
  const change = { sourceSuiteId: String(sourceSuiteId), assignments: [{ id: String(oldCase), suiteName: 'Checkout' }] };
  await assert.rejects(call(regroupLegacySuite, change), /Chỉ Test Case đã duyệt/);
  caseStatus = 'Approved';
  preparedInputs = [{ fields: [{ name: 'address' }] }];
  await assert.rejects(call(regroupLegacySuite, change), /cấu hình thực thi/);
  preparedInputs = [];
  assert.deepEqual(await call(regroupLegacySuite, change), { moved: 1 });
  assert.equal(operations[0].updateOne.timestamps, false);
  assert.equal(operations[0].updateOne.filter.status, 'Approved');
  assert.deepEqual(operations[0].updateOne.update, { $set: { testSuite: checkout._id } });
});

test('generated drafts share the profile intake and become eligible for Suite proposals after approval', async (context) => {
  const project = new ObjectId();
  const profileId = new ObjectId();
  const user = new ObjectId();
  const requirementId = new ObjectId();
  const planId = new ObjectId();
  const criterion = 'The checkout summary shows the exact order total.';
  const large = 'Dữ liệu của cả đợt tài liệu. '.repeat(20_000);
  const profile = { _id: profileId, project, name: 'Test profile', roles: [{ name: 'Buyer', credentialSecretRef: 'NEVER_INCLUDE_CREDENTIAL_REF' }], workflow: { drafts: { text: large } }, systemMap: { text: large } };
  const plan = { _id: planId, project, systemProfile: profileId, kind: 'TestPlan', approvalStatus: 'Approved', requirements: [requirementId], useCases: [], userStories: [], scope: `Checkout. ${large}`, testTypes: ['Functional'] };
  plan.environmentRequirements = 'Chrome only';
  plan.environmentSpecifications = [{ category: 'OS', specification: 'Windows 11' }];
  const requirement = { _id: requirementId, project, systemProfile: profileId, status: 'Baselined', title: 'Show order total', description: 'Show the total', acceptanceCriteria: [criterion], revisionHistory: [{ snapshot: large }] };
  const chain = (rows) => ({ select() { return this; }, session() { return this; }, sort() { return this; }, lean: async () => rows });
  let intake;
  const previousSuite = { _id: new ObjectId(), project, systemProfile: profileId, name: 'Checkout' };
  const records = [];
  context.mock.method(access, 'assertProjectAccess', async (_, id) => assert.equal(id, project));
  context.mock.method(SystemProfile, 'findById', async () => ({ ...profile, toObject: () => profile }));
  context.mock.method(SystemProfile, 'findOne', () => ({ session: async () => profile }));
  context.mock.method(TestPlan, 'findById', async () => plan);
  context.mock.method(TestPlan, 'findOne', () => ({ session: async () => plan }));
  context.mock.method(Requirement, 'findById', async () => ({ ...requirement, toObject: () => requirement }));
  context.mock.method(Requirement, 'find', () => chain([requirement]));
  context.mock.method(UserStory, 'find', () => chain([]));
  context.mock.method(UseCase, 'find', () => chain([]));
  context.mock.method(TestSuite, 'findOneAndUpdate', async (filter, update) => {
    assert.equal(filter.project, project);
    assert.equal(filter.systemProfile, profileId);
    assert.equal(update.$setOnInsert.isDesignIntake, true);
    intake ||= { _id: new ObjectId(), ...filter, ...update.$setOnInsert };
    return intake;
  });
  context.mock.method(TestSuite, 'find', () => chain([intake, previousSuite]));
  context.mock.method(TestCase, 'insertMany', async (rows) => rows.map((row) => {
    const created = { ...row, _id: new ObjectId(), updatedAt: new Date(), functionalGroup: 'Checkout' };
    records.push(created);
    return created;
  }));
  context.mock.method(TestCase, 'find', (filter) => {
    assert.equal(filter.status, 'Approved');
    assert(filter.testSuite.$in.includes(intake._id));
    return chain(records.filter((row) => row.status === filter.status));
  });
  context.mock.method(ai, 'complete', async ({ prompt }) => {
    assert(Buffer.byteLength(prompt, 'utf8') < 30_000);
    assert(prompt.includes(criterion));
    assert(prompt.includes('Checkout.'));
    assert(prompt.includes('Functional'));
    assert(prompt.includes('Buyer'));
    assert(prompt.includes('áp dụng yêu cầu trong Test Plan'));
    assert(prompt.includes('Firefox'));
    assert(!/NEVER_INCLUDE_CREDENTIAL_REF|revisionHistory|systemMap|drafts|workflow/.test(prompt));
    return { text: JSON.stringify({ testCases: [{ title: 'Show order total', storyCoverage: [criterion], testSteps: [{ action: 'View order', expectedResult: 'Total is visible' }] }] }) };
  });
  context.mock.method(ai, 'isAiConfigured', () => false);
  delete require.cache[require.resolve('../../controllers/e2eController')];
  const { generateCasesFromRequirement, planDesignSuites } = require('../../controllers/e2eController');
  const call = async (handler, body) => {
    let saved;
    const response = { status() { return this; }, json(value) { saved = value.data; } };
    await handler({ user: { _id: user }, params: { profileId: String(profileId), requirementId: String(requirementId) }, body: { testPlanId: String(planId), ...body } }, response);
    return saved;
  };
  const manualContext = { generationConfig: { generationMode: 'technicalContext' }, environmentContext: { browsers: ['Firefox'] } };
  const [first] = await call(generateCasesFromRequirement, { deferSuiteAssignment: false, testSuiteId: String(previousSuite._id), ...manualContext });
  assert.equal(first.environmentRequirement, 'Chrome only · OS: Windows 11');
  assert.deepEqual(first.generationContext.environmentContext.browsers, ['Firefox']);
  delete plan.environmentRequirements;
  delete plan.environmentSpecifications;
  const [second] = await call(generateCasesFromRequirement, { deferSuiteAssignment: true, ...manualContext });
  assert.equal(second.environmentRequirement, 'Firefox');
  assert.equal(first.status, 'Draft');
  assert.deepEqual(first.storyCoverage, [criterion]);
  assert.equal(first.testSuite, intake._id);
  assert.equal(second.testSuite, intake._id);
  assert.equal(first.e2e.testPlan, planId);
  for (const status of ['Draft', 'NeedsReview', 'Rejected']) {
    first.status = status;
    await assert.rejects(call(planDesignSuites, { caseIds: [String(first._id)] }), /Chỉ Test Case đã duyệt/);
  }
  first.status = 'Approved';
  const proposal = await call(planDesignSuites, { caseIds: [String(first._id)] });
  assert.equal(proposal.assignments[0].sourceSuiteId, String(intake._id));
  assert.equal(proposal.assignments[0].suiteId, String(previousSuite._id));
});
