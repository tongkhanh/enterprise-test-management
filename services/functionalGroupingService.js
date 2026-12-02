const mongoose = require('mongoose');

const types = ['Requirement', 'UseCase', 'UserStory', 'TestCase'];
const fold = (value) => String(value || '').toLowerCase().normalize('NFD')
  .replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/[_/.-]+/g, ' ').replace(/\s+/g, ' ').trim();
const id = (value) => String(value?._id || value || '');
const texts = (value) => (Array.isArray(value) ? value : [value])
  .map((item) => typeof item === 'string' ? item : item?.criteria || item?.action || '').filter(Boolean);
const rules = [
  ['Xác thực', /\b(?:xac thuc|authentication|dang nhap|dang xuat|login|log[ -]?out|sign[ -]?(?:in|out|up)|password reset|doi mat khau|quen mat khau|dang ky tai khoan|dang ky nguoi dung|user registration|session expiration|phien het han)\b/],
  ['Tài khoản & hồ sơ', /\b(?:ho so|profile|tai khoan|account|dia chi giao hang|shipping address|delivery address)\b/],
  ['Voucher & khuyến mãi', /\b(?:voucher|coupon|promo(?:tion)?(?: code)?|khuyen mai|ma giam gia|phieu giam gia|discount)\b/],
  ['Đánh giá & phản hồi', /\b(?:danh gia|rating|reviews?|feedback|phan hoi)\b/],
  ['Menu & món ăn', /\b(?:menu(?: item)?s?|thuc don|danh muc mon|mon an|mon moi|anh mon|food items?)\b/],
  ['Giỏ hàng & thanh toán', /\b(?:gio hang|checkout|thanh toan|payment|cart|don hang rong)\b/],
  ['Nhà hàng & cửa hàng', /\b(?:restauran[t]s?|quan an|nha hang|cua hang|store(?: status)?|merchant onboarding)\b/],
  ['Đơn hàng & giao hàng', /\b(?:dat mon|dat hang|don hang|orders?|giao hang|dispatch|delivery|shipping)\b/],
  ['Tìm kiếm & lọc', /\b(?:tim kiem|tra cuu|search|loc ket qua|filters?)\b/],
  ['Quản trị & báo cáo', /\b(?:dashboard|bao cao|thong ke|doanh thu|analytics|revenue|report|quan tri|admin)\b/],
  ['Phân quyền', /\b(?:phan quyen|permission|authorization|unauthorized|truy cap trai phep|access control|access denied)\b/],
];

function normalizeGroup(value) {
  if (typeof value !== 'string') return '';
  const name = value.replace(/\s+/g, ' ').trim().slice(0, 120);
  const key = fold(name);
  if (!key || ['chua phan nhom', 'uncategorized', 'n a'].includes(key)) return '';
  const aliases = { authentication: 'Xác thực', 'account management': 'Tài khoản & hồ sơ', 'cart and checkout': 'Giỏ hàng & thanh toán', 'order management': 'Đơn hàng & giao hàng' };
  return rules.find(([label]) => fold(label) === key)?.[0] || (Object.hasOwn(aliases, key) ? aliases[key] : name);
}
function inferGroups(record) {
  const title = fold(record.title || record.name);
  const feature = fold(record.feature || record.scope?.name || (typeof record.scope === 'string' ? record.scope : '') || record.module);
  const body = fold([record.objective, record.description, record.summary, ...texts(record.acceptanceCriteria).slice(0, 5)].filter(Boolean).join(' '));
  const rank = rules.map(([name, pattern], index) => {
    let score = pattern.test(title) ? 8 : pattern.test(feature) ? 5 : pattern.test(body) ? 2 : 0;
    // An account used to authenticate is part of the authentication feature.
    if (name === 'Tài khoản & hồ sơ' && rules[0][1].test(title)) score = 0;
    if (name === 'Xác thực' && !pattern.test(title) && !pattern.test(feature) && title) score = 0;
    if (name === 'Quản trị & báo cáo' && /\b(?:dashboard|bao cao|doanh thu|revenue|report|analytics|thong ke)\b/.test(title)) score += 4;
    if (name === 'Giỏ hàng & thanh toán' && /\b(?:gio hang|checkout|thanh toan|payment|cart)\b/.test(title)) score += 1;
    if (name === 'Đơn hàng & giao hàng' && /\b(?:dat mon|dat hang|trang thai don hang|order status)\b/.test(title)) score += 1;
    return { name, score, index };
  }).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score || a.index - b.index);
  return { primary: rank[0]?.name || '', strong: rank[0]?.score >= 8, related: rank.filter(({ score }) => score >= 5).map(({ name }) => name) };
}
function sourceRefs(record) {
  const row = record.e2e || {};
  const primary = record.primaryTestBasis;
  return [
    ...(types.includes(primary?.basisType) ? [[primary.basisType, primary.basisId]] : []),
    ['UserStory', record.userStory], ['UseCase', row.useCase],
    ...(record.parentRequirements || []).map((value) => ['Requirement', value]),
    ...[...(record.requirements || []), ...(record.linkedRequirements || []), ...(row.requirements || [])].map((value) => ['Requirement', value]),
    ...[...(record.linkedUseCases || []), ...(row.useCases || [])].map((value) => ['UseCase', value]),
    ...(record.linkedUserStories || []).map((value) => ['UserStory', value]),
  ].filter(([, value]) => mongoose.isValidObjectId(id(value))).map(([type, value]) => [type, id(value)]);
}
const uniqueNames = (values) => [...new Map(values.map(normalizeGroup).filter(Boolean).map((name) => [fold(name), name])).values()];
function classify(record, sources = [], { historical = false } = {}) {
  const explicit = normalizeGroup(record.functionalGroup);
  const signals = inferGroups(record);
  const inherited = uniqueNames(sources.map((source) => source?.functionalGroup));
  const ownFocus = historical && signals.strong;
  const group = explicit || (ownFocus ? signals.primary : inherited[0]) || signals.primary;
  return {
    functionalGroup: group,
    relatedFunctionalGroups: uniqueNames([...(record.relatedFunctionalGroups || []), ...inherited, ...signals.related])
      .filter((value) => fold(value) !== fold(group)).slice(0, 12),
  };
}
const projection = 'name title objective description summary scope module feature acceptanceCriteria functionalGroup relatedFunctionalGroups primaryTestBasis userStory requirements parentRequirements linkedRequirements linkedUseCases linkedUserStories e2e.useCase e2e.useCases e2e.requirements';
async function classifyNew(records) {
  if (!records.length) return;
  const lookup = new Map();
  const references = records.flatMap(sourceRefs);
  if (!references.length) {
    records.forEach((record) => Object.assign(record, classify(record)));
    return;
  }
  const suiteIds = [...new Set(records.map((row) => id(row.testSuite)).filter((value) => mongoose.isValidObjectId(value)))];
  const suites = suiteIds.length ? await mongoose.models.TestSuite.find({ _id: { $in: suiteIds } }).select('project').lean() : [];
  const projectBySuite = new Map(suites.map((row) => [id(row._id), id(row.project)]));
  await Promise.all(types.map(async (type) => {
    const Model = mongoose.models[type];
    const ids = references.filter(([kind]) => kind === type).map(([, value]) => value);
    if (!Model || !ids.length) return;
    const found = await Model.find({ _id: { $in: [...new Set(ids)] } }).select(projection + ' project').lean();
    found.forEach((row) => lookup.set(type + ':' + id(row._id), row));
  }));
  for (const record of records) {
    const project = id(record.project) || projectBySuite.get(id(record.testSuite));
    const linked = sourceRefs(record).map(([type, value]) => lookup.get(type + ':' + value))
      .filter((row) => row && project && id(row.project) === project)
      .map((row) => row.functionalGroup ? row : classify(row));
    Object.assign(record, classify(record, linked));
  }
}
function functionalGrouping(schema) {
  schema.add({
    functionalGroup: { type: String, trim: true, maxlength: 120, default: '' },
    relatedFunctionalGroups: { type: [String], default: [] },
  });
  schema.pre('save', async function () {
    if (this.isNew) await classifyNew([this]);
  });
  schema.pre('insertMany', function (next, rows) {
    classifyNew(rows).then(() => next(), next);
  });
}
async function projectDocuments(project) {
  const suites = await mongoose.models.TestSuite.find({ project }).distinct('_id');
  const documents = await Promise.all(types.map(async (type) => {
    const query = type === 'TestCase' ? { testSuite: { $in: suites } } : { project };
    return (await mongoose.models[type].find(query)
      .select(projection + ' requirementId code testCaseId status approvalStatus updatedAt').lean())
      .map((record) => ({ ...record, type }));
  }));
  return documents.flat();
}
function classifyExisting(documents) {
  const lookup = new Map(documents.map((record) => [record.type + ':' + id(record._id), classify(record)]));
  return documents.map((record) => {
    const group = classify(record, sourceRefs(record).map(([type, value]) => lookup.get(type + ':' + value)), { historical: true });
    lookup.set(record.type + ':' + id(record._id), group);
    return { record, ...group };
  });
}
async function applyAssignments(documents, assignments) {
  const projectRecords = new Map(documents.map((record) => [record.type + ':' + id(record._id), record]));
  const writes = new Map();
  for (const assignment of assignments) {
    const record = projectRecords.get(assignment.type + ':' + id(assignment.id));
    if (!record) continue;
    const group = normalizeGroup(assignment.functionalGroup);
    const related = uniqueNames(assignment.relatedFunctionalGroups || record.relatedFunctionalGroups || []).filter((name) => fold(name) !== fold(group)).slice(0, 12);
    if (record.functionalGroup === group && JSON.stringify(record.relatedFunctionalGroups || []) === JSON.stringify(related)) continue;
    const operations = writes.get(record.type) || [];
    operations.push({ updateOne: {
      filter: { _id: record._id, updatedAt: record.updatedAt, functionalGroup: record.functionalGroup ?? { $exists: false }, relatedFunctionalGroups: record.relatedFunctionalGroups ?? { $exists: false } },
      update: { $set: { functionalGroup: group, relatedFunctionalGroups: related } },
    } });
    writes.set(record.type, operations);
  }
  const results = {};
  for (const [type, operations] of writes) {
    // Changing the group must not invalidate approved automation revisions or touch approval history.
    const result = await mongoose.models[type].collection.bulkWrite(operations, { ordered: false });
    results[type] = { changed: result.modifiedCount, skipped: operations.length - result.matchedCount };
  }
  return results;
}
module.exports = { types, fold, normalizeGroup, classify, classifyExisting, functionalGrouping, projectDocuments, applyAssignments };
