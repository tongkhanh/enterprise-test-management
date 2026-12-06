/* eslint-disable react-hooks/set-state-in-effect */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, Bot, Box, Check, CircleStop, CloudCog, Code2, Copy, Download, Github, Globe2, Pencil, Play, Rocket, Server, Settings2, ShieldCheck, Workflow, X } from 'lucide-react'
import { toast } from 'sonner'
import { Link, useSearchParams } from 'react-router-dom'
import { automationLabApi, executionApi, testCaseApi, workspaceApi } from '@/api/client'
import { Badge, Button, Card, Input, Select } from '@/components/ui'
import { EmptyState, SectionTitle } from '@/components/common/PageKit'
import AutomationLiveView from '@/features/e2e/AutomationLiveView'
import RemoteManualBrowser from '@/features/e2e/RemoteManualBrowser'
import ScriptCoverageReview from './ScriptCoverageReview'
import AutomationRunHistory from './AutomationRunHistory'
import AutomationCodeEditor from './AutomationCodeEditor'
import ScriptStatus from './ScriptStatus'
import AutomationPreparation from './AutomationPreparation'
import { effectiveScriptSuite, groupScriptRevisions, scriptMatchesCase, scriptMatchesEnvironment } from './scriptSelection'

const statusTone = { Ready: 'green', Failed: 'red', Provisioning: 'amber', Stopped: 'slate', Draft: 'blue' }
const environmentStatusLabel = { Ready: 'Sẵn sàng', Failed: 'Kết nối lỗi', Provisioning: 'Đang kiểm tra', Stopped: 'Đã dừng', Draft: 'Bản nháp' }
const environmentStageLabel = { Local: 'Máy cá nhân', Development: 'Phát triển', Staging: 'Kiểm thử', Production: 'Thực tế' }
const engines = ['Playwright', 'Selenium', 'Cypress']
const missingInformationCodes = new Set(['NEEDS_INPUT', 'TARGET_URL_MISSING', 'STEPS_MISSING', 'MANUAL_STEP', 'LOCATOR_MISSING', 'MANUAL_TODO', 'TODO_INCOMPLETE', 'ASSERTION_MISSING', 'SCENARIO_NOT_COVERED'])
const runStatusLabel = { Queued: 'Đang chờ', Preparing: 'Đang chuẩn bị', Running: 'Đang chạy', Collecting: 'Đang thu thập kết quả', Passed: 'Passed', Failed: 'Failed', Error: 'Automation Error', Skipped: 'Skipped', Cancelled: 'Đã hủy' }

async function processCaseBatches(payload, operation) {
  const items = []
  const size = Object.values(payload.preparation?.cases || {}).some((item) => item.image) ? 4 : 20;
  for (let offset = 0; offset < payload.testCases.length; offset += size) {
    const testCases = payload.testCases.slice(offset, offset + size);
    const cases = Object.fromEntries(testCases.filter((id) => payload.preparation?.cases?.[id]).map((id) => [id, payload.preparation.cases[id]]));
    items.push(...(await operation({ ...payload, testCases, preparation: { ...payload.preparation, cases } })).items);
  }
  const succeeded = items.filter((item) => item.ok).length
  return { items, summary: { total: items.length, succeeded, failed: items.length - succeeded } }
}

function scriptReadiness(item) {
  if (!item) return { key: 'missing', label: 'Chưa có script', tone: 'amber', hint: 'Chọn Test Case rồi bấm Sinh script' }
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

export default function AutomationLabPage({ embedded = false, initialProject = '', onEnvironmentReady }) {
  const qc = useQueryClient()
  const [search, setSearch] = useSearchParams()
  const returnProfile = search.get('returnProfile') || ''
  const returnRun = search.get('run') || ''
  const requestedEnvironment = search.get('environment') || ''
  const linkedProject = search.get('project') || ''
  const e2eEnvironmentUrl = (projectId, environmentId) => { const params = new URLSearchParams({ project: projectId, environment: environmentId, step: 'runtime' }); if (returnProfile) params.set('profile', returnProfile); if (returnRun) params.set('run', returnRun); return `/test-execution?${params}` }
  const [project, setProject] = useState(initialProject)
  const [kind, setKind] = useState('StaticUrl')
  const [environment, setEnvironment] = useState({ name: '', stage: 'Staging', targetUrl: '', healthCheckPath: '', healthExpectedStatus: 200, healthExpectedText: '', integration: '', repository: '', ref: '', commitSha: '', pullRequest: '', runtimeFile: 'Dockerfile', containerPort: 3000, expiresInHours: 8, autoRetest: false })
  const [scriptForm, setScriptForm] = useState({ testCase: search.get('testCase') || '', engine: 'Playwright', environment: '' })
  const [recordingPath, setRecordingPath] = useState('')
  const [selectedCases, setSelectedCases] = useState([])
  const [suiteSelection, setSelectedSuite] = useState('')
  const [preparation, setPreparation] = useState({ systemProfile: '', cases: {} })
  const appliedRequestedCase = useRef(null)
  const autoSelectedCase = useRef(null)
  const [generationSummary, setGenerationSummary] = useState(null)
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
  const [repoSearch, setRepoSearch] = useState('')
  const [repoVisibility, setRepoVisibility] = useState('all')
  const [repoPage, setRepoPage] = useState(1)
  const projects = useQuery({ queryKey: ['projects'], queryFn: workspaceApi.projects })
  const activeProject = project || search.get('project') || projects.data?.[0]?._id || ''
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
  useEffect(() => { autoSelectedCase.current = null; setSelectedCases([]); setSelectedSuite(''); setPreparation({ systemProfile: '', cases: {} }); setGenerationSummary(null); setScriptForm((current) => ({ ...current, environment: '' })); setBatchOptions({ browsers: ['chromium'] }) }, [activeProject, returnRun])
  const integrations = useQuery({ queryKey: ['integrations', activeProject], queryFn: () => workspaceApi.integrations(activeProject), enabled: Boolean(activeProject) })
  const githubConnections = useMemo(() => (integrations.data || []).filter((x) => x.provider === 'GitHub'), [integrations.data])
  const github = useMemo(() => githubConnections.filter((x) => x.status === 'Connected'), [githubConnections])
  const repos = useQuery({ queryKey: ['github-repos', environment.integration, repoPage], queryFn: () => automationLabApi.githubRepos(environment.integration, { page: repoPage, perPage: 24 }), enabled: Boolean(environment.integration) })
  const repoItems = useMemo(() => repos.data?.items || [], [repos.data?.items])
  const filteredRepos = useMemo(() => repoItems.filter((item) => (repoVisibility === 'all' || (repoVisibility === 'private' ? item.private : !item.private)) && item.fullName.toLowerCase().includes(repoSearch.trim().toLowerCase())), [repoItems, repoSearch, repoVisibility])
  const repo = repoItems.find((x) => x.fullName === environment.repository)
  const branches = useQuery({ queryKey: ['github-branches', environment.integration, environment.repository], queryFn: () => { const [owner, name] = environment.repository.split('/'); return automationLabApi.githubBranches(environment.integration, owner, name) }, enabled: Boolean(environment.integration && environment.repository) })
  const commits = useQuery({ queryKey: ['github-commits', environment.integration, environment.repository, environment.ref], queryFn: () => { const [owner, name] = environment.repository.split('/'); return automationLabApi.githubCommits(environment.integration, owner, name, environment.ref) }, enabled: Boolean(environment.integration && environment.repository && environment.ref) })
  const runtimeFiles = useQuery({ queryKey: ['github-runtime-files', environment.integration, environment.repository, environment.ref], queryFn: () => { const [owner, name] = environment.repository.split('/'); return automationLabApi.githubRuntimeFiles(environment.integration, owner, name, environment.ref) }, enabled: Boolean(environment.integration && environment.repository && environment.ref) })
  const runtimeOptions = useMemo(() => runtimeFiles.data || [], [runtimeFiles.data])
  const hasRunnableRuntime = runtimeOptions.some((item) => item.path === environment.runtimeFile)
  const usesGeneratedRuntime = environment.runtimeFile === 'ETMS.generated.Node.Dockerfile'
  const docker = useQuery({ queryKey: ['docker-status'], queryFn: automationLabApi.dockerStatus })
  const envs = useQuery({ queryKey: ['test-environments', activeProject], queryFn: () => automationLabApi.environments(activeProject), enabled: Boolean(activeProject), refetchInterval: (q) => selectedEnv || q.state.data?.some((x) => x.status === 'Provisioning') ? 2000 : false })
  const readyEnvironments = useMemo(() => (envs.data || []).filter((item) => item.status === 'Ready' && item.targetUrl), [envs.data])
  const requestedReadyEnvironment = activeProject === linkedProject
    ? readyEnvironments.find((item) => String(item._id) === requestedEnvironment)?._id
    : undefined
  useEffect(() => {
    if (requestedReadyEnvironment) {
      setScriptForm((current) => ({ ...current, environment: requestedReadyEnvironment }))
      setPreparation({ systemProfile: '', cases: {} })
    }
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
  const previewReadiness = preview ? scriptReadiness({ ...preview, testCase: previewCase || preview.testCase }) : null
  const job = useQuery({ queryKey: ['automation-job', jobMode, jobId], queryFn: () => jobMode === 'multi' ? automationLabApi.run(jobId) : automationLabApi.job(jobId), enabled: Boolean(jobId), refetchInterval: (q) => ['Queued', 'Preparing', 'Running', 'Collecting'].includes(q.state.data?.status) ? 1500 : false })
  const runs = useQuery({ queryKey: ['automation-runs', activeProject], queryFn: () => automationLabApi.runs(activeProject), enabled: Boolean(activeProject), refetchInterval: (query) => query.state.data?.some((run) => ['Queued', 'Preparing', 'Running', 'Collecting'].includes(run.status)) ? 2000 : false })
  const trialFor = (script) => (runs.data || []).find((run) => run.trial && run.script?._id === script._id && run.approvedCodeHash === script.codeHash && run.engine === script.engine && run.targetUrl === script.runtimeUrl)
  const reviewedCandidates = validatedSelected.filter((script) => trialFor(script)?.status === 'Passed')
  const openRun = (run) => { if (!run) { setCurrentGroupId(''); return } setLiveAutoOpenId(''); setJobMode('multi'); setJobId(run._id); setPreview(null); setEditorDirty(false); setSearch((current) => { const next = new URLSearchParams(current); next.set('project', activeProject); next.set('job', run._id); next.set('section', 'runs'); return next }, { replace: true }) }
  const builds = useQuery({ queryKey: ['environment-builds', selectedEnv?._id], queryFn: () => automationLabApi.environmentBuilds(selectedEnv._id), enabled: Boolean(selectedEnv?._id), refetchInterval: (q) => q.state.data?.some((x) => ['Queued', 'Cloning', 'Building', 'Starting', 'HealthChecking'].includes(x.status)) ? 2000 : false })
  const secrets = useQuery({ queryKey: ['environment-secrets', selectedEnv?._id], queryFn: () => automationLabApi.environmentSecrets(selectedEnv._id), enabled: Boolean(selectedEnv?._id) })
  const jobArtifacts = Object.entries(job.data?.result?.artifacts || {}).flatMap(([type, items]) => (Array.isArray(items) ? items : items ? [items] : []).map((item) => ({ ...item, artifactType: type })))

  const createEnv = useMutation({ mutationFn: async () => { const runtimePath = environment.runtimeFile || 'Dockerfile'; const slash = runtimePath.lastIndexOf('/'); const value = await automationLabApi.createEnvironment({ project: activeProject, name: environment.name, stage: environment.stage, kind, targetUrl: kind === 'StaticUrl' ? environment.targetUrl : '', healthCheckPath: environment.healthCheckPath, healthExpectedStatus: Number(environment.healthExpectedStatus), healthExpectedText: environment.healthExpectedText, expiresAt: kind === 'DockerGitHub' && Number(environment.expiresInHours) > 0 ? new Date(Date.now() + Number(environment.expiresInHours) * 3600000).toISOString() : null, integration: kind === 'DockerGitHub' ? environment.integration : null, repository: kind === 'DockerGitHub' ? { fullName: environment.repository, cloneUrl: repo?.cloneUrl, ref: environment.ref || repo?.defaultBranch, commitSha: environment.commitSha, pullRequestNumber: environment.pullRequest ? Number(environment.pullRequest) : null } : undefined, docker: kind === 'DockerGitHub' ? { containerPort: Number(environment.containerPort), dockerfile: runtimePath, context: slash >= 0 ? runtimePath.slice(0, slash) : '.' } : undefined, autoRetest: environment.autoRetest }); await automationLabApi.provision(value._id); return value }, onSuccess: (value) => { toast.success(kind === 'StaticUrl' ? 'Đã lưu. Hệ thống đang kiểm tra kết nối và phân tích website.' : 'Đã xếp hàng build. Hệ thống sẽ kiểm tra kết nối và phân tích website sau khi khởi động.'); setCreatedEnvironment(value); setSelectedEnv(value); setEnvironment((x) => ({ ...x, name: '' })); qc.invalidateQueries({ queryKey: ['test-environments', activeProject] }); qc.invalidateQueries({ queryKey: ['environment-builds', value._id] }) }, onError: (e) => toast.error(e.message) })
  const updateEnv = useMutation({ mutationFn: () => automationLabApi.updateEnvironment(editingEnv._id, { name: editingEnv.name, stage: editingEnv.stage, targetUrl: editingEnv.targetUrl, healthCheckPath: editingEnv.healthCheckPath, healthExpectedStatus: Number(editingEnv.healthExpectedStatus), healthExpectedText: editingEnv.healthExpectedText }), onSuccess: (value) => { setEditingEnv(null); setSelectedEnv((current) => current?._id === value._id ? value : current); qc.invalidateQueries({ queryKey: ['test-environments', activeProject] }); toast.success('Đã cập nhật cấu hình. Hãy kiểm tra lại môi trường.') }, onError: (e) => toast.error(e.message) })
  const provision = useMutation({ mutationFn: automationLabApi.provision, onMutate: (id) => { const item = (envs.data || []).find((entry) => entry._id === id); if (item) setSelectedEnv(item) }, onSuccess: (_value, id) => { const item = (envs.data || []).find((entry) => entry._id === id); toast.success(item?.kind === 'StaticUrl' ? 'Đang kiểm tra kết nối website' : 'Đang dựng và kiểm tra môi trường'); qc.invalidateQueries({ queryKey: ['test-environments', activeProject] }); qc.invalidateQueries({ queryKey: ['environment-builds', id] }) }, onError: (e) => toast.error(e.message) })
  const cancelBuild = useMutation({ mutationFn: (buildId) => automationLabApi.cancelEnvironmentBuild(selectedEnv._id, buildId), onSuccess: () => { qc.invalidateQueries({ queryKey: ['test-environments', activeProject] }); qc.invalidateQueries({ queryKey: ['environment-builds', selectedEnv?._id] }); toast.success('Đã yêu cầu dừng build') }, onError: (e) => toast.error(e.message) })
  const stop = useMutation({ mutationFn: automationLabApi.stop, onSuccess: () => qc.invalidateQueries({ queryKey: ['test-environments', activeProject] }), onError: (e) => toast.error(e.message) })
  const inputPayload = { project: activeProject, testCases: selectedCases, engine: scriptForm.engine, environment: scriptForm.environment, preparation, manualOnly: true }
  const inputKey = JSON.stringify(inputPayload)
  const checkInputs = useMutation({
    mutationFn: ({ payload }) => processCaseBatches(payload, automationLabApi.checkScriptInputs),
    onError: (error) => toast.error(error.message),
  })
  const checks = checkInputs.variables?.key === inputKey
    ? Object.fromEntries((checkInputs.data?.items || []).map((item) => [item.testCase, item]))
    : {}
  const readyToGenerate = selectedCases;
  const generationEnvironment = readyEnvironments.find((item) => item._id === scriptForm.environment)
  const generationBlocker = !selectedSuite ? 'Chọn Test Suite để bắt đầu.'
    : !generationEnvironment ? 'Chọn môi trường sẵn sàng để sinh script.'
      : !readyToGenerate.length ? 'Chọn ít nhất một Test Case bên dưới.' : ''
  const exportSuite = useMutation({
    mutationFn: () => automationLabApi.exportSuite(selectedSuite, selectedLatestScripts.map((script) => script._id)),
    onSuccess: (result) => saveBlob(result, 'automation-suite.zip'),
    onError: (error) => toast.error(error.message),
  });
  const bulkGenerate = useMutation({ mutationFn: () => processCaseBatches({ ...inputPayload, testCases: readyToGenerate }, automationLabApi.generateScriptsBulk), onMutate: () => setGenerationSummary(null), onSuccess: (value) => { const created = value.items.filter((item) => item.ok).map((item) => item.value); const ready = created.filter((item) => item.status === 'Validated').length; const needsInput = created.filter((item) => (item.validation || []).some((issue) => issue.level === 'error' && missingInformationCodes.has(issue.code))).length; const needsRepair = created.length - ready - needsInput; setGenerationSummary({ total: value.summary.total, ready, needsInput, needsRepair, failed: value.summary.failed, errors: value.items.filter((item) => !item.ok).map((item) => ({ title: scriptCases.find((testCase) => String(testCase._id) === String(item.testCase))?.title || 'Test Case', message: item.error })) }); qc.invalidateQueries({ queryKey: ['automation-scripts', activeProject] }); const currentCaseId = String(preview?.testCase?._id || preview?.testCase || ''); const nextPreview = created.find((item) => String(item.testCase?._id || item.testCase) === currentCaseId) || created[0]; if (nextPreview) { setPreview(nextPreview); setEditorDirty(false) } else if (value.summary.failed) { setPreview(null); setEditorDirty(false) } if (created.length) toast.success(ready ? `${ready} script đã sinh, cần chạy thử` : 'Đã tạo bản nháp; cần bổ sung thông tin trước khi duyệt'); if (value.summary.failed) toast.error(value.items.find((item) => !item.ok)?.error || `${value.summary.failed} Test Case không thể xử lý`) }, onError: (e) => toast.error(e.message) })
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
  const saveSecret = useMutation({ mutationFn: () => automationLabApi.upsertEnvironmentSecret(selectedEnv._id, secret), onSuccess: () => { setSecret({ name: '', value: '' }); checkInputs.reset(); qc.invalidateQueries({ queryKey: ['environment-secrets', selectedEnv?._id] }); toast.success('Đã mã hoá và lưu secret') }, onError: (e) => toast.error(e.message) })
  const deleteSecret = useMutation({ mutationFn: (id) => automationLabApi.deleteEnvironmentSecret(selectedEnv._id, id), onSuccess: () => { qc.invalidateQueries({ queryKey: ['environment-secrets', selectedEnv?._id] }); checkInputs.reset(); toast.success('Đã xóa secret') }, onError: (e) => toast.error(e.message) })
  const cancelRun = useMutation({ mutationFn: () => automationLabApi.cancelRun(jobId), onSuccess: () => { qc.invalidateQueries({ queryKey: ['automation-job', jobMode, jobId] }); toast.success('Đã yêu cầu dừng automation') }, onError: (e) => toast.error(e.message) })
  const verifyGitHub = useMutation({ mutationFn: (id) => workspaceApi.testIntegration(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ['integrations', activeProject] }); toast.success('Kết nối GitHub đã được xác thực. Bạn có thể chọn repository.') }, onError: (e) => { qc.invalidateQueries({ queryKey: ['integrations', activeProject] }); toast.error(e.message) } })

  useEffect(() => {
    if (kind === 'DockerGitHub' && github.length === 1 && !environment.integration) setEnvironment((current) => ({ ...current, integration: github[0]._id }))
  }, [kind, github, environment.integration])
  useEffect(() => {
    const items = repoItems
    if (kind === 'DockerGitHub' && !repos.data?.hasMore && items.length === 1 && !environment.repository) setEnvironment((current) => ({ ...current, repository: items[0].fullName }))
  }, [kind, repos.data, repoItems, environment.repository])
  useEffect(() => {
    if (!repo) return
    setEnvironment((current) => ({ ...current, ref: current.ref || repo.defaultBranch || 'main', name: current.name || `${repo.fullName} · ${repo.defaultBranch || 'main'}` }))
  }, [repo])
  useEffect(() => {
    if (!runtimeFiles.isSuccess || !runtimeOptions.length) return
    if (!runtimeOptions.some((item) => item.path === environment.runtimeFile)) setEnvironment((current) => ({ ...current, runtimeFile: runtimeOptions[0].path }))
  }, [runtimeFiles.isSuccess, runtimeOptions, environment.runtimeFile])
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

    {(embedded || activeSection === 'environment') && <Card className="automation-environment overflow-hidden border-blue-200 shadow-none dark:border-slate-800"><div className="flex items-center justify-between gap-4 border-b border-blue-200/70 bg-blue-100/60 px-5 py-4 dark:border-slate-800 dark:bg-blue-950/25"><div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-600 text-white shadow-sm"><Server className="h-5 w-5" /></span><SectionTitle title="Môi trường kiểm thử" description="Kết nối, kiểm tra và phân tích website trước khi đưa vào sử dụng." /></div>{kind === 'DockerGitHub' ? <Badge tone={docker.data?.available ? 'green' : 'amber'}>{docker.data?.available ? 'Docker sẵn sàng' : 'Docker chưa sẵn sàng'}</Badge> : <Badge tone="green">Không cần Docker</Badge>}</div><div className="p-5 sm:p-6">
      <div className="mt-5 grid gap-3 md:grid-cols-2">
        <button type="button" onClick={() => setKind('StaticUrl')} className={`rounded-xl border p-4 text-left transition ${kind === 'StaticUrl' ? 'border-blue-500 bg-blue-100/80 ring-2 ring-blue-200 dark:bg-blue-950/30 dark:ring-blue-950' : 'border-blue-200 bg-blue-50/60 hover:border-blue-400 dark:border-slate-800 dark:bg-slate-900/40'}`}><Globe2 className="h-5 w-5 text-blue-600" /><div className="mt-3 flex items-center gap-2"><p className="text-sm font-semibold">Kết nối website đang chạy</p><Badge tone="green">Khuyến nghị</Badge></div><p className="mt-1 text-xs leading-5 text-slate-500">Dùng URL local, development, staging hoặc website đã deploy.</p></button>
        <button type="button" onClick={() => setKind('DockerGitHub')} className={`rounded-xl border p-4 text-left transition ${kind === 'DockerGitHub' ? 'border-violet-500 bg-violet-100/80 ring-2 ring-violet-200 dark:bg-violet-950/30 dark:ring-violet-950' : 'border-violet-200 bg-violet-50/60 hover:border-violet-400 dark:border-slate-800 dark:bg-slate-900/40'}`}><Github className="h-5 w-5 text-violet-600" /><p className="mt-3 text-sm font-semibold">Dựng website từ mã nguồn</p><p className="mt-1 text-xs leading-5 text-slate-500">Dùng GitHub và Docker để dựng đúng branch hoặc commit cần kiểm thử.</p></button>
      </div>
      <div className="mt-5 border-t border-blue-200/70 pt-5 dark:border-slate-800">
        <div className="grid gap-4 md:grid-cols-3"><div><label className="label">Tên dễ nhớ</label><Input placeholder={kind === 'DockerGitHub' ? 'Tự đặt theo repository' : 'Ví dụ: Staging e-Learning'} value={environment.name} onChange={(e) => setEnvironment({ ...environment, name: e.target.value })} /></div><div><label className="label">Loại môi trường</label><Select value={environment.stage} onChange={(e) => setEnvironment({ ...environment, stage: e.target.value })}><option value="Local">Máy cá nhân</option><option value="Development">Phát triển</option><option value="Staging">Kiểm thử</option><option value="Production">Thực tế</option></Select></div>{kind === 'StaticUrl' && <div><label className="label">Địa chỉ website</label><Input placeholder="http://localhost/foodrush/" value={environment.targetUrl} onChange={(e) => setEnvironment({ ...environment, targetUrl: e.target.value })} /><p className="mt-1 text-[11px] leading-4 text-slate-500">Địa chỉ website mà Test Case sẽ chạy trên đó.</p></div>}</div>
        <details className="group mt-4 rounded-xl border border-slate-200 p-4 dark:border-slate-800"><summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium">Điều kiện xác nhận môi trường sẵn sàng <Settings2 className="h-4 w-4 text-slate-400 transition group-open:rotate-90" /></summary><p className="mt-2 text-xs text-slate-500">Để trống đường dẫn kiểm tra để dùng địa chỉ website ở trên. Môi trường chỉ được đánh dấu sẵn sàng khi mã phản hồi và nội dung khớp.</p><div className="mt-4 grid gap-3 md:grid-cols-3"><div><label className="label">Đường dẫn kiểm tra</label><Input placeholder="/health hoặc để trống" value={environment.healthCheckPath} onChange={(e) => setEnvironment({ ...environment, healthCheckPath: e.target.value })} /></div><div><label className="label">Mã HTTP mong đợi</label><Input type="number" min="100" max="599" value={environment.healthExpectedStatus} onChange={(e) => setEnvironment({ ...environment, healthExpectedStatus: e.target.value })} /></div><div><label className="label">Nội dung phản hồi cần có (không bắt buộc)</label><Input placeholder='Ví dụ: "status":"ok"' value={environment.healthExpectedText} onChange={(e) => setEnvironment({ ...environment, healthExpectedText: e.target.value })} /></div></div>{kind === 'DockerGitHub' && <div className="mt-3 max-w-56"><label className="label">Tự dừng sau (giờ)</label><Input type="number" min="1" max="168" value={environment.expiresInHours} onChange={(e) => setEnvironment({ ...environment, expiresInHours: e.target.value })} /></div>}</details>
        {kind === 'DockerGitHub' && <>
          {integrations.isPending ? <p className="mt-4 text-sm text-slate-500">Đang kiểm tra kết nối GitHub…</p> : integrations.isError ? <p className="mt-4 text-sm text-rose-600">Không tải được kết nối GitHub. Vui lòng thử lại hoặc kiểm tra Settings.</p> : !github.length ? <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/30"><p className="text-sm font-semibold text-amber-900 dark:text-amber-100">{githubConnections.length ? 'GitHub đã được lưu nhưng chưa được xác thực.' : 'Chưa có kết nối GitHub cho Project này.'}</p><p className="mt-1 text-xs leading-5 text-amber-800 dark:text-amber-200">{githubConnections.length ? 'Credential đã được lưu; hãy kiểm tra một lần để xác thực quyền truy cập repository.' : 'Kết nối GitHub trước, sau đó quay lại đây để tiếp tục.'}</p><div className="mt-3 flex flex-wrap gap-2">{githubConnections.map((connection) => <Button key={connection._id} size="sm" disabled={verifyGitHub.isPending} onClick={() => verifyGitHub.mutate(connection._id)}>{verifyGitHub.isPending ? 'Đang kiểm tra…' : `Kiểm tra ${connection.displayName}`}</Button>)}<Button size="sm" variant="outline" asChild><Link to="/settings#integrations">Mở Settings</Link></Button></div></div> : <>
            <div className="mt-4 space-y-4"><div><p className="label">Kết nối GitHub</p><div className="grid gap-2 sm:grid-cols-2">{github.map((connection) => <button key={connection._id} type="button" onClick={() => { setRepoPage(1); setRepoSearch(''); setEnvironment({ ...environment, integration: connection._id, repository: '', ref: '', commitSha: '', pullRequest: '' }) }} className={`flex min-h-14 items-center gap-3 rounded-xl border px-4 text-left transition ${environment.integration === connection._id ? 'border-violet-500 bg-violet-50 ring-2 ring-violet-100 dark:bg-violet-950/30 dark:ring-violet-950' : 'border-slate-200 bg-white hover:border-violet-300 dark:border-slate-800 dark:bg-slate-950'}`}><Github className="h-5 w-5 text-violet-600" /><span><b className="block text-sm">{connection.displayName}</b><span className="text-xs text-slate-500">Đã xác thực</span></span>{environment.integration === connection._id && <Check className="ml-auto h-4 w-4 text-violet-600" />}</button>)}</div></div><div><div className="flex flex-wrap items-end justify-between gap-3"><div><p className="label">Ứng dụng cần kiểm thử</p><p className="text-xs text-slate-500">Hiển thị 24 repository gần cập nhật nhất mỗi lần.</p></div><div className="flex gap-2"><button type="button" onClick={() => setRepoVisibility('all')} className={`rounded-full px-3 py-1.5 text-xs font-medium ${repoVisibility === 'all' ? 'bg-violet-600 text-white' : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>Tất cả</button><button type="button" onClick={() => setRepoVisibility('private')} className={`rounded-full px-3 py-1.5 text-xs font-medium ${repoVisibility === 'private' ? 'bg-violet-600 text-white' : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>Private</button><button type="button" onClick={() => setRepoVisibility('public')} className={`rounded-full px-3 py-1.5 text-xs font-medium ${repoVisibility === 'public' ? 'bg-violet-600 text-white' : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>Public</button></div></div><Input className="mt-3" value={repoSearch} onChange={(event) => setRepoSearch(event.target.value)} placeholder="Tìm repository trong nhóm đang xem…" />{repos.isPending ? <div className="mt-3 rounded-xl border border-dashed p-4 text-sm text-slate-500">Đang lấy danh sách ứng dụng…</div> : <><div className="mt-3 grid gap-2 sm:grid-cols-2">{filteredRepos.map((item) => <button key={item.id} type="button" onClick={() => setEnvironment({ ...environment, repository: item.fullName, ref: '', commitSha: '', pullRequest: '' })} className={`flex min-h-16 items-center gap-3 rounded-xl border px-4 text-left transition ${environment.repository === item.fullName ? 'border-violet-500 bg-violet-50 ring-2 ring-violet-100 dark:bg-violet-950/30 dark:ring-violet-950' : 'border-slate-200 bg-white hover:border-violet-300 dark:border-slate-800 dark:bg-slate-950'}`}><Box className="h-5 w-5 text-slate-500" /><span><b className="block text-sm">{item.fullName}</b><span className="text-xs text-slate-500">{item.defaultBranch || 'main'} · {item.private ? 'Private' : 'Public'}</span></span>{environment.repository === item.fullName && <Check className="ml-auto h-4 w-4 text-violet-600" />}</button>)}{environment.integration && !filteredRepos.length && <p className="rounded-xl border border-dashed p-4 text-sm text-slate-500">Không có repository khớp với bộ lọc này.</p>}</div><div className="mt-3 flex items-center justify-between gap-3 text-xs text-slate-500"><span>Trang {repos.data?.page || 1}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={repoPage === 1} onClick={() => setRepoPage((page) => Math.max(1, page - 1))}>Trước</Button><Button size="sm" variant="outline" disabled={!repos.data?.hasMore} onClick={() => setRepoPage((page) => page + 1)}>Xem thêm</Button></div></div></>}</div></div>
            {environment.repository && runtimeFiles.isSuccess && !runtimeOptions.length ? <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"><p className="font-semibold">Repository này chưa có cấu hình để Docker chạy.</p><p className="mt-1 text-xs leading-5">Docker chỉ cần khi muốn dựng ứng dụng để chạy E2E. Bạn vẫn có thể phân tích source để tạo Use Case, User Story, Test Case và Test Plan mà không cần Dockerfile.</p><div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="outline" asChild><Link to={`/ai-generator?project=${activeProject}&mode=github&integration=${encodeURIComponent(environment.integration)}&repository=${encodeURIComponent(environment.repository)}&ref=${encodeURIComponent(environment.ref)}`}><Github className="h-3.5 w-3.5" />Phân tích source để tạo tài liệu</Link></Button><Button size="sm" variant="outline" onClick={() => setKind('StaticUrl')}><Globe2 className="h-3.5 w-3.5" />Dùng URL staging để chạy E2E</Button></div></div> : environment.repository && <div className={`mt-4 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-3 text-sm ${usesGeneratedRuntime ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100' : 'border-violet-200 bg-violet-50 dark:border-violet-900 dark:bg-violet-950/30'}`}><Check className={`h-4 w-4 ${usesGeneratedRuntime ? 'text-amber-600' : 'text-violet-600'}`} /><span><b>{environment.repository}</b> sẽ chạy từ nhánh <b>{environment.ref || repo?.defaultBranch || 'mặc định'}</b>. {usesGeneratedRuntime ? 'ETMS sẽ tạo Dockerfile Node.js tạm từ package.json; nên thêm Dockerfile riêng cho môi trường ổn định.' : 'Dùng cấu hình chạy có sẵn trong repository.'}</span></div>}
            <details className="group mt-4 rounded-xl border border-slate-200 p-4 dark:border-slate-800"><summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium">Tuỳ chỉnh phiên bản và cách chạy <Settings2 className="h-4 w-4 text-slate-400 transition group-open:rotate-90" /></summary><p className="mt-2 text-xs text-slate-500">Mặc định là branch chính, phiên bản mới nhất và cấu hình chạy tìm thấy trong repository.</p><div className="mt-4 space-y-4"><div><p className="label">Branch</p><div className="flex flex-wrap gap-2">{(branches.data || []).map((item) => <button key={item.sha} type="button" onClick={() => setEnvironment({ ...environment, ref: item.name, commitSha: '', pullRequest: '' })} className={`rounded-full border px-3 py-2 text-xs font-medium ${environment.ref === item.name ? 'border-violet-500 bg-violet-600 text-white' : 'border-slate-200 hover:border-violet-300 dark:border-slate-700'}`}>{item.name}</button>)}</div></div><div><p className="label">Phiên bản</p><div className="grid gap-2 sm:grid-cols-2">{[{ key: '', title: 'Phiên bản mới nhất', detail: `Theo ${environment.ref || 'branch mặc định'}` }, ...(commits.data || []).slice(0, 4).map((item) => ({ key: item.sha, title: item.sha.slice(0, 8), detail: item.message.split('\n')[0] }))].map((item) => <button key={item.key || 'latest'} type="button" onClick={() => setEnvironment({ ...environment, commitSha: item.key })} className={`min-h-14 rounded-lg border px-3 text-left ${environment.commitSha === item.key ? 'border-violet-500 bg-violet-50 dark:bg-violet-950/30' : 'border-slate-200 hover:border-violet-300 dark:border-slate-800'}`}><b className="block text-xs">{item.title}</b><span className="block truncate text-[11px] text-slate-500">{item.detail}</span></button>)}</div></div><div><p className="label">Cách chạy</p>{runtimeFiles.isPending ? <p className="text-xs text-slate-500">Đang kiểm tra Dockerfile / Compose…</p> : <div className="grid gap-2 sm:grid-cols-2">{runtimeOptions.map((item) => <button key={item.path} type="button" onClick={() => setEnvironment({ ...environment, runtimeFile: item.path })} className={`min-h-12 rounded-lg border px-3 text-left text-xs font-medium ${environment.runtimeFile === item.path ? 'border-violet-500 bg-violet-50 dark:bg-violet-950/30' : 'border-slate-200 hover:border-violet-300 dark:border-slate-800'}`}>{item.type === 'GeneratedNode' ? 'Tạo Dockerfile Node.js tạm' : `${item.type} · ${item.path}`}</button>)}</div>}</div><div className="max-w-48"><label className="label">Cổng ứng dụng</label><Input type="number" value={environment.containerPort} onChange={(e) => setEnvironment({ ...environment, containerPort: e.target.value })} /></div></div></details>
            <label className="mt-4 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300"><input type="checkbox" checked={environment.autoRetest} onChange={(e) => setEnvironment({ ...environment, autoRetest: e.target.checked })} />Tự chạy lại automation khi có Push hoặc Pull Request</label>
          </>}
        </>}
        <div className="mt-5 flex flex-wrap items-center gap-3"><Button disabled={!activeProject || !environment.name || createEnv.isPending || Number(environment.healthExpectedStatus) < 100 || Number(environment.healthExpectedStatus) > 599 || (kind === 'DockerGitHub' && !docker.data?.available) || (kind === 'StaticUrl' ? !environment.targetUrl : !environment.integration || !environment.repository || !environment.ref || !hasRunnableRuntime)} onClick={() => createEnv.mutate()}><CloudCog className="h-4 w-4" />{createEnv.isPending ? 'Đang chuẩn bị…' : kind === 'DockerGitHub' ? 'Build và kiểm tra môi trường' : 'Kiểm tra và lưu'}</Button><p className="text-xs text-slate-500">{kind === 'DockerGitHub' && !docker.data?.available ? 'Cần khởi động Docker trước khi build từ mã nguồn.' : 'Sau khi kết nối thành công: Kiểm tra kết nối → Phân tích website → Sẵn sàng.'}</p></div>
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

    {!embedded && ['scripts', 'runs'].includes(activeSection) && <Card className={`automation-script overflow-hidden shadow-none dark:border-slate-800 ${activeSection === 'runs' ? 'border-emerald-200' : 'border-violet-200'}`}><div className={`flex flex-wrap items-center justify-between gap-4 border-b px-5 py-4 dark:border-slate-800 ${activeSection === 'runs' ? 'border-emerald-200/70 bg-emerald-100/60 dark:bg-emerald-950/25' : 'border-violet-200/70 bg-violet-100/60 dark:bg-violet-950/25'}`}><div className="flex items-center gap-3"><span className={`grid h-10 w-10 place-items-center rounded-xl text-white shadow-sm ${activeSection === 'runs' ? 'bg-emerald-600' : 'bg-violet-600'}`}>{activeSection === 'runs' ? <Rocket className="h-5 w-5" /> : <Code2 className="h-5 w-5" />}</span><SectionTitle title={activeSection === 'runs' ? 'Chạy automation & kết quả' : 'Chuẩn bị Test Script'} description={activeSection === 'runs' ? 'Chạy script đã duyệt, theo dõi runner và xem evidence.' : 'Chọn Test Case, sinh script và kiểm tra trước khi gửi duyệt.'} /></div><div className="flex flex-wrap gap-2">{activeSection === 'scripts' && <Button asChild variant="outline"><Link to={`/test-scripts?project=${activeProject}`}>Thư viện Test Script</Link></Button>}{returnRun && <Button asChild variant="outline"><Link to={`/test-execution?${runParams}`}>Quay lại Test Run</Link></Button>}</div></div><div className="p-5">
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
                  setSelectedSuite(event.target.value); setSelectedCases([]); setPreparation({ systemProfile: '', cases: {} }); setGenerationSummary(null)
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
                setScriptForm((current) => ({ ...current, environment: event.target.value }))
                setPreparation((current) => ({ ...current, shared: undefined, cases: {} }))
              }}>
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
              {generationBlocker && <p className="mt-1 max-w-prose text-sm text-indigo-900 dark:text-indigo-200">{generationBlocker}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex min-h-10 items-center gap-2 rounded-lg bg-indigo-50 px-3 text-sm font-semibold dark:bg-indigo-950">
                <input type="checkbox" className="h-4 w-4 accent-violet-600" disabled={!selectedSuite || !selectableCaseCount} checked={allCasesSelected} onChange={(event) => {
                  autoSelectedCase.current = null
                  setSelectedCases(event.target.checked ? selectableScriptCases.map((item) => item._id) : [])
                }} />
                Chọn tất cả{selectedSuite && selectableCaseCount > 0 ? ` ${selectableCaseCount}` : ''} Test Case
              </label>
              {scriptForm.engine === 'Playwright'
                ? <Button disabled={!generationEnvironment || selectedCases.length !== 1 || Boolean(recordingPath)} onClick={() => {
                  if (editorDirty && !window.confirm('Bỏ các thay đổi chưa Validate?')) return
                  setRecordingPath(`/automation-recordings/${selectedCases[0]}/${generationEnvironment._id}/${crypto.randomUUID()}`)
                }}><Code2 className="h-4 w-4" />Ghi thao tác bằng Playwright</Button>
                : <Button disabled={Boolean(generationBlocker) || checkInputs.isPending || bulkGenerate.isPending} onClick={() => bulkGenerate.mutate()}>
                  <Code2 className="h-4 w-4" />{bulkGenerate.isPending ? 'Đang tạo…' : 'Tạo script từ lệnh đã khai báo'}
                </Button>}
            </div>
          </div>
          {selectedSuite && generationEnvironment && selectedCases.length > 0 && <div className="overflow-hidden rounded-xl border border-indigo-200 dark:border-indigo-800">
            <h2 className="flex items-center gap-3 bg-gradient-to-r from-indigo-700 to-violet-700 px-4 py-3 text-base font-bold text-white">
              <Settings2 aria-hidden="true" className="h-5 w-5 shrink-0 text-indigo-100" />Chuẩn bị đầu vào cho Test Case đã chọn
            </h2>
            <AutomationPreparation
              key={selectedSuite + ':' + generationEnvironment._id} project={activeProject} suite={selectedSuite}
              environment={generationEnvironment}
              selected={selectableScriptCases.filter((item) => selectedCases.includes(item._id))}
              value={preparation} onChange={setPreparation} checks={checks} checking={checkInputs.isPending}
              onObserve={async (id) => {
                const result = await automationLabApi.checkScriptInputs({ ...inputPayload, testCases: [id], observe: true });
                const item = result.items?.[0];
                if (!item?.ok) throw new Error(item?.error || 'Không đọc được giao diện.');
                return item.value.screens;
              }}
              onCheck={() => checkInputs.mutate({ payload: inputPayload, key: inputKey })}
              refreshEnvironment={() => { checkInputs.reset(); qc.invalidateQueries({ queryKey: ['test-environments', activeProject] }) }}
              openSecrets={() => { setSection('environment'); setSelectedEnv(generationEnvironment) }}
            />
          </div>}
          {!readyEnvironments.length && !envs.isPending && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">Chưa có môi trường sẵn sàng. Mở tab Môi trường để tạo hoặc kiểm tra lại kết nối.</p>}
        </div>
        {selectedLatestScripts.length > 0 && <div className="flex flex-wrap gap-1 border-b border-indigo-200 bg-indigo-50 px-4 py-3 text-indigo-950 dark:border-indigo-900 dark:bg-indigo-950/45 dark:text-indigo-100">
            <Button size="sm" variant="ghost" disabled={!selectedLatestScripts.some((item) => item.status !== 'Approved') || bulkValidate.isPending} onClick={() => bulkValidate.mutate()}><Check className="h-3.5 w-3.5" />Kiểm tra lại</Button>
            {canManage && <Button size="sm" variant="ghost" disabled={!reviewedCandidates.length || bulkReview.isPending} onClick={() => bulkReview.mutate()}><ShieldCheck className="h-3.5 w-3.5" />Duyệt ({reviewedCandidates.length})</Button>}
            <Button size="sm" variant="ghost" disabled={!selectedSuite || selectedLatestScripts.length !== selectedCases.length || exportSuite.isPending} onClick={() => exportSuite.mutate()}><Download className="h-4 w-4" />Xuất project ZIP</Button>
        </div>}
        {bulkGenerate.isPending && <div className="border-b border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-800 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-200">Đang chuyển lệnh đã khai báo thành script và kiểm tra cú pháp.</div>}
        {generationSummary && !bulkGenerate.isPending && <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-emerald-200 bg-emerald-50 px-4 py-3 text-xs dark:border-emerald-900 dark:bg-emerald-950/20"><span className="font-semibold">Kết quả {generationSummary.total} Test Case:</span><span className="text-emerald-700 dark:text-emerald-300">{generationSummary.ready} đã sinh · cần chạy thử</span><span className="text-amber-700 dark:text-amber-300">{generationSummary.needsInput} cần bổ sung thông tin</span>{generationSummary.needsRepair > 0 && <span className="text-red-700 dark:text-red-300">{generationSummary.needsRepair} cần sửa script</span>}{generationSummary.failed > 0 && <span className="text-red-700 dark:text-red-300">{generationSummary.failed} không thể xử lý</span>}{generationSummary.errors?.map((item, index) => <p key={index} className="w-full text-red-700 dark:text-red-300"><b>{item.title}:</b> {item.message}</p>)}</div>}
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
      {activeSection === 'scripts' && recordingPath && createPortal(
        <div className="fixed inset-0 z-[140] flex flex-col bg-slate-950" role="dialog" aria-modal="true" aria-label="Ghi thao tác bằng Playwright">
          <header className="space-y-1 border-b border-slate-700 p-4 text-slate-100">
            <h2 className="font-semibold">Ghi thao tác bằng Playwright</h2>
            <p className="text-sm text-slate-300">Dùng dữ liệu kiểm thử. Dữ liệu nhập được thay bằng tham chiếu secret khi lưu. Thêm kiểm tra kết quả trong trình sửa script.</p>
          </header>
          <div className="min-h-0 flex-1"><RemoteManualBrowser recordingPath={recordingPath} onCancelRecording={() => setRecordingPath('')} onRecorded={(script) => {
            setRecordingPath('')
            setPreview(script)
            setEditorDirty(false)
            qc.invalidateQueries({ queryKey: ['automation-scripts', activeProject] })
            toast.success('Đã lưu bản nháp Playwright Codegen')
          }} /></div>
        </div>, document.body)}
      {activeSection === 'scripts' && preview && createPortal(<div className="fixed inset-0 z-[130] flex justify-end bg-slate-950/55 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="Chi tiết Test Script" onMouseDown={(event) => { if (event.target === event.currentTarget) closePreview() }}><div className="flex h-full w-full max-w-6xl flex-col overflow-hidden bg-white shadow-2xl dark:bg-slate-950"><header className="shrink-0 border-b border-slate-200 p-4 dark:border-slate-800"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><ScriptStatus script={preview} /><Badge tone="blue">Revision {preview.revision || 1}</Badge>{editorDirty && <Badge tone="amber">Chưa Validate</Badge>}</div><h3 className="mt-2 text-lg font-bold">{preview.filename}</h3><p className="mt-1 text-sm text-slate-500">{previewReadiness.hint}</p>{preview.status === 'Validated' && <p className="mt-2 text-xs text-slate-500">Chạy thử: {trialFor(preview)?.status || 'Chưa chạy'} · Xem kết quả trong Chạy & kết quả.</p>}{preview.generationSuggestions?.length > 0 && <details className="mt-2 rounded border p-2 text-xs"><summary>Gợi ý Test Case từ ảnh</summary><ul className="list-disc pl-5">{preview.generationSuggestions.map((item, index) => <li key={index}>{item}</li>)}</ul></details>}{preview.generationNote && <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">Lần sinh này chưa tạo được bước kiểm thử: {preview.generationNote}</p>}</div><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={validateScript.isPending} onClick={() => validateScript.mutate()}><Check className="h-3.5 w-3.5" />{validateScript.isPending ? 'Đang kiểm tra…' : 'Lưu & Validate'}</Button>{preview.status === 'Validated' && <Button size="sm" variant="outline" disabled={editorDirty || trialRun.isPending} onClick={() => trialRun.mutate()}><Play className="h-3.5 w-3.5" />Chạy thử</Button>}{canManage && preview.status === 'Validated' && <Button size="sm" disabled={trialFor(preview)?.status !== 'Passed'} onClick={() => reviewScript.mutate({ status: 'Approved', reviewNote: 'Đã kiểm tra script và selector.' })}><Check className="h-3.5 w-3.5" />Duyệt script</Button>}{canManage && ['Generated', 'Validated'].includes(preview.status) && <Button size="sm" variant="outline" onClick={() => { const note = window.prompt('Lý do từ chối script:'); if (note?.trim()) reviewScript.mutate({ status: 'Rejected', reviewNote: note }) }}><X className="h-3.5 w-3.5" />Từ chối</Button>}<Button size="sm" variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(preview.code); toast.success('Đã sao chép script') } catch { toast.error('Trình duyệt không cho phép sao chép. Hãy chọn nội dung thủ công.') } }}><Copy className="h-3.5 w-3.5" />Sao chép</Button><Button size="sm" variant="outline" onClick={() => download(preview)}><Download className="h-3.5 w-3.5" />Tải file</Button><Button size="sm" variant="ghost" onClick={closePreview}><X className="h-4 w-4" />Đóng</Button></div></div>{preview.reviewNote && <p className="mt-3 rounded-md bg-slate-100 p-2 text-sm dark:bg-slate-900">Nhận xét: {preview.reviewNote}</p>}{preview.validation?.length > 0 && <div className="mt-3 max-h-28 overflow-y-auto rounded-lg border border-slate-200 p-2 dark:border-slate-800">{preview.validation.map((x, i) => <p key={i} className={`mb-1 text-sm ${x.level === 'error' ? 'text-red-600' : 'text-amber-600'}`}>{x.line ? `Dòng ${x.line}` : x.stepNumber ? `Bước ${x.stepNumber}` : 'Script'}: {x.message}</p>)}</div>}{preview.engine === 'Playwright' && <ScriptCoverageReview key={preview._id + ':' + (preview.codeHash || '')} revision={preview._id} code={preview.code} dirty={editorDirty} />}</header><div className="min-h-0 flex-1 overflow-auto p-4"><AutomationCodeEditor script={preview} issues={preview.validation} onValidate={() => validateScript.mutate()} onChange={(code) => { setEditorDirty(true); setPreview({ ...preview, code, status: 'Generated' }) }} /></div></div></div>, document.body)}
      </>}
      {activeSection === 'runs' && <><div className="overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/20"><div className="p-4"><div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]"><Select value={runEnvironment} onChange={(e) => setRunEnvironment(e.target.value)}><option value="">Chọn môi trường sẵn sàng</option>{(envs.data || []).filter((x) => x.status === 'Ready').map((x) => <option key={x._id} value={x._id}>{x.name} · {x.targetUrl}</option>)}</Select><Button disabled={!previewRunnable || !runEnvironment || runTest.isPending} onClick={() => runTest.mutate()}><Play className="h-4 w-4" />{previewRunnable ? `Chạy ${previewRunnable.engine} · revision ${previewRunnable.revision || 1}` : 'Chọn script đã duyệt ở tab Test Script'}</Button></div><p className="mt-3 text-sm text-slate-500">Playwright, Selenium và Cypress có khung xem trình duyệt khi chạy trên web.</p><div className="mt-3 grid gap-3 rounded-lg border border-emerald-200/70 bg-white/60 p-3 md:grid-cols-2 dark:border-emerald-900 dark:bg-slate-950/20"><div className="flex flex-wrap items-center gap-3">{['chromium'].map((browser) => <label key={browser} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={batchOptions.browsers.includes(browser)} onChange={(e) => setBatchOptions({ ...batchOptions, browsers: e.target.checked ? [...batchOptions.browsers, browser] : batchOptions.browsers.filter((item) => item !== browser) })} />{browser}</label>)}</div><Button disabled={!runEnvironment || !approvableSelected.length || !batchOptions.browsers.length || createBatch.isPending} onClick={() => createBatch.mutate()}><Workflow className="h-4 w-4" />{createBatch.isPending ? 'Đang tạo hàng đợi…' : `Chạy nhóm ${approvableSelected.length} script`}</Button></div><p className="mt-3 text-sm text-slate-600 dark:text-slate-300">Chọn Test Case tại tab <button type="button" className="font-semibold text-violet-600 hover:underline" onClick={() => setSection('scripts')}>Test Script</button>, sau đó quay lại đây để chạy theo nhóm.</p>{job.data && <div className="mt-3 flex items-center justify-between gap-3 rounded-md bg-emerald-100/60 px-3 py-2 text-sm dark:bg-emerald-950/30"><span>Job {job.data._id} · {job.data.executionTarget || 'Docker'} · {job.data.runnerMachine || 'đang chờ runner'}</span><span className="flex items-center gap-2"><Badge tone={job.data.status === 'Passed' ? 'green' : job.data.status === 'Failed' || job.data.status === 'Error' ? 'red' : 'amber'}>{job.data.status}</Badge>{['Queued', 'Preparing', 'Running', 'Collecting'].includes(job.data.status) && <Button size="sm" variant="outline" disabled={cancelRun.isPending} onClick={() => cancelRun.mutate()}><CircleStop className="h-3.5 w-3.5" />Dừng</Button>}</span></div>}</div></div>
      <AutomationRunHistory runs={runs.data || []} currentId={jobId} groupId={currentGroupId} onOpen={openRun} onRefresh={() => runs.refetch()} />
      {jobMode === 'multi' && job.data && <div className="mt-4 min-w-0 overflow-hidden rounded-xl border" aria-label="Theo dõi job Automation Lab"><div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 px-4 py-3 text-white"><div><p className="text-sm font-semibold">{job.data.trial ? 'Chạy thử revision' : 'Trình duyệt kiểm thử'}</p><p className="text-xs text-slate-300">{engines.includes(job.data.engine) && (!job.data.matrix?.browser || job.data.matrix.browser === 'chromium') ? 'Theo dõi trang và từng thao tác trong ETMS.' : 'Theo dõi tiến độ và xem bằng chứng sau lượt chạy.'}</p></div><Button disabled={job.data.trial || rerunJob.isPending || ['Queued', 'Preparing', 'Running', 'Collecting'].includes(job.data.status)} onClick={() => rerunJob.mutate()}>{rerunJob.isPending ? 'Đang gửi runner…' : 'Chạy lại & theo dõi'}</Button></div>{job.data.executionTarget === 'Desktop' ? <p className="p-4 text-sm">Lượt chạy cũ · {job.data.status}</p> : <AutomationLiveView key={jobId} runner={job.data} autoExpand={liveAutoOpenId === jobId} />}</div>}
      {jobArtifacts.length > 0 && <div className="mt-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800"><p className="text-sm font-semibold">Evidence & Trace</p><div className="mt-2 flex flex-wrap gap-2">{jobArtifacts.map((item, index) => <Button key={`${item.artifactType}-${item.name}-${index}`} size="sm" variant="outline" onClick={async () => { try { saveBlob(await automationLabApi.downloadEvidence(item.url), item.name || `${item.artifactType}-${index}`) } catch (error) { toast.error(error.message) } }}><Download className="h-3.5 w-3.5" />{item.artifactType} · {item.name}</Button>)}</div></div>}</>}
    </div></Card>}
  </div>
}
