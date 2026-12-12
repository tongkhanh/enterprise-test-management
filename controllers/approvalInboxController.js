const { AutomationScript, Bug, Requirement, TestReport, UseCase } = require('../models');
const { assertProjectAccess, getAccessibleProjectIds } = require('../services/projectAccessService');
const { workspaceRoleHasPermission } = require('../services/workspaceAccessService');
const { getArtifactApprovalEligibility } = require('../services/approvalPolicyService');
const { AppError, assertObjectId, send } = require('../utils/http');

const types = {
  script: { model: AutomationScript, permission: 'testcase:approve', submitPermission: 'execution:execute', field: 'status', ready: ['Validated'] },
  requirement: { model: Requirement, permission: 'requirement:manage', field: 'status', ready: ['Draft', 'Reviewed', 'Changed', 'Rejected'] },
  useCase: { model: UseCase, permission: 'requirement:manage', field: 'status', ready: ['Draft', 'PendingApproval', 'Rejected'] },
  bug: { model: Bug, permission: 'bug:manage', field: 'approvalStatus', automatic: true },
  report: { model: TestReport, permission: 'report:manage', field: 'status', automatic: true },
};
const businessRoles = new Set(['Owner', 'Business_Owner', 'Product_Owner', 'Business_Analyst']);
const { inboxManagerRoles } = require('../services/approvalRequestService');
const finalStates = ['Approved', 'Baselined', 'Rejected'];

function currentRequest(item) {
  return Boolean(item.approvalRequest?.version && item.approvalRequest.version.getTime() === item.updatedAt?.getTime());
}

const submit = async (req, res) => {
  const type = req.params.type;
  const config = Object.hasOwn(types, type) && types[type];
  if (!config || config.automatic) throw new AppError('Loại yêu cầu phê duyệt không hợp lệ.', 400);
  const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.map(String))] : [];
  if (!ids.length || ids.length > 200) throw new AppError('Chọn từ 1 đến 200 mục để gửi duyệt.', 400);
  const results = [];
  for (const id of ids) {
    try {
      assertObjectId(id);
      const item = await config.model.findById(id);
      if (!item) throw new AppError('Không tìm thấy mục cần duyệt.', 404);
      const access = await assertProjectAccess(req.user, item.project);
      if (config.submitPermission && ![config.submitPermission, 'execution:manage'].some(permission => workspaceRoleHasPermission(access.workspaceRole, permission))) {
        throw new AppError('Bạn không có quyền gửi script.', 403);
      }
      if (!config.ready.includes(item[config.field]) || item.archivedAt) throw new AppError('Mục này chưa sẵn sàng gửi duyệt.', 409);
      if (type === 'script') await require('./automationLabController').assertCurrentForApproval(item);
      if (!currentRequest(item)) {
        const result = await config.model.updateOne({ _id: id, updatedAt: item.updatedAt, 'approvalRequest.version': { $ne: item.updatedAt } }, {
          $set: { approvalRequest: { by: req.user._id, at: new Date(), version: item.updatedAt } },
        }, { timestamps: false });
        if (!result.matchedCount && !await config.model.exists({ _id: id, updatedAt: item.updatedAt, 'approvalRequest.version': item.updatedAt })) {
          throw new AppError('Nội dung đã thay đổi. Hãy tải lại và gửi lại.', 409);
        }
      }
      results.push({ id, success: true });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      results.push({ id, success: false, reason: error.message });
    }
  }
  const succeeded = results.filter(item => item.success).length;
  send(res, { results, summary: { requested: ids.length, succeeded, failed: ids.length - succeeded } });
};

async function describe(req, type, config, item, workspaceRoles) {
  if (!item.project) return null;
  const projectId = String(item.project._id);
  if (!workspaceRoles.has(projectId)) {
    workspaceRoles.set(projectId, assertProjectAccess(req.user, projectId));
  }
  const access = await workspaceRoles.get(projectId);
  const pending = config.automatic ? item[config.field] === 'PendingApproval' :
    !item.archivedAt && config.ready.includes(item[config.field]) && (currentRequest(item) || (type === 'useCase' && item.status === 'PendingApproval' && !item.approvalRequest?.version));
  let canDecide = pending && workspaceRoleHasPermission(access.workspaceRole, config.permission)
    && (type === 'script' || workspaceRoleHasPermission(access.workspaceRole, 'workspace:update'));
  if (['script', 'bug', 'report'].includes(type)) canDecide &&= inboxManagerRoles.has(access.workspaceRole);
  if (type === 'requirement') canDecide &&= businessRoles.has(access.workspaceRole) || businessRoles.has(access.membership?.role);
  let requiresReason = false;
  if (canDecide && ['requirement', 'useCase'].includes(type)) {
    const eligibility = await getArtifactApprovalEligibility({ projectId, actorId: req.user._id, creatorId: item.createdBy?._id || item.createdBy, responsibility: 'Business' });
    canDecide = eligibility.canApprove;
    requiresReason = eligibility.requiresReason;
  }
  const author = item.approvalRequest?.by || item.reportedBy || item.createdBy;
  const submitted = String(author?._id || author) === String(req.user._id);
  if (!canDecide && !submitted && String(item.approvedBy || item.baselinedBy) !== String(req.user._id)) return null;
  const state = item[config.field];
  const status = pending ? 'Pending' : finalStates.includes(state) ? (state === 'Baselined' ? 'Approved' : state) : 'Cancelled';
  return {
    _id: item._id, type, status, canDecide, submitted, requiresReason,
    title: item.title || item.filename || item.name,
    description: item.description || item.executiveSummary || '',
    details: type === 'script' ? { code: item.code, engine: item.engine, revision: item.revision, runtimeUrl: item.runtimeUrl }
      : type === 'bug' ? { severity: item.severity, priority: item.priority, environment: item.environment, steps: item.stepsToReproduce, expected: item.expectedResult, actual: item.actualResult, evidence: item.attachments?.map(({ fileName, fileUrl }) => ({ fileName, fileUrl })) }
      : type === 'report' ? { metrics: item.metrics, scope: item.scope, coverage: item.coverage, defects: item.defectSummary, highlights: item.highlights, risks: item.risks, recommendations: item.recommendations, release: item.releaseRecommendation }
      : { steps: item.steps || item.mainFlow, acceptanceCriteria: item.acceptanceCriteria, businessRules: item.businessRules, objective: item.objective },
    jiraRequested: item.jiraRequested, reviewNote: item.reviewNote, version: item.updatedAt,
    workflowContext: { workspace: item.project.workspace, project: item.project },
  };
}

const list = async (req, res) => {
  const projects = await getAccessibleProjectIds(req.user);
  const workspaceRoles = new Map();
  const groups = await Promise.all(Object.entries(types).map(async ([type, config]) => {
    const statuses = { [config.field]: { $in: ['PendingApproval', 'Approved', 'Rejected'] } };
    const criteria = config.automatic ? statuses : { $or: [
      { 'approvalRequest.at': { $ne: null } },
      ...(type === 'useCase' ? [{ status: 'PendingApproval' }] : []),
    ] };
    const items = await config.model.find({ project: { $in: projects }, ...criteria })
      .sort({ updatedAt: -1 }).limit(200)
      .populate({ path: 'project', select: 'name key workspace', populate: { path: 'workspace', select: 'name' } })
      .lean();
    return Promise.all(items.map(item => describe(req, type, config, item, workspaceRoles)));
  }));
  send(res, groups.flat().filter(Boolean));
};

module.exports = { list, submit };
