/* eslint-disable react-hooks/set-state-in-effect */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, Bot, Box, Check, ChevronDown, CircleAlert, CircleStop, ClipboardList, CloudCog, Code2, Copy, Download, LockKeyhole, Pencil, Play, Rocket, Server, Settings2, ShieldCheck, Workflow, X } from 'lucide-react'
import { toast } from 'sonner'
import { Link, useSearchParams } from 'react-router-dom'
import { automationLabApi, executionApi, testCaseApi, workspaceApi } from '@/api/client'
import { Badge, Button, Card, Input, Select } from '@/components/ui'
import { EmptyState, SectionTitle } from '@/components/common/PageKit'
import { useAuthStore } from '@/store/authStore'
import AutomationLiveView from '@/features/e2e/AutomationLiveView'
import RemoteManualBrowser from '@/features/e2e/RemoteManualBrowser'
import ScriptCoverageReview from './ScriptCoverageReview'
import AutomationRunHistory from './AutomationRunHistory'
import AutomationCodeEditor from './AutomationCodeEditor'
import ScriptStatus from './ScriptStatus'
import { effectiveScriptSuite, groupScriptRevisions, scriptMatchesCase, scriptMatchesEnvironment } from './scriptSelection'

const statusTone = { Ready: 'green', Failed: 'red', Provisioning: 'amber', Stopped: 'slate', Draft: 'blue' }
const environmentStatusLabel = { Ready: 'Sẵn sàng', Failed: 'Kết nối lỗi', Provisioning: 'Đang kiểm tra', Stopped: 'Đã dừng', Draft: 'Bản nháp' }
const environmentStageLabel = { Local: 'Máy cá nhân', Development: 'Phát triển', Staging: 'Kiểm thử', Production: 'Thực tế' }
const engines = ['Playwright', 'Selenium']
const missingInformationCodes = new Set(['NEEDS_INPUT', 'TARGET_URL_MISSING', 'STEPS_MISSING', 'MANUAL_STEP', 'LOCATOR_MISSING', 'MANUAL_TODO', 'TODO_INCOMPLETE', 'ASSERTION_MISSING', 'SCENARIO_NOT_COVERED'])
const runStatusLabel = { Queued: 'Đang chờ', Preparing: 'Đang chuẩn bị', Running: 'Đang chạy', Collecting: 'Đang thu thập kết quả', Passed: 'Passed', Failed: 'Failed', Error: 'Automation Error', Skipped: 'Skipped', Cancelled: 'Đã hủy' }

function scriptReadiness(item) {
  if (!item) return { key: 'missing', label: 'Chưa có script', tone: 'amber', hint: 'Chọn Test Case rồi bấm Ghi thao tác' }
  if (!['Approved', 'Active'].includes(item.testCase?.status)) return { key: 'case-inactive', label: 'Test Case chưa duyệt', tone: 'amber', hint: 'Cần duyệt hoặc kích hoạt lại Test Case trước khi chạy script' }
  const stale = !scriptMatchesCase(item, item.testCase)
  if (stale) return { key: 'stale', label: 'Cần sinh lại', tone: 'red', hint: 'Test Case đã thay đổi sau lần duyệt script' }
  if (item.scenarioIssues?.length) return { key: 'coverage', label: item.status === 'Approved' ? 'Đã duyệt · cần sửa' : 'Chưa kiểm tra đủ', tone: 'red', hint: `${item.status === 'Approved' ? 'Script từng được duyệt nhưng hiện chưa đủ điều kiện chạy. ' : ''}${item.scenarioIssues[0].message}` }
  if (item.status === 'Approved') return { key: 'approved', label: 'Sẵn sàng chạy', tone: 'green', hint: 'Script đã được QA duyệt' }
  if (item.status === 'Validated') return { key: 'validated', label: 'Chờ QA kiểm tra', tone: 'blue', hint: 'Đã kiểm tra cấu trúc và cú pháp; QA cần đối chiếu kịch bản và chạy thử' }
  const errors = (item.validation || []).filter((issue) => issue.level === 'error')
  if (errors.some((issue) => missingInformationCodes.has(issue.code))) return { key: 'information', label: 'Cần bổ sung thông tin', tone: 'amber', hint: 'Thiếu action, selector hoặc kết quả mong đợi' }
  if (item.status === 'Rejected') return { key: 'rejected', label: 'Cần sửa script', tone: 'red', hint: item.reviewNote || 'Script đã bị từ chối' }
  return { key: 'repair', label: 'Cần sửa script', tone: 'red', hint: errors[0]?.message || 'Mở script để xem lỗi kiểm tra' }
}

const labSections = [
  { id: 'environment', label: 'Môi trường', description: 'Kết nối và phân tích website', icon: Server },
  { id: 'scripts', label: 'Test Script', description: 'Sinh, Validate và duyệt', icon: Code2 },
  { id: 'runs', label: 'Chạy & kết quả', description: 'Runner, lịch sử và evidence', icon: Rocket },
]

function LabSectionNav({ active, onChange, readyCount, approvedCount, runningCount }) {
  const counts = { environment: readyCount, scripts: approvedCount, runs: runningCount }
  return <nav className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm dark:border-slate-800 dark:bg-slate-950 md:grid-cols-3" aria-label="Các khu vực Automation Lab">{labSections.map(({ id, label, description, icon: Icon }) => <button key={id} type="button" onClick={() => onChange(id)} className={`flex items-center gap-3 rounded-xl px-4 py-3 text-left transition ${active === id ? 'bg-violet-600 text-white shadow-md shadow-violet-200 dark:shadow-none' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-900'}`} aria-current={active === id ? 'page' : undefined}><span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${active === id ? 'bg-white/15' : 'bg-slate-100 text-violet-600 dark:bg-slate-800 dark:text-violet-300'}`}><Icon className="h-5 w-5" /></span><span className="min-w-0 flex-1"><span className="block text-sm font-bold">{label}</span><span className={`mt-0.5 block truncate text-xs ${active === id ? 'text-violet-100' : 'text-slate-500'}`}>{description}</span></span><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${active === id ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>{counts[id] || 0}</span></button>)}</nav>
}

function saveBlob(response, filename) {
  const url = URL.createObjectURL(response.data)
  const a = document.createElement('a'); a.href = url; a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function readRecording(key) {
  if (!key) return null
  try {
    const recording = JSON.parse(localStorage.getItem(key))
    return recording?.path?.startsWith('/automation-recordings/') && engines.includes(recording.engine) && recording.project ? recording : null
  } catch { return null }
}

function RecordingCaseGuide({ testCase, pending, onRetry, expanded, onToggle, contentId }) {
  const steps = [...(testCase?.testSteps || [])].sort((a, b) => a.stepNumber - b.stepNumber)

  return <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-violet-800/70 bg-slate-900 text-slate-50">
    <button type="button" aria-expanded={expanded} aria-controls={contentId} onClick={onToggle} className="flex shrink-0 items-center gap-2 bg-violet-500/10 px-4 py-2.5 text-left text-base font-semibold hover:bg-violet-500/20 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-400">
      <ClipboardList aria-hidden="true" className="h-5 w-5 text-violet-300" />
      Các bước kiểm thử
      {Array.isArray(testCase?.testSteps) && <span className="rounded-full bg-violet-400/15 px-2 py-0.5 text-xs text-violet-200">{steps.length} bước</span>}
      <ChevronDown aria-hidden="true" className={`ml-auto h-4 w-4 text-violet-200 ${expanded ? 'rotate-180' : ''}`} />
    </button>
    <div id={contentId} hidden={!expanded} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain border-t border-slate-700 p-4 text-base leading-relaxed focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-violet-400" tabIndex={0} role="region" aria-label="Nội dung các bước kiểm thử">
      {pending && <p role="status" className="text-slate-300">Đang tải các bước kiểm thử…</p>}
      {!pending && !Array.isArray(testCase?.testSteps) && <div className="flex flex-wrap items-center gap-2 text-amber-200">
        <p>Chưa tải được các bước của Test Case này.</p>
        <button type="button" onClick={onRetry} className="rounded border border-amber-500/60 px-2 py-1 font-semibold hover:bg-amber-500/15">Tải lại các bước</button>
      </div>}
      {testCase?.preconditions && <div className="rounded-lg border border-slate-700 bg-slate-800/60 p-3">
        <p className="text-sm font-semibold text-violet-200">Chuẩn bị trước khi test</p>
        <p className="mt-1 whitespace-pre-wrap break-words">{testCase.preconditions}</p>
      </div>}
      {Array.isArray(testCase?.testSteps) && !steps.length && <p className="text-slate-300">Test Case này chưa có bước kiểm thử.</p>}
      <ol className="space-y-3">
        {steps.map((step, index) => <li key={index} className="rounded-lg border border-slate-700 bg-slate-800/55 p-3">
          <p className="text-sm font-bold text-violet-200">Bước {step.stepNumber || index + 1}</p>
          <p className="mt-1 whitespace-pre-wrap break-words font-medium text-white">{step.action}</p>
          {step.testData && <div className="mt-2 text-slate-200">
            <p className="text-sm font-semibold text-slate-300">Dữ liệu kiểm thử</p>
            <p className="whitespace-pre-wrap break-words">{step.testData}</p>
          </div>}
          {step.expectedResult && <div className="mt-3 rounded-md border-l-2 border-emerald-400 bg-emerald-400/10 px-3 py-2 text-emerald-50">
            <p className="text-sm font-semibold text-emerald-200">Kết quả mong đợi</p>
            <p className="mt-0.5 whitespace-pre-wrap break-words">{step.expectedResult}</p>
          </div>}
        </li>)}
      </ol>
    </div>
  </section>
}

const minRecordingGuideSize = 20
const maxRecordingGuideSize = 80

function RecordingSidePanels({ testCase, pending, onRetry, code }) {
  const contentId = useId()
  const [expanded, setExpanded] = useState(true)
  const [guideSize, setGuideSize] = useState(50)
  const dragStart = useRef(null)
  const resizeGuide = (size) => setGuideSize(Math.min(maxRecordingGuideSize, Math.max(minRecordingGuideSize, Math.round(size))))

  return <div className="grid min-h-0 min-w-0" style={{
    gridTemplateRows: expanded ? `minmax(0, ${guideSize}fr) 24px minmax(0, ${100 - guideSize}fr)` : 'auto minmax(0, 1fr)',
  }}>
    <RecordingCaseGuide testCase={testCase} pending={pending} onRetry={onRetry} expanded={expanded} onToggle={() => setExpanded(!expanded)} contentId={contentId} />
    {expanded && <div
      role="separator"
      tabIndex={0}
      aria-label="Điều chỉnh chiều cao khung Test Case và mã Playwright"
      aria-orientation="horizontal"
      aria-controls={contentId}
      aria-valuemin={minRecordingGuideSize}
      aria-valuemax={maxRecordingGuideSize}
      aria-valuenow={guideSize}
      aria-valuetext={`Khung Test Case chiếm ${guideSize}%`}
      className="flex touch-none cursor-row-resize select-none items-center justify-center gap-2 rounded text-xs font-medium text-violet-200 hover:bg-violet-500/20 focus-visible:bg-violet-500/20 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-400 active:bg-violet-500/30"
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return
        const handle = event.currentTarget
        const availableHeight = handle.parentElement.clientHeight - handle.offsetHeight
        if (availableHeight <= 0) return
        handle.setPointerCapture(event.pointerId)
        dragStart.current = { y: event.clientY, size: guideSize, availableHeight }
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId) || !dragStart.current) return
        const { y, size, availableHeight } = dragStart.current
        resizeGuide(size + ((event.clientY - y) / availableHeight) * 100)
      }}
      onLostPointerCapture={() => { dragStart.current = null }}
      onKeyDown={(event) => {
        const sizes = { ArrowUp: guideSize - 5, ArrowDown: guideSize + 5, Home: minRecordingGuideSize, End: maxRecordingGuideSize }
        if (!Object.hasOwn(sizes, event.key)) return
        event.preventDefault()
        resizeGuide(sizes[event.key])
      }}
    >
      <span aria-hidden="true" className="h-1 w-7 rounded-full bg-violet-400" />
      <span aria-hidden="true">Kéo để đổi chiều cao</span>
    </div>}
    <div className={`min-h-0 ${expanded ? '' : 'mt-2'}`}>
      <AutomationCodeEditor readOnly script={{
        filename: 'recording.spec.ts',
        engine: 'Playwright',
        code: code || '// Mã Playwright sẽ xuất hiện khi bạn thao tác trên website.',
      }} />
    </div>
  </div>
}

function ScriptValidationSummary({ script, dirty }) {
  const issues = dirty ? [] : script.validation || []
  const errors = issues.filter(({ level }) => level === 'error')
  const warnings = issues.filter(({ level }) => level !== 'error')
  const inputs = [...new Set(String(script.code || '').match(/CODEGEN_INPUT_\d+/g) || [])]
  const valid = ['Validated', 'Approved'].includes(script.status)

  return <div className="space-y-2">
    {errors.length > 0 ? (
      <section aria-label="Lỗi chặn Validate" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-rose-950 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-100">
        <h4 className="flex items-center gap-2 text-sm font-bold"><CircleAlert aria-hidden="true" className="h-4 w-4 shrink-0" />{errors.length} lỗi chặn Validate <span className="font-medium">· Bắt buộc sửa</span></h4>
        <ul className="mt-1 list-disc space-y-1 pl-6 text-sm">
          {errors.map(({ line, message }, index) => <li key={index} className="break-words">{line && <strong>Dòng {line} · </strong>}{message}</li>)}
        </ul>
      </section>
    ) : <p role="status" className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-bold ${valid && !dirty ? 'border-emerald-200 bg-emerald-100 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100' : 'border-amber-200 bg-amber-100 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100'}`}>
      {valid && !dirty ? <Check aria-hidden="true" className="h-4 w-4 shrink-0" /> : <CircleAlert aria-hidden="true" className="h-4 w-4 shrink-0" />}
      {dirty ? 'Có thay đổi chưa Validate' : valid ? 'Đã qua Validate' : 'Chưa qua Validate · Bấm Lưu & Validate'}
    </p>}
    {inputs.length > 0 && <section aria-label="Thiết lập để chạy" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
      <h4 className="flex items-center gap-2 font-semibold"><LockKeyhole aria-hidden="true" className="h-4 w-4" />Secret cần khai báo để chạy</h4>
      {inputs.map((input) => <code key={input} className="rounded bg-amber-100 px-1.5 py-0.5 text-xs dark:bg-amber-900">{input}</code>)}
    </section>}
    {warnings.length > 0 && <details className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-100">
      <summary className="cursor-pointer font-medium">{warnings.length} khuyến nghị từ Validate</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-600 dark:text-slate-300">
        {warnings.map(({ line, message }, index) => <li key={index} className="break-words">{line && <strong>Dòng {line} · </strong>}{message}</li>)}
      </ul>
    </details>}
  </div>
}

function ScriptPreviewWorkspace({ script, testCase, dirty, onValidate, onChange }) {
  const [activeView, setActiveView] = useState('code')
  const workspaceId = useId()
  const canReview = engines.includes(script.engine)
  const reviewOpen = canReview && activeView === 'review'
  const views = [
    { id: 'code', label: 'Mã script', icon: Code2 },
    { id: 'review', label: 'Gợi ý từ AI', icon: Bot },
  ]

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    {canReview && <div role="tablist" aria-label="Chế độ xem Test Script" className="flex shrink-0 flex-wrap gap-2 border-b border-indigo-200 bg-indigo-100/80 px-4 py-2.5 dark:border-indigo-800 dark:bg-indigo-950"
      onKeyDown={(event) => {
        const nextViews = { ArrowLeft: activeView === 'code' ? 'review' : 'code', ArrowRight: activeView === 'code' ? 'review' : 'code', Home: 'code', End: 'review' }
        if (!Object.hasOwn(nextViews, event.key)) return
        event.preventDefault()
        const nextView = nextViews[event.key]
        setActiveView(nextView)
        document.getElementById(`${workspaceId}-${nextView}-tab`)?.focus()
      }}>
      {views.map(({ id, label, icon: Icon }) => <Button key={id} id={`${workspaceId}-${id}-tab`} type="button" role="tab" size="sm"
        variant={activeView === id ? 'default' : 'outline'} aria-selected={activeView === id} aria-controls={`${workspaceId}-${id}-panel`}
        className={activeView === id ? 'bg-violet-700 text-white hover:bg-violet-800' : 'border-indigo-300 bg-indigo-100 text-indigo-950 hover:bg-indigo-200 dark:border-indigo-700 dark:bg-indigo-900 dark:text-indigo-100'}
        tabIndex={activeView === id ? 0 : -1} onClick={() => setActiveView(id)}>
        <Icon aria-hidden="true" className="h-4 w-4" />{label}
      </Button>)}
    </div>}
    {canReview && <div id={`${workspaceId}-review-panel`} role="tabpanel" aria-labelledby={`${workspaceId}-review-tab`}
      hidden={!reviewOpen} tabIndex={0} className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-indigo-50/75 p-4 dark:bg-slate-900/50">
      <ScriptCoverageReview key={script._id + ':' + (script.codeHash || '')}
        revision={script._id} dirty={dirty}
        testCase={testCase || script.testCase} testCaseId={script.testCase?._id || script.testCase} />
    </div>}
    <div id={`${workspaceId}-code-panel`} role={canReview ? 'tabpanel' : undefined} aria-labelledby={canReview ? `${workspaceId}-code-tab` : undefined}
      hidden={reviewOpen} className="min-h-0 min-w-0 flex-1 p-4">
      <AutomationCodeEditor script={script} issues={dirty ? [] : script.validation} onValidate={onValidate} onChange={onChange} stretch wordWrapControl />
    </div>
  </div>
}

export default function AutomationLabPage({ embedded = false, initialProject = '', onEnvironmentReady }) {
  const qc = useQueryClient()
  const userId = useAuthStore((state) => state.user?._id)
  const recordingKey = userId ? `etms-active-recording:${userId}` : ''
  const [search, setSearch] = useSearchParams()
  const returnProfile = search.get('returnProfile') || ''
  const returnRun = search.get('run') || ''
  const requestedEnvironment = search.get('environment') || ''
  const linkedProject = search.get('project') || ''
  const e2eEnvironmentUrl = (projectId, environmentId) => { const params = new URLSearchParams({ project: projectId, environment: environmentId, step: 'runtime' }); if (returnProfile) params.set('profile', returnProfile); if (returnRun) params.set('run', returnRun); return `/test-execution?${params}` }
  const [project, setProject] = useState(initialProject)
  const [environment, setEnvironment] = useState({ name: '', stage: 'Staging', targetUrl: '', healthCheckPath: '', healthExpectedStatus: 200, healthExpectedText: '' })
  const [scriptForm, setScriptForm] = useState({ testCase: search.get('testCase') || '', engine: 'Playwright', environment: '' })
  const [savedRecording, setSavedRecording] = useState(() => readRecording(recordingKey))
  const [openRecording, setOpenRecording] = useState(null)
  const [recordingCode, setRecordingCode] = useState('')
  useEffect(() => {
    setSavedRecording(readRecording(recordingKey))
    setOpenRecording(null)
    const sync = (event) => { if (event.key === recordingKey || event.key === null) setSavedRecording(readRecording(recordingKey)) }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [recordingKey])
  const [selectedCases, setSelectedCases] = useState([])
  const [suiteSelection, setSelectedSuite] = useState('')
  const appliedRequestedCase = useRef(null)
  const autoSelectedCase = useRef(null)
  const [batchOptions, setBatchOptions] = useState({ browsers: ['chromium'] })
  const [preview, setPreview] = useState(null)
  const [editorDirty, setEditorDirty] = useState(false)
  const [runEnvironment, setRunEnvironment] = useState('')
  const [jobId, setJobId] = useState(search.get('job') || '')
  const [jobMode, setJobMode] = useState(search.get('job') ? 'multi' : 'legacy')
  const [liveAutoOpenId, setLiveAutoOpenId] = useState('')
  const [currentGroupId, setCurrentGroupId] = useState('')
  const [selectedEnv, setSelectedEnv] = useState(null)
  const [editingEnv, setEditingEnv] = useState(null)
  const [secret, setSecret] = useState({ name: '', value: '' })
  const [createdEnvironment, setCreatedEnvironment] = useState(null)
  const projects = useQuery({ queryKey: ['projects'], queryFn: workspaceApi.projects })
  const activeProject = project || search.get('project') || projects.data?.[0]?._id || ''
  const closeRecording = () => {
    try {
      if (recordingKey && readRecording(recordingKey)?.path === openRecording.path) localStorage.removeItem(recordingKey)
    } catch { /* The session can still be closed if browser storage is unavailable. */ }
    setSavedRecording((current) => current?.path === openRecording.path ? null : current)
    setOpenRecording(null)
  }
  const showRecording = () => {
    if (editorDirty && !window.confirm('Bỏ các thay đổi chưa Validate?')) return
    const existing = readRecording(recordingKey) || savedRecording
    if (existing && existing.project !== activeProject) return
    const recording = existing || {
      project: activeProject,
      engine: scriptForm.engine,
      path: `/automation-recordings/${selectedCases[0]}/${generationEnvironment._id}/${crypto.randomUUID()}`,
    }
    try { if (recordingKey) localStorage.setItem(recordingKey, JSON.stringify(recording)) }
    catch { /* Keep the session available in this tab when storage is unavailable. */ }
    setSavedRecording(recording)
    setRecordingCode('')
    setOpenRecording(recording)
  }
  const requestedSection = search.get('section')
  const activeSection = embedded ? 'environment' : labSections.some((item) => item.id === requestedSection) ? requestedSection : search.get('job') ? 'runs' : search.get('testCase') ? 'scripts' : 'environment'
  const setSection = (section) => {
    if (section !== activeSection && editorDirty && !window.confirm('Bỏ các thay đổi script chưa Validate?')) return
    if (section !== 'scripts') setEditorDirty(false)
    if (section !== 'environment') setSelectedEnv(null)
    setSearch((current) => { const next = new URLSearchParams(current); next.set('section', section); return next }, { replace: true })
  }
  const runParams = new URLSearchParams({ project: activeProject, step: 'execution', run: returnRun })
  if (returnProfile || search.get('profile')) runParams.set('profile', returnProfile || search.get('profile'))
  const activeProjectData = (projects.data || []).find((item) => item._id === activeProject)
  const canManage = ['Owner', 'QA_Manager'].includes(activeProjectData?.currentRole)
  useEffect(() => { autoSelectedCase.current = null; setSelectedCases([]); setSelectedSuite(''); setScriptForm((current) => ({ ...current, environment: '' })); setBatchOptions({ browsers: ['chromium'] }) }, [activeProject, returnRun])
  const envs = useQuery({ queryKey: ['test-environments', activeProject], queryFn: () => automationLabApi.environments(activeProject), enabled: Boolean(activeProject), refetchInterval: (q) => selectedEnv || q.state.data?.some((x) => x.status === 'Provisioning') ? 2000 : false })
  const readyEnvironments = useMemo(() => (envs.data || []).filter((item) => item.status === 'Ready' && item.targetUrl), [envs.data])
  const requestedReadyEnvironment = activeProject === linkedProject
    ? readyEnvironments.find((item) => String(item._id) === requestedEnvironment)?._id
    : undefined
  useEffect(() => {
    if (requestedReadyEnvironment) {
      setScriptForm((current) => ({ ...current, environment: requestedReadyEnvironment }))    }
  }, [requestedReadyEnvironment])
  useEffect(() => {
    setScriptForm((current) => {
      if (readyEnvironments.some((item) => item._id === current.environment)) return current
      const environment = requestedReadyEnvironment || (readyEnvironments.length === 1 ? readyEnvironments[0]._id : '')
      return current.environment === environment ? current : { ...current, environment }
    })
  }, [activeProject, returnRun, readyEnvironments, requestedReadyEnvironment])
  const cases = useQuery({ queryKey: ['automation-cases', activeProject], queryFn: () => testCaseApi.listAll(activeProject), enabled: Boolean(activeProject && !returnRun) })
  const linkedRun = useQuery({ queryKey: ['test-run-detail', returnRun], queryFn: () => executionApi.run(returnRun), enabled: Boolean(returnRun && !embedded) })
  const scripts = useQuery({ queryKey: ['automation-scripts', activeProject], queryFn: () => automationLabApi.scripts(activeProject), enabled: Boolean(activeProject) })
  const scriptGroups = useMemo(() => groupScriptRevisions(scripts.data || []), [scripts.data])
  const caseSource = returnRun ? (linkedRun.data?.executions || []).map((item) => item.testCase) : (cases.data || [])
  const recordingCaseId = openRecording?.project === activeProject ? openRecording.path.split('/')[2] : ''
  const recordingCaseSummary = recordingCaseId ? caseSource.find((item) => String(item?._id) === recordingCaseId) : null
  const recordingCaseDetails = useQuery({
    queryKey: ['recording-test-case', activeProject, recordingCaseId],
    queryFn: () => testCaseApi.get(recordingCaseId),
    enabled: Boolean(recordingCaseId) && !Array.isArray(recordingCaseSummary?.testSteps),
    retry: false,
  })
  const recordingCase = recordingCaseDetails.data || recordingCaseSummary
  const suiteId = (item) => String(item?.testSuite?._id || item?.testSuite || '')
  const suites = [...new Map(caseSource.filter((item) => suiteId(item)).map((item) => [suiteId(item), item.testSuite?.name || suiteId(item)])).entries()]
  const selectedSuite = effectiveScriptSuite(suites, suiteSelection)
  const availableScriptCases = caseSource.filter((item) => item && (['Approved', 'Active'].includes(item.status) || (scripts.data || []).some((script) => script.status === 'Approved' && String(script.testCase?._id || script.testCase) === String(item._id))))
    .sort((a, b) => Number(Boolean(scriptGroups.get(`${b._id}:${scriptForm.engine}`)?.approved.length)) - Number(Boolean(scriptGroups.get(`${a._id}:${scriptForm.engine}`)?.approved.length)))
  const scriptCases = availableScriptCases.filter((item) => !selectedSuite || suiteId(item) === selectedSuite)
  const selectableScriptCases = scriptCases.filter((item) => ['Approved', 'Active'].includes(item.status))
  const selectableCaseCount = selectableScriptCases.length
  const allCasesSelected = selectableCaseCount > 0 && selectedCases.length === selectableCaseCount
  const requestedCase = search.get('testCase')
  useEffect(() => {
    if (!requestedCase) {
      appliedRequestedCase.current = null
      return
    }
    const requestKey = `${activeProject}:${returnRun}:${requestedCase}`
    if (appliedRequestedCase.current === requestKey) return
    const requested = availableScriptCases.find((item) => String(item._id) === requestedCase && ['Approved', 'Active'].includes(item.status))
    if (!requested) return
    appliedRequestedCase.current = requestKey
    setSelectedSuite(suiteId(requested))
    if (!selectedCases.includes(requestedCase)) {
      autoSelectedCase.current = requestedCase
      setSelectedCases([requestedCase])
    }
  }, [activeProject, returnRun, requestedCase, availableScriptCases, selectedCases])
  const selectCaseManually = (caseId, checked) => {
    const chosen = autoSelectedCase.current ? selectedCases.filter((id) => id !== autoSelectedCase.current) : selectedCases
    autoSelectedCase.current = null
    setSelectedCases(checked ? [...new Set([...chosen, caseId])] : chosen.filter((id) => id !== caseId))
  }
  const selectedLatestScripts = selectedCases.map((id) => scriptGroups.get(`${id}:${scriptForm.engine}`)?.latest).filter(Boolean)
  const validatedSelected = selectedLatestScripts.filter((item) => item.status === 'Validated')
  const runTargetUrl = readyEnvironments.find((item) => item._id === runEnvironment)?.targetUrl
  const approvableSelected = selectedCases.map((id) => scriptGroups.get(`${id}:${scriptForm.engine}`)?.approved.find((item) => !item.scenarioIssues?.length && scriptMatchesCase(item, item.testCase) && scriptMatchesEnvironment(item, runTargetUrl))).filter(Boolean)
  const previewCase = scriptCases.find((item) => String(item._id) === String(preview?.testCase?._id || preview?.testCase))
  const previewRunnable = preview && [preview, ...(scriptGroups.get(`${preview.testCase?._id || preview.testCase}:${preview.engine}`)?.approved || [])]
    .filter((item) => item.status === 'Approved' && !item.scenarioIssues?.length && scriptMatchesCase(item, item.testCase?.status ? item.testCase : previewCase) && scriptMatchesEnvironment(item, runTargetUrl))
    .sort((a, b) => (b.revision || 1) - (a.revision || 1))[0]
  const job = useQuery({ queryKey: ['automation-job', jobMode, jobId], queryFn: () => jobMode === 'multi' ? automationLabApi.run(jobId) : automationLabApi.job(jobId), enabled: Boolean(jobId), refetchInterval: (q) => ['Queued', 'Preparing', 'Running', 'Collecting'].includes(q.state.data?.status) ? 1500 : false })
  const runs = useQuery({ queryKey: ['automation-runs', activeProject], queryFn: () => automationLabApi.runs(activeProject), enabled: Boolean(activeProject), refetchInterval: (query) => query.state.data?.some((run) => ['Queued', 'Preparing', 'Running', 'Collecting'].includes(run.status)) ? 2000 : false })
  const trialFor = (script) => (runs.data || []).find((run) => run.trial && run.script?._id === script._id && run.approvedCodeHash === script.codeHash && run.engine === script.engine && run.targetUrl === script.runtimeUrl)
  const reviewedCandidates = validatedSelected.filter((script) => trialFor(script)?.status === 'Passed')
  const openRun = (run) => { if (!run) { setCurrentGroupId(''); return } setLiveAutoOpenId(''); setJobMode('multi'); setJobId(run._id); setPreview(null); setEditorDirty(false); setSearch((current) => { const next = new URLSearchParams(current); next.set('project', activeProject); next.set('job', run._id); next.set('section', 'runs'); return next }, { replace: true }) }
  const builds = useQuery({ queryKey: ['environment-builds', selectedEnv?._id], queryFn: () => automationLabApi.environmentBuilds(selectedEnv._id), enabled: Boolean(selectedEnv?._id), refetchInterval: (q) => q.state.data?.some((x) => ['Queued', 'Cloning', 'Building', 'Starting', 'HealthChecking'].includes(x.status)) ? 2000 : false })
  const secrets = useQuery({ queryKey: ['environment-secrets', selectedEnv?._id], queryFn: () => automationLabApi.environmentSecrets(selectedEnv._id), enabled: Boolean(selectedEnv?._id) })
  const jobArtifacts = Object.entries(job.data?.result?.artifacts || {}).flatMap(([type, items]) => (Array.isArray(items) ? items : items ? [items] : []).map((item) => ({ ...item, artifactType: type })))

  const createEnv = useMutation({
    mutationFn: async () => {
      const value = await automationLabApi.createEnvironment({
        ...environment,
        project: activeProject,
        kind: 'StaticUrl',
        healthExpectedStatus: Number(environment.healthExpectedStatus),
      })
      await automationLabApi.provision(value._id)
      return value
    },
    onSuccess: (value) => {
      toast.success('Đã lưu. Hệ thống đang kiểm tra kết nối và phân tích website.')
      setCreatedEnvironment(value)
      setSelectedEnv(value)
      setEnvironment((current) => ({ ...current, name: '' }))
      qc.invalidateQueries({ queryKey: ['test-environments', activeProject] })
      qc.invalidateQueries({ queryKey: ['environment-builds', value._id] })
    },
    onError: (e) => toast.error(e.message),
  })
  const updateEnv = useMutation({ mutationFn: () => automationLabApi.updateEnvironment(editingEnv._id, { name: editingEnv.name, stage: editingEnv.stage, targetUrl: editingEnv.targetUrl, healthCheckPath: editingEnv.healthCheckPath, healthExpectedStatus: Number(editingEnv.healthExpectedStatus), healthExpectedText: editingEnv.healthExpectedText }), onSuccess: (value) => { setEditingEnv(null); setSelectedEnv((current) => current?._id === value._id ? value : current); qc.invalidateQueries({ queryKey: ['test-environments', activeProject] }); toast.success('Đã cập nhật cấu hình. Hãy kiểm tra lại môi trường.') }, onError: (e) => toast.error(e.message) })
  const provision = useMutation({ mutationFn: automationLabApi.provision, onMutate: (id) => { const item = (envs.data || []).find((entry) => entry._id === id); if (item) setSelectedEnv(item) }, onSuccess: (_value, id) => { const item = (envs.data || []).find((entry) => entry._id === id); toast.success(item?.kind === 'StaticUrl' ? 'Đang kiểm tra kết nối website' : 'Đang dựng và kiểm tra môi trường'); qc.invalidateQueries({ queryKey: ['test-environments', activeProject] }); qc.invalidateQueries({ queryKey: ['environment-builds', id] }) }, onError: (e) => toast.error(e.message) })
  const cancelBuild = useMutation({ mutationFn: (buildId) => automationLabApi.cancelEnvironmentBuild(selectedEnv._id, buildId), onSuccess: () => { qc.invalidateQueries({ queryKey: ['test-environments', activeProject] }); qc.invalidateQueries({ queryKey: ['environment-builds', selectedEnv?._id] }); toast.success('Đã yêu cầu dừng build') }, onError: (e) => toast.error(e.message) })
  const stop = useMutation({ mutationFn: automationLabApi.stop, onSuccess: () => qc.invalidateQueries({ queryKey: ['test-environments', activeProject] }), onError: (e) => toast.error(e.message) })
  const generationEnvironment = readyEnvironments.find((item) => item._id === scriptForm.environment)
  const exportSuite = useMutation({
    mutationFn: () => automationLabApi.exportSuite(selectedSuite, selectedLatestScripts.map((script) => script._id)),
    onSuccess: (result) => saveBlob(result, 'automation-suite.zip'),
    onError: (error) => toast.error(error.message),
  });
  const bulkValidate = useMutation({ mutationFn: () => automationLabApi.validateScriptsBulk({ project: activeProject, scripts: selectedLatestScripts.filter((item) => item.status !== 'Approved').map((item) => item._id) }), onSuccess: (value) => { qc.invalidateQueries({ queryKey: ['automation-scripts', activeProject] }); toast.success(`Đã validate ${value.summary.succeeded}/${value.summary.total} script`) }, onError: (e) => toast.error(e.message) })
  const bulkReview = useMutation({ mutationFn: () => automationLabApi.reviewScriptsBulk({ project: activeProject, scripts: reviewedCandidates.map((item) => item._id), status: 'Approved', reviewNote: 'Đã validate và duyệt theo lô.' }), onSuccess: (value) => { qc.invalidateQueries({ queryKey: ['automation-scripts', activeProject] }); toast.success(`Đã duyệt ${value.summary.succeeded}/${value.summary.total} script`) }, onError: (e) => toast.error(e.message) })
  const createBatch = useMutation({ mutationFn: () => automationLabApi.createBatch({ project: activeProject, scripts: approvableSelected.map((item) => item._id), environment: runEnvironment, matrix: batchOptions.browsers.map((browser) => ({ browser })) }), onSuccess: (value) => { setCurrentGroupId(value.groupId || ''); if (value.runs?.[0]) { openRun(value.runs[0]); qc.setQueryData(['automation-job', 'multi', value.runs[0]._id], value.runs[0]); setLiveAutoOpenId(value.runs[0]._id) } qc.invalidateQueries({ queryKey: ['automation-runs', activeProject] }); toast.success(`Đã xếp hàng ${value.runs?.length || 0} lượt chạy trên web`) }, onError: (e) => toast.error(e.message) })
  const validateScript = useMutation({ mutationFn: () => automationLabApi.validateScript(preview._id, { code: preview.code }), onSuccess: (value) => { setPreview(value); setEditorDirty(false); qc.invalidateQueries({ queryKey: ['automation-scripts', activeProject] }); toast.success(value.status === 'Validated' ? `Revision ${value.revision || 1} hợp lệ, sẵn sàng gửi duyệt` : 'Script còn lỗi cần sửa') }, onError: (e) => toast.error(e.message) })
  const reviewScript = useMutation({ mutationFn: ({ status, reviewNote }) => automationLabApi.reviewScript(preview._id, { status, reviewNote }), onSuccess: (value) => { setPreview(value); qc.invalidateQueries({ queryKey: ['automation-scripts', activeProject] }); toast.success(value.status === 'Approved' ? 'Đã duyệt script' : 'Đã từ chối script') }, onError: (e) => toast.error(e.message) })
  const showQueuedRun = (value, message) => {
    // Render the viewer from the POST response immediately. A follow-up GET
    // still refreshes the populated run, but is no longer required to open it.
    qc.setQueryData(['automation-job', 'multi', value._id], value)
    setJobMode('multi')
    setJobId(value._id)
    setCurrentGroupId('')
    openRun(value)
    setLiveAutoOpenId(value.executionTarget !== 'Desktop' ? value._id : '')
    qc.invalidateQueries({ queryKey: ['automation-job', 'multi', value._id] })
    qc.invalidateQueries({ queryKey: ['automation-runs', activeProject] })
    toast.success(message)
  }
  const trialRun = useMutation({
    mutationFn: () => automationLabApi.createTrial(preview._id),
    onSuccess: (run) => {
      showQueuedRun(run, 'Đã xếp hàng chạy thử revision')
      qc.invalidateQueries({ queryKey: ['automation-runs', activeProject] })
    },
    onError: (error) => toast.error(error.message),
  })
  const runTest = useMutation({ mutationFn: () => automationLabApi.createRun({ script: previewRunnable._id, environment: runEnvironment, live: true }), onSuccess: (value) => showQueuedRun(value, 'Đã xếp hàng; đang mở trình duyệt runner'), onError: (e) => toast.error(e.message) })
  const rerunJob = useMutation({ mutationFn: () => automationLabApi.createRun({ script: job.data.script?._id || job.data.script, environment: job.data.environment?._id || job.data.environment, live: true }), onSuccess: (value) => showQueuedRun(value, 'Đã tạo lượt chạy mới; đang mở trình duyệt runner'), onError: (error) => toast.error(error.message) })
  const download = async (item) => { try { saveBlob(await automationLabApi.downloadScript(item._id), item.filename) } catch (e) { toast.error(e.message) } }
  const saveSecret = useMutation({ mutationFn: () => automationLabApi.upsertEnvironmentSecret(selectedEnv._id, secret), onSuccess: () => { setSecret({ name: '', value: '' }); qc.invalidateQueries({ queryKey: ['environment-secrets', selectedEnv?._id] }); toast.success('Đã mã hoá và lưu secret') }, onError: (e) => toast.error(e.message) })
  const deleteSecret = useMutation({ mutationFn: (id) => automationLabApi.deleteEnvironmentSecret(selectedEnv._id, id), onSuccess: () => { qc.invalidateQueries({ queryKey: ['environment-secrets', selectedEnv?._id] }); toast.success('Đã xóa secret') }, onError: (e) => toast.error(e.message) })
  const cancelRun = useMutation({ mutationFn: () => automationLabApi.cancelRun(jobId), onSuccess: () => { qc.invalidateQueries({ queryKey: ['automation-job', jobMode, jobId] }); toast.success('Đã yêu cầu dừng automation') }, onError: (e) => toast.error(e.message) })

  useEffect(() => {
    const warn = (event) => { if (editorDirty) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [editorDirty])

  const readyEnvironmentCount = (envs.data || []).filter((item) => item.status === 'Ready').length
  const approvedScriptCount = (scripts.data || []).filter((item) => item.status === 'Approved').length
  const activeRunCount = (runs.data || []).filter((item) => ['Queued', 'Preparing', 'Running', 'Collecting'].includes(item.status)).length
  const closePreview = () => {
    if (editorDirty && !window.confirm('Bỏ các thay đổi script chưa Validate?')) return
    setPreview(null)
    setEditorDirty(false)
  }
  return <div className="automation-workspace space-y-5">
    {!embedded && <section className="relative overflow-hidden rounded-2xl border border-violet-200/30 bg-gradient-to-br from-slate-950 via-indigo-950 to-sky-900 px-6 py-6 text-white shadow-2xl shadow-indigo-950/20 lg:px-8">
      <span className="pointer-events-none absolute -right-20 -top-28 h-80 w-80 rounded-full bg-cyan-300/20 blur-3xl" />
      <span className="pointer-events-none absolute -bottom-28 left-1/3 h-64 w-64 rounded-full bg-violet-500/25 blur-3xl" />
      <div className="relative z-10 grid items-end gap-6 lg:grid-cols-[1fr_320px]">
        <div><div className="flex items-center gap-3"><span className="grid h-12 w-12 place-items-center rounded-xl border border-white/15 bg-white/10 text-cyan-200 shadow-inner"><Bot className="h-6 w-6" /></span><div><p className="text-xs font-bold uppercase tracking-[0.18em] text-violet-300">Nền tảng thực thi</p><h1 className="mt-1 text-2xl font-bold tracking-tight">Automation Lab</h1></div></div><p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">Chuẩn bị môi trường, hoàn thiện script và theo dõi quá trình chạy trong một luồng thực thi có kiểm soát.</p><div className="mt-5 grid max-w-2xl gap-2 sm:grid-cols-3"><div className="rounded-xl border border-white/10 bg-white/10 px-3.5 py-3 backdrop-blur"><div className="flex items-center gap-2 text-xs text-slate-300"><Server className="h-3.5 w-3.5 text-cyan-300" />Môi trường sẵn sàng</div><p className="mt-1.5 text-xl font-bold">{readyEnvironmentCount}</p></div><div className="rounded-xl border border-white/10 bg-white/10 px-3.5 py-3 backdrop-blur"><div className="flex items-center gap-2 text-xs text-slate-300"><ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />Script đã duyệt</div><p className="mt-1.5 text-xl font-bold">{approvedScriptCount}</p></div><div className="rounded-xl border border-white/10 bg-white/10 px-3.5 py-3 backdrop-blur"><div className="flex items-center gap-2 text-xs text-slate-300"><Activity className="h-3.5 w-3.5 text-violet-300" />Bộ chạy tự động</div><p className="mt-1.5 text-xl font-bold">{engines.length}</p></div></div></div>
        <label className="rounded-xl border border-white/15 bg-white/10 p-4 backdrop-blur-md"><span className="mb-2 block text-sm font-semibold text-white">Project đang làm việc</span><Select className="border-white/20 bg-white text-slate-900" value={activeProject} onChange={(e) => setProject(e.target.value)}><option value="">Chọn Project</option>{(projects.data || []).map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}</Select><span className="mt-2 block text-xs text-slate-300">Môi trường và script được giới hạn trong Project này.</span></label>
      </div>
    </section>}

    {!embedded && <LabSectionNav active={activeSection} onChange={setSection} readyCount={readyEnvironmentCount} approvedCount={approvedScriptCount} runningCount={activeRunCount} />}

    {createdEnvironment && activeSection === 'environment' && <div className="rounded-xl border border-sky-200 bg-sky-100/70 p-3 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-100"><b>{createdEnvironment.name}</b> đã được tạo và đưa vào hàng đợi kiểm tra. Khi kiểm tra kết nối và phân tích hoàn tất, môi trường sẽ chuyển sang trạng thái Sẵn sàng.</div>}

    {(embedded || activeSection === 'environment') && <Card className="automation-environment overflow-hidden border-blue-200 shadow-none dark:border-slate-800"><div className="flex items-center justify-between gap-4 border-b border-blue-200/70 bg-blue-100/60 px-5 py-4 dark:border-slate-800 dark:bg-blue-950/25"><div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-600 text-white shadow-sm"><Server className="h-5 w-5" /></span><SectionTitle title="Môi trường kiểm thử" description="Kết nối, kiểm tra và phân tích website trước khi đưa vào sử dụng." /></div><Badge tone="green">Không cần Docker</Badge></div><div className="p-5 sm:p-6">
      <div>
        <h3 className="font-semibold">Kết nối website đang chạy</h3>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Nhập địa chỉ website để kiểm tra kết nối và lưu môi trường.</p>
      </div>
      <div className="mt-4">
        <div className="grid gap-4 md:grid-cols-3"><div><label className="label">Tên dễ nhớ</label><Input placeholder="Ví dụ: Staging e-Learning" value={environment.name} onChange={(e) => setEnvironment({ ...environment, name: e.target.value })} /></div><div><label className="label">Loại môi trường</label><Select value={environment.stage} onChange={(e) => setEnvironment({ ...environment, stage: e.target.value })}><option value="Local">Máy cá nhân</option><option value="Development">Phát triển</option><option value="Staging">Kiểm thử</option><option value="Production">Thực tế</option></Select></div><div><label className="label">Địa chỉ website</label><Input placeholder="http://localhost/foodrush/" value={environment.targetUrl} onChange={(e) => setEnvironment({ ...environment, targetUrl: e.target.value })} /><p className="mt-1 text-[11px] leading-4 text-slate-500">Địa chỉ website mà Test Case sẽ chạy trên đó.</p></div></div>
        <details className="group mt-4 rounded-xl border border-slate-200 p-4 dark:border-slate-800"><summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium">Điều kiện xác nhận môi trường sẵn sàng <Settings2 className="h-4 w-4 text-slate-400 transition group-open:rotate-90" /></summary><p className="mt-2 text-xs text-slate-500">Để trống đường dẫn kiểm tra để dùng địa chỉ website ở trên. Môi trường chỉ được đánh dấu sẵn sàng khi mã phản hồi và nội dung khớp.</p><div className="mt-4 grid gap-3 md:grid-cols-3"><div><label className="label">Đường dẫn kiểm tra</label><Input placeholder="/health hoặc để trống" value={environment.healthCheckPath} onChange={(e) => setEnvironment({ ...environment, healthCheckPath: e.target.value })} /></div><div><label className="label">Mã HTTP mong đợi</label><Input type="number" min="100" max="599" value={environment.healthExpectedStatus} onChange={(e) => setEnvironment({ ...environment, healthExpectedStatus: e.target.value })} /></div><div><label className="label">Nội dung phản hồi cần có (không bắt buộc)</label><Input placeholder='Ví dụ: "status":"ok"' value={environment.healthExpectedText} onChange={(e) => setEnvironment({ ...environment, healthExpectedText: e.target.value })} /></div></div></details>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button disabled={!activeProject || !environment.name || !environment.targetUrl || createEnv.isPending || Number(environment.healthExpectedStatus) < 100 || Number(environment.healthExpectedStatus) > 599} onClick={() => createEnv.mutate()}>
            <CloudCog className="h-4 w-4" />
            {createEnv.isPending ? 'Đang kiểm tra…' : 'Kiểm tra và lưu'}
          </Button>
          <p className="text-xs text-slate-500">Sau khi kết nối thành công: Kiểm tra kết nối → Phân tích website → Sẵn sàng.</p>
        </div>
      </div>
      <div className="mt-5 grid gap-3 lg:grid-cols-2">{(envs.data || []).map((item) => <div key={item._id} className={`rounded-xl border p-4 ${item.status === 'Ready' ? 'border-emerald-200 bg-emerald-50/80' : item.status === 'Failed' ? 'border-rose-200 bg-rose-50/80' : item.status === 'Provisioning' ? 'border-sky-200 bg-sky-50/80' : 'border-slate-200 bg-slate-100/70'} dark:border-slate-800 dark:bg-slate-900/50`}>
        <div className="flex items-start justify-between gap-3"><div className="flex gap-3">{item.kind === 'DockerGitHub' ? <Box className="h-5 w-5 text-violet-500" /> : <Server className="h-5 w-5 text-blue-500" />}<div><p className="text-sm font-semibold">{item.name} <span className="font-normal text-slate-400">· {environmentStageLabel[item.stage] || item.stage || 'Kiểm thử'}</span></p><p className="mt-1 break-all text-xs text-slate-400">{item.repository?.fullName || item.targetUrl || 'Chưa có URL'} {item.repository?.ref && `· ${item.repository.ref}`}</p>{item.healthCheckPath && <p className="mt-1 text-[11px] text-slate-400">Kiểm tra: {item.healthCheckPath} → HTTP {item.healthExpectedStatus || 200}</p>}</div></div><Badge tone={statusTone[item.status]}>{environmentStatusLabel[item.status] || item.status}</Badge></div>
        {editingEnv?._id === item._id && <div className="mt-3 space-y-3 rounded-lg border border-blue-200 bg-blue-50/60 p-3 dark:border-blue-900 dark:bg-blue-950/20"><div className="grid gap-2 sm:grid-cols-2"><Input value={editingEnv.name} onChange={(event) => setEditingEnv({ ...editingEnv, name: event.target.value })} placeholder="Tên môi trường" /><Select value={editingEnv.stage} onChange={(event) => setEditingEnv({ ...editingEnv, stage: event.target.value })}><option value="Local">Local</option><option value="Development">Development</option><option value="Staging">Staging</option><option value="Production">Production</option></Select></div><Input value={editingEnv.targetUrl} onChange={(event) => setEditingEnv({ ...editingEnv, targetUrl: event.target.value })} placeholder="http://localhost/foodrush/" /><div className="grid gap-2 sm:grid-cols-3"><Input value={editingEnv.healthCheckPath} onChange={(event) => setEditingEnv({ ...editingEnv, healthCheckPath: event.target.value })} placeholder="/health hoặc để trống" /><Input type="number" min="100" max="599" value={editingEnv.healthExpectedStatus} onChange={(event) => setEditingEnv({ ...editingEnv, healthExpectedStatus: event.target.value })} /><Input value={editingEnv.healthExpectedText} onChange={(event) => setEditingEnv({ ...editingEnv, healthExpectedText: event.target.value })} placeholder="Nội dung mong đợi" /></div><p className="text-[11px] text-slate-500">Sau khi lưu, bấm Kiểm tra lại để xác nhận Ready và phân tích website.</p><div className="flex gap-2"><Button size="sm" disabled={!editingEnv.name.trim() || !editingEnv.targetUrl.trim() || updateEnv.isPending} onClick={() => updateEnv.mutate()}>{updateEnv.isPending ? 'Đang lưu…' : 'Lưu thay đổi'}</Button><Button size="sm" variant="ghost" onClick={() => setEditingEnv(null)}>Hủy</Button></div></div>}
        {item.lastError && editingEnv?._id !== item._id && <p className="mt-3 rounded-md bg-red-50 p-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">{item.lastError}</p>}
        <div className="mt-3 flex flex-wrap gap-2">{item.kind === 'StaticUrl' && <Button size="sm" variant="outline" disabled={item.status === 'Provisioning'} onClick={() => setEditingEnv({ _id: item._id, name: item.name, stage: item.stage || 'Staging', targetUrl: item.targetUrl, healthCheckPath: item.healthCheckPath || '', healthExpectedStatus: item.healthExpectedStatus || 200, healthExpectedText: item.healthExpectedText || '' })}><Pencil className="h-3.5 w-3.5" />Sửa cấu hình</Button>}<Button size="sm" variant="outline" disabled={item.status === 'Provisioning' || editingEnv?._id === item._id} onClick={() => provision.mutate(item._id)}><Play className="h-3.5 w-3.5" />{item.kind === 'StaticUrl' ? (item.status === 'Ready' ? 'Kiểm tra & phân tích lại' : 'Kiểm tra kết nối') : (item.status === 'Ready' ? 'Build lại' : 'Build môi trường')}</Button><Button size="sm" variant="ghost" onClick={() => setSelectedEnv(item)}>Lịch sử kiểm tra & thông tin đăng nhập</Button>{item.status === 'Ready' && (embedded ? <Button size="sm" onClick={() => onEnvironmentReady?.(item)}>Chọn môi trường này</Button> : <Button size="sm" asChild><Link to={e2eEnvironmentUrl(activeProject, item._id)}>Chọn để chạy Test Case</Link></Button>)}{item.kind === 'DockerGitHub' && item.status === 'Ready' && <Button size="sm" variant="ghost" onClick={() => stop.mutate(item._id)}><CircleStop className="h-3.5 w-3.5" />Dừng môi trường</Button>}</div>
      </div>)}{!envs.isPending && !(envs.data || []).length && <EmptyState title="Chưa có môi trường" description="Tạo URL có sẵn để kiểm thử ngay hoặc kết nối GitHub và Docker." />}</div>
      {selectedEnv && createPortal(
        <div className="fixed inset-0 z-[120] flex justify-end bg-slate-950/55 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="Lịch sử môi trường và secrets" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedEnv(null) }}>
          <section className="flex h-dvh w-full max-w-3xl flex-col bg-white shadow-2xl dark:bg-slate-950">
            <header className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 px-6 py-5 dark:border-slate-800">
              <div>
                <p className="text-xl font-bold text-slate-950 dark:text-white">{selectedEnv.name}</p>
                <p className="mt-1 text-sm font-medium text-slate-600 dark:text-slate-300">Lịch sử kiểm tra và Secrets</p>
                <p className="mt-2 text-sm leading-5 text-slate-500">Lần kiểm tra mới nhất nằm trên cùng; lỗi cũ không ảnh hưởng trạng thái sẵn sàng hiện tại.</p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setSelectedEnv(null)}><X className="h-4 w-4" />Đóng</Button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50 px-6 py-5 dark:bg-slate-950">
              <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.2fr)_minmax(16rem,0.8fr)]">
                <section className="rounded-xl border border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">Lịch sử kiểm tra</h2>
                    <span className="text-xs font-semibold text-slate-500">{(builds.data || []).length} lần</span>
                  </div>
                  <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                    {(builds.data || []).map((x, index) => (
                      <details key={x._id} className={`border-l-4 py-4 pl-3 pr-1 ${index === 0 ? 'border-violet-500' : 'border-transparent'}`}>
                        <summary className="cursor-pointer list-none">
                          <span className="flex items-center justify-between gap-3">
                            <span>
                              <span className="block text-sm font-semibold text-slate-900 dark:text-white">{index === 0 ? 'Lần kiểm tra hiện tại' : 'Lần kiểm tra trước'}</span>
                              <span className="mt-1 block text-xs text-slate-500">{x.source}</span>
                            </span>
                            <Badge tone={x.status === 'Ready' ? 'green' : x.status === 'Failed' || x.status === 'Cancelled' ? 'red' : 'amber'}>{environmentStatusLabel[x.status] || x.status} · {x.progress}%</Badge>
                          </span>
                        </summary>
                        {x.error && <p className={`mt-3 text-sm ${index === 0 ? 'text-red-600' : 'text-slate-500'}`}>{index === 0 ? x.error : `Lỗi cũ: ${x.error}`}</p>}
                        {x.logs && <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-950 p-3 text-xs text-slate-200">{x.logs}</pre>}
                        {['Queued', 'Cloning', 'Building', 'Starting', 'HealthChecking'].includes(x.status) && <Button className="mt-3" size="sm" variant="outline" disabled={cancelBuild.isPending} onClick={() => cancelBuild.mutate(x._id)}><CircleStop className="h-3.5 w-3.5" />Dừng build</Button>}
                      </details>
                    ))}
                    {!builds.isPending && !(builds.data || []).length && <p className="py-6 text-center text-sm text-slate-500">Chưa có lịch sử kiểm tra.</p>}
                  </div>
                </section>
                <aside className="rounded-xl border border-violet-200 bg-violet-50 p-5 dark:border-violet-900 dark:bg-violet-950/25">
                  <h2 className="text-base font-bold text-violet-950 dark:text-violet-100">Secrets của môi trường</h2>
                  <p className="mt-1 text-sm leading-5 text-violet-700 dark:text-violet-300">Lưu thông tin nhạy cảm dạng mã hóa để script sử dụng khi chạy.</p>
                  <div className="mt-4 space-y-3">
                    <label><span className="mb-1 block text-sm font-semibold">Tên secret</span><Input className="border-violet-200 bg-white" placeholder="SECRET_NAME" value={secret.name} onChange={(e) => setSecret({ ...secret, name: e.target.value.toUpperCase() })} /></label>
                    <label><span className="mb-1 block text-sm font-semibold">Giá trị</span><Input className="border-violet-200 bg-white" type="password" placeholder="Secret value" value={secret.value} onChange={(e) => setSecret({ ...secret, value: e.target.value })} /></label>
                    <Button className="w-full" disabled={!secret.name || !secret.value || saveSecret.isPending} onClick={() => saveSecret.mutate()}>Lưu secret mã hoá</Button>
                  </div>
                  {!!(secrets.data || []).length && <div className="mt-5 border-t border-violet-200 pt-4 dark:border-violet-900"><p className="mb-2 text-sm font-semibold">Đã lưu</p><div className="flex flex-wrap gap-2">{(secrets.data || []).map((x) => <span key={x._id} className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-white px-2.5 py-1 text-sm font-medium text-slate-700">{x.name}<button type="button" aria-label={`Xóa ${x.name}`} className="ml-1 text-red-500" onClick={() => { if (window.confirm(`Xóa secret ${x.name}?`)) deleteSecret.mutate(x._id) }}><X className="h-3 w-3" /></button></span>)}</div></div>}
                </aside>
              </div>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </div></Card>}

    {!embedded && ['scripts', 'runs'].includes(activeSection) && <Card className={`automation-script overflow-hidden shadow-none dark:border-slate-800 ${activeSection === 'runs' ? 'border-emerald-200' : 'border-violet-200'}`}><div className={`flex flex-wrap items-center justify-between gap-4 border-b px-5 py-4 dark:border-slate-800 ${activeSection === 'runs' ? 'border-emerald-200/70 bg-emerald-100/60 dark:bg-emerald-950/25' : 'border-violet-200/70 bg-violet-100/60 dark:bg-violet-950/25'}`}><div className="flex items-center gap-3"><span className={`grid h-10 w-10 place-items-center rounded-xl text-white shadow-sm ${activeSection === 'runs' ? 'bg-emerald-600' : 'bg-violet-600'}`}>{activeSection === 'runs' ? <Rocket className="h-5 w-5" /> : <Code2 className="h-5 w-5" />}</span><SectionTitle title={activeSection === 'runs' ? 'Chạy automation & kết quả' : 'Chuẩn bị Test Script'} description={activeSection === 'runs' ? 'Chạy script đã duyệt, theo dõi runner và xem evidence.' : 'Ghi thao tác, chỉnh script và kiểm tra trước khi gửi duyệt.'} /></div><div className="flex flex-wrap gap-2">{activeSection === 'scripts' && <Button asChild variant="outline"><Link to={`/test-scripts?project=${activeProject}`}>Thư viện Test Script</Link></Button>}{returnRun && <Button asChild variant="outline"><Link to={`/test-execution?${runParams}`}>Quay lại Test Run</Link></Button>}</div></div><div className="p-5">
      {activeSection === 'scripts' && <>
      <div className="overflow-hidden rounded-xl border border-indigo-200 bg-slate-50/90 dark:border-indigo-900 dark:bg-slate-950/50">
        <div className="space-y-4 border-b border-slate-200 p-4 sm:p-5 dark:border-slate-800">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,0.8fr)]">
            {suites.length === 1 ? (
              <div className="min-w-0 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2.5 dark:border-violet-900 dark:bg-violet-950/50">
                <p className="text-xs font-medium text-violet-700 dark:text-violet-300">Test Suite</p>
                <p className="mt-0.5 break-words text-sm font-semibold text-violet-950 dark:text-violet-100">{suites[0][1]}</p>
              </div>
            ) : (
              <label className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
                <span className="mb-1 block text-xs font-semibold">Test Suite</span>
                <Select className="h-8 border-transparent bg-transparent font-semibold dark:bg-transparent" value={selectedSuite} disabled={!suites.length} onChange={(event) => {
                  autoSelectedCase.current = null
                  setSelectedSuite(event.target.value); setSelectedCases([])
                }}>
                  <option value="">{suites.length ? 'Chọn Test Suite' : 'Chưa có Test Suite'}</option>
                  {suites.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </Select>
              </label>
            )}
            <label className="min-w-0 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 dark:border-emerald-900 dark:bg-emerald-950/40">
              <span className="mb-1 flex items-center gap-2 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                <Server className="h-3.5 w-3.5" />Môi trường kiểm thử
                {generationEnvironment && <span className="ml-auto rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] text-emerald-900 dark:bg-emerald-900 dark:text-emerald-100">Sẵn sàng</span>}
              </span>
              <Select aria-label="Môi trường kiểm thử" className="h-8 border-transparent bg-transparent font-semibold dark:bg-transparent" value={scriptForm.environment} onChange={(event) => {
                setScriptForm((current) => ({ ...current, environment: event.target.value }))              }}>
                <option value="">Chọn môi trường sẵn sàng</option>
                {readyEnvironments.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}
              </Select>
              {generationEnvironment && <span className="mt-1 block truncate px-1 text-xs text-emerald-900/75 dark:text-emerald-200" title={generationEnvironment.targetUrl}>{generationEnvironment.targetUrl}</span>}
            </label>
            <label className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
              <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Công cụ tự động hóa</span>
              <Select className="h-8 border-transparent bg-transparent font-semibold dark:bg-transparent" value={scriptForm.engine} onChange={(event) => setScriptForm((current) => ({ ...current, engine: event.target.value }))}>
                {engines.map((engine) => <option key={engine}>{engine}</option>)}
              </Select>
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-100 px-4 py-3 text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950/65 dark:text-indigo-100">
            <div>
              <p className="text-sm font-bold">Đã chọn {selectedCases.length}/{selectableCaseCount} Test Case</p>
              {returnRun && <p className="mt-1 text-xs text-indigo-900 dark:text-indigo-200">
                Phạm vi: các Test Case của Suite trong Test Run hiện tại.
                {requestedCase && !allCasesSelected && selectedCases.length === 1 && selectedCases.includes(requestedCase) && ' Case bạn mở từ Test Run được chọn sẵn.'}
              </p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex min-h-10 items-center gap-2 rounded-lg bg-indigo-50 px-3 text-sm font-semibold dark:bg-indigo-950">
                <input type="checkbox" className="h-4 w-4 accent-violet-600" disabled={!selectedSuite || !selectableCaseCount} checked={allCasesSelected} onChange={(event) => {
                  autoSelectedCase.current = null
                  setSelectedCases(event.target.checked ? selectableScriptCases.map((item) => item._id) : [])
                }} />
                Chọn tất cả{selectedSuite && selectableCaseCount > 0 ? ` ${selectableCaseCount}` : ''} Test Case
              </label>
              {savedRecording && savedRecording.project !== activeProject
                ? <Button asChild variant="outline"><Link to={`/automation?project=${encodeURIComponent(savedRecording.project)}&section=scripts`}>Về project có bản ghi đang mở</Link></Button>
                : <Button disabled={Boolean(openRecording) || (!savedRecording && (!generationEnvironment || selectedCases.length !== 1))} onClick={showRecording}>
                  <Code2 className="h-4 w-4" />{savedRecording ? 'Tiếp tục bản ghi' : scriptForm.engine === 'Playwright' ? 'Ghi thao tác bằng Playwright' : 'Ghi thao tác cho Selenium'}
                </Button>}
            </div>
          </div>
          {!readyEnvironments.length && !envs.isPending && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">Chưa có môi trường sẵn sàng. Mở tab Môi trường để tạo hoặc kiểm tra lại kết nối.</p>}
        </div>
        {selectedLatestScripts.length > 0 && <div className="flex flex-wrap gap-1 border-b border-indigo-200 bg-indigo-50 px-4 py-3 text-indigo-950 dark:border-indigo-900 dark:bg-indigo-950/45 dark:text-indigo-100">
            <Button size="sm" variant="ghost" disabled={!selectedLatestScripts.some((item) => item.status !== 'Approved') || bulkValidate.isPending} onClick={() => bulkValidate.mutate()}><Check className="h-3.5 w-3.5" />Kiểm tra lại</Button>
            {canManage && <Button size="sm" variant="ghost" disabled={!reviewedCandidates.length || bulkReview.isPending} onClick={() => bulkReview.mutate()}><ShieldCheck className="h-3.5 w-3.5" />Duyệt ({reviewedCandidates.length})</Button>}
            <Button size="sm" variant="ghost" disabled={!selectedSuite || selectedLatestScripts.length !== selectedCases.length || exportSuite.isPending} onClick={() => exportSuite.mutate()}><Download className="h-4 w-4" />Xuất project ZIP</Button>
        </div>}
        <div className="hidden grid-cols-[44px_minmax(0,1fr)_100px_180px_56px] gap-3 border-b border-indigo-200 bg-indigo-100 px-4 py-2.5 text-xs font-bold text-indigo-950 md:grid lg:grid-cols-[44px_minmax(0,1fr)_130px_230px_80px] dark:border-indigo-900 dark:bg-indigo-950/70 dark:text-indigo-100"><span /><span>Test Case</span><span>Script hiện tại</span><span>Phê duyệt / Điều kiện chạy</span><span /></div>
        <div className="max-h-[420px] overflow-auto">
          <p className="border-b border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100"><strong>{approvedScriptCount} revision đã duyệt</strong> trong project. Nếu điều kiện chạy báo “Chưa đủ”, bấm “Vì sao? Cần làm gì?” để xem hướng xử lý.</p>
          {scriptCases.map((testCase) => {
            const group = scriptGroups.get(`${testCase._id}:${scriptForm.engine}`)
            const item = group?.latest
            const runnable = group?.approved.find((candidate) => !candidate.scenarioIssues?.length && scriptMatchesCase(candidate, candidate.testCase) && scriptMatchesEnvironment(candidate, runTargetUrl))
            const readiness = scriptReadiness(item)
            const isSelected = selectedCases.includes(testCase._id)
            return <div key={testCase._id} className={`grid grid-cols-[20px_minmax(0,1fr)] items-start gap-3 border-b border-indigo-100 px-4 py-3 last:border-0 md:grid-cols-[44px_minmax(0,1fr)_100px_180px_56px] lg:grid-cols-[44px_minmax(0,1fr)_130px_230px_80px] dark:border-indigo-900/70 ${isSelected ? 'bg-indigo-100/75 dark:bg-indigo-950/55' : 'odd:bg-indigo-50/50 hover:bg-indigo-50 dark:odd:bg-slate-900/45 dark:hover:bg-indigo-950/30'}`}>
              <input className="mt-0.5 h-4 w-4 accent-indigo-600" type="checkbox" aria-label={`Chọn ${testCase.title}`} checked={isSelected} disabled={!selectedSuite || !['Approved', 'Active'].includes(testCase.status)} onChange={(e) => selectCaseManually(testCase._id, e.target.checked)} />
              <div className="min-w-0">
                <p className="break-words text-sm font-semibold text-indigo-950 dark:text-indigo-100">{testCase.title}</p>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{readiness.hint}</p>
                {runnable && runnable._id !== item?._id && <p className="mt-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">Revision {runnable.revision || 1} đã duyệt vẫn có thể chạy</p>}
              </div>
              <div className="hidden text-xs text-slate-600 md:block dark:text-slate-300">{item ? <><span className="font-semibold">{item.engine}</span><span className="block">Revision {item.revision || 1}</span></> : '—'}</div>
              <div className="col-start-2 min-w-0 md:col-auto"><ScriptStatus script={item} /></div>
              {item && <div className="col-start-2 md:col-auto"><Button size="sm" variant="ghost" onClick={() => { if (!editorDirty || window.confirm('Bỏ các thay đổi chưa Validate?')) { setPreview(item); setEditorDirty(false) } }}>Mở</Button></div>}
            </div>
          })}
          {!scriptCases.length && <p className="p-8 text-center text-xs text-slate-500">Không có Test Case đã duyệt trong phạm vi hiện tại.</p>}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 dark:border-violet-900 dark:bg-violet-950/20"><div><p className="text-sm font-semibold">Script đã được quản lý riêng</p><p className="mt-1 text-sm text-slate-500">Sau khi Validate và duyệt, chuyển sang khu vực chạy mà không cần cuộn xuống trang.</p></div><Button disabled={!selectedCases.length} onClick={() => setSection('runs')}><Play className="h-4 w-4" />Chạy các case đã chọn</Button></div>
      {activeSection === 'scripts' && openRecording?.project === activeProject && createPortal(
        <div className="fixed inset-0 z-[140] flex flex-col bg-slate-950" role="dialog" aria-modal="true" aria-label="Ghi thao tác trình duyệt">
          <header className="space-y-1 border-b border-slate-700 p-4 text-slate-100">
            <h2 className="font-semibold">Ghi thao tác · {openRecording.engine}</h2>
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="rounded-md bg-violet-400/15 px-2 py-1 text-xs font-semibold text-violet-200">Test Case đang ghi</span>
              {recordingCase?.testCaseId && <span className="break-all text-sm font-semibold text-violet-200">{recordingCase.testCaseId}</span>}
              <span className="min-w-0 break-words text-lg font-semibold text-white">{recordingCase?.title || (recordingCaseDetails.isFetching ? 'Đang tải Test Case…' : 'Chưa tải được tên Test Case')}</span>
            </div>
            <p className="text-sm text-slate-300">Bấm Thu gọn bản ghi để quay lại sau. Bấm Dừng & lưu bản nháp hoặc Hủy bản ghi để kết thúc phiên. Chỉ nhập dữ liệu kiểm thử.</p>
          </header>
          <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,3fr)_minmax(0,2fr)] gap-2 p-2 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:grid-rows-[minmax(0,1fr)]">
            <RemoteManualBrowser recordingEngine={openRecording.engine} recordingPath={openRecording.path} onRecordingCode={setRecordingCode}
              onSuspendRecording={() => setOpenRecording(null)} onCancelRecording={closeRecording} onRecorded={(script) => {
              closeRecording()
              setPreview(script)
              setEditorDirty(false)
              qc.invalidateQueries({ queryKey: ['automation-scripts', activeProject] })
              toast.success('Đã lưu bản nháp ghi thao tác')
            }} />
            <RecordingSidePanels testCase={recordingCase} pending={recordingCaseDetails.isFetching} onRetry={() => recordingCaseDetails.refetch()} code={recordingCode} />
          </div>
        </div>, document.body)}
      {activeSection === 'scripts' && preview && createPortal(<div className="fixed inset-0 z-[130] flex justify-end bg-slate-950/55 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="Chi tiết Test Script" onMouseDown={(event) => { if (event.target === event.currentTarget) closePreview() }}><div className="flex h-full w-full max-w-[100rem] flex-col overflow-hidden bg-white shadow-2xl lg:w-[94vw] dark:bg-slate-950">
        <header className="max-h-[48dvh] shrink-0 overflow-y-auto border-b border-indigo-200 bg-indigo-50/80 dark:border-indigo-800 dark:bg-slate-950">
          <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-indigo-700 bg-gradient-to-r from-slate-950 via-indigo-950 to-violet-900 px-4 py-3 text-white" role="toolbar" aria-label="Thao tác Test Script">
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => validateScript.mutate()} disabled={validateScript.isPending}>
                <Check className="h-4 w-4" />{validateScript.isPending ? 'Đang kiểm tra…' : 'Lưu & Validate'}
              </Button>
              {preview.status === 'Validated' && <Button variant="outline" className="border-indigo-400 bg-indigo-900 text-indigo-50 hover:bg-indigo-800 dark:border-indigo-400 dark:bg-indigo-900 dark:text-indigo-50" disabled={editorDirty || trialRun.isPending} onClick={() => trialRun.mutate()}>
                <Play className="h-4 w-4" />Chạy thử
              </Button>}
              {canManage && preview.status === 'Validated' && <Button variant="outline" className="border-emerald-300 bg-emerald-100 text-emerald-950 hover:bg-emerald-200 disabled:border-indigo-500 disabled:bg-indigo-950 disabled:text-indigo-200 disabled:opacity-100 dark:border-emerald-400 dark:bg-emerald-100 dark:text-emerald-950" disabled={editorDirty || reviewScript.isPending || trialFor(preview)?.status !== 'Passed'} onClick={() => reviewScript.mutate({ status: 'Approved', reviewNote: 'Đã kiểm tra script và selector.' })}>
                <ShieldCheck className="h-4 w-4" />Duyệt script
              </Button>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canManage && ['Generated', 'Validated'].includes(preview.status) && <Button size="sm" variant="outline" className="border-rose-300/60 bg-rose-950 text-rose-100 hover:bg-rose-900 dark:border-rose-700 dark:bg-rose-950 dark:text-rose-100" onClick={() => { const note = window.prompt('Lý do từ chối script:'); if (note?.trim()) reviewScript.mutate({ status: 'Rejected', reviewNote: note }) }}><X className="h-3.5 w-3.5" />Từ chối</Button>}
              <Button size="sm" variant="outline" className="border-indigo-400/50 bg-indigo-900 text-indigo-50 hover:bg-indigo-800 dark:border-indigo-500/70 dark:bg-indigo-900 dark:text-indigo-50" onClick={async () => { try { await navigator.clipboard.writeText(preview.code); toast.success('Đã sao chép script') } catch { toast.error('Trình duyệt không cho phép sao chép. Hãy chọn nội dung thủ công.') } }}><Copy className="h-3.5 w-3.5" />Sao chép</Button>
              <Button size="sm" variant="outline" className="border-indigo-400/50 bg-indigo-900 text-indigo-50 hover:bg-indigo-800 dark:border-indigo-500/70 dark:bg-indigo-900 dark:text-indigo-50" onClick={() => download(preview)}><Download className="h-3.5 w-3.5" />Tải file</Button>
              <Button size="sm" variant="outline" className="border-indigo-400/50 bg-indigo-900 text-indigo-50 hover:bg-indigo-800 dark:border-indigo-500/70 dark:bg-indigo-900 dark:text-indigo-50" onClick={closePreview}><X className="h-4 w-4" />Đóng</Button>
            </div>
          </div>
          <div className="space-y-3 p-4">
            <div className="flex flex-wrap items-center gap-2 text-indigo-950 dark:text-indigo-100">
              <Code2 aria-hidden="true" className="h-5 w-5 shrink-0 text-violet-700 dark:text-violet-300" />
              <h3 className="min-w-0 break-all text-lg font-bold">{preview.filename}</h3>
              <Badge className="bg-indigo-200 text-indigo-950 dark:bg-indigo-800 dark:text-indigo-100">Revision {preview.revision || 1}</Badge>
            </div>
            <ScriptValidationSummary script={preview} dirty={editorDirty} />
            {!editorDirty && (
              <ScriptStatus compact script={{ ...preview, testCase: previewCase || preview.testCase }} />
            )}
            {preview.status === 'Validated' && <p className="rounded-lg border border-indigo-200 bg-indigo-100 px-3 py-2 text-sm text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-100"><strong>Chạy thử</strong> · {trialFor(preview)?.status || 'Chưa chạy'}{canManage && trialFor(preview)?.status !== 'Passed' && ' · Cần chạy thử Passed để duyệt'}</p>}
            {preview.generationSuggestions?.length > 0 && <details className="mt-2 rounded border p-2 text-xs"><summary>Gợi ý Test Case từ ảnh</summary><ul className="list-disc pl-5">{preview.generationSuggestions.map((item, index) => <li key={index}>{item}</li>)}</ul></details>}{preview.generationNote && <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">Lần sinh này chưa tạo được bước kiểm thử: {preview.generationNote}</p>}
            {preview.reviewNote && <p className="mt-3 rounded-md bg-slate-100 p-2 text-sm dark:bg-slate-900">Nhận xét: {preview.reviewNote}</p>}
          </div>
        </header>
        <ScriptPreviewWorkspace key={preview._id} script={preview} testCase={previewCase} dirty={editorDirty}
          onValidate={() => validateScript.mutate()} onChange={(code) => { setEditorDirty(true); setPreview({ ...preview, code, status: 'Generated' }) }} />
      </div></div>, document.body)}
      </>}
      {activeSection === 'runs' && <><div className="overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/20"><div className="p-4"><div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]"><Select value={runEnvironment} onChange={(e) => setRunEnvironment(e.target.value)}><option value="">Chọn môi trường sẵn sàng</option>{(envs.data || []).filter((x) => x.status === 'Ready').map((x) => <option key={x._id} value={x._id}>{x.name} · {x.targetUrl}</option>)}</Select><Button disabled={!previewRunnable || !runEnvironment || runTest.isPending} onClick={() => runTest.mutate()}><Play className="h-4 w-4" />{previewRunnable ? `Chạy ${previewRunnable.engine} · revision ${previewRunnable.revision || 1}` : 'Chọn script đã duyệt ở tab Test Script'}</Button></div><p className="mt-3 text-sm text-slate-500">Playwright và Selenium có khung xem trình duyệt khi chạy trên web.</p><div className="mt-3 grid gap-3 rounded-lg border border-emerald-200/70 bg-white/60 p-3 md:grid-cols-2 dark:border-emerald-900 dark:bg-slate-950/20"><div className="flex flex-wrap items-center gap-3">{['chromium'].map((browser) => <label key={browser} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={batchOptions.browsers.includes(browser)} onChange={(e) => setBatchOptions({ ...batchOptions, browsers: e.target.checked ? [...batchOptions.browsers, browser] : batchOptions.browsers.filter((item) => item !== browser) })} />{browser}</label>)}</div><Button disabled={!runEnvironment || !approvableSelected.length || !batchOptions.browsers.length || createBatch.isPending} onClick={() => createBatch.mutate()}><Workflow className="h-4 w-4" />{createBatch.isPending ? 'Đang tạo hàng đợi…' : `Chạy nhóm ${approvableSelected.length} script`}</Button></div><p className="mt-3 text-sm text-slate-600 dark:text-slate-300">Chọn Test Case tại tab <button type="button" className="font-semibold text-violet-600 hover:underline" onClick={() => setSection('scripts')}>Test Script</button>, sau đó quay lại đây để chạy theo nhóm.</p>{job.data && <div className="mt-3 flex items-center justify-between gap-3 rounded-md bg-emerald-100/60 px-3 py-2 text-sm dark:bg-emerald-950/30"><span>Job {job.data._id} · {job.data.executionTarget || 'Docker'} · {job.data.runnerMachine || 'đang chờ runner'}</span><span className="flex items-center gap-2"><Badge tone={job.data.status === 'Passed' ? 'green' : job.data.status === 'Failed' || job.data.status === 'Error' ? 'red' : 'amber'}>{job.data.status}</Badge>{['Queued', 'Preparing', 'Running', 'Collecting'].includes(job.data.status) && <Button size="sm" variant="outline" disabled={cancelRun.isPending} onClick={() => cancelRun.mutate()}><CircleStop className="h-3.5 w-3.5" />Dừng</Button>}</span></div>}</div></div>
      <AutomationRunHistory runs={runs.data || []} currentId={jobId} groupId={currentGroupId} onOpen={openRun} onRefresh={() => runs.refetch()} />
      {jobMode === 'multi' && job.data && <div className="mt-4 min-w-0 overflow-hidden rounded-xl border" aria-label="Theo dõi job Automation Lab"><div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 px-4 py-3 text-white"><div><p className="text-sm font-semibold">{job.data.trial ? 'Chạy thử revision' : 'Trình duyệt kiểm thử'}</p><p className="text-xs text-slate-300">{(engines.includes(job.data.engine) || job.data.engine === 'Cypress') && (!job.data.matrix?.browser || job.data.matrix.browser === 'chromium') ? 'Theo dõi trang và từng thao tác trong ETMS.' : 'Theo dõi tiến độ và xem bằng chứng sau lượt chạy.'}</p></div><Button disabled={job.data.trial || rerunJob.isPending || ['Queued', 'Preparing', 'Running', 'Collecting'].includes(job.data.status)} onClick={() => rerunJob.mutate()}>{rerunJob.isPending ? 'Đang gửi runner…' : 'Chạy lại & theo dõi'}</Button></div>{job.data.executionTarget === 'Desktop' ? <p className="p-4 text-sm">Lượt chạy cũ · {job.data.status}</p> : <AutomationLiveView key={jobId} runner={job.data} autoExpand={liveAutoOpenId === jobId} />}</div>}
      {jobArtifacts.length > 0 && <div className="mt-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800"><p className="text-sm font-semibold">Evidence & Trace</p><div className="mt-2 flex flex-wrap gap-2">{jobArtifacts.map((item, index) => <Button key={`${item.artifactType}-${item.name}-${index}`} size="sm" variant="outline" onClick={async () => { try { saveBlob(await automationLabApi.downloadEvidence(item.url), item.name || `${item.artifactType}-${index}`) } catch (error) { toast.error(error.message) } }}><Download className="h-3.5 w-3.5" />{item.artifactType} · {item.name}</Button>)}</div></div>}</>}
    </div></Card>}
  </div>
}
