const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { DerivedTestBasis, Requirement, UseCase, UserStory } = require('../../models');

const id = () => new mongoose.Types.ObjectId();

test('DerivedTestBasis keeps AI origin and separate lifecycle', async () => {
  const item = new DerivedTestBasis({
    project: id(),
    targetType: 'UseCase',
    title: 'Use Case gợi ý',
    content: { name: 'Đặt món' },
    sourceArtifacts: [{ artifactType: 'Requirement', artifactId: id(), title: 'REQ-01', statusAtGeneration: 'Baselined' }],
    createdBy: id(),
  });
  await item.validate();
  assert.equal(item.origin, 'AIDerived');
  assert.equal(item.authority, 'Candidate');
  assert.equal(item.status, 'AIDraft');
});

test('adopted derived artifacts create source drafts with explicit provenance values', async () => {
  const requirement = new Requirement({ project: id(), title: 'Nguồn nội bộ', description: 'Cần xác nhận', source: { type: 'InternalAdoptedDerived', title: 'Nguồn nội bộ', receivedAt: new Date() }, createdBy: id() });
  const useCase = new UseCase({ project: id(), name: 'Đặt món', actor: 'Khách hàng', origin: 'AIDerivedAdopted', createdBy: id() });
  const story = new UserStory({ project: id(), title: 'Đặt món', source: 'AIDerivedAdopted', createdBy: id() });
  await Promise.all([requirement.validate(), useCase.validate(), story.validate()]);
  assert.equal(requirement.status, 'Draft');
  assert.equal(useCase.status, 'Draft');
  assert.equal(story.approvalStatus, 'Draft');
});

test('generating a Use Case only checks for existing sources in the destination document run', async (context) => {
  const project = id();
  const currentRun = String(id());
  const previousRun = String(id());
  const requirementId = String(id());
  const access = require('../../services/projectAccessService');
  const ai = require('../../services/aiService');
  const { SystemProfile } = require('../../models');
  context.mock.method(access, 'assertProjectAccess', async () => {});
  const { generate } = require('../../controllers/derivedTestBasisController');

  let sourceType = 'CustomerDocument';
  context.mock.method(Requirement, 'findById', async (sourceId) => ({ _id: sourceId, title: `BR ${sourceId}`, project, systemProfile: currentRun, status: 'Baselined', source: { type: sourceType } }));
  context.mock.method(SystemProfile, 'findById', () => ({ select: () => ({ lean: async () => ({ project }) }) }));
  let existingRuns = [previousRun];
  context.mock.method(UseCase, 'findOne', (filter) => ({ select: () => ({
    lean: async () => existingRuns.some((run) => !filter.systemProfile || filter.systemProfile === run) ? { _id: id() } : null,
  }) }));
  const aiCall = context.mock.method(ai, 'complete', async () => ({ text: JSON.stringify({ name: 'Đặt món', actor: 'Khách hàng', summary: 'Tạo đơn', trigger: 'Xác nhận đơn', mainFlow: ['Tạo đơn'] }) }));
  const create = context.mock.method(DerivedTestBasis, 'create', async (data) => data);

  const req = { user: { _id: id() }, body: { targetType: 'UseCase', systemProfile: currentRun, sourceArtifacts: [{ artifactType: 'Requirement', artifactId: requirementId }] } };
  const res = { status(code) { assert.equal(code, 201); return this; }, json(body) { assert.equal(body.data.systemProfile, currentRun); } };
  await generate(req, res);
  existingRuns = [previousRun, currentRun];
  await assert.rejects(generate(req, res), /trong đợt tạo tài liệu này/);
  sourceType = 'InternalAdoptedDerived';
  await assert.rejects(generate(req, res), /do người dùng soạn hoặc nhập lên/);
  assert.equal(aiCall.mock.callCount(), 1);

  sourceType = 'CustomerDocument';
  existingRuns = [previousRun, currentRun];
  const sourceIds = Array.from({ length: 4 }, () => String(id()));
  const sourceArtifacts = sourceIds.map((artifactId) => ({ artifactType: 'Requirement', artifactId }));
  const compilationReq = { ...req, body: { ...req.body, documentMode: 'Compilation', sourceArtifacts } };
  const entry = (ref) => ({ sourceRefs: [ref], content: { name: `Kịch bản ${ref}`, actor: 'Khách hàng', summary: 'Tạo đơn', trigger: 'Xác nhận đơn', mainFlow: ['A: Tạo đơn'] } });
  const answer = (refs) => ({ text: JSON.stringify({ entries: refs.map(entry) }) });
  aiCall.mock.mockImplementationOnce(async () => answer([1, 2, 3]));
  aiCall.mock.mockImplementationOnce(async () => answer([4]), aiCall.mock.callCount() + 1);
  await generate(compilationReq, res);
  const saved = create.mock.calls.at(-1).arguments[0];
  assert.equal(saved.content.kind, 'Compilation');
  assert.deepEqual(saved.content.entries.map(({ code, sourceIds }) => [code, sourceIds[0]]), sourceIds.map((sourceId, index) => [`UC-0${index + 1}`, sourceId]));

  const retryStart = aiCall.mock.callCount();
  aiCall.mock.mockImplementationOnce(async () => answer([1]), retryStart);
  aiCall.mock.mockImplementationOnce(async () => answer(['2']), retryStart + 1);
  aiCall.mock.mockImplementationOnce(async () => answer([3]), retryStart + 2);
  aiCall.mock.mockImplementationOnce(async () => answer([4]), retryStart + 3);
  await generate(compilationReq, res);
  const retried = aiCall.mock.calls.slice(retryStart).map(({ arguments: [args] }) => args.prompt.match(/Ref bắt buộc: ([\d, ]+)\./)[1]);
  assert.deepEqual(retried, ['1, 2, 3', '2', '3', '4']);
  const recovered = create.mock.calls.at(-1).arguments[0];
  assert.deepEqual(recovered.content.entries.flatMap(({ sourceIds }) => sourceIds), sourceIds);

  const failureStart = aiCall.mock.callCount();
  aiCall.mock.mockImplementationOnce(async () => answer([1, 2]), failureStart);
  aiCall.mock.mockImplementationOnce(async () => answer([]), failureStart + 1);
  aiCall.mock.mockImplementationOnce(async () => answer([4]), failureStart + 2);
  await assert.rejects(generate(compilationReq, res), /Sau khi thử lại.*Chưa lưu tài liệu thiếu nội dung/);
  assert.equal(create.mock.callCount(), 3);
});
