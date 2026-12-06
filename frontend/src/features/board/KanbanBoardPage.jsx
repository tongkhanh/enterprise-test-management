import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, CalendarDays, Check, CheckSquare2, ChevronRight, Clock3, Filter, FolderClosed, GripVertical, Loader2,
  MoreHorizontal, Pencil, PlayCircle, Plus, UserRound, X,
} from 'lucide-react'
import { toast } from 'sonner'
import { agileApi, automationLabApi, boardApi, catalogApi, executionApi, workspaceApi } from '@/api/client'
import { Avatar, EmptyState } from '@/components/common/PageKit'
import { Badge, Button, Card, Dialog, Input, Select, Textarea } from '@/components/ui'
import { cn, formatDate, idOf } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import RunPreparationDialog from './RunPreparationDialog'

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
const executionResultBadges = { Passed: ['Đạt', 'green'], Failed: ['Không đạt', 'red'], Blocked: ['Bị chặn', 'amber'], Skipped: ['Bỏ qua', 'slate'], NotRun: ['Chưa chạy', 'slate'] }

function groupBoardItems(items) {
  const groups = new Map()
  for (const item of items) {
    const suite = item.testCase?.testSuite
    const inSuite = suite && !suite.isDesignIntake
    const legacyName = item.studioHandoffManaged ? 'Case đã rút khỏi bàn giao' : inSuite ? suite.name : 'Case cũ chưa phân Suite'
    const group = item.suiteHandoff || { id: item.studioHandoffManaged ? 'historical' : inSuite ? `legacy:${idOf(suite)}` : 'legacy:unassigned', name: legacyName }
    if (!groups.has(group.id)) groups.set(group.id, { ...group, items: [] })
    groups.get(group.id).items.push(item)
  }
  return [...groups.values()].sort((a, b) => Number(Boolean(b.revision)) - Number(Boolean(a.revision)) || a.name.localeCompare(b.name, 'vi'))
}

function suiteCycleItems(group, activeCycle) {
  const scheduled = group.items.filter((item) => idOf(item.cycle) === activeCycle)
  return scheduled.length ? scheduled : group.items.filter((item) => !item.cycle)
}

function suiteBoardColumn(group, activeCycle) {
  const items = suiteCycleItems(group, activeCycle)
  if (!items.some((item) => idOf(item.cycle) === activeCycle)) return 'Backlog'
  if (items.every((item) => item.status === 'Done')) return 'Done'
  if (items.every((item) => ['InReview', 'Done'].includes(item.status))) return 'InReview'
  return items.some((item) => ['InProgress', 'InReview', 'Done'].includes(item.status)) ? 'InProgress' : 'Todo'
}

const isApprovedCase = (item) => item.reviewState === 'Approved' && ['Approved', 'Active'].includes(item.testCase?.status)
const canPrepareCase = (item) => item.status === 'Todo' && isApprovedCase(item) && !item.testRun && !item.testPlan
const canRescheduleCase = (item) => ['Backlog', 'Todo'].includes(item.status) && isApprovedCase(item) && !item.testRun && !item.testPlan

function suiteMoveBlocker(item, status, execution) {
  if (!allowedNext[item.status]?.includes(status)) return 'Cần chuyển qua các bước liền kề.'
  if (status === 'Backlog' && (item.testRun || item.testPlan)) return 'Case đã có kế hoạch thực thi.'
  if (status === 'Todo' && !item.cycle && !isApprovedCase(item)) return 'Case cần được duyệt trước khi xếp lịch.'
  if (status === 'InProgress' && !item.testRun) return 'Chưa có Test Run.'
  if (status === 'InReview' && item.reviewState !== 'Approved') return 'Case cần được QA duyệt lại.'
  if (['InReview', 'Done'].includes(status) && (!item.testRun || !item.executionResult || item.executionResult === 'NotRun')) return 'Chưa ghi nhận kết quả thực thi.'
  if (status === 'Done' && item.executionResult === 'Failed' && !execution?.bugReported) return 'Cần triage và liên kết Bug.'
  if (status === 'Done' && ['Blocked', 'Skipped'].includes(item.executionResult) && !String(execution?.actualResult || execution?.notes || '').trim()) return 'Cần ghi lý do hoặc rủi ro còn lại.'
  return ''
}

function suiteRunProgress(items) {
  const byRun = new Map()
  for (const item of items) {
    if (!item.testRun) continue
    const id = idOf(item.testRun)
    if (!byRun.has(id)) byRun.set(id, { run: item.testRun, item, total: 0, complete: 0 })
    const progress = byRun.get(id)
    progress.total++
    if (item.executionResult && item.executionResult !== 'NotRun') progress.complete++
  }
  return [...byRun.values()]
}

function SuiteBoardCard({ group, onOpen, onOpenRun, moveControls, actions, busy, unscheduledCount = 0 }) {
  const scriptCount = group.items.filter((item) => item.executionReadiness?.hasScript ?? item.executionReadiness?.automationReady).length
  const done = group.items.filter((item) => item.status === 'Done').length
  const todo = group.items.filter((item) => item.status === 'Todo').length
  const runs = suiteRunProgress(group.items)
  return <article className="rounded-xl border border-violet-200 bg-violet-50 shadow-sm transition hover:border-violet-500 dark:border-violet-900 dark:bg-violet-950/35">
    <button type="button" onClick={onOpen}
      className="flex w-full min-w-0 items-start gap-2 rounded-xl p-3 text-left transition hover:bg-violet-100 focus-visible:outline-2 focus-visible:outline-violet-600 dark:hover:bg-violet-950/65">
    <FolderClosed aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-violet-700 dark:text-violet-300" />
    <span className="min-w-0 flex-1">
      <span className="block break-words font-bold text-violet-950 dark:text-violet-100">{group.name}</span>
      <span className="mt-1 block text-xs text-slate-700 dark:text-slate-200">{group.items.length} Test Case · {scriptCount} có script</span>
      {group.items.some((item) => item.cycle) && <span className="mt-2 flex flex-wrap gap-1"><Badge tone="green">{done}/{group.items.length} hoàn tất</Badge>{todo > 0 && <Badge tone="blue">{todo} chưa bắt đầu</Badge>}</span>}
      {unscheduledCount > 0 && <span className="mt-1 block text-xs font-medium text-amber-800 dark:text-amber-300">{unscheduledCount} case chưa lên lịch</span>}
      {group.revision && <span className="mt-1 block break-words text-xs text-slate-500 dark:text-slate-400">{group.round} · Bàn giao lần {group.revision}</span>}
      <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-violet-800 dark:text-violet-300">Mở Kanban của Suite <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" /></span>
    </span>
    </button>
    {(actions.length > 0 || runs.length > 0) && <div className="space-y-2 px-3 pb-2.5">
      {actions.map(({ label, hint, secondary, icon: Icon, onClick }) => <div key={label}>
        {hint && <p className="mb-1.5 text-xs font-medium text-amber-800 dark:text-amber-300">{hint}</p>}
        <Button type="button" size="sm" variant={secondary ? 'outline' : undefined} className="h-auto min-h-8 w-full whitespace-normal" disabled={busy} onClick={onClick}>
          <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />{label}
        </Button>
      </div>)}
      {runs.length > 0 && <ul className="space-y-2" aria-label={`Test Run của ${group.name}`}>
        {runs.map(({ run, item, total, complete }) => <li key={idOf(run)}>
          <Button type="button" size="sm" variant="outline" className="h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left whitespace-normal" onClick={() => onOpenRun(run, item)}>
            <PlayCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-violet-700 dark:text-violet-300" />
            <span className="min-w-0">
              <span className="block break-words">{runs.length === 1 ? 'Mở Test Run' : run.name}</span>
              <span className="block text-[11px] font-normal text-slate-600 dark:text-slate-300">{run.executionMode || 'Manual'} · {complete}/{total} có kết quả</span>
            </span>
          </Button>
        </li>)}
      </ul>}
    </div>}
    {moveControls && <div className="flex items-center gap-2 border-t border-violet-200/80 px-3 py-2 dark:border-violet-900">
      <button type="button" draggable={!moveControls.busy} disabled={moveControls.busy} aria-label={`Kéo Suite ${group.name}`} title="Kéo Suite sang cột được viền tím hoặc chọn cột bên cạnh"
        className="grid h-8 w-8 shrink-0 cursor-grab place-items-center rounded-md border border-violet-200 text-violet-700 hover:bg-violet-100 active:cursor-grabbing disabled:cursor-wait dark:border-violet-800 dark:text-violet-300 dark:hover:bg-violet-900"
        onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-etms-board-suite', group.id); moveControls.onDragStart() }} onDragEnd={moveControls.onDragEnd}>
        <GripVertical aria-hidden="true" className="h-4 w-4" />
      </button>
      <Select aria-label={`Chuyển Suite ${group.name} sang cột`} className="h-8 min-w-0 flex-1 border-violet-200 text-xs dark:border-violet-800" disabled={moveControls.busy} value="" onChange={(event) => moveControls.onMove(event.target.value)}>
        <option value="" disabled>{moveControls.pending ? 'Đang chuyển Suite…' : 'Chuyển sang cột…'}</option>
        {columns.filter((column) => allowedNext[moveControls.status].includes(column.id)).map((column) => <option key={column.id} value={column.id}>{column.label}</option>)}
      </Select>
    </div>}
  </article>
}

function SuiteCaseBoard({ items, overview, selected, cardProps, columnProps }) {
  if (overview) return <div className="m-5 min-h-0 flex-1 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
    <div className="min-w-[520px]">{items.map((item) => <BoardCard key={item._id} item={item} {...cardProps} backlogOnly readOnly />)}</div>
  </div>
  return <div role="region" aria-label="Kanban Test Case của Suite" tabIndex={0} className="flex min-h-0 flex-1 gap-3 overflow-auto p-5">
    {columns.map((column) => <BoardColumn key={column.id} column={column} items={items.filter((item) => item.status === column.id)} selected={selected} {...cardProps} {...columnProps} />)}
  </div>
}

function BoardColumn({ column, items, selected, onSelect, onOpen, onMove, dragging, onDragStart, onDragEnd, onDrop, readOnly, scheduling }) {
  const isDropTarget = Boolean(!readOnly && !scheduling && dragging && allowedNext[dragging.status]?.includes(column.id))
  return <section data-column={column.id} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = isDropTarget ? 'move' : 'none' }} onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData('text/plain'); if (id) onDrop(id, column.id) }} className={cn('flex h-full min-h-0 w-[260px] shrink-0 flex-col overflow-hidden rounded-xl border shadow-sm transition xl:w-0 xl:min-w-[200px] xl:flex-1 dark:border-slate-800 dark:bg-[#141519]', column.border, column.surface, isDropTarget && 'border-violet-400 bg-violet-50/80 ring-2 ring-violet-300 dark:bg-violet-950/20')}>
    <div className={cn('flex h-12 items-center gap-2 border-b bg-gradient-to-r px-3 dark:border-slate-800 dark:from-slate-800 dark:to-slate-900', column.border, column.header)}><span className={cn('h-2.5 w-2.5 rounded-full shadow-sm ring-4 ring-white/70', column.color)} /><h2 className="text-xs font-bold text-slate-800 dark:text-slate-100">{column.label}</h2><span className={cn('ml-auto min-w-6 rounded-full px-2 py-0.5 text-center text-[10px] font-bold shadow-sm', column.count)}>{items.length}</span></div>
    <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-2.5">
      {items.map((item) => <BoardCard key={item._id} item={item} selected={selected.includes(item._id)} onSelect={onSelect} onOpen={onOpen} onMove={onMove} onDragStart={onDragStart} onDragEnd={onDragEnd} readOnly={readOnly} scheduling={scheduling} />)}
      {!items.length && <div className={cn('grid min-h-28 place-items-center rounded-lg border border-dashed px-4 text-center text-xs font-medium', column.empty, 'dark:border-slate-700 dark:bg-slate-900/30 dark:text-slate-500')}>{isDropTarget ? `Thả thẻ vào ${column.label}` : 'Chưa có Test Case'}</div>}
    </div>
  </section>
}

function BoardCard({ item, selected, onSelect, onOpen, onMove, backlogOnly = false, readOnly = false, scheduling = false, onDragStart, onDragEnd }) {
  const testCase = item.testCase || {}
  const statusMeta = columns.find((column) => column.id === item.status) || columns[0]
  const result = executionResultBadges[item.executionResult]

  if (backlogOnly) return <article data-card={item._id} className={cn('group grid min-h-16 grid-cols-[28px_minmax(0,1fr)_112px_88px_56px] items-center gap-3 border-b border-slate-200/80 px-4 py-2.5 transition odd:bg-white even:bg-slate-50/80 last:border-b-0 hover:!bg-violet-50 dark:border-slate-800 dark:odd:bg-[#171719] dark:even:bg-slate-900/50 dark:hover:!bg-violet-950/30', selected && '!bg-violet-100/80 dark:!bg-violet-950/40')}>
    <button type="button" disabled={readOnly} aria-label="Chọn Test Case" aria-pressed={selected} className={cn('grid h-4 w-4 place-items-center rounded border', selected ? 'border-violet-600 bg-violet-600 text-white' : 'border-slate-300 dark:border-slate-600')} onClick={() => onSelect(item._id)}>{selected && <Check className="h-3 w-3" />}</button>
    <button type="button" className="min-w-0 text-left" onClick={() => onOpen(item)}><span className="text-[11px] font-medium text-slate-400">TC-{idOf(testCase).slice(-6).toUpperCase()}</span><span className="ml-2 truncate text-sm font-medium text-slate-800 group-hover:text-violet-700 dark:text-slate-100 dark:group-hover:text-violet-300">{testCase.title}</span></button>
    <span className="flex flex-wrap gap-1 justify-self-start"><Badge tone={priorityTone[testCase.priority] || 'slate'}>{testCase.priority}</Badge>{result && <Badge tone={result[1]}>{result[0]}</Badge>}{readOnly && <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>}</span>
    <span className="flex items-center gap-1 justify-self-start text-xs text-slate-500"><Clock3 className="h-3.5 w-3.5" />{item.estimate || testCase.estimatedTime || 0}m</span>
    <span className="justify-self-start">{item.assignee ? <Avatar user={item.assignee} className="h-6 w-6 text-[8px]" /> : <UserRound className="h-4 w-4 text-slate-400" />}</span>
  </article>

  return <article data-card={item._id} className={cn('group relative overflow-hidden rounded-xl border border-slate-200 bg-white p-3 pl-4 shadow-[0_2px_10px_rgba(15,23,42,0.07)] transition hover:-translate-y-0.5 hover:border-violet-300 hover:shadow-[0_8px_20px_rgba(76,29,149,0.13)] dark:border-slate-800 dark:bg-[#1b1c21]', selected && 'border-violet-400 ring-2 ring-violet-300/60')}>
    <span aria-hidden="true" className={cn('absolute inset-y-0 left-0 w-1', statusMeta.color)} />
    <div className="flex items-start gap-2"><button type="button" aria-label="Chọn thẻ" disabled={readOnly} aria-pressed={selected} className={cn('mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded border', selected ? 'border-violet-600 bg-violet-600 text-white' : 'border-slate-300')} onClick={(event) => { event.stopPropagation(); onSelect(item._id) }}>{selected && <Check className="h-3 w-3" />}</button><button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(item)}><p className="inline-flex rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-slate-500 dark:bg-slate-800 dark:text-slate-400">TC-{idOf(testCase).slice(-6).toUpperCase()}</p><h3 className="mt-1.5 line-clamp-2 text-[13px] font-bold leading-5 text-slate-900 transition group-hover:text-violet-800 dark:text-slate-100 dark:group-hover:text-violet-300">{testCase.title}</h3></button><button type="button" aria-label={`Chỉnh sửa ${testCase.title}`} title="Chỉnh Assignee, estimate, due date và labels" className="shrink-0 rounded p-1 text-slate-400 hover:bg-violet-50 hover:text-violet-700" onClick={() => onOpen(item)}><Pencil className="h-3.5 w-3.5" /></button>{!readOnly && !scheduling && <button type="button" draggable aria-label={`Kéo thẻ ${testCase.title}`} title="Giữ biểu tượng này và kéo sang cột được viền tím" className="shrink-0 cursor-grab touch-none rounded border border-transparent p-1 text-slate-400 hover:border-violet-200 hover:bg-violet-50 hover:text-violet-600 active:cursor-grabbing" onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(item._id)); event.dataTransfer.setData('application/x-etms-board-item', String(item._id)); onDragStart(item) }} onDragEnd={onDragEnd}><GripVertical className="h-4 w-4" /></button>}</div>
    <div className="mt-3 flex flex-wrap gap-1.5"><Badge tone={priorityTone[testCase.priority] || 'slate'}>{testCase.priority}</Badge>{result && <Badge tone={result[1]}>{result[0]}</Badge>}{item.reviewState !== 'Approved' && <Badge tone="red">Cần duyệt lại</Badge>}{item.labels?.slice(0, 2).map((label) => <span key={label._id} className="inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[9px]"><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: label.color }} />{label.name}</span>)}</div>
    <div className="mt-3 flex items-center gap-3 border-t border-slate-100 pt-2.5 text-xs font-medium text-slate-600 dark:border-slate-800 dark:text-slate-400"><span className="flex items-center gap-1"><Clock3 className="h-3 w-3 text-blue-500" />{item.estimate || testCase.estimatedTime || 0}m</span><span className="flex items-center gap-1"><CheckSquare2 className="h-3 w-3 text-emerald-500" />{testCase.testSteps?.length || 0}</span><button type="button" className="ml-auto flex min-w-0 items-center gap-1 rounded px-1 py-0.5 hover:bg-violet-50 hover:text-violet-700" onClick={() => onOpen(item)}>{item.assignee ? <><Avatar user={item.assignee} className="h-5 w-5 text-[7px]" /><span className="max-w-20 truncate">{item.assignee.fullName}</span></> : <><UserRound className="h-3.5 w-3.5 text-violet-500" /><span>Phân công</span></>}</button></div>
    {item.dueDate && <p className="mt-2 text-xs font-medium text-slate-600 dark:text-slate-300">Hạn thực hiện · {formatDate(item.dueDate)}</p>}
    {canPrepareCase(item) && <div className="mt-2"><Badge tone="amber">Chưa có Test Run</Badge></div>}
    {!readOnly && !scheduling && <label className="mt-2 block"><span className="sr-only">Chuyển trạng thái</span><select className="h-8 w-full rounded-md border border-slate-200 bg-slate-50 px-2 text-[10px] font-semibold text-slate-700 outline-none transition hover:border-violet-300 focus:border-violet-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300" value={item.status} onChange={(event) => onMove(item, event.target.value)}><option value={item.status}>{columns.find((column) => column.id === item.status)?.label}</option>{(allowedNext[item.status] || []).map((status) => <option key={status} value={status}>{columns.find((column) => column.id === status)?.label}</option>)}</select></label>}
  </article>
}

export default function KanbanBoardPage({ embeddedProject = '' }) {
  const queryClient = useQueryClient()
  const user = useAuthStore((state) => state.user)
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [projectId, setProjectId] = useState(embeddedProject || searchParams.get('project') || '')
  const cycleId = searchParams.get('cycle') || ''
  const setCycleId = (value) => setSearchParams((previous) => {
    const next = new URLSearchParams(previous)
    if (value) next.set('cycle', value)
    else next.delete('cycle')
    return next
  }, { replace: true })
  const [assignee, setAssignee] = useState('')
  const [priority, setPriority] = useState('')
  const [suiteFilter, setSuiteFilter] = useState(searchParams.get('suite') || '')
  const [batchAssignee, setBatchAssignee] = useState('')
  const [selected, setSelected] = useState([])
  const [detail, setDetail] = useState(null)
  const suiteViewId = searchParams.get('openSuite')
  const [suiteMoveRequest, setSuiteMoveRequest] = useState(null)
  const [planScope, setPlanScope] = useState(null)
  const [planForm, setPlanForm] = useState({ runName: '', environment: 'Staging', executionMode: 'Manual', testEnvironment: '', buildLabel: '', browser: 'Chrome', operatingSystem: '', device: '' })
  const [editForm, setEditForm] = useState(null)
  const [cycleOpen, setCycleOpen] = useState(false)
  const [cycleForm, setCycleForm] = useState({ name: '', goal: '', startDate: '', endDate: '' })
  const [destinationCycle, setDestinationCycle] = useState('')
  const [dragging, setDragging] = useState(null)
  const [draggingSuite, setDraggingSuite] = useState(null)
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
  const activeCycleRecord = visibleCycles.find((cycle) => cycle._id === activeCycle)
  const availableCycles = (cyclesQuery.data || []).filter((cycle) => ['Planning', 'Active'].includes(cycle.status))
  const boardKey = ['kanban-board', activeProject, activeCycle]
  const boardQuery = useQuery({ queryKey: boardKey, queryFn: () => boardApi.get({ project: activeProject, cycle: activeCycle }), enabled: Boolean(activeProject), refetchInterval: 10000 })
  const membersQuery = useQuery({ queryKey: ['members', activeProject], queryFn: () => catalogApi.members(activeProject), enabled: Boolean(activeProject) })
  const labelsQuery = useQuery({ queryKey: ['labels', activeProject], queryFn: () => agileApi.labels(activeProject), enabled: Boolean(activeProject) })
  const openPlan = planScope?.project === activeProject && planScope?.cycle === activeCycle ? planScope : null
  const planItems = openPlan ? (boardQuery.data?.items || []).filter((item) => openPlan.itemIds.includes(item._id)) : []
  const environmentsQuery = useQuery({ queryKey: ['test-environments', activeProject], queryFn: () => automationLabApi.environments(activeProject), enabled: Boolean(openPlan) })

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
      const ids = selectedItems.filter((item) => !item.cycle && item.status === 'Backlog' && isApprovedCase(item)).map((item) => item._id)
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
      const key = boardKey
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
  const moveSuite = useMutation({
    mutationFn: async ({ items, status, cycle }) => {
      const failures = []
      for (const item of items) {
        try {
          await boardApi.move(item._id, { status, cycle: status === 'Backlog' ? null : cycle })
        } catch (error) {
          failures.push(error)
        }
      }
      return failures
    },
    onSuccess: async (failures, { group, items, status }) => {
      queryClient.invalidateQueries({ queryKey: ['project-activity'] })
      await refresh()
      const label = columns.find((column) => column.id === status).label
      const moved = items.length - failures.length
      if (failures.length) {
        toast.error(`${group.name} · Đã chuyển ${moved}/${items.length} Test Case`, { description: failures[0].message })
      } else {
        toast.success(`${group.name} · Đã chuyển ${moved} Test Case sang ${label}.`)
      }
    },
  })
  const updateMutation = useMutation({
    mutationFn: async ({ id, body, schedule }) => {
      if (schedule) await boardApi.move(id, schedule)
      return boardApi.update(id, body)
    },
    onSuccess: (updated, { schedule }) => {
      setDetail(schedule ? null : updated)
      setEditForm(toEditForm(updated))
      toast.success('Đã cập nhật thẻ.')
    },
    onError: async (error, { id, schedule }) => {
      if (schedule) {
        const latest = await boardApi.item(id).catch(() => null)
        if (latest) setDetail((current) => current?._id === id ? latest : current)
      }
      toast.error(error.message)
    },
    onSettled: refresh,
  })
  const planMutation = useMutation({
    mutationFn: ({ scope, items }) => boardApi.createPlan({
      project: scope.project, cycle: scope.cycle,
      boardItemIds: items.map((item) => item._id),
      ...planForm, name: planForm.runName.trim(), runName: planForm.runName.trim(),
    }),
    onSuccess: ({ plan, run, reused }, { scope, items }) => {
      refresh()
      queryClient.invalidateQueries({ queryKey: ['e2e-runs', scope.project] })
      setPlanScope(null)
      toast.success(reused ? 'Đã mở Test Run hiện có' : `Đã tạo Test Run cho ${scope.suiteName}`)
      openRun(run, { testPlan: plan, testCase: items[0]?.testCase }, scope.project)
    },
    onError: (error) => toast.error('Không thể tạo kế hoạch chạy', { description: error.message }),
  })

  const groups = groupBoardItems(boardQuery.data?.items || [])
  const hasCycleColumns = !['backlog', 'all'].includes(activeCycle)
  const scopeItems = (group) => hasCycleColumns ? suiteCycleItems(group, activeCycle) : group.items
  const visibleGroups = groups.filter((group) => (!suiteFilter || group.id === suiteFilter)
    && scopeItems(group).some((item) => (!assignee || idOf(item.assignee) === assignee) && (!priority || item.testCase?.priority === priority)))
  const openedGroup = groups.find((group) => group.id === suiteViewId)
  const suiteItems = openedGroup ? scopeItems(openedGroup) : []
  const scopedVisibleItems = visibleGroups.flatMap(scopeItems)
  const visibleItems = hasCycleColumns ? scopedVisibleItems.filter((item) => idOf(item.cycle) === activeCycle) : scopedVisibleItems
  const suiteBacklogCount = openedGroup?.items.filter((item) => !item.cycle).length || 0
  const canMoveSuites = hasCycleColumns && canExecute
  const moveBusy = moveMutation.isPending || moveSuite.isPending || assignCycle.isPending
  const selectedItems = (openedGroup ? suiteItems : visibleItems).filter((item) => selected.includes(item._id))
  const activeFilterCount = Number(Boolean(assignee)) + Number(Boolean(priority)) + Number(Boolean(suiteFilter))
  const assignPeople = useMutation({
    mutationFn: async () => {
      const results = await Promise.allSettled(selectedItems.map((item) => boardApi.update(item._id, { assignee: batchAssignee })))
      return selectedItems.filter((_, index) => results[index].status === 'rejected').map((item) => item._id)
    },
    onSuccess: (failed) => {
      refresh(); queryClient.invalidateQueries({ queryKey: ['project-activity'] })
      if (failed.length) { setSelected(failed); toast.error(`Còn ${failed.length} case chưa giao được.`) }
      else { setBatchAssignee(''); toast.success('Đã giao các Test Case đã chọn.') }
    },
  })
  const readyEnvironments = (environmentsQuery.data || []).filter((item) => item.status === 'Ready')
  const selectedEnvironment = readyEnvironments.find((item) => item._id === planForm.testEnvironment)
  const isAutomationReady = (item) => {
    const readiness = item.executionReadiness
    return readiness?.automationReady && (!selectedEnvironment || !readiness.runtimes || readiness.runtimes.some((runtime) =>
      (!runtime.targetUrl || runtime.targetUrl === selectedEnvironment.targetUrl)
      && (runtime.environmentId == null || runtime.environmentId === selectedEnvironment._id)))
  }
  const openRun = (run, item, project = activeProject) => {
    const query = new URLSearchParams({ project, step: 'execution', run: idOf(run) })
    const profile = item?.testPlan?.systemProfile || item?.testCase?.e2e?.systemProfile
    if (profile) query.set('profile', idOf(profile))
    navigate(`/test-execution?${query.toString()}`)
  }
  const toggleSelect = (id) => setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  const openDetail = (item) => { setDetail(item); setEditForm(toEditForm(item)) }
  const preparePlan = (items, suiteName, manualRunIds) => {
    const itemIds = items.map((item) => item._id)
    setPlanScope({ project: activeProject, cycle: activeCycle, suiteName, itemIds, selectedIds: itemIds })
    setPlanForm((current) => ({
      ...current,
      executionMode: manualRunIds ? 'Automation' : 'Manual',
      runName: manualRunIds ? `${suiteName} · Automation` : suiteName,
      manualRunIds,
    }))
  }
  const requestMove = (item, status) => {
    if (!canExecute || moveBusy) return
    if (!hasCycleColumns) return toast.info('Chọn case rồi dùng “Đưa vào Test Cycle” để xếp lịch.')
    if (status === 'Backlog' && (item.testPlan || item.testRun)) return toast.info('Case đã có kế hoạch thực thi trong Cycle.')
    if (!allowedNext[item.status]?.includes(status)) return toast.error('Hãy chuyển thẻ lần lượt theo các bước của quy trình.')
    if (status === 'InProgress' && !item.testRun) return toast.info('Về Test Board và bấm “Chuẩn bị thực thi” trên thẻ Suite để tạo Test Run.')
    moveMutation.mutate({ item, status })
  }
  const dropCard = (id, status) => {
    const item = boardQuery.data?.items?.find((candidate) => candidate._id === id)
    setDragging(null)
    if (item && item.status !== status) requestMove(item, status)
  }
  const openSuite = (group, cycle = activeCycle, ids = []) => {
    setSelected(ids)
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous)
      next.set('openSuite', group.id)
      next.set('cycle', cycle)
      return next
    })
  }
  const closeSuite = () => {
    setSelected([])
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous)
      next.delete('openSuite')
      return next
    })
  }
  const requestSuiteMove = (group, status) => {
    if (!group || !canMoveSuites || moveBusy) return
    const from = suiteBoardColumn(group, activeCycle)
    if (from === status) return
    if (!allowedNext[from].includes(status)) return toast.error('Hãy chuyển Suite lần lượt theo các cột của quy trình.')
    setSuiteMoveRequest({ id: group.id, from, status, cycle: activeCycle, project: activeProject })
  }
  const moveGroup = suiteMoveRequest?.cycle === activeCycle && suiteMoveRequest.project === activeProject
    ? groups.find((group) => group.id === suiteMoveRequest.id) : null
  const moveTarget = columns.find((column) => column.id === suiteMoveRequest?.status)
  const moveCandidates = moveGroup && suiteBoardColumn(moveGroup, activeCycle) === suiteMoveRequest.from
    ? scopeItems(moveGroup).filter((item) => {
      if (suiteMoveRequest.startIds) return suiteMoveRequest.startIds.includes(item._id) && item.status === 'Todo'
      const order = columns.findIndex((column) => column.id === item.status)
      const targetOrder = columns.indexOf(moveTarget)
      const forward = columns.findIndex((column) => column.id === suiteMoveRequest.from) < targetOrder
      return forward ? order < targetOrder : order > targetOrder
    }) : []
  const executionRunIds = [...new Set(moveCandidates.filter((item) => moveTarget?.id === 'Done' && ['Failed', 'Blocked', 'Skipped'].includes(item.executionResult)).map((item) => idOf(item.testRun)).filter(Boolean))]
  const moveExecutions = useQuery({
    queryKey: ['board-suite-move-executions', activeProject, ...executionRunIds],
    enabled: executionRunIds.length > 0,
    staleTime: 0,
    queryFn: async () => (await Promise.all(executionRunIds.map(executionApi.run))).flatMap((run) => run.executions || []),
  })
  const executionsToCheck = moveExecutions.data || []
  const moveRows = moveCandidates.map((item) => ({
    item,
    reason: suiteMoveBlocker(item, moveTarget.id, executionsToCheck.find((execution) => idOf(execution.testRun) === idOf(item.testRun) && idOf(execution.testCase) === idOf(item.testCase))),
  }))
  const movableItems = moveRows.filter((row) => !row.reason).map((row) => row.item)
  const movingIds = new Set(movableItems.map((item) => item._id))
  const projectedColumn = moveGroup && suiteBoardColumn({
    ...moveGroup,
    items: moveGroup.items.map((item) => movingIds.has(item._id)
      ? { ...item, status: moveTarget.id, cycle: moveTarget.id === 'Backlog' ? null : activeCycle }
      : item),
  }, activeCycle)
  const suiteActions = (group) => {
    const items = scopeItems(group)
    if (!canExecute) return []
    if (activeCycle === 'backlog' || (hasCycleColumns && items.every((item) => !item.cycle))) {
      const eligible = items.filter((item) => item.status === 'Backlog' && !item.cycle && isApprovedCase(item))
      return eligible.length ? [{
        label: 'Xếp lịch Suite',
        icon: CalendarDays,
        onClick: () => openSuite(group, 'backlog', eligible.map((item) => item._id)),
      }] : []
    }
    if (!hasCycleColumns) return []
    const actions = []
    const unprepared = items.filter(canPrepareCase)
    if (unprepared.length) actions.push({
      label: 'Chuẩn bị thực thi',
      hint: `${unprepared.length} case chưa có Test Run`,
      icon: PlayCircle,
      onClick: () => preparePlan(unprepared, group.name),
    })
    const startable = items.filter((item) => item.status === 'Todo' && item.testRun)
    if (startable.length) actions.push({
      label: 'Bắt đầu thực thi',
      icon: PlayCircle,
      secondary: actions.length > 0,
      onClick: () => setSuiteMoveRequest({
        id: group.id, from: suiteBoardColumn(group, activeCycle), status: 'InProgress', cycle: activeCycle, project: activeProject,
        startIds: startable.map((item) => item._id),
      }),
    })
    const manualItems = items.filter((item) => item.status !== 'Backlog' && isApprovedCase(item) &&
      item.testPlan && item.testRun && (item.testRun.executionMode || 'Manual') === 'Manual')
    if (manualItems.length) actions.push({
      label: `Tạo lượt Automation · ${manualItems.length} case`,
      icon: PlayCircle,
      secondary: true,
      onClick: () => preparePlan(manualItems, group.name, [...new Set(manualItems.map((item) => idOf(item.testRun)))]),
    })
    return actions
  }
  const selectableSuiteItems = suiteItems.filter((item) => activeCycle !== 'backlog' || (!item.cycle && item.status === 'Backlog' && isApprovedCase(item)))
  const wholeSuiteSelected = selectableSuiteItems.length > 0 && selectableSuiteItems.every((item) => selected.includes(item._id))
  const saveDetail = () => {
    const cycle = editForm.cycle || null
    const schedule = canRescheduleCase(detail) && idOf(detail.cycle) !== (cycle || '')
      ? { cycle, status: cycle ? 'Todo' : 'Backlog' } : null
    updateMutation.mutate({ id: detail._id, schedule, body: {
      assignee: editForm.assignee || null, labels: editForm.labels, estimate: Number(editForm.estimate) || 0, dueDate: editForm.dueDate || null,
    } })
  }

  return <main aria-busy={moveBusy} className="board-workspace flex h-dvh flex-col overflow-hidden bg-slate-200/80 text-slate-900 dark:bg-[#111113] dark:text-slate-100">
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-violet-100 bg-gradient-to-r from-slate-50 via-violet-50/80 to-sky-50/70 px-5 dark:border-slate-800 dark:from-[#171719] dark:via-violet-950/20 dark:to-slate-900"><div className="flex min-w-0 items-center gap-2"><Link to={`/cycles?tab=test-cycles&project=${activeProject}`} className="text-sm text-slate-500 transition hover:text-slate-900 dark:hover:text-white">Test Cycles</Link><ChevronRight className="h-4 w-4 text-violet-300" /><h1 className="truncate text-sm font-semibold">Test Board</h1></div><div className="flex items-center gap-2">{canManage && <Button size="sm" disabled={!activeProject} onClick={() => setCycleOpen(true)}><Plus className="h-4 w-4" />Tạo Test Cycle</Button>}<details className="relative"><summary aria-label="Thao tác khác" className="grid h-8 w-8 cursor-pointer list-none place-items-center rounded-md text-slate-500 hover:bg-white/70 dark:hover:bg-slate-800"><MoreHorizontal className="h-4 w-4" /></summary><div className="absolute right-0 z-30 mt-2 w-48 rounded-lg border bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900"><Link className="block rounded-md px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800" to={`/cycles?tab=issues&project=${activeProject}&cycle=${activeCycle === 'backlog' ? '' : activeCycle}`}>AI Test Planning</Link><Link className="block rounded-md px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800" to={`/ai-generator?project=${activeProject}`}>E2E Workflow</Link></div></details></div></header>

    <div className="flex h-14 shrink-0 items-center gap-3 overflow-x-auto border-b border-slate-200 bg-slate-50 px-5 dark:border-slate-800 dark:bg-[#171719]"><div className="w-72 shrink-0">{(projectsQuery.data?.length || 0) > 1 ? <Select aria-label="Project" className="h-9 border-slate-200 bg-white/80 font-medium shadow-sm dark:border-slate-700 dark:bg-slate-900" value={activeProject} onChange={(event) => { const value = event.target.value; setProjectId(value); setSuiteFilter(''); setBatchAssignee(''); setCycleId(''); setDestinationCycle(''); setSelected([]); setDetail(null); const next = new URLSearchParams(searchParams); next.delete('openSuite'); next.delete('suite'); if (value) next.set('project', value); else next.delete('project'); next.delete('cycle'); setSearchParams(next) }}><option value="">Chọn Project</option>{projectsQuery.data?.map((project) => <option key={project._id} value={project._id}>{project.key} · {project.name}</option>)}</Select> : <div className="flex h-9 items-center rounded-lg border border-slate-200 bg-white/80 px-3 text-sm font-medium shadow-sm dark:border-slate-700 dark:bg-slate-900">{activeProjectRecord ? `${activeProjectRecord.key} · ${activeProjectRecord.name}` : 'Chưa có Project'}</div>}</div><span className="h-6 w-px shrink-0 bg-slate-300 dark:bg-slate-700" /><div className="w-72 shrink-0">{(visibleCycles.length > 0 || activeCycle === "all") ? <Select aria-label="Test Cycle" className="h-9 border-slate-200 bg-white/80 shadow-sm dark:border-slate-700 dark:bg-slate-900" value={activeCycle} onChange={(event) => { setCycleId(event.target.value); setSelected([]) }}><option value="all">Tổng quan mọi Cycle</option><option value="backlog">Backlog chưa lên lịch</option>{visibleCycles.map((cycle) => <option key={cycle._id} value={cycle._id}>#{cycle.sequence} · {cycle.name} · {cycle.planningSummary?.total || 0} case · {cycle.status}</option>)}</Select> : <div className="flex h-9 items-center justify-between rounded-lg border border-slate-200 bg-white/80 px-3 text-sm shadow-sm dark:border-slate-700 dark:bg-slate-900"><span>Backlog chưa lên lịch</span><span className="text-xs text-amber-600">Chưa có Test Cycle</span></div>}</div><div className="ml-auto shrink-0"><Button size="sm" variant={filtersOpen || activeFilterCount ? 'outline' : 'ghost'} onClick={() => setFiltersOpen((value) => !value)}><Filter className="h-4 w-4" />Bộ lọc{activeFilterCount ? ` · ${activeFilterCount}` : ''}</Button></div></div>
    {!suiteViewId && <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-white px-5 py-2 dark:border-slate-800 dark:bg-[#171719]">
      <Select aria-label="Lọc theo Test Suite" className="w-64" value={suiteFilter} onChange={(event) => { setSuiteFilter(event.target.value); setSelected([]) }}>
        <option value="">Tất cả Test Suite</option>{groups.map((group) => <option key={group.id} value={group.id}>{group.name}{group.round ? ` · ${group.round}` : ''}</option>)}
      </Select>
    </div>}
    {!suiteViewId && filtersOpen && <div className="flex shrink-0 flex-wrap items-end gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-[#171719]"><label className="min-w-52"><span className="label">Assignee</span><Select value={assignee} onChange={(event) => { setAssignee(event.target.value); setSelected([]) }}><option value="">Tất cả</option>{membersQuery.data?.map((member) => <option key={member._id} value={member._id}>{member.fullName}</option>)}</Select></label><label className="min-w-44"><span className="label">Priority</span><Select value={priority} onChange={(event) => { setPriority(event.target.value); setSelected([]) }}><option value="">Tất cả</option>{['Critical', 'High', 'Medium', 'Low'].map((item) => <option key={item}>{item}</option>)}</Select></label>{activeFilterCount > 0 && <Button variant="ghost" size="sm" onClick={() => { setAssignee(''); setPriority(''); setSuiteFilter(''); setSelected([]) }}><X className="h-4 w-4" />Xóa lọc</Button>}</div>}

    {suiteViewId && <section className="shrink-0 space-y-3 border-b border-violet-200 bg-gradient-to-r from-violet-100 via-indigo-50 to-sky-50 px-5 py-3 dark:border-slate-800 dark:from-violet-950/35 dark:via-indigo-950/20 dark:to-slate-900">
      <Button type="button" size="sm" variant="outline" onClick={closeSuite}><ArrowLeft className="h-4 w-4" />Về Test Board</Button>
      {openedGroup && <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-violet-950 dark:text-violet-100"><FolderClosed className="h-5 w-5 text-violet-600" />{openedGroup.name}</h2>
          <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{hasCycleColumns && suiteItems.every((item) => !item.cycle) ? 'Chờ xếp lịch' : activeCycleRecord?.name || (activeCycle === 'all' ? 'Tổng quan mọi Cycle' : 'Backlog chưa lên lịch')} · {suiteItems.length} Test Case</p>
          {hasCycleColumns && suiteBacklogCount > 0 && <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => openSuite(openedGroup, 'backlog')}>Chưa lên lịch · {suiteBacklogCount} case <ChevronRight className="h-4 w-4" /></Button>}
        </div>
        <div className="flex flex-wrap gap-2">
          {canExecute && activeCycle !== 'all' && selectableSuiteItems.length > 0 && <Button type="button" size="sm" variant="outline" aria-pressed={wholeSuiteSelected}
            onClick={() => setSelected(wholeSuiteSelected ? [] : selectableSuiteItems.map((item) => item._id))}>{wholeSuiteSelected ? 'Bỏ chọn tất cả' : 'Chọn cả Suite'}</Button>}
        </div>
      </div>}
    </section>}
    {!suiteViewId && <section className="flex min-h-20 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-violet-200 border-l-4 border-l-violet-600 bg-gradient-to-r from-violet-100 via-indigo-50 to-sky-50 px-5 py-3 shadow-sm dark:border-slate-800 dark:from-violet-950/35 dark:via-indigo-950/20 dark:to-slate-900">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="break-words text-base font-bold text-violet-950 dark:text-violet-100">{activeCycle === 'all' ? 'Tổng quan mọi Cycle' : activeCycle === 'backlog' ? 'Backlog chưa lên lịch' : cyclesQuery.data?.find((cycle) => cycle._id === activeCycle)?.name}</h2>
          {boardQuery.isSuccess && <Badge tone="purple">{visibleGroups.length} Suite · {visibleItems.length} Test Case</Badge>}
        </div>
        <p className="mt-1.5 text-sm font-medium text-slate-600 dark:text-slate-300">
          {activeCycle === 'all' ? 'Chọn Backlog hoặc một Test Cycle để phân công và chuẩn bị chạy.'
            : activeCycle === 'backlog' ? 'Chỉ hiện Suite còn Test Case chưa được gán vào Test Cycle. Các case đã lên lịch có trong Tổng quan mọi Cycle.'
            : canExecute ? 'Chuẩn bị và mở Test Run ngay trên thẻ Suite. Kéo Suite hoặc chọn cột để xem trước các case sẽ chuyển.'
                : 'Bấm thẻ Suite để xem Test Case và trạng thái trong Cycle.'}
        </p>
      </div>
      {activeCycle === 'backlog' && <Button type="button" variant="outline" onClick={() => { setSelected([]); setCycleId('all') }}>Tổng quan mọi Cycle <ChevronRight aria-hidden="true" className="h-4 w-4" /></Button>}
    </section>}

    {!suiteViewId && hasCycleColumns && <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-slate-200 bg-white px-5 py-2.5 text-sm shadow-sm dark:border-slate-800 dark:bg-[#171719]"><strong className="shrink-0 text-slate-800 dark:text-slate-200">Luồng thực thi:</strong>{workflowSteps.map((step, index) => <span key={step.label} className="flex shrink-0 items-center gap-2"><span className={cn('rounded-full border px-3 py-1 text-xs font-semibold shadow-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300', step.className)}>{step.label}</span>{index < workflowSteps.length - 1 && <ChevronRight className="h-3.5 w-3.5 text-slate-400" />}</span>)}</div>}

    {selectedItems.length > 0 && canExecute && <div className="mx-5 mt-3 flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-violet-300 bg-violet-50 px-4 py-2 shadow-sm dark:border-violet-800 dark:bg-violet-950/30"><strong className="mr-2 text-sm">Đã chọn {selectedItems.length}</strong>{canManage && <>
      <Select aria-label="Người phụ trách các case đã chọn" className="h-8 w-48" value={batchAssignee} onChange={(event) => setBatchAssignee(event.target.value)}><option value="">Chọn người phụ trách</option>{membersQuery.data?.map((member) => <option key={member._id} value={member._id}>{member.fullName}</option>)}</Select>
      <Button size="sm" variant="outline" disabled={!batchAssignee || assignPeople.isPending} onClick={() => assignPeople.mutate()}>Giao việc</Button></>}{activeCycle === 'backlog' && (availableCycles.length ? <><Select aria-label="Test Cycle nhận Test Case" className="h-8 w-60" value={destinationCycle} onChange={(event) => setDestinationCycle(event.target.value)}><option value="">Chọn Test Cycle nhận Test Case</option>{availableCycles.map((cycle) => <option key={cycle._id} value={cycle._id}>#{cycle.sequence} · {cycle.name} · {cycle.planningSummary?.total || 0} case</option>)}</Select><Button size="sm" disabled={selectedItems.some((item) => item.cycle || item.status !== 'Backlog' || !isApprovedCase(item)) || !destinationCycle || assignCycle.isPending} onClick={() => assignCycle.mutate()}>{assignCycle.isPending ? 'Đang chuyển…' : 'Đưa vào Test Cycle'}</Button></> : <><span className="text-sm text-amber-700 dark:text-amber-300">Chưa có Test Cycle Planning hoặc Active để nhận Test Case.</span>{canManage && <Button size="sm" variant="outline" onClick={() => setCycleOpen(true)}><Plus className="h-4 w-4" />Tạo Test Cycle</Button>}</>)}<Button className="ml-auto" variant="ghost" size="sm" disabled={assignCycle.isPending} onClick={() => setSelected([])}>Bỏ chọn</Button></div>}

    {boardQuery.isLoading ? <div className="grid min-h-[300px] place-items-center"><Loader2 className="h-7 w-7 animate-spin text-violet-600" /></div>
      : boardQuery.isError ? <Card className="m-5 p-8 text-center text-rose-600">{boardQuery.error.message}</Card>
      : suiteViewId ? openedGroup
        ? <SuiteCaseBoard items={suiteItems} overview={activeCycle === 'all'} selected={selected}
          cardProps={{ onSelect: toggleSelect, onOpen: openDetail, onMove: requestMove, onDragStart: setDragging, onDragEnd: () => setDragging(null) }}
          columnProps={{ dragging, onDrop: dropCard, readOnly: !canExecute, scheduling: activeCycle === 'backlog' }} />
        : <div className="m-5"><EmptyState title="Suite không có Test Case trong phạm vi này" description="Chọn Backlog hoặc một Test Cycle khác để tìm các case của Suite." /></div>
      : !visibleGroups.length ? <div className="m-5"><EmptyState title="Chưa có Suite trong phạm vi này" description="Bàn giao Suite từ Hoàn tất & xuất file, hoặc đổi bộ lọc để xem các Suite đã có." /></div>
      : hasCycleColumns ? <div className="flex min-h-0 flex-1 items-stretch gap-3 overflow-auto p-5" aria-label="Các cột Test Suite">
        {columns.map((column) => {
          const suites = visibleGroups.filter((group) => suiteBoardColumn(group, activeCycle) === column.id)
          const canDrop = canMoveSuites && !moveBusy && allowedNext[draggingSuite?.status]?.includes(column.id)
          return <section key={column.id} data-suite-column={column.id}
            onDragOver={(event) => {
              if (!canDrop || !event.dataTransfer.types.includes('application/x-etms-board-suite')) return
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
            }}
            onDrop={(event) => {
              if (!canDrop) return
              event.preventDefault()
              const id = event.dataTransfer.getData('application/x-etms-board-suite')
              setDraggingSuite(null)
              if (id === draggingSuite?.id) requestSuiteMove(visibleGroups.find((group) => group.id === id), column.id)
            }}
            className={cn('flex min-w-[220px] flex-1 flex-col rounded-xl border dark:border-slate-800 dark:bg-slate-900', column.border, column.surface, canDrop && 'ring-2 ring-violet-400')}>
            <header className={cn('flex items-center justify-between gap-2 rounded-t-xl border-b bg-gradient-to-r px-3 py-3 dark:from-slate-800 dark:to-slate-900', column.border, column.header)}>
              <h3 className="text-sm font-bold">{column.label}</h3><span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold', column.count)}>{suites.length} Suite</span>
            </header>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
              {suites.map((group) => <SuiteBoardCard key={group.id} group={{ ...group, items: scopeItems(group) }} onOpen={() => openSuite(group)}
                actions={suiteActions(group)} onOpenRun={openRun} busy={moveBusy || planMutation.isPending}
                unscheduledCount={group.items.filter((item) => !item.cycle).length}
                moveControls={canMoveSuites ? {
                  status: column.id,
                  busy: moveBusy,
                  pending: moveSuite.isPending && moveSuite.variables?.group.id === group.id,
                  onMove: (status) => requestSuiteMove(group, status),
                  onDragStart: () => setDraggingSuite({ id: group.id, status: column.id }),
                  onDragEnd: () => setDraggingSuite(null),
                } : null} />)}
              {!suites.length && <p className="p-2 text-xs text-slate-600 dark:text-slate-400">Chưa có Suite</p>}
            </div>
          </section>
        })}
      </div>
      : <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">{visibleGroups.map((group) =>
        <SuiteBoardCard key={group.id} group={group} onOpen={() => openSuite(group)}
          actions={suiteActions(group)} onOpenRun={openRun} busy={moveBusy || planMutation.isPending} />)}</div>}

    <Dialog open={Boolean(moveGroup)} onOpenChange={(open) => { if (!open) setSuiteMoveRequest(null) }}
      title={moveGroup ? `Chuyển Suite ${moveGroup.name}` : 'Chuyển Suite'}
      description={moveTarget ? `Xem các Test Case trước khi chuyển sang ${moveTarget.label}.` : ''} className="max-w-3xl bg-slate-50 dark:bg-slate-950">
      {moveGroup && <div className="space-y-3">
        {moveExecutions.isFetching ? <p role="status">Đang kiểm tra kết quả thực thi…</p>
          : moveExecutions.isError ? <Button type="button" variant="outline" onClick={() => moveExecutions.refetch()}>Thử tải lại kết quả thực thi</Button>
            : moveRows.length ? <>
              <div className="flex flex-wrap gap-2">
                <Badge tone="green">{movableItems.length} có thể chuyển</Badge>
                <Badge tone="amber">{moveRows.length - movableItems.length} cần xử lý</Badge>
                <Badge tone="blue">Cột Suite sau khi chuyển · {columns.find((column) => column.id === projectedColumn)?.label}</Badge>
              </div>
              <ul className="max-h-[45vh] divide-y divide-slate-200 overflow-auto rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                {moveRows.map(({ item, reason }) => <li key={item._id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div className="min-w-0"><p className="break-words text-sm font-semibold">{item.testCase.title}</p><p className="text-xs text-slate-500">{columns.find((column) => column.id === item.status)?.label}</p></div>
                  <Badge tone={reason ? 'amber' : 'green'}>{reason || `Sang ${moveTarget.label}`}</Badge>
                </li>)}
              </ul>
            </> : <p>Trạng thái Suite đã thay đổi. Hãy mở lại thao tác từ Board.</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setSuiteMoveRequest(null)}>Hủy</Button>
          <Button type="button" variant="outline" onClick={() => { setSuiteMoveRequest(null); openSuite(moveGroup) }}>Mở Kanban của Suite</Button>
          <Button type="button" disabled={!movableItems.length || moveExecutions.isFetching || moveExecutions.isError || moveBusy} onClick={() => {
            moveSuite.mutate({ group: moveGroup, items: movableItems, status: moveTarget.id, cycle: activeCycle })
            setSuiteMoveRequest(null)
          }}>Chuyển {movableItems.length} Test Case</Button>
        </div>
      </div>}
    </Dialog>

    <Dialog open={cycleOpen} onOpenChange={setCycleOpen} title="Tạo Test Cycle" description="Tạo đợt kiểm thử cho Project đang chọn ngay tại Test Board.">
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!cycleForm.name.trim() || !cycleForm.startDate || !cycleForm.endDate || cycleForm.endDate <= cycleForm.startDate) return toast.error('Nhập tên và ngày kết thúc sau ngày bắt đầu.'); createCycle.mutate() }}>
        <label className="block"><span className="label">Tên Test Cycle *</span><Input required maxLength={200} value={cycleForm.name} onChange={(event) => setCycleForm({ ...cycleForm, name: event.target.value })} placeholder="Regression · Release 1.2" /></label>
        <label className="block"><span className="label">Mục tiêu kiểm thử</span><Textarea value={cycleForm.goal} onChange={(event) => setCycleForm({ ...cycleForm, goal: event.target.value })} placeholder="Hoàn thành kiểm thử hành trình nộp bài" /></label>
        <div className="grid gap-4 sm:grid-cols-2"><label><span className="label">Ngày bắt đầu *</span><Input required type="date" value={cycleForm.startDate} onChange={(event) => setCycleForm({ ...cycleForm, startDate: event.target.value })} /></label><label><span className="label">Ngày kết thúc *</span><Input required type="date" min={cycleForm.startDate || undefined} value={cycleForm.endDate} onChange={(event) => setCycleForm({ ...cycleForm, endDate: event.target.value })} /></label></div>
        <p className="text-xs text-slate-500">Test Cycle được tạo ở trạng thái Planning. Sau khi tạo, chọn Test Case để xếp vào Todo.</p>
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setCycleOpen(false)}>Hủy</Button><Button disabled={createCycle.isPending}>{createCycle.isPending ? 'Đang tạo…' : 'Tạo Test Cycle'}</Button></div>
      </form>
    </Dialog>
    <Dialog open={Boolean(detail)} onOpenChange={(open) => !open && setDetail(null)} title={detail?.testCase?.title || 'Chi tiết Test Case'} description={detail ? `TC-${idOf(detail.testCase).slice(-6).toUpperCase()} · ${detail.status}` : ''} className="max-w-4xl">{detail && editForm && <div className="grid gap-6 lg:grid-cols-[1.3fr_.8fr]"><section><div className="flex flex-wrap gap-2"><Badge tone={priorityTone[detail.testCase.priority]}>{detail.testCase.priority}</Badge><Badge tone={detail.reviewState === 'Approved' ? 'green' : 'red'}>{detail.reviewState}</Badge>{detail.testPlan && <Badge tone="blue">{detail.testPlan.name}</Badge>}</div><div className="mt-4 rounded-xl border border-violet-200 bg-violet-50/60 p-4 dark:border-violet-900 dark:bg-violet-950/20"><p className="text-sm font-semibold">Script tự động</p><div className="mt-2 flex flex-wrap gap-2"><Button asChild size="sm" variant="ghost"><Link to={`/automation?project=${activeProject}&testCase=${idOf(detail.testCase)}`}>{detail.executionReadiness?.automationReady ? 'Mở Automation Workspace' : 'Tạo / duyệt script'}</Link></Button></div><p className="mt-2 text-xs text-slate-500">{detail.executionReadiness?.automationReason}</p></div><p className="mt-4 text-sm leading-6 text-slate-600 dark:text-slate-300">{detail.testCase.description || 'Không có mô tả.'}</p><h3 className="mt-5 text-xs font-bold uppercase tracking-wider text-slate-400">Test Steps</h3><div className="mt-2 max-h-80 space-y-2 overflow-auto">{detail.testCase.testSteps?.map((step, index) => <div key={index} className="rounded-lg border p-3 dark:border-slate-700"><div className="flex gap-3"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-violet-100 text-[10px] font-bold text-violet-700">{index + 1}</span><div><p className="text-xs font-medium">{step.action}</p><p className="mt-1 text-[11px] text-slate-500"><strong>Expected:</strong> {step.expectedResult}</p></div></div></div>)}</div></section><aside className="space-y-4 rounded-xl bg-slate-50 p-4 dark:bg-slate-900"><div><p className="text-sm font-semibold text-slate-800 dark:text-slate-100">Thuộc tính có thể chỉnh sửa</p><p className="mt-1 text-xs text-slate-500">Phân công người thực hiện và cập nhật kế hoạch cho thẻ này.</p></div><label><span className="label">Test Cycle</span><Select value={editForm.cycle} disabled={!canExecute || !canRescheduleCase(detail)} onChange={(event) => setEditForm({ ...editForm, cycle: event.target.value })}><option value="">Backlog chưa lên lịch</option>{visibleCycles.filter((cycle) => ['Active', 'Planning'].includes(cycle.status) || cycle._id === idOf(detail.cycle)).map((cycle) => <option key={cycle._id} value={cycle._id}>{cycle.name}</option>)}</Select></label><label><span className="label">Assignee</span><Select value={editForm.assignee} onChange={(event) => setEditForm({ ...editForm, assignee: event.target.value })}><option value="">Chưa phân công</option>{membersQuery.data?.map((member) => <option key={member._id} value={member._id}>{member.fullName}</option>)}</Select></label><label><span className="label">Estimate (phút)</span><Input type="number" min="0" value={editForm.estimate} onChange={(event) => setEditForm({ ...editForm, estimate: event.target.value })} /></label><label><span className="label">Due date</span><Input type="date" value={editForm.dueDate} onChange={(event) => setEditForm({ ...editForm, dueDate: event.target.value })} /></label><div><span className="label">Labels</span><div className="space-y-2">{labelsQuery.data?.map((label) => <label key={label._id} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={editForm.labels.includes(label._id)} onChange={() => setEditForm({ ...editForm, labels: editForm.labels.includes(label._id) ? editForm.labels.filter((id) => id !== label._id) : [...editForm.labels, label._id] })} /><span className="h-2 w-2 rounded-full" style={{ backgroundColor: label.color }} />{label.name}</label>)}</div></div><Button className="w-full" disabled={!canExecute || updateMutation.isPending} onClick={saveDetail}>{updateMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Lưu thuộc tính</Button></aside></div>}</Dialog>

    {openPlan && <RunPreparationDialog open onOpenChange={(open) => { if (!open && !planMutation.isPending) setPlanScope(null) }}
      suiteName={openPlan.suiteName} items={planItems} selectedIds={openPlan.selectedIds}
      onSelectionChange={(selectedIds) => setPlanScope((current) => ({ ...current, selectedIds }))}
      form={planForm} onFormChange={setPlanForm} readyEnvironments={readyEnvironments} isAutomationReady={isAutomationReady}
      pending={planMutation.isPending} onCreate={() => planMutation.mutate({
        scope: openPlan,
        items: planItems.filter((item) => openPlan.selectedIds.includes(item._id)),
      })} />}
  </main>
}

function toEditForm(item) { return { cycle: idOf(item.cycle), assignee: idOf(item.assignee), labels: (item.labels || []).map(idOf), estimate: item.estimate || item.testCase?.estimatedTime || 0, dueDate: item.dueDate ? new Date(item.dueDate).toISOString().slice(0, 10) : '' } }
