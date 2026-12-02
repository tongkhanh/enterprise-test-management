import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, ChevronRight, ClipboardCheck, FolderClosed, ListPlus, ListMinus } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { boardApi } from "@/api/client";
import { Badge, Button, Dialog } from "@/components/ui";

function SuitePreview({ suite, onViewCases }) {
  const changes = [
    { label: suite.revision ? "Thêm vào Board" : "Test Case đưa lên Board", cases: suite.added, Icon: ListPlus, tone: "border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100" },
    { label: "Rút khỏi danh sách bàn giao", cases: suite.removed, removed: true, Icon: ListMinus, tone: "border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100" },
  ];
  return <article className="min-w-0 space-y-3 rounded-xl border border-indigo-200 bg-indigo-50 p-4 dark:border-indigo-900 dark:bg-indigo-950/35">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <h3 className="flex min-w-0 items-start gap-2 text-base font-bold text-indigo-950 dark:text-indigo-100">
        <FolderClosed aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-300" />
        <span className="break-words">{suite.name}</span>
      </h3>
      <span className="rounded-full bg-indigo-200/65 px-2.5 py-1 text-xs font-bold text-indigo-900 dark:bg-indigo-900 dark:text-indigo-100">{suite.revision ? "Cập nhật Suite" : "Bàn giao mới"}</span>
    </div>
    <div className="space-y-1 break-words text-sm text-slate-700 dark:text-slate-200">
      <p className="font-bold text-emerald-800 dark:text-emerald-300">{suite.cases.length} Test Case đã duyệt</p>
      <p><strong>Test Plan</strong> · {suite.planName}</p>
      {suite.previousPlanName && suite.previousPlanName !== suite.planName && <p>Test Plan trước đó · {suite.previousPlanName}</p>}
    </div>
    {changes.filter(({ cases }) => cases.length > 0).map(({ label, cases, removed, Icon, tone }) => (
          <button key={label} type="button" aria-label={`${label} · ${suite.name} · ${cases.length} case`}
            onClick={(event) => onViewCases({ suite, label, cases, removed }, event.currentTarget)}
            className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-sm font-semibold hover:border-current focus-visible:outline-2 focus-visible:outline-violet-600 ${tone}`}>
            <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">{label}</span>
            <span className="tabular-nums">{cases.length}</span>
            <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0" />
          </button>
      ))}
  </article>;
}

function SuiteCaseList({ detail, onBack }) {
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const { suite, label, cases, removed } = detail;
  return <section aria-labelledby="handoff-case-list-heading" className="min-h-0 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
    <Button type="button" variant="outline" size="sm" onClick={onBack}><ArrowLeft aria-hidden="true" className="h-4 w-4" />Về danh sách Suite</Button>
    <header className="my-3 rounded-xl border border-indigo-200 bg-indigo-100 p-4 dark:border-indigo-900 dark:bg-indigo-950/60">
      <h3 id="handoff-case-list-heading" ref={heading} tabIndex={-1} className="break-words text-lg font-bold text-indigo-950 dark:text-indigo-100">{suite.name}</h3>
      <p className={`mt-1 text-sm font-semibold ${removed ? "text-amber-800 dark:text-amber-300" : "text-emerald-800 dark:text-emerald-300"}`}>{label} · {cases.length} case</p>
    </header>
    <ul className="space-y-2">
      {cases.map((item) => <li key={item.id} className="flex min-w-0 flex-wrap items-start gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-3 even:bg-sky-50 dark:border-indigo-900 dark:bg-indigo-950/45 dark:even:bg-sky-950/35 sm:flex-nowrap">
        {item.code && <span className="max-w-full break-words rounded-md bg-violet-200/75 px-2 py-1 text-sm font-bold text-violet-950 dark:bg-violet-900 dark:text-violet-100">{item.code}</span>}
        <span className="min-w-0 flex-1 basis-48 break-words text-base font-semibold leading-6 text-indigo-950 dark:text-indigo-100">{item.title || "Chưa có tên Test Case"}</span>
      </li>)}
    </ul>
  </section>;
}

export default function SuiteHandoffPanel({ project, profile, onOrganize }) {
  const [checked, setChecked] = useState([]);
  const [preview, setPreview] = useState([]);
  const [detail, setDetail] = useState(null);
  const detailButton = useRef(null);
  const closePreview = () => { setDetail(null); setPreview([]); };
  const [failures, setFailures] = useState([]);
  const client = useQueryClient();
  const queryKey = ["suite-handoffs", profile];
  const handoffs = useQuery({ queryKey, queryFn: () => boardApi.suiteHandoffs(profile), enabled: Boolean(profile) });
  const ready = (handoffs.data || []).filter((suite) => suite.cases.length > 0 && (!suite.revision || suite.changed));
  const selected = ready.filter((suite) => checked.includes(suite.suiteId));
  const allChecked = ready.length > 0 && selected.length === ready.length;
  const previewCaseCount = preview.reduce((total, suite) => total + suite.cases.length, 0);
  const backlogUrl = "/board?" + new URLSearchParams({ project, cycle: "backlog" });
  const boardUrl = (suiteId) => "/board?" + new URLSearchParams({ project, cycle: "all", suite: `${profile}:${suiteId}` });
  const publish = useMutation({
    mutationFn: async (suites) => {
      const completed = [];
      const failed = [];
      for (const suite of suites) {
        try {
          await boardApi.publishSuite(profile, suite.suiteId, suite.token);
          completed.push(suite.suiteId);
        } catch (error) {
          failed.push({ id: suite.suiteId, name: suite.name, message: error.message });
        }
      }
      return { completed, failed };
    },
    onSuccess: async ({ completed, failed }) => {
      await Promise.all([queryKey, ["kanban-board"], ["cycle-planning-source"]].map((key) => client.invalidateQueries({ queryKey: key })));
      setChecked((current) => current.filter((id) => !completed.includes(id)));
      setFailures(failed);
      closePreview();
      if (completed.length) toast.success(`Đã xử lý bàn giao ${completed.length} Suite lên Test Board.`);
      if (failed.length) toast.error(`${failed.length} Suite chưa bàn giao được.`);
    },
  });
  return <section className="mt-5 rounded-xl border border-violet-200 bg-violet-50 p-4 dark:border-violet-900 dark:bg-violet-950/30">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="text-base font-bold text-violet-950 dark:text-violet-100">Bàn giao Test Suite</h3><p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Chọn một hoặc nhiều Suite để bàn giao. Mỗi Suite có thẻ riêng trên Test Board.</p></div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={onOrganize}>Tổ chức Test Suite</Button>
        <Button asChild><Link to={backlogUrl}>Mở Backlog trên Test Board <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link></Button>
      </div>
    </div>
    {failures.length > 0 && <div role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
      <p className="font-semibold">Suite cần kiểm tra trước khi bàn giao lại</p>
      <ul className="mt-1 list-disc pl-5">{failures.map((suite) => <li key={suite.id}>{suite.name} · {suite.message}</li>)}</ul>
    </div>}
    {ready.length > 0 && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-violet-100 p-3 dark:bg-violet-950/60">
      <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={allChecked} disabled={publish.isPending} className="accent-violet-700"
        onChange={() => setChecked(allChecked ? [] : ready.map((suite) => suite.suiteId))} />Chọn tất cả Suite sẵn sàng ({ready.length})</label>
      <Button disabled={!selected.length || publish.isPending} onClick={() => setPreview(selected)}>Bàn giao Suite đã chọn ({selected.length})</Button>
    </div>}
    {handoffs.isPending ? <p className="mt-3 text-sm">Đang tải danh sách Suite…</p>
      : handoffs.isError ? <p role="alert" className="mt-3 text-sm text-rose-700 dark:text-rose-300">{handoffs.error.message}</p>
      : !handoffs.data.length ? <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">Chưa có Suite với Test Case đã duyệt thuộc Test Plan của đợt.</p>
      : <ul className="mt-3 divide-y divide-violet-200 rounded-lg border border-violet-200 dark:divide-violet-900 dark:border-violet-900">
        {handoffs.data.map((suite) => <li key={suite.suiteId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-3">
          <div className="flex min-w-0 items-start gap-3">
            {suite.cases.length > 0 && (!suite.revision || suite.changed) && <input type="checkbox" aria-label={`Chọn Suite ${suite.name}`} checked={checked.includes(suite.suiteId)} disabled={publish.isPending}
              className="mt-1 h-4 w-4 shrink-0 accent-violet-700" onChange={(event) => {
                const isChecked = event.target.checked;
                setChecked((current) => isChecked ? [...current, suite.suiteId] : current.filter((id) => id !== suite.suiteId));
              }} />}
            <div className="min-w-0"><p className="flex items-center gap-2 break-words font-semibold"><FolderClosed aria-hidden="true" className="h-4 w-4 shrink-0 text-violet-600" />{suite.name}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">{suite.cases.length} case đã duyệt · {suite.planName}
              {suite.revision > 0 && <Badge tone={suite.changed ? "amber" : suite.cases.length ? "green" : "slate"}>{suite.changed ? "Có thay đổi" : suite.cases.length ? "Đã bàn giao" : "Đã rút hết case"}</Badge>}
            </div>
          </div></div>
          <div className="flex flex-wrap gap-2">
            {suite.revision > 0 && (suite.cases.length > 0 || suite.changed) && <Button size="sm" variant="outline" asChild><Link to={boardUrl(suite.suiteId)}>Mở thẻ Suite <ArrowRight className="h-4 w-4" /></Link></Button>}
            {(!suite.revision || suite.changed) && <Button size="sm" variant="outline" disabled={publish.isPending} onClick={() => setPreview([suite])}>{suite.revision ? "Xem thay đổi" : "Đưa Suite lên Test Board"}</Button>}
          </div>
        </li>)}
      </ul>}
    <Dialog open={preview.length > 0} onOpenChange={(open) => { if (!open && !publish.isPending) closePreview(); }}
      title={preview.length > 1 ? `Xác nhận bàn giao ${preview.length} Suite` : preview[0]?.revision ? "Xác nhận cập nhật Suite" : "Xác nhận bàn giao Suite"}
      description="Kiểm tra danh sách Test Case và Test Plan của từng Suite trước khi đưa lên Board."
      className="document-workflow-dialog flex max-h-[94dvh] max-w-6xl flex-col overflow-hidden bg-slate-100 p-0 dark:bg-slate-950 sm:max-h-[90dvh]"
      headerClassName="shrink-0 border-b border-violet-200 bg-violet-100 px-4 py-4 pr-14 text-violet-950 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-100 sm:px-6 sm:py-5 sm:pr-16 [&_h2]:text-xl sm:[&_h2]:text-2xl"
      descriptionClassName="text-sm leading-5 text-violet-900 dark:text-violet-200 sm:text-base"
      bodyClassName="mt-0 flex min-h-0 flex-1 flex-col">
      {preview.length > 0 && <>
        <div hidden={Boolean(detail)} className="min-h-0 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          <div className="mb-4 flex flex-wrap gap-2">
            <p className="flex items-center gap-2 rounded-lg bg-violet-200/65 px-3 py-2 text-sm font-semibold text-violet-950 dark:bg-violet-900/70 dark:text-violet-100"><FolderClosed aria-hidden="true" className="h-5 w-5" /><strong className="text-lg tabular-nums">{preview.length}</strong> Suite đã chọn</p>
            <p className="flex items-center gap-2 rounded-lg bg-emerald-100 px-3 py-2 text-sm font-semibold text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100"><ClipboardCheck aria-hidden="true" className="h-5 w-5" /><strong className="text-lg tabular-nums">{previewCaseCount}</strong> Test Case đã duyệt</p>
          </div>
          <div className="grid items-start gap-3 md:grid-cols-2">{preview.map((suite) => <SuitePreview key={suite.suiteId} suite={suite}
            onViewCases={(value, button) => { detailButton.current = button; setDetail(value); }} />)}</div>
        </div>
        {detail && <SuiteCaseList detail={detail} onBack={() => { setDetail(null); requestAnimationFrame(() => detailButton.current?.focus({ preventScroll: true })); }} />}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-violet-200 bg-violet-100 px-4 py-3 dark:border-violet-900 dark:bg-violet-950 sm:px-6">
          {preview.some((suite) => suite.revision > 0) && <p className="mr-auto text-sm text-violet-950 dark:text-violet-100">Các Test Run đã tạo giữ nguyên danh sách case và kết quả.</p>}
          <Button variant="outline" disabled={publish.isPending} onClick={closePreview}>Hủy</Button>
          <Button size="lg" disabled={publish.isPending} onClick={() => publish.mutate(preview)}>{publish.isPending ? "Đang bàn giao…" : "Xác nhận bàn giao"}</Button>
        </div>
      </>}
    </Dialog>
  </section>;
}
