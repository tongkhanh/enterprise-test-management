const path = require('node:path');
const mongoose = require('mongoose');
const { UserStory, SystemProfile, DocumentImportBatch } = require('../models');
const { assertObjectId, AppError, send } = require('../utils/http');
const { assertProjectAccess } = require('../services/projectAccessService');
const { extractDocumentText, splitDetailedUserStorySections, parseDetailedUserStorySection, checkImportText, assertUniqueImportCodes, extractSharedDocumentContext, sha256 } = require('../services/documentExtractionService');

const fieldLabels = {
  title: 'Tiêu đề', description: 'Mô tả User Story', businessValue: 'Giá trị nghiệp vụ',
  acceptanceCriteria: 'Tiêu chí chấp nhận', inScope: 'Trong phạm vi', outOfScope: 'Ngoài phạm vi',
  businessRules: 'Quy tắc nghiệp vụ', nonFunctionalRequirements: 'Yêu cầu phi chức năng',
  risks: 'Rủi ro', assumptions: 'Giả định', dependencies: 'Phụ thuộc',
  definitionOfReady: 'Definition of Ready', definitionOfDone: 'Definition of Done',
  testDataRequirements: 'Dữ liệu kiểm thử', dataRestrictions: 'Hạn chế dữ liệu', sourceEvidence: 'Bằng chứng nguồn',
  priority: 'Ưu tiên', storyPoints: 'Story Points', estimatedHours: 'Giờ ước tính',
};
const normalizeField = (value) => Array.isArray(value) ? value.map((entry) => String(entry?.criteria || entry).trim()).filter(Boolean) : typeof value === 'number' ? value : String(value || '').trim();
const hasContent = (value) => typeof value === 'number' ? value !== 0 : Boolean(value.length);

function describeRevision(story, row, fileHash) {
  const changes = Object.entries(fieldLabels).flatMap(([field, label]) => {
    const before = normalizeField(story[field]);
    const fullAfter = normalizeField(row[field]);
    const after = field === 'title' ? fullAfter.slice(0, 300) : field === 'businessValue' ? fullAfter.slice(0, 2000) : fullAfter;
    if (row.sourceFieldNotes?.[field] || (!hasContent(after) && typeof after !== 'number') || JSON.stringify(before) === JSON.stringify(after)) return [];
    return [{ field, label, before, after, fillsBlank: !hasContent(before) }];
  });
  const revision = story.sourceRevision || 1;
  return {
    id: story.id, code: story.externalReference.externalId, title: story.title, changes, revision,
    token: sha256(JSON.stringify([story.id, revision, story.updatedAt, story.approvalStatus, fileHash])),
  };
}

async function sourceRevisions(req, res) {
  assertObjectId(req.params.profileId, 'Đợt tạo tài liệu');
  const profile = await SystemProfile.findById(req.params.profileId).select('project');
  if (!profile) throw new AppError('Không tìm thấy đợt tạo tài liệu.', 404);
  await assertProjectAccess(req.user, profile.project);
  if (!req.file) throw new AppError('Hãy chọn tệp User Story cần đối chiếu.', 400);
  const extracted = await extractDocumentText({ buffer: req.file.buffer, extension: path.extname(req.file.originalname).toLowerCase() });
  const sections = splitDetailedUserStorySections(extracted.text);
  checkImportText(extracted, Boolean(sections.length));
  if (!sections.length) throw new AppError('Chưa nhận diện được User Story có mã trong tệp. Hãy chọn tài liệu có mã như US-AUTH-01.', 422);
  const rows = sections.map(parseDetailedUserStorySection);
  assertUniqueImportCodes(rows, 'externalId');
  const byCode = new Map(rows.map((row) => [row.externalId, row]));
  const filter = {
    project: profile.project, 'e2e.systemProfile': profile._id, 'externalReference.externalId': { $in: [...byCode.keys()] },
    source: { $ne: 'AI' }, status: { $ne: 'Cancelled' },
  };
  const fileHash = sha256(req.file.buffer);
  const describe = (story) => describeRevision(story, byCode.get(story.externalReference.externalId), fileHash);
  const records = await UserStory.find(filter);
  const codes = new Set();
  for (const story of records) {
    const code = story.externalReference.externalId;
    if (codes.has(code)) throw new AppError(`Mã ${code} khớp với nhiều User Story trong đợt. Hãy xử lý mã trùng trước khi cập nhật.`, 409);
    codes.add(code);
  }
  if (req.method === 'POST') {
    send(res, { fileName: req.file.originalname, total: rows.length, matched: records.length, items: records.map(describe).filter((item) => item.changes.length) });
    return;
  }
  let selection;
  try { selection = JSON.parse(req.body.selection); } catch { throw new AppError('Danh sách thay đổi không hợp lệ.', 422); }
  if (!Array.isArray(selection) || !selection.length || selection.length > 500 || selection.some((entry) =>
    !entry || !mongoose.isValidObjectId(entry.id) || !Array.isArray(entry.fields) || !entry.fields.length || new Set(entry.fields).size !== entry.fields.length
  ) || new Set(selection.map((entry) => entry.id)).size !== selection.length) throw new AppError('Hãy chọn từ 1 đến 500 User Story hợp lệ.', 422);
  const byId = new Map(records.map((story) => [story.id, story]));
  const updates = selection.map(({ id, token, fields }) => {
    const story = byId.get(id);
    if (!story) throw new AppError('Phạm vi User Story đã thay đổi. Hãy đối chiếu lại tệp.', 409);
    const preview = describe(story);
    if (preview.token !== token) throw new AppError(`${preview.code} đã thay đổi. Hãy đối chiếu lại tệp.`, 409);
    const patch = Object.fromEntries(preview.changes.filter(({ field }) => fields.includes(field)).map(({ field, after }) =>
      [field, field === 'acceptanceCriteria' ? after.map((criteria) => ({ criteria, isCompleted: false })) : after]));
    if (Object.keys(patch).length !== fields.length) throw new AppError('Trường đã chọn không hợp lệ. Hãy đối chiếu lại tệp.', 422);
    return { story, patch, code: preview.code, revision: preview.revision };
  });
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const [batch] = await DocumentImportBatch.create([{
        project: profile.project, systemProfile: profile._id, artifactType: 'UserStory', purpose: 'Revision',
        fileName: req.file.originalname, fileHash, detectedType: 'UserStory', sharedContext: extractSharedDocumentContext(extracted.text),
        artifactCount: updates.length, createdBy: req.user._id,
      }], { session });
      const writes = updates.map(({ story, patch, code, revision }) => ({ updateOne: {
        filter: { _id: story._id, project: profile.project, 'e2e.systemProfile': profile._id, updatedAt: story.updatedAt, approvalStatus: story.approvalStatus },
        update: {
          $set: {
            ...patch, sourceRevision: revision + 1,
            sourceDocument: {
              importBatch: batch._id, fileName: req.file.originalname, fileHash, documentType: 'UserStory',
              extractedAt: new Date(), fieldNotes: byCode.get(code).sourceFieldNotes,
            },
            approvalStatus: 'Draft', businessApprovalStatus: 'NotConfirmed', qaTestabilityStatus: 'NotReviewed',
            businessApprovedBy: null, businessApprovedAt: null, businessDecisionNote: '',
            qaReviewedBy: null, qaReviewedAt: null, qaReviewNote: '', approvedBy: null, approvedAt: null, reviewNote: '',
            ...(story.status === 'Ready' && { status: 'Backlog' }),
          },
          $unset: { businessApprovalException: 1, qaApprovalException: 1 },
          $push: { sourceRevisionHistory: { revision, changedAt: new Date(), changedBy: req.user._id, snapshot: story.toObject() } },
        },
      } }));
      const result = await UserStory.bulkWrite(writes, { session });
      if (result.matchedCount !== updates.length) throw new AppError('User Story đã thay đổi. Hãy đối chiếu lại tệp.', 409);
    });
  } finally {
    await session.endSession();
  }
  req._auditEntityId = profile._id;
  req._auditAfter = { fileName: req.file.originalname, updated: updates.length };
  send(res, { updated: updates.length });
}

module.exports = { sourceRevisions };
