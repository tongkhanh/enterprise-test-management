import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, CheckCircle2, ChevronLeft, ChevronRight, Code2, Copy, Download, ExternalLink, FileClock, Library, RefreshCcw, RotateCcw, Search, ShieldCheck, X, XCircle } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { automationLabApi, workspaceApi } from "@/api/client";
import { PageHeader } from "@/components/common/PageKit";
import { Badge, Button, Card, Input, Select } from "@/components/ui";
import ScriptStatus from "./ScriptStatus";

const statusTone = { Generated: "amber", Validated: "blue", Approved: "green", Rejected: "red" };
const statusLabel = { Generated: "Cần Validate", Validated: "Chờ duyệt", Approved: "Đã duyệt", Rejected: "Bị từ chối" };
const idOf = (value) => String(value?._id || value || "");
const familyOf = (script) => idOf(script.rootScript) || idOf(script);
const formatDate = (value) => value ? new Date(value).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" }) : "—";
const isStale = (script) => script?.sourceCaseUpdatedAt && script?.testCase?.updatedAt && new Date(script.sourceCaseUpdatedAt) < new Date(script.testCase.updatedAt);

const saveBlob = (response, filename) => {
  const url = URL.createObjectURL(response.data);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export default function TestScriptLibraryPage() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("All");
  const [engine, setEngine] = useState("All");
  const [visibility, setVisibility] = useState("Active");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selectedFamily, setSelectedFamily] = useState("");
  const [selectedRevision, setSelectedRevision] = useState("");
  const [code, setCode] = useState("");

  const projects = useQuery({ queryKey: ["projects"], queryFn: workspaceApi.projects });
  const projectId = params.get("project") || projects.data?.[0]?._id || "";
  const scripts = useQuery({
    queryKey: ["automation-script-library", projectId],
    queryFn: () => automationLabApi.scripts(projectId, { includeArchived: true }),
    enabled: Boolean(projectId),
  });

  const families = useMemo(() => {
    const grouped = new Map();
    for (const script of scripts.data || []) {
      const key = familyOf(script);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(script);
    }
    return [...grouped.entries()].map(([key, revisions]) => {
      revisions.sort((left, right) => (right.revision || 1) - (left.revision || 1) || new Date(right.createdAt) - new Date(left.createdAt));
      return { key, revisions, latest: revisions[0] };
    }).sort((left, right) => new Date(right.latest.updatedAt || right.latest.createdAt) - new Date(left.latest.updatedAt || left.latest.createdAt));
  }, [scripts.data]);

  const metrics = useMemo(() => ({
    total: families.filter((item) => !item.latest.archivedAt).length,
    approved: families.filter((item) => !item.latest.archivedAt && item.latest.status === "Approved").length,
    attention: families.filter((item) => !item.latest.archivedAt && ["Generated", "Rejected"].includes(item.latest.status)).length,
    archived: families.filter((item) => item.latest.archivedAt).length,
  }), [families]);
  const engines = [...new Set(families.map((item) => item.latest.engine))].sort();
  const filtered = families.filter(({ latest }) => {
    const term = query.trim().toLocaleLowerCase("vi");
    const visible = visibility === "All" || (visibility === "Archived" ? latest.archivedAt : !latest.archivedAt);
    return visible && (status === "All" || latest.status === status) && (engine === "All" || latest.engine === engine)
      && (!term || [latest.testCase?.testCaseId, latest.testCase?.title, latest.filename, latest.createdBy?.fullName].some((value) => String(value || "").toLocaleLowerCase("vi").includes(term)));
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const family = families.find((item) => item.key === selectedFamily);
  const selected = family?.revisions.find((item) => idOf(item) === selectedRevision) || family?.latest;

  useEffect(() => { if (selected) setCode(selected.code || ""); }, [selected?._id]);
  useEffect(() => { if (selectedFamily && !family) { setSelectedFamily(""); setSelectedRevision(""); } }, [family, selectedFamily]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["automation-script-library", projectId] }),
      queryClient.invalidateQueries({ queryKey: ["automation-scripts", projectId] }),
    ]);
  };
  const validate = useMutation({
    mutationFn: () => automationLabApi.validateScript(selected._id, { code }),
    onSuccess: async (value) => { toast.success(value.status === "Validated" ? "Script đã Validate thành công." : "Script còn lỗi cần hoàn thiện."); setSelectedRevision(idOf(value)); await refresh(); },
    onError: (error) => toast.error(error.message || "Không thể Validate script."),
  });
  const review = useMutation({
    mutationFn: ({ nextStatus, reviewNote = "" }) => automationLabApi.reviewScript(selected._id, { status: nextStatus, reviewNote }),
    onSuccess: async (value) => { toast.success(value.status === "Approved" ? "Script đã được duyệt." : "Script đã bị từ chối."); await refresh(); },
    onError: (error) => toast.error(error.message || "Không thể cập nhật phê duyệt."),
  });
  const archive = useMutation({
    mutationFn: (restore) => restore ? automationLabApi.restoreScript(selected._id) : automationLabApi.archiveScript(selected._id),
    onSuccess: async (_, restore) => { toast.success(restore ? "Đã khôi phục script và toàn bộ revision." : "Đã lưu trữ script và toàn bộ revision."); setSelectedFamily(""); setSelectedRevision(""); await refresh(); },
    onError: (error) => toast.error(error.message || "Không thể thay đổi trạng thái lưu trữ."),
  });

  const setProject = (value) => { const next = new URLSearchParams(params); value ? next.set("project", value) : next.delete("project"); setParams(next); setPage(1); setSelectedFamily(""); };
  const clearFilters = () => { setQuery(""); setStatus("All"); setEngine("All"); setVisibility("Active"); setPage(1); };
  const rejectSelected = () => {
    const note = window.prompt("Nhập lý do từ chối script:", selected?.reviewNote || "");
    if (note?.trim()) review.mutate({ nextStatus: "Rejected", reviewNote: note.trim() });
  };

  return <div className="space-y-5 pb-8">
    <Card className="border-violet-200 bg-violet-50 p-4 text-sm text-violet-900">“Phê duyệt” ghi nhận quyết định của QA. “Điều kiện chạy” cho biết revision hiện có thể chạy hay không. Nếu “Chưa đủ”, mở “Vì sao? Cần làm gì?” rồi bấm “Quản lý” để sửa script hoặc mở Automation Lab để sinh lại.</Card>
    <PageHeader eyebrow="Automation governance" title="Thư viện Test Script" description="Tra cứu, kiểm tra, phê duyệt và quản lý lịch sử các script đã sinh theo từng Test Case." actions={<Button asChild><Link to={`/automation?project=${projectId}`}><ExternalLink className="h-4 w-4" />Mở Automation Lab</Link></Button>} />

    <Card className="border-violet-200 bg-gradient-to-r from-violet-50 via-white to-sky-50 p-5 dark:border-violet-900 dark:from-violet-950/30 dark:via-slate-900 dark:to-sky-950/20">
      <div className="flex flex-wrap items-end justify-between gap-4"><div className="flex items-start gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-200"><Library className="h-5 w-5" /></span><div><h2 className="font-bold">Phạm vi thư viện</h2><p className="mt-1 text-xs text-slate-500">Mỗi Test Case/engine là một mục; các lần sinh và chỉnh sửa được giữ thành revision.</p></div></div><label className="w-full sm:w-80"><span className="mb-1 block text-xs font-semibold">Project</span><Select value={projectId} onChange={(event) => setProject(event.target.value)}><option value="">Chọn Project</option>{(projects.data || []).map((item) => <option key={item._id} value={item._id}>{item.key} · {item.name}</option>)}</Select></label></div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[["Script đang quản lý", metrics.total, Code2, "text-violet-600 bg-violet-100"], ["Đã duyệt", metrics.approved, ShieldCheck, "text-emerald-600 bg-emerald-100"], ["Cần xử lý", metrics.attention, FileClock, "text-amber-600 bg-amber-100"], ["Đã lưu trữ", metrics.archived, Archive, "text-slate-600 bg-slate-200"]].map(([label, value, Icon, tone]) => <div key={label} className="flex items-center gap-3 rounded-xl border border-white/80 bg-white/75 p-3 shadow-sm dark:border-slate-700 dark:bg-slate-900/70"><span className={`grid h-9 w-9 place-items-center rounded-lg ${tone}`}><Icon className="h-4 w-4" /></span><div><p className="text-xl font-bold">{value}</p><p className="text-xs text-slate-500">{label}</p></div></div>)}</div>
    </Card>

    {!projectId ? <Card className="p-10 text-center text-sm text-slate-500">Chọn Project để mở thư viện Test Script.</Card> : <Card className="overflow-hidden">
      <div className="border-b border-slate-200 p-4 dark:border-slate-800"><div className="grid gap-2 lg:grid-cols-[minmax(260px,1fr)_180px_180px_180px_auto]"><label className="relative"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><Input className="pl-9" value={query} placeholder="Tìm Test Case, file hoặc người tạo…" onChange={(event) => { setQuery(event.target.value); setPage(1); }} /></label><Select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="All">Tất cả trạng thái</option>{Object.keys(statusLabel).map((value) => <option key={value} value={value}>{statusLabel[value]}</option>)}</Select><Select value={engine} onChange={(event) => { setEngine(event.target.value); setPage(1); }}><option value="All">Tất cả engine</option>{engines.map((value) => <option key={value}>{value}</option>)}</Select><Select value={visibility} onChange={(event) => { setVisibility(event.target.value); setPage(1); }}><option value="Active">Đang quản lý</option><option value="Archived">Đã lưu trữ</option><option value="All">Tất cả</option></Select><Button variant="outline" onClick={clearFilters}>Xóa lọc</Button></div></div>
      <div className="hidden grid-cols-[minmax(0,1fr)_130px_130px_110px_170px_100px] gap-3 bg-slate-50 px-4 py-2.5 text-[11px] font-bold uppercase tracking-wide text-slate-400 dark:bg-slate-900 md:grid"><span>Test Case / file</span><span>Engine</span><span>Phê duyệt / Điều kiện chạy</span><span>Revision</span><span>Cập nhật</span><span></span></div>
      <div>{visible.map(({ key, latest, revisions }) => <div key={key} role="button" tabIndex={0} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); setSelectedFamily(key); setSelectedRevision(idOf(latest)); } }} onClick={(event) => { if (event.target.closest("details")) return; setSelectedFamily(key); setSelectedRevision(idOf(latest)); }} className="grid w-full gap-3 border-t border-slate-100 px-4 py-4 text-left transition hover:bg-violet-50/60 dark:border-slate-800 dark:hover:bg-violet-950/20 md:grid-cols-[minmax(0,1fr)_130px_130px_110px_170px_100px] md:items-center"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="truncate text-sm font-semibold">{latest.testCase?.testCaseId ? `${latest.testCase.testCaseId} · ` : ""}{latest.testCase?.title || "Test Case đã bị gỡ"}</p>{isStale(latest) && <Badge tone="amber">Test Case đã thay đổi</Badge>}{latest.archivedAt && <Badge tone="slate">Lưu trữ</Badge>}</div><p className="mt-1 truncate text-xs text-slate-500">{latest.filename} · {latest.createdBy?.fullName || "Không rõ người tạo"}</p></div><Badge tone="purple">{latest.engine}</Badge><ScriptStatus script={latest} /><span className="text-xs font-semibold">v{latest.revision || 1} <span className="font-normal text-slate-400">({revisions.length} bản)</span></span><span className="text-xs text-slate-500">{formatDate(latest.updatedAt || latest.createdAt)}</span><span className="text-right text-xs font-semibold text-violet-700">Quản lý</span></div>)}{!visible.length && <div className="p-12 text-center"><Code2 className="mx-auto h-9 w-9 text-slate-300" /><p className="mt-3 text-sm font-semibold">Không có script phù hợp</p><p className="mt-1 text-xs text-slate-500">Thử xóa bộ lọc hoặc sinh script trong Automation Lab.</p></div>}</div>
      {filtered.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-slate-50 px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-900"><span>Hiển thị {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filtered.length)} trong {filtered.length} script</span><div className="flex items-center gap-2"><Select className="h-8 w-28 text-xs" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}><option value="10">10 / trang</option><option value="20">20 / trang</option><option value="50">50 / trang</option></Select><Button size="sm" variant="outline" disabled={currentPage === 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft className="h-4 w-4" />Trước</Button><span className="font-semibold">{currentPage}/{totalPages}</span><Button size="sm" variant="outline" disabled={currentPage === totalPages} onClick={() => setPage((value) => Math.min(totalPages, value + 1))}>Sau<ChevronRight className="h-4 w-4" /></Button></div></div>}
    </Card>}

    {selected && <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/55 backdrop-blur-[2px]" role="dialog" aria-modal="true" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedFamily(""); }}><div className="flex h-full w-full max-w-6xl flex-col bg-white shadow-2xl dark:bg-slate-950"><header className="shrink-0 border-b border-slate-200 p-5 dark:border-slate-800"><div className="flex items-start justify-between gap-4"><div className="min-w-0"><div className="flex flex-wrap gap-2"><Badge tone="purple">{selected.engine}</Badge><ScriptStatus script={selected} /><Badge tone="blue">Revision {selected.revision || 1}</Badge>{selected.archivedAt && <Badge tone="slate">Đã lưu trữ</Badge>}{isStale(selected) && <Badge tone="amber">Cần sinh lại do Test Case thay đổi</Badge>}</div><h3 className="mt-3 truncate text-xl font-bold">{selected.testCase?.title || selected.filename}</h3><p className="mt-1 text-xs text-slate-500">{selected.filename} · tạo bởi {selected.createdBy?.fullName || "Không rõ"} lúc {formatDate(selected.createdAt)}</p></div><button type="button" onClick={() => setSelectedFamily("")} className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Đóng"><X className="h-5 w-5" /></button></div><div className="mt-4 flex flex-wrap gap-2"><Button size="sm" asChild><Link to={`/automation?project=${projectId}&testCase=${idOf(selected.testCase)}`}>Mở trong Automation Lab <ExternalLink className="h-4 w-4" /></Link></Button><Button size="sm" variant="outline" onClick={async () => { try { saveBlob(await automationLabApi.downloadScript(selected._id), selected.filename); } catch (error) { toast.error(error.message); } }}><Download className="h-4 w-4" />Tải file</Button><Button size="sm" variant="outline" onClick={() => { navigator.clipboard.writeText(code); toast.success("Đã sao chép script."); }}><Copy className="h-4 w-4" />Sao chép</Button>{selected.archivedAt ? <Button size="sm" variant="outline" disabled={archive.isPending} onClick={() => archive.mutate(true)}><RotateCcw className="h-4 w-4" />Khôi phục</Button> : <Button size="sm" variant="outline" disabled={archive.isPending} onClick={() => { if (window.confirm("Lưu trữ script này và toàn bộ revision? Script sẽ không còn được dùng cho Test Run mới.")) archive.mutate(false); }}><Archive className="h-4 w-4" />Lưu trữ</Button>}</div></header>
      <div className="grid min-h-0 flex-1 lg:grid-cols-[240px_minmax(0,1fr)]"><aside className="overflow-y-auto border-b border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/60 lg:border-b-0 lg:border-r"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Lịch sử revision</p><div className="mt-3 space-y-2">{family.revisions.map((revision) => <button key={revision._id} type="button" onClick={() => setSelectedRevision(idOf(revision))} className={`w-full rounded-lg border p-3 text-left transition ${idOf(revision) === idOf(selected) ? "border-violet-500 bg-violet-50 ring-1 ring-violet-300 dark:bg-violet-950/30" : "border-slate-200 bg-white hover:border-violet-300 dark:border-slate-700 dark:bg-slate-950"}`}><div className="flex items-center justify-between gap-2"><span className="text-sm font-bold">Revision {revision.revision || 1}</span><Badge tone={statusTone[revision.status] || "slate"}>{statusLabel[revision.status] || revision.status}</Badge></div><p className="mt-2 text-[11px] text-slate-500">{formatDate(revision.createdAt)}</p><p className="mt-1 truncate text-[11px] text-slate-400">{revision.createdBy?.fullName || "Không rõ người tạo"}</p></button>)}</div></aside>
      <main className="min-h-0 overflow-y-auto p-5"><div className="grid gap-3 sm:grid-cols-3"><div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900"><p className="text-[11px] font-bold uppercase text-slate-400">Environment sinh script</p><p className="mt-1 text-sm font-semibold">{selected.generationEnvironment?.name || "Không ghi nhận"}</p><p className="mt-1 truncate text-[11px] text-slate-500">{selected.runtimeUrl || selected.generationEnvironment?.targetUrl || "—"}</p></div><div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900"><p className="text-[11px] font-bold uppercase text-slate-400">Phê duyệt</p><p className="mt-1 text-sm font-semibold">{selected.approvedBy?.fullName || "Chưa duyệt"}</p><p className="mt-1 text-[11px] text-slate-500">{formatDate(selected.approvedAt)}</p></div><div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900"><p className="text-[11px] font-bold uppercase text-slate-400">Kết quả Validate</p><p className="mt-1 text-sm font-semibold">{selected.validation?.length ? `${selected.validation.length} vấn đề` : selected.status === "Validated" || selected.status === "Approved" ? "Không có lỗi" : "Chưa Validate"}</p><p className="mt-1 text-[11px] text-slate-500">{selected.reviewNote || "Không có ghi chú"}</p></div></div>
      {selected.validation?.length > 0 && <div className="mt-4 space-y-2">{selected.validation.map((issue, index) => <div key={`${issue.code}-${index}`} className={`rounded-lg border px-3 py-2 text-xs ${issue.level === "error" ? "border-red-200 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-700"}`}><strong>{issue.code || issue.level}</strong>{issue.stepNumber ? ` · Bước ${issue.stepNumber}` : ""}: {issue.message}</div>)}</div>}
      <div className="mt-4 overflow-hidden rounded-xl border border-slate-700 bg-[#111827]"><div className="flex items-center justify-between border-b border-slate-700 px-4 py-2 text-xs text-slate-300"><span>{selected.filename} · {selected.language}</span><span>Có thể chỉnh sửa rồi Validate để lưu</span></div><textarea value={code} onChange={(event) => setCode(event.target.value)} spellCheck="false" disabled={Boolean(selected.archivedAt)} className="min-h-[420px] w-full resize-y bg-[#111827] p-4 font-mono text-xs leading-6 text-slate-100 outline-none disabled:opacity-70" /></div>
      {!selected.archivedAt && <div className="sticky bottom-0 mt-4 flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-white/95 pt-4 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95"><Button variant="outline" disabled={validate.isPending} onClick={() => validate.mutate()}><RefreshCcw className="h-4 w-4" />{validate.isPending ? "Đang Validate…" : "Lưu & Validate"}</Button><Button variant="outline" disabled={review.isPending} onClick={rejectSelected}><XCircle className="h-4 w-4" />Từ chối</Button><Button disabled={selected.status !== "Validated" || review.isPending} onClick={() => review.mutate({ nextStatus: "Approved" })}><CheckCircle2 className="h-4 w-4" />Duyệt script</Button></div>}</main></div></div></div>}
  </div>;
}
