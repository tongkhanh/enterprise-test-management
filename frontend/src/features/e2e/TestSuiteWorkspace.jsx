import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, ChevronDown, Eye, FolderClosed, GripVertical, ListChecks, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Link } from "react-router-dom";
import { e2eApi, testSuiteApi } from "@/api/client";
import { Badge, Button, Dialog, Input, Select, Textarea } from "@/components/ui";
import { InlineTestCaseDetails } from "@/features/ai-generator/TestCaseCard";
import { FunctionalDocumentList } from "./FunctionalGroups";
import { caseContextLabels, caseGenerationEvidence } from "./TestCaseGenerationEvidence";

const suiteId = (item) => String(item.testSuite?._id || item.testSuite || "");
const searchableName = (value) => value.toLocaleLowerCase("vi").normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");

export function flattenSuites(suites) {
  return suites.flatMap((suite) => [suite, ...flattenSuites(suite.children || [])]);
}

function SuiteChoiceList({ suites, onChoose, selected }) {
  const [search, setSearch] = useState("");
  const visible = suites.filter((suite) => searchableName(suite.name).includes(searchableName(search.trim())));
  return <div className="space-y-3">
    {suites.length > 5 && <div className="relative">
      <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-violet-600 dark:text-violet-300" />
      <Input className="pl-9" aria-label="Tìm Test Suite" placeholder="Tìm theo tên Suite" value={search} onChange={(event) => setSearch(event.target.value)} />
    </div>}
    <div className="grid max-h-64 gap-2 overflow-auto p-0.5 sm:grid-cols-2">
      {visible.map((suite) => <button key={suite._id} type="button" aria-pressed={selected === suite._id}
        className="flex min-h-11 items-center gap-2 rounded-lg border border-violet-200 bg-violet-100/65 px-3 py-2 text-left text-sm font-semibold text-violet-950 transition hover:border-violet-500 hover:bg-violet-200/70 focus-visible:outline-2 focus-visible:outline-violet-500 aria-pressed:border-violet-700 aria-pressed:bg-violet-700 aria-pressed:text-white dark:border-violet-800 dark:bg-violet-950/70 dark:text-violet-100 dark:hover:bg-violet-900 dark:aria-pressed:bg-violet-700"
        onClick={() => onChoose(suite._id)}>
        <FolderClosed className="h-4 w-4 shrink-0" /> <span className="min-w-0 flex-1 break-words">{suite.name}</span>
        {selected === suite._id && <Check className="h-4 w-4 shrink-0" />}
      </button>)}
    </div>
    {!visible.length && <p className="text-sm text-slate-500">{suites.length ? "Không có Suite khớp tên." : "Chưa có Suite để chọn."}</p>}
  </div>;
}

function MoveCasesDialog({ cases, suites, initialDestination = "", onClose, onMoved }) {
  const [destination, setDestination] = useState(initialDestination);
  const [errors, setErrors] = useState([]);
  const qc = useQueryClient();
  const batches = new Map();
  for (const item of cases) {
    const origin = suiteId(item);
    if (!batches.has(origin)) batches.set(origin, []);
    batches.get(origin).push(String(item._id));
  }
  const destinations = suites.filter((suite) => !suite.isDesignIntake && !batches.has(suite._id));
  const move = useMutation({
    mutationFn: async () => {
      const movedIds = [];
      const failures = [];
      const target = destination;
      for (const [sourceSuiteId, ids] of batches) {
        try {
          const result = await testSuiteApi.moveCases(target, { sourceSuiteId, testCases: ids });
          if (result.moved !== ids.length) failures.push("Danh sách vừa thay đổi. Kiểm tra lại Suite của các case đã chọn.");
          else movedIds.push(...ids);
        } catch (error) {
          const source = suites.find((suite) => suite._id === sourceSuiteId)?.name || "Suite nguồn";
          failures.push(`${source} · ${error.message}`);
        }
      }
      return { movedIds, failures };
    },
    onSuccess: async ({ movedIds, failures }) => {
      await Promise.all(["e2e-cases", "test-cases", "automation-cases", "kanban-board", "cycle-planning-source", "suite-handoffs"].map((key) => qc.invalidateQueries({ queryKey: [key] })));
      onMoved(movedIds);
      if (movedIds.length) toast.success(`Đã chuyển ${movedIds.length} Test Case vào ${suites.find((suite) => suite._id === destination)?.name}.`);
      if (failures.length) setErrors(failures);
      else onClose();
    },
  });
  const canSubmit = destinations.some((suite) => suite._id === destination) && cases.length && [...batches.values()].every((ids) => ids.length <= 100);
  const destinationName = destinations.find((suite) => suite._id === destination)?.name;
  return <Dialog open onOpenChange={(open) => { if (!open && !move.isPending) onClose(); }} title={`Chuyển ${cases.length} Test Case`} description="Chọn Suite đích cho các case đã chọn."
    className="document-workflow-dialog bg-[var(--doc-surface)] p-4 dark:bg-[var(--doc-surface)] sm:p-6"
    headerClassName="-mx-4 -mt-4 border-b border-indigo-200 bg-indigo-100 px-4 py-4 pr-12 text-indigo-950 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-100 sm:-mx-6 sm:-mt-6 sm:px-6 sm:pr-12"
    descriptionClassName="text-indigo-800 dark:text-indigo-200">
    <section className="rounded-xl border border-sky-200 bg-sky-100/70 p-3 dark:border-sky-900 dark:bg-sky-950/50">
      <h3 className="text-sm font-semibold text-sky-950 dark:text-sky-100">Suite nguồn</h3>
      <ul className="mt-2 flex flex-wrap gap-2 text-xs font-medium text-sky-900 dark:text-sky-100">
        {[...batches].map(([id, ids]) => <li key={id} className="rounded-full bg-sky-200/80 px-3 py-1.5 dark:bg-sky-900/70">{suites.find((suite) => suite._id === id)?.name || "Suite nguồn"} · {ids.length} case</li>)}
      </ul>
    </section>
    <section className="mt-3 rounded-xl border border-violet-200 bg-violet-50 p-3 dark:border-violet-900 dark:bg-violet-950/35">
      <h3 className="mb-2 text-sm font-semibold text-violet-950 dark:text-violet-100">Suite đích</h3>
      {destinations.length ? <SuiteChoiceList suites={destinations} onChoose={setDestination} selected={destination} /> : <p className="text-sm text-slate-600 dark:text-slate-300">Mọi Suite trong đợt này đều đang chứa case đã chọn. Hãy bỏ chọn các case đã ở Suite bạn muốn dùng làm đích.</p>}
    </section>
    {errors.length > 0 && <ul role="alert" className="mt-3 space-y-1 rounded-lg bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950 dark:text-rose-200">{errors.map((message) => <li key={message}>{message}</li>)}</ul>}
    {[...batches.values()].some((ids) => ids.length > 100) && <p className="mt-3 text-sm text-amber-700">Chọn tối đa 100 case từ mỗi Suite trong một lần chuyển.</p>}
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-100/85 p-3 dark:border-indigo-900 dark:bg-indigo-950/60">
      <p aria-live="polite" className="min-w-0 break-words text-sm text-indigo-900 dark:text-indigo-100">{destinationName ? <><span className="font-semibold">{cases.length} case</span> sẽ chuyển vào <strong>{destinationName}</strong></> : "Hãy chọn Suite đích để tiếp tục."}</p>
      <div className="ml-auto flex flex-wrap gap-2">
        <Button variant="outline" disabled={move.isPending} onClick={onClose}>Hủy</Button>
        <Button disabled={!canSubmit || move.isPending} onClick={() => move.mutate()}>{move.isPending ? "Đang chuyển…" : "Xác nhận chuyển"}</Button>
      </div>
    </div>
  </Dialog>;
}

const caseStatuses = { Approved: "Đã duyệt", Active: "Đang dùng", NeedsReview: "Chờ duyệt", Rejected: "Từ chối", Draft: "Bản nháp" };
const caseStatusTones = { Approved: "green", Active: "green", NeedsReview: "amber", Rejected: "red", Draft: "slate" };
const casePriorityTones = { Critical: "red", High: "amber", Medium: "blue", Low: "green" };
const suiteCaseAccent = {
  Critical: "border-l-rose-600",
  High: "border-l-amber-500",
  Medium: "border-l-sky-500",
  Low: "border-l-emerald-600",
};

function SuiteCaseMetadata({ item }) {
  const primary = item.primaryTestBasis;
  return <span className="flex flex-wrap items-center gap-1.5">
    {item.testCaseId && <Badge tone="purple">{item.testCaseId}</Badge>}
    {item.priority && <Badge tone={casePriorityTones[item.priority]}>Ưu tiên {item.priority}</Badge>}
    <Badge tone="green">Đã duyệt</Badge>
    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300"><ListChecks aria-hidden="true" className="h-3.5 w-3.5" />{item.testSteps?.length || 0} bước</span>
    {primary?.code && <Badge tone="blue">{primary.code}</Badge>}
  </span>;
}

function SuiteCasePreview({ item, suite, selected, onClose, onToggle }) {
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} title={item.title} description={suite.isDesignIntake ? "Đã duyệt · Chờ phân Suite" : `Suite hiện tại · ${suite.name}`}
    className="document-workflow-dialog max-w-4xl" headerClassName="rounded-xl bg-violet-100 px-4 py-3 pr-12 text-violet-950 dark:bg-violet-950/70 dark:text-violet-100">
    <div className="space-y-4">
      <SuiteCaseMetadata item={item} />
      {(item.objective || item.description) && <section className="space-y-2 rounded-xl border border-sky-200 bg-sky-50 p-4 dark:border-sky-900 dark:bg-sky-950/30">
        {item.objective && <div><h3 className="text-sm font-semibold">Mục tiêu kiểm thử</h3><p className="mt-1 whitespace-pre-wrap break-words text-sm">{item.objective}</p></div>}
        {item.description && item.description !== item.objective && <div><h3 className="text-sm font-semibold">Mô tả tình huống</h3><p className="mt-1 whitespace-pre-wrap break-words text-sm">{item.description}</p></div>}
      </section>}
      <InlineTestCaseDetails testCase={item} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onClose}>Đóng chi tiết</Button>
        <Button variant={selected ? "outline" : "default"} onClick={onToggle}>{selected ? "Bỏ chọn Test Case" : "Chọn Test Case để chuyển Suite"}</Button>
      </div>
    </div>
  </Dialog>;
}
const reviewFilterLabels = { missing: "Cần bổ sung", ready: "Sẵn sàng gửi", pending: "Đang chờ duyệt", approved: "Đã duyệt" };
const reviewFilterOf = (item) => {
  if (item.status === "Approved") return "approved";
  if (item.status === "NeedsReview") return "pending";
  if (!["Draft", "Rejected"].includes(item.status || "Draft")) return "";
  return item.quality?.canApprove === false ? "missing" : "ready";
};

export function SavedCaseList({ cases, suites, renderDetails, reviewers = [], onSubmitMany, reviewBusy }) {
  const [selected, setSelected] = useState([]);
  const [expanded, setExpanded] = useState("");
  const [contextFilter, setContextFilter] = useState("");
  const [reviewFilter, setReviewFilter] = useState("");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewerId, setReviewerId] = useState("");
  const [note, setNote] = useState("");
  const caseContext = new Map(cases.map((item) => [item._id, caseGenerationEvidence(item).kind]));
  const filteredCases = cases.filter((item) => (!contextFilter || caseContext.get(item._id) === contextFilter) && (!reviewFilter || reviewFilterOf(item) === reviewFilter));
  const suiteNames = new Map(suites.map((suite) => [suite._id, suite.name]));
  const readyCases = filteredCases.filter((item) => reviewFilterOf(item) === "ready");
  const selectedCases = readyCases.filter((item) => selected.includes(item._id));
  const bulk = useMutation({
    mutationFn: (ids) => onSubmitMany(ids, { reviewer: reviewerId, reviewNote: note.trim() }),
    onSuccess: (results, ids) => {
      const failed = results.filter((result) => result.status === "rejected");
      const succeeded = results.length - failed.length;
      if (succeeded) toast.success(`Đã gửi duyệt ${succeeded} Test Case.`);
      if (failed.length) toast.error(`${failed.length} case chưa gửi được.`, { description: failed[0]?.reason?.message });
      setSelected(ids.filter((_, index) => results[index].status === "rejected"));
      if (!failed.length) { setReviewOpen(false); setNote(""); }
    },
  });
  return <>
    <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
      <label className="flex flex-wrap items-center gap-2 text-xs font-semibold">Trạng thái duyệt
        <Select aria-label="Trạng thái duyệt" value={reviewFilter} className="h-9 sm:w-48" onChange={(event) => { setReviewFilter(event.target.value); setSelected([]); setExpanded(""); }}>
          <option value="">Tất cả trạng thái</option>
          {Object.entries(reviewFilterLabels).map(([key, label]) => <option key={key} value={key}>{label} ({cases.filter((item) => reviewFilterOf(item) === key).length})</option>)}
        </Select>
      </label>
      <Button variant="outline" size="sm" asChild><Link to="/approvals">Mở Approval Inbox <ArrowRight className="h-4 w-4" /></Link></Button>
    </div>
    <label className="mt-4 flex flex-wrap items-center gap-2 text-xs font-semibold">
      Dữ liệu dùng khi sinh
      <Select aria-label="Dữ liệu dùng khi sinh" value={contextFilter} onChange={(event) => {
        setContextFilter(event.target.value);
        setSelected([]);
        setExpanded("");
      }} className="h-9 w-full sm:w-64">
        <option value="">Tất cả Test Case</option>
        {Object.entries(caseContextLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </Select>
    </label>
    <FunctionalDocumentList key={`${contextFilter}:${reviewFilter}`} items={filteredCases} pageSize={15} itemLabel="Test Case">{(visible, groupCases) => {
    const groupReadyIds = groupCases.filter((item) => reviewFilterOf(item) === "ready").map((item) => item._id);
    const allSelected = groupReadyIds.length > 0 && groupReadyIds.every((id) => selected.includes(id));
    return <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
    {onSubmitMany && <div className="flex flex-wrap items-center justify-between gap-2 border-b border-violet-200 bg-violet-50 px-3 py-3 dark:border-slate-700 dark:bg-slate-900">
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={allSelected} disabled={!groupReadyIds.length || bulk.isPending} onChange={() => setSelected((current) => allSelected ? current.filter((id) => !groupReadyIds.includes(id)) : [...new Set([...current, ...groupReadyIds])])} className="accent-violet-600" />Chọn tất cả case đủ điều kiện theo bộ lọc ({groupReadyIds.length})</label>
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={!selectedCases.length || reviewBusy || bulk.isPending} onClick={() => setReviewOpen(true)}>Gửi duyệt {selectedCases.length ? `${selectedCases.length} case` : "đã chọn"}</Button>
      </div>
    </div>}
    <ul aria-label="Danh sách Test Case" className="document-list divide-y divide-slate-200 dark:divide-slate-700">
      {visible.map((item) => {
        const state = reviewFilterOf(item);
        const checked = state === "ready" && selected.includes(item._id);
        const open = expanded === item._id;
        const source = suiteNames.get(suiteId(item)) || item.testSuite?.name;
        return <li key={item._id}>
          <div className={`grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-3 py-3 transition ${checked || open ? "bg-violet-50 dark:bg-violet-950/30" : "hover:bg-slate-50 dark:hover:bg-slate-900"}`}>
            <div>{onSubmitMany && <input type="checkbox" className="h-4 w-4 accent-violet-600" aria-label={`Chọn ${item.title}`} disabled={state !== "ready" || bulk.isPending} checked={checked}
              onChange={(event) => setSelected((current) => event.target.checked ? [...current, item._id] : current.filter((id) => id !== item._id))} />}</div>
            <button type="button" className="flex min-w-0 items-center justify-between gap-3 rounded-md p-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500" aria-expanded={open} onClick={() => setExpanded(open ? "" : item._id)}>
              <span className="grid min-w-0 gap-1.5">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="break-words text-xs font-bold text-violet-700 dark:text-violet-300">{item.testCaseId || `TC-${String(item._id).slice(-6).toUpperCase()}`}</span>
                  <Badge tone={caseStatusTones[item.status]}>{caseStatuses[item.status] || item.status || caseStatuses.Draft}</Badge>
                  <Badge tone={casePriorityTones[item.priority || "Medium"]}>Ưu tiên {item.priority || "Medium"}</Badge>
                  <Badge tone={caseContext.get(item._id) === "supplemented" ? "purple" : "slate"}>{caseContextLabels[caseContext.get(item._id)]}</Badge>
                  {item.status === "Approved" && <span className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300"><FolderClosed className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{source || "Chưa có Suite"}</span>}
                </span>
                <span className="break-words text-sm font-semibold">{item.title}</span>
                {state === "missing" && <span className="break-words text-xs font-medium text-rose-700 dark:text-rose-300">Cần bổ sung · {item.quality?.requiredMissing?.map((field) => field.label).join(", ") || "Trường bắt buộc trong chi tiết Test Case"}</span>}
              </span>
              <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-violet-700 dark:text-violet-300">{open ? "Thu gọn" : "Mở"} <ChevronDown aria-hidden="true" className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`} /></span>
            </button>
          </div>
          {open && <div className="border-t bg-slate-50/70 p-3 dark:bg-slate-900/50">{renderDetails(item)}</div>}
        </li>;
      })}
    </ul>
    {!visible.length && <p className="p-4 text-sm text-slate-600 dark:text-slate-300">Không có Test Case phù hợp với bộ lọc.</p>}
  </div>;
  }}</FunctionalDocumentList>
    {onSubmitMany && <Dialog open={reviewOpen} onOpenChange={(open) => { if (!bulk.isPending) setReviewOpen(open); }}
      title={`Gửi duyệt ${selectedCases.length} Test Case`} description="Một người duyệt và ghi chú sẽ được dùng cho tất cả case đã chọn." className="document-workflow-dialog">
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (selectedCases.length && reviewerId && note.trim().length >= 10 && !bulk.isPending) bulk.mutate(selectedCases.map((item) => item._id)); }}>
        <label className="block text-sm font-semibold">Người duyệt<Select required value={reviewerId} onChange={(event) => setReviewerId(event.target.value)}>
          <option value="">Chọn người duyệt</option>
          {reviewers.map((person) => <option key={person._id} value={person._id}>{person.fullName || person.email}</option>)}
        </Select></label>
        <label className="block text-sm font-semibold">Ghi chú / lý do tự duyệt<Textarea required minLength={10} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Tối thiểu 10 ký tự" /></label>
        <Button disabled={!reviewerId || note.trim().length < 10 || !selectedCases.length || bulk.isPending}>{bulk.isPending ? "Đang gửi…" : "Gửi yêu cầu"}</Button>
      </form>
    </Dialog>}
  </>;
}

function SuiteProposal({ profileId, plan, cases, suites, onRefresh }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState([]);
  const [rows, setRows] = useState(null);
  const [generatedBy, setGeneratedBy] = useState("");
  const idOf = (value) => String(value?._id || value || "");
  const planBasis = new Set([...(plan?.requirements || []), ...(plan?.userStories || []), ...(plan?.useCases || [])].map(idOf));
  const planCases = new Set((plan?.testCases || []).map(idOf));
  const eligible = cases.filter((item) => {
    if (!suites.some((suite) => suite._id === suiteId(item))) return false;
    const refs = [item.primaryTestBasis?.basisId, item.e2e?.useCase, item.userStory, ...(item.linkedRequirements || []),
      ...(item.linkedUserStories || []), ...(item.linkedUseCases || []), ...(item.e2e?.requirements || [])];
    return idOf(item.e2e?.testPlan) === plan?._id || planCases.has(item._id) || refs.some((value) => planBasis.has(idOf(value)));
  });
  const destinationSuites = suites.filter((suite) => !suite.isDesignIntake);
  const scope = { testPlanId: plan?._id };
  const propose = useMutation({
    mutationFn: () => e2eApi.proposeDesignSuites(profileId, { ...scope, caseIds: picked }),
    onSuccess: (value) => { setRows(value.assignments.map((row) => ({ ...row, include: row.suiteId !== row.sourceSuiteId }))); setGeneratedBy(value.generatedBy); },
    onError: (error) => toast.error(error.message),
  });
  const apply = useMutation({
    mutationFn: () => e2eApi.applyDesignSuites(profileId, { ...scope, assignments: rows.filter((row) => row.include).map(({ caseId, sourceSuiteId, sourceUpdatedAt, suiteId, suiteName }) => ({ caseId, sourceSuiteId, sourceUpdatedAt, suiteId, suiteName })) }),
    onSuccess: async (value) => { await onRefresh(); setOpen(false); toast.success(`Đã chuyển ${value.moved} Test Case theo phân nhóm.`); },
    onError: (error) => toast.error(error.message),
  });
  const selectedNewNames = new Map();
  for (const row of rows || []) {
    if (!row.include || row.suiteId || !row.suiteName.trim()) continue;
    const name = row.suiteName.normalize("NFKC").trim();
    selectedNewNames.set(name.toLocaleLowerCase("vi"), name);
  }
  const createOnly = useMutation({
    mutationFn: async () => {
      for (const name of selectedNewNames.values()) await e2eApi.ensureDesignSuite(profileId, { name });
      return selectedNewNames.size;
    },
    onSuccess: async (total) => { await onRefresh(); setOpen(false); toast.success(`Đã lưu ${total} Suite. Chọn case để tự chuyển vào Suite.`); },
    onError: async (error) => { await onRefresh(); toast.error(error.message); },
  });
  const busy = propose.isPending || apply.isPending || createOnly.isPending;
  const invalidNewName = rows?.some((row) => row.include && !row.suiteId && !row.suiteName.trim());
  const change = (id, patch) => setRows((current) => current.map((row) => row.caseId === id ? { ...row, ...patch } : row));
  return <>
    <Button variant="outline" disabled={!eligible.length || !plan?._id} title={!eligible.length ? "Cần Test Case đã duyệt thuộc Test Plan" : undefined} onClick={() => { setPicked(eligible.slice(0, 100).map((item) => item._id)); setRows(null); setOpen(true); }}>Nhờ AI đề xuất Suite</Button>
    <Dialog open={open} onOpenChange={(value) => { if (!busy) setOpen(value); }} title="Đề xuất cách nhóm Test Case"
      description="Chọn Test Case để AI đề xuất Suite có sẵn hoặc tên Suite mới. Bạn xem lại và quyết định cách áp dụng."
      className="document-workflow-dialog bg-[var(--doc-surface)] p-4 dark:bg-[var(--doc-surface)] sm:p-6"
      headerClassName="-mx-4 -mt-4 border-b border-violet-200 bg-violet-100 px-4 py-4 pr-12 text-violet-950 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-100 sm:-mx-6 sm:-mt-6 sm:px-6 sm:pr-12"
      descriptionClassName="text-violet-800 dark:text-violet-200">
      {!rows ? <>
        <div className="overflow-hidden rounded-xl border border-violet-200 bg-violet-50 dark:border-violet-900 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-violet-200 bg-violet-100 px-3 py-2.5 dark:border-violet-900 dark:bg-violet-950/60">
            <h3 className="text-sm font-semibold text-violet-950 dark:text-violet-100">Chọn case cần phân nhóm</h3>
            <span aria-live="polite" className="rounded-full bg-violet-700 px-3 py-1 text-xs font-bold tabular-nums text-white">{picked.length}/100 đã chọn</span>
          </div>
          <ul className="max-h-72 divide-y divide-violet-100 overflow-auto dark:divide-violet-900/60">{eligible.map((item) => <li key={item._id} className="even:bg-indigo-50 dark:even:bg-indigo-950/25">
          <label className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 border-l-4 border-transparent px-2.5 py-2.5 text-sm hover:bg-violet-100/70 has-checked:border-violet-500 has-checked:bg-violet-100/55 dark:hover:bg-violet-950/50 dark:has-checked:bg-violet-950/35"><input type="checkbox" className="h-4 w-4 shrink-0 accent-violet-700" checked={picked.includes(item._id)}
            disabled={busy || (picked.length >= 100 && !picked.includes(item._id))}
            onChange={(event) => setPicked((current) => event.target.checked ? [...current, item._id] : current.filter((id) => id !== item._id))} />
            <span className="min-w-0 flex-1 break-words">{item.title}</span>
            <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold leading-none text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{caseStatuses[item.status]}</span>
          </label>
          </li>)}</ul>
        </div>
        <div className="mt-4 flex justify-end rounded-xl border border-violet-200 bg-violet-100/80 p-3 dark:border-violet-900 dark:bg-violet-950/60">
          <Button disabled={!picked.length || busy} onClick={() => propose.mutate()}>{busy ? "Đang chuẩn bị…" : "Xem đề xuất"} <ArrowRight aria-hidden="true" className="h-4 w-4" /></Button>
        </div>
      </> : <>
        <p className="mb-3 rounded-lg bg-indigo-100 p-3 text-sm font-semibold text-indigo-950 dark:bg-indigo-950/60 dark:text-indigo-100">{generatedBy === "AI" ? "Đề xuất AI" : "Gợi ý theo nhóm chức năng"} · Có thể đổi Suite trước khi áp dụng</p>
        <div className="max-h-[50vh] space-y-2 overflow-auto">{rows.map((row) => <article key={row.caseId} className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 has-checked:border-violet-400 has-checked:bg-violet-100/55 dark:border-indigo-900 dark:bg-indigo-950/35 dark:has-checked:bg-violet-950/40">
          <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-4 w-4 shrink-0 accent-violet-700" checked={row.include} disabled={busy} onChange={(event) => change(row.caseId, { include: event.target.checked })} />{row.title}</label>
          <p className="my-1 text-xs text-slate-600 dark:text-slate-300">{row.reason}</p>
          <label className="text-xs">Suite đích<select className="mt-1 block w-full rounded-md border bg-transparent p-2 text-sm" disabled={busy} value={row.suiteId}
            onChange={(event) => change(row.caseId, { suiteId: event.target.value, include: event.target.value !== row.sourceSuiteId })}>
            <option value="">Tạo Suite mới</option>
            {destinationSuites.map((suite) => <option key={suite._id} value={suite._id}>{suite.name}</option>)}
          </select></label>
          {!row.suiteId && <Input aria-label="Tên Suite mới" className="mt-2" maxLength={200} value={row.suiteName} disabled={busy} onChange={(event) => change(row.caseId, { suiteName: event.target.value })} />}
        </article>)}</div>
        <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">Chọn “Chỉ tạo Suite mới” để tự chuyển case sau, hoặc “Áp dụng phân nhóm” để Studio tạo các Suite cần thiết và chuyển case theo danh sách.</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2 rounded-xl border border-violet-200 bg-violet-100/80 p-3 dark:border-violet-900 dark:bg-violet-950/60"><Button variant="outline" disabled={busy} onClick={() => setRows(null)}>Chọn lại case</Button>
          <Button variant="outline" disabled={busy || !selectedNewNames.size || invalidNewName} onClick={() => createOnly.mutate()}>{createOnly.isPending ? "Đang tạo Suite…" : "Chỉ tạo Suite mới"}</Button>
          <Button disabled={busy || !rows.some((row) => row.include) || invalidNewName} onClick={() => apply.mutate()}>{apply.isPending ? "Đang áp dụng…" : "Áp dụng phân nhóm"}</Button></div>
      </>}
    </Dialog>
  </>;
}

export function TestSuiteWorkspace({ suites, cases: allCases, profileId, designPlan, onReviewCases }) {
  const [activeId, setActiveId] = useState("");
  const [selected, setSelected] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [dropTarget, setDropTarget] = useState("");
  const [moving, setMoving] = useState(false);
  const [destination, setDestination] = useState("");
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [previewId, setPreviewId] = useState("");
  const qc = useQueryClient();
  const cases = allCases.filter((item) => item.status === "Approved");
  const intake = suites.find((suite) => suite.isDesignIntake);
  const targetSuites = suites.filter((suite) => !suite.isDesignIntake);
  const casesWaiting = cases.filter((item) => suiteId(item) === intake?._id).length;
  const workspaceSuites = casesWaiting ? [intake, ...targetSuites] : targetSuites;
  const active = workspaceSuites.find((suite) => suite._id === activeId) || (casesWaiting ? intake : null) || targetSuites.find((suite) => cases.some((item) => suiteId(item) === suite._id)) || targetSuites[0];
  const visibleSuites = workspaceSuites.filter((suite) => searchableName(suite.name).includes(searchableName(search.trim())));
  const canMoveFromActive = targetSuites.some((suite) => suite._id !== active?._id);
  const items = cases.filter((item) => suiteId(item) === active?._id);
  const preview = items.find((item) => String(item._id) === previewId);
  const selectCase = (id, checked) => setSelected((current) => checked ? [...new Set([...current, id])] : current.filter((value) => value !== id));
  const refresh = () => Promise.all(["e2e-suites", "e2e-cases", "test-suites", "test-cases", "automation-cases", "kanban-board", "cycle-planning-source", "suite-handoffs"].map((key) => qc.invalidateQueries({ queryKey: [key] })));
  const create = useMutation({
    mutationFn: () => e2eApi.ensureDesignSuite(profileId, { name: name.trim() }),
    onSuccess: async (suite) => {
      await refresh(); setCreating(false); setName("");
      setActiveId(active?._id || suite._id);
      toast.success(`Đã lưu Suite ${suite.name}.`);
    },
    onError: (error) => toast.error(error.message),
  });
  return <section className="mt-4 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-900">
      <div>
        <h3 className="font-semibold">{cases.length ? `${casesWaiting} Test Case đã duyệt chờ phân Suite` : "Chưa có Test Case đã duyệt"}</h3>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Chỉ Test Case đã duyệt xuất hiện ở đây. Mở Test Case đã lưu để xem bản nháp và gửi duyệt.</p>
      </div>
      <Button type="button" variant="outline" size="sm" onClick={onReviewCases}>Xem Test Case đã lưu</Button>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-2 rounded-xl border border-violet-200 bg-violet-50 p-4 dark:border-violet-900 dark:bg-violet-950/30">
        <h3 className="font-bold">Tự tổ chức</h3>
        <p className="text-sm text-slate-700 dark:text-slate-300">Tạo Suite, chọn các Test Case liên quan rồi bấm Chuyển vào Suite.</p>
        <Button type="button" onClick={() => setCreating(true)}><Plus className="h-4 w-4" />Tạo Test Suite</Button>
      </div>
      <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50 p-4 dark:border-sky-900 dark:bg-sky-950/30">
        <h3 className="font-bold">Tổ chức với AI</h3>
        <p className="text-sm text-slate-700 dark:text-slate-300">Xem đề xuất rồi chọn chỉ tạo Suite mới hoặc áp dụng cả cách phân nhóm.</p>
        <SuiteProposal profileId={profileId} plan={designPlan} cases={cases} suites={suites.filter((suite) => String(suite.systemProfile?._id || suite.systemProfile) === String(profileId))} onRefresh={refresh} />
      </div>
    </div>
    {workspaceSuites.length > 0 && <div className="relative max-w-72"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" /><Input className="pl-9" aria-label="Tìm Suite" placeholder="Tìm Test Suite" value={search} onChange={(event) => setSearch(event.target.value)} /></div>}
    {!!workspaceSuites.length && <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
    <aside className="min-w-0 rounded-xl border border-violet-200 bg-violet-50/70 p-3 dark:border-violet-900 dark:bg-violet-950/40">
      <h3 className="text-sm font-bold">Danh sách Suite</h3>
      {canMoveFromActive && <p className="mb-3 mt-1 text-xs text-slate-600 dark:text-slate-300">Kéo case sang Suite đích hoặc tích nhiều case để chuyển cùng lúc.</p>}
      <div className="mt-2 grid gap-2">
      {visibleSuites.map((suite) => (
        <button key={suite._id} type="button" aria-pressed={active?._id === suite._id} onClick={() => { setActiveId(suite._id); setSelected([]); }}
          onDragOver={(event) => {
            if (!dragging || suite.isDesignIntake || suite._id === active?._id) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setDropTarget(suite._id);
          }}
          onDragLeave={(event) => { if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget)) setDropTarget(""); }}
          onDrop={(event) => {
            event.preventDefault();
            if (dragging && !suite.isDesignIntake && suite._id !== active?._id) {
              setDestination(suite._id);
              setMoving(true);
            }
            setDragging(false);
            setDropTarget("");
          }}
          className={`rounded-lg border border-violet-200 bg-violet-50 p-3 text-left text-violet-900 transition hover:border-violet-500 aria-pressed:border-violet-600 aria-pressed:bg-violet-100 dark:border-violet-900 dark:bg-slate-900 dark:text-violet-100 dark:aria-pressed:bg-violet-950 ${dropTarget === suite._id ? "scale-[1.02] ring-2 ring-violet-500" : ""}`}>
          <FolderClosed className="mb-2 h-5 w-5" /><strong className="block break-words">{suite.name}</strong>
          <span className="text-xs opacity-80">{suite.isDesignIntake ? `${casesWaiting} Test Case chưa xếp vào Suite` : `${cases.filter((item) => suiteId(item) === suite._id).length} Test Case trong đợt này`}</span>
        </button>
      ))}
      </div>
      {!visibleSuites.length && <p className="p-2 text-sm text-slate-500">Không có Suite khớp tên.</p>}
    </aside>
    {active && <div className="min-w-0 rounded-xl border border-indigo-200 bg-indigo-50/65 p-4 dark:border-indigo-900 dark:bg-indigo-950/25">
      <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-bold">{active.name}</h3><Badge tone="purple">{items.length} Test Case</Badge></div>
        {selected.length > 0 && <div className="flex items-center gap-2 rounded-lg bg-violet-100 p-1.5 pl-3 dark:bg-violet-950/50"><span className="text-xs font-semibold">{selected.length} đã chọn</span><Button size="sm" disabled={!canMoveFromActive} onClick={() => { setDestination(""); setMoving(true); }}>Chuyển vào Suite <ArrowRight className="h-4 w-4" /></Button></div>}
      </div>
      {active.isDesignIntake && <p className="mb-3 mt-1 text-sm text-slate-600 dark:text-slate-300">Các Test Case đã duyệt và đang chờ bạn phân nhóm. {!canMoveFromActive && "Tạo Suite trước khi chuyển thủ công."}</p>}
      {!!items.length && <FunctionalDocumentList key={active._id} items={items} itemLabel="Test Case">{(visible) => <ul className="space-y-2">{visible.map((item) => {
        const id = String(item._id);
        const checked = selected.includes(id);
        const summary = item.objective || item.description;
        return <li key={id} className={`flex min-w-0 items-start gap-2 rounded-xl border border-l-4 p-3 transition ${suiteCaseAccent[item.priority] || "border-l-violet-400"} ${checked ? "border-y-violet-300 border-r-violet-300 bg-violet-100/85 dark:border-y-violet-800 dark:border-r-violet-800 dark:bg-violet-950/60" : "border-y-indigo-100 border-r-indigo-100 bg-indigo-50/70 hover:bg-violet-100/50 dark:border-y-indigo-900 dark:border-r-indigo-900 dark:bg-slate-900/85 dark:hover:bg-violet-950/40"}`}>
          {canMoveFromActive && <span draggable className="mt-1 cursor-grab touch-none p-1 text-violet-600 active:cursor-grabbing dark:text-violet-300" title="Kéo Test Case sang Suite khác"
            onDragStart={(event) => {
              event.dataTransfer.setData("text/plain", id);
              event.dataTransfer.effectAllowed = "move";
              if (!selected.includes(id)) setSelected([id]);
              setDragging(true);
            }}
            onDragEnd={() => { setDragging(false); setDropTarget(""); }}><GripVertical className="h-4 w-4" /></span>}
          <input type="checkbox" className="mt-2 h-4 w-4 shrink-0 accent-violet-700" aria-label={`Chọn ${item.title}`} checked={checked} onChange={(event) => selectCase(id, event.target.checked)} />
          <button type="button" aria-haspopup="dialog" aria-label={`Xem chi tiết ${item.title}`} onClick={() => setPreviewId(id)}
            className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 rounded-md px-1 py-0.5 text-left focus-visible:outline-2 focus-visible:outline-violet-600">
            <span className="min-w-0 flex-1 basis-52 space-y-1.5">
              <SuiteCaseMetadata item={item} />
              <span className="block break-words text-sm font-bold leading-5 text-slate-900 dark:text-slate-100">{item.title}</span>
              {summary && <span className="line-clamp-2 break-words text-xs leading-5 text-slate-600 dark:text-slate-300">{summary}</span>}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-violet-100 px-2.5 py-1.5 text-xs font-semibold text-violet-900 dark:bg-violet-950 dark:text-violet-200"><Eye aria-hidden="true" className="h-4 w-4" />Chi tiết</span>
          </button>
        </li>;
      })}</ul>}</FunctionalDocumentList>}
      {!items.length && <p className="mt-2 text-sm text-slate-500">Suite này chưa có Test Case trong đợt hiện tại.</p>}
    </div>}
    </div>}
    {!workspaceSuites.length && <p className="text-sm text-slate-500">Chưa có Test Suite trong phạm vi này.</p>}
    {preview && <SuiteCasePreview item={preview} suite={active} selected={selected.includes(previewId)} onClose={() => setPreviewId("")}
      onToggle={() => { selectCase(previewId, !selected.includes(previewId)); setPreviewId(""); }} />}
    {moving && <MoveCasesDialog cases={cases.filter((item) => selected.includes(String(item._id)))} suites={suites} initialDestination={destination}
      onClose={() => setMoving(false)} onMoved={(ids) => setSelected((current) => current.filter((id) => !ids.includes(id)))} />}
    <Dialog open={creating} onOpenChange={setCreating} title="Tạo Test Suite">
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (name.trim()) create.mutate(); }}>
        <label className="block text-sm font-semibold">Tên Test Suite<Input className="mt-1" value={name} onChange={(event) => setName(event.target.value)} maxLength={200} required /></label>
        <Button type="submit" disabled={!name.trim() || create.isPending}>Lưu Test Suite</Button>
      </form>
    </Dialog>
  </section>;
}
