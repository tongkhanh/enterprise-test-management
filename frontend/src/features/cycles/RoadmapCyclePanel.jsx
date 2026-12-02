import { useState } from 'react'
import { CalendarDays, ChevronDown, Clock3, ListChecks, Pencil, X } from 'lucide-react'
import { Button, Input, Select } from '@/components/ui'

const cycleTypes = ['Smoke', 'Functional', 'Regression', 'ReleaseValidation', 'Exploratory', 'Custom']

const formatDate = (value) => {
  if (!value) return '—'
  const date = new Date(`${value}T00:00:00`)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(date)
}

export default function RoadmapCyclePanel({ group, groupIndex, items, suiteTargets, onChange, defaultOpen = false }) {
  const [editing, setEditing] = useState(false)
  const [expanded, setExpanded] = useState(defaultOpen)
  const occupiedMinutes = group.occupied?.estimatedMinutes || 0
  const occupiedCases = group.occupied?.total || 0
  const capacityPercent = group.capacityMinutes > 0 ? Math.min(100, Math.round(((occupiedMinutes + group.estimatedMinutes) / group.capacityMinutes) * 100)) : 0
  const actionLabel = group.existingCycleId ? (group.assignments.length ? 'Cập nhật Cycle' : 'Giữ nguyên Cycle') : 'Tạo mới Cycle'
  const suites = new Map()
  for (const assignment of group.assignments) {
    const item = items.get(assignment.boardItemId)
    const suite = item?.suiteHandoff
    if (!suites.has(suite?.id)) suites.set(suite?.id, { name: suite?.name || 'Test Suite', cases: [] })
    suites.get(suite?.id).cases.push({ assignment, item })
  }

  return <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)} className="roadmap-cycle group border-b border-slate-700/70 last:border-b-0">
    <summary className="flex cursor-pointer list-none items-center gap-4 px-5 py-4 transition hover:bg-slate-800/55">
      <span className="text-xs font-semibold tabular-nums text-violet-300">{String(groupIndex + 1).padStart(2, '0')}</span>
      <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><strong className="truncate text-base text-slate-100">{group.name}</strong><span className="text-xs text-slate-400">{group.cycleType}</span><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${group.existingCycleId ? 'bg-emerald-100 text-emerald-800' : 'bg-violet-100 text-violet-800'}`}>{actionLabel}</span>{!group.assignments.length && <span className="text-xs text-amber-300">Không có case bổ sung</span>}</div><p className="mt-1 text-sm text-slate-400">{formatDate(group.startDate)} – {formatDate(group.endDate)}</p></div>
      <div className="hidden min-w-40 sm:block"><div className="flex justify-between text-xs"><span className="text-slate-400">Capacity</span><strong className="text-slate-200">{occupiedMinutes + group.estimatedMinutes}/{group.capacityMinutes} phút</strong></div><div className="mt-2 h-1 overflow-hidden rounded-full bg-slate-700"><span className="block h-full rounded-full bg-violet-400" style={{ width: `${capacityPercent}%` }} /></div></div>
      <span className="min-w-20 text-right text-sm font-semibold text-slate-200">{occupiedCases + group.assignments.length}{group.maxCases > 0 ? `/${group.maxCases}` : ''} case</span>
      <ChevronDown className="h-4 w-4 shrink-0 text-slate-500 transition group-open:rotate-180" />
    </summary>

    <div className="border-t border-slate-700/70 px-5 pb-5 pt-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl"><p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Mục tiêu kiểm thử</p><p className="mt-1 text-sm leading-6 text-slate-200">{group.goal || 'Chưa khai báo mục tiêu cho Cycle này.'}</p></div>
        {!group.existingCycleId && <Button type="button" size="sm" variant="ghost" className="text-slate-300 hover:bg-slate-800 hover:text-white" onClick={() => setEditing((value) => !value)}>{editing ? <X className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}{editing ? 'Đóng chỉnh sửa' : 'Chỉnh sửa Cycle'}</Button>}
      </div>

      <div className="mt-4 flex flex-wrap gap-x-7 gap-y-2 border-y border-slate-700/60 py-3 text-sm text-slate-300">
        <span className="inline-flex items-center gap-2"><CalendarDays className="h-4 w-4 text-violet-300" />{formatDate(group.startDate)} – {formatDate(group.endDate)}</span>
        <span className="inline-flex items-center gap-2"><ListChecks className="h-4 w-4 text-sky-300" />{group.assignments.length} case đề xuất{group.existingCycleId && ` · ${occupiedCases} đã xếp`}</span>
        <span className="inline-flex items-center gap-2"><Clock3 className="h-4 w-4 text-emerald-300" />{group.estimatedMinutes} phút · {capacityPercent}% capacity</span>
      </div>

      {group.occupied?.unknownEstimates > 0 && <p className="mt-3 text-sm font-medium text-amber-700">Cycle hiện có case thiếu ước tính. Hãy bổ sung trước khi xếp thêm.</p>}
      {editing && !group.existingCycleId && <div className="mt-4 rounded-xl bg-slate-800/65 p-4"><div className="grid gap-3 lg:grid-cols-4"><label className="lg:col-span-2"><span className="mb-1.5 block text-sm font-medium text-slate-300">Tên Cycle</span><Input value={group.name} onChange={(event) => onChange({ name: event.target.value })} /></label><label><span className="mb-1.5 block text-sm font-medium text-slate-300">Loại Cycle</span><Select value={group.cycleType} onChange={(event) => onChange({ cycleType: event.target.value })}>{cycleTypes.map((type) => <option key={type}>{type}</option>)}</Select></label><div><span className="mb-1.5 block text-sm font-medium text-slate-300">Thời gian</span><div className="grid grid-cols-2 gap-2"><Input aria-label={`Ngày bắt đầu Cycle ${groupIndex + 1}`} type="date" value={group.startDate} onChange={(event) => onChange({ startDate: event.target.value })} /><Input aria-label={`Ngày kết thúc Cycle ${groupIndex + 1}`} type="date" value={group.endDate} onChange={(event) => onChange({ endDate: event.target.value })} /></div></div></div><label className="mt-3 block"><span className="mb-1.5 block text-sm font-medium text-slate-300">Mục tiêu</span><Input value={group.goal} onChange={(event) => onChange({ goal: event.target.value })} /></label></div>}

      <div className="mt-5 space-y-2">
        <h3 className="text-sm font-semibold text-slate-200">Test Suite trong Cycle</h3>
        {[...suites.entries()].map(([id, suite]) => {
          const targets = [...(suiteTargets.get(id)?.values() || [])]
          return <details key={id || suite.name} className="rounded-lg border border-slate-700">
            <summary className="cursor-pointer px-3 py-2 text-sm">
              <strong className="text-violet-300">{suite.name}</strong>
              <span className="ml-2 text-slate-400">{suite.cases.length} case · {suite.cases.reduce((sum, { assignment }) => sum + assignment.estimateMinutes, 0)} phút</span>
              {targets.length > 1 && <span className="ml-2 inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Chia qua {targets.length} Cycle</span>}
            </summary>
            <div className="space-y-2 px-3 py-2">
              {targets.length > 1 && <p className="text-xs font-medium text-slate-500">{targets.map(({ name, count }) => `${name} · ${count} case`).join(' / ')}</p>}
              <ol className="divide-y divide-slate-700/60">{suite.cases.map(({ assignment, item }) => <li key={assignment.boardItemId} className="py-2">
                <p className="text-sm font-medium text-slate-200">{assignment.order}. {item?.testCase?.testCaseId} · {item?.testCase?.title || 'Test Case cần tải lại'}</p>
                <p className="mt-1 text-xs text-slate-500">{assignment.reason}</p>
              </li>)}</ol>
            </div>
          </details>
        })}
      </div>
    </div>
  </details>
}
