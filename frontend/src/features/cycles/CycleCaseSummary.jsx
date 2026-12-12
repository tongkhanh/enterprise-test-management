import { ChevronDown, Clock3, LayoutList } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Badge, Button } from '@/components/ui'

export const statusLabel = { Backlog: 'Backlog', Todo: 'Todo', InProgress: 'In Progress', InReview: 'In Review', Done: 'Done' }

const statusTone = { Backlog: 'slate', Todo: 'blue', InProgress: 'amber', InReview: 'purple', Done: 'green' }
const statusDot = { Backlog: 'bg-slate-500', Todo: 'bg-blue-500', InProgress: 'bg-amber-500', InReview: 'bg-violet-500', Done: 'bg-emerald-500' }
const columnLabel = 'px-3 py-2.5 text-xs font-semibold'

export default function CycleCaseSummary({ cycle, project }) {
  const summary = cycle.planningSummary || { total: 0, estimatedMinutes: 0, byStatus: {} }
  const budget = cycle.planningCapacityMinutes
  const hasBudget = budget > 0
  const overBudget = hasBudget && summary.estimatedMinutes > budget
  const usedPercent = hasBudget ? Math.min(100, Math.max(0, summary.estimatedMinutes / budget * 100)) : 0
  const plannedCases = cycle.plannedCases || []

  return <div className="mt-4 space-y-3">
    <div className="overflow-hidden rounded-xl border border-indigo-200 bg-indigo-50/80 dark:border-indigo-900 dark:bg-indigo-950/45">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-indigo-950 to-violet-800 px-3 py-2.5 text-white sm:px-4">
        <h4 className="flex items-center gap-2 text-sm font-bold"><LayoutList aria-hidden="true" className="h-4 w-4" />Phạm vi Test Cycle</h4>
        <Button asChild size="sm" variant="outline" className="border-white/30 bg-white/10 text-white hover:bg-white/20 dark:border-white/30 dark:bg-white/10 dark:text-white dark:hover:bg-white/20">
          <Link to={`/board?project=${project}&cycle=${cycle._id}`}>Mở Board của Cycle →</Link>
        </Button>
      </div>
      <div className="space-y-3 p-3 sm:p-4">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,0.65fr)_minmax(0,1.35fr)]">
          <div className="flex flex-wrap items-center gap-x-2 rounded-lg border border-indigo-200 bg-indigo-100/65 px-3 py-2 text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950/75 dark:text-indigo-100">
            <strong className="text-2xl tabular-nums">{summary.total}</strong><span className="text-sm font-semibold">Test Case</span>
          </div>
          <div className="space-y-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sky-950 dark:border-sky-900 dark:bg-sky-950/55 dark:text-sky-100">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
              <span className="flex items-center gap-1.5 font-semibold"><Clock3 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />Thời lượng ước tính</span>
              <span className="tabular-nums"><strong className="text-sm">{summary.estimatedMinutes}</strong> {hasBudget ? `/ ${budget} phút ngân sách` : 'phút'}</span>
            </div>
            {hasBudget && <div role="meter" aria-label="Ngân sách thời gian đã dùng theo ước tính" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(usedPercent)} aria-valuetext={`${summary.estimatedMinutes} trên ${budget} phút`} className="h-1.5 overflow-hidden rounded-full bg-sky-200 dark:bg-sky-900">
              <div className={`h-full rounded-full ${overBudget ? 'bg-rose-600 dark:bg-rose-400' : 'bg-sky-600 dark:bg-sky-400'}`} style={{ width: `${usedPercent}%` }} />
            </div>}
            {(overBudget || summary.unknownEstimates > 0) && <div className="flex flex-wrap gap-1.5">
              {overBudget && <Badge tone="red">Vượt {summary.estimatedMinutes - budget} phút</Badge>}
              {summary.unknownEstimates > 0 && <Badge tone="amber">{summary.unknownEstimates} case chưa ước tính</Badge>}
            </div>}
          </div>
        </div>
        <ul aria-label="Số Test Case theo trạng thái" className="flex flex-wrap gap-2">
          {Object.entries(statusLabel).map(([key, label]) => <li key={key}>
            <Badge tone={statusTone[key]} className="gap-1.5 rounded-lg border border-current/15 text-xs">
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${statusDot[key]}`} /><span>{label}: <b className="tabular-nums">{summary.byStatus?.[key] || 0}</b></span>
            </Badge>
          </li>)}
        </ul>
      </div>
    </div>
    {summary.total > 0 && <details className="group overflow-hidden rounded-xl border border-indigo-200 bg-slate-50 dark:border-indigo-900 dark:bg-slate-950/55">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 bg-indigo-100/80 px-3 py-2.5 text-sm font-semibold text-indigo-950 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-600 dark:bg-indigo-950/70 dark:text-indigo-100 sm:px-4 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">Xem Test Case, người phụ trách và trạng thái</span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <div tabIndex={0} role="region" aria-label="Danh sách Test Case của Cycle" className="max-h-[28rem] overflow-auto border-t border-indigo-200 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-600 dark:border-indigo-900">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <thead className="sticky top-0 z-10 bg-sky-100 text-sky-950 shadow-sm dark:bg-sky-950 dark:text-sky-100">
            <tr><th scope="col" className={columnLabel}>Test Case</th><th scope="col" className={columnLabel}>Trạng thái</th><th scope="col" className={columnLabel}>Phụ trách</th><th scope="col" className={`${columnLabel} text-right`}>Phút</th></tr>
          </thead>
          <tbody className="divide-y divide-indigo-100 dark:divide-slate-800">
            {plannedCases.map((item) => <tr key={item._id} className="align-top even:bg-indigo-50/70 hover:bg-sky-50 dark:even:bg-indigo-950/40 dark:hover:bg-sky-950/50">
              <td className="px-3 py-2.5">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  {item.testCase?.testCaseId && <span className="whitespace-nowrap font-mono text-xs font-semibold text-indigo-700 dark:text-indigo-300">{item.testCase.testCaseId}</span>}
                  <span className="break-words font-semibold text-slate-900 dark:text-slate-100">{item.testCase?.title}</span>
                </div>
                {item.reviewState !== 'Approved' && <Badge tone="amber" className="mt-1">Cần duyệt lại</Badge>}
                {item.sourceTestPlan?.name && <p className="mt-1 break-words text-xs text-slate-600 dark:text-slate-300">{item.sourceTestPlan.name}</p>}
              </td>
              <td className="whitespace-nowrap px-3 py-2.5"><Badge tone={statusTone[item.status]}>{statusLabel[item.status] || item.status}</Badge></td>
              <td className="px-3 py-2.5 text-xs">{item.assignee?.fullName || <span className="font-medium text-amber-800 dark:text-amber-200">Chưa phân công</span>}</td>
              <td className="px-3 py-2.5 text-right text-xs font-semibold tabular-nums">{item.estimate || item.testCase?.estimatedTime || 'Chưa có'}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </details>}
  </div>
}
