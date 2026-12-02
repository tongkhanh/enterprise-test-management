const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const mammoth = require('mammoth');
const WordExtractor = require('word-extractor');
const ExcelJS = require('exceljs');
const { PDFParse } = require('pdf-parse');
const { AppError } = require('../utils/http');

const DOCUMENT_ROOT = path.resolve(__dirname, '..', 'storage', 'user-story-documents');
const MAX_EXTRACTED_CHARS = Math.min(Math.max(Number(process.env.DOCUMENT_MAX_EXTRACTED_CHARS) || 500000, 10000), 2000000);
const MIME_TYPES = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

const normalizeText = (value) => String(value || '')
  .replace(/\u0000/g, '')
  .replace(/\r\n?/g, '\n')
  .replace(/[\t\f\v]+/g, ' ')
  .replace(/[ ]{2,}/g, ' ')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

// Classification is deliberately evidence-based. It prevents a structured
// Use Case document from being forced into the Requirement schema merely
// because it was uploaded through the wrong endpoint.
const detectBusinessDocumentType = (value) => {
  const content = normalizeText(value);
  const useCaseCodes = [...new Set(content.match(/\bUC-[A-Z0-9-]*\d+\b/gi) || [])];
  const useCaseLabels = [
    /(?:^|\n)Tác nhân(?:\n|$)/i,
    /(?:^|\n)Tiền điều kiện(?:\n|$)/i,
    /(?:^|\n)Luồng chính(?:\n|$)/i,
    /(?:^|\n)Luồng (?:thay thế|ngoại lệ|thay thế \/ lỗi)(?:\n|$)/i,
    /(?:^|\n)Hậu điều kiện(?:\n|$)/i,
  ].filter((pattern) => pattern.test(content)).length;
  if (useCaseCodes.length >= 2 && useCaseLabels >= 4) {
    return { type: 'UseCase', confidence: 'High', evidence: { useCaseCodes: useCaseCodes.length, useCaseLabels } };
  }
  const storySignals = (content.match(/\bAs an?\b[\s\S]{0,300}\bI want\b[\s\S]{0,300}\bso that\b/gi) || []).length;
  if (storySignals >= 2) return { type: 'UserStory', confidence: 'High', evidence: { storySignals } };
  const sectionCounts = {
    UseCase: splitDetailedUseCaseSections(content).filter((section) => parseDetailedUseCaseSection(section).mainFlow.length).length,
    UserStory: splitDetailedUserStorySections(content).filter((section) => parseDetailedUserStorySection(section).description).length,
    Requirement: splitDetailedRequirementSections(content).filter((section) => parseDetailedRequirementSection(section).description).length,
  };
  const recognized = Object.entries(sectionCounts).filter(([, count]) => count > 0);
  if (recognized.length === 1) {
    const [type, count] = recognized[0];
    return { type, confidence: 'High', evidence: { detailedSections: count } };
  }
  return { type: 'Unknown', confidence: 'Low', evidence: {} };
};

function importFieldMap(groups) {
  return new Map(Object.entries(groups).flatMap(([key, labels]) => labels.map((label) => [label, key])));
}

const commonImportFields = {
  inScope: ['trong phạm vi', 'in scope'],
  outOfScope: ['ngoài phạm vi', 'ngoài phạm vi hoặc chưa có bằng chứng', 'out of scope'],
  acceptanceCriteria: ['acceptance criteria', 'acceptance criteria có thể kiểm chứng', 'tiêu chí chấp nhận', 'tiêu chí nghiệm thu'],
  businessRules: ['business rules', 'quy tắc nghiệp vụ', 'quy tắc nghiệp vụ và ràng buộc', 'quy tắc nghiệp vụ và điều kiện'],
  nonFunctionalRequirements: ['yêu cầu phi chức năng', 'yêu cầu phi chức năng có bằng chứng', 'non functional requirements'],
  risks: ['rủi ro', 'rủi ro và điểm cần xác nhận', 'gap / rủi ro', 'gap / rủi ro cần xử lý', 'gap / rủi ro và giới hạn'],
  assumptions: ['giả định', 'giả định và điểm cần xác nhận', 'assumptions'],
  dependencies: ['phụ thuộc', 'dependencies'],
  priority: ['ưu tiên', 'độ ưu tiên', 'priority'],
  testDataRequirements: ['dữ liệu kiểm thử cần có', 'dữ liệu kiểm thử', 'test data'],
  dataRestrictions: ['dữ liệu không được sử dụng', 'hạn chế dữ liệu', 'data restrictions'],
  sourceEvidence: ['bằng chứng mã nguồn', 'bằng chứng trong source', 'bằng chứng trong mã nguồn', 'nguồn tham chiếu', 'source evidence'],
  traceability: ['truy vết', 'liên kết yêu cầu', 'traceability'],
};

const requirementFields = importFieldMap({
  ...commonImportFields,
  description: ['mô tả', 'mô tả yêu cầu', 'description'],
  objective: ['mục tiêu', 'mục tiêu nghiệp vụ', 'objective'],
  actors: ['actor / stakeholder', 'tác nhân', 'actor', 'actors', 'bên liên quan'],
  type: ['loại', 'loại yêu cầu', 'type'],
  release: ['release', 'phiên bản phát hành'],
  functionalGroup: ['nhóm chức năng', 'functional group'],
  dataContext: ['dữ liệu và hạn chế dữ liệu'],
  reviewNote: ['ghi chú rà soát', 'khuyến nghị baseline'],
});

const useCaseFields = importFieldMap({
  ...commonImportFields,
  actor: ['tác nhân', 'actor', 'tác nhân chính', 'actor chính', 'primary actor'],
  secondaryActors: ['tác nhân phụ', 'actor phụ', 'secondary actors'],
  scope: ['phạm vi', 'phạm vi hệ thống', 'scope'],
  level: ['cấp mục tiêu', 'goal level', 'level'],
  stakeholders: ['bên liên quan', 'stakeholders'],
  summary: ['mục tiêu', 'mô tả', 'mục tiêu và mô tả', 'mô tả và mục tiêu', 'mô tả tóm tắt', 'summary'],
  trigger: ['kích hoạt', 'điều kiện kích hoạt', 'trigger'],
  preconditions: ['tiền điều kiện', 'điều kiện trước', 'preconditions', 'pre-condition'],
  mainFlow: ['luồng chính', 'basic flow', 'main flow', 'main success scenario'],
  alternateFlows: ['luồng thay thế', 'luồng thay thế / lỗi', 'alternate flow', 'alternative flow'],
  exceptionFlows: ['luồng ngoại lệ', 'exception flow'],
  postconditions: ['hậu điều kiện', 'bảo đảm khi thành công', 'điều kiện sau', 'postconditions'],
  minimumGuarantees: ['bảo đảm tối thiểu', 'bảo đảm tối thiểu khi thất bại', 'minimal guarantee'],
  specialRequirements: ['yêu cầu đặc biệt', 'special requirements'],
  risk: ['mức rủi ro', 'risk'],
  functionalGroup: ['nhóm chức năng', 'functional group'],
});

const storyFields = importFieldMap({
  ...commonImportFields,
  externalId: ['mã user story', 'story id', 'external id'],
  description: ['nội dung user story', 'mô tả', 'description'],
  storyPoints: ['story points', 'điểm câu chuyện'],
  estimatedHours: ['giờ ước tính', 'estimated hours'],
  businessValue: ['giá trị nghiệp vụ', 'business value'],
  labels: ['tags', 'nhãn'],
  definitionOfReady: ['definition of ready', 'điều kiện sẵn sàng'],
  definitionOfDone: ['definition of done', 'điều kiện hoàn thành'],
  functionalGroup: ['nhóm chức năng', 'functional group'],
});

const importHeading = {
  Requirement: /^(?:(?:#{1,6}|\d+(?:\.\d+)+\.?)\s+)?((?:BR|FR|NFR|REQ|CR)-[A-Z0-9-]*\d+)(?:\s*[·–—:]\s*|\s+-\s+|\s+)(\S.*)$/i,
  UseCase: /^(?:(?:#{1,6}|\d+(?:\.\d+)+\.?)\s+)?(UC-[A-Z0-9-]*\d+)(?:\s*[·–—:]\s*|\s+-\s+|\s+)(\S.*)$/i,
  UserStory: /^(?:(?:#{1,6}|\d+(?:\.\d+)+\.?)\s+)?(US-[A-Z0-9-]*\d+)(?:\s*[·–—:]\s*|\s+-\s+|\s+)(\S.*)$/i,
};
const storyStatement = /^(?:As an?\b.*\bI want\b.*\bso that\b|(?:Là|Với vai trò)\s+.*tôi muốn\b)/iu;
const sharedContextHeading = /^(?:ràng buộc dùng chung(?: và điểm cần xác nhận)?|quy tắc nghiệp vụ (?:dùng chung|chung)|shared constraints|common business rules)$/i;
const chapterTitle = (line) => line.trim().replace(/^\d+\.?\s+/, '');

function readImportSection(section, type, fieldMap) {
  const [heading, ...lines] = normalizeText(section).split('\n').map((line) => line.trim()).filter(Boolean);
  const [, code = '', title = ''] = heading?.match(importHeading[type]) || [];
  const fields = {};
  const statements = [];
  const opening = [];
  let current = '';
  for (const sourceLine of lines) {
    if (/^--\s+\d+\s+of\s+\d+\s+--$/i.test(sourceLine)) continue;
    if (/^FoodRush\s*[-–]\s*Đặc tả .*\s+Trang\s+\d+$/i.test(sourceLine)) continue;
    const inlineEvidence = sourceLine.match(/^bằng chứng trong source\s+(\S.*)$/i);
    if (inlineEvidence) {
      current = 'sourceEvidence';
      (fields[current] ??= []).push(inlineEvidence[1]);
      continue;
    }
    const line = sourceLine.replace(/^(?:#{1,6}|\d+(?:\.\d+)+\.?)\s+/, '').replace(/^\*\*(.+?)\*\*/, '$1');
    const [, label, inline] = line.match(/^([^:|：]+?)\s*[:|：]\s*(.*)$/) || [];
    const key = fieldMap.get((label ?? line).toLocaleLowerCase('vi').trim());
    if (key) {
      current = key;
      fields[key] ??= [];
      if (inline) fields[key].push(inline);
    } else if (type === 'UserStory' && storyStatement.test(sourceLine)) {
      statements.push(sourceLine);
    } else if (current) {
      fields[current].push(sourceLine);
    } else if (!/^(?:trường|nội dung|field|value)$/i.test(sourceLine)) {
      opening.push(sourceLine);
    }
  }
  return { code, title, fields, statements, opening };
}

function detailedSections(value, type, fieldMap) {
  const lines = normalizeText(value).split('\n');
  const detailStart = lines.findIndex((line) => /^\s*(?:\d+\.?\s+)?(?:đặc tả chi tiết|chi tiết yêu cầu|detailed specifications)\s*$/i.test(line));
  const chapter = detailStart >= 0 ? lines[detailStart].trim().match(/^\d+/)?.[0] : null;
  const cutoff = lines.findIndex((line, index) => index > Math.max(detailStart, 0) && (
    sharedContextHeading.test(chapterTitle(line)) || /^(?:quy tắc và ghi chú sơ đồ|quy tắc dữ liệu và trạng thái|các giao diện và thực thể dữ liệu|phụ lục(?:\s.*)?)$/i.test(chapterTitle(line))
  ));
  const sections = [];
  let current = [];
  let group = '';
  let currentGroup = '';
  const finish = () => {
    if (!current.length) return;
    const section = current.join('\n');
    if (!currentGroup || /^(?:nhóm chức năng|functional group)(?:\s*[:|]|\s*$)/mi.test(section)) sections.push(section);
    else sections.push(section + '\nNhóm chức năng\n' + currentGroup);
  };
  for (const line of lines.slice(detailStart + 1, cutoff === -1 ? undefined : cutoff)) {
    if (importHeading[type].test(line.trim())) {
      finish();
      current = [line];
      currentGroup = group;
    } else if (chapter && line.trim().match(/^(\d+)\.\d+\s+\S/)?.[1] === chapter) {
      group = line.replace(/^\s*\d+\.\d+\s+/, '').trim();
    } else if (current.length) {
      current.push(line);
    }
  }
  finish();
  const candidates = sections.map((section) => ({ section, item: readImportSection(section, type, fieldMap) }));
  const hasDetails = ({ item }) => Object.keys(item.fields).length >= 2 || item.statements.length > 0;
  // An explicit detail heading distinguishes partial records from a catalog.
  if (detailStart >= 0) return candidates.map(({ section }) => section.trim());
  const detailed = candidates.filter(hasDetails);
  if (!detailed.length) return [];
  const firstDetailed = candidates.findIndex(hasDetails);
  const detailedCodes = new Set(detailed.map(({ item }) => item.code.toUpperCase()));
  return candidates.filter((candidate, index) => hasDetails(candidate)
    || (index > firstDetailed && !detailedCodes.has(candidate.item.code.toUpperCase())))
    .map(({ section }) => section.trim());
}

const splitDetailedRequirementSections = (value) => detailedSections(value, 'Requirement', requirementFields);
const splitDetailedUseCaseSections = (value) => detailedSections(value, 'UseCase', useCaseFields);
const splitDetailedUserStorySections = (value) => detailedSections(value, 'UserStory', storyFields);

const first = (list) => list?.[0] || '';
const joined = (list) => (list || []).join('\n');
const flowItems = (list) => (list || []).flatMap((line) => line.split(/\s*;\s*/)).filter(Boolean);
function criterionItems(lines = []) {
  const criteria = [];
  for (const line of lines) {
    if (/^(?:When|Then|And|But|Khi|Thì|Và)(?:\s|:)/i.test(line) && criteria.length) {
      criteria[criteria.length - 1] += '\n' + line;
    } else {
      criteria.push(line);
    }
  }
  return criteria;
}

function parseDetailedRequirementSection(section) {
  const { code, title, fields, opening } = readImportSection(section, 'Requirement', requirementFields);
  const explicitType = first(fields.type).match(/^(Functional|NonFunctional|BusinessRule|Integration|ChangeRequest)\b/i)?.[1];
  return {
    ...fields,
    requirementId: code,
    title,
    type: ['Functional', 'NonFunctional', 'BusinessRule', 'Integration', 'ChangeRequest'].find((value) => value.toLowerCase() === explicitType?.toLowerCase())
      || (code.toUpperCase().startsWith('NFR-') ? 'NonFunctional' : 'Functional'),
    description: joined(fields.description) || joined(opening),
    objective: joined(fields.objective),
    priority: first(fields.priority),
    sourceFieldNotes: first(fields.priority) ? {} : { priority: 'Tệp nguồn chưa nêu ưu tiên.' },
    release: first(fields.release),
    functionalGroup: first(fields.functionalGroup),
    acceptanceCriteria: criterionItems(fields.acceptanceCriteria),
    testDataRequirements: [...(fields.testDataRequirements || []), ...(fields.dataContext || [])],
    evidenceSections: [code],
    sourceEvidence: [...(fields.sourceEvidence || []), ...(fields.traceability || [])],
    reviewNote: joined(fields.reviewNote),
  };
}

function parseDetailedUseCaseSection(section) {
  const { code, title, fields } = readImportSection(section, 'UseCase', useCaseFields);
  return {
    ...fields,
    code,
    name: title,
    actor: first(fields.actor),
    summary: joined(fields.summary),
    trigger: joined(fields.trigger),
    scope: joined(fields.scope),
    level: first(fields.level),
    functionalGroup: first(fields.functionalGroup),
    risk: first(fields.risk),
    sourceFieldNotes: {
      ...(!first(fields.risk) && { risk: 'Tệp nguồn chưa nêu mức rủi ro hoặc ưu tiên.' }),
      ...(!first(fields.level) && { level: 'Tệp nguồn chưa nêu cấp mục tiêu.' }),
    },
    mainFlow: (fields.mainFlow || []).flatMap((line) => line.split(/\s*;\s*(?=(?:\d+[.)]\s+)?[AS]\s*:)/i))
      .map((line) => line.replace(/^\d+[.)]\s+(?=[AS]\s*:)/i, '')),
    mainFlowSource: joined(fields.mainFlow),
    preconditions: flowItems(fields.preconditions),
    alternateFlows: flowItems(fields.alternateFlows),
    exceptionFlows: flowItems(fields.exceptionFlows),
    postconditions: flowItems(fields.postconditions),
    dependencies: [...flowItems(fields.dependencies), ...(fields.sourceEvidence || []), ...(fields.traceability || [])],
    sourceEvidence: [...(fields.sourceEvidence || []), ...(fields.traceability || [])],
  };
}

const extractUseCaseSharedContext = (value) => {
  const content = normalizeText(value);
  const detailStart = content.search(/^4\.\s*Đặc tả chi tiết\s*$/mi);
  const ruleStart = content.search(/^5\.\s*Quy tắc[^\n]*$/mi);
  const beforeDetails = detailStart >= 0 ? content.slice(0, detailStart).trim() : '';
  const afterDetails = ruleStart >= 0 ? content.slice(ruleStart).trim() : '';
  return normalizeText([beforeDetails, afterDetails].filter(Boolean).join('\n\n')).slice(0, 20000);
};

function extractSharedDocumentContext(value) {
  const lines = normalizeText(value).split('\n').map((line) => line.trim()).filter(Boolean);
  const start = lines.findIndex((line) => sharedContextHeading.test(chapterTitle(line)));
  if (start < 0) return { constraints: [], confirmations: [] };
  const cutoff = lines.findIndex((line, i) => i > start && /^(?:các giao diện và thực thể dữ liệu|phụ lục|appendix)(?:\s.*)?$/i.test(chapterTitle(line)));
  const shared = lines.slice(start + 1, cutoff < 0 ? undefined : cutoff);
  const confirmation = shared.findIndex((line) => /^(?:cần xác nhận với chủ hệ thống|điểm cần xác nhận|open questions)$/i.test(chapterTitle(line)));
  const rules = shared.slice(0, confirmation < 0 ? undefined : confirmation);
  const constraints = [];
  const seen = new Set();
  for (let i = 0; i < rules.length; i++) {
    if (!/^QR-\d+$/i.test(rules[i]) || seen.has(rules[i])) continue;
    const [code, title, description] = rules.slice(i, i + 3);
    if (!title || !description || /^QR-\d+$/i.test(description)) continue;
    seen.add(code);
    const reference = rules[i + 3];
    constraints.push({ code, title, description, references: reference && !/^QR-\d+$/i.test(reference) ? reference.split(/\s*·\s*/).filter(Boolean) : [] });
  }
  if (!constraints.length && rules.length) constraints.push({ title: chapterTitle(lines[start]), description: rules.join('\n'), references: [] });
  return { constraints, confirmations: confirmation < 0 ? [] : shared.slice(confirmation + 1) };
}

function parseDetailedUserStorySection(section) {
  const { code, title, fields, statements } = readImportSection(section, 'UserStory', storyFields);
  const numeric = (key) => Number((first(fields[key]).match(/^\d+(?:[.,]\d+)?/)?.[0] || '0').replace(',', '.'));
  const priority = first(fields.priority);
  return {
    ...fields,
    externalId: code || first(fields.externalId),
    title,
    description: [...new Set([...statements, ...(fields.description || [])])].join('\n'),
    priority: ['Critical', 'High', 'Medium', 'Low'].includes(priority) ? priority : 'Medium',
    sourceFieldNotes: {
      ...(!['Critical', 'High', 'Medium', 'Low'].includes(priority) && { priority: priority || 'Tệp nguồn chưa nêu ưu tiên.' }),
      ...(!/^\d/.test(first(fields.storyPoints)) && { storyPoints: first(fields.storyPoints) || 'Chưa ước lượng.' }),
      ...(!/^\d/.test(first(fields.estimatedHours)) && { estimatedHours: first(fields.estimatedHours) || 'Chưa ước lượng.' }),
    },
    storyPoints: Math.min(21, numeric('storyPoints')),
    estimatedHours: Math.min(10000, numeric('estimatedHours')),
    businessValue: joined(fields.businessValue),
    functionalGroup: first(fields.functionalGroup),
    labels: (fields.labels || []).flatMap((item) => item.split(/\s*,\s*/)).filter(Boolean),
    acceptanceCriteria: criterionItems(fields.acceptanceCriteria),
    dependencies: [...(fields.dependencies || []), ...(fields.traceability || [])],
  };
}

// Structured imports can use the entire extracted document. Keep a clear
// resource limit for unstructured text sent to AI, rather than dropping its tail.
function checkImportText(extracted, structured = false) {
  if (extracted.wasTruncated || (!structured && extracted.text.length > 50000)) {
    throw new AppError('Tài liệu vượt giới hạn đọc cho định dạng hiện tại. Hãy chia tệp theo nhóm chức năng hoặc dùng tiêu đề có mã cho từng mục để nhập đầy đủ.', 422, { code: 'IMPORT_TEXT_LIMIT' });
  }
}

function assertUniqueImportCodes(rows, field) {
  const codes = new Set();
  for (const row of rows) {
    const code = String(row[field] || '').trim().toUpperCase();
    if (!code) continue;
    if (codes.has(code)) throw new AppError('Tài liệu có nhiều mục cùng mã ' + code + '. Hãy sửa mã trùng rồi nhập lại.', 422, { code: 'DUPLICATE_DOCUMENT_CODE', itemCode: code });
    codes.add(code);
  }
}


const safeOriginalName = (value) => path.basename(String(value || 'document'))
  .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
  .slice(0, 260);

const validateSignature = (extension, buffer) => {
  const isPdf = buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  const isZip = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && [0x03, 0x05, 0x07].includes(buffer[2]);
  const cfb = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const isLegacyWord = buffer.length >= 8 && buffer.subarray(0, 8).equals(cfb);
  if (extension === '.pdf' && !isPdf) throw new AppError('Tệp có đuôi PDF nhưng chữ ký tệp không hợp lệ.', 400);
  if (extension === '.docx' && !isZip) throw new AppError('Tệp DOCX không phải gói OpenXML hợp lệ.', 400);
  if (extension === '.doc' && !isLegacyWord) throw new AppError('Tệp DOC legacy không có chữ ký Compound File hợp lệ.', 400);
};

const resolveStoragePath = (relativePath) => {
  const resolved = path.resolve(__dirname, '..', relativePath);
  if (!resolved.startsWith(`${DOCUMENT_ROOT}${path.sep}`)) throw new AppError('Đường dẫn tài liệu không hợp lệ.', 400);
  return resolved;
};

const buildStorageLocation = ({ projectId, storyId, documentId, extension }) => {
  const storedName = `${documentId}${extension}`;
  const relativePath = path.join('storage', 'user-story-documents', String(projectId), String(storyId), storedName);
  return { storedName, relativePath, absolutePath: resolveStoragePath(relativePath) };
};

const persistDocument = async (buffer, absolutePath) => {
  await fsp.mkdir(path.dirname(absolutePath), { recursive: true });
  await fsp.writeFile(absolutePath, buffer, { flag: 'wx' });
};

const readWordCell = (node) => {
  if (node.type === 'text') return node.value;
  if (node.type === 'tab' || node.type === 'break') return ' ';
  return (node.children || []).map(readWordCell).join(node.type === 'tableCell' ? ' ' : '');
};

const extractDocumentText = async ({ buffer, extension, includeTables = false }) => {
  let rawText = '';
  let pageCount = null;
  let warnings = [];
  let extractionMethod;
  let tables;

  if (extension === '.pdf') {
    extractionMethod = 'pdf-parse';
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      rawText = result.text;
      pageCount = result.total || result.pages?.length || null;
    } finally {
      await parser.destroy();
    }
  } else if (extension === '.docx') {
    extractionMethod = 'mammoth';
    const result = await mammoth.extractRawText({ buffer });
    rawText = result.value;
    warnings = (result.messages || []).map((item) => item.message).filter(Boolean).slice(0, 20);
    if (includeTables) {
      await mammoth.convertToHtml({ buffer }, {
        transformDocument(document) {
          tables = document.children.filter(({ type }) => type === 'table').map(({ children: rows }) =>
            rows.map(({ children: cells }) => cells.map((cell) => normalizeText(readWordCell(cell)))));
          return { ...document, children: [] };
        },
      });
    }
  } else if (extension === '.doc') {
    extractionMethod = 'word-extractor';
    const result = await new WordExtractor().extract(buffer);
    rawText = [result.getBody(), result.getFootnotes?.(), result.getAnnotations?.()].filter(Boolean).join('\n\n');
  } else if (extension === '.xlsx') {
    extractionMethod = 'exceljs';
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheets = [];
    workbook.eachSheet((sheet) => {
      const rows = [];
      sheet.eachRow({ includeEmpty: false }, (row) => {
        const values = row.values.slice(1).map((value) => {
          if (value && typeof value === 'object') return value.text || value.result || value.hyperlink || JSON.stringify(value);
          return String(value ?? '');
        }).map((value) => String(value).trim()).filter(Boolean);
        if (values.length) rows.push(values.join(' | '));
      });
      if (rows.length) sheets.push(`[Sheet: ${sheet.name}]\n${rows.join('\n')}`);
    });
    rawText = sheets.join('\n\n');
  } else {
    throw new AppError('Định dạng tài liệu chưa được hỗ trợ.', 400);
  }

  const normalized = normalizeText(rawText);
  if (!normalized) throw new AppError('Không trích xuất được văn bản. PDF dạng ảnh cần OCR trước khi tải lên.', 422);
  const wasTruncated = normalized.length > MAX_EXTRACTED_CHARS;
  return {
    text: normalized.slice(0, MAX_EXTRACTED_CHARS),
    originalTextLength: normalized.length,
    pageCount,
    warnings,
    wasTruncated,
    extractionMethod,
    ...(tables ? { tables } : {}),
  };
};

const removeStoredDocument = async (relativePath) => {
  if (!relativePath) return;
  await fsp.unlink(resolveStoragePath(relativePath)).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
};

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

module.exports = {
  DOCUMENT_ROOT, MIME_TYPES, MAX_EXTRACTED_CHARS,
  normalizeText, detectBusinessDocumentType, splitDetailedUseCaseSections, parseDetailedUseCaseSection, extractUseCaseSharedContext, splitDetailedRequirementSections,
  parseDetailedRequirementSection, splitDetailedUserStorySections, parseDetailedUserStorySection, extractSharedDocumentContext, checkImportText, assertUniqueImportCodes,
  safeOriginalName, validateSignature, resolveStoragePath,
  buildStorageLocation, persistDocument, extractDocumentText, removeStoredDocument, sha256,
};
