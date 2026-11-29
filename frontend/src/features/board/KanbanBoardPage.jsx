import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Bot, Check, CheckSquare2, ChevronRight, Clock3, Filter, GripVertical, Loader2,
  MonitorCog, MoreHorizontal, Pencil, PlayCircle, Plus, UserRound, X,
} from 'lucide-react'
import { toast } from 'sonner'
import { agileApi, automationLabApi, boardApi, catalogApi, workspaceApi } from '@/api/client'
import { Avatar, EmptyState } from '@/components/common/PageKit'
import { Badge, Button, Card, Dialog, Input, Select, Textarea } from '@/components/ui'
import { cn, idOf } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'

const columns = [
  { id: 'Backlog', label: 'Backlog', color: 'bg-slate-500', tone: 'slate', border: 'border-slate-300', surface: 'bg-slate-100/90', header: 'from-slate-200 to-slate-100', count: 'bg-slate-700 text-white', empty: 'border-slate-300 bg-white/45 text-slate-500' },
  { id: 'Todo', label: 'Todo', color: 'bg-blue-600', tone: 'blue', border: 'border-blue-200', surface: 'bg-blue-50/80', header: 'from-blue-100 to-sky-50', count: 'bg-blue-600 text-white', empty: 'border-blue-200 bg-blue-50/50 text-blue-500' },
  { id: 'InProgress', label: 'In Progress', color: 'bg-amber-500', tone: 'amber', border: 'border-amber-200', surface: 'bg-amber-50/80', header: 'from-amber-100 to-orange-50', count: 'bg-amber-500 text-amber-950', empty: 'border-amber-200 bg-amber-50/50 text-amber-600' },
  { id: 'InReview', label: 'In Review', color: 'bg-violet-600', tone: 'purple', border: 'border-violet-200', surface: 'bg-violet-50/80', header: 'from-violet-100 to-fuchsia-50', count: 'bg-violet-600 text-white', empty: 'border-violet-200 bg-violet-50/50 text-violet-500' },
  { id: 'Done', label: 'Done', color: 'bg-emerald-600', tone: 'green', border: 'border-emerald-200', surface: 'bg-emerald-50/80', header: 'from-emerald-100 to-teal-50', count: 'bg-emerald-600 text-white', empty: 'border-emerald-200 bg-emerald-50/50 text-emerald-600' },
]
const workflowSteps = [
  { label: '1. Phân công', className: 'border-blue-200 bg-blue-50 text-blue-700' },
  { label: '2. Chuẩn bị thực thi', className: 'border-indigo-200 bg-indigo-50 text-indigo-700' },
  { label: '3. Chạy Test Run', className: 'border-amber-200 bg-amber-50 text-amber-700' },
  { label: '4. Gửi review', className: 'border-violet-200 bg-violet-50 text-violet-700' },
  { label: '5. Hoàn tất', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
]
const priorityTone = { Critical: 'red', High: 'amber', Medium: 'blue', Low: 'slate' }
const allowedNext = { Backlog: ['Todo'], Todo: ['Backlog', 'InProgress'], InProgress: ['Todo', 'InReview'], InReview: ['InProgress', 'Done'], Done: ['InReview'] }

function BoardColumn({ column, items, selected, onSelect, onOpen, onMove, onPrepare, onOpenRun, dragging, onDragStart, onDragEnd, onDrop }) {
  const isDropTarget = Boolean(dragging && allowedNext[dragging.status]?.includes(column.id))
  return <section data-column={column.id} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = isDropTarget ? 'move' : 'none' }} onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData('text/plain'); if (id) onDrop(id, column.id) }} className={cn('flex h-full min-h-0 w-[260px] shrink-0 flex-col overflow-hidden rounded-xl border shadow-sm transition xl:w-0 xl:min-w-[200px] xl:flex-1 dark:border-slate-800 dark:bg-[#141519]', column.border, column.surface, isDropTarget && 'border-violet-400 bg-violet-50/80 ring-2 ring-violet-300 dark:bg-violet-950/20')}>
    <div className={cn('flex h-12 items-center gap-2 border-b bg-gradient-to-r px-3 dark:border-slate-800 dark:from-slate-800 dark:to-slate-900', column.border, column.header)}><span className={cn('h-2.5 w-2.5 rounded-full shadow-sm ring-4 ring-white/70', column.color)} /><h2 className="text-xs font-bold text-slate-800 dark:text-slate-100">{column.label}</h2><span className={cn('ml-auto min-w-6 rounded-full px-2 py-0.5 text-center text-[10px] font-bold shadow-sm', column.count)}>{items.length}</span></div>
    <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-2.5">{items.map((item) => <BoardCard key={item._id} item={item} selected={selected.includes(item._id)} onSelect={onSelect} onOpen={onOpen} onMove={onMove} onPrepare={onPrepare} onOpenRun={onOpenRun} onDragStart={onDragStart} onDragEnd={onDragEnd} />)}{!items.length && <div className={cn('grid min-h-28 place-items-center rounded-lg border border-dashed px-4 text-center text-[11px] font-medium', column.empty, 'dark:border-slate-700 dark:bg-slate-900/30 dark:text-slate-500')}>Kéo thẻ vào {column.label}</div>}</div>
  </section>
}

function BoardCard({ item, selected, onSelect, onOpen, onMove, onPrepare, onOpenRun, backlogOnly = false, onDragStart, onDragEnd }) {
  const testCase = item.testCase || {}
  const statusMeta = columns.find((column) => column.id === item.status) || columns[0]

  if (backlogOnly) return <article data-card={item._id} className={cn('group grid min-h-16 grid-cols-[28px_minmax(0,1fr)_112px_88px_56px] items-center gap-3 border-b border-slate-200/80 px-4 py-2.5 transition odd:bg-white even:bg-slate-50/80 last:border-b-0 hover:!bg-violet-50 dark:border-slate-800 dark:odd:bg-[#171719] dark:even:bg-slate-900/50 dark:hover:!bg-violet-950/30', selected && '!bg-violet-100/80 dark:!bg-violet-950/40')}>
    <button type="button" aria-label="Chọn Test Case" aria-pressed={selected} className={cn('grid h-4 w-4 place-items-center rounded border', selected ? 'border-violet-600 bg-violet-600 text-white' : 'border-slate-300 dark:border-slate-600')} onClick={() => onSelect(item._id)}>{selected && <Check className="h-3 w-3" />}</button>
    <button type="button" className="min-w-0 text-left" onClick={() => onOpen(item)}><span className="text-[11px] font-medium text-slate-400">TC-{idOf(testCase).slice(-6).toUpperCase()}</span><span className="ml-2 truncate text-sm font-medium text-slate-800 group-hover:text-violet-700 dark:text-slate-100 dark:group-hover:text-violet-300">{testCase.title}</span></button>
    <span className="justify-self-start"><Badge tone={priorityTone[testCase.priority] || 'slate'}>{testCase.priority}</Badge></span>
    <span className="flex items-center gap-1 justify-self-start text-xs text-slate-500"><Clock3 className="h-3.5 w-3.5" />{item.estimate || testCase.estimatedTime || 0}m</span>
    <span className="justify-self-start">{item.assignee ? <Avatar user={item.assignee} className="h-6 w-6 text-[8px]" /> : <UserRound className="h-4 w-4 text-slate-400" />}</span>
  </article>

  return <article data-card={item._id} className={cn('group relative overflow-hidden rounded-xl border border-slate-200 bg-white p-3 pl-4 shadow-[0_2px_10px_rgba(15,23,42,0.07)] transition hover:-translate-y-0.5 hover:border-violet-300 hover:shadow-[0_8px_20px_rgba(76,29,149,0.13)] dark:border-slate-800 dark:bg-[#1b1c21]', selected && 'border-violet-400 ring-2 ring-violet-300/60')}>
    <span aria-hidden="true" className={cn('absolute inset-y-0 left-0 w-1', statusMeta.color)} />
    <div className="flex items-start gap-2"><button type="button" aria-label="Chọn thẻ" aria-pressed={selected} className={cn('mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded border', selected ? 'border-violet-600 bg-violet-600 text-white' : 'border-slate-300')} onClick={(event) => { event.stopPropagation(); onSelect(item._id) }}>{selected && <Check className="h-3 w-3" />}</button><button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(item)}><p className="inline-flex rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-slate-500 dark:bg-slate-800 dark:text-slate-400">TC-{idOf(testCase).slice(-6).toUpperCase()}</p><h3 className="mt-1.5 line-clamp-2 text-[13px] font-bold leading-5 text-slate-900 transition group-hover:text-violet-800 dark:text-slate-100 dark:group-hover:text-violet-300">{testCase.title}</h3></button><button type="button" aria-label={`Chỉnh sửa ${testCase.title}`} title="Chỉnh Assignee, estimate, due date và labels" className="shrink-0 rounded p-1 text-slate-400 hover:bg-violet-50 hover:text-violet-700" onClick={() => onOpen(item)}><Pencil className="h-3.5 w-3.5" /></button>{!backlogOnly && <button type="button" draggable aria-label={`Kéo thẻ ${testCase.title}`} title="Giữ biểu tượng này và kéo sang cột được viền tím" className="shrink-0 cursor-grab touch-none rounded border border-transparent p-1 text-slate-400 hover:border-violet-200 hover:bg-violet-50 hover:text-violet-600 active:cursor-grabbing" onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(item._id)); event.dataTransfer.setData('application/x-etms-board-item', String(item._id)); onDragStart(item) }} onDragEnd={onDragEnd}><GripVertical className="h-4 w-4" /></button>}</div>
    <div className="mt-3 flex flex-wrap gap-1.5"><Badge tone={priorityTone[testCase.priority] || 'slate'}>{testCase.priority}</Badge>{item.reviewState !== 'Approved' && <Badge tone="red">Cần duyệt lại</Badge>}{item.labels?.slice(0, 2).map((label) => <span key={label._id} className="inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[9px]"><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: label.color }} />{label.name}</span>)}</div>
    <div className="mt-3 flex items-center gap-3 border-t border-slate-100 pt-2.5 text-xs font-medium text-slate-600 dark:border-slate-800 dark:text-slate-400"><span className="flex items-center gap-1"><Clock3 className="h-3 w-3 text-blue-500" />{item.estimate || testCase.estimatedTime || 0}m</span><span className="flex items-center gap-1"><CheckSquare2 className="h-3 w-3 text-emerald-500" />{testCase.testSteps?.length || 0}</span><button type="button" className="ml-auto flex min-w-0 items-center gap-1 rounded px-1 py-0.5 hover:bg-violet-50 hover:text-violet-700" onClick={() => onOpen(item)}>{item.assignee ? <><Avatar user={item.assignee} className="h-5 w-5 text-[7px]" /><span className="max-w-20 truncate">{item.assignee.fullName}</span></> : <><UserRound className="h-3.5 w-3.5 text-violet-500" /><span>Phân công</span></>}</button></div>
    {item.status === 'Todo' && <button type="button" className="mt-2 flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-violet-600 px-2 text-sm font-semibold text-white hover:bg-violet-700" onClick={() => item.testRun ? onOpenRun(item.testRun, item) : onPrepare(item)}><PlayCircle className="h-4 w-4" />{item.testRun ? 'Mở Test Run' : 'Chuẩn bị thực thi'}</button>}
    {!backlogOnly && <label className="mt-2 block"><span className="sr-only">Chuyển trạng thái</span><select className="h-8 w-full rounded-md border border-slate-200 bg-slate-50 px-2 text-[10px] font-semibold text-slate-700 outline-none transition hover:border-violet-300 focus:border-violet-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300" value={item.status} onChange={(event) => onMove(item, event.target.value)}><option value={item.status}>{columns.find((column) => column.id === item.status)?.label}</option>{(allowedNext[item.status] || []).map((status) => <option key={status} value={status}>{columns.find((column) => column.id === status)?.label}</option>)}</select></label>}
  </article>
}

export default function KanbanBoardPage({ embeddedProject = '' }) {
  const queryClient = useQueryClient()
  const user = useAuthStore((state) => state.user)
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [projectId, setProjectId] = useState(embeddedProject || searchParams.get('project') || '')
  const [cycleId, updateCycleId] = useState(searchParams.get('cycle') || '')
  const setCycleId = (value) => { updateCycleId(value); setSearchParams((previous) => { const next = new URLSearchParams(previous); if (value) next.set('cycle', value); else next.delete('cycle'); return next }, { replace: true }) }
  const [assignee, setAssignee] = useState('')
  const [priority, setPriority] = useState('')
  const [selected, setSelected] = useState([])
  const [detail, setDetail] = useState(null)
  const [planOpen, setPlanOpen] = useState(false)
  const [planForm, setPlanForm] = useState({ name: '', runName: '', environment: 'Staging', executionMode: 'Manual', testEnvironment: '', buildLabel: '', browser: 'Chrome', operatingSystem: '', device: '' })
  const [editForm, setEditForm] = useState(null)
  const [cycleOpen, setCycleOpen] = useState(false)
  const [cycleForm, setCycleForm] = useState({ name: '', goal: '', startDate: '', endDate: '' })
  const [destinationCycle, setDestinationCycle] = useState('')
  const [dragging, setDragging] = useState(null)
  const [filtersOpen, setFiltersOpen] = useState(false)

  const projectsQuery = useQuery({ queryKey: ['projects'], queryFn: workspaceApi.projects })
  const activeProject = projectId || projectsQuery.data?.[0]?._id || ''
  const projectRole = projectsQuery.data?.find((project) => project._id === activeProject)?.currentRole
  const activeProjectRecord = projectsQuery.data?.find((project) => project._id === activeProject)
  const canManage = ['Owner', 'QA_Manager'].includes(projectRole) || user?.role?.permissions?.includes('agile:manage')
  const canExecute = ['Owner', 'QA_Manager', 'Tester'].includes(projectRole) || user?.role?.permissions?.some((permission) => ['execution:execute', 'execution:manage'].includes(permission))
  const cyclesQuery = useQuery({ queryKey: ['cycles', activeProject], queryFn: () => agileApi.cycles(activeProject), enabled: Boolean(activeProject) })
  const visibleCycles = (cyclesQuery.data || []).filter((cycle) => cycle.status !== 'Cancelled')
  const activeCycle = cycleId || visibleCycles.find((cycle) => cycle.status === 'Active')?._id || visibleCycles.find((cycle) => cycle.status === 'Planning')?._id || 'backlog'
  const availableCycles = (cyclesQuery.data || []).filter((cycle) => ['Planning', 'Active'].includes(cycle.status))
  const boardQuery = useQuery({ queryKey: ['kanban-board', activeProject, activeCycle, assignee, priority], queryFn: () => boardApi.get({ project: activeProject, cycle: activeCycle, assignee, priority }), enabled: Boolean(activeProject), refetchInterval: 10000 })
  const membersQuery = useQuery({ queryKey: ['members', activeProject], queryFn: () => catalogApi.members(activeProject), enabled: Boolean(activeProject) })
  const labelsQuery = useQuery({ queryKey: ['labels', activeProject], queryFn: () => agileApi.labels(activeProject), enabled: Boolean(activeProject) })
  const environmentsQuery = useQuery({ queryKey: ['test-environments', activeProject], queryFn: () => automationLabApi.environments(activeProject), enabled: Boolean(activeProject && planOpen) })

  const refresh = () => { queryClient.invalidateQueries({ queryKey: ['cycles'] }); queryClient.invalidateQueries({ queryKey: ['cycle-planning-source'] }); return queryClient.invalidateQueries({ queryKey: ['kanban-board'] }) }
  const createCycle = useMutation({
    mutationFn: () => agileApi.createCycle({ ...cycleForm, project: activeProject, status: 'Planning' }),
    onSuccess: (cycle) => { queryClient.invalidateQueries({ queryKey: ['cycles', activeProject] }); setDestinationCycle(cycle._id); setCycleOpen(false); setCycleForm({ name: '', goal: '', startDate: '', endDate: '' }); toast.success('Đã tạo Test Cycle. Chọn Test Case rồi đưa vào đợt kiểm thử.') },
    onError: (error) => toast.error(error.message),
  })
  const assignCycle = useMutation({
    mutationFn: async () => {
      const cycle = activeCycle === 'backlog' ? destinationCycle : activeCycle
      if (!cycle) throw new Error('Chọn Test Cycle nhận Test Case trước.')
      const ids = (boardQuery.data?.items || []).filter((item) => selected.includes(item._id)).map((item) => item._id)
      const results = await Promise.allSettled(ids.map((id) => boardApi.move(id, { status: 'Todo', cycle })))
      return { cycle, failed: ids.filter((_, index) => results[index].status === 'rejected') }
    },
    onSuccess: ({ cycle, failed }) => {
      refresh()
      queryClient.invalidateQueries({ queryKey: ['project-activity'] })
      setSelected(failed)
      if (failed.length) toast.error(`Còn ${failed.length} Test Case chưa chuyển được. Các thẻ này vẫn được chọn để thử lại.`)
      else { setCycleId(cycle); toast.success('Đã đưa Test Case vào Todo của Test Cycle.') }
    },
    onError: (error) => toast.error(error.message),
  })
  const moveMutation = useMutation({
    mutationFn: ({ item, status }) => boardApi.move(item._id, { status, cycle: status === 'Backlog' ? null : activeCycle === 'backlog' ? null : activeCycle }),
    onMutate: async ({ item, status }) => {
      const key = ['kanban-board', activeProject, activeCycle, assignee, priority]
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData(key)
      queryClient.setQueryData(key, (data) => {
        if (!data) return data
        const items = data.items.map((row) => row._id === item._id ? { ...row, status, cycle: status === 'Backlog' ? null : activeCycle } : row)
        return { ...data, items, columns: Object.fromEntries(columns.map((column) => [column.id, items.filter((row) => row.status === column.id)])) }
      })
      return { key, previous }
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['project-activity'] }) },
    onError: (error, _variables, context) => { if (context?.previous) queryClient.setQueryData(context.key, context.previous); toast.error('Không thể chuyển thẻ', { description: error.message }) },
    onSettled: refresh,
  })
  const updateMutation = useMutation({ mutationFn: ({ id, body }) => boardApi.update(id, body), onSuccess: (updated) => { setDetail(updated); setEditForm(toEditForm(updated)); refresh(); toast.success('Đã cập nhật thẻ.') }, onError: (error) => toast.error(error.message) })
  const planMutation = useMutation({ mutationFn: () => boardApi.createPlan({ project: activeProject, cycle: activeCycle === 'backlog' ? null : activeCycle, boardItemIds: selected, ...planForm }), onSuccess: (result) => { setPlanOpen(false); setSelected([]); refresh(); const query = new URLSearchParams({ project: activeProject, step: 'execution', run: result.run._id }); if (result.plan.systemProfile) query.set('profile', String(result.plan.systemProfile._id || result.plan.systemProfile)); const summary = result.summary || {}; toast.success(`Đã tạo ${result.runs?.length || 1} Test Run`, { description: `${summary.Manual || 0} Manual · ${summary.Automation || 0} Automation. Đang mở “${result.run.name}”.` }); navigate(`/test-execution?${query.toString()}`) }, onError: (error) => toast.error('Không thể tạo kế hoạch chạy', { description: error.message }) })

  const board = boardQuery.data?.columns || Object.fromEntries(columns.map((column) => [column.id, []]))
  const selectedItems = useMemo(() => (boardQuery.data?.items || []).filter((item) => selected.includes(item._id)), [boardQuery.data, selected])
  const backlogItems = (boardQuery.data?.items || []).filter((item) => item.status === 'Backlog' && !item.cycle)
  const allBacklogSelected = Boolean(backlogItems.length) && backlogItems.every((item) => selected.includes(item._id))
  const activeFilterCount = Number(Boolean(assignee)) + Number(Boolean(priority))
  const selectedRunIds = [...new Set(selectedItems.map((item) => idOf(item.testRun)).filter(Boolean))]
  const existingRun = selectedRunIds.length === 1 && selectedItems.length && selectedItems.every((item) => idOf(item.testRun) === selectedRunIds[0]) ? selectedItems[0].testRun : null
  const hasExistingExecution = selectedItems.some((item) => item.testPlan || item.testRun)
  const readyEnvironments = (environmentsQuery.data || []).filter((item) => item.status === 'Ready')
  const automationReadyCount = selectedItems.filter((item) => item.executionReadiness?.automationReady).length
  const manualReadyCount = selectedItems.filter((item) => item.executionReadiness?.manualSupported !== false).length
  const isAutomation = planForm.executionMode === 'Automation'
  const automationSelectionCount = isAutomation ? selectedItems.length : 0
  const blockedSelection = selectedItems.filter((item) => isAutomation ? !item.executionReadiness?.automationReady : item.executionReadiness?.manualSupported === false)
  const firstAutomationBlocked = isAutomation ? blockedSelection[0] : null
  const openRun = (run, item = selectedItems[0]) => {
    const query = new URLSearchParams({ project: activeProject, step: 'execution', run: idOf(run) })
    const profile = item?.testPlan?.systemProfile || item?.testCase?.e2e?.systemProfile
    if (profile) query.set('profile', idOf(profile))
    navigate(`/test-execution?${query.toString()}`)
  }
  const toggleSelect = (id) => setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  const openDetail = (item) => { setDetail(item); setEditForm(toEditForm(item)) }
  const preparePlan = (items, mode = 'Manual') => {
    const nextItems = Array.isArray(items) ? items : [items]
    setSelected(nextItems.map((item) => item._id))
    setPlanForm((current) => ({ ...current, executionMode: mode }))
    setDetail(null)
    setPlanOpen(true)
  }
  const requestMove = (item, status) => {
    if (status !== 'Backlog' && activeCycle === 'backlog') return toast.error('Hãy chọn một Test Cycle trước khi đưa thẻ vào luồng thực hiện.')
    if (moveMutation.isPending) return
    if (!allowedNext[item.status]?.includes(status)) return toast.error('Hãy chuyển thẻ lần lượt theo các bước của quy trình.')
    if (status === 'InProgress' && !item.testRun) return toast.error('Hãy bấm “Chuẩn bị thực thi” và tạo Test Run trước khi bắt đầu.')
    moveMutation.mutate({ item, status })
  }
  const dropCard = (id, status) => {
    const item = boardQuery.data?.items?.find((candidate) => candidate._id === id)
    setDragging(null)
    if (item && item.status !== status) requestMove(item, status)
  }
  const saveDetail = () => updateMutation.mutate({ id: detail._id, body: { cycle: editForm.cycle || null, assignee: editForm.assignee || null, labels: editForm.labels, estimate: Number(editForm.estimate) || 0, dueDate: editForm.dueDate || null } })

  return <main aria-busy={moveMutation.isPending} className="board-workspace flex h-dvh flex-col overflow-hidden bg-slate-200/80 text-slate-900 dark:bg-[#111113] dark:text-slate-100">
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-violet-100 bg-gradient-to-r from-slate-50 via-violet-50/80 to-sky-50/70 px-5 dark:border-slate-800 dark:from-[#171719] dark:via-violet-950/20 dark:to-slate-900"><div className="flex min-w-0 items-center gap-2"><Link to={`/cycles?tab=test-cycles&project=${activeProject}`} className="text-sm text-slate-500 transition hover:text-slate-900 dark:hover:text-white">Test Cycles</Link><ChevronRight className="h-4 w-4 text-violet-300" /><h1 className="truncate text-sm font-semibold">Test Board</h1></div><div className="flex items-center gap-2">{canManage && <Button size="sm" disabled={!activeProject} onClick={() => setCycleOpen(true)}><Plus className="h-4 w-4" />Tạo Test Cycle</Button>}<details className="relative"><summary aria-label="Thao tác khác" className="grid h-8 w-8 cursor-pointer list-none place-items-center rounded-md text-slate-500 hover:bg-white/70 dark:hover:bg-slate-800"><MoreHorizontal className="h-4 w-4" /></summary><div className="absolute right-0 z-30 mt-2 w-48 rounded-lg border bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900"><Link className="block rounded-md px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800" to={`/cycles?tab=issues&project=${activeProject}&cycle=${activeCycle === 'backlog' ? '' : activeCycle}`}>AI Test Planning</Link><Link className="block rounded-md px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800" to={`/ai-generator?project=${activeProject}`}>E2E Workflow</Link></div></details></div></header>

    <div className="flex h-14 shrink-0 items-center gap-3 overflow-x-auto border-b border-slate-200 bg-slate-50 px-5 dark:border-slate-800 dark:bg-[#171719]"><div className="w-72 shrink-0">{(projectsQuery.data?.length || 0) > 1 ? <Select aria-label="Project" className="h-9 border-slate-200 bg-white/80 font-medium shadow-sm dark:border-slate-700 dark:bg-slate-900" value={activeProject} onChange={(event) => { const value = event.target.value; setProjectId(value); setCycleId(''); setDestinationCycle(''); setSelected([]); setDetail(null); const next = new URLSearchParams(searchParams); if (value) next.set('project', value); else next.delete('project'); next.delete('cycle'); setSearchParams(next) }}><option value="">Chọn Project</option>{projectsQuery.data?.map((project) => <option key={project._id} value={project._id}>{project.key} · {project.name}</option>)}</Select> : <div className="flex h-9 items-center rounded-lg border border-slate-200 bg-white/80 px-3 text-sm font-medium shadow-sm dark:border-slate-700 dark:bg-slate-900">{activeProjectRecord ? `${activeProjectRecord.key} · ${activeProjectRecord.name}` : 'Chưa có Project'}</div>}</div><span className="h-6 w-px shrink-0 bg-slate-300 dark:bg-slate-700" /><div className="w-72 shrink-0">{visibleCycles.length > 0 ? <Select aria-label="Test Cycle" className="h-9 border-slate-200 bg-white/80 shadow-sm dark:border-slate-700 dark:bg-slate-900" value={activeCycle} onChange={(event) => { setCycleId(event.target.value); setSelected([]) }}><option value="backlog">Backlog chưa lên lịch</option>{visibleCycles.map((cycle) => <option key={cycle._id} value={cycle._id}>#{cycle.sequence} · {cycle.name} · {cycle.planningSummary?.total || 0} case · {cycle.status}</option>)}</Select> : <div className="flex h-9 items-center justify-between rounded-lg border border-slate-200 bg-white/80 px-3 text-sm shadow-sm dark:border-slate-700 dark:bg-slate-900"><span>Backlog chưa lên lịch</span><span className="text-xs text-amber-600">Chưa có Test Cycle</span></div>}</div><div className="ml-auto shrink-0"><Button size="sm" variant={filtersOpen || activeFilterCount ? 'outline' : 'ghost'} onClick={() => setFiltersOpen((value) => !value)}><Filter className="h-4 w-4" />Bộ lọc{activeFilterCount ? ` · ${activeFilterCount}` : ''}</Button></div></div>
    {filtersOpen && <div className="flex shrink-0 flex-wrap items-end gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-[#171719]"><label className="min-w-52"><span className="label">Assignee</span><Select value={assignee} onChange={(event) => { setAssignee(event.target.value); setSelected([]) }}><option value="">Tất cả</option>{membersQuery.data?.map((member) => <option key={member._id} value={member._id}>{member.fullName}</option>)}</Select></label><label className="min-w-44"><span className="label">Priority</span><Select value={priority} onChange={(event) => { setPriority(event.target.value); setSelected([]) }}><option value="">Tất cả</option>{['Critical', 'High', 'Medium', 'Low'].map((item) => <option key={item}>{item}</option>)}</Select></label>{activeFilterCount > 0 && <Button variant="ghost" size="sm" onClick={() => { setAssignee(''); setPriority(''); setSelected([]) }}><X className="h-4 w-4" />Xóa lọc</Button>}</div>}

    <div className="flex min-h-20 shrink-0 items-center justify-between gap-3 border-b border-violet-200 border-l-4 border-l-violet-600 bg-gradient-to-r from-violet-100 via-indigo-50 to-sky-50 px-5 py-3 shadow-sm dark:border-slate-800 dark:from-violet-950/35 dark:via-indigo-950/20 dark:to-slate-900"><div className="min-w-0"><div className="flex items-center gap-2"><span className="rounded-md bg-violet-600 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-white shadow-sm">Test Cycle</span><h2 className="truncate text-base font-bold text-violet-950 dark:text-violet-100">{activeCycle === 'backlog' ? 'Backlog' : cyclesQuery.data?.find((cycle) => cycle._id === activeCycle)?.name}</h2><span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-violet-700 shadow-sm ring-1 ring-violet-200 dark:bg-slate-800 dark:text-violet-300 dark:ring-violet-900">{boardQuery.data?.items?.length || 0}</span></div><p className="mt-1.5 text-sm font-medium text-slate-600 dark:text-slate-400">{activeCycle === 'backlog' ? 'Chọn Test Case cần lên lịch; thanh hành động sẽ xuất hiện sau khi chọn.' : 'Kéo Test Case qua các trạng thái theo tiến độ thực thi.'}</p></div></div>

    {activeCycle !== 'backlog' && <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-slate-200 bg-white px-5 py-2.5 text-sm shadow-sm dark:border-slate-800 dark:bg-[#171719]"><strong className="shrink-0 text-slate-800 dark:text-slate-200">Luồng thực thi:</strong>{workflowSteps.map((step, index) => <span key={step.label} className="flex shrink-0 items-center gap-2"><span className={cn('rounded-full border px-3 py-1 text-xs font-semibold shadow-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300', step.className)}>{step.label}</span>{index < workflowSteps.length - 1 && <ChevronRight className="h-3.5 w-3.5 text-slate-400" />}</span>)}</div>}

    {selectedItems.length > 0 && canExecute && <div className="mx-5 mt-3 flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-violet-300 bg-violet-50 px-4 py-2 shadow-sm dark:border-violet-800 dark:bg-violet-950/30"><strong className="mr-2 text-sm">Đã chọn {selectedItems.length}</strong>{activeCycle === 'backlog' && (availableCycles.length ? <><Select aria-label="Test Cycle nhận Test Case" className="h-8 w-60" value={destinationCycle} onChange={(event) => setDestinationCycle(event.target.value)}><option value="">Chọn Test Cycle nhận Test Case</option>{availableCycles.map((cycle) => <option key={cycle._id} value={cycle._id}>#{cycle.sequence} · {cycle.name} · {cycle.planningSummary?.total || 0} case</option>)}</Select><Button size="sm" disabled={selectedItems.some((item) => item.status !== 'Backlog') || !destinationCycle || assignCycle.isPending} onClick={() => assignCycle.mutate()}>{assignCycle.isPending ? 'Đang chuyển…' : 'Đưa vào Test Cycle'}</Button></> : <><span className="text-sm text-amber-700 dark:text-amber-300">Chưa có Test Cycle Planning hoặc Active để nhận Test Case.</span>{canManage && <Button size="sm" variant="outline" onClick={() => setCycleOpen(true)}><Plus className="h-4 w-4" />Tạo Test Cycle</Button>}</>)}{activeCycle !== 'backlog' && <Button size="sm" disabled={hasExistingExecution && !existingRun} onClick={() => existingRun ? openRun(existingRun) : preparePlan(selectedItems)}><PlayCircle className="h-4 w-4" />{existingRun ? 'Mở Test Run' : 'Chuẩn bị thực thi'}</Button>}<Button className="ml-auto" variant="ghost" size="sm" disabled={assignCycle.isPending} onClick={() => setSelected([])}>Bỏ chọn</Button>{hasExistingExecution && !existingRun && <p className="w-full text-xs text-amber-700 dark:text-amber-300">Chỉ chọn Test Case cùng một nhóm thực thi để tránh tạo trùng Test Run.</p>}</div>}

    {boardQuery.isLoading ? <div className="grid min-h-[520px] place-items-center"><Loader2 className="h-7 w-7 animate-spin text-violet-600" /></div> : boardQuery.isError ? <Card className="m-5 p-8 text-center text-rose-600">{boardQuery.error.message}</Card> : !(boardQuery.data?.items?.length) ? <div className="m-5"><EmptyState title={activeCycle === 'backlog' ? 'Backlog chưa có Test Case' : 'Test Cycle chưa có Test Case'} description={activeCycle === 'backlog' ? 'Test Case sẽ xuất hiện ở đây sau khi QA Manager duyệt.' : 'Quay về Backlog để chọn Test Case và đưa vào Test Cycle này.'} /></div> : activeCycle === 'backlog' ? <div className="m-5 min-h-0 flex-1 overflow-hidden rounded-xl border border-slate-300 bg-slate-100 shadow-sm dark:border-slate-800 dark:bg-[#171719]"><div className="grid h-11 grid-cols-[28px_minmax(0,1fr)_112px_88px_56px] items-center gap-3 border-b border-violet-100 bg-gradient-to-r from-violet-50 to-sky-50 px-4 text-xs font-semibold text-slate-600 dark:border-slate-800 dark:from-violet-950/30 dark:to-slate-900 dark:text-slate-300"><button type="button" aria-label={allBacklogSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'} className={cn('grid h-4 w-4 place-items-center rounded border', allBacklogSelected ? 'border-violet-600 bg-violet-600 text-white' : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-900')} onClick={() => setSelected(allBacklogSelected ? [] : backlogItems.map((item) => item._id))}>{allBacklogSelected && <Check className="h-3 w-3" />}</button><span>Test Case</span><span>Priority</span><span>Estimate</span><span>Owner</span></div><div className="h-[calc(100%-2.75rem)] overflow-y-auto">{(boardQuery.data?.items || []).map((item) => <BoardCard key={item._id} item={item} selected={selected.includes(item._id)} onSelect={toggleSelect} onOpen={openDetail} onMove={requestMove} backlogOnly />)}</div></div> : <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto bg-slate-200/70 p-5 dark:bg-[#111113]">{columns.map((column) => <BoardColumn key={column.id} column={column} items={board[column.id] || []} selected={selected} onSelect={toggleSelect} onOpen={openDetail} onMove={requestMove} onPrepare={(item) => preparePlan(item)} onOpenRun={openRun} dragging={dragging} onDragStart={setDragging} onDragEnd={() => setDragging(null)} onDrop={dropCard} />)}</div>}

    <Dialog open={cycleOpen} onOpenChange={setCycleOpen} title="Tạo Test Cycle" description="Tạo đợt kiểm thử cho Project đang chọn ngay tại Test Board.">
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!cycleForm.name.trim() || !cycleForm.startDate || !cycleForm.endDate || cycleForm.endDate <= cycleForm.startDate) return toast.error('Nhập tên và ngày kết thúc sau ngày bắt đầu.'); createCycle.mutate() }}>
        <label className="block"><span className="label">Tên Test Cycle *</span><Input required maxLength={200} value={cycleForm.name} onChange={(event) => setCycleForm({ ...cycleForm, name: event.target.value })} placeholder="Regression · Release 1.2" /></label>
        <label className="block"><span className="label">Mục tiêu kiểm thử</span><Textarea value={cycleForm.goal} onChange={(event) => setCycleForm({ ...cycleForm, goal: event.target.value })} placeholder="Hoàn thành kiểm thử hành trình nộp bài" /></label>
        <div className="grid gap-4 sm:grid-cols-2"><label><span className="label">Ngày bắt đầu *</span><Input required type="date" value={cycleForm.startDate} onChange={(event) => setCycleForm({ ...cycleForm, startDate: event.target.value })} /></label><label><span className="label">Ngày kết thúc *</span><Input required type="date" min={cycleForm.startDate || undefined} value={cycleForm.endDate} onChange={(event) => setCycleForm({ ...cycleForm, endDate: event.target.value })} /></label></div>
        <p className="text-xs text-slate-500">Test Cycle được tạo ở trạng thái Planning. Sau khi tạo, chọn Test Case để xếp vào Todo.</p>
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setCycleOpen(false)}>Hủy</Button><Button disabled={createCycle.isPending}>{createCycle.isPending ? 'Đang tạo…' : 'Tạo Test Cycle'}</Button></div>
      </form>
    </Dialog>
    <Dialog open={Boolean(detail)} onOpenChange={(open) => !open && setDetail(null)} title={detail?.testCase?.title || 'Chi tiết Test Case'} description={detail ? `TC-${idOf(detail.testCase).slice(-6).toUpperCase()} · ${detail.status}` : ''} className="max-w-4xl">{detail && editForm && <div className="grid gap-6 lg:grid-cols-[1.3fr_.8fr]"><section><div className="flex flex-wrap gap-2"><Badge tone={priorityTone[detail.testCase.priority]}>{detail.testCase.priority}</Badge><Badge tone={detail.reviewState === 'Approved' ? 'green' : 'red'}>{detail.reviewState}</Badge>{detail.testPlan && <Badge tone="blue">{detail.testPlan.name}</Badge>}</div><div className="mt-4 rounded-xl border border-violet-200 bg-violet-50/60 p-4 dark:border-violet-900 dark:bg-violet-950/20"><p className="text-sm font-semibold">Chọn cách xử lý Test Case</p><p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Lựa chọn này tạo Run phù hợp; không đổi nội dung Test Case.</p><div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={Boolean(detail.testRun) || detail.executionReadiness?.manualSupported === false} onClick={() => preparePlan(detail, 'Manual')}>Manual Test</Button><Button size="sm" disabled={Boolean(detail.testRun) || !detail.executionReadiness?.automationReady} onClick={() => preparePlan(detail, 'Automation')}>Automation Run</Button><Button asChild size="sm" variant="ghost"><Link to={`/automation?project=${activeProject}&testCase=${idOf(detail.testCase)}`}>{detail.executionReadiness?.automationReady ? 'Mở Automation Workspace' : 'Tạo / duyệt script'}</Link></Button></div><p className="mt-2 text-xs text-slate-500">{detail.executionReadiness?.automationReason}</p></div><p className="mt-4 text-sm leading-6 text-slate-600 dark:text-slate-300">{detail.testCase.description || 'Không có mô tả.'}</p><h3 className="mt-5 text-xs font-bold uppercase tracking-wider text-slate-400">Test Steps</h3><div className="mt-2 max-h-80 space-y-2 overflow-auto">{detail.testCase.testSteps?.map((step, index) => <div key={index} className="rounded-lg border p-3 dark:border-slate-700"><div className="flex gap-3"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-violet-100 text-[10px] font-bold text-violet-700">{index + 1}</span><div><p className="text-xs font-medium">{step.action}</p><p className="mt-1 text-[11px] text-slate-500"><strong>Expected:</strong> {step.expectedResult}</p></div></div></div>)}</div></section><aside className="space-y-4 rounded-xl bg-slate-50 p-4 dark:bg-slate-900"><div><p className="text-sm font-semibold text-slate-800 dark:text-slate-100">Thuộc tính có thể chỉnh sửa</p><p className="mt-1 text-xs text-slate-500">Phân công người thực hiện và cập nhật kế hoạch cho thẻ này.</p></div><label><span className="label">Test Cycle</span><Select value={editForm.cycle} onChange={(event) => setEditForm({ ...editForm, cycle: event.target.value })}><option value="">Chưa gán Test Cycle</option>{visibleCycles.map((cycle) => <option key={cycle._id} value={cycle._id}>{cycle.name}</option>)}</Select></label><label><span className="label">Assignee</span><Select value={editForm.assignee} onChange={(event) => setEditForm({ ...editForm, assignee: event.target.value })}><option value="">Chưa phân công</option>{membersQuery.data?.map((member) => <option key={member._id} value={member._id}>{member.fullName}</option>)}</Select></label><label><span className="label">Estimate (phút)</span><Input type="number" min="0" value={editForm.estimate} onChange={(event) => setEditForm({ ...editForm, estimate: event.target.value })} /></label><label><span className="label">Due date</span><Input type="date" value={editForm.dueDate} onChange={(event) => setEditForm({ ...editForm, dueDate: event.target.value })} /></label><div><span className="label">Labels</span><div className="space-y-2">{labelsQuery.data?.map((label) => <label key={label._id} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={editForm.labels.includes(label._id)} onChange={() => setEditForm({ ...editForm, labels: editForm.labels.includes(label._id) ? editForm.labels.filter((id) => id !== label._id) : [...editForm.labels, label._id] })} /><span className="h-2 w-2 rounded-full" style={{ backgroundColor: label.color }} />{label.name}</label>)}</div></div><Button className="w-full" disabled={updateMutation.isPending} onClick={saveDetail}>{updateMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Lưu thuộc tính</Button></aside></div>}</Dialog>

    <Dialog open={planOpen} onOpenChange={setPlanOpen} title="Chuẩn bị thực thi" description={`${selected.length} Test Case Approved · hệ thống tách Manual Run và Automation Run.`} className="max-w-5xl bg-slate-50/95 dark:bg-[#141519]">
      <div className="space-y-4">
        <div className="grid gap-3 rounded-xl border border-violet-200 bg-gradient-to-r from-violet-50 via-white to-sky-50 p-3 sm:grid-cols-3 dark:border-violet-900 dark:from-violet-950/30 dark:via-slate-900 dark:to-sky-950/20">
          <div className="rounded-lg bg-white/80 px-3 py-2.5 shadow-sm dark:bg-slate-900/70"><p className="text-xs font-medium text-slate-500">Test Case đã chọn</p><p className="mt-1 text-lg font-bold text-slate-900 dark:text-white">{selected.length}</p></div>
          <div className="rounded-lg bg-white/80 px-3 py-2.5 shadow-sm dark:bg-slate-900/70"><p className="text-xs font-medium text-slate-500">Automation Ready</p><p className="mt-1 text-lg font-bold text-violet-700 dark:text-violet-300">{automationReadyCount}/{selected.length}</p></div>
          <div className="rounded-lg bg-white/80 px-3 py-2.5 shadow-sm dark:bg-slate-900/70"><p className="text-xs font-medium text-slate-500">Phương thức đang chọn</p><p className="mt-1 text-lg font-bold text-slate-900 dark:text-white">{planForm.executionMode}</p></div>
        </div>

        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#191a1f]">
          <div className="mb-3"><p className="text-sm font-bold text-slate-900 dark:text-white">Phương thức mặc định</p><p className="mt-1 text-xs text-slate-500">Chọn cách thực thi chung; bạn vẫn có thể ghi đè cho từng Test Case.</p></div>
          <div className="grid gap-3 sm:grid-cols-2">{[
            { id: 'Manual', title: 'Manual', text: `${manualReadyCount}/${selected.length} case có thể chạy thủ công`, icon: UserRound, tone: 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300' },
            { id: 'Automation', title: 'Automation', text: `${automationReadyCount}/${selected.length} case có script sẵn sàng`, icon: Bot, tone: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300' },
            { id: 'Manual', title: 'Manual', text: 'Tự chia theo readiness, vẫn được ghi đè từng case', icon: Layers3, tone: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
          ].map((option) => { const Icon = option.icon; const active = planForm.executionMode === option.id; return <button key={option.id} type="button" onClick={() => setPlanForm({ ...planForm, executionMode: option.id })} className={cn('group rounded-xl border p-4 text-left transition hover:-translate-y-0.5 hover:shadow-md', active ? 'border-violet-500 bg-violet-50 ring-2 ring-violet-200 dark:bg-violet-950/30 dark:ring-violet-900' : 'border-slate-200 bg-white hover:border-violet-300 dark:border-slate-700 dark:bg-slate-900')}><span className={cn('grid h-9 w-9 place-items-center rounded-lg', option.tone)}><Icon className="h-4 w-4" /></span><strong className="mt-3 block text-sm text-slate-900 dark:text-white">{option.title}</strong><span className="mt-1 block text-xs leading-5 text-slate-500">{option.text}</span></button> })}</div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#191a1f]">
          <p className="mb-3 text-sm font-bold text-slate-900 dark:text-white">Thông tin Test Run</p>
          <div className="grid gap-4 sm:grid-cols-2"><label><span className="label">Tên kế hoạch chạy</span><Input value={planForm.name} onChange={(event) => setPlanForm({ ...planForm, name: event.target.value })} placeholder="Regression plan · Release 1.2" /></label><label><span className="label">Tên Test Run</span><Input value={planForm.runName} onChange={(event) => setPlanForm({ ...planForm, runName: event.target.value })} placeholder="Regression · Build 1.2.0" /></label></div>
        </section>

        {automationSelectionCount > 0 && <section className="overflow-hidden rounded-xl border border-emerald-200 bg-white shadow-sm dark:border-emerald-900 dark:bg-[#191a1f]"><div className="flex items-center gap-3 border-b border-emerald-100 bg-emerald-50/80 px-4 py-3 dark:border-emerald-900 dark:bg-emerald-950/30"><span className="grid h-9 w-9 place-items-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"><MonitorCog className="h-4 w-4" /></span><div><p className="text-sm font-bold text-emerald-950 dark:text-emerald-100">Môi trường Automation</p><p className="mt-0.5 text-xs text-emerald-700 dark:text-emerald-300">Cấu hình runtime dùng khi worker thực thi script.</p></div></div><div className="grid gap-4 p-4 sm:grid-cols-2"><label><span className="label">Test Environment Ready *</span><Select value={planForm.testEnvironment} onChange={(event) => setPlanForm({ ...planForm, testEnvironment: event.target.value })}><option value="">Chọn môi trường Automation</option>{readyEnvironments.map((item) => <option key={item._id} value={item._id}>{item.name} · {item.targetUrl}</option>)}</Select></label><label><span className="label">Build / phiên bản</span><Input value={planForm.buildLabel} onChange={(event) => setPlanForm({ ...planForm, buildLabel: event.target.value })} placeholder="v1.2.0 · abc123" /></label><label><span className="label">Trình duyệt</span><Input value={planForm.browser} onChange={(event) => setPlanForm({ ...planForm, browser: event.target.value })} placeholder="Chrome latest" /></label><label><span className="label">Hệ điều hành / thiết bị</span><Input value={[planForm.operatingSystem, planForm.device].filter(Boolean).join(' · ')} onChange={(event) => setPlanForm({ ...planForm, operatingSystem: event.target.value, device: '' })} placeholder="Windows 11 · Desktop 1440×900" /></label></div>{!readyEnvironments.length && <p className="mx-4 mb-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:bg-amber-950/30 dark:text-amber-300">Chưa có Test Environment Ready. Hãy tạo hoặc provision trong Automation Workspace.</p>}</section>}

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#191a1f]"><div className="grid grid-cols-[minmax(0,1fr)_150px_170px] gap-3 bg-slate-100 px-4 py-3 text-xs font-bold uppercase tracking-wide text-slate-500 dark:bg-slate-900"><span>Test Case</span><span>Readiness</span><span>Phương thức Run</span></div><div className="max-h-64 overflow-y-auto">{selectedItems.map((item) => { const mode = planForm.executionMode; const ready = item.executionReadiness; return <div key={item._id} className="grid grid-cols-[minmax(0,1fr)_150px_170px] items-center gap-3 border-t border-slate-100 px-4 py-3 text-sm transition hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900/60"><span className="truncate font-semibold text-slate-800 dark:text-slate-100">{item.testCase.title}</span><span className={cn('w-fit rounded-full px-2.5 py-1 text-xs font-semibold', ready?.automationReady ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>{ready?.automationReady ? 'Automation Ready' : 'Manual Ready'}</span><span className="text-xs font-semibold">{mode}</span></div> })}</div></section>

        {blockedSelection.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300"><span>{blockedSelection.length} Test Case chưa sẵn sàng cho phương thức đã chọn. Chọn phương thức khác hoặc hoàn tất script.</span>{firstAutomationBlocked && <Button asChild size="sm" variant="outline"><Link to={`/automation?project=${activeProject}&testCase=${idOf(firstAutomationBlocked.testCase)}`}>Mở Automation Lab</Link></Button>}</div>}

        <div className="sticky bottom-0 flex justify-end gap-2 border-t border-slate-200 bg-slate-50/95 pt-4 backdrop-blur dark:border-slate-800 dark:bg-[#141519]/95"><Button variant="outline" onClick={() => setPlanOpen(false)}>Hủy</Button><Button disabled={planMutation.isPending || !selected.length || blockedSelection.length > 0 || (automationSelectionCount > 0 && !planForm.testEnvironment)} onClick={() => planMutation.mutate()}>{planMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}Tạo Test Run</Button></div>
      </div>
    </Dialog>
  </main>
}

function toEditForm(item) { return { cycle: idOf(item.cycle), assignee: idOf(item.assignee), labels: (item.labels || []).map(idOf), estimate: item.estimate || item.testCase?.estimatedTime || 0, dueDate: item.dueDate ? new Date(item.dueDate).toISOString().slice(0, 10) : '' } }
