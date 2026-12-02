const fields = [
  ["acceptanceCriteria", "Acceptance Criteria", true, "AC"],
  ["businessRules", "Business Rules", true],
  ["mainFlow", "Basic Flow / Luồng chính", true],
  ["alternateFlows", "Luồng thay thế", true],
  ["exceptionFlows", "Mô tả luồng lỗi / ngoại lệ", true],
  ["inScope", "Trong phạm vi", true],
  ["outOfScope", "Ngoài phạm vi", true],
  ["description", "Mô tả"],
  ["summary", "Mô tả tóm tắt"],
  ["objective", "Mục tiêu nghiệp vụ"],
];

const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
const fold = (value) => normalize(value).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
const ignored = new Set("mot cac cua thi khi cho trong neu nhung bang hoac the lieu co duoc khong lieu can giua voi ve va co su cach theo tai nay nghi diem giua xung dot nhat".split(" "));
const terms = (value) => new Set(fold(value).match(/[a-z0-9]{2,}/g)?.filter((word) => !ignored.has(word)) || []);

export function excerptFingerprint(value) {
  let hash = 2166136261;
  for (const char of normalize(value)) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return (hash >>> 0).toString(36);
}

function documentEntries(item, definitions) {
  return definitions.flatMap(([field, title, isList, prefix]) => {
    const value = item[field];
    const entries = isList ? (Array.isArray(value) ? value.filter(Boolean) : [value]) : [value];
    return entries.map((entry, index) => ({
      field, title, index, label: prefix ? `${title} · ${prefix}-${String(index + 1).padStart(2, "0")}` : isList ? `${title} · dòng ${index + 1}` : title,
      value: normalize(typeof entry === "object" ? entry?.criteria || entry?.action : entry),
    })).filter(({ value }) => value);
  });
}

export function getTestBasisSections(item) {
  if (!item) return [];
  const contents = [
    ...["description", "summary", "objective"].map((field) => fields.find(([key]) => key === field)),
    ["businessValue", "Giá trị nghiệp vụ"],
    ["trigger", "Điều kiện kích hoạt"],
    ["actor", "Actor chính"],
    ["actors", "Vai trò", true],
    ["secondaryActors", "Actor phụ", true],
    ["preconditions", "Tiền điều kiện", true],
    ...fields.filter(([key]) => !["description", "summary", "objective"].includes(key)),
    ["postconditions", "Hậu điều kiện", true],
    ["minimumGuarantees", "Bảo đảm khi thất bại", true],
    ["nonFunctionalRequirements", "Yêu cầu phi chức năng", true],
    ["specialRequirements", "Yêu cầu đặc biệt", true],
    ["definitionOfDone", "Definition of Done", true],
    ["testDataRequirements", "Dữ liệu kiểm thử", true],
    ["dataRestrictions", "Hạn chế dữ liệu", true],
    ["risks", "Rủi ro", true],
    ["assumptions", "Giả định", true],
    ["dependencies", "Phụ thuộc", true],
  ];
  const sections = new Map();
  for (const entry of documentEntries(item, contents)) {
    if (!sections.has(entry.field)) sections.set(entry.field, { title: entry.title, rows: [] });
    sections.get(entry.field).rows.push(entry);
  }
  return [...sections.values()];
}

export function getTestBasisExcerpt(item, description, evidence) {
  if (!item) return null;
  const candidates = documentEntries(item, fields);
  const quote = normalize(evidence?.quote);
  const exact = quote && candidates.find(({ value }) => value.includes(quote));
  const locate = (candidate, quote, verified) => ({
    ...candidate,
    quote,
    verified,
    fingerprint: excerptFingerprint(candidate.value),
    neighbors: candidates.filter(({ field, index }) => field === candidate.field && Math.abs(index - candidate.index) === 1),
  });
  if (exact) return locate(exact, quote, true);
  const query = terms(description);
  const ranked = candidates.map((candidate) => {
    const words = terms(candidate.value);
    const matches = [...query].filter((term) => words.has(term)).length;
    return { candidate, score: matches ? matches + (candidate.field === "acceptanceCriteria" ? 0.75 : 0) : 0 };
  }).sort((left, right) => right.score - left.score);
  const best = ranked[0];
  return best?.score ? locate(best.candidate, best.candidate.value, false) : null;
}

export function excerptMatches(highlight, title, index, value) {
  return Boolean(highlight && highlight.index === index &&
    fields.some(([field, sectionTitle]) => field === highlight.field && sectionTitle === title) &&
    excerptFingerprint(value) === highlight.fingerprint);
}
