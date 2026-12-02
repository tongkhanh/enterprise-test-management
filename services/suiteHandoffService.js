const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const { BoardItem, SystemProfile, TestCase, TestPlan, TestSuite } = require('../models');
const { AppError } = require('../utils/http');
const { nextPosition } = require('./boardService');

const entriesOf = (profile) => {
  const handoffs = profile.workflow?.suiteHandoffs;
  return handoffs instanceof Map ? [...handoffs.entries()] : Object.entries(handoffs || {});
};
const caseSummary = (item) => ({ id: String(item._id), code: item.testCaseId, title: item.title });

async function previewSuiteHandoffs(profile, session) {
  const plan = await TestPlan.findOne({
    project: profile.project, systemProfile: profile._id, kind: 'TestPlan', approvalStatus: 'Approved',
  }).sort({ approvedAt: -1, updatedAt: -1, _id: -1 }).select('name').session(session).lean();
  const stored = new Map(entriesOf(profile));
  if (!plan) return [];
  const suites = await TestSuite.find({
    project: profile.project, isDesignIntake: { $ne: true },
    $or: [{ systemProfile: profile._id }, { systemProfile: null }],
  }).select('name').session(session).lean();
  const cases = await TestCase.find({
    'e2e.systemProfile': profile._id, 'e2e.testPlan': plan._id,
    status: 'Approved', testSuite: { $in: suites.map((suite) => suite._id) },
  }).select('testSuite testCaseId title estimatedTime').sort({ _id: 1 }).session(session).lean();
  const bySuite = new Map();
  for (const item of cases) {
    const id = String(item.testSuite);
    if (!bySuite.has(id)) bySuite.set(id, []);
    bySuite.get(id).push(item);
  }
  return suites.flatMap((suite) => {
    const suiteId = String(suite._id);
    const previous = stored.get(suiteId);
    const members = bySuite.get(suiteId) || [];
    if (!members.length && !previous) return [];
    const current = members.map(caseSummary);
    const previousCases = previous?.cases || [];
    const before = new Set(previousCases.map((item) => item.id));
    const after = new Set(current.map((item) => item.id));
    const added = current.filter((item) => !before.has(item.id));
    const removed = previousCases.filter((item) => !after.has(item.id));
    const changed = Boolean(previous && (added.length || removed.length || previous.planId !== String(plan._id)));
    const token = createHash('sha256').update(JSON.stringify([suiteId, String(plan._id), previous?.revision || 0, current.map((item) => item.id)])).digest('hex');
    return [{ suiteId, name: suite.name, planId: String(plan._id), planName: plan.name, cases: current, added, removed, changed, token, revision: previous?.revision || 0, previousPlanName: previous?.planName, members }];
  });
}

async function publishSuiteHandoff(profileId, project, suiteId, token, actor) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      const profile = await SystemProfile.findOne({ _id: profileId, project }).session(session).lean();
      if (!profile) throw new AppError('Không tìm thấy đợt tài liệu trong Project.', 404);
      if (!profile.workflow?.testBasisSelection?.confirmed) throw new AppError('Cần xác nhận Test Basis trước khi bàn giao Suite.', 409);
      const preview = (await previewSuiteHandoffs(profile, session)).find((row) => row.suiteId === suiteId);
      if (!preview) throw new AppError('Suite cần có Test Case đã duyệt thuộc Test Plan của đợt.', 409);
      if (preview.revision && !preview.changed) return { suiteId, revision: preview.revision, unchanged: true };
      if (preview.token !== token) throw new AppError('Danh sách Test Case đã thay đổi. Hãy tải lại và đối chiếu trước khi bàn giao.', 409);
      const key = `workflow.suiteHandoffs.${suiteId}`;
      const revision = preview.revision + 1;
      const snapshot = { suiteId, name: preview.name, planId: preview.planId, planName: preview.planName, cases: preview.cases, revision, publishedAt: new Date(), publishedBy: actor };
      const updated = await SystemProfile.updateOne({ _id: profile._id, ...(preview.revision ? { [`${key}.revision`]: preview.revision } : { [key]: { $exists: false } }) }, { $set: { [key]: snapshot } }, { session });
      if (!updated.matchedCount) throw new AppError('Suite vừa được bàn giao ở phiên khác. Hãy tải lại danh sách.', 409);
      const retained = new Set(entriesOf(profile).filter(([id]) => id !== suiteId).flatMap(([, handoff]) => (handoff.cases || []).map((item) => item.id)));
      const withdrawn = preview.removed.map((item) => item.id).filter((id) => !retained.has(id));
      if (withdrawn.length) await BoardItem.updateMany({
        project, testCase: { $in: withdrawn }, studioHandoffManaged: true, cycle: null, assignee: null, testRun: null, testPlan: null, status: 'Backlog',
      }, { $set: { isArchived: true, archivedReason: 'WithdrawnFromSuiteHandoff' } }, { session });
      if (preview.members.length) {
        const position = await nextPosition({ project, session });
        await BoardItem.bulkWrite(preview.members.map((item, index) => ({
          updateOne: {
            filter: { project, testCase: item._id },
            update: {
              $set: { studioHandoffManaged: true, reviewState: 'Approved', isArchived: false, archivedReason: null },
              $setOnInsert: { cycle: null, status: 'Backlog', position: position + index * 1000, estimate: item.estimatedTime || 0, sourceTestPlan: preview.planId, createdBy: actor, lastMovedBy: actor, statusHistory: [{ from: null, to: 'Backlog', movedBy: actor, movedAt: new Date() }] },
            },
            upsert: true,
          },
        })), { session });
      }
      return { suiteId, revision, unchanged: false };
    });
  } finally {
    await session.endSession();
  }
}

module.exports = { entriesOf, previewSuiteHandoffs, publishSuiteHandoff };
