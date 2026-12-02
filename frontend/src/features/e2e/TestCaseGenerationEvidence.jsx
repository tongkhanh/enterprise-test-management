import { useState } from "react";
import { ChevronDown, FileText, GitCompareArrows, ListChecks } from "lucide-react";
import { Badge, Select } from "@/components/ui";

const recordedEnvironmentFields = [
  ["applicationType", "Nền tảng"], ["browsers", "Trình duyệt"], ["operatingSystems", "Hệ điều hành"],
  ["devices", "Thiết bị"], ["technicalConstraints", "Điều kiện kỹ thuật"],
];

export const caseContextLabels = {
  supplemented: "Có thông tin bổ sung",
  baseline: "Không bổ sung",
  manual: "Nhập thủ công",
  unknown: "Chưa ghi nhận",
};

const idOf = (record) => String(record?._id || record || "");

export function caseGenerationEvidence(item) {
  if (!item.generatedFrom || item.generatedFrom === "Manual") return { kind: "manual", environment: [], references: [] };
  const context = item.generationContext;
  const environment = recordedEnvironmentFields.flatMap(([key, label]) => {
    const value = context?.environmentContext?.[key];
    const text = (Array.isArray(value) ? value : [value]).filter((entry) => typeof entry === "string" && entry.trim()).join(", ");
    return text ? [`${label}: ${text}`] : [];
  });
  const references = (context?.references || []).filter((reference) =>
    reference?.type && [reference.title, reference.url, reference.notes].some((value) => typeof value === "string" && value.trim()));
  const kind = environment.length || references.length ? "supplemented" : context?.planSnapshot ? "baseline" : "unknown";
  return { kind, environment, references };
}

function referencesText(references) {
  return references.map((reference) => [
    reference.title || reference.url || reference.type,
    reference.version,
    reference.sourceMode === "URL" || reference.url ? "Liên kết đã lưu" : "Tệp đã tải",
  ].filter(Boolean).join(" · "));
}

function inputsFor(item, sources) {
  const snapshot = item.generationContext?.planSnapshot;
  const plan = [snapshot?.planId, snapshot?.name, snapshot?.version && `v${snapshot.version}`].filter(Boolean);
  const primary = item.primaryTestBasis;
  const sourceItems = new Map();
  const groups = [
    ["Requirement", [...(item.linkedRequirements || []), ...(item.e2e?.requirements || [])]],
    ["User Story", [...(item.linkedUserStories || []), item.userStory]],
    ["Use Case", [...(item.linkedUseCases || []), item.e2e?.useCase]],
  ];
  const primaryId = idOf(primary?.basisId);
  if (primaryId && (primary.code || primary.title)) {
    sourceItems.set(primaryId, [primary.code, primary.title].filter(Boolean).join(" · "));
  }
  for (const [kind, items] of groups) {
    for (const entry of items.filter(Boolean)) {
      const id = idOf(entry);
      if (sourceItems.has(id)) continue;
      const source = typeof entry === "object" ? entry : sources?.get(id);
      sourceItems.set(id, [source?.requirementId || source?.code || source?.externalReference?.externalId, source?.title || source?.name].filter(Boolean).join(" · ") || `${kind} · ${id}`);
    }
  }
  const primarySource = sourceItems.get(primaryId);
  sourceItems.delete(primaryId);
  return { plan, primarySource, linked: sourceItems, ...caseGenerationEvidence(item) };
}

function casesForComparison(item, candidates, kind) {
  if (!["baseline", "supplemented"].includes(kind)) return [];
  const planId = idOf(item.e2e?.testPlan);
  const basis = item.primaryTestBasis;
  const basisId = idOf(basis?.basisId);
  const snapshot = item.generationContext?.planSnapshot;
  if (!planId || !basisId || !snapshot) return [];
  const opposite = kind === "baseline" ? "supplemented" : "baseline";
  return candidates.filter((candidate) => {
    const other = candidate.generationContext?.planSnapshot;
    if (idOf(candidate._id) === idOf(item._id) || idOf(candidate.e2e?.testPlan) !== planId ||
      candidate.primaryTestBasis?.basisType !== basis.basisType || idOf(candidate.primaryTestBasis?.basisId) !== basisId || !other) return false;
    if (snapshot.version && other.version && snapshot.version !== other.version) return false;
    const planFields = ["name", "scope", "testStrategy", "testTypes", "objectives", "coverageTargets", "environmentRequirements", "environmentSpecifications"];
    if (planFields.some((field) => JSON.stringify(snapshot[field]) !== JSON.stringify(other[field]))) return false;
    return caseGenerationEvidence(candidate).kind === opposite;
  }).sort((left, right) => {
    const title = String(item.title || "").trim().toLowerCase();
    const sameTitle = (candidate) => Number(String(candidate.title || "").trim().toLowerCase() === title);
    return sameTitle(right) - sameTitle(left) || new Date(right.createdAt || 0) - new Date(left.createdAt || 0);
  });
}

function Values({ values, empty = "Chưa có" }) {
  if (!values.length) return <p className="text-slate-500 dark:text-slate-400">{empty}</p>;
  if (values.length === 1) return <p className="whitespace-pre-wrap break-words">{values[0]}</p>;
  return <ul className="space-y-1.5">{values.map((value, index) => (
    <li key={index} className="flex min-w-0 gap-2 break-words"><span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 rounded-full bg-violet-400" /><span className="min-w-0 whitespace-pre-wrap">{value}</span></li>
  ))}</ul>;
}

function SourceList({ items }) {
  return (
    <ul className="max-h-52 divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-950">
      {[...items].map(([id, label]) => (
        <li key={id} className="flex items-start gap-2 px-3 py-2.5 text-sm">
          <FileText aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
          <span className="min-w-0 break-words">{label}</span>
        </li>
      ))}
    </ul>
  );
}

function SourceDisclosure({ items, label }) {
  return <details className="group/sources">
    <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-semibold text-violet-800 dark:text-violet-200 [&::-webkit-details-marker]:hidden">
      <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 transition group-open/sources:rotate-180" />
      {label}
    </summary>
    <div className="mt-2"><SourceList items={items} /></div>
  </details>;
}

function ComparisonColumn({ item, kind, children }) {
  const added = kind === "supplemented";
  return (
    <article className={added ? "min-w-0 rounded-xl border border-violet-200 bg-violet-50/50 dark:border-violet-800 dark:bg-violet-950/25" : "min-w-0 rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-900"}>
      <header className="space-y-1.5 border-b border-current/10 px-3 py-3">
        <Badge tone={added ? "purple" : "slate"}>{caseContextLabels[kind]}</Badge>
        <p className="break-words text-sm font-semibold">{[item.testCaseId, item.title].filter(Boolean).join(" · ")}</p>
      </header>
      <div className="space-y-3 px-3 py-3 text-sm">{children}</div>
    </article>
  );
}

function ComparisonField({ label, values, empty }) {
  return <div><h5 className="mb-1 text-xs font-semibold text-slate-600 dark:text-slate-300">{label}</h5><Values values={values} empty={empty} /></div>;
}

function OutputComparison({ baseline, supplemented }) {
  const samePreconditions = (baseline.preconditions || "") === (supplemented.preconditions || "");
  return (
    <details className="group/output rounded-lg border border-slate-200 p-3 dark:border-slate-700">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <ListChecks aria-hidden="true" className="h-4 w-4 text-violet-600 dark:text-violet-300" />
        Đối chiếu nội dung Test Case
        <ChevronDown aria-hidden="true" className="ml-auto h-4 w-4 transition group-open/output:rotate-180" />
      </summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-slate-600 dark:text-slate-300">So sánh nội dung đang lưu. Hai case có thể kiểm tra những tình huống khác nhau.</p>
        {samePreconditions && baseline.preconditions && <ComparisonField label="Tiền điều kiện chung" values={[baseline.preconditions]} />}
        <div className="grid gap-3 sm:grid-cols-2">
          {[[baseline, "baseline"], [supplemented, "supplemented"]].map(([item, kind]) => (
            <ComparisonColumn key={item._id} item={item} kind={kind}>
              {!samePreconditions && <ComparisonField label="Tiền điều kiện" values={[item.preconditions].filter(Boolean)} />}
              <div>
                <h5 className="mb-2 text-xs font-semibold">Bước và kết quả mong đợi</h5>
                {(item.testSteps || []).length ? <ol className="space-y-2">{item.testSteps.map((step, index) => (
                  <li key={step._id || index} className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-950">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-violet-100 text-xs font-semibold text-violet-800 dark:bg-violet-900 dark:text-violet-100">{step.stepNumber || index + 1}</span>
                    <div className="min-w-0 break-words">
                      <p className="whitespace-pre-wrap font-medium">{step.action || "Chưa ghi hành động"}</p>
                      {step.expectedResult && <p className="mt-1 whitespace-pre-wrap text-slate-600 dark:text-slate-300">{step.expectedResult}</p>}
                    </div>
                  </li>
                ))}</ol> : <p className="text-slate-500">Chưa có bước kiểm thử.</p>}
              </div>
            </ComparisonColumn>
          ))}
        </div>
      </div>
    </details>
  );
}

function CaseInputsComparison({ item, candidates, inputs, sources }) {
  const [selectedId, setSelectedId] = useState("");
  const match = candidates.find((candidate) => idOf(candidate._id) === selectedId) || candidates[0];
  const baseline = inputs.kind === "baseline" ? item : match;
  const supplemented = inputs.kind === "supplemented" ? item : match;
  const left = inputsFor(baseline, sources);
  const right = inputsFor(supplemented, sources);
  const shared = [...left.linked].filter(([id]) => right.linked.has(id));
  const leftOnly = [...left.linked].filter(([id]) => !right.linked.has(id));
  const rightOnly = [...right.linked].filter(([id]) => !left.linked.has(id));
  const planName = item.generationContext?.planSnapshot?.name;
  return (
    <details className="group/compare rounded-xl border border-violet-200 bg-white dark:border-violet-800 dark:bg-slate-950">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-3 text-sm font-semibold text-violet-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-violet-200 [&::-webkit-details-marker]:hidden">
        <GitCompareArrows aria-hidden="true" className="h-4 w-4 shrink-0" />
        So sánh dữ liệu đầu vào
        <ChevronDown aria-hidden="true" className="ml-auto h-4 w-4 shrink-0 transition group-open/compare:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-violet-100 p-3 dark:border-violet-900">
        {candidates.length > 1 && <label className="block text-xs font-semibold">
          Test Case để đối chiếu
          <Select aria-label="Test Case để đối chiếu" className="mt-1" value={idOf(match._id)} onChange={(event) => setSelectedId(event.target.value)}>
            {candidates.map((candidate) => <option key={candidate._id} value={idOf(candidate._id)}>{[candidate.testCaseId, candidate.title].filter(Boolean).join(" · ")}</option>)}
          </Select>
        </label>}
        <div className="grid gap-3 sm:grid-cols-2" aria-label="So sánh đầu vào">
          <ComparisonColumn item={baseline} kind="baseline">
            <ComparisonField label="Môi trường bổ sung" values={left.environment} empty="Không có thông tin bổ sung" />
            <ComparisonField label="Tài liệu tham chiếu" values={referencesText(left.references)} empty="Không có tài liệu đính kèm" />
            {leftOnly.length > 0 && <SourceDisclosure items={leftOnly} label={`${leftOnly.length} nguồn riêng của case này`} />}
          </ComparisonColumn>
          <ComparisonColumn item={supplemented} kind="supplemented">
            <ComparisonField label="Môi trường bổ sung" values={right.environment} empty="Không có thông tin bổ sung" />
            <ComparisonField label="Tài liệu tham chiếu" values={referencesText(right.references)} empty="Không có tài liệu đính kèm" />
            {rightOnly.length > 0 && <SourceDisclosure items={rightOnly} label={`${rightOnly.length} nguồn riêng của case này`} />}
          </ComparisonColumn>
        </div>
        <details className="group/shared rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            Test Plan và nguồn chung {shared.length > 0 && <Badge tone="slate">{shared.length} nguồn liên kết</Badge>}
            <ChevronDown aria-hidden="true" className="ml-auto h-4 w-4 transition group-open/shared:rotate-180" />
          </summary>
          <div className="mt-3 space-y-3">
            {planName && <ComparisonField label="Test Plan đã duyệt" values={[planName]} />}
            {inputs.primarySource && <ComparisonField label="Nguồn chính" values={[inputs.primarySource]} />}
            {shared.length > 0 && <SourceList items={shared} />}
          </div>
        </details>
        <OutputComparison baseline={baseline} supplemented={supplemented} />
      </div>
    </details>
  );
}

export function CaseGenerationEvidence({ item, comparisonCases = [], sources }) {
  const inputs = inputsFor(item, sources);
  const matches = casesForComparison(item, comparisonCases, inputs.kind);
  const description = {
    baseline: "Không có thông tin môi trường bổ sung hoặc tài liệu tham chiếu đính kèm.",
    manual: "Test Case được nhập thủ công.",
    unknown: "Bản ghi này chưa lưu thông tin bổ sung của lần sinh.",
  }[inputs.kind];
  return (
    <section aria-label="Dữ liệu dùng khi sinh" className="space-y-3 border-t border-slate-200 bg-slate-50 px-4 py-4 dark:border-slate-800 dark:bg-slate-900/50 sm:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-semibold">Dữ liệu dùng khi sinh</h4>
        <Badge tone={inputs.kind === "supplemented" ? "purple" : "slate"}>{caseContextLabels[inputs.kind]}</Badge>
      </div>
      {(inputs.plan.length > 0 || inputs.primarySource || inputs.linked.size > 0) && (
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="min-w-0 rounded-lg border border-slate-200 bg-white p-3 text-sm dark:border-slate-700 dark:bg-slate-950">
            <ComparisonField label="Test Plan đã duyệt" values={inputs.plan.length ? [inputs.plan.join(" · ")] : []} />
          </div>
          <div className="min-w-0 rounded-lg border border-slate-200 bg-white p-3 text-sm dark:border-slate-700 dark:bg-slate-950">
            <ComparisonField label="Nguồn chính" values={[inputs.primarySource].filter(Boolean)} />
            {inputs.linked.size > 0 && <div className="mt-2"><SourceDisclosure items={inputs.linked} label={`${inputs.linked.size} tài liệu liên kết`} /></div>}
          </div>
        </div>
      )}
      {!!(inputs.environment.length || inputs.references.length) && (
        <div className="grid gap-3 rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm dark:border-violet-800 dark:bg-violet-950/30 sm:grid-cols-2">
          {inputs.environment.length > 0 && <ComparisonField label="Môi trường bổ sung" values={inputs.environment} />}
          {inputs.references.length > 0 && <ComparisonField label="Tài liệu tham chiếu" values={referencesText(inputs.references)} />}
        </div>
      )}
      {description && <p className="text-xs text-slate-600 dark:text-slate-300">{description}</p>}
      {matches.length > 0 && <CaseInputsComparison item={item} candidates={matches} inputs={inputs} sources={sources} />}
    </section>
  );
}
