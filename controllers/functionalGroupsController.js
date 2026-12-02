const { assertProjectAccess } = require('../services/projectAccessService');
const { AppError, assertObjectId, send } = require('../utils/http');
const { types, fold, normalizeGroup, projectDocuments, classifyExisting, applyAssignments } = require('../services/functionalGroupingService');

async function list(req, res) {
  const { project } = req.query;
  assertObjectId(project, 'Project');
  await assertProjectAccess(req.user, project);
  const documents = await projectDocuments(project);
  const labels = new Map();
  const assignments = classifyExisting(documents).map(({ record, functionalGroup, relatedFunctionalGroups }) => {
    for (const name of [functionalGroup, ...relatedFunctionalGroups].filter(Boolean)) labels.set(fold(name), name);
    return {
      id: record._id, type: record.type,
      title: record.title || record.name, code: record.requirementId || record.code || record.testCaseId || '',
      current: record.functionalGroup || '', functionalGroup, relatedFunctionalGroups,
    };
  });
  send(res, { groups: [...labels.values()].sort((a, b) => a.localeCompare(b, 'vi')), assignments });
}
async function update(req, res) {
  const { project, assignments } = req.body;
  assertObjectId(project, 'Project');
  await assertProjectAccess(req.user, project, { permission: 'project:update' });
  if (!Array.isArray(assignments) || !assignments.length || assignments.length > 500) throw new AppError('Chọn từ 1 đến 500 tài liệu.', 422);
  const keys = new Set();
  for (const entry of assignments) {
    const key = entry?.type + ':' + entry?.id;
    if (!entry || !types.includes(entry.type) || keys.has(key) || typeof entry.functionalGroup !== 'string' || (entry.functionalGroup && !normalizeGroup(entry.functionalGroup)) ||
      (entry.relatedFunctionalGroups !== undefined && (!Array.isArray(entry.relatedFunctionalGroups) || entry.relatedFunctionalGroups.length > 12 || entry.relatedFunctionalGroups.some((name) => !normalizeGroup(name))))) throw new AppError('Thông tin nhóm tài liệu không hợp lệ.', 422);
    assertObjectId(entry.id, 'Tài liệu');
    keys.add(key);
  }
  const documents = await projectDocuments(project);
  const scopedKeys = new Set(documents.map((row) => row.type + ':' + row._id));
  if ([...keys].some((key) => !scopedKeys.has(key))) throw new AppError('Tài liệu không thuộc dự án đã chọn.', 404);
  const result = await applyAssignments(documents, assignments);
  req._auditEntityId = project;
  req._auditAfter = { assignments, result };
  send(res, result);
}
module.exports = { list, update };
