const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildFeatureTestPlan, draftFeatureTestPlan } = require('../../services/featureTestPlanService');
const TestPlan = require('../../models/execution-automation/TestPlan');

const makeSources = () => ['Requirement', 'UserStory', 'UseCase'].flatMap((type) =>
  Array.from({ length: 122 }, (_, index) => ({
    type,
    id: `${type}-${index}`,
    record: {
      title: `Hành vi ${index}`,
      functionalGroup: index === 121 ? 'Báo cáo xuất file' : 'Đặt hàng',
      acceptanceCriteria: [{ criteria: `Kết quả mong đợi ${type}-${index}` }],
      revision: 3,
    },
  }))
);

test('maps 366 approved source records to items and preserves all three source types and versions', () => {
  const { report, suggestion } = buildFeatureTestPlan({
    sources: makeSources(), profile: { name: 'FoodRush' }, project: { key: 'FOOD' },
  });
  assert.equal(report.sources.length, 366);
  assert.equal(suggestion.traceabilityMatrix.length, 366);
  assert.equal(suggestion.testItemMatrix.length, 122);
  assert.match(suggestion.scope, /Báo cáo xuất file/);
  assert.match(suggestion.documentControl.documentId, /^TP-FOOD-/);
  assert.equal(suggestion.systemUnderTest.name, 'FoodRush');
  assert.equal(suggestion.environmentRequirements, '');
  assert.equal(suggestion.passFailCriteria.testCycleCompletion, '');
  assert.match(suggestion.testItemMatrix.at(-1).description, /UseCase-121/);
  const last = report.sources.at(-1);
  assert.equal(last.version, '3');
  assert.equal(last.type, 'UseCase');
  assert.equal(last.itemId, report.sources[121].itemId);
});

test('an imported draft can retain its generated report and all 366 source objects', () => {
  const { suggestion, report } = buildFeatureTestPlan({ sources: makeSources() });
  const plan = new TestPlan({
    ...suggestion,
    project: '6ae1a29eaa6678506be94459',
    createdBy: '6ae1a29eaa6678506be94458',
    approvalStatus: 'Draft',
    origin: 'ImportedDocument',
    importSource: { sourceType: 'Upload', fileName: 'FoodRush-Test-Plan-v2.1.docx' },
    generationReport: report,
  });
  assert.equal(plan.validateSync(), undefined);
  const saved = plan.toObject();
  assert.equal(saved.generationReport.sources.length, 366);
  assert.equal(saved.generationReport.sources[0].type, 'Requirement');
  assert.equal(saved.generationReport.sources.at(-1).type, 'UseCase');
  assert.equal(saved.generationReport.sources.at(-1).id, 'UseCase-121');
  assert.equal(saved.generationReport.sources.at(-1).version, '3');
});

test('keeps missing sources in the report and verifies AI risk and conflict references', async () => {
  const sources = makeSources();
  sources[0].record.risks = ['Mất dữ liệu'];
  sources[0].record.testDataRequirements = ['Đơn hàng đang xử lý'];
  sources[0].record.outOfScope = ['Hành vi 1'];
  sources[1].record = undefined;
  sources[2].record.outOfScope = ['Hành vi 3'];
  const ai = {
    isAiConfigured: () => true,
    complete: async ({ prompt }) => {
      assert.match(prompt, /UseCase:UseCase-121/);
      assert.match(prompt, /Requirement:Requirement-121/);
      assert.match(prompt, /UserStory:UserStory-121/);
      return { text: '{}' };
    },
    parseJson: () => ({
      risks: [
        { sourceKey: 'UseCase:UseCase-121', risk: 'Xuất thiếu dữ liệu', mitigation: 'Đối chiếu nội dung' },
        { sourceKey: 'Requirement:Requirement-1', risk: 'Unverified input' },
      ],
      conflicts: [{
        sourceKeys: ['Requirement:Requirement-2', 'UseCase:UseCase-121'],
        description: 'Đối chiếu quy tắc',
        evidence: [
          { sourceKey: 'Requirement:Requirement-2', quote: 'Kết quả mong đợi Requirement-2' },
          { sourceKey: 'UseCase:UseCase-121', quote: 'Trích dẫn không có trong nguồn' },
        ],
      }],
    }),
  };
  const context = { sources, environment: { name: 'QA', targetUrl: 'https://qa.example.test' } };
  const { fallback, report, suggestion } = await draftFeatureTestPlan(context, ai);
  assert.equal(fallback, false);
  assert.equal(report.gaps[0].key, 'Requirement:Requirement-1');
  assert.equal(report.sources.length, 366);
  assert.equal(report.conflicts.length, 3);
  assert.deepEqual(report.conflicts.at(-1).evidence, [{ sourceKey: 'Requirement:Requirement-2', quote: 'Kết quả mong đợi Requirement-2' }]);
  assert.equal(suggestion.traceabilityMatrix.length, 365);
  assert.deepEqual(suggestion.riskMatrix.map(({ risk }) => risk), ['Mất dữ liệu', 'Xuất thiếu dữ liệu']);
  assert.deepEqual(suggestion.testDataRequirements, ['Đơn hàng đang xử lý']);
  assert.equal(suggestion.environmentRequirements, 'QA');
  const unavailable = await draftFeatureTestPlan(context, { ...ai, complete: async () => { throw new Error('timeout'); } });
  assert.equal(unavailable.fallback, true);
  assert.equal(unavailable.report.aiUnavailable, true);
  assert.equal(unavailable.suggestion.traceabilityMatrix.length, 365);
});

test('splits large groups and synthesizes the results of every batch', async () => {
  const sources = makeSources();
  for (const source of sources) source.record.acceptanceCriteria = ['Tiêu chí chấp nhận có nhiều bước kiểm chứng. '.repeat(15)];
  const processed = new Set();
  let batches = 0;
  let combined = false;
  const result = await draftFeatureTestPlan({ sources }, {
    isAiConfigured: () => true,
    complete: async ({ prompt }) => {
      const input = JSON.parse(prompt.split('\n').at(-1));
      if (Array.isArray(input)) {
        batches += 1;
        for (const group of input) {
          for (const [key] of group.sources) {
            assert(!processed.has(key));
            processed.add(key);
          }
        }
        return { text: JSON.stringify({ purpose: 'Mục đích của nhóm' }) };
      }
      combined = true;
      assert.equal(input.drafts.length, batches);
      return { text: JSON.stringify({ purpose: 'Mục đích tổng hợp' }) };
    },
    parseJson: JSON.parse,
  });
  assert(batches > 1);
  assert(combined);
  assert.equal(processed.size, 366);
  assert.equal(result.suggestion.traceabilityMatrix.length, 366);
  assert.equal(result.suggestion.introduction.purpose, 'Mục đích tổng hợp');
});
