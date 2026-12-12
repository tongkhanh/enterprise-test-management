import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ArrowUpRight, Bot, ChevronDown, ClipboardCheck, GripVertical, ListChecks, Paperclip, Play, Server, Upload } from "lucide-react";
import { automationLabApi, bugApi, executionApi } from "@/api/client";
import { Badge, Button, Input, Select, Textarea } from "@/components/ui";
import RemoteManualBrowser from "./RemoteManualBrowser";
import AutomationLiveView from "./AutomationLiveView";
import { groupScriptRevisions, scriptMatchesCase, scriptMatchesEnvironment } from "@/features/automation/scriptSelection";
import ExecutionTriage from "./ExecutionTriage";

const activeStatuses = new Set(["Queued", "Preparing", "Running", "Collecting"]);
const minManualSplit = 30;
const maxManualSplit = 65;
const qaResultTone = {
  NotRun: "border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200",
  Passed: "border-emerald-300 bg-emerald-100 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100",
  Failed: "border-rose-300 bg-rose-100 text-rose-950 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100",
  Blocked: "border-amber-300 bg-amber-100 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100",
  Skipped: "border-indigo-200 bg-indigo-100 text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-100",
};

function ExecutionCase({ execution, scripts, jobs, project, profile, run, refresh, onBindEnvironment, reviewOnly }) {
  const mode = execution.executionMode || run.executionMode || (execution.automationRun ? "Automation" : "Manual");
  const [manualOpen, setManualOpen] = useState(false);
  const [automationOpen, setAutomationOpen] = useState(false);
  const [automationWindow, setAutomationWindow] = useState(null);
  const automationWindowRef = useRef(null);
  const [split, setSplit] = useState(40);
  const qaPanelId = useId();
  const splitDrag = useRef(null);
  const resizeManualPanels = (value) => setSplit(Math.min(maxManualSplit, Math.max(minManualSplit, Math.round(value))));
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (!manualOpen && !automationOpen) return;
    const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [manualOpen, automationOpen]);
  useEffect(() => () => {
    if (automationWindowRef.current && !automationWindowRef.current.closed) automationWindowRef.current.close();
  }, []);
  const [script, setScript] = useState("");
  const [verdict, setVerdict] = useState("");
  const [durationEdit, setDuration] = useState(null);
  const [files, setFiles] = useState([]);
  const [stepResults, setStepResults] = useState(() => (execution.testCase?.testSteps || []).map((step, index) => execution.stepResults?.find((row) => row.stepNumber === (step.stepNumber || index + 1)) || { stepNumber: step.stepNumber || index + 1, status: "NotRun", actualResult: "", note: "" }));
  const [noteEdit, setNote] = useState(null);
  const note = noteEdit ?? execution.actualResult ?? "";
  const [showBug, setShowBug] = useState(false);
  const [bug, setBug] = useState({ title: "", description: "", stepsToReproduce: "", expectedResult: "", actualResult: "", anomalyType: "ProductBug", severity: "Major", priority: "Medium", jiraRequested: false });
  const testCase = execution.testCase;
  const runner = execution.automationRun;
  const runnerActive = activeStatuses.has(runner?.status);
  const runnerResult = jobs.find((job) => job._id === runner?.result);
  const duration = durationEdit ?? execution.duration ?? 0;
  const qaConfirmed = Boolean(execution.qaReviewedAt && execution.qaVerdict === execution.result && String(execution.qaAutomationRun || '') === String(runner?._id || ''));
  const evidence = Object.values(runnerResult?.artifacts || {}).flat().filter((item) => item?.url?.startsWith("/api/v1/execution-artifacts/"));
  const scriptGroups = groupScriptRevisions(scripts);
  const engineOptions = [...new Set(scripts.filter((item) => item.testCase === testCase?._id).map((item) => item.engine))];
  const eligibleScripts = engineOptions.flatMap((engine) => scriptGroups.get(`${testCase?._id}:${engine}`)?.approved || [])
    .filter((item) => scriptMatchesCase(item, testCase) && scriptMatchesEnvironment(item, execution.runtimeUrl));
  const boundScript = execution.automationScript?._id || execution.automationScript;
  const boundEngine = scripts.find((item) => item._id === boundScript)?.engine;
  const selectedScript = eligibleScripts.find((item) => item._id === script)?._id || eligibleScripts.find((item) => item.engine === boundEngine)?._id || eligibleScripts[0]?._id || "";
  const planReady = run.testPlan?.kind !== "ExecutionPlan" || run.testPlan.approvalStatus === "Approved";
  const isManual = mode === "Manual";
  const checkedSteps = stepResults.filter((step) => step.status && step.status !== "NotRun").length;
  const stepCount = testCase?.testSteps?.length || 0;
  const nextStepIndex = stepResults.findIndex((step) => !step.status || step.status === "NotRun");
  const qaVerdict = verdict || execution.result || "NotRun";
  const generatedData = (testCase?.testSteps || []).some((step) => step.testData)
    ? []
    : Object.entries(testCase?.generatedTestData || {});
  const params = new URLSearchParams({ project, run: run._id, testCase: testCase?._id || "" });
  if (profile) params.set("returnProfile", profile);
  if (execution.environmentId) params.set("environment", execution.environmentId);
  const preflight = useQuery({ queryKey: ['automation-preflight', execution._id, selectedScript, runner?.status, runner?.attempt], queryFn: () => executionApi.automationPreflight(execution._id, { scriptId: selectedScript || undefined }), enabled: mode === 'Automation', refetchOnWindowFocus: true });

  const save = useMutation({
    mutationFn: () => executionApi.recordExecution(execution._id, { result: verdict || execution.result, actualResult: note.trim(), duration: Number(duration), stepResults }),
    onSuccess: () => { setVerdict(""); refresh(); toast.success("Đã lưu kết quả QA"); },
    onError: (error) => toast.error(error.message),
  });
  const uploadEvidence = useMutation({
    mutationFn: () => executionApi.uploadExecutionEvidence(execution._id, files),
    onSuccess: () => { setFiles([]); refresh(); toast.success("Đã gắn evidence vào lần thực thi"); },
    onError: (error) => toast.error(error.message),
  });
  const start = useMutation({
    mutationFn: () => executionApi.executeScript(execution._id, { scriptId: selectedScript }),
    onSuccess: () => { if (!automationWindowRef.current || automationWindowRef.current.closed) setAutomationOpen(true); preflight.refetch(); refresh(); toast.success("Đã xếp hàng script được duyệt"); },
    onError: (error) => toast.error(error.message),
  });

  const openAutomationWindow = () => {
    if (automationWindowRef.current && !automationWindowRef.current.closed) {
      automationWindowRef.current.focus();
      return automationWindowRef.current;
    }
    const popup = window.open('', `etms-automation-${execution._id}`, 'popup=yes,width=1440,height=900,resizable=yes,scrollbars=no');
    if (!popup) return null;
    popup.document.title = `Automation · ${testCase?.title || 'Test Case'}`;
    popup.document.documentElement.className = document.documentElement.className;
    popup.document.body.className = 'm-0 h-screen overflow-hidden bg-slate-950';
    popup.document.body.innerHTML = '<div class="grid h-screen place-items-center bg-slate-950 text-sm text-slate-200">Đang khởi tạo trình duyệt Automation…</div>';
    document.querySelectorAll('link[rel="stylesheet"], style').forEach((node) => popup.document.head.appendChild(node.cloneNode(true)));
    popup.document.body.innerHTML = '';
    const closed = () => { automationWindowRef.current = null; setAutomationWindow(null); };
    popup.addEventListener('beforeunload', closed, { once: true });
    automationWindowRef.current = popup;
    setAutomationWindow(popup);
    return popup;
  };
  const logBug = useMutation({
    mutationFn: () => bugApi.create({ ...bug, title: bug.title.trim(), description: bug.description.trim(), project, testExecution: execution._id, approvalStatus: "PendingApproval", environment: bug.environment || execution.runtimeUrl || "", attachments: bug.attachments || (execution.evidence || []).map((url) => ({ fileName: decodeURIComponent(url.split('/').at(-1)), fileUrl: url, fileType: "Evidence" })) }),
    onSuccess: () => { setShowBug(false); setBug({ title: "", description: "", stepsToReproduce: "", expectedResult: "", actualResult: "", anomalyType: "ProductBug", severity: "Major", priority: "Medium", jiraRequested: false }); refresh(); toast.success("Đã tạo Bug nháp để triage và phê duyệt"); },
    onError: (error) => toast.error(error.message),
  });

  const prepareBug = useMutation({ mutationFn: () => executionApi.bugDraft(execution._id), onSuccess: (draft) => { setBug({ ...draft, jiraRequested: false }); setShowBug(true); }, onError: (error) => toast.error(error.message) });

  async function download(item) {
    try {
      const { data } = await automationLabApi.downloadEvidence(item.url);
      const url = URL.createObjectURL(data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = item.name.split("/").at(-1);
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast.error(error.message);
    }
  }

  const card = (
    <section className="min-w-0 space-y-5 p-4 sm:p-6">
      <header className={`flex flex-wrap items-center justify-between gap-3 ${isManual ? "rounded-xl border border-indigo-200 bg-indigo-100/80 p-3 text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-100" : "border-b border-slate-200 pb-4 dark:border-slate-700"}`}>
        <div>
          <p className="text-sm font-semibold text-indigo-800 dark:text-indigo-200">{testCase?.testCaseId || (testCase?._id ? `TC-${testCase._id.slice(-6).toUpperCase()}` : "Test Case")}{!manualOpen && ` · ${mode}`}</p>
          {!manualOpen && <h3 className="mt-1 text-xl font-bold tracking-tight text-slate-950 dark:text-white">{testCase?.title || "Test Case"}</h3>}
        </div>
        <div className="flex flex-wrap items-center gap-2"><Badge className={`border ${qaResultTone[execution.result] || qaResultTone.NotRun}`}>{!execution.result || execution.result === "NotRun" ? "Chưa chạy" : execution.result}</Badge>{(qaConfirmed || (execution.result && execution.result !== "NotRun")) && <Badge tone={qaConfirmed ? "purple" : "amber"}>{qaConfirmed ? `QA: ${execution.qaVerdict}` : "Chờ xác nhận QA"}</Badge>}</div>
      </header>
      {isManual ? (
        <div className="space-y-2">
          {!reviewOnly && !manualOpen && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-300 bg-violet-100/80 p-4 dark:border-violet-800 dark:bg-violet-950/55">
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-violet-200 text-violet-950 dark:bg-violet-900 dark:text-violet-100"><Server aria-hidden="true" className="h-4 w-4" /></span>
                <div className="min-w-0">
                  <p className="font-bold text-violet-950 dark:text-violet-100">Website kiểm thử</p>
                  <p className="mt-1 break-all text-sm text-indigo-900 dark:text-indigo-200">{execution.runtimeUrl || "Chưa gắn môi trường"}</p>
                  {!planReady && <p className="mt-1 text-sm font-semibold text-amber-900 dark:text-amber-300">Execution Plan đang chờ duyệt.</p>}
                </div>
              </div>
              {execution.runtimeUrl ? (
                <Button type="button" size="lg" disabled={!planReady} onClick={() => setManualOpen(true)}>
                  <Play aria-hidden="true" className="h-4 w-4 fill-current" /> Bắt đầu Manual Test
                </Button>
              ) : onBindEnvironment && (
                <Button type="button" onClick={onBindEnvironment}>Gắn môi trường chạy</Button>
              )}
            </div>
          )}
          {generatedData.length > 0 && (
            <details className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950/60 dark:text-sky-100">
              <summary className="cursor-pointer font-semibold">Dữ liệu kiểm thử</summary>
              <dl className="mt-2 space-y-2">
                {generatedData.map(([name, value]) => (
                  <div key={name} className="break-words">
                    <dt className="font-medium">{name}</dt>
                    <dd className="text-slate-600 dark:text-slate-300">{value && typeof value === "object" ? JSON.stringify(value) : String(value ?? "")}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
          {stepCount > 0 && (
            <section aria-label="Các bước kiểm thử" className="space-y-3">
              <div className="rounded-xl border border-indigo-200 bg-indigo-100/80 px-3 py-2.5 text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="flex items-center gap-2 text-sm font-bold"><ListChecks aria-hidden="true" className="h-4 w-4" />Các bước kiểm thử</h4>
                  <span className="text-sm font-semibold tabular-nums">{checkedSteps}/{stepCount} đã kiểm</span>
                </div>
                <progress aria-label="Tiến độ kiểm thử các bước" className="mt-2 block h-1.5 w-full overflow-hidden rounded-full accent-violet-700 [&::-webkit-progress-bar]:bg-indigo-200 [&::-webkit-progress-value]:bg-violet-700 dark:accent-violet-400 dark:[&::-webkit-progress-bar]:bg-indigo-900 dark:[&::-webkit-progress-value]:bg-violet-400" value={checkedSteps} max={stepCount} />
              </div>
              <ol className="space-y-2">
                {testCase.testSteps.map((step, index) => {
                  const stepNumber = step.stepNumber || index + 1;
                  const row = stepResults[index];
                  const stepTone = qaResultTone[row?.status] || qaResultTone.NotRun;
                  const isNext = index === nextStepIndex;
                  return (
                    <li key={index} className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 rounded-xl border p-3 ${isNext ? "border-violet-400 bg-violet-50 dark:border-violet-600 dark:bg-violet-950/45" : "border-indigo-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-900"}`}>
                      <span className={`grid h-7 w-7 place-items-center rounded-lg text-xs font-bold ${isNext ? "bg-violet-700 text-white dark:bg-violet-400 dark:text-slate-950" : "bg-indigo-100 text-indigo-950 dark:bg-indigo-900 dark:text-indigo-100"}`}>{stepNumber}</span>
                      <div className={`grid min-w-0 gap-3 ${manualOpen ? "" : "xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"}`}>
                        <div className="min-w-0 break-words text-sm">
                          <p className="font-bold text-indigo-950 dark:text-indigo-50">{step.action}</p>
                          {isNext && <span className="mt-1 inline-block text-xs font-semibold text-violet-800 dark:text-violet-200">Bước tiếp theo</span>}
                          {step.testData && <p className="mt-1 text-slate-600 dark:text-slate-300">Dữ liệu: {step.testData}</p>}
                          {step.expectedResult && <div className="mt-2 rounded-md border-l-2 border-emerald-500 bg-emerald-50 px-2.5 py-1.5 text-emerald-950 dark:bg-emerald-950/60 dark:text-emerald-100"><p className="text-xs font-bold">Kết quả mong đợi</p><p className="mt-0.5">{step.expectedResult}</p></div>}
                        </div>
                        <div className="grid grid-cols-[minmax(0,1fr)_minmax(5.75rem,7.5rem)] items-start gap-2">
                          <label className="min-w-0 text-xs font-semibold text-indigo-950 dark:text-indigo-100">
                            Kết quả thực tế
                            <Textarea className="mt-1 min-h-12 border-indigo-200 bg-indigo-50 py-2 dark:border-indigo-800 dark:bg-slate-950" placeholder="Ghi điều bạn quan sát được" aria-label={`Actual result bước ${index + 1}`} value={row?.actualResult || ""} onChange={(event) => setStepResults((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, actualResult: event.target.value } : item))} />
                          </label>
                          <label className="min-w-0 text-xs font-semibold text-indigo-950 dark:text-indigo-100">
                            Trạng thái
                            <Select className={`mt-1 px-2 font-semibold ${stepTone}`} aria-label={`Kết quả bước ${index + 1}`} value={row?.status || "NotRun"} onChange={(event) => setStepResults((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, status: event.target.value } : item))}>
                            <option value="NotRun">Chưa kiểm</option>
                            <option value="Passed">Pass</option>
                            <option value="Failed">Fail</option>
                            <option value="Blocked">Blocked</option>
                            <option value="Skipped">Skipped</option>
                            </Select>
                          </label>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
        </div>
      ) : !reviewOnly ? (
        <div className="space-y-2">
          <Button asChild variant="outline"><Link to={`/automation?${params}`}>Sinh / chỉnh script trong Automation Lab</Link></Button>
          {!!testCase?.testSteps?.length && <details className="rounded border p-3 text-sm"><summary>Các bước Test Case / Expected result</summary><ol className="mt-2 list-inside list-decimal space-y-2">{testCase.testSteps.map((step, index) => <li key={index}>{step.action}<p className="text-xs text-slate-500">Expected: {step.expectedResult}</p></li>)}</ol></details>}
          <div aria-label="Automation readiness" className="rounded border p-3 text-sm"><strong>{preflight.isPending ? 'Đang kiểm tra readiness…' : preflight.data?.ready ? 'Sẵn sàng Automation' : 'Cần chuẩn bị trước khi chạy'}</strong>{preflight.isError && <p className="text-red-600">{preflight.error.message}</p>}<ul className="mt-2 space-y-1">{preflight.data?.checks.map((item) => <li key={item.name} className={item.ready ? 'text-emerald-700' : 'text-amber-700'}>{item.ready ? '✓' : '○'} {item.name}{!item.ready && ` · ${item.detail}`}</li>)}</ul><Button size="sm" variant="ghost" onClick={() => preflight.refetch()}>Kiểm tra lại</Button></div>
          <label className="block">
            <span className="label">Script đã duyệt</span>
            <Select value={selectedScript} onChange={(event) => setScript(event.target.value)}>
              {!eligibleScripts.length && <option value="">Chưa có script phù hợp</option>}
              {eligibleScripts.map((item) => <option key={item._id} value={item._id}>{item.engine} · revision {item.revision || 1} · {item.filename}</option>)}
            </Select>
          </label>
          {!planReady && <p className="text-sm text-amber-700">QA Manager cần duyệt Execution Plan trước khi chạy.</p>}
          {!execution.environmentId && <p className="text-sm text-amber-700">Hãy gắn Test Environment Ready cho Automation.</p>}
          <Button disabled={!selectedScript || !execution.environmentId || !planReady || !preflight.data?.ready || runnerActive || start.isPending} onClick={() => { const popup = openAutomationWindow(); if (!popup) toast.error('Trình duyệt đã chặn cửa sổ Automation. Hãy cho phép pop-up cho localhost rồi thử lại.'); start.mutate(); }}>{runner ? 'Retest và mở cửa sổ browser' : 'Chạy script và mở browser'}</Button>
          {runner && <Button variant="outline" onClick={() => setAutomationOpen(true)}>Theo dõi runner & lịch sử</Button>}
        </div>
      ) : null}
      {runner && <div className="space-y-1 rounded-md border p-3 text-sm">
        <p>Kết quả runner · {runner.engine} · <strong>{runner.status}</strong></p>
        {runner.error && <p className="text-red-600">{runner.error}</p>}
        {evidence.map((item) => <Button key={item.url} size="sm" variant="ghost" onClick={() => download(item)}>{item.name}</Button>)}
      </div>}
      <details className="group overflow-hidden rounded-2xl border border-sky-200 bg-sky-50/80 dark:border-sky-900 dark:bg-sky-950/40">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 bg-sky-100/80 px-4 py-3 text-sky-950 dark:bg-sky-950 dark:text-sky-100 [&::-webkit-details-marker]:hidden">
          <Paperclip aria-hidden="true" className="h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" />
          <span className="font-bold">Bằng chứng kiểm thử</span>
          <Badge tone="blue">{execution.evidence?.length ? `${execution.evidence.length} tệp đã đính kèm` : "Chưa có tệp"}</Badge>
          <ChevronDown aria-hidden="true" className="ml-auto h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-sky-300 bg-sky-100/45 p-3 dark:border-sky-800 dark:bg-sky-950/60">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg text-sky-950 focus-within:ring-2 focus-within:ring-sky-600 dark:text-sky-100">
              <input className="sr-only" aria-label="Chọn tệp bằng chứng" type="file" multiple accept="image/*,video/mp4,video/webm,.txt,.log,.json,.xml,.har,.zip,.pdf" onChange={(event) => {
                setFiles(Array.from(event.target.files || []));
                event.target.value = '';
              }} />
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-sky-200/80 text-sky-900 dark:bg-sky-900 dark:text-sky-100"><Upload aria-hidden="true" className="h-4 w-4" /></span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{files.length ? `${files.length} tệp đã chọn · Đổi tệp` : 'Chọn tệp bằng chứng'}</span>
                <span className="block text-xs text-sky-900 dark:text-sky-200">Ảnh, video, log, HAR, ZIP hoặc PDF · Tối đa 5 tệp mỗi lượt, 25 MB mỗi tệp</span>
              </span>
            </label>
            <Button type="button" size="sm" variant="outline" className="border-sky-300 bg-sky-50 text-sky-950 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100" disabled={!files.length || uploadEvidence.isPending} onClick={() => uploadEvidence.mutate()}>{uploadEvidence.isPending ? 'Đang tải…' : 'Tải lên'}</Button>
          </div>
          {files.length > 0 && <ul aria-label="Tệp chờ tải lên" className="flex flex-wrap gap-1.5">{files.map((file, index) => <li key={index} className="max-w-full break-all rounded-lg bg-sky-100 px-2.5 py-1 text-xs text-sky-950 dark:bg-sky-900 dark:text-sky-100">{file.name}</li>)}</ul>}
          {!!execution.evidence?.length && <div className="flex flex-wrap gap-2">{execution.evidence.map((url) => <Button key={url} size="sm" variant="outline" className="max-w-full gap-1 text-left dark:border-sky-800" onClick={() => download({ url, name: decodeURIComponent(url.split('/').at(-1)) })}><Paperclip aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{decodeURIComponent(url.split('/').at(-1)).replace(/^\d+-[a-z0-9]+-/, '')}</span></Button>)}</div>}
        </div>
      </details>
      <form aria-label="Kết quả Test Case" className="overflow-hidden rounded-2xl border border-indigo-200 bg-indigo-50/70 text-indigo-950 dark:border-indigo-900 dark:bg-slate-950/45 dark:text-indigo-100" onSubmit={(event) => { event.preventDefault(); if (!runnerActive && qaVerdict !== 'NotRun' && !save.isPending) save.mutate(); }}>
        <header className="flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-indigo-950 to-indigo-700 px-4 py-3 text-white">
          <h4 className="flex items-center gap-2 text-base font-bold"><ClipboardCheck aria-hidden="true" className="h-5 w-5 text-indigo-200" />Kết quả QA</h4>
          <Badge tone={qaConfirmed ? 'green' : 'amber'}>{qaConfirmed ? 'QA đã xác nhận' : 'Chưa lưu xác nhận'}</Badge>
        </header>
        <div className="grid gap-3 p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <label className="block">
          <span className="mb-2 block text-sm font-semibold">Kết luận Test Case</span>
          <Select className={`font-semibold ${qaResultTone[qaVerdict] || qaResultTone.NotRun}`} value={qaVerdict} onChange={(event) => setVerdict(event.target.value)}>
            <option value="NotRun">Chưa chạy</option><option value="Passed">Pass</option><option value="Failed">Fail</option><option value="Blocked">Blocked</option><option value="Skipped">Skipped</option>
          </Select>
        </label>
        <label className="block"><span className="mb-2 block text-sm font-semibold">Thời gian (phút)</span><Input className="border-indigo-200 bg-indigo-50 dark:border-indigo-900 dark:bg-slate-950" aria-label="Thời gian thực hiện (phút)" type="number" min="0" step="0.001" value={duration} onChange={(event) => setDuration(event.target.value)} /></label>
        <label className="block sm:col-span-2">
          <span className="mb-2 block text-sm font-semibold">Ghi chú kết quả</span>
          <Textarea rows={2} className="min-h-16 border-indigo-200 bg-indigo-50 dark:border-indigo-900 dark:bg-slate-950" aria-label="Ghi chú kết quả" placeholder="Ghi lại điều bạn quan sát khi kiểm thử" value={note} onChange={(event) => setNote(event.target.value)} />
        </label>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-indigo-200 bg-indigo-100/80 px-4 py-3 dark:border-indigo-900 dark:bg-indigo-950/50">
          {qaVerdict === "NotRun" && <p className="mr-auto text-sm font-semibold text-indigo-950 dark:text-indigo-100">Chọn kết luận để lưu kết quả.</p>}
          <Button type="submit" disabled={runnerActive || qaVerdict === 'NotRun' || save.isPending}><ClipboardCheck aria-hidden="true" className="h-4 w-4" />{save.isPending ? 'Đang lưu…' : 'Lưu kết quả QA'}</Button>
        </div>
      </form>
      <ExecutionTriage execution={execution} refresh={refresh} qaConfirmed={qaConfirmed} />
      {execution.bugReported && <p className="text-sm text-slate-500">Bug Log đã liên kết · {execution.bugReported}</p>}
      {!showBug && execution.result === "Failed" && qaConfirmed && <Button variant="outline" disabled={prepareBug.isPending} onClick={() => prepareBug.mutate()}>Ghi Bug Log</Button>}
      {showBug && <form aria-label="Ghi Bug Log" className="overflow-hidden rounded-2xl border border-indigo-200 bg-indigo-50/75 dark:border-indigo-900 dark:bg-slate-950/45" onSubmit={(event) => { event.preventDefault(); if (bug.title.trim() && bug.description.trim()) logBug.mutate(); }}>
        <header className="flex items-center gap-2 bg-gradient-to-r from-indigo-950 to-indigo-700 px-4 py-3 text-white"><ClipboardCheck aria-hidden="true" className="h-5 w-5" /><h4 className="font-bold">Ghi Bug Log</h4></header>
        <div className="space-y-4 p-4">
        <div className="grid gap-3 rounded-xl border border-amber-200 bg-amber-50/80 p-3 sm:grid-cols-3 dark:border-amber-900 dark:bg-amber-950/40"><label className="min-w-0"><span className="label">Phân loại anomaly</span><Select value={bug.anomalyType} onChange={(event) => setBug({ ...bug, anomalyType: event.target.value })}>{['Untriaged','ProductBug','TestScript','TestData','Environment','FlakyTest','RequirementMismatch','Duplicate','ExpectedBehavior'].map((item) => <option key={item}>{item}</option>)}</Select></label><label><span className="label">Severity</span><Select value={bug.severity} onChange={(event) => setBug({ ...bug, severity: event.target.value })}>{['Critical','Major','Minor','Trivial'].map((item) => <option key={item}>{item}</option>)}</Select></label><label><span className="label">Priority</span><Select value={bug.priority} onChange={(event) => setBug({ ...bug, priority: event.target.value })}>{['Urgent','High','Medium','Low'].map((item) => <option key={item}>{item}</option>)}</Select></label></div>
        <label className="block"><span className="label">Tiêu đề lỗi</span><Input aria-label="Tiêu đề lỗi" placeholder="Tiêu đề lỗi" required value={bug.title} onChange={(event) => setBug({ ...bug, title: event.target.value })} /></label>
        <label className="block"><span className="label">Mô tả lỗi</span><Textarea aria-label="Mô tả lỗi" placeholder="Mô tả hiện tượng và ảnh hưởng" required value={bug.description} onChange={(event) => setBug({ ...bug, description: event.target.value })} /></label>
        <div className="grid gap-3 md:grid-cols-2"><label className="block min-w-0 md:col-span-2"><span className="label">Các bước tái hiện</span><Textarea aria-label="Các bước tái hiện" placeholder="Các bước tái hiện" value={bug.stepsToReproduce} onChange={(event) => setBug({ ...bug, stepsToReproduce: event.target.value })} /></label>
          <label className="block min-w-0 rounded-lg bg-emerald-100/75 p-3 dark:bg-emerald-950/55"><span className="mb-1 block text-sm font-semibold text-emerald-950 dark:text-emerald-100">Kết quả mong đợi</span><Textarea className="border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/45" aria-label="Kết quả mong đợi" placeholder="Expected result" value={bug.expectedResult} onChange={(event) => setBug({ ...bug, expectedResult: event.target.value })} /></label>
          <label className="block min-w-0 rounded-lg bg-rose-100/75 p-3 dark:bg-rose-950/55"><span className="mb-1 block text-sm font-semibold text-rose-950 dark:text-rose-100">Kết quả thực tế</span><Textarea className="border-rose-200 bg-rose-50 dark:border-rose-900 dark:bg-rose-950/45" aria-label="Kết quả thực tế" placeholder="Actual result" value={bug.actualResult ?? note} onChange={(event) => setBug({ ...bug, actualResult: event.target.value })} /></label>
        </div>
        <label className="flex items-center gap-3 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-100"><input className="h-4 w-4 shrink-0 accent-indigo-600" type="checkbox" checked={bug.jiraRequested} onChange={(event) => setBug({ ...bug, jiraRequested: event.target.checked })} />Yêu cầu đồng bộ Jira sau khi Bug được duyệt</label>
        </div>
        <footer className="flex flex-wrap justify-end gap-2 border-t border-indigo-200 bg-indigo-100/80 px-4 py-3 dark:border-indigo-900 dark:bg-indigo-950/45">
          <Button type="button" variant="outline" onClick={() => setShowBug(false)}>Hủy</Button>
          <Button type="submit" disabled={logBug.isPending}>Lưu Bug Log</Button>
        </footer>
      </form>}
    </section>
  );
  const detachedAutomation = automationWindow && !automationWindow.closed ? createPortal(<div className="flex h-screen min-h-0 flex-col bg-slate-950"><header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-700 bg-slate-900 px-4 py-3 text-white"><div><h1 className="font-bold">Automation Browser · {testCase?.title}</h1><p className="mt-0.5 text-xs text-slate-300">Cửa sổ theo dõi Chromium do Playwright điều khiển theo thời gian thực.</p></div><Button variant="outline" onClick={() => automationWindow.close()}>Đóng cửa sổ</Button></header><div className="min-h-0 flex-1"><AutomationLiveView executionId={execution._id} runner={runner} history={preflight.data?.history || []} /></div></div>, automationWindow.document.body) : null;
  if (automationOpen) return <>{createPortal(<div role="dialog" aria-modal="true" aria-label="Không gian thực thi Automation" className="fixed inset-0 z-[100] flex flex-col bg-white dark:bg-slate-950"><header className="flex items-center justify-between gap-3 border-b p-3"><div><h2 className="font-semibold">Automation Test · {testCase?.title}</h2><p className="text-xs text-slate-500">Runner điều khiển trình duyệt; QA theo dõi kết quả, assertions và evidence.</p></div><Button variant="outline" onClick={() => setAutomationOpen(false)}>Quay lại Test Run</Button></header><div className="flex min-h-0 flex-1 flex-col md:flex-row"><div className="overflow-auto md:w-2/5">{card}</div><div className="min-h-80 min-w-0 flex-1"><AutomationLiveView executionId={execution._id} runner={runner} history={preflight.data?.history || []} /></div></div></div>, document.body)}{detachedAutomation}</>;
  if (!manualOpen) return <>{card}{detachedAutomation}</>;
  return <>{createPortal(<div role="dialog" aria-modal="true" aria-label="Không gian thực thi Manual" className="fixed inset-0 z-[100] flex flex-col bg-indigo-50 text-slate-950 dark:bg-slate-950 dark:text-white">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-indigo-800 bg-gradient-to-r from-slate-950 via-indigo-950 to-violet-900 px-4 py-3 text-white">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-indigo-300/40 bg-indigo-400/25 text-indigo-100"><ClipboardCheck aria-hidden="true" className="h-5 w-5" /></span>
        <div className="min-w-0"><p className="text-xs font-semibold text-indigo-200">Manual Test</p><h2 className="break-words text-base font-bold">{testCase?.title || "Test Case"}</h2></div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="hidden items-center gap-2 rounded-lg border border-indigo-300/40 bg-indigo-950 px-3 py-2 text-xs font-semibold text-indigo-100 md:flex">Độ rộng QA
          <input className="w-24 accent-violet-300" aria-label="Độ rộng bảng kết quả QA" type="range" min={minManualSplit} max={maxManualSplit} value={split} onChange={(event) => resizeManualPanels(Number(event.target.value))} />
        </label>
        <Button variant="outline" className="border-indigo-300/60 bg-indigo-900 text-indigo-50 hover:bg-indigo-800 dark:border-indigo-400 dark:bg-indigo-900 dark:text-indigo-50" title="Giữ phiên để tiếp tục; tự đóng sau 15 phút không thao tác" onClick={() => setManualOpen(false)}>Thu gọn</Button>
        <Button variant="outline" className="border-violet-200 bg-violet-100 text-violet-950 hover:bg-violet-200 dark:border-violet-300 dark:bg-violet-200 dark:text-violet-950" disabled={closing} onClick={async () => { setClosing(true); try { await executionApi.endManualBrowser(execution._id); setManualOpen(false); } catch (error) { if ([404, 410].includes(error.status)) setManualOpen(false); else toast.error(error.message); } finally { setClosing(false); } }}>{closing ? 'Đang đóng…' : 'Kết thúc & quay lại Test Run'}</Button>
      </div>
    </header>
    <div className="flex min-h-0 flex-1 flex-col-reverse overflow-auto md:grid md:grid-cols-[minmax(0,var(--qa-share))_1rem_minmax(0,var(--browser-share))] md:grid-rows-[minmax(0,1fr)] md:overflow-hidden"
      style={{ "--qa-share": `${split}fr`, "--browser-share": `${100 - split}fr` }}>
      <div id={qaPanelId} className="min-h-48 min-w-0 overflow-auto border-t border-indigo-200 dark:border-indigo-900 md:min-h-0 md:border-t-0">{card}</div>
      <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Kéo để đổi độ rộng hai panel"
        aria-controls={qaPanelId} aria-valuemin={minManualSplit} aria-valuemax={maxManualSplit} aria-valuenow={split}
        aria-valuetext={`Bảng kết quả QA chiếm ${split}%`} title="Kéo sang trái hoặc phải để đổi độ rộng"
        className="group relative hidden touch-none cursor-col-resize select-none place-items-center border-x border-indigo-300 bg-indigo-100 text-indigo-800 hover:bg-violet-200 focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-700 active:bg-violet-300 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-200 dark:hover:bg-violet-950 md:grid"
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          const handle = event.currentTarget;
          const availableWidth = handle.parentElement.clientWidth - handle.offsetWidth;
          if (availableWidth <= 0) return;
          event.preventDefault();
          handle.focus({ preventScroll: true });
          handle.setPointerCapture(event.pointerId);
          splitDrag.current = { x: event.clientX, split, availableWidth };
        }}
        onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId) || !splitDrag.current) return;
          const start = splitDrag.current;
          resizeManualPanels(start.split + ((event.clientX - start.x) / start.availableWidth) * 100);
        }}
        onLostPointerCapture={() => { splitDrag.current = null; }}
        onKeyDown={(event) => {
          const sizes = { ArrowLeft: split - 5, ArrowRight: split + 5, Home: minManualSplit, End: maxManualSplit };
          if (!Object.hasOwn(sizes, event.key)) return;
          event.preventDefault();
          resizeManualPanels(sizes[event.key]);
        }}>
        <GripVertical aria-hidden="true" className="h-8 w-4 rounded bg-indigo-300 group-hover:bg-violet-300 dark:bg-indigo-800 dark:group-hover:bg-violet-800" />
      </div>
      <div className="min-h-80 min-w-0 flex-1 md:min-h-0"><RemoteManualBrowser executionId={execution._id} onEvidence={refresh} /></div>
    </div>
  </div>, document.body)}{detachedAutomation}</>;
}

export default function TestRunExecutionPanel({ runId, project, profile, onBindEnvironment, reviewOnly = false }) {
  const client = useQueryClient();
  const [selectedExecutionId, setSelectedExecutionId] = useState("");
  const [search, setSearch] = useState("");
  const [resultFilter, setResultFilter] = useState("All");
  const run = useQuery({
    queryKey: ["test-run-detail", runId],
    queryFn: () => executionApi.run(runId),
    refetchInterval: (query) => query.state.data?.executions.some((item) => activeStatuses.has(item.automationRun?.status)) ? 2500 : false,
  });
  const refresh = () => {
    client.invalidateQueries({ queryKey: ["test-run-detail", runId] });
    client.invalidateQueries({ queryKey: ["e2e-runs", project] });
  };
  useEffect(() => {
    const executions = run.data?.executions || [];
    if (!executions.length) return;
    if (!executions.some((item) => item._id === selectedExecutionId)) {
      setSelectedExecutionId(executions[0]._id);
    }
  }, [run.data?.executions, selectedExecutionId]);
  if (run.isPending) return <p role="status" className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-100">Đang tải Test Run…</p>;
  if (run.isError) return <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-100">{run.error.message}</p>;
  if (!run.data.executions.length) return <p role="status" className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-100">Test Run chưa có Test Case.</p>;
  const executions = run.data.executions;
  const selectedExecution = executions.find((item) => item._id === selectedExecutionId) || executions[0];
  const normalizedSearch = search.trim().toLowerCase();
  const visibleExecutions = executions.filter((item) => {
    const testCase = item.testCase || {};
    const haystack = `${testCase.title || ""} ${testCase.testCaseId || ""} TC-${String(testCase._id || item._id).slice(-6)} ${testCase._id || ""}`.toLowerCase();
    return (!normalizedSearch || haystack.includes(normalizedSearch)) && (resultFilter === "All" || item.result === resultFilter);
  });
  const completedCount = executions.filter((item) => item.result && item.result !== "NotRun").length;
  const runMode = run.data.run.executionMode || "Manual";
  const environmentName = run.data.run.testEnvironment?.name || run.data.run.environment;
  const ModeIcon = runMode === "Automation" ? Bot : ClipboardCheck;

  return (
    <section className="mt-4 overflow-hidden rounded-2xl border border-indigo-200 bg-indigo-50/70 shadow-sm dark:border-indigo-900 dark:bg-slate-950">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-indigo-200 bg-gradient-to-r from-indigo-100 via-violet-50 to-sky-100 px-4 py-4 dark:border-indigo-800 dark:from-indigo-950 dark:via-violet-950 dark:to-slate-900 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-violet-700 text-white dark:bg-violet-400 dark:text-slate-950"><ModeIcon aria-hidden="true" className="h-5 w-5" /></span>
          <div className="min-w-0">
            <h2 className="break-words text-xl font-bold tracking-tight text-indigo-950 dark:text-indigo-50">{run.data.run.name || "Test Run"}</h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-indigo-900 dark:text-indigo-200">
              <Badge className={runMode === "Automation" ? "bg-violet-200 text-violet-950 dark:bg-violet-900 dark:text-violet-100" : "bg-sky-200 text-sky-950 dark:bg-sky-900 dark:text-sky-100"}>{runMode}</Badge>
              {environmentName && <span className="flex min-w-0 items-center gap-1.5 break-all"><Server aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{environmentName}</span>}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-44 rounded-xl border border-indigo-200 bg-indigo-100 px-3 py-2 text-indigo-950 dark:border-indigo-700 dark:bg-indigo-900 dark:text-indigo-50">
            <p className="flex flex-wrap items-baseline gap-x-2 text-xs font-semibold"><strong className="text-lg tabular-nums">{completedCount}/{executions.length}</strong> Test Case có kết quả</p>
            <progress aria-label="Tiến độ Test Run" className="mt-1 block h-1.5 w-full overflow-hidden rounded-full accent-violet-700 [&::-webkit-progress-bar]:bg-indigo-200 [&::-webkit-progress-value]:bg-violet-700 dark:accent-violet-400 dark:[&::-webkit-progress-bar]:bg-indigo-800 dark:[&::-webkit-progress-value]:bg-violet-400" value={completedCount} max={executions.length} />
          </div>
          {!reviewOnly && <Button asChild variant="outline" className="border-indigo-300 bg-indigo-100 text-indigo-950 hover:bg-indigo-200 dark:border-indigo-700 dark:bg-indigo-900 dark:text-indigo-50"><Link to={`/results?project=${project}&run=${runId}`}>Kết quả & Triage <ArrowUpRight aria-hidden="true" className="h-4 w-4" /></Link></Button>}
        </div>
      </header>

      <div className="grid lg:grid-cols-[minmax(15rem,23%)_minmax(0,1fr)]">
        <aside className="flex min-h-0 min-w-0 flex-col border-b border-indigo-200 bg-indigo-100/65 dark:border-indigo-900 dark:bg-indigo-950/40 lg:border-b-0 lg:border-r">
          <div className="flex items-center gap-2 border-b border-indigo-200 px-4 py-3 text-indigo-950 dark:border-indigo-900 dark:text-indigo-100">
            <ListChecks aria-hidden="true" className="h-4 w-4 text-violet-700 dark:text-violet-300" />
            <h3 className="text-sm font-bold">Test Case</h3>
            <Badge className="ml-auto bg-indigo-200 tabular-nums text-indigo-950 dark:bg-indigo-800 dark:text-indigo-50">{executions.length}</Badge>
          </div>
          {executions.length > 1 && <div className="space-y-2 px-3 pt-3">
            <Input className="border-indigo-200 bg-indigo-50 dark:border-indigo-800 dark:bg-slate-950" aria-label="Tìm Test Case" placeholder="Tìm theo tên hoặc mã case" value={search} onChange={(event) => setSearch(event.target.value)} />
            <Select className={`font-semibold ${qaResultTone[resultFilter] || "border-indigo-200 bg-indigo-50 text-indigo-950 dark:border-indigo-800 dark:bg-indigo-900 dark:text-indigo-100"}`} aria-label="Lọc theo kết quả" value={resultFilter} onChange={(event) => setResultFilter(event.target.value)}>
              <option value="All">Tất cả kết quả</option>
              <option value="NotRun">Chưa chạy</option>
              <option value="Passed">Passed</option>
              <option value="Failed">Failed</option>
              <option value="Blocked">Blocked</option>
              <option value="Skipped">Skipped</option>
            </Select>
          </div>}
          <div className="max-h-72 space-y-2 overflow-y-auto p-3 lg:max-h-[65vh]">
            {visibleExecutions.map((execution) => {
              const active = execution._id === selectedExecution._id;
              const testCase = execution.testCase || {};
              const result = execution.result || "NotRun";
              return (
                <button
                  key={execution._id}
                  type="button"
                  aria-current={active ? "true" : undefined}
                  onClick={() => setSelectedExecutionId(execution._id)}
                  className={`w-full rounded-xl border border-l-4 px-3 py-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 ${active ? "border-violet-300 border-l-violet-700 bg-violet-100 text-indigo-950 shadow-sm dark:border-violet-800 dark:border-l-violet-400 dark:bg-violet-950 dark:text-violet-50" : "border-indigo-200 border-l-transparent bg-indigo-50 text-indigo-950 hover:bg-indigo-100 dark:border-indigo-900 dark:border-l-transparent dark:bg-slate-900 dark:text-indigo-100 dark:hover:bg-indigo-950"}`}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className={`block break-words text-xs font-semibold ${active ? "text-violet-800 dark:text-violet-200" : "text-indigo-700 dark:text-indigo-300"}`}>{testCase.testCaseId || `TC-${String(testCase._id || execution._id).slice(-6).toUpperCase()}`}</span>
                      <span className="mt-1 block line-clamp-2 break-words text-sm font-bold leading-5">{testCase.title || "Test Case"}</span>
                    </span>
                    <Badge className={`shrink-0 border ${qaResultTone[result] || qaResultTone.NotRun}`}>{result === "NotRun" ? "Chưa chạy" : result}</Badge>
                  </span>
                  <span className="mt-2 block text-xs text-indigo-900 dark:text-indigo-200">{testCase.testSteps?.length || 0} bước · {execution.executionMode || runMode}</span>
                </button>
              );
            })}
            {!visibleExecutions.length && <p className="px-3 py-6 text-center text-sm text-slate-500">Không tìm thấy Test Case phù hợp.</p>}
          </div>
        </aside>

        <div className="min-w-0 bg-indigo-50/60 dark:bg-slate-950">
          <ExecutionCase
            key={selectedExecution._id}
            execution={selectedExecution}
            scripts={run.data.scripts}
            jobs={run.data.automationJobs}
            project={project}
            profile={profile}
            run={run.data.run}
            refresh={refresh}
            onBindEnvironment={onBindEnvironment}
            reviewOnly={reviewOnly}
          />
        </div>
      </div>
    </section>
  );
}
