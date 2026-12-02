import { useQuery } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { e2eApi } from "@/api/client";

function EvidenceList({ entries }) {
  return <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
    {entries.map((entry, index) => <li key={index} className="break-words whitespace-pre-line">{entry}</li>)}
  </ul>;
}

const sourcePath = (value) => String(value).trim().replace(/:\d+(?::\d+)?$/, "").replace(/\\/g, "/").toLowerCase();

export default function SourceEvidence({ item, kind }) {
  const isRequirement = kind === "Requirement";
  const isUseCase = kind === "UseCase";
  const batchRef = isRequirement || isUseCase ? item.importBatch : item.sourceDocument?.importBatch;
  const batchId = batchRef?._id || batchRef;
  const query = useQuery({
    queryKey: ["document-import-context", batchId],
    queryFn: () => e2eApi.importContext(batchId),
    enabled: Boolean(batchId),
  });
  const source = isRequirement ? item.source : isUseCase ? item.originDetail : item.sourceDocument;
  const file = query.data?.fileName || source?.fileName || (isUseCase ? item.evidence?.fileName : "");
  const title = isRequirement && source?.title !== file ? source?.title : "";
  const section = isRequirement ? source?.section : isUseCase ? (file ? item.code : "") : item.externalReference?.externalId;
  const reference = item.reference || source?.reference;
  const citations = isRequirement ? (item.references || []).map(({ title, value }) => [title === value ? "" : title, value].filter(Boolean).join(" · "))
    : isUseCase ? item.evidence?.citations || [] : item.sourceEvidence || [];
  const technical = isRequirement ? (item.technicalEvidence || []).map((entry) => [entry.repository, entry.commitSha, ...(entry.paths || []), entry.note].filter(Boolean).join(" · ")) : [];
  const evidence = [...new Set([...citations, ...technical].filter(Boolean))];
  const notes = isRequirement ? { priority: source?.priorityNote } : isUseCase ? item.evidence?.fieldNotes : source?.fieldNotes;
  const pending = [
    ["Ưu tiên", notes?.priority], ["Rủi ro / ưu tiên", notes?.risk], ["Cấp mục tiêu", notes?.level],
    ["Story Points", notes?.storyPoints], ["Giờ ước tính", notes?.estimatedHours],
  ].filter(([, note]) => note);
  const { constraints = [], confirmations = [] } = query.data?.sharedContext || {};
  const paths = new Set(citations.map(sourcePath));
  const related = constraints.filter((row) => row.references?.some((reference) => paths.has(sourcePath(reference))));
  const remaining = constraints.filter((row) => !related.includes(row));
  if (!file && !title && !section && !evidence.length && !pending.length && !batchId && !reference) return null;
  const constraintList = (rows) => <ul className="mt-2 space-y-2">
    {rows.map((row, index) => <li key={index} className="rounded-lg border border-indigo-200 p-3 text-sm dark:border-indigo-800">
      <p className="font-semibold">{[row.code, row.title].filter(Boolean).join(" · ")}</p>
      <p className="mt-1 whitespace-pre-line">{row.description}</p>
      {!!row.references?.length && <p className="mt-1 break-words text-xs text-slate-600 dark:text-slate-300">{row.references.join(" · ")}</p>}
    </li>)}
  </ul>;
  return <section className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/75 p-4 text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950/30 dark:text-indigo-100">
    <h4 className="flex items-center gap-2 font-semibold"><FileText aria-hidden="true" className="h-4 w-4 shrink-0" />Tệp nguồn và bằng chứng</h4>
    {file && <p className="break-words text-sm font-semibold">{file}</p>}
    {(title || source?.version || section || (isRequirement && source?.provider) || reference) && <dl className="grid gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
      {[[file ? "Tên nguồn đã khai báo" : "Nguồn", title], ["Phiên bản", source?.version], ["Mục / mã trong nguồn", section], ["Người cung cấp", isRequirement ? source?.provider : ""], ["Tham chiếu hồ sơ", reference]].filter(([, value]) => value).map(([label, value]) =>
        <div key={label}><dt className="font-semibold">{label}</dt><dd className="mt-0.5 break-words">{value}</dd></div>)}
    </dl>}
    {!!evidence.length && <div><h5 className="text-sm font-semibold">Bằng chứng và truy vết</h5><EvidenceList entries={evidence} /></div>}
    {!!pending.length && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100">
      <h5 className="text-sm font-semibold">Thông tin nguồn cần xác nhận</h5>
      <EvidenceList entries={pending.map(([label, note]) => `${label} · ${note}`)} />
    </div>}
    {batchId && query.isPending && <p className="text-sm">Đang tải thông tin dùng chung…</p>}
    {query.isError && <button type="button" className="text-sm font-semibold underline" onClick={() => query.refetch()}>Tải lại thông tin dùng chung</button>}
    {!!related.length && <div><h5 className="text-sm font-semibold">Ràng buộc dùng chung có cùng tệp dẫn chứng</h5>{constraintList(related)}</div>}
    {!!remaining.length && <details><summary className="cursor-pointer text-sm font-semibold">Ràng buộc khác trong tài liệu ({remaining.length})</summary>{constraintList(remaining)}</details>}
    {!!confirmations.length && <details><summary className="cursor-pointer text-sm font-semibold">Điểm cần xác nhận trong tài liệu</summary><EvidenceList entries={confirmations} /></details>}
  </section>;
}
