const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const extraction = require('../../services/documentExtractionService');
const access = require('../../services/projectAccessService');
const originalExtract = extraction.extractDocumentText;
const originalAccess = access.assertProjectAccess;
let inputText;
extraction.extractDocumentText = async () => ({ text: inputText, extractionMethod: 'mammoth' });
access.assertProjectAccess = async () => ({});
const requirementsController = require('../../controllers/testBasisController');
const useCasesController = require('../../controllers/e2eController');
const aiController = require('../../controllers/aiController');
const storiesController = require('../../controllers/requirementController');
extraction.extractDocumentText = originalExtract;
access.assertProjectAccess = originalAccess;

const { AiGenerationLog, Project, SystemProfile, DocumentImportBatch, Requirement, UseCase, UserStory } = require('../../models');
const ai = require('../../services/aiService');
const project = '1'.repeat(24);
const profile = '2'.repeat(24);
const request = {
  body: { project, systemProfile: profile, projectId: project, documentKind: 'UserStory' },
  params: { profileId: profile },
  file: { originalname: 'structured.docx', buffer: Buffer.from('test') },
  user: { _id: '3'.repeat(24) },
};
const reply = () => ({
  status(code) { this.code = code; return this; },
  json(body) { this.data = body.data; },
});
const sections = (items) => ['4. Đặc tả chi tiết', '4.1 Tài khoản', ...items, '5 Ràng buộc dùng chung và điểm cần xác nhận', 'QR-02', 'Lưu mật khẩu', 'Lưu mật khẩu đã băm.', 'auth.php', 'Cần xác nhận với chủ hệ thống', 'Chính sách lưu dữ liệu', 'Cần PO chốt.'].join('\n');
const size = 122;

test('structured imports retain every record and keep incomplete entries as drafts', async (t) => {
  t.mock.method(SystemProfile, 'findById', async () => ({ _id: profile, project }));
  t.mock.method(Project, 'findById', async () => ({ _id: project }));
  t.mock.method(ai, 'complete', () => assert.fail('Structured imports do not call AI'));
  t.mock.method(AiGenerationLog, 'create', async () => ({}));
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (operation) => operation(),
    endSession: async () => {},
  }));
  t.mock.method(DocumentImportBatch, 'create', async () => [{
    _id: '4'.repeat(24), createdArtifactIds: [], updatedArtifacts: [], save: async () => {},
  }]);
  t.mock.method(Requirement, 'find', () => ({ session: async () => [] }));
  t.mock.method(Requirement, 'insertMany', async (rows) => rows.map((row) => {
    const doc = new Requirement(row);
    assert.equal(doc.validateSync(), undefined);
    return doc;
  }));
  t.mock.method(UseCase, 'find', () => ({ select: () => ({ session: async () => [] }) }));
  t.mock.method(UseCase, 'insertMany', async (rows) => rows.map((row) => {
    const doc = new UseCase(row);
    assert.equal(doc.validateSync(), undefined);
    return doc;
  }));

  inputText = sections(Array.from({ length: size }, (_, index) =>
    `FR-AUTH-${index + 1} Mục ${index + 1}\nMô tả: ${index ? 'X'.repeat(450) : ''}\nMục tiêu: Vào ứng dụng\nTác nhân: Customer\nTrong phạm vi: Xác thực\nAcceptance Criteria:\nGiven tài khoản hợp lệ\nWhen đăng nhập\nThen mở phiên\nBằng chứng trong source: auth.php:20`));
  const reqResponse = reply();
  await requirementsController.importCustomerDocument(request, reqResponse);
  assert.equal(reqResponse.data.requirements.length, size);
  assert.equal(reqResponse.data.quality.needsClarification, 1);
  assert.equal(reqResponse.data.requirements[0].description, '');
  assert.equal(reqResponse.data.requirements.at(-1).requirementId, 'FR-AUTH-122');
  assert.deepEqual(reqResponse.data.requirements[0].acceptanceCriteria, ['Given tài khoản hợp lệ\nWhen đăng nhập\nThen mở phiên']);
  assert.equal(reqResponse.data.requirements.at(-1).references[0].value, 'auth.php:20');
  assert.match(reqResponse.data.requirements[0].source.priorityNote, /chưa nêu ưu tiên/);
  assert.equal(DocumentImportBatch.create.mock.calls[0].arguments[0][0].sharedContext.constraints[0].code, 'QR-02');

  inputText = sections(Array.from({ length: size }, (_, index) =>
    `UC-AUTH-${index + 1} Mục ${index + 1}\nTác nhân | Customer\nMục tiêu: Đăng nhập\nKích hoạt: Mở biểu mẫu\nTiền điều kiện: Có tài khoản\nLuồng chính\n1. A: Nhập thông tin\n2. S: Mở phiên\nBảo đảm tối thiểu khi thất bại: Không đổi phiên\nHậu điều kiện: ${index ? 'Đăng nhập thành công' : ''}\nBằng chứng mã nguồn: auth.php:21`));
  const useCaseResponse = reply();
  await useCasesController.importUseCasesFromDocument(request, useCaseResponse);
  assert.equal(useCaseResponse.data.useCases.length, size);
  assert.equal(useCaseResponse.data.quality.needsClarification, 1);
  assert.deepEqual(useCaseResponse.data.useCases[0].mainFlow, ['A: Nhập thông tin', 'S: Mở phiên']);
  assert.deepEqual(useCaseResponse.data.useCases[0].minimumGuarantees, ['Không đổi phiên']);
  assert.deepEqual(useCaseResponse.data.useCases.at(-1).evidence.citations, ['auth.php:21']);
  assert.deepEqual(useCaseResponse.data.useCases.at(-1).dependencies, ['auth.php:21']);
  assert.match(useCaseResponse.data.useCases.at(-1).evidence.fieldNotes.risk, /chưa nêu mức rủi ro/);

  inputText = sections(Array.from({ length: size }, (_, index) =>
    `US-AUTH-${index + 1} Mục ${index + 1}\nLà khách hàng, tôi muốn đăng nhập để xem tài khoản.\nAcceptance Criteria: ${index ? 'Mở phiên thành công' : ''}\nGiá trị nghiệp vụ: Vào tài khoản\nBằng chứng mã nguồn: auth.php:21`));
  const storyResponse = reply();
  await aiController.suggestUserStoryFromDocument(request, storyResponse);
  assert.equal(storyResponse.data.suggestions.length, size);
  assert.equal(storyResponse.data.quality.needsClarification, 1);
  assert.match(storyResponse.data.suggestions[0].description, /^Là khách hàng/);
  assert.equal(storyResponse.data.document.sharedContext.constraints[0].description, 'Lưu mật khẩu đã băm.');
  assert.equal(storyResponse.data.document.sharedContext.confirmations[0], 'Chính sách lưu dữ liệu');

  let stored = [];
  t.mock.method(UserStory, 'find', () => ({ select: () => ({ session: () => ({ lean: async () => stored }) }) }));
  t.mock.method(UserStory, 'insertMany', async (rows) => {
    stored = rows.map((row) => {
      const doc = new UserStory(row);
      assert.equal(doc.validateSync(), undefined);
      return doc;
    });
    return stored;
  });
  const body = { ...request.body, stories: storyResponse.data.suggestions, document: storyResponse.data.document };
  const saved = reply();
  await storiesController.importStories({ ...request, body }, saved);
  assert.equal(saved.data.stories.length, size);
  assert.equal(saved.data.quality.needsClarification, 1);
  assert.equal(saved.data.stories.at(-1).externalReference.externalId, 'US-AUTH-122');
  assert.equal(saved.data.stories.at(-1).sourceDocument.importBatch.toString(), '4'.repeat(24));
  assert.equal(saved.data.stories.at(-1).sourceDocument.fieldNotes.storyPoints, 'Chưa ước lượng.');
  assert.equal(DocumentImportBatch.create.mock.calls[2].arguments[0][0].sharedContext.constraints[0].code, 'QR-02');
  const retried = reply();
  await storiesController.importStories({ ...request, body }, retried);
  assert.equal(retried.data.stories.length, 0);
  assert.equal(retried.data.skipped, size);
});

test('rejects duplicate source codes and oversized unstructured documents without truncation', () => {
  assert.throws(() => extraction.assertUniqueImportCodes([{ code: 'UC-01' }, { code: 'uc-01' }], 'code'), /cùng mã UC-01/);
  assert.throws(() => extraction.checkImportText({ text: 'x'.repeat(50001) }), /vượt giới hạn/);
  assert.doesNotThrow(() => extraction.checkImportText({ text: 'x'.repeat(50001) }, true));
});

test('a selected file revision previews and applies only confirmed fields while preserving Baseline history', async (t) => {
  const item = new Requirement({
    _id: '5'.repeat(24), project, systemProfile: profile, createdBy: request.user._id,
    requirementId: 'BR-AUTH-01', title: 'Đăng ký', description: 'Tạo tài khoản', objective: 'Đăng ký',
    actors: ['Khách'], inScope: ['Đăng ký'], acceptanceCriteria: ['Tạo được tài khoản'], businessRules: ['Email duy nhất'],
    source: { type: 'CustomerDocument', title: 'v2.0.docx', fileName: 'v2.0.docx', receivedAt: new Date() },
    revision: 1, status: 'Baselined', baselinedAt: new Date(),
  });
  inputText = sections(['BR-AUTH-01 Đăng ký mới\nMô tả: Tạo tài khoản\nRủi ro: Trùng email\nDữ liệu kiểm thử: Email mẫu']);
  t.mock.method(Requirement, 'findById', () => ({ then: (resolve) => resolve(item), session: async () => item }));
  const save = t.mock.method(item, 'save', async () => item);
  const create = t.mock.method(DocumentImportBatch, 'create', async () => [{ _id: '4'.repeat(24) }]);
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (work) => work(), endSession: async () => {} }));
  const req = { ...request, params: { id: item.id }, method: 'POST', file: { ...request.file, originalname: 'v2.1.docx' } };
  const preview = reply();
  await requirementsController.requirementSourceRevision(req, preview);
  assert.equal(item.revision, 1);
  assert.equal(save.mock.callCount(), 0);
  assert.deepEqual(preview.data.changes.filter((change) => change.fillsBlank).map((change) => change.field), ['risks', 'testDataRequirements']);
  const body = { fields: JSON.stringify(['risks', 'testDataRequirements']), token: preview.data.token };
  await assert.rejects(requirementsController.requirementSourceRevision({ ...req, method: 'PATCH', body: { ...body, token: 'old' } }, reply()), /đã thay đổi/);
  const saved = reply();
  await requirementsController.requirementSourceRevision({ ...req, method: 'PATCH', body }, saved);
  assert.equal(saved.data.quality.score, 100);
  assert.equal(saved.data.revision, 2);
  assert.equal(saved.data.status, 'Changed');
  assert.equal(saved.data.title, 'Đăng ký');
  assert.equal(saved.data.source.fileName, 'v2.1.docx');
  assert.equal(item.revisionHistory[0].snapshot.source.fileName, 'v2.0.docx');
  assert.equal(item.revisionHistory[0].snapshot.status, 'Baselined');
  assert.equal(create.mock.calls[0].arguments[0][0].purpose, 'Revision');
});
