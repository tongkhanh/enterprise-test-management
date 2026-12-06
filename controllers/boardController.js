const mongoose = require('mongoose');
const {
  BoardItem, Sprint, ProjectLabel, ProjectMembership, TestCase,
  TestPlan, TestRun, TestExecution, AutomationScript, TestEnvironment, SystemProfile,
} = require('../models');
const { AppError, assertObjectId, send } = require('../utils/http');
const { assertProjectAccess } = require('../services/projectAccessService');
const { recordProjectActivity } = require('../services/projectActivityService');
const { nextPosition } = require('../services/boardService');
const { entriesOf, previewSuiteHandoffs, publishSuiteHandoff } = require('../services/suiteHandoffService');
const { deriveExecutionReadiness, assignExecutionModes, scriptFitsEnvironment } = require('../services/executionModeService');
const scriptFields = 'testCase sourceCaseUpdatedAt status engine revision createdAt generationEnvironment runtimeUrl preparation.inputHash';

const STATUSES = ['Backlog', 'Todo', 'InProgress', 'InReview', 'Done'];
const transitions = {
  Backlog: ['Todo'],
  Todo: ['Backlog', 'InProgress'],
  InProgress: ['Todo', 'InReview'],
  InReview: ['InProgress', 'Done'],
  Done: ['InReview'],
};

const itemPopulate = [
  {
    path: 'testCase',
    select: 'title description preconditions priority type status estimatedTime testSteps tags storyCoverage targetUrl automationCandidate executionProfile e2e.systemProfile testSuite userStory createdBy updatedAt',
    populate: [
      { path: 'testSuite', select: 'name project isDesignIntake' },
      { path: 'userStory', select: 'title acceptanceCriteria' },
      { path: 'createdBy', select: 'fullName email' },
    ],
  },
  { path: 'cycle', select: 'name status startDate endDate color' },
  { path: 'assignee createdBy lastMovedBy', select: 'fullName email avatar' },
  { path: 'labels', select: 'name color description' },
  { path: 'testPlan', select: 'name status systemProfile' },
  { path: 'testRun', select: 'name status executionMode passedCount failedCount totalCases' },
];

const attachReadiness = async (items) => {
  const caseIds = items.map((item) => item.testCase?._id).filter(Boolean);
  const scripts = caseIds.length
    ? await AutomationScript.find({ testCase: { $in: caseIds }, archivedAt: null }).select(scriptFields).sort('-createdAt').lean()
    : [];
  const byCase = new Map();
  scripts.forEach((script) => {
    const key = String(script.testCase);
    if (!byCase.has(key)) byCase.set(key, []);
    byCase.get(key).push(script);
  });
  return items.map((item) => {
    const plain = typeof item.toObject === 'function' ? item.toObject() : item;
    const relevant = byCase.get(String(plain.testCase?._id)) || [];
    return {
      ...plain,
      executionReadiness: {
        ...deriveExecutionReadiness(plain.testCase, relevant),
        hasScript: relevant.length > 0,
        runtimes: relevant.filter((script) => deriveExecutionReadiness(plain.testCase, [script]).automationReady)
          .map((script) => ({ targetUrl: script.runtimeUrl || '', environmentId: script.preparation ? String(script.generationEnvironment || '') : null })),
      },
    };
  });
};

const listSuiteHandoffs = async (req, res) => {
  assertObjectId(req.params.profileId, 'Đợt tài liệu');
  const profile = await SystemProfile.findById(req.params.profileId).select('project workflow.suiteHandoffs').lean();
  if (!profile) throw new AppError('Không tìm thấy đợt tài liệu.', 404);
  await assertProjectAccess(req.user, profile.project);
  send(res, (await previewSuiteHandoffs(profile, null)).map(({ members, ...preview }) => preview));
};

const handoffSuite = async (req, res) => {
  const { profileId, suiteId } = req.params;
  assertObjectId(profileId, 'Đợt tài liệu');
  assertObjectId(suiteId, 'Test Suite');
  const profile = await SystemProfile.findById(profileId).select('project').lean();
  if (!profile) throw new AppError('Không tìm thấy đợt tài liệu.', 404);
  await assertProjectAccess(req.user, profile.project, { permission: 'testcase:update' });
  const result = await publishSuiteHandoff(profileId, profile.project, suiteId, req.body?.token, req.user._id);
  req._auditEntityId = profileId;
  req._auditAfter = result;
  send(res, result);
};

const listBoard = async (req, res) => {
  if (!req.query.project) throw new AppError('Project là bắt buộc.', 400);
  await assertProjectAccess(req.user, req.query.project);
  const filter = { project: req.query.project, isArchived: false };
  if (req.query.cycle === 'backlog') filter.cycle = null;
  else if (req.query.cycle && req.query.cycle !== 'all') {
    assertObjectId(req.query.cycle, 'Cycle ID');
    filter.$or = [{ cycle: req.query.cycle }, { cycle: null }];
  }
  if (req.query.assignee) filter.assignee = req.query.assignee;
  if (req.query.priority) {
    const caseIds = await TestCase.find({ priority: req.query.priority }).distinct('_id');
    filter.testCase = { $in: caseIds };
  }
  const items = await BoardItem.find(filter).sort({ status: 1, position: 1, createdAt: 1 }).populate(itemPopulate);
  const profiles = await SystemProfile.find({ project: req.query.project, 'workflow.suiteHandoffs': { $exists: true } }).select('name workflow.suiteHandoffs').lean();
  const published = new Map();
  for (const profile of profiles) {
    for (const [suiteId, snapshot] of entriesOf(profile)) {
      const group = { id: `${profile._id}:${suiteId}`, suiteId, name: snapshot.name, round: profile.name, revision: snapshot.revision, publishedAt: snapshot.publishedAt };
      for (const member of snapshot.cases || []) {
        const previous = published.get(member.id);
        if (!previous || new Date(previous.publishedAt) <= new Date(group.publishedAt)) published.set(member.id, group);
      }
    }
  }
  const visible = items.filter((item) => item.testCase && (!item.studioHandoffManaged
    || published.has(String(item.testCase._id)) || item.cycle || item.assignee || item.testPlan || item.testRun || item.status !== 'Backlog'));
  const enriched = await attachReadiness(visible);
  const runIds = [...new Set(enriched.map((item) => item.testRun?._id?.toString()).filter(Boolean))];
  const results = runIds.length ? await TestExecution.find({ testRun: { $in: runIds }, testCase: { $in: enriched.map((item) => item.testCase._id) } }).select('testCase testRun result').sort({ updatedAt: -1 }).lean() : [];
  const resultByKey = new Map();
  for (const entry of results) {
    const key = `${entry.testRun}:${entry.testCase}`;
    if (!resultByKey.has(key)) resultByKey.set(key, entry.result);
  }
  for (const item of enriched) {
    item.suiteHandoff = published.get(String(item.testCase._id));
    item.executionResult = item.testRun && resultByKey.get(`${item.testRun._id}:${item.testCase._id}`);
  }
  const columns = Object.fromEntries(STATUSES.map((status) => [status, []]));
  enriched.forEach((item) => columns[item.status].push(item));
  send(res, { columns, items: enriched, statuses: STATUSES, transitions });
};

const getBoardItem = async (req, res) => {
  assertObjectId(req.params.id, 'Board Item ID');
  const item = await BoardItem.findById(req.params.id).populate(itemPopulate);
  if (!item) throw new AppError('Board Item không tồn tại.', 404);
  await assertProjectAccess(req.user, item.project);
  send(res, (await attachReadiness([item]))[0]);
};

const updateBoardItem = async (req, res) => {
  const item = await BoardItem.findById(req.params.id);
  if (!item) throw new AppError('Board Item không tồn tại.', 404);
  await assertProjectAccess(req.user, item.project);
  if (req.body.cycle !== undefined) {
    if (req.body.cycle) {
      const cycle = await Sprint.findOne({ _id: req.body.cycle, project: item.project });
      if (!cycle) throw new AppError('Cycle không thuộc Project này.', 409);
      item.cycle = cycle._id;
    } else item.cycle = null;
  }
  if (req.body.assignee !== undefined) {
    if (req.body.assignee) {
      assertObjectId(req.body.assignee, 'Assignee ID');
      const member = await ProjectMembership.findOne({ project: item.project, user: req.body.assignee, isActive: true });
      if (!member) throw new AppError('Assignee phải là thành viên đang hoạt động của Project.', 409);
      item.assignee = member.user;
    } else item.assignee = null;
  }
  if (req.body.labels !== undefined) {
    const labels = await ProjectLabel.find({ _id: { $in: req.body.labels }, project: item.project });
    if (labels.length !== new Set(req.body.labels.map(String)).size) throw new AppError('Có Label không thuộc Project.', 409);
    item.labels = labels.map((label) => label._id);
  }
  if (req.body.estimate !== undefined) item.estimate = Math.max(0, Number(req.body.estimate) || 0);
  if (req.body.dueDate !== undefined) item.dueDate = req.body.dueDate || null;
  await item.save();
  await recordProjectActivity({ project: item.project, actor: req.user._id, action: 'UPDATED', entityType: 'TestCase', entityId: item.testCase, title: 'Đã cập nhật thuộc tính Board Item' });
  await item.populate(itemPopulate);
  send(res, item);
};

const moveBoardItem = async (req, res) => {
  const item = await BoardItem.findById(req.params.id);
  if (!item) throw new AppError('Board Item không tồn tại.', 404);
  await assertProjectAccess(req.user, item.project);
  const toStatus = req.body.status;
  if (!STATUSES.includes(toStatus)) throw new AppError('Trạng thái Board không hợp lệ.', 400);
  const fromStatus = item.status;
  if (fromStatus !== toStatus && !transitions[fromStatus]?.includes(toStatus)) {
    throw new AppError(`Không thể chuyển trực tiếp từ ${fromStatus} sang ${toStatus}.`, 409);
  }
  if (toStatus === 'InProgress' && !item.testRun) throw new AppError('Hãy tạo Execution Plan/Test Run trước khi bắt đầu thực thi.', 409);
  if (toStatus === 'InReview' && item.reviewState !== 'Approved') throw new AppError('Test Case cần được QA duyệt lại trước khi vào In Review.', 409);
  if (toStatus === 'InReview') {
    if (!item.testRun) throw new AppError('Test Case chưa có Test Run để gửi review.', 409);
    const execution = await TestExecution.findOne({ testRun: item.testRun, testCase: item.testCase }).select('result');
    if (!execution || execution.result === 'NotRun') throw new AppError('Hãy thực thi Test Case và ghi nhận kết quả trước khi gửi review.', 409);
  }
  if (toStatus === 'Done') {
    if (!item.testRun) throw new AppError('Hãy tạo Execution Plan/Test Run cho thẻ trước khi chuyển Done.', 409);
    const execution = await TestExecution.findOne({ testRun: item.testRun, testCase: item.testCase }).select('result actualResult notes bugReported');
    if (!execution || execution.result === 'NotRun') throw new AppError('Test Case phải được thực thi và có kết quả trước khi chuyển Done.', 409);
    if (execution.result === 'Failed' && !execution.bugReported) throw new AppError('Kết quả Failed phải được triage và liên kết Bug trước khi chuyển Done.', 409);
    if (['Blocked', 'Skipped'].includes(execution.result) && !String(execution.actualResult || execution.notes || '').trim()) throw new AppError(`${execution.result} phải có lý do hoặc residual risk trước khi chuyển Done.`, 409);
  }

  const destinationCycle = req.body.cycle === undefined ? item.cycle : req.body.cycle || null;
  if (toStatus !== 'Backlog' && !destinationCycle) throw new AppError('Hãy gán Test Case vào một Cycle trước khi bắt đầu thực hiện.', 409);
  if (destinationCycle) {
    const cycle = await Sprint.findOne({ _id: destinationCycle, project: item.project });
    if (!cycle) throw new AppError('Cycle đích không thuộc Project.', 409);
  }
  let position = Number(req.body.position);
  if (!Number.isFinite(position) || position < 0) position = await nextPosition({ project: item.project, cycle: destinationCycle, status: toStatus });
  item.status = toStatus;
  item.cycle = destinationCycle;
  item.position = position;
  item.lastMovedBy = req.user._id;
  if (fromStatus !== toStatus) item.statusHistory.push({ from: fromStatus, to: toStatus, movedBy: req.user._id, movedAt: new Date() });
  await item.save();
  await recordProjectActivity({ project: item.project, actor: req.user._id, action: 'STATUS_CHANGED', entityType: 'TestCase', entityId: item.testCase, title: `Đã chuyển Test Case từ ${fromStatus} sang ${toStatus}` });
  await item.populate(itemPopulate);
  send(res, item);
};

const reorderColumn = async (req, res) => {
  const { project, cycle = null, status, itemIds } = req.body;
  if (!project || !STATUSES.includes(status) || !Array.isArray(itemIds) || !itemIds.length) throw new AppError('project, status và itemIds là bắt buộc.', 400);
  await assertProjectAccess(req.user, project);
  if (itemIds.some((id) => !mongoose.isValidObjectId(id))) throw new AppError('itemIds chứa ID không hợp lệ.', 400);
  const items = await BoardItem.find({ _id: { $in: itemIds }, project, status, cycle: cycle || null, isArchived: false });
  if (items.length !== new Set(itemIds.map(String)).size) throw new AppError('Danh sách sắp xếp không khớp cột hiện tại.', 409);
  await BoardItem.bulkWrite(itemIds.map((id, index) => ({ updateOne: { filter: { _id: id }, update: { $set: { position: (index + 1) * 1000, lastMovedBy: req.user._id } } } })));
  send(res, { itemIds });
};

const createPlanFromBoard = async (req, res) => {
  const {
    project, cycle, boardItemIds, name, environment = 'Staging',
    executionMode = 'Manual', caseModes = [], testEnvironment, manualRunIds,
    buildLabel = '', browser = '', operatingSystem = '', device = '',
  } = req.body;
  if (!project || !Array.isArray(boardItemIds) || !boardItemIds.length) throw new AppError('Project và danh sách Board Item là bắt buộc.', 400);
  if (!['Manual', 'Automation'].includes(executionMode)) throw new AppError('Chọn Manual hoặc Automation cho Test Run.', 400);
  const fromManual = manualRunIds !== undefined;
  if (fromManual) {
    if (executionMode !== 'Automation' || !cycle || !Array.isArray(manualRunIds) || !manualRunIds.length || manualRunIds.length > 100) {
      throw new AppError('Chọn Test Cycle và Test Run Manual để tạo lượt Automation.', 400);
    }
    manualRunIds.forEach((id) => assertObjectId(id, 'Manual Test Run ID'));
  }
  if (!Array.isArray(caseModes) || caseModes.some((entry) => !entry || !boardItemIds.map(String).includes(String(entry.boardItemId)) || entry.mode !== executionMode)) {
    throw new AppError('Mọi Test Case phải dùng phương thức đã chọn cho Test Run.', 400);
  }
  if (boardItemIds.length > 100) throw new AppError('Mỗi Test Plan hỗ trợ tối đa 100 Test Case.', 400);
  await assertProjectAccess(req.user, project);
  const items = await BoardItem.find({ _id: { $in: boardItemIds }, project, isArchived: false })
    .populate('testCase', 'title status type automationCandidate executionProfile e2e.systemProfile updatedAt');
  if (items.length !== new Set(boardItemIds.map(String)).size) throw new AppError('Có Board Item không tồn tại trong Project.', 404);
  const existingRunIds = [...new Set(items.map((item) => String(item.testRun || '')).filter(Boolean))];
  if (!fromManual && existingRunIds.length === 1 && items.every((item) => String(item.testRun || '') === existingRunIds[0])) {
    const run = await TestRun.findById(existingRunIds[0]);
    const plan = run && await TestPlan.findById(run.testPlan);
    if (run && plan) return send(res, { plan, run, reused: true }, 200, { message: 'Các Test Case đã có Test Run. Mở lại Run hiện có.' });
  }
  if (fromManual) {
    const sourceRuns = await TestRun.find({ _id: { $in: existingRunIds }, executionMode: { $in: ['Manual', null] } }).select('testPlan').lean();
    const plansByRun = new Map(sourceRuns.map((run) => [String(run._id), String(run.testPlan)]));
    const sourceIds = new Set(manualRunIds.map(String));
    if (items.some((item) => !sourceIds.has(String(item.testRun)) || !item.testPlan || plansByRun.get(String(item.testRun)) !== String(item.testPlan) || item.status === 'Backlog')) {
      throw new AppError('Một số case không còn thuộc lượt Manual đã chọn. Hãy tải lại Test Board.', 409);
    }
  } else if (items.some((item) => item.testPlan || item.testRun)) {
    throw new AppError('Một hoặc nhiều Test Case đã thuộc kế hoạch chạy. Hãy chọn riêng các Test Case chưa có Run, hoặc mở Run hiện có.', 409);
  }
  const invalid = items.filter((item) => item.reviewState !== 'Approved' || !['Approved', 'Active'].includes(item.testCase?.status));
  if (invalid.length) throw new AppError('Chỉ có thể tạo Test Plan từ Test Case đang Approved.', 409, { invalidItems: invalid.map((item) => item._id) });
  if (cycle && items.some((item) => String(item.cycle || '') !== String(cycle))) throw new AppError('Các thẻ phải được gán vào Cycle đã chọn trước.', 409);
  const profileIds = [...new Set(items.map((item) => String(item.testCase?.e2e?.systemProfile || '')).filter(Boolean))];
  if (profileIds.length > 1) throw new AppError('Các Test Case E2E phải thuộc cùng một System Profile để tạo một Test Run.', 409);

  let selectedEnvironment = null;
  if (executionMode === 'Automation') {
    if (!testEnvironment) throw new AppError('Automation Run cần một Test Environment đang Ready.', 409);
    assertObjectId(testEnvironment, 'Test Environment ID');
    selectedEnvironment = await TestEnvironment.findOne({ _id: testEnvironment, project, status: 'Ready' });
    if (!selectedEnvironment) throw new AppError('Test Environment không thuộc Project hoặc chưa sẵn sàng.', 409);
  }
  const scripts = await AutomationScript.find({ testCase: { $in: items.map((item) => item.testCase._id) }, archivedAt: null })
    .select(scriptFields).sort('-createdAt').lean();
  const scriptsByCase = new Map();
  scripts.forEach((script) => {
    if (selectedEnvironment && !scriptFitsEnvironment(script, selectedEnvironment)) return;
    const key = String(script.testCase);
    if (!scriptsByCase.has(key)) scriptsByCase.set(key, []);
    scriptsByCase.get(key).push(script);
  });
  const entries = items.map((item) => ({
    boardItemId: String(item._id),
    boardItem: item,
    readiness: deriveExecutionReadiness(item.testCase, scriptsByCase.get(String(item.testCase._id)) || []),
  }));
  // A planned Automation run can receive approved scripts later, at execution time.
  const assignments = executionMode === 'Automation'
    ? { groups: { Manual: [], Automation: entries }, blocked: [] }
    : assignExecutionModes({ executionMode, caseModes, items: entries });
  if (assignments.blocked.length) {
    throw new AppError('Một số Test Case chưa sẵn sàng cho phương thức thực thi đã chọn.', 409, { blocked: assignments.blocked });
  }

  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const now = new Date();
      const [plan] = await TestPlan.create([{
        name: name || `Cycle Execution Plan · ${now.toLocaleString('vi-VN')}`,
        description: 'Kế hoạch thực thi được tạo từ các Test Case đã QA phê duyệt trên Test Board.',
        scope: items.map((item) => item.testCase.title).join('; '), status: 'Active',
        kind: 'ExecutionPlan', planLevel: 'CycleExecution', origin: 'Board', systemProfile: profileIds[0] || null,
        environment, project, cycle: cycle || null, boardItems: items.map((item) => item._id),
        testCases: items.map((item) => item.testCase._id), assignee: req.body.assignee || req.user._id,
        approvalStatus: 'Approved', approvedBy: req.user._id, approvedAt: now,
        createdBy: req.user._id, startDate: now,
      }], { session });
      const runs = [];
      for (const mode of ['Manual', 'Automation']) {
        const group = assignments.groups[mode];
        if (!group.length) continue;
        const suffix = assignments.groups.Manual.length && assignments.groups.Automation.length ? ` · ${mode}` : '';
        const [run] = await TestRun.create([{
          name: `${req.body.runName || `Run · ${plan.name}`}${suffix}`,
          description: `${mode} Execution từ Test Board`, executionMode: mode,
          environment: mode === 'Automation' ? selectedEnvironment.name : environment,
          testEnvironment: mode === 'Automation' ? selectedEnvironment._id : null,
          buildLabel, browser, operatingSystem, device,
          status: 'NotStarted', totalCases: group.length,
          testPlan: plan._id, assignee: plan.assignee, createdBy: req.user._id,
        }], { session });
        await TestExecution.insertMany(group.map((entry) => ({
          testRun: run._id,
          testCase: entry.boardItem.testCase._id,
          executionMode: mode,
          automationScript: mode === 'Automation' ? entry.readiness.automationScript : null,
          result: 'NotRun',
        })), { session });
        const runLink = { testPlan: plan._id, testRun: run._id };
        const linked = fromManual
          ? await BoardItem.bulkWrite(group.map(({ boardItem }) => {
            const move = boardItem.status !== 'Todo';
            return { updateOne: {
              filter: {
                _id: boardItem._id, project, cycle, isArchived: false, reviewState: 'Approved',
                testPlan: boardItem.testPlan, testRun: boardItem.testRun, status: boardItem.status,
              },
              update: move ? {
                $set: { ...runLink, status: 'Todo', lastMovedBy: req.user._id },
                $push: { statusHistory: { from: boardItem.status, to: 'Todo', movedBy: req.user._id, movedAt: now } },
              } : { $set: runLink },
            } };
          }), { session })
          : await BoardItem.updateMany(
            { _id: { $in: group.map((entry) => entry.boardItem._id) }, testPlan: null, testRun: null },
            { $set: runLink },
            { session },
          );
        if (linked.matchedCount !== group.length) {
          throw new AppError('Thông tin Test Run trên Board đã thay đổi. Hãy tải lại Test Board.', 409);
        }
        runs.push(run);
      }
      result = {
        plan,
        runs,
        run: runs[0],
        summary: { Manual: assignments.groups.Manual.length, Automation: assignments.groups.Automation.length },
      };
    });
  } finally { await session.endSession(); }
  await recordProjectActivity({ project, actor: req.user._id, action: 'CREATED', entityType: 'TestCase', entityId: items[0].testCase._id, title: `Đã tạo Test Plan “${result.plan.name}” từ ${items.length} thẻ` });
  send(res, result, 201);
};

module.exports = { listBoard, listSuiteHandoffs, handoffSuite, getBoardItem, updateBoardItem, moveBoardItem, reorderColumn, createPlanFromBoard };
