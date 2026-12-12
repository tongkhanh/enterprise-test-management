const mongoose = require('mongoose');
const { User, UserStory, UserStoryDocument, UseCase, Comment, DesignMockup, Notification, ProjectMembership, SystemProfile, Requirement, DocumentImportBatch } = require('../models');
const { AppError, list, getById, send } = require('../utils/http');
const { getAccessibleProjectIds, assertProjectAccess } = require('../services/projectAccessService');
const { removeStoredDocument, assertUniqueImportCodes, sha256 } = require('../services/documentExtractionService');
const { normalizeGroup } = require('../services/functionalGroupingService');
const { evaluateUserStory, qualityErrorDetails } = require('../services/documentQualityService');
const { authorizeArtifactApproval, getProjectApprovalContext, resolveProjectArtifactEligibility } = require('../services/approvalPolicyService');
const approvalState = (story) => ({
  business: story.businessApprovalStatus || (story.approvalStatus === 'Approved' ? 'BusinessConfirmed' : 'NotConfirmed'),
  qa: story.qaTestabilityStatus || (story.approvalStatus === 'Approved' ? 'Testable' : 'NotReviewed'),
});

const listStories = async (req, res) => {
  let baseFilter = {};
  if (req.query.project) {
    await assertProjectAccess(req.user, req.query.project);
    baseFilter.project = req.query.project;
  } else {
    const projectIds = req.allowedProjectIds || await getAccessibleProjectIds(req.user);
    if (projectIds) baseFilter.project = { $in: projectIds };
  }
  const result = await list(UserStory, req, {
    baseFilter,
    filters: ['sprint', 'status', 'priority', 'assignee', 'approvalStatus'],
    searchFields: ['title', 'description'],
    populate: [{ path: 'assignee', select: 'fullName email' }, { path: 'createdBy', select: 'fullName' }, { path: 'businessApprovedBy qaReviewedBy', select: 'fullName email' }, { path: 'parentRequirements', select: 'requirementId title status' }, { path: 'sprint', select: 'name' }, { path: 'project', select: 'name key workspace', populate: { path: 'workspace', select: 'name slug' } }],
  });
  const data = result.data.map((item) => item.toObject ? item.toObject() : item);
  const projectIds = [...new Set(data.map((story) => String(story.project?._id || story.project)).filter(Boolean))];
  const viewerAccessByProject = new Map(await Promise.all(projectIds.map(async (projectId) => {
    const access = await assertProjectAccess(req.user, projectId);
    const approval = await getProjectApprovalContext(projectId);
    return [projectId, { access, approval }];
  })));
  const memberships = data.length ? await ProjectMembership.find({
    project: { $in: [...new Set(data.map((story) => String(story.project?._id || story.project)).filter(Boolean))] },
    user: { $in: [...new Set(data.map((story) => String(story.createdBy?._id || story.createdBy)).filter(Boolean))] },
    isActive: true,
  }).populate('teams', 'name key').lean() : [];
  const membershipByCreator = new Map(memberships.map((membership) => [`${membership.project}:${membership.user}`, membership]));
  const enriched = data.map((story) => {
    const project = story.project;
    const creator = story.createdBy?._id || story.createdBy;
    const membership = membershipByCreator.get(`${project?._id || project}:${creator}`);
    const { access, approval } = viewerAccessByProject.get(String(project?._id || project)) || {};
    const policy = (responsibility) => approval
      ? resolveProjectArtifactEligibility({ actorId: req.user._id, creatorId: creator, responsibility }, approval)
      : { canApprove: false };
    const business = policy('Business');
    const qa = policy('QA');
    return {
      ...story,
      quality: evaluateUserStory(story),
      viewerPermissions: {
        canConfirmBusiness: business.canApprove,
        canReviewQaTestability: qa.canApprove,
        businessApproval: business,
        qaApproval: qa,
        projectRole: access?.membership?.role || null,
        workspaceRole: access?.workspaceRole || null,
      },
      workflowContext: { workspace: project?.workspace || null, project: project || null, teams: membership?.teams || [] },
    };
  });
  send(res, enriched, 200, { pagination: result.pagination });
};

const getStory = async (req, res) => {
  const story = await getById(UserStory, req.params.id, [
    { path: 'assignee', select: 'fullName email' }, { path: 'createdBy', select: 'fullName' }, { path: 'sprint', select: 'name' },
  ]);
  await assertProjectAccess(req.user, story.project);
  const [comments, mockups] = await Promise.all([
    Comment.find({ entityType: 'UserStory', entityId: story._id }).sort('createdAt').populate('author mentions', 'fullName email'),
    DesignMockup.find({ userStory: story._id }).sort('-createdAt').populate('uploadedBy', 'fullName'),
  ]);
  const nodes = comments.map((comment) => ({ ...comment.toObject(), replies: [] }));
  const map = new Map(nodes.map((node) => [String(node._id), node]));
  const tree = [];
  nodes.forEach((node) => {
    const parent = node.parentComment && map.get(String(node.parentComment));
    if (parent) parent.replies.push(node); else tree.push(node);
  });
  send(res, { story, comments: tree, mockups });
};

const createStory = async (req, res) => {
  if (!req.body.project) throw new AppError('Project là bắt buộc.', 400);
  await assertProjectAccess(req.user, req.body.project);
  // Creation/import never implies that business scope or testability is
  // confirmed. Those are separate explicit decisions made later.
  const story = await UserStory.create({ ...req.body, approvalStatus: 'Draft', status: 'Backlog', businessApprovalStatus: 'NotConfirmed', businessApprovedBy: null, businessApprovedAt: null, qaTestabilityStatus: 'NotReviewed', qaReviewedBy: null, qaReviewedAt: null, createdBy: req.user._id });
  const linkedUseCases = [...new Set([...(req.body.e2e?.useCases || []), ...(req.body.e2e?.useCase ? [req.body.e2e.useCase] : [])].map(String))];
  if (linkedUseCases.length) await UseCase.updateMany({ _id: { $in: linkedUseCases }, project: req.body.project }, { $addToSet: { userStories: story._id } });
  send(res, story, 201);
};

const importStories = async (req, res) => {
  const { project, systemProfile, stories, document, reference, parentRequirements = [], externalReference = {} } = req.body;
  const profile = await getById(SystemProfile, systemProfile);
  await assertProjectAccess(req.user, profile.project);
  if (String(profile.project) !== String(project)) throw new AppError('Đợt tạo tài liệu không thuộc Project đã chọn.', 400);
  if (!Array.isArray(stories) || !stories.length || stories.some((story) => typeof story?.title !== 'string' || !story.title.trim())) {
    throw new AppError('Mỗi User Story phải có tiêu đề.', 422);
  }
  if (!/^[a-f0-9]{64}$/i.test(document?.fileHash || '') || typeof document.fileName !== 'string' || !document.fileName.trim()) {
    throw new AppError('Thông tin tệp nguồn User Story không hợp lệ.', 400);
  }
  const sourceText = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : '';
  const sourceList = (value, count, length) => Array.isArray(value) ? value.slice(0, count).map((line) => sourceText(line, length)).filter(Boolean) : [];
  const context = document.sharedContext;
  const sharedContext = {
    constraints: (Array.isArray(context?.constraints) ? context.constraints : []).slice(0, 100).map((row) => ({
      code: sourceText(row?.code, 80), title: sourceText(row?.title, 300), description: sourceText(row?.description, 3000), references: sourceList(row?.references, 30, 500),
    })).filter((row) => row.title && row.description),
    confirmations: sourceList(context?.confirmations, 100, 2000),
  };
  if (!Array.isArray(parentRequirements)) throw new AppError('Requirement cha không hợp lệ.', 400);
  const parentIds = [...new Set(parentRequirements.map(String))];
  if (parentIds.some((id) => !mongoose.isValidObjectId(id)) || (parentIds.length && await Requirement.countDocuments({ _id: { $in: parentIds }, project: profile.project }) !== parentIds.length)) {
    throw new AppError('Requirement cha phải thuộc cùng Project.', 400);
  }
  const system = externalReference.system || 'File';
  const ids = stories.map((story) => ({ externalId: String(story.externalId || (stories.length === 1 ? externalReference.externalId || '' : '')).trim() }));
  assertUniqueImportCodes(ids, 'externalId');
  const lists = ['labels', 'inScope', 'outOfScope', 'nonFunctionalRequirements', 'businessRules', 'risks', 'assumptions', 'dependencies', 'definitionOfReady', 'definitionOfDone', 'testDataRequirements', 'dataRestrictions', 'sourceEvidence'];
  const rows = stories.map((story, index) => {
    const { externalId } = ids[index];
    const identity = externalId ? ['code', externalId.toUpperCase()] : ['file', document.fileHash.toLowerCase(), index];
    const documentImportKey = sha256(JSON.stringify([project, systemProfile, system, ...identity]));
    const item = {
      ...Object.fromEntries(lists.map((key) => [key, Array.isArray(story[key]) ? story[key].filter((entry) => typeof entry === 'string' && entry.trim()) : []])),
      documentImportKey, project, reference, parentRequirements: parentIds, createdBy: req.user._id,
      e2e: { systemProfile },
      title: story.title.trim(),
      description: String(story.description || '').trim(),
      businessValue: String(story.businessValue || '').trim(),
      functionalGroup: normalizeGroup(story.functionalGroup),
      priority: story.priority,
      storyPoints: story.storyPoints,
      estimatedHours: story.estimatedHours,
      source: 'ImportedDocument',
      sourceDocument: {
        fileName: sourceText(document.fileName, 255), documentType: 'UserStory', fileHash: document.fileHash, extractedAt: new Date(),
        fieldNotes: Object.fromEntries(['priority', 'storyPoints', 'estimatedHours'].map((key) => [key, sourceText(story.sourceFieldNotes?.[key], 300)]).filter(([, note]) => note)),
      },
      externalReference: { system, externalId, version: externalReference.version, effectiveAt: externalReference.effectiveAt || null },
      acceptanceCriteria: (Array.isArray(story.acceptanceCriteria) ? story.acceptanceCriteria : []).flatMap((entry) => {
        const criteria = typeof entry?.criteria === 'string' ? entry.criteria.trim() : '';
        return criteria ? [{ criteria, isCompleted: false }] : [];
      }),
      approvalStatus: 'Draft',
    };
    const missing = evaluateUserStory(item).requiredMissing;
    if (missing.length) item.reviewNote = 'Cần bổ sung: ' + missing.map((field) => field.label).join(', ') + '.';
    return item;
  });
  let created = [];
  let skipped = 0;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const existing = await UserStory.find({ project, source: 'ImportedDocument', 'e2e.systemProfile': systemProfile, 'externalReference.system': system,
        $or: [{ documentImportKey: { $in: rows.map((row) => row.documentImportKey) } }, { 'externalReference.externalId': { $in: ids.map((item) => item.externalId).filter(Boolean) } }],
      }).select('documentImportKey externalReference').session(session).lean();
      const existingKeys = new Set(existing.map((item) => item.documentImportKey).filter(Boolean));
      const existingCodes = new Set(existing.map((item) => item.externalReference?.externalId).filter(Boolean));
      const pending = rows.filter((row) => !existingKeys.has(row.documentImportKey) && !existingCodes.has(row.externalReference.externalId));
      skipped = rows.length - pending.length;
      if (pending.length) {
        const [batch] = await DocumentImportBatch.create([{
          project, systemProfile, artifactType: 'UserStory', fileName: sourceText(document.fileName, 255),
          fileHash: document.fileHash, detectedType: 'UserStory', sharedContext, artifactCount: pending.length, createdBy: req.user._id,
        }], { session });
        created = await UserStory.insertMany(pending.map((item) => ({ ...item, sourceDocument: { ...item.sourceDocument, importBatch: batch._id } })), { session });
        batch.createdArtifactIds = created.map((item) => item._id);
        await batch.save({ session });
      } else created = [];
    });
  } catch (error) {
    if (error.code === 11000) throw new AppError('Tệp đang được nhập trong một lượt khác. Hãy thử lại để đối chiếu các mục đã lưu.', 409);
    throw error;
  } finally {
    await session.endSession();
  }
  const needsClarification = created.filter((story) => story.reviewNote).length;
  send(res, { stories: created, skipped, quality: { needsClarification } }, created.length ? 201 : 200);
};

const updateStory = async (req, res) => {
  const story = await getById(UserStory, req.params.id);
  await assertProjectAccess(req.user, story.project);
  const isE2EAiStory = story.source === 'AI' && story.e2e?.useCase;
  if (isE2EAiStory && !['Draft', 'Rejected', 'Approved'].includes(story.approvalStatus)) throw new AppError('User Story E2E đang chờ duyệt nên không thể chỉnh sửa.', 409);
  // A change to an approved AI proposal must restart maker-checker review.
  // Keep the same artifact for traceability, but remove the old decision.
  if (isE2EAiStory && story.approvalStatus === 'Approved') {
    story.approvalStatus = 'Draft';
    story.status = 'Backlog';
    story.reviewNote = '';
    story.approvedBy = null;
    story.approvedAt = null;
  }
  req._auditBefore = story.toObject();
  const editable = ['title', 'description', 'acceptanceCriteria', 'businessValue', 'inScope', 'outOfScope', 'nonFunctionalRequirements', 'risks', 'assumptions', 'dependencies', 'definitionOfReady', 'definitionOfDone', 'testDataRequirements', 'dataRestrictions', 'estimatedHours', 'storyPoints', 'priority', 'status', 'labels', 'sprint', 'assignee', 'aiSuggestion', 'source', 'sourceDocument', 'externalReference', 'parentRequirements', 'repositorySource', 'e2e'];
  editable.forEach((key) => { if (req.body[key] !== undefined) story[key] = req.body[key]; });
  if (['title', 'description', 'acceptanceCriteria', 'businessValue', 'inScope', 'outOfScope', 'nonFunctionalRequirements', 'risks', 'assumptions', 'dependencies', 'definitionOfReady', 'definitionOfDone', 'testDataRequirements', 'dataRestrictions'].some((key) => req.body[key] !== undefined)) {
    story.businessApprovalStatus = 'NotConfirmed'; story.businessApprovedBy = null; story.businessApprovedAt = null; story.businessDecisionNote = ''; story.businessApprovalException = undefined;
    story.qaTestabilityStatus = 'NotReviewed'; story.qaReviewedBy = null; story.qaReviewedAt = null; story.qaReviewNote = ''; story.qaApprovalException = undefined;
    story.approvalStatus = 'Draft'; story.status = 'Backlog';
  }
  await story.save();
  send(res, story);
};

const submitApproval = async (req, res) => {
  const story = await getById(UserStory, req.params.id);
  await assertProjectAccess(req.user, story.project);
  if (!['Draft', 'Rejected'].includes(story.approvalStatus)) throw new AppError('User Story này không ở trạng thái bản nháp để gửi xác nhận nghiệp vụ.', 409);
  const quality = evaluateUserStory(story);
  if (!quality.canApprove) throw new AppError(`User Story chưa sẵn sàng gửi duyệt. Cần bổ sung: ${quality.requiredMissing.map((field) => field.label).join(', ')}.`, 400, qualityErrorDetails(quality));
  story.approvalStatus = 'PendingApproval'; story.businessApprovalStatus = 'PendingBusinessConfirmation';
  story.reviewNote = '';
  await story.save();
  send(res, story);
};

const submitApprovalsBulk = async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.map(String).filter(Boolean))].slice(0, 200) : [];
  if (!ids.length) throw new AppError('Cần chọn ít nhất một User Story.', 400);
  const results = [];
  for (const id of ids) {
    try {
      const story = await getById(UserStory, id);
      await assertProjectAccess(req.user, story.project);
      if (!['Draft', 'Rejected'].includes(story.approvalStatus)) throw new AppError('User Story không ở trạng thái có thể gửi duyệt.', 409);
      const quality = evaluateUserStory(story);
      if (!quality.canApprove) throw new AppError(`Cần bổ sung: ${quality.requiredMissing.map((field) => field.label).join(', ')}.`, 400, qualityErrorDetails(quality));
      story.approvalStatus = 'PendingApproval';
      story.businessApprovalStatus = 'PendingBusinessConfirmation';
      story.reviewNote = '';
      await story.save();
      results.push({ id, success: true });
    } catch (error) {
      results.push({ id, success: false, error: error.message, details: error.details || [] });
    }
  }
  send(res, {
    summary: { requested: ids.length, succeeded: results.filter((item) => item.success).length, failed: results.filter((item) => !item.success).length },
    results,
  });
};

const decideBusinessApproval = async (req, res) => {
  const story = await getById(UserStory, req.params.id);
  await assertProjectAccess(req.user, story.project);
  const decision = req.body.decision;
  if (!['BusinessConfirmed', 'BusinessRejected'].includes(decision)) throw new AppError('Quyết định nghiệp vụ không hợp lệ.', 400);
  if (story.businessApprovalStatus !== 'PendingBusinessConfirmation') throw new AppError('User Story chưa được gửi để xác nhận nghiệp vụ.', 409);
  if (decision === 'BusinessRejected' && !String(req.body.reviewNote || '').trim()) throw new AppError('Cần nêu lý do từ chối nghiệp vụ.', 400);
  const approval = await authorizeArtifactApproval({ projectId: story.project, actorId: req.user._id, creatorId: story.createdBy, responsibility: 'Business', reason: req.body.reviewNote });
  if (decision === 'BusinessConfirmed') story.businessApprovalException = approval;
  story.businessApprovalStatus = decision; story.businessApprovedBy = decision === 'BusinessConfirmed' ? req.user._id : null; story.businessApprovedAt = decision === 'BusinessConfirmed' ? new Date() : null; story.businessDecisionNote = String(req.body.reviewNote || '').trim().slice(0, 2000);
  story.qaTestabilityStatus = 'NotReviewed'; story.qaReviewedBy = null; story.qaReviewedAt = null; story.qaReviewNote = '';
  story.approvalStatus = decision === 'BusinessRejected' ? 'Rejected' : 'Draft'; story.status = 'Backlog';
  await story.save();
  send(res, story);
};

const decideQaTestability = async (req, res) => {
  const story = await getById(UserStory, req.params.id);
  await assertProjectAccess(req.user, story.project);
  if (approvalState(story).business !== 'BusinessConfirmed') throw new AppError('Business Owner cần xác nhận nghiệp vụ trước khi QA rà soát khả năng kiểm thử.', 409);
  const decision = req.body.decision;
  if (!['Testable', 'NeedsClarification'].includes(decision)) throw new AppError('Quyết định QA không hợp lệ.', 400);
  if (decision === 'NeedsClarification' && !String(req.body.reviewNote || '').trim()) throw new AppError('Cần nêu nội dung cần làm rõ.', 400);
  const approval = await authorizeArtifactApproval({ projectId: story.project, actorId: req.user._id, creatorId: story.createdBy, responsibility: 'QA', reason: req.body.reviewNote });
  if (decision === 'Testable') {
    const quality = evaluateUserStory(story);
    if (!quality.canApprove) throw new AppError(`User Story chưa đủ khả năng kiểm thử. Cần bổ sung: ${quality.requiredMissing.map((field) => field.label).join(', ')}.`, 400, qualityErrorDetails(quality));
    story.qaApprovalException = approval;
  }
  story.qaTestabilityStatus = decision; story.qaReviewedBy = req.user._id; story.qaReviewedAt = new Date(); story.qaReviewNote = String(req.body.reviewNote || '').trim().slice(0, 2000);
  story.approvalStatus = decision === 'Testable' ? 'Approved' : 'Draft'; story.status = decision === 'Testable' ? 'Ready' : 'Backlog';
  await story.save(); send(res, story);
};

const decideApproval = async (req, res) => {
  req.body.decision = req.body.decision === 'Approved' ? 'BusinessConfirmed' : 'BusinessRejected';
  return decideBusinessApproval(req, res);
};

const deleteStory = async (req, res) => {
  const story = await getById(UserStory, req.params.id);
  await assertProjectAccess(req.user, story.project);
  req._auditBefore = story.toObject();
  const documents = await UserStoryDocument.find({ userStory: story._id }).select('+storagePath');
  await Promise.all([
    Comment.deleteMany({ entityType: 'UserStory', entityId: story._id }),
    DesignMockup.deleteMany({ userStory: story._id }),
    UserStoryDocument.deleteMany({ userStory: story._id }),
    ...documents.map((document) => removeStoredDocument(document.storagePath)),
    story.deleteOne(),
  ]);
  send(res, { _id: story._id });
};

const resolveMentions = async (content, explicitIds = []) => {
  const tokens = [...content.matchAll(/@([\w.+-]+)/g)].map((match) => match[1].toLowerCase());
  const users = tokens.length ? await User.find({ $or: tokens.flatMap((token) => [
    { email: new RegExp(`^${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}@`, 'i') },
    { fullName: new RegExp(`^${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i') },
  ]) }).select('_id') : [];
  return [...new Set([...explicitIds.map(String), ...users.map((user) => String(user._id))])];
};

const addComment = async (req, res) => {
  const story = await getById(UserStory, req.params.id);
  if (!req.body.content?.trim()) throw new AppError('Nội dung bình luận là bắt buộc.', 400);
  if (req.body.parentComment) {
    const parent = await Comment.findOne({ _id: req.body.parentComment, entityType: 'UserStory', entityId: story._id });
    if (!parent) throw new AppError('Bình luận cha không thuộc User Story này.', 400);
  }
  const mentions = await resolveMentions(req.body.content, req.body.mentions || []);
  const comment = await Comment.create({
    content: req.body.content,
    entityType: 'UserStory', entityId: story._id,
    parentComment: req.body.parentComment || null,
    attachments: req.body.attachments || [], mentions, author: req.user._id,
  });
  const recipients = mentions.filter((id) => id !== String(req.user._id));
  if (recipients.length) await Notification.insertMany(recipients.map((recipient) => ({
    type: 'MentionedInComment', title: 'Bạn được nhắc đến', message: `${req.user.fullName} đã nhắc đến bạn trong “${story.title}”.`,
    recipient, sender: req.user._id, link: `/agile-req.html?story=${story._id}`,
    relatedEntity: { entityType: 'Comment', entityId: comment._id },
  })));
  await comment.populate('author mentions', 'fullName email');
  send(res, comment, 201);
};

const updateComment = async (req, res) => {
  const comment = await getById(Comment, req.params.commentId);
  if (!comment.author.equals(req.user._id) && !req.user.role?.permissions?.includes('requirement:manage')) throw new AppError('Bạn không thể sửa bình luận của người khác.', 403);
  comment.content = req.body.content || comment.content;
  comment.attachments = req.body.attachments || comment.attachments;
  comment.mentions = await resolveMentions(comment.content, req.body.mentions || []);
  comment.isEdited = true;
  await comment.save();
  send(res, comment);
};

const deleteComment = async (req, res) => {
  const comment = await getById(Comment, req.params.commentId);
  if (!comment.author.equals(req.user._id) && !req.user.role?.permissions?.includes('requirement:manage')) throw new AppError('Bạn không thể xóa bình luận của người khác.', 403);
  await Comment.deleteMany({ $or: [{ _id: comment._id }, { parentComment: comment._id }] });
  send(res, { _id: comment._id });
};

const listMockups = async (req, res) => {
  const projectIds = req.allowedProjectIds || await getAccessibleProjectIds(req.user);
  const result = await list(DesignMockup, req, { baseFilter: { project: { $in: projectIds } }, filters: ['project', 'userStory', 'status', 'type'], searchFields: ['title', 'description'], populate: [{ path: 'userStory', select: 'title' }, { path: 'uploadedBy', select: 'fullName' }] });
  send(res, result.data, 200, { pagination: result.pagination });
};

const createMockup = async (req, res) => { await assertProjectAccess(req.user, req.body.project); send(res, await DesignMockup.create({ ...req.body, uploadedBy: req.user._id }), 201); };

const updateMockup = async (req, res) => {
  const mockup = await getById(DesignMockup, req.params.id);
  await assertProjectAccess(req.user, mockup.project);
  req._auditBefore = mockup.toObject();
  Object.assign(mockup, req.body);
  await mockup.save();
  send(res, mockup);
};

const deleteMockup = async (req, res) => {
  const mockup = await getById(DesignMockup, req.params.id);
  await assertProjectAccess(req.user, mockup.project);
  req._auditBefore = mockup.toObject();
  await mockup.deleteOne();
  send(res, { _id: mockup._id });
};

module.exports = { listStories, getStory, createStory, importStories, updateStory, submitApproval, submitApprovalsBulk, decideApproval, decideBusinessApproval, decideQaTestability, deleteStory, addComment, updateComment, deleteComment, listMockups, createMockup, updateMockup, deleteMockup };
