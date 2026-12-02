import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarRange, ChevronLeft, ChevronRight, ClipboardCheck, FolderKanban, Gauge, MoreHorizontal, Search, Settings2, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { agileApi, executionApi, workspaceApi } from '@/api/client'
import { Badge, Button, Card, Input, Select } from '@/components/ui'
import { idOf } from '@/lib/utils'
import CycleCaseSummary, { statusLabel } from './CycleCaseSummary'
import RoadmapCyclePanel from './RoadmapCyclePanel'
import CycleProposalReview from './CycleProposalReview'

function ScheduleHint({ hint }) {
  if (!hint) return null
  return <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-300">
    {hint.order != null && <span>Thứ tự {hint.order} · {hint.estimateMinutes} phút</span>}
    {hint.assigneeName && <span>Đề xuất giao {hint.assigneeName}</span>}
    {hint.automationReady ? <span className="text-emerald-700 dark:text-emerald-300">Automation Ready{hint.environmentName && ` · ${hint.environmentName}`}</span> :
      <span title={hint.automationReason} className="text-amber-700 dark:text-amber-300">Chưa sẵn sàng cho Automation</span>}
  </div>
}
const estimate = (item) => Math.max(0, Number(item.estimate || item.testCase?.estimatedTime) || 0)
const available = (item) => !item.cycle && item.status === 'Backlog' && item.reviewState === 'Approved' && ['Approved', 'Active'].includes(item.testCase?.status)
function uniqueBacklogCases(items) {
  const seen = new Set()
  return items.filter(available).filter((item) => {
    const { primaryTestBasis: basis, e2e, title, _id } = item.testCase
    const source = idOf(basis?.basisId || e2e?.useCase)
    const scenario = String(title || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi')
    const key = source && scenario ? `${basis?.basisType || 'UseCase'}:${source}|${scenario}` : `TestCase:${idOf(_id) || item._id}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
const ITEMS_PER_PAGE = 12
const CYCLES_PER_PAGE = 4
const calendarDate = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-')

export default function CyclePlanningPage({ embeddedProject = '' }) {
  const [params, setParams] = useSearchParams()
  const qc = useQueryClient()
  const [project, setProject] = useState(embeddedProject || params.get('project') || '')
  const [planId, setPlanId] = useState('')
  const [suiteIds, setSuiteIds] = useState([])
  const [suiteStrategy, setSuiteStrategy] = useState('grouped')
  const [cycleId, setCycleId] = useState(params.get('cycle') || '')
  const [budgetOverrides, setBudgetOverrides] = useState({})
  const [selected, setSelected] = useState([])
  const [proposal, setProposal] = useState(null)
  const [lastApplied, setLastApplied] = useState(null)
  const [partialSuiteIds, setPartialSuiteIds] = useState([])
  const [focusedSuiteId, setFocusedSuiteId] = useState('')
  const [planningMode, setPlanningMode] = useState('single')
  const [cycleCount, setCycleCount] = useState('')
  const [cycleCountMode, setCycleCountMode] = useState('total')
  const [roadmapExistingIds, setRoadmapExistingIds] = useState(null)
  const [roadmap, setRoadmap] = useState(null)
  const [itemQuery, setItemQuery] = useState('')
  const [itemFilter, setItemFilter] = useState('all')
  const [itemPage, setItemPage] = useState(1)
  const [roadmapPage, setRoadmapPage] = useState(1)
  const projects = useQuery({ queryKey: ['projects'], queryFn: workspaceApi.projects })
  const active = project || projects.data?.[0]?._id || ''
  const role = projects.data?.find((item) => item._id === active)?.currentRole
  const canApply = ['Owner', 'QA_Manager'].includes(role)
  const canSuggest = ['Owner', 'QA_Manager', 'Tester'].includes(role)
  const plans = useQuery({ queryKey: ['test-plans', active], queryFn: () => executionApi.plans(active), enabled: Boolean(active) })
  const cycles = useQuery({ queryKey: ['cycles', active], queryFn: () => agileApi.cycles(active), enabled: Boolean(active), refetchInterval: 10000 })
  const plan = plans.data?.find((item) => item._id === planId)
  const cycle = cycles.data?.find((item) => item._id === cycleId)
  const roadmapEligibleCycles = (cycles.data || []).filter((item) => ['Planning', 'Active'].includes(item.status))
  const existingCycleIds = roadmapExistingIds ?? []
  const roadmapCount = Number(cycleCount) || 0
  const roadmapInputValid = Number.isInteger(roadmapCount) && roadmapCount <= 20 && (cycleCountMode === 'new'
    ? roadmapCount > 0
    : roadmapCount >= 0 && existingCycleIds.length <= 20 && (!roadmapCount || roadmapCount >= existingCycleIds.length)
      && existingCycleIds.every((id) => roadmapEligibleCycles.some((item) => item._id === id)))
  const capacityMinutes = budgetOverrides[planningMode]?.capacityMinutes ?? (planningMode === 'single' ? cycle?.planningCapacityMinutes || 480 : 480)
  const maxCases = budgetOverrides[planningMode]?.maxCases ?? (planningMode === 'single' ? cycle?.planningMaxCases || '' : '')
  const source = useQuery({ queryKey: ['cycle-planning-source', active, planId], queryFn: () => agileApi.planningSource(active, planId), enabled: Boolean(active && plan?.approvalStatus === 'Approved'), refetchInterval: 10000 })
  const planItems = (source.data?.items || []).filter((item) => item.suiteHandoff?.id)
  const bySuite = new Map()
  for (const item of planItems) {
    const { id, name } = item.suiteHandoff
    if (!bySuite.has(id)) bySuite.set(id, { id, name, items: [] })
    bySuite.get(id).items.push(item)
  }
  const suites = [...bySuite.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi'))
  const allSuitesSelected = suites.length > 0 && suites.every(({ id }) => suiteIds.includes(id))
  const scopeReady = suiteIds.every((id) => bySuite.has(id)) && (suiteStrategy === 'grouped' || suiteIds.length > 0)
  const items = planningMode === 'roadmap' && (suiteIds.length || suiteStrategy === 'cases') ? planItems.filter((item) => suiteIds.includes(item.suiteHandoff.id)) : planItems
  const suiteScope = { suiteStrategy, ...(suiteIds.length && (suiteStrategy === 'cases' || !allSuitesSelected) ? { handoffIds: suiteIds } : {}) }
  const proposalByItem = new Map((proposal?.recommendations || []).map((row) => [row.boardItemId, row]))
  const unassignedByItem = new Map((proposal?.unassigned || []).map((row) => [row.boardItemId, row.reason]))
  const selectableItemIds = items.filter((item) => available(item) && estimate(item)).map((item) => item._id)
  const uniqueBacklog = uniqueBacklogCases(items)
  const incompleteSuites = new Set(uniqueBacklog.filter((item) => !estimate(item)).map((item) => item.suiteHandoff.id))
  const partialSuites = new Set(partialSuiteIds)
  const caseSelectionGroups = new Map()
  const selectableCases = uniqueBacklog.filter((item) => estimate(item) && (partialSuites.has(item.suiteHandoff.id) || !incompleteSuites.has(item.suiteHandoff.id)))
  for (const item of selectableCases) {
    const key = item.suiteHandoff.id
    if (!caseSelectionGroups.has(key)) caseSelectionGroups.set(key, [])
    caseSelectionGroups.get(key).push(item._id)
  }
  const bulkCaseIds = (focusedSuiteId ? selectableCases.filter((item) => item.suiteHandoff.id === focusedSuiteId) : selectableCases).map((item) => item._id)
  const bulkCaseIdSet = new Set(bulkCaseIds)
  const selectedIds = new Set(selected)
  const allSelectableSelected = bulkCaseIds.length > 0 && bulkCaseIds.every((id) => selectedIds.has(id))
  const itemById = new Map(items.map((item) => [item._id, item]))
  const selectedItems = selected.map((id) => itemById.get(id)).filter(Boolean)
  const selectedMinutes = selectedItems.reduce((sum, item) => sum + estimate(item), 0)
  const maxCaseLimit = Number(maxCases) || 0
  const normalizedQuery = itemQuery.trim().toLowerCase()
  const filteredItems = items.filter((item) => {
    if (focusedSuiteId && item.suiteHandoff.id !== focusedSuiteId) return false
    const searchable = `${item.testCase?.testCaseId || ''} ${item.testCase?.title || ''} ${item.assignee?.fullName || ''}`.toLowerCase()
    const matchesFilter = itemFilter === 'all'
      || (itemFilter === 'selected' && selectedIds.has(item._id))
      || (itemFilter === 'available' && available(item) && estimate(item))
      || (itemFilter === 'assigned' && Boolean(item.cycle))
    return (!normalizedQuery || searchable.includes(normalizedQuery)) && matchesFilter
  })
  const itemPageCount = Math.max(1, Math.ceil(filteredItems.length / ITEMS_PER_PAGE))
  const currentItemPage = Math.min(itemPage, itemPageCount)
  const visibleItems = filteredItems.slice((currentItemPage - 1) * ITEMS_PER_PAGE, currentItemPage * ITEMS_PER_PAGE)
  const roadmapPageCount = Math.max(1, Math.ceil((roadmap?.cycles.length || 0) / CYCLES_PER_PAGE))
  const currentRoadmapPage = Math.min(roadmapPage, roadmapPageCount)
  const roadmapStartIndex = (currentRoadmapPage - 1) * CYCLES_PER_PAGE
  const visibleRoadmapCycles = roadmap?.cycles.slice(roadmapStartIndex, roadmapStartIndex + CYCLES_PER_PAGE).map((group, index) => ({ group, groupIndex: roadmapStartIndex + index })) || []
  const occupied = cycle?.planningSummary || { total: 0, estimatedMinutes: 0 }
  const totalMinutes = occupied.estimatedMinutes + selectedMinutes
  const totalCases = occupied.total + selectedItems.length
  const exceeds = totalMinutes > Number(capacityMinutes) || (maxCaseLimit > 0 && totalCases > maxCaseLimit)
  const body = { project: active, testPlanId: planId, cycleId, capacityMinutes: Number(capacityMinutes), maxCases: maxCaseLimit }
  const clearCycleProposal = () => { setSelected([]); setProposal(null); setPartialSuiteIds([]); setFocusedSuiteId(''); setItemPage(1) }
  const suggest = useMutation({
    mutationFn: () => agileApi.suggestCyclePlan({ ...body, suiteStrategy: 'grouped' }),
    onSuccess: (result) => {
      clearCycleProposal()
      setLastApplied(null)
      setProposal(result)
      setSelected(result.recommendations.map((row) => row.boardItemId))
      setItemQuery('')
      setItemFilter(result.recommendations.length ? 'selected' : 'available')
      toast.success(result.generatedBy === 'AI' ? 'Đã đề xuất Suite cho Cycle. Rà soát trước khi áp dụng.' : 'Đã tạo đề xuất theo ưu tiên và thời gian.')
    },
    onError: (error) => toast.error(error.message),
  })
  const apply = useMutation({
    mutationFn: () => {
      const partial = selectedItems.some((item) => partialSuites.has(item.suiteHandoff.id))
      const handoffIds = partial ? [...new Set(selectedItems.map((item) => item.suiteHandoff.id))] : undefined
      return agileApi.applyCyclePlan({ ...body, suiteStrategy: partial ? 'cases' : 'grouped', handoffIds, boardItemIds: selected })
    },
    onSuccess: (result) => {
      setLastApplied({ project: active, cycleId: result.cycleId || cycleId, count: result.assignedCount })
      clearCycleProposal()
      for (const key of ['cycles', 'kanban-board', 'cycle-planning-source', 'project-activity']) qc.invalidateQueries({ queryKey: [key] })
      toast.success(`Đã đưa ${result.assignedCount} Test Case vào Todo của Cycle.`)
    },
    onError: (error) => { toast.error(error.message); source.refetch(); cycles.refetch() },
  })
  const suggestRoadmap = useMutation({ mutationFn: () => agileApi.suggestCycleRoadmap({ project: active, testPlanId: planId, ...suiteScope, capacityMinutes: Number(capacityMinutes), maxCases: maxCaseLimit, cycleCount: roadmapCount, cycleCountMode, existingCycleIds: cycleCountMode === 'total' ? existingCycleIds : [] }), onSuccess: (result) => {
    const first = new Date(); first.setHours(0, 0, 0, 0)
    const normalized = { ...result, cycles: result.cycles.filter((group) => group.existingCycleId || group.assignments.length || roadmapCount > 0) }
    for (const group of normalized.cycles.filter((item) => item.existingCycleId)) {
      const dayAfter = new Date(`${group.endDate.slice(0, 10)}T00:00:00`)
      dayAfter.setDate(dayAfter.getDate() + 1)
      if (dayAfter > first) first.setTime(dayAfter.getTime())
    }
    setRoadmap({ ...normalized, cycles: normalized.cycles.map((item) => {
      if (item.existingCycleId) return { ...item, startDate: item.startDate.slice(0, 10), endDate: item.endDate.slice(0, 10) }
      const start = new Date(first)
      const end = new Date(start); end.setDate(end.getDate() + 6)
      first.setDate(first.getDate() + 7)
      return { ...item, startDate: calendarDate(start), endDate: calendarDate(end) }
    }) }); setRoadmapPage(1)
    toast.success(`Đã tạo roadmap nháp ${normalized.cycles.length} Cycle. Hãy chỉnh sửa trước khi áp dụng.`)
  }, onError: (error) => toast.error(error.message) })
  const applyRoadmap = useMutation({
    mutationFn: () => agileApi.applyCycleRoadmap({ project: active, testPlanId: planId, ...suiteScope, generatedBy: roadmap.generatedBy, assumptions: roadmap.assumptions, cycles: roadmap.cycles.map((item) => ({ ...item, boardItemIds: item.assignments.map((row) => row.boardItemId) })) }),
    onSuccess: (result) => {
      setRoadmap(null)
      for (const key of ['cycles', 'kanban-board', 'cycle-planning-source', 'project-activity']) qc.invalidateQueries({ queryKey: [key] })
      toast.success(`Đã cập nhật ${result.updatedCount || 0} Cycle, tạo mới ${result.createdCount ?? result.cycles.length} Cycle và xếp ${result.assignedCount} Test Case.`)
    },
    onError: (error) => { toast.error(error.message); source.refetch(); cycles.refetch() },
  })
  const busy = suggest.isPending || apply.isPending || suggestRoadmap.isPending || applyRoadmap.isPending
  const ready = plan?.approvalStatus === 'Approved' && ['Planning', 'Active'].includes(cycle?.status)
  const invalidSelection = selectedItems.length !== selected.length || selectedItems.some((item) => !available(item) || !estimate(item))
  const applyBlockers = [
    !canApply && 'Owner hoặc QA Manager có thể đưa Suite lên Test Board.',
    !ready && 'Chọn Test Plan đã duyệt và Cycle đang Planning hoặc Active.',
    !selected.length && 'Chọn ít nhất một Test Case để áp dụng.',
    invalidSelection && 'Có case vừa đổi trạng thái. Hãy rà soát lại lựa chọn.',
    exceeds && 'Lựa chọn vượt sức chứa của Cycle.',
    selected.length > 100 && 'Mỗi lần áp dụng tối đa 100 Test Case.',
    occupied.unknownEstimates > 0 && 'Cycle có case thiếu thời gian ước tính.',
  ].filter(Boolean)
  const toggleCases = (ids) => setSelected((current) => {
    const next = new Set(current)
    const remove = ids.every((id) => next.has(id))
    for (const id of ids) {
      if (remove) next.delete(id)
      else next.add(id)
    }
    return [...next]
  })
  const toggleSelectAll = () => toggleCases(bulkCaseIds)
  const showPartialSuite = (id) => {
    setPartialSuiteIds((current) => current.includes(id) ? current : [...current, id])
    setFocusedSuiteId(id)
    setItemQuery('')
    setItemFilter('available')
    setItemPage(1)
    document.getElementById('cycle-proposal-cases')?.scrollIntoView({ block: 'start' })
  }
  const changeSuiteScope = (strategy, ids) => {
    setSuiteStrategy(strategy)
    setSuiteIds(ids)
    setRoadmap(null)
  }
  const changePlanningMode = (mode) => {
    setPlanningMode(mode)
    if (mode === 'roadmap') {
      const currentCycle = roadmapEligibleCycles.some((item) => item._id === cycleId) ? [cycleId] : []
      setRoadmapExistingIds((current) => current ?? currentCycle)
    }
  }
  const changeBudget = (field, value) => {
    setBudgetOverrides((current) => ({ ...current, [planningMode]: { ...current[planningMode], [field]: value } }))
    if (planningMode === 'single') clearCycleProposal()
    else setRoadmap(null)
  }
  const recommendedSuiteOrder = new Map()
  for (const [index, row] of (proposal?.recommendations || []).entries()) {
    const id = itemById.get(row.boardItemId)?.suiteHandoff.id
    if (id && !recommendedSuiteOrder.has(id)) recommendedSuiteOrder.set(id, index)
  }
  const reviewSuites = [...suites].sort((a, b) => (recommendedSuiteOrder.get(a.id) ?? Infinity) - (recommendedSuiteOrder.get(b.id) ?? Infinity))
  const reviewRows = proposal ? reviewSuites.map((suite) => {
    const proposed = proposal.recommendations.filter((row) => itemById.get(row.boardItemId)?.suiteHandoff.id === suite.id)
    const selected = suite.items.filter((item) => selectedIds.has(item._id))
    return {
      suite,
      proposed,
      selected,
      allProposedSelected: proposed.every((row) => selectedIds.has(row.boardItemId)),
      backlog: suite.items.filter((item) => !item.cycle && !selectedIds.has(item._id)).length,
      alreadyScheduled: suite.items.filter((item) => item.cycle).length,
      minutes: selected.reduce((sum, item) => sum + estimate(item), 0),
      canAdjust: suite.items.some((item) => available(item) && estimate(item) > 0),
      cases: [...suite.items]
        .sort((a, b) => (proposalByItem.get(a._id)?.order ?? Infinity) - (proposalByItem.get(b._id)?.order ?? Infinity))
        .map((item) => ({ item, checked: selectedIds.has(item._id), reason: proposalByItem.get(item._id)?.reason || unassignedByItem.get(item._id) })),
    }
  }) : []
  const roadmapTargets = new Map()
  for (const group of roadmap?.cycles || []) {
    for (const { boardItemId } of group.assignments) {
      const suiteId = itemById.get(boardItemId)?.suiteHandoff.id
      if (!suiteId) continue
      if (!roadmapTargets.has(suiteId)) roadmapTargets.set(suiteId, new Map())
      const targets = roadmapTargets.get(suiteId)
      const target = targets.get(group.clientId)
      targets.set(group.clientId, { name: group.name, count: (target?.count || 0) + 1 })
    }
  }
  const changeProject = (value) => { setProject(value); setPlanId(''); setSuiteIds([]); setRoadmapExistingIds(null); setRoadmap(null); setCycleId(''); setBudgetOverrides({}); clearCycleProposal(); const next = new URLSearchParams(params); next.set('project', value); next.delete('cycle'); setParams(next) }
  const roadmapUpdates = roadmap?.cycles.filter((item) => item.existingCycleId && item.assignments.length).length || 0
  const roadmapCreates = roadmap?.cycles.filter((item) => !item.existingCycleId).length || 0
  const setupStepsCompleted = [Boolean(active), Boolean(planId), planningMode === 'single' ? Boolean(cycleId) : true].filter(Boolean).length
  return <div className="planning-workspace space-y-4">
    <header className="relative flex min-h-48 flex-wrap items-center justify-between gap-6 overflow-hidden rounded-2xl border border-violet-200/80 bg-gradient-to-r from-violet-100 via-slate-50 to-sky-100 px-6 py-6 text-slate-900 shadow-sm lg:px-8">
      <span className="pointer-events-none absolute -right-14 -top-24 h-64 w-64 rounded-full bg-cyan-300/20 blur-3xl" />
      <span className="pointer-events-none absolute bottom-[-7rem] left-1/3 h-56 w-56 rounded-full bg-violet-300/20 blur-3xl" />
      <div className="relative z-10 max-w-3xl">
        <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl border border-white/20 bg-white/10 text-violet-200 shadow-inner"><CalendarRange className="h-5 w-5" /></span><div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-600">Test planning workspace</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-white">Kế hoạch tuần</h1></div></div>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">Thiết lập phạm vi kiểm thử, cân đối năng lực của đội và đưa đúng Test Case vào Cycle.</p>
        <div className="mt-5 grid gap-2 sm:grid-cols-3">
          {[['01', 'Chọn Test Plan', 'Xác định phạm vi đã duyệt'], ['02', 'Chọn Cycle', 'Kiểm tra capacity còn lại'], ['03', 'Xếp lịch theo Suite', 'AI đề xuất, QA quyết định']].map(([number, title, description]) => <div key={number} className="rounded-xl border border-white/15 bg-white/10 px-3.5 py-3 backdrop-blur-sm"><div className="flex items-center gap-2"><span className="text-xs font-bold text-violet-200">{number}</span><strong className="text-sm text-white">{title}</strong></div><p className="mt-1 text-xs leading-5 text-slate-300">{description}</p></div>)}
        </div>
      </div>
      <div className="relative z-10 flex items-center gap-1 rounded-xl bg-white/70 p-1 ring-1 ring-violet-200"><button type="button" disabled={busy} onClick={() => changePlanningMode('single')} className={`rounded-lg px-3 py-2 text-sm font-medium transition ${planningMode === 'single' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:bg-violet-50 hover:text-violet-700'}`}>Một Cycle</button><button type="button" disabled={busy} onClick={() => changePlanningMode('roadmap')} className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition ${planningMode === 'roadmap' ? 'bg-violet-600 text-white shadow-sm' : 'text-slate-600 hover:bg-violet-50 hover:text-violet-700'}`}><Sparkles className="h-3.5 w-3.5" />AI roadmap</button></div>
    </header>

    <div className="overflow-hidden rounded-2xl border border-white/80 bg-white/85 shadow-xl shadow-slate-300/20 backdrop-blur-sm dark:border-slate-800 dark:bg-[#17181d]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-slate-800"><div><p className="text-sm font-bold text-slate-900 dark:text-white">Thiết lập phạm vi thực thi</p><p className="mt-1 text-sm text-slate-500">{planningMode === 'single' ? 'Chọn Test Plan đã duyệt và Cycle. AI sẽ đề xuất Suite từ toàn bộ phạm vi đã bàn giao.' : 'Chọn Test Plan và phạm vi Suite để tạo roadmap.'}</p></div><span className="rounded-full bg-violet-50 px-3 py-1.5 text-sm font-semibold text-violet-700 dark:bg-violet-950/50 dark:text-violet-300">{setupStepsCompleted}/3 bước</span></div>
      <div className="grid gap-3 p-5 lg:grid-cols-3">
        <label className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 transition focus-within:border-violet-400 focus-within:bg-white focus-within:shadow-md dark:border-slate-800 dark:bg-slate-900/60"><span className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200"><span className="grid h-8 w-8 place-items-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300"><FolderKanban className="h-4 w-4" /></span>Project</span><Select aria-label="Project" disabled={busy} value={active} onChange={(event) => changeProject(event.target.value)}><option value="">Chọn Project</option>{projects.data?.map((item) => <option key={item._id} value={item._id}>{item.key} · {item.name}</option>)}</Select><span className="mt-2 block text-xs text-slate-500">Workspace chứa kế hoạch và Test Case.</span></label>
        <label className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 transition focus-within:border-violet-400 focus-within:bg-white focus-within:shadow-md dark:border-slate-800 dark:bg-slate-900/60"><span className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200"><span className="grid h-8 w-8 place-items-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300"><ClipboardCheck className="h-4 w-4" /></span>Test Plan đã duyệt</span><Select aria-label="Test Plan có sẵn" disabled={busy} value={planId} onChange={(event) => { setPlanId(event.target.value); setSuiteIds([]); setRoadmap(null); clearCycleProposal() }}><option value="">Chọn Test Plan nguồn</option>{plans.data?.filter((item) => (item.kind || 'TestPlan') === 'TestPlan').map((item) => <option key={item._id} value={item._id}>{item.name} · {item.approvalStatus}</option>)}</Select><span className="mt-2 block text-xs text-slate-500">Nguồn xác định phạm vi kiểm thử.</span></label>
        {planningMode === 'single' ? <label className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 transition focus-within:border-violet-400 focus-within:bg-white focus-within:shadow-md dark:border-slate-800 dark:bg-slate-900/60"><span className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200"><span className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"><Gauge className="h-4 w-4" /></span>Cycle nhận lịch kiểm thử</span><Select aria-label="Cycle / Sprint nhận việc" disabled={busy} value={cycleId} onChange={(event) => { const value = event.target.value; setCycleId(value); setBudgetOverrides((current) => ({ ...current, single: undefined })); clearCycleProposal() }}><option value="">Chọn Cycle</option>{cycles.data?.filter((item) => ['Planning', 'Active'].includes(item.status)).map((item) => <option key={item._id} value={item._id}>{item.name} · {item.status}</option>)}</Select><span className="mt-2 block text-xs text-slate-500">Các case được xác nhận sẽ vào Todo của Cycle này.</span></label> : <label className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 transition focus-within:border-violet-400 focus-within:bg-white focus-within:shadow-md dark:border-slate-800 dark:bg-slate-900/60"><span className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200"><span className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"><Gauge className="h-4 w-4" /></span>{cycleCountMode === 'total' ? 'Tổng số Cycle trong roadmap' : 'Số Cycle mới cần tạo'}</span><Input aria-label={cycleCountMode === 'total' ? 'Tổng số Cycle trong roadmap' : 'Số Cycle mới cần tạo'} type="number" min="0" max="20" disabled={busy} value={cycleCount} onChange={(event) => { setCycleCount(event.target.value); setRoadmap(null) }} placeholder="Để trống để tự tính" /><span className="mt-2 block text-xs text-slate-500">{cycleCountMode === 'total' ? 'Tính cả Cycle hiện có đã chọn. Để trống để tự tính.' : 'Các Cycle hiện có sẽ nằm ngoài roadmap này.'}</span></label>}
      </div>

      {plan && <div className="mx-5 flex items-center gap-2 text-sm"><Badge tone={plan.approvalStatus === 'Approved' ? 'green' : 'amber'}>{plan.approvalStatus}</Badge><span className="truncate text-slate-500">{plan.scope || plan.description}</span>{plan.approvalStatus !== 'Approved' && <Link className="ml-auto font-medium text-violet-700" to={`/ai-generator?project=${active}`}>Rà soát Test Plan</Link>}</div>}

      <details className="mx-5 mb-5 mt-3"><summary className="flex w-fit cursor-pointer list-none items-center gap-2 text-sm font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"><Settings2 className="h-4 w-4" />Capacity và giới hạn</summary><div className="mt-3 flex flex-wrap gap-3 rounded-lg bg-slate-100/70 p-3 dark:bg-slate-900/60"><label><span className="label">Phút mỗi Cycle</span><Input className="w-40" aria-label="Capacity mỗi Cycle (phút)" disabled={busy} type="number" min="1" max="100000" value={capacityMinutes} onChange={(event) => changeBudget('capacityMinutes', event.target.value)} /></label><label><span className="label">Giới hạn Test Case <span className="font-normal text-slate-400">(tùy chọn)</span></span><Input className="w-48" aria-label="Giới hạn Test Case trong Cycle" disabled={busy} type="number" min="1" max="500" value={maxCases} placeholder="Không giới hạn" onChange={(event) => changeBudget('maxCases', event.target.value)} /></label>{cycle && <p className="self-end pb-2 text-sm text-slate-500">Đã xếp {occupied.total} case · {occupied.estimatedMinutes} phút</p>}</div></details>

      {planningMode === 'roadmap' && <fieldset className="mx-5 mb-4 space-y-3 rounded-xl border border-sky-200 bg-sky-50/60 px-4 pb-4 dark:border-sky-900 dark:bg-sky-950/25">
        <legend className="px-2 font-semibold">Cách tính số Cycle</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          {[['total', 'Tính cả Cycle hiện có'], ['new', 'Chỉ tạo thêm Cycle mới']].map(([value, label]) => <label key={value} className="flex items-center gap-2">
            <input type="radio" name="roadmap-count-mode" checked={cycleCountMode === value} disabled={busy} onChange={() => { setCycleCountMode(value); setRoadmap(null) }} />
            {label}
          </label>)}
        </div>
        {cycleCountMode === 'total' && <div className="space-y-2">
          <p className="text-sm font-medium">Chọn Cycle hiện có để dùng trong roadmap</p>
          <div className="grid max-h-44 gap-2 overflow-auto sm:grid-cols-2 xl:grid-cols-3">
            {roadmapEligibleCycles.map((item) => <label key={item._id} className="flex items-start gap-2 rounded-lg border border-sky-200 px-3 py-2 text-sm dark:border-sky-900">
              <input type="checkbox" className="mt-1" checked={existingCycleIds.includes(item._id)} disabled={busy} onChange={(event) => {
                setRoadmapExistingIds(event.target.checked ? [...existingCycleIds, item._id] : existingCycleIds.filter((id) => id !== item._id))
                setRoadmap(null)
              }} />
              <span><strong>{item.name}</strong><span className="block text-xs text-slate-600 dark:text-slate-300">{item.status} · {item.planningSummary?.total || 0} case đã xếp · {item.planningSummary?.estimatedMinutes || 0}/{item.planningCapacityMinutes || 480} phút</span></span>
            </label>)}
          </div>
          {!roadmapEligibleCycles.length && <p className="text-sm text-slate-600 dark:text-slate-300">Chưa có Cycle Planning hoặc Active. Roadmap sẽ đề xuất Cycle mới.</p>}
          {roadmapCount > 0 && roadmapInputValid && <p className="text-sm font-medium text-sky-800 dark:text-sky-300">Dùng {existingCycleIds.length} Cycle hiện có · Tạo mới {roadmapCount - existingCycleIds.length} Cycle</p>}
          {!roadmapInputValid && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">Tổng số Cycle phải từ số Cycle đã chọn đến 20, hoặc để trống để tự tính.</p>}
        </div>}
      </fieldset>}

      {planningMode === 'roadmap' && plan?.approvalStatus === 'Approved' && <fieldset className="mx-5 mb-4 space-y-3 rounded-xl border border-violet-200 bg-violet-50/50 px-4 pb-4 dark:border-violet-900 dark:bg-violet-950/20">
        <legend className="px-2 font-semibold">Test Suite cần lập lịch</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {[
            ['grouped', 'Xếp theo Suite', 'Giữ các case đang chờ của cùng Suite trong một Cycle khi đủ sức chứa.'],
            ['cases', 'Xếp từng case trong Suite đã chọn', 'AI ưu tiên và xếp từng case trong các Suite bạn chỉ định.'],
          ].map(([value, label, description]) => <label key={value} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 ${suiteStrategy === value ? 'border-violet-400 bg-violet-100 dark:bg-violet-900/40' : 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-900'}`}>
            <input type="radio" name="suite-strategy" className="mt-1 accent-violet-600" disabled={busy} checked={suiteStrategy === value} onChange={() => changeSuiteScope(value, suiteIds)} />
            <span><strong className="block text-sm">{label}</strong><span className="block text-xs text-slate-600 dark:text-slate-300">{description}</span></span>
          </label>)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-slate-700 dark:text-slate-300">{suiteStrategy === 'cases' ? 'Chọn ít nhất một Suite để AI xếp các case bên trong.' : 'Chọn Suite cần xét. Để trống để xét tất cả Suite đã bàn giao từ Test Plan.'}</p>
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-violet-700 dark:text-violet-300">{suiteIds.length}/{suites.length} Suite đã chọn</span>
            <Button type="button" size="sm" variant="outline" disabled={busy || !suites.length}
              onClick={() => changeSuiteScope(suiteStrategy, allSuitesSelected ? [] : suites.map(({ id }) => id))}>
              {allSuitesSelected ? 'Bỏ chọn tất cả Suite' : 'Chọn tất cả Suite'}
            </Button>
          </div>
        </div>
        {source.isPending ? <p className="text-sm">Đang tải Suite đã bàn giao…</p> : !source.isError && !suites.length
          ? <Link className="text-sm font-semibold text-violet-700 dark:text-violet-300" to={`/ai-generator?step=documents&project=${active}${plan.systemProfile ? `&profile=${plan.systemProfile._id || plan.systemProfile}` : ''}`}>Chưa có Suite đã bàn giao. Mở Hoàn tất & xuất file để bàn giao.</Link>
          : <div className="grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2 xl:grid-cols-3">
            {suites.map(({ id, name, items: members }) => {
              const waiting = members.filter(available)
              const missing = waiting.filter((item) => !estimate(item)).length
              return <label key={id} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 ${suiteIds.includes(id) ? 'border-violet-400 bg-violet-100 dark:bg-violet-900/40' : 'border-violet-200 bg-white/70 dark:border-violet-900 dark:bg-slate-900'}`}>
                <input type="checkbox" className="mt-1 accent-violet-600" disabled={busy} checked={suiteIds.includes(id)} onChange={(event) => changeSuiteScope(suiteStrategy, event.target.checked ? [...suiteIds, id] : suiteIds.filter((value) => value !== id))} />
                <span><strong className="block text-sm">{name}</strong><span className="block text-xs text-slate-600 dark:text-slate-300">{waiting.length} chờ xếp · {waiting.reduce((sum, item) => sum + estimate(item), 0)} phút đã ước tính · {members.filter((item) => item.cycle).length} đã có lịch</span>{missing > 0 && <span className="block text-xs font-medium text-amber-700 dark:text-amber-300">{missing} case thiếu ước tính</span>}</span>
              </label>
            })}
          </div>}
      </fieldset>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 bg-slate-50/70 px-5 py-4 dark:border-slate-800 dark:bg-slate-900/40"><div className="flex items-center gap-2">{planningMode === 'single' ? <Button disabled={!ready || !selectableItemIds.length || !canSuggest || busy || source.isPending || source.isError} onClick={() => suggest.mutate()}><Sparkles className="h-4 w-4" />{suggest.isPending ? 'Đang chọn Test Case…' : proposal ? 'Đề xuất lại' : 'AI đề xuất Suite cho Cycle'}</Button> : <Button disabled={plan?.approvalStatus !== 'Approved' || !scopeReady || !roadmapInputValid || !selectableItemIds.length || !canSuggest || busy || source.isPending || source.isError} onClick={() => suggestRoadmap.mutate()}><Sparkles className="h-4 w-4" />{suggestRoadmap.isPending ? 'Đang xây roadmap…' : suiteStrategy === 'cases' ? 'AI xếp roadmap cho case trong Suite đã chọn' : 'AI đề xuất roadmap theo Suite'}</Button>}<details className="relative"><summary aria-label="Thao tác khác" className="grid h-9 w-9 cursor-pointer list-none place-items-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><MoreHorizontal className="h-4 w-4" /></summary><div className="absolute left-0 z-20 mt-2 w-52 rounded-lg border bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900"><Link className="block rounded-md px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800" to={`/cycles?project=${active}`}>Tạo hoặc quản lý Cycle</Link><Link className="block rounded-md px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800" to={`/board?project=${active}&cycle=${cycleId}`}>Mở Test Board</Link></div></details></div><p className="text-sm text-slate-500">AI chỉ đề xuất; QA vẫn là người xác nhận kế hoạch cuối cùng.</p></div>
    </div>
    {planningMode === 'roadmap' && roadmap && <Card className="overflow-hidden border-violet-200 bg-slate-50 text-slate-900"><div className="flex flex-wrap items-start justify-between gap-4 border-b border-violet-100 bg-gradient-to-r from-violet-50 via-white to-sky-50 p-5"><div className="min-w-0"><div className="flex flex-wrap gap-2"><Badge tone={roadmap.generatedBy === 'AI' ? 'purple' : 'amber'}>{roadmap.generatedBy === 'AI' ? 'AI đề xuất' : 'Quy tắc dự phòng'}</Badge><Badge tone="blue">Bản nháp</Badge></div><h2 className="mt-3 text-xl font-bold">Roadmap {roadmap.cycles.length} Test Cycle</h2><p className="mt-1 max-w-3xl text-sm text-slate-600">{roadmap.note}</p><div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-600"><span className="rounded-full bg-violet-100 px-3 py-1.5 text-violet-700">{roadmap.summary.assignedCount} Test Case đã xếp</span><span className="rounded-full bg-sky-100 px-3 py-1.5 text-sky-700">{roadmap.cycles.reduce((total, group) => total + group.estimatedMinutes, 0)} phút đã xếp</span>{roadmap.unassigned.length > 0 && <span className="rounded-full bg-amber-100 px-3 py-1.5 text-amber-700">{roadmap.unassigned.length} chưa xếp</span>}</div></div><Button disabled={!scopeReady || !canApply || applyRoadmap.isPending || !roadmap.summary.assignedCount || roadmap.cycles.some((item) => !item.existingCycleId && (!item.name.trim() || !item.startDate || !item.endDate || item.startDate >= item.endDate))} onClick={() => applyRoadmap.mutate()}>{applyRoadmap.isPending ? 'Đang áp dụng…' : `Xác nhận · Cập nhật ${roadmapUpdates} Cycle, tạo mới ${roadmapCreates} Cycle`}</Button></div>
      {roadmapPageCount > 1 && <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-sm text-slate-500"><span>Cycle {roadmapStartIndex + 1}–{Math.min(roadmapStartIndex + CYCLES_PER_PAGE, roadmap.cycles.length)} / {roadmap.cycles.length}</span><div className="flex items-center gap-2"><button type="button" aria-label="Trang Cycle trước" disabled={currentRoadmapPage === 1} onClick={() => setRoadmapPage((page) => Math.max(1, page - 1))} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 bg-white disabled:opacity-30"><ChevronLeft className="h-4 w-4" /></button><span className="min-w-16 text-center">{currentRoadmapPage} / {roadmapPageCount}</span><button type="button" aria-label="Trang Cycle sau" disabled={currentRoadmapPage === roadmapPageCount} onClick={() => setRoadmapPage((page) => Math.min(roadmapPageCount, page + 1))} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 bg-white disabled:opacity-30"><ChevronRight className="h-4 w-4" /></button></div></div>}
      <div className="space-y-2 border-t border-slate-200 p-4">{!!roadmap.unassigned.length && <details className="rounded-lg bg-amber-50 p-3"><summary className="cursor-pointer font-semibold text-amber-700">{roadmap.unassigned.length} Test Case chưa được xếp</summary><ul className="mt-2 list-disc pl-5 text-sm text-amber-700/80">{roadmap.unassigned.map((row) => <li key={row.boardItemId}>{items.find((item) => item._id === row.boardItemId)?.testCase?.title} — {row.reason}</li>)}</ul></details>}
      {!!roadmap.assumptions?.length && <details className="rounded-lg bg-slate-100 p-3"><summary className="cursor-pointer font-semibold text-slate-700">Giả định và giới hạn AI</summary><ul className="mt-2 list-disc pl-5 text-sm text-slate-600">{roadmap.assumptions.map((item, index) => <li key={index}>{item}</li>)}</ul></details>}</div>
      <div className="roadmap-read-view max-h-[68vh] overflow-y-auto">
        {!roadmap.cycles.length && <p className="p-4 text-sm">Chưa có Cycle phù hợp. Xem lý do bên dưới hoặc điều chỉnh sức chứa và phạm vi.</p>}
        {visibleRoadmapCycles.map(({ group, groupIndex }) => <RoadmapCyclePanel key={group.clientId} group={group} groupIndex={groupIndex} items={itemById} suiteTargets={roadmapTargets} defaultOpen={groupIndex === roadmapStartIndex} onChange={(patch) => setRoadmap((current) => ({ ...current, cycles: current.cycles.map((item, index) => index === groupIndex ? { ...item, ...patch } : item) }))} />)}
      </div>
    </Card>}
    {planningMode === 'single' && ready && source.isSuccess && !selectableItemIds.length && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
      {planItems.some(available) ? 'Các case còn ở Backlog cần bổ sung ước tính trước khi AI đề xuất lịch.' : 'Không còn Test Case đã bàn giao đang chờ xếp lịch trong Test Plan này.'}
    </p>}
    {planningMode === 'single' && occupied.unknownEstimates > 0 && <p role="alert" className="text-sm text-amber-700">Cycle có {occupied.unknownEstimates} Test Case chưa có ước tính. Bổ sung trên Board để tính đủ ngân sách trước khi áp dụng.</p>}
    {planningMode === 'single' && proposal && <CycleProposalReview proposal={proposal} cycleName={cycle?.name} rows={reviewRows}
      selectedMinutes={selectedMinutes} totalMinutes={totalMinutes} capacityMinutes={capacityMinutes} exceeds={exceeds}
      busy={busy} applying={apply.isPending} applyBlockers={applyBlockers} onApply={() => apply.mutate()}
      onToggle={toggleCases} onPartial={showPartialSuite} />}
    {planningMode === 'single' && !proposal && lastApplied?.project === active && lastApplied.cycleId === cycleId &&
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 dark:border-emerald-900 dark:bg-emerald-950/35">
        <p role="status" className="text-sm font-semibold text-emerald-900 dark:text-emerald-100">Đã đưa {lastApplied.count} Test Case vào Todo của {cycle?.name || 'Cycle đã chọn'}.</p>
        <Button asChild><Link to={`/board?${new URLSearchParams({ project: active, cycle: lastApplied.cycleId })}`}>Mở Test Board của Cycle <ChevronRight aria-hidden="true" className="h-4 w-4" /></Link></Button>
      </div>}
    {source.isError && <p role="alert" className="text-sm text-red-600">{source.error.message}</p>}
    {planningMode === 'single' && proposal && <Card id="cycle-proposal-cases" className="p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold">{focusedSuiteId ? `Điều chỉnh Test Case · ${bySuite.get(focusedSuiteId)?.name || 'Suite'}` : 'Điều chỉnh danh sách trước khi áp dụng'}</h2><p className="mt-1 text-xs text-slate-500">{focusedSuiteId ? 'Chọn các case cần đưa vào Cycle. Lựa chọn ở các Suite khác vẫn được giữ.' : 'Thao tác chọn trong bảng áp dụng cho cả Suite, trừ Suite bạn đã mở để chọn từng case.'}</p></div><div className="flex flex-wrap items-center gap-3">{focusedSuiteId && <Button type="button" size="sm" variant="outline" onClick={() => { setFocusedSuiteId(''); setItemFilter('all'); setItemPage(1) }}>Xem tất cả Suite</Button>}<span className={exceeds ? 'text-red-600' : 'text-violet-700'}>Chọn {selectedItems.length} case · {selectedMinutes} phút</span><Button type="button" size="sm" variant="outline" disabled={busy || !bulkCaseIds.length} onClick={toggleSelectAll}>{allSelectableSelected ? 'Bỏ chọn tất cả Test Case' : `Chọn tất cả Test Case (${bulkCaseIds.length})`}</Button></div></div>
      {source.isPending ? <p className="mt-4">Đang tải Test Case…</p> : !items.length ? <p className="mt-4 text-sm">Chọn Suite đã bàn giao để xem các Test Case trong phạm vi lập lịch.</p> : <>
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-slate-100/80 p-2 dark:bg-slate-900">
          <label className="relative min-w-56 flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><Input aria-label="Tìm Test Case" className="border-0 bg-white pl-9 shadow-none dark:bg-slate-800" value={itemQuery} onChange={(event) => { setItemQuery(event.target.value); setItemPage(1) }} placeholder="Tìm theo mã, tên hoặc người phụ trách…" /></label>
          <Select aria-label="Lọc Test Case" className="w-auto min-w-40 border-0 bg-white shadow-none dark:bg-slate-800" value={itemFilter} onChange={(event) => { setItemFilter(event.target.value); setItemPage(1) }}><option value="selected">Đang chọn ({selectedItems.length})</option><option value="all">Tất cả ({items.length})</option><option value="available">Có thể xếp</option><option value="assigned">Đã thuộc Cycle</option></Select>
        </div>
        {!filteredItems.length ? <div className="mt-4 rounded-xl bg-slate-50 py-10 text-center text-sm text-slate-500 dark:bg-slate-900/60">Không có Test Case phù hợp với bộ lọc.</div> : <div className="mt-3 max-h-[34rem] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800"><table className="w-full min-w-[860px] text-left text-sm"><thead className="sticky top-0 z-10 bg-slate-100 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-900"><tr><th className="p-3">Chọn</th><th className="p-3">Test Case / lý do</th><th className="p-3">Ưu tiên</th><th className="p-3">Phút</th><th className="p-3">Cycle</th><th className="p-3">Trạng thái</th><th className="p-3">Phụ trách</th></tr></thead><tbody>{visibleItems.map((item) => {
          const canSelect = bulkCaseIdSet.has(item._id)
          const grouped = !partialSuites.has(item.suiteHandoff.id)
          return <tr key={item._id} className="border-t border-slate-100 align-top transition hover:bg-violet-50/50 dark:border-slate-800 dark:hover:bg-violet-950/20"><td className="p-3"><input type="checkbox" aria-label={grouped ? `Chọn Suite ${item.suiteHandoff.name} từ ${item.testCase?.title}` : `Chọn ${item.testCase?.title}`} disabled={!canSelect || busy} checked={selectedIds.has(item._id)} onChange={() => toggleCases(grouped ? caseSelectionGroups.get(item.suiteHandoff.id) : [item._id])} /></td><td className="p-3 font-medium">{item.testCase?.testCaseId} · {item.testCase?.title}<p className="mt-1 text-xs font-normal text-slate-500">{proposalByItem.get(item._id)?.reason || unassignedByItem.get(item._id) || (!estimate(item) ? 'Cần bổ sung thời gian ước tính trên Board.' : item.reviewState !== 'Approved' ? 'Cần duyệt lại.' : '')}</p><p className="mt-1 text-xs text-violet-700 dark:text-violet-300">{item.suiteHandoff?.name}</p><ScheduleHint hint={proposalByItem.get(item._id) || item.executionReadiness} /></td><td className="p-3">{item.testCase?.priority}</td><td className="p-3">{estimate(item) || 'Chưa có'}</td><td className="p-3">{item.cycle?.name || 'Chưa xếp'}</td><td className="whitespace-nowrap p-3">{statusLabel[item.status]}</td><td className="p-3">{item.assignee?.fullName || 'Chưa phân công'}</td></tr>
        })}</tbody></table></div>}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500"><span>Hiển thị {filteredItems.length ? (currentItemPage - 1) * ITEMS_PER_PAGE + 1 : 0}–{Math.min(currentItemPage * ITEMS_PER_PAGE, filteredItems.length)} trong {filteredItems.length} Test Case</span><div className="flex items-center gap-2"><button type="button" aria-label="Trang trước" disabled={currentItemPage === 1} onClick={() => setItemPage((page) => Math.max(1, page - 1))} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 bg-white disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"><ChevronLeft className="h-4 w-4" /></button><span className="min-w-20 text-center font-medium text-slate-700 dark:text-slate-200">{currentItemPage} / {itemPageCount}</span><button type="button" aria-label="Trang sau" disabled={currentItemPage === itemPageCount} onClick={() => setItemPage((page) => Math.min(itemPageCount, page + 1))} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 bg-white disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"><ChevronRight className="h-4 w-4" /></button></div></div>
      </>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className={exceeds ? 'text-sm text-red-600' : 'text-sm text-slate-600 dark:text-slate-300'}>Sau khi áp dụng: {totalCases}{maxCaseLimit > 0 ? `/${maxCaseLimit}` : ''} case · {totalMinutes}/{capacityMinutes} phút{exceeds && ' · Vượt giới hạn'}</p>
        <a className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-sm font-semibold text-violet-800 hover:bg-violet-100 dark:text-violet-200 dark:hover:bg-violet-950" href="#cycle-proposal-review">Về phần áp dụng</a>
      </div>
    </Card>}
    {cycle && <Card className="p-5"><h2 className="font-bold">Đã xếp trong {cycle.name}</h2><CycleCaseSummary cycle={cycle} project={active} /></Card>}
    {(plans.isError || cycles.isError) && <p role="alert" className="text-red-600">{plans.error?.message || cycles.error?.message}</p>}
  </div>
}
