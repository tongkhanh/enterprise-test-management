import { ArrowRight, CalendarRange, CheckCircle2, ChevronRight, Clock3, FolderKanban, Layers3 } from 'lucide-react'
import { Badge, Button } from '@/components/ui'

const groupStyles = {
  selected: 'border-emerald-200 border-l-emerald-500 bg-emerald-50 dark:border-emerald-900 dark:border-l-emerald-500 dark:bg-emerald-950/40',
  backlog: 'border-amber-200 border-l-amber-400 bg-amber-50 dark:border-amber-900 dark:border-l-amber-400 dark:bg-amber-950/25',
  scheduled: 'border-sky-200 border-l-sky-400 bg-sky-50 dark:border-sky-900 dark:border-l-sky-400 dark:bg-sky-950/30',
}
const suiteGrid = 'grid items-start gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,26rem),1fr))]'

function SuiteReviewCard({ row, cycleName, busy, onToggle, onPartial }) {
  const { suite, proposed, selected, backlog, alreadyScheduled, minutes, cases, canAdjust } = row
  const group = selected.length ? 'selected' : backlog ? 'backlog' : 'scheduled'
  const reason = proposed[0]?.reason || (backlog ? cases.find(({ item, reason }) => !item.cycle && reason)?.reason : '')
  return <article className={`min-w-0 rounded-xl border border-l-4 p-4 ${groupStyles[group]}`}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <h4 className="flex min-w-0 items-start gap-2 text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
        <FolderKanban aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${selected.length ? 'text-emerald-700 dark:text-emerald-300' : backlog ? 'text-amber-700 dark:text-amber-300' : 'text-sky-700 dark:text-sky-300'}`} />
        <span className="break-words">{suite.name}</span>
      </h4>
      <div className="flex flex-wrap gap-1.5">
        {selected.length > 0 && <Badge tone="green" className="bg-emerald-200 text-emerald-900">{selected.length} sẽ xếp · {minutes} phút</Badge>}
        {backlog > 0 && <Badge tone="amber" className="bg-amber-100 text-amber-900">{backlog} còn ở Backlog</Badge>}
        {alreadyScheduled > 0 && <Badge tone="blue" className="bg-sky-100 text-sky-900">{alreadyScheduled} đã lên lịch</Badge>}
      </div>
    </div>
    {reason && <p className={`mt-3 border-l-2 pl-3 text-sm leading-relaxed text-slate-700 dark:text-slate-200 ${group === 'backlog' ? 'border-amber-300 dark:border-amber-800' : 'border-emerald-300 dark:border-emerald-800'}`}>{reason}</p>}
    {(proposed.length > 0 || canAdjust) && <div className="mt-3 flex flex-wrap gap-2">
      {proposed.length > 0 && <Button type="button" size="sm" variant="outline" className="border-emerald-300 bg-emerald-100 text-emerald-900 hover:bg-emerald-200 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" disabled={busy}
        onClick={() => onToggle(proposed.map((item) => item.boardItemId))}>{row.allProposedSelected ? 'Bỏ chọn Suite' : 'Chọn Suite'}</Button>}
      {canAdjust && <Button type="button" size="sm" variant="outline" className="border-violet-300 bg-violet-100 text-violet-800 hover:bg-violet-200 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-200" disabled={busy} onClick={() => onPartial(suite.id)}>Chọn một phần Suite</Button>}
    </div>}
    <details className="group/case-list mt-2">
      <summary className="flex min-h-8 w-fit cursor-pointer list-none items-center gap-1.5 rounded-md text-sm font-semibold text-violet-800 focus-visible:outline-2 focus-visible:outline-violet-600 dark:text-violet-200 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="h-4 w-4 transition group-open/case-list:rotate-90" />Xem Test Case
      </summary>
      <ul className="mt-2 max-h-64 divide-y divide-slate-200 overflow-auto rounded-lg border border-slate-200 bg-slate-50/70 dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-900/80">
        {cases.map(({ item, checked, reason }) => <li key={item._id} className="px-3 py-2.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <span className="min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100"><span className="mr-2 font-semibold text-violet-700 dark:text-violet-300">{item.testCase?.testCaseId}</span>{item.testCase?.title}</span>
            <Badge tone={item.cycle ? 'blue' : checked ? 'green' : 'amber'}>{item.cycle ? `Đã xếp vào ${item.cycle.name}` : checked ? `Sẽ vào ${cycleName}` : 'Còn ở Backlog'}</Badge>
          </div>
          {reason && <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{reason}</p>}
        </li>)}
      </ul>
    </details>
  </article>
}

export default function CycleProposalReview({ proposal, cycleName, rows, selectedMinutes, totalMinutes, capacityMinutes, exceeds, busy, applying, applyBlockers, onApply, onToggle, onPartial }) {
  const chosen = rows.filter((row) => row.selected.length)
  const pending = rows.filter((row) => !row.selected.length && row.backlog)
  const scheduled = rows.filter((row) => !row.selected.length && !row.backlog)
  const renderSuite = (row) => <SuiteReviewCard key={row.suite.id} row={row} cycleName={cycleName} busy={busy} onToggle={onToggle} onPartial={onPartial} />
  const timeline = proposal.timeline
  const caseCount = chosen.reduce((sum, row) => sum + row.selected.length, 0)
  return <div id="cycle-proposal-review" role="region" aria-label="Rà soát lịch kiểm thử" className="scroll-mt-20 overflow-hidden rounded-2xl border border-violet-200 bg-indigo-50/80 shadow-sm dark:border-violet-900 dark:bg-slate-950">
    <div className="bg-gradient-to-br from-[#31205f] via-indigo-950 to-sky-950 px-4 py-5 text-white sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex min-w-0 items-center gap-2 text-xl font-bold tracking-tight"><CalendarRange aria-hidden="true" className="h-5 w-5 shrink-0 text-violet-300" />Rà soát lịch cho {cycleName}</h2>
        <Badge tone={proposal.generatedBy === 'AI' ? 'purple' : 'amber'}>{proposal.generatedBy === 'AI' ? 'Đề xuất AI' : 'Đề xuất theo quy tắc'}</Badge>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        <div className="rounded-xl border border-emerald-300/30 bg-emerald-400/15 px-4 py-3">
          <p className="flex items-center gap-2 text-sm font-medium text-emerald-100"><CheckCircle2 aria-hidden="true" className="h-4 w-4" />Đưa vào Cycle</p>
          <p className="mt-1 text-xl font-bold tabular-nums">{caseCount} case</p>
          <p className="text-xs text-emerald-100">{chosen.length} Suite · {selectedMinutes} phút bổ sung</p>
        </div>
        <div className={`rounded-xl border px-4 py-3 ${exceeds ? 'border-rose-300/40 bg-rose-400/20' : 'border-sky-300/30 bg-sky-400/15'}`}>
          <p className={`flex items-center gap-2 text-sm font-medium ${exceeds ? 'text-rose-100' : 'text-sky-100'}`}><Clock3 aria-hidden="true" className="h-4 w-4" />Sức chứa sau khi áp dụng</p>
          <p className="mt-1 text-xl font-bold tabular-nums">{totalMinutes}/{capacityMinutes} phút</p>
          {exceeds && <p className="text-xs font-semibold text-rose-100">Vượt giới hạn của Cycle</p>}
        </div>
        <div className="rounded-xl border border-amber-300/30 bg-amber-400/15 px-4 py-3">
          <p className="flex items-center gap-2 text-sm font-medium text-amber-100"><Layers3 aria-hidden="true" className="h-4 w-4" />Còn ở Backlog</p>
          <p className="mt-1 text-xl font-bold tabular-nums">{rows.reduce((sum, row) => sum + row.backlog, 0)} case</p>
          {timeline?.totals.missingEstimates > 0 && <p className="text-xs text-amber-100">{timeline.totals.missingEstimates} case thiếu ước tính</p>}
        </div>
      </div>
      {proposal.note && <p className="mt-3 text-sm text-indigo-100">{proposal.note}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300/30 bg-slate-950/35 p-3.5">
        <div className="min-w-0">
          <p className="font-semibold text-emerald-100">{caseCount > 0 ? `${caseCount} Test Case sẽ vào cột Todo` : 'Xếp lịch trên Test Board'}</p>
          {applyBlockers.length ? <p id="cycle-proposal-apply-help" className="mt-1 text-sm text-amber-100">{applyBlockers[0]}</p>
            : <p id="cycle-proposal-apply-help" className="mt-1 text-sm text-slate-200">Các Suite đã chọn sẽ xuất hiện trong Cycle {cycleName} trên Test Board.</p>}
        </div>
        <Button type="button" aria-describedby="cycle-proposal-apply-help" className="min-h-10 bg-emerald-300 text-emerald-950 hover:bg-emerald-200"
          disabled={busy || applyBlockers.length > 0} onClick={onApply}>
          {applying ? 'Đang đưa lên Test Board…' : chosen.length ? `Đưa ${chosen.length} Suite lên Test Board` : 'Đưa Suite lên Test Board'}
          <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </Button>
      </div>
    </div>
    <div className="space-y-4 p-4 sm:p-5">
      <div>
        <h3 className="mb-2 text-base font-bold text-emerald-900 dark:text-emerald-200">Suite sẽ xếp vào Cycle</h3>
        {chosen.length ? <div className={suiteGrid}>{chosen.map(renderSuite)}</div>
          : <p className="rounded-xl border border-violet-200 bg-violet-100/70 p-3 text-sm text-violet-900 dark:border-violet-900 dark:bg-violet-950/40 dark:text-violet-100">Chưa có Suite được chọn để xếp vào Cycle.</p>}
      </div>
      {pending.length > 0 && <div>
        <h3 className="mb-2 text-base font-bold text-amber-900 dark:text-amber-200">Suite còn case ở Backlog</h3>
        <div className={suiteGrid}>{pending.map(renderSuite)}</div>
      </div>}
      {scheduled.length > 0 && <details className="group rounded-xl border border-sky-200 bg-sky-100/65 px-3 dark:border-sky-900 dark:bg-sky-950/35">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold text-sky-900 dark:text-sky-200 [&::-webkit-details-marker]:hidden"><ChevronRight aria-hidden="true" className="h-4 w-4 transition group-open:rotate-90" />{scheduled.length} Suite đã có lịch</summary>
        <div className={`${suiteGrid} pb-3`}>{scheduled.map(renderSuite)}</div>
      </details>}
      {timeline && <details className="group rounded-xl border border-indigo-200 bg-indigo-100/65 px-3 dark:border-indigo-900 dark:bg-indigo-950/40">
        <summary className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm font-semibold text-indigo-950 dark:text-indigo-200 [&::-webkit-details-marker]:hidden cursor-pointer list-none">
          <ChevronRight aria-hidden="true" className="h-4 w-4 transition group-open:rotate-90" />Xem bối cảnh các Cycle lân cận
          <span className="ml-auto text-xs font-normal text-indigo-800 dark:text-indigo-300">{timeline.totals.suites} Suite · {timeline.totals.cases} case đã bàn giao · {timeline.totals.scheduled} đã lên lịch</span>
        </summary>
        <div className="grid gap-3 pb-3 md:grid-cols-3">{[['Trước Cycle này', timeline.before], ['Trùng thời gian', timeline.concurrent], ['Sau Cycle này', timeline.after]].map(([label, neighbors]) => <div key={label} className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 dark:border-indigo-900 dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-indigo-900 dark:text-indigo-200">{label}</h3>
          {neighbors.length ? <ul className="mt-2 space-y-2 text-xs">{neighbors.map((neighbor) => <li key={neighbor.id}>
            <strong>{neighbor.name}</strong> · {neighbor.status}
            <span className="block text-slate-600 dark:text-slate-300">{neighbor.suites.length ? neighbor.suites.map((suite) => `${suite.name} · ${suite.cases} case${suite.recordedResults ? ` · ${suite.recordedResults} có kết quả (${suite.failed} Failed)` : ''}`).join(' / ') : 'Chưa có case thuộc Test Plan này'}</span>
          </li>)}</ul> : <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Chưa có Cycle</p>}
        </div>)}</div>
      </details>}
    </div>
  </div>
}
