const mongoose = require('mongoose');
const {
  TestSuite, TestCase, SharedTestData, ReviewRequest, Notification, SystemProfile,
  User, Project, ProjectMembership,
} = require('../models');
const { AppError, list, getById, send, assertObjectId } = require('../utils/http');
const { addKpiPoints } = require('../services/kpiService');
const { assertProjectAccess, getAccessibleProjectIds } = require('../services/projectAccessService');
const { recordProjectActivity } = require('../services/projectActivityService');
const { getWorkspaceRole } = require('../services/workspaceAccessService');
const { exportTestCases } = require('../services/artifactExportService');
const { resolveExportRuntime } = require('../services/e2eRuntimeService');
const { evaluateTestSuite, evaluateTestCase, qualityErrorDetails } = require('../services/documentQualityService');
const { authorizeArtifactApproval } = require('../services/approvalPolicyService');

const accessibleSuiteFilter = async (req) => {
  if (req.query.project) {
    await assertProjectAccess(req.user, req.query.project);
    return { project: req.query.project };
  }
  const projectIds = req.allowedProjectIds || await getAccessibleProjectIds(req.user);
  return projectIds ? { project: { $in: projectIds } } : {};
};

const listSuites = async (req, res) => {
  const suites = await TestSuite.find(await accessibleSuiteFilter(req)).sort('order name').populate('createdBy', 'fullName');
  const nodes = suites.map((suite) => ({ ...suite.toObject(), quality: evaluateTestSuite(suite), children: [] }));
  const map = new Map(nodes.map((node) => [String(node._id), node]));
  const tree = [];
  nodes.forEach((node) => {
    const parent = node.parentSuite && map.get(String(node.parentSuite));
    if (parent) parent.children.push(node); else tree.push(node);
  });
  send(res, tree);
};

const createSuite = async (req, res) => {
  if (!req.body.project) throw new AppError('Project là bắt buộc.', 400);
  await assertProjectAccess(req.user, req.body.project);
  if (req.body.parentSuite) {
    const parent = await getById(TestSuite, req.body.parentSuite);
    if (String(parent.project) !== String(req.body.project)) throw new AppError('Suite cha phải thuộc cùng Project.', 400);
  }
  if (req.body.systemProfile) {
    const profile = await SystemProfile.findById(req.body.systemProfile).select('project');
    if (!profile || String(profile.project) !== String(req.body.project)) throw new AppError('System Profile phải thuộc cùng Project.', 400);
  }
  const { designKey: _internalKey, isDesignIntake: _intake, ...fields } = req.body;
  send(res, await TestSuite.create({ ...fields, createdBy: req.user._id }), 201);
};

const updateSuite = async (req, res) => {
  const suite = await getById(TestSuite, req.params.id);
  await assertProjectAccess(req.user, suite.project);
  if (suite.isDesignIntake) throw new AppError('Khu vực chờ phân Suite do Studio quản lý.', 409);
  req._auditBefore = suite.toObject();
  if (String(req.body.parentSuite || '') === String(suite._id)) throw new AppError('Suite không thể là cha của chính nó.', 400);
  const { designKey: _internalKey, isDesignIntake: _intake, ...changes } = req.body;
  const originalName = suite.name;
  const originalParent = String(suite.parentSuite || '');
  Object.assign(suite, changes);
  if (suite.designKey && (suite.name !== originalName || String(suite.parentSuite || '') !== originalParent)) suite.designKey = undefined;
  await suite.save();
  send(res, suite);
};

const deleteSuite = async (req, res) => {
  const suite = await getById(TestSuite, req.params.id);
  await assertProjectAccess(req.user, suite.project);
  if (await TestSuite.exists({ parentSuite: suite._id })) throw new AppError('Hãy xóa hoặc di chuyển các Suite con trước.', 409);
  if (await TestCase.exists({ testSuite: suite._id })) throw new AppError('Hãy xóa hoặc di chuyển Test Case trong Suite trước.', 409);
  req._auditBefore = suite.toObject();
  await suite.deleteOne();
  send(res, { _id: suite._id });
};

const listCases = async (req, res) => {
  const suites = await TestSuite.find(await accessibleSuiteFilter(req)).distinct('_id');
  const result = await list(TestCase, req, {
    baseFilter: { testSuite: { $in: suites } },
    filters: ['testSuite', 'userStory', 'status', 'priority', 'type', 'createdBy'],
    searchFields: ['title', 'description', 'tags'],
    populate: [
      { path: 'testSuite', select: 'name project' },
      { path: 'userStory linkedUserStories', select: 'title externalReference acceptanceCriteria' },
      { path: 'linkedRequirements e2e.requirements', select: 'requirementId title scope' },
      { path: 'linkedUseCases e2e.useCase', select: 'code name scope' },
      { path: 'createdBy', select: 'fullName email' },
      { path: 'sharedTestData', select: 'name category data' },
    ],
  });
  send(res, result.data.map((item) => ({ ...item.toObject(), quality: evaluateTestCase(item) })), 200, { pagination: result.pagination });
};

const getCase = async (req, res) => {
  const testCase = await getById(TestCase, req.params.id, [
    { path: 'testSuite', select: 'name project' },
    { path: 'userStory linkedUserStories', select: 'title externalReference acceptanceCriteria' },
    { path: 'linkedRequirements e2e.requirements', select: 'requirementId title scope' },
    { path: 'linkedUseCases e2e.useCase', select: 'code name scope' },
    { path: 'sharedTestData' }, { path: 'createdBy', select: 'fullName email' },
  ]);
  await assertProjectAccess(req.user, testCase.testSuite.project);
  send(res, { ...testCase.toObject(), quality: evaluateTestCase(testCase) });
};

// Export selected cases or all cases in an explicitly selected document round.
const exportCases = async (req, res) => {
  const { testCaseIds, systemProfileId } = req.body || {};
  const requestedIds = [...new Set(Array.isArray(testCaseIds) ? testCaseIds.map(String).filter(Boolean) : [])];
  if (!systemProfileId && (!requestedIds.length || requestedIds.length > 500)) throw new AppError('Chọn từ 1 đến 500 Test Case để xuất Excel.', 400);
  if (testCaseIds !== undefined && !requestedIds.length) throw new AppError('Danh sách Test Case không hợp lệ.', 400);
  if (requestedIds.some((id) => !mongoose.isValidObjectId(id))) throw new AppError('Danh sách Test Case không hợp lệ.', 400);
  const filter = requestedIds.length ? { _id: { $in: requestedIds } } : {};
  let profile;
  if (systemProfileId) {
    assertObjectId(systemProfileId, 'Đợt tài liệu');
    profile = await getById(SystemProfile, systemProfileId);
    await assertProjectAccess(req.user, profile.project);
    filter['e2e.systemProfile'] = profile._id;
  }
  const cases = await TestCase.find(filter)
    .populate('testSuite', 'name project')
    .populate('userStory linkedUserStories', 'title externalReference acceptanceCriteria')
    .populate('e2e.useCase linkedUseCases', 'name code scope')
    .populate('e2e.requirements linkedRequirements', 'requirementId title scope')
    .sort({ testCaseId: 1, createdAt: 1 })
    .lean();
  if (requestedIds.length && cases.length !== requestedIds.length) throw new AppError('Có Test Case không tồn tại hoặc không thuộc đợt đã chọn.', 404);
  if (!cases.length) throw new AppError('Đợt tài liệu này chưa có Test Case để xuất Excel.', 404);
  const projectId = String(profile?.project || cases[0].testSuite?.project || '');
  if (!projectId || cases.some((item) => String(item.testSuite?.project || '') !== projectId)) {
    throw new AppError('Một lần xuất chỉ bao gồm Test Case thuộc cùng một Project.', 400);
  }
  if (!profile) await assertProjectAccess(req.user, projectId);
  const output = await exportTestCases(await resolveExportRuntime(cases));
  res.setHeader('Content-Type', output.mime);
  res.setHeader('Content-Disposition', 'attachment; filename="test-cases.xlsx"');
  res.send(output.buffer);
};

const createCase = async (req, res) => {
  const suite = await getById(TestSuite, req.body.testSuite);
  await assertProjectAccess(req.user, suite.project);
  if (suite.isDesignIntake) throw new AppError('Hãy chọn một Test Suite để tạo Test Case thủ công.', 422);
  const testCase = await TestCase.create({ ...req.body, createdBy: req.user._id });
  await addKpiPoints({ user: req.user._id, project: suite.project, points: 2, reason: `Viết test case: ${testCase.title}`, entityType: 'TestCase', entityId: testCase._id, counters: { testCasesWritten: 1 } });
  send(res, testCase, 201);
};

const updateCase = async (req, res) => {
  const testCase = await getById(TestCase, req.params.id);
  const suite = await getById(TestSuite, testCase.testSuite);
  await assertProjectAccess(req.user, suite.project);
  req._auditBefore = testCase.toObject();
  if (testCase.e2e?.systemProfile && testCase.status === 'NeedsReview') throw new AppError('Test Case đang chờ duyệt, không thể chỉnh sửa.', 409);
  if ((suite.isDesignIntake || testCase.e2e?.systemProfile) && req.body.testSuite !== undefined && String(req.body.testSuite) !== String(testCase.testSuite)) {
    throw new AppError('Dùng Tổ chức Test Suite để chuyển Test Case đã duyệt.', 409);
  }
  const editable = [
    'title', 'objective', 'description', 'preconditions', 'postconditions', 'testDesignTechniques', 'priority', 'type', 'estimatedTime',
    'testSteps', 'tags', 'testSuite', 'userStory', 'sharedTestData', 'targetUrl',
    'module', 'feature', 'primaryTestBasis', 'linkedRequirements', 'linkedUserStories', 'linkedUseCases', 'coverageItems',
    'storyCoverage', 'generatedTestData', 'e2e',
  ];
  editable.forEach((key) => { if (req.body[key] !== undefined) testCase[key] = req.body[key]; });
  if (['Approved', 'Active'].includes(testCase.status)) { testCase.status = testCase.e2e?.systemProfile ? 'Draft' : 'NeedsReview'; testCase.approvalException = undefined; }
  else if (testCase.status === 'Rejected') testCase.status = 'Draft';
  await testCase.save();
  send(res, testCase);
};

const deleteCase = async (req, res) => {
  const testCase = await getById(TestCase, req.params.id);
  const suite = await getById(TestSuite, testCase.testSuite);
  await assertProjectAccess(req.user, suite.project);
  req._auditBefore = testCase.toObject();
  await Promise.all([ReviewRequest.deleteMany({ testCase: testCase._id }), testCase.deleteOne()]);
  send(res, { _id: testCase._id });
};

const moveCasesToSuite = async (req, res) => {
  const { sourceSuiteId, testCases } = req.body;
  assertObjectId(sourceSuiteId, 'Suite hiện tại');
  assertObjectId(req.params.id, 'Suite đích');
  if (String(sourceSuiteId) === String(req.params.id)) throw new AppError('Chọn Suite đích khác Suite hiện tại.', 422);
  if (!Array.isArray(testCases) || !testCases.length || testCases.length > 100) throw new AppError('Chọn từ 1 đến 100 Test Case.', 422);
  const ids = [...new Set(testCases.map(String))];
  ids.forEach((id) => assertObjectId(id, 'Test Case'));
  const [source, destination] = await Promise.all([getById(TestSuite, sourceSuiteId), getById(TestSuite, req.params.id)]);
  await assertProjectAccess(req.user, source.project, { permission: 'testcase:update' });
  if (String(source.project) !== String(destination.project)) throw new AppError('Hai Suite phải thuộc cùng Project.', 409);
  if (destination.isDesignIntake) throw new AppError('Hãy chọn một Test Suite để lưu chính thức.', 422);
  const filter = { _id: { $in: ids }, testSuite: source._id };
  const cases = await TestCase.find(filter).select('status e2e.systemProfile').lean();
  if (cases.length !== ids.length) throw new AppError('Danh sách Test Case đã thay đổi. Hãy tải lại danh sách.', 409);
  const studioCases = cases.filter((item) => source.isDesignIntake || item.e2e?.systemProfile);
  if (studioCases.some((item) => item.status !== 'Approved')) throw new AppError('Chỉ Test Case đã duyệt mới được phân Suite.', 409);
  if (studioCases.length === cases.length) filter.status = 'Approved';
  else if (studioCases.length) filter.$or = [{ status: 'Approved' }, { _id: { $nin: studioCases.map((item) => item._id) } }];
  const targetProfile = String(destination.systemProfile || '');
  if (targetProfile && cases.some((item) => String(item.e2e?.systemProfile || source.systemProfile || '') !== targetProfile)) {
    throw new AppError('Suite đích phải phù hợp với phạm vi tài liệu của Test Case.', 409);
  }
  const { SuiteInput } = require('../services/automationInputService');
  const saved = await SuiteInput.find({ suite: source._id }).select('fields caseFields').lean();
  if (saved.some((row) => row.fields?.length || ids.some((id) => row.caseFields?.[id]?.length))) {
    throw new AppError('Suite nguồn có dữ liệu thực thi đã lưu. Các case được giữ tại Suite hiện tại để bảo toàn cấu hình.', 409);
  }
  const result = await TestCase.updateMany(filter, { $set: { testSuite: destination._id } }, { timestamps: false });
  req._auditEntityId = destination._id;
  req._auditAfter = { sourceSuiteId, destination: destination._id, testCases: ids, moved: result.modifiedCount };
  send(res, { moved: result.modifiedCount });
};

const listData = async (req, res) => {
  let baseFilter = {};
  if (req.query.project) { await assertProjectAccess(req.user, req.query.project); baseFilter.project = req.query.project; }
  else baseFilter.project = { $in: req.allowedProjectIds || await getAccessibleProjectIds(req.user) };
  const result = await list(SharedTestData, req, { baseFilter, filters: ['project', 'category', 'isActive'], searchFields: ['name', 'description'], populate: { path: 'createdBy', select: 'fullName' } });
  send(res, result.data, 200, { pagination: result.pagination });
};
const createData = async (req, res) => { await assertProjectAccess(req.user, req.body.project); send(res, await SharedTestData.create({ ...req.body, createdBy: req.user._id }), 201); };
const updateData = async (req, res) => { const item = await getById(SharedTestData, req.params.id); await assertProjectAccess(req.user, item.project); req._auditBefore = item.toObject(); Object.assign(item, req.body); await item.save(); send(res, item); };
const deleteData = async (req, res) => { const item = await getById(SharedTestData, req.params.id); await assertProjectAccess(req.user, item.project); req._auditBefore = item.toObject(); await item.deleteOne(); send(res, { _id: item._id }); };

const listReviews = async (req, res) => {
  const baseFilter = { $or: [{ reviewer: req.user._id }, { requestedBy: req.user._id }] };
  const result = await list(ReviewRequest, req, {
    baseFilter,
    filters: ['status', 'reviewer', 'requestedBy', 'testCase'],
    populate: [
      {
        path: 'testCase',
        select: 'title description preconditions priority status type estimatedTime testSteps storyCoverage generatedTestData targetUrl testSuite userStory createdBy',
        populate: [
          { path: 'testSuite', select: 'name project', populate: { path: 'project', select: 'name key workspace', populate: { path: 'workspace', select: 'name slug' } } },
          { path: 'userStory', select: 'title acceptanceCriteria' },
          { path: 'createdBy', select: 'fullName email' },
        ],
      },
      { path: 'requestedBy reviewer', select: 'fullName email' },
    ],
  });
  const data = result.data.map((item) => item.toObject ? item.toObject() : item);
  const pairs = data.map((review) => ({
    project: review.testCase?.testSuite?.project?._id || review.testCase?.testSuite?.project,
    user: review.requestedBy?._id || review.requestedBy,
  })).filter((pair) => pair.project && pair.user);
  const memberships = pairs.length ? await ProjectMembership.find({
    project: { $in: [...new Set(pairs.map((pair) => String(pair.project)))] },
    user: { $in: [...new Set(pairs.map((pair) => String(pair.user)))] },
    isActive: true,
  }).populate('teams', 'name key').lean() : [];
  const membershipBySender = new Map(memberships.map((membership) => [`${membership.project}:${membership.user}`, membership]));
  const enriched = data.map((review) => {
    const project = review.testCase?.testSuite?.project;
    const sender = review.requestedBy?._id || review.requestedBy;
    const membership = membershipBySender.get(`${project?._id || project}:${sender}`);
    return { ...review, workflowContext: { workspace: project?.workspace || null, project: project || null, teams: membership?.teams || [] } };
  });
  send(res, enriched, 200, { pagination: result.pagination });
};

const submitReview = async (req, res) => {
  const testCase = await getById(TestCase, req.params.id);
  const quality = evaluateTestCase(testCase);
  if (!quality.canApprove) throw new AppError(`Test Case chưa sẵn sàng gửi review. Cần bổ sung: ${quality.requiredMissing.map((field) => field.label).join(', ')}.`, 400, qualityErrorDetails(quality));
  if (!req.body.reviewer) throw new AppError('Vui lòng chọn một QA khác để review.', 400);
  if (await ReviewRequest.exists({ testCase: testCase._id, status: 'Pending' })) throw new AppError('Test Case đã có yêu cầu duyệt đang chờ.', 409);
  const [suite, reviewer] = await Promise.all([
    TestSuite.findById(testCase.testSuite),
    User.findById(req.body.reviewer).populate('role', 'name'),
  ]);
  if (!suite || !reviewer) throw new AppError('Test Suite hoặc người duyệt không tồn tại.', 404);
  await assertProjectAccess(req.user, suite.project);
  const project = await Project.findById(suite.project);
  const membership = await ProjectMembership.findOne({ project: project._id, user: reviewer._id, isActive: true });
  const reviewerIsProjectMember = membership || project.lead?.equals(reviewer._id) || project.members.some((member) => member.equals(reviewer._id));
  if (!reviewerIsProjectMember) throw new AppError('QA reviewer phải là thành viên Project.', 409);
  const reviewerWorkspaceRole = await getWorkspaceRole(reviewer, project.workspace);
  if (!reviewerWorkspaceRole) throw new AppError('Người duyệt phải là thành viên Workspace.', 409);
  const approvalException = await authorizeArtifactApproval({ projectId: project._id, actorId: reviewer._id, creatorId: testCase.createdBy, responsibility: 'QA', reason: req.body.reviewNote });

  const review = await ReviewRequest.create({ testCase: testCase._id, requestedBy: req.user._id, reviewer: reviewer._id, reviewNote: req.body.reviewNote || '', approvalException });
  testCase.status = 'NeedsReview';
  await testCase.save();
  await Notification.create({ type: 'ReviewRequested', title: 'Yêu cầu duyệt Test Case', message: `${req.user.fullName} yêu cầu bạn duyệt “${testCase.title}”.`, recipient: reviewer._id, sender: req.user._id, relatedEntity: { entityType: 'ReviewRequest', entityId: review._id }, link: `/studio/approvals` });
  send(res, review, 201);
};

const decideReview = async (req, res) => {
  const review = await getById(ReviewRequest, req.params.id);
  if (String(review.reviewer) !== String(req.user._id)) throw new AppError('Yêu cầu này được giao cho QA khác.', 403);
  if (review.status !== 'Pending') throw new AppError('Yêu cầu này đã được xử lý.', 409);
  const decisionMap = { Approved: 'Approve', Rejected: 'Reject', RequestEdit: 'RequestEdit', ClarifyBasis: 'ClarifyBasis', InsufficientInformation: 'InsufficientInformation', RegenerateFailedArea: 'RegenerateFailedArea' };
  const decisionType = decisionMap[req.body.decision];
  const approved = decisionType === 'Approve';
  if (!decisionType) throw new AppError('Quyết định review không hợp lệ.', 400);
  if (!approved && !req.body.reviewNote?.trim()) throw new AppError('Lý do từ chối là bắt buộc.', 400);

  const testCase = await getById(TestCase, review.testCase);
  const suite = await getById(TestSuite, testCase.testSuite);
  await assertProjectAccess(req.user, suite.project);
  if (approved) {
    const quality = evaluateTestCase(testCase);
    if (!quality.canApprove) throw new AppError(`Test Case chưa sẵn sàng duyệt. Cần bổ sung: ${quality.requiredMissing.map((field) => field.label).join(', ')}.`, 400, qualityErrorDetails(quality));
    review.approvalException = await authorizeArtifactApproval({ projectId: suite.project, actorId: req.user._id, creatorId: testCase.createdBy, responsibility: 'QA', reason: review.approvalException?.reason || req.body.reviewNote });
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const currentReview = await ReviewRequest.findOne({ _id: review._id, status: 'Pending', reviewer: req.user._id }).session(session);
      if (!currentReview) throw new AppError('Yêu cầu không còn ở trạng thái Pending.', 409);
      const currentCase = await TestCase.findById(testCase._id).session(session);
      currentReview.status = approved ? 'Approved' : 'Rejected';
      currentReview.decisionType = decisionType;
      currentReview.reviewNote = req.body.reviewNote || '';
      currentReview.reviewedAt = new Date();
      currentReview.approvalException = review.approvalException;
      currentCase.status = approved ? 'Approved' : 'Rejected';
      currentCase.approvalException = approved ? review.approvalException : undefined;
      await currentReview.save({ session });
      await currentCase.save({ session });
    });
  } finally { await session.endSession(); }

  review.status = approved ? 'Approved' : 'Rejected';
  review.decisionType = decisionType;
  review.reviewNote = req.body.reviewNote || '';
  review.reviewedAt = new Date();
  testCase.status = approved ? 'Approved' : 'Rejected';
  if (!approved) await addKpiPoints({ user: review.requestedBy, project: suite.project, points: -5, reason: `Test Case bị từ chối: ${testCase.title}`, entityType: 'TestCase', entityId: testCase._id });
  await Notification.create({ type: 'ReviewCompleted', title: approved ? 'Test Case đã được duyệt' : 'Test Case cần chỉnh sửa', message: req.body.reviewNote || `Kết quả: ${review.status}`, recipient: review.requestedBy, sender: req.user._id, relatedEntity: { entityType: 'ReviewRequest', entityId: review._id }, link: '/studio/ai-generator' });
  await recordProjectActivity({ project: suite.project, actor: req.user._id, action: 'STATUS_CHANGED', entityType: 'TestCase', entityId: testCase._id, title: approved ? `Đã duyệt “${testCase.title}”` : `Đã từ chối “${testCase.title}”` });
  send(res, { review, testCase });
};

module.exports = {
  listSuites, createSuite, updateSuite, deleteSuite, moveCasesToSuite,
  listCases, getCase, exportCases, createCase, updateCase, deleteCase,
  listData, createData, updateData, deleteData,
  listReviews, submitReview, decideReview,
};
