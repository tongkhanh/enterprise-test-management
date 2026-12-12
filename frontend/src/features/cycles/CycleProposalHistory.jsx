import { useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { History } from 'lucide-react'
import { Link } from 'react-router-dom'
import { agileApi } from '@/api/client'
import { Badge, Button, Dialog } from '@/components/ui'

const dateLabel = (value) => value ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value)) : '—'

function SourceBadge({ source }) {
  return <Badge tone={source === 'AI' ? 'purple' : 'amber'}>{source === 'AI' ? 'AI đề xuất' : 'Quy tắc dự phòng'}</Badge>
}

function Cases({ rows }) {
  return <ul className="divide-y divide-slate-200 dark:divide-slate-700">
    {rows.map((row) => <li key={row.boardItemId} className="space-y-1 py-2">
      <p className="break-words text-sm font-semibold">{row.caseCode && <span className="mr-2 text-xs text-slate-500">{row.caseCode}</span>}{row.title || 'Test Case'}</p>
      <p className="text-xs text-slate-500 dark:text-slate-400">{[row.suiteName, row.estimateMinutes != null && `${row.estimateMinutes} phút`, row.assigneeName, row.environmentName].filter(Boolean).join(' · ')}</p>
      {row.reason && <p className="break-words text-sm text-slate-600 dark:text-slate-300">{row.reason}</p>}
    </li>)}
  </ul>
}

function AppliedHistory({ project, open }) {
  const history = useInfiniteQuery({
    queryKey: ['project-activity', project, 'cycle-planning'],
    queryFn: ({ pageParam }) => agileApi.cycleAppliedHistory(project, pageParam),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: open && Boolean(project),
  })
  const rows = history.data?.pages.flatMap((page) => page.activities) || []

  return <div className="space-y-3">
    <p className="text-sm text-slate-500">Các lần áp dụng đã ghi trong Project Activity. Test Board hiển thị các Test Case hiện đang được xếp trong Cycle.</p>
    {history.isPending && <p role="status">Đang tải lịch đã áp dụng…</p>}
    {history.isError && <p role="alert">{history.error.message}</p>}
    {history.isSuccess && !rows.length && <p className="text-sm text-slate-500">Project chưa ghi nhận lần áp dụng lịch nào.</p>}
    {rows.map((item) => <div key={item._id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 px-4 py-3 dark:border-slate-700">
      <div className="min-w-0">
        <p className="break-words font-semibold">{item.title}</p>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {new Date(item.createdAt).toLocaleString('vi-VN')}{item.actor?.fullName && ` · ${item.actor.fullName}`}
        </p>
        {item.cycle && <p className="mt-1 break-words text-sm text-slate-500">{item.cycle.name}</p>}
      </div>
      {item.cycle ? <Button type="button" size="sm" variant="outline" asChild>
        <Link to={`/board?${new URLSearchParams({ project, cycle: item.cycle._id })}`}>Mở Test Board</Link>
      </Button> : <span className="text-sm text-slate-500">Cycle không còn khả dụng</span>}
    </div>)}
    {history.hasNextPage && <Button type="button" variant="outline" disabled={history.isFetchingNextPage} onClick={() => history.fetchNextPage()}>Xem thêm</Button>}
  </div>
}

export default function CycleProposalHistory({ project }) {
  const [open, setOpen] = useState(false)
  const [showApplied, setShowApplied] = useState(false)
  const [selected, setSelected] = useState(null)
  const history = useInfiniteQuery({
    queryKey: ['cycle-proposals', project],
    queryFn: ({ pageParam }) => agileApi.cycleProposals(project, pageParam),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: open && !showApplied && Boolean(project),
  })
  const detail = useQuery({
    queryKey: ['cycle-proposal', project, selected],
    queryFn: () => agileApi.cycleProposal(project, selected),
    enabled: open && Boolean(selected),
  })
  const rows = history.data?.pages.flatMap((page) => page.proposals) || []
  const proposal = detail.data

  return <>
    <Button type="button" variant="outline" disabled={!project} onClick={() => setOpen(true)}><History className="h-4 w-4" />Lịch sử đề xuất</Button>
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setSelected(null) }} title="Lịch sử đề xuất"
      description="Xem bản đề xuất đã lưu và các lần áp dụng lịch của Project này."
      className="max-w-3xl" bodyClassName="max-h-[65vh] overflow-y-auto">
      <div role="group" aria-label="Loại lịch sử" className="mb-4 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant={showApplied ? 'outline' : 'default'} aria-pressed={!showApplied}
          onClick={() => setShowApplied(false)}>Bản đề xuất</Button>
        <Button type="button" size="sm" variant={showApplied ? 'default' : 'outline'} aria-pressed={showApplied}
          onClick={() => { setSelected(null); setShowApplied(true) }}>Lịch đã áp dụng</Button>
      </div>
      {showApplied ? <AppliedHistory project={project} open={open} /> : selected ? <div className="space-y-4">
        <Button type="button" size="sm" variant="outline" onClick={() => setSelected(null)}>Về danh sách</Button>
        {detail.isPending && <p role="status">Đang tải bản đề xuất…</p>}
        {detail.isError && <p role="alert">{detail.error.message}</p>}
        {proposal && <>
          <div className="space-y-2"><h3 className="text-lg font-bold">{proposal.planName}</h3><SourceBadge source={proposal.generatedBy} />
            <p className="break-words text-sm text-slate-600 dark:text-slate-300">{proposal.note}</p>
          </div>
          {proposal.cycles.map((cycle, index) => <details key={index} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <summary className="cursor-pointer font-semibold">{cycle.name} · {dateLabel(cycle.startDate)} – {dateLabel(cycle.endDate)} · {cycle.assignments.length} case</summary>
            {cycle.goal && <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{cycle.goal}</p>}
            {cycle.capacityMinutes != null && <p className="mt-1 text-xs text-slate-500">Sức chứa {cycle.capacityMinutes} phút{cycle.maxCases ? ` · Tối đa ${cycle.maxCases} case` : ''}</p>}
            {cycle.assignments.length ? <Cases rows={cycle.assignments} /> : <p className="mt-2 text-sm text-slate-500">Chưa đề xuất case cho Cycle này.</p>}
          </details>)}
          {!!proposal.unassigned.length && <details className="rounded-lg border border-amber-200 p-3 dark:border-amber-800">
            <summary className="cursor-pointer font-semibold">{proposal.unassigned.length} case chưa được xếp</summary><Cases rows={proposal.unassigned} />
          </details>}
          {!!proposal.assumptions.length && <ul className="list-disc space-y-1 pl-5 text-sm">{proposal.assumptions.map((item, index) => <li key={index}>{item}</li>)}</ul>}
        </>}
      </div> : <div className="space-y-3">
        {history.isPending && <p role="status">Đang tải lịch sử…</p>}
        {history.isError && <p role="alert">{history.error.message}</p>}
        {history.isSuccess && !rows.length && <p className="text-sm text-slate-500">Project chưa có đề xuất đã lưu.</p>}
        {rows.map((item) => <button key={item._id} type="button" onClick={() => setSelected(item._id)}
          className="block w-full rounded-lg border border-slate-200 px-4 py-3 text-left hover:border-violet-400 dark:border-slate-700">
          <span className="flex flex-wrap items-center gap-2"><strong>{item.planName}</strong><SourceBadge source={item.generatedBy} /></span>
          <span className="mt-1 block text-sm text-slate-600 dark:text-slate-300">
            {item.mode === 'roadmap' ? 'Roadmap' : 'Một Cycle'} · {item.cycleCount} Cycle · {item.assignedCount} case · {new Date(item.createdAt).toLocaleString('vi-VN')}{item.createdBy?.fullName && ` · ${item.createdBy.fullName}`}
          </span>
        </button>)}
        {history.hasNextPage && <Button type="button" variant="outline" disabled={history.isFetchingNextPage} onClick={() => history.fetchNextPage()}>Xem thêm</Button>}
      </div>}
    </Dialog>
  </>
}
