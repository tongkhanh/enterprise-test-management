import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Bug, Check, ExternalLink, FileSearch, Filter, GitBranch, ListChecks, Search, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import { bugApi, workspaceApi } from '@/api/client'
import { Badge, Button, Card, Dialog, Input, Select, Skeleton, Textarea } from '@/components/ui'
import { EmptyState, MetricCard, PageHeader } from '@/components/common/PageKit'
import { formatDate } from '@/lib/utils'

const statusTone = { New: 'blue', Open: 'amber', InProgress: 'purple', Resolved: 'green', Verified: 'green', Closed: 'slate', Reopened: 'red' }
const severityTone = { Critical: 'red', Major: 'amber', Minor: 'blue', Trivial: 'slate' }
const statuses = ['New', 'Open', 'InProgress', 'Resolved', 'Verified', 'Closed', 'Reopened']
const transitions = { New: ['New', 'Open', 'Closed'], Open: ['Open', 'InProgress', 'Resolved', 'Closed'], InProgress: ['InProgress', 'Open', 'Resolved'], Resolved: ['Resolved', 'Verified', 'Reopened'], Verified: ['Verified', 'Closed', 'Reopened'], Closed: ['Closed', 'Reopened'], Reopened: ['Reopened', 'InProgress', 'Resolved'] }

const rootCauseReviewStatus = {
  NotReviewed: ['Chờ rà soát', 'amber'],
  Accepted: ['Đã chấp nhận', 'green'],
  Edited: ['Đã chỉnh sửa', 'blue'],
  Rejected: ['Đã từ chối', 'red'],
}

function BugRootCausePanel({ rootCause, analyze, review }) {
  const confidence = typeof rootCause?.confidence === 'number'
    ? Math.round(Math.max(0, Math.min(1, rootCause.confidence)) * 100)
    : null
  const [reviewLabel, reviewTone] = rootCauseReviewStatus[rootCause?.reviewStatus] || rootCauseReviewStatus.NotReviewed
  const sections = [
    { label: 'Căn cứ AI sử dụng', icon: FileSearch, items: rootCause?.evidence, empty: 'Chưa có căn cứ được liệt kê.', style: 'border-sky-200 bg-sky-50 text-sky-950 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-100', marker: 'bg-sky-200 text-sky-900 dark:bg-sky-900 dark:text-sky-100' },
    { label: 'Giả thuyết khác', icon: GitBranch, items: rootCause?.alternativeCauses, empty: 'Chưa có giả thuyết khác.', style: 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-100', marker: 'bg-amber-200 text-amber-900 dark:bg-amber-900 dark:text-amber-100' },
    { label: 'Hướng điều tra / giải pháp', icon: ListChecks, items: rootCause?.recommendedActions, empty: 'Chưa có hướng điều tra được đề xuất.', ordered: true, style: 'border-teal-200 bg-teal-50 text-teal-950 dark:border-teal-900 dark:bg-teal-950/50 dark:text-teal-100', marker: 'bg-teal-200 text-teal-900 dark:bg-teal-900 dark:text-teal-100' },
  ]

  return <section aria-label="AI Root Cause & Solution" className="overflow-hidden rounded-2xl border border-violet-200 bg-violet-50/80 dark:border-violet-900 dark:bg-violet-950/35">
    <header className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-indigo-950 to-violet-800 px-4 py-4 text-white sm:px-5">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/15 text-violet-100"><Sparkles aria-hidden="true" className="h-5 w-5" /></span>
        <div className="min-w-0">
          <h3 className="text-lg font-bold">AI Root Cause &amp; Solution</h3>
          <p className="text-sm text-violet-100">Đối chiếu giả thuyết với bằng chứng trước khi xác nhận.</p>
        </div>
      </div>
      <Button variant="outline" className="border-white/30 bg-white/10 text-white hover:bg-white/20 dark:border-white/30 dark:bg-white/10 dark:text-white dark:hover:bg-white/20" disabled={analyze.isPending} onClick={() => analyze.mutate()}>
        <Sparkles aria-hidden="true" className="h-4 w-4" />{analyze.isPending ? 'Đang phân tích…' : 'Phân tích từ evidence hiện có'}
      </Button>
    </header>
    {rootCause?.summary ? <>
      <div className="space-y-3 p-4 sm:p-5">
        <div className="grid items-start gap-4 rounded-xl border border-violet-200 bg-violet-100/75 p-4 md:grid-cols-[minmax(0,1fr)_11rem] dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-100">
          <div className="min-w-0">
            <h4 className="mb-1 text-sm font-semibold text-violet-800 dark:text-violet-200">Giả thuyết nguyên nhân chính</h4>
            <p className="whitespace-pre-wrap break-words text-base font-semibold leading-relaxed text-violet-950 dark:text-violet-50">{rootCause.summary}</p>
          </div>
          <div className="min-w-0 rounded-lg bg-violet-50 p-3 text-violet-950 dark:bg-violet-900/70 dark:text-violet-50">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
              <span className="text-xs font-semibold">Độ tin cậy AI</span>
              <strong className="text-xl tabular-nums">{confidence === null ? '—' : `${confidence}%`}</strong>
            </div>
            {confidence === null ? <p className="mt-1 text-xs">Chưa có điểm tin cậy</p> :
              <div role="meter" aria-label="Độ tin cậy AI" aria-valuemin={0} aria-valuemax={100} aria-valuenow={confidence} className="mt-2 h-2 overflow-hidden rounded-full bg-violet-200 dark:bg-violet-950">
                <div className="h-full rounded-full bg-violet-600 dark:bg-violet-400" style={{ width: `${confidence}%` }} />
              </div>}
          </div>
        </div>
        <div className="grid items-start gap-3 lg:grid-cols-3">
          {sections.map(({ label, icon: Icon, items, empty, ordered, style, marker }) => {
            const List = ordered ? 'ol' : 'ul'
            return <section key={label} className={`min-w-0 rounded-xl border p-3 ${style}`}>
              <h4 className="flex items-center gap-2 pb-2 text-sm font-bold"><Icon aria-hidden="true" className="h-4 w-4 shrink-0" />{label}</h4>
              {items?.length ? <List className="divide-y divide-current/10">
                {items.map((item, index) => <li key={index} className="flex items-start gap-2 py-2 text-sm leading-relaxed">
                  <span aria-hidden="true" className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md text-xs font-bold ${marker}`}>{ordered ? index + 1 : <span className="h-1.5 w-1.5 rounded-full bg-current" />}</span>
                  <span className="min-w-0 whitespace-pre-wrap break-words">{item}</span>
                </li>)}
              </List> : <p className="py-1 text-sm">{empty}</p>}
            </section>
          })}
        </div>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-violet-200 bg-violet-100/60 px-4 py-3 dark:border-violet-900 dark:bg-violet-950/50 sm:px-5">
        <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-violet-950 dark:text-violet-100">Rà soát đề xuất <Badge tone={reviewTone}>{reviewLabel}</Badge></div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => {
            const summary = window.prompt('Root cause sau khi chỉnh sửa:', rootCause.summary)
            if (summary?.trim()) review.mutate({ decision: 'Edited', summary })
          }}>Chỉnh sửa</Button>
          <Button size="sm" variant="danger" disabled={review.isPending} onClick={() => review.mutate({ decision: 'Rejected' })}>Từ chối</Button>
          <Button size="sm" disabled={review.isPending} onClick={() => review.mutate({ decision: 'Accepted' })}><Check aria-hidden="true" className="h-4 w-4" />Chấp nhận</Button>
        </div>
      </footer>
    </> : <p className="px-4 py-5 text-sm text-violet-950 dark:text-violet-100 sm:px-5">Chưa có phân tích nguyên nhân.</p>}
  </section>
}

function BugDetail({ id, open, onOpenChange }) {
  const qc = useQueryClient()
  const detail = useQuery({ queryKey: ['bug-detail', id], queryFn: () => bugApi.get(id), enabled: Boolean(id && open) })
  const bug = detail.data?.bug
  const [form, setForm] = useState(null)
  const [comment, setComment] = useState('')
  // Reset the editor when the selected server-side bug changes.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (bug) setForm({ title: bug.title || '', description: bug.description || '', stepsToReproduce: bug.stepsToReproduce || '', expectedResult: bug.expectedResult || '', actualResult: bug.actualResult || '', environment: bug.environment || '', browser: bug.browser || '', os: bug.os || '', severity: bug.severity, priority: bug.priority, status: bug.status, anomalyType: bug.anomalyType || 'Untriaged', resolution: bug.resolution || '' }) }, [bug])
  const refresh = () => { qc.invalidateQueries({ queryKey: ['bugs'] }); qc.invalidateQueries({ queryKey: ['bug-detail', id] }) }
  const update = useMutation({ mutationFn: () => bugApi.update(id, form), onSuccess: () => { refresh(); toast.success('Đã cập nhật Bug') }, onError: (error) => toast.error(error.message) })
  const analyze = useMutation({ mutationFn: () => bugApi.analyzeRootCause(id), onSuccess: () => { refresh(); toast.success('AI đã tạo gợi ý RCA; cần con người xác nhận') }, onError: (error) => toast.error(error.message) })
  const review = useMutation({ mutationFn: (body) => bugApi.reviewRootCause(id, body), onSuccess: () => { refresh(); toast.success('Đã ghi nhận quyết định RCA') }, onError: (error) => toast.error(error.message) })
  const retest = useMutation({ mutationFn: (result) => bugApi.retest(id, { result, notes: `Retest từ Bug workspace lúc ${new Date().toLocaleString('vi-VN')}` }), onSuccess: () => { refresh(); toast.success('Đã lưu kết quả retest') }, onError: (error) => toast.error(error.message) })
  const addComment = useMutation({ mutationFn: () => bugApi.comment(id, comment), onSuccess: () => { setComment(''); refresh(); toast.success('Đã thêm bình luận') }, onError: (error) => toast.error(error.message) })
  return <Dialog open={open} onOpenChange={onOpenChange} title={bug ? bug.title : 'Chi tiết Bug'} description="Xem hiện tượng, bằng chứng và tiến độ xử lý lỗi." className="max-w-6xl rounded-2xl border-indigo-200 bg-slate-50 p-0 dark:border-indigo-900 dark:bg-slate-950" headerClassName="bg-gradient-to-r from-slate-950 via-indigo-950 to-violet-800 px-5 py-5 pr-14 text-white sm:px-6 sm:pr-16" descriptionClassName="text-indigo-100 dark:text-indigo-100" closeClassName="text-indigo-100 hover:bg-white/15 hover:text-white" bodyClassName="mt-0 p-4 sm:p-6">
    {detail.isPending || !form ? <Skeleton className="h-96" /> : detail.isError ? <p className="text-red-600">{detail.error.message}</p> : <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-100/70 px-3 py-2.5 dark:border-indigo-900 dark:bg-indigo-950/50"><Badge tone={severityTone[bug.severity]}>Severity · {bug.severity}</Badge><Badge tone={statusTone[bug.status]}>{bug.status}</Badge><Badge tone={bug.approvalStatus === 'Approved' ? 'green' : bug.approvalStatus === 'Rejected' ? 'red' : 'amber'}>{bug.approvalStatus}</Badge><Badge tone="blue">{bug.anomalyType || 'Untriaged'}</Badge>{bug.externalIssue?.url && <Button size="sm" variant="outline" asChild><a href={bug.externalIssue.url} target="_blank" rel="noreferrer"><ExternalLink className="h-3.5 w-3.5" />{bug.externalIssue.key}</a></Button>}</div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 dark:border-indigo-900 dark:bg-indigo-950/35"><h3 className="text-base font-bold text-indigo-950 dark:text-indigo-100">Thông tin lỗi</h3><label><span className="label">Tiêu đề</span><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label><label><span className="label">Mô tả và ảnh hưởng</span><Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label><div className="grid gap-3 md:grid-cols-2"><label className="block min-w-0 md:col-span-2"><span className="label">Các bước tái hiện</span><Textarea value={form.stepsToReproduce} onChange={(e) => setForm({ ...form, stepsToReproduce: e.target.value })} /></label><label className="block min-w-0 rounded-lg bg-emerald-100/75 p-3 dark:bg-emerald-950/55"><span className="mb-1 block text-sm font-semibold text-emerald-950 dark:text-emerald-100">Kết quả mong đợi</span><Textarea className="border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/45" value={form.expectedResult} onChange={(e) => setForm({ ...form, expectedResult: e.target.value })} /></label><label className="block min-w-0 rounded-lg bg-rose-100/75 p-3 dark:bg-rose-950/55"><span className="mb-1 block text-sm font-semibold text-rose-950 dark:text-rose-100">Kết quả thực tế</span><Textarea className="border-rose-200 bg-rose-50 dark:border-rose-900 dark:bg-rose-950/45" value={form.actualResult} onChange={(e) => setForm({ ...form, actualResult: e.target.value })} /></label><label className="block min-w-0 md:col-span-2"><span className="label">Cách xử lý / giải pháp tạm thời</span><Textarea value={form.resolution} onChange={(e) => setForm({ ...form, resolution: e.target.value })} /></label></div><div className="grid gap-3 sm:grid-cols-3"><label><span className="label">Môi trường</span><Input value={form.environment} onChange={(e) => setForm({ ...form, environment: e.target.value })} /></label><label><span className="label">Trình duyệt</span><Input value={form.browser} onChange={(e) => setForm({ ...form, browser: e.target.value })} /></label><label><span className="label">Hệ điều hành</span><Input value={form.os} onChange={(e) => setForm({ ...form, os: e.target.value })} /></label></div></div>
        <div className="min-w-0 space-y-4 rounded-xl border border-amber-200 bg-amber-50/75 p-4 dark:border-amber-900 dark:bg-amber-950/35"><h3 className="text-base font-bold text-amber-950 dark:text-amber-100">Phân loại và workflow</h3><label><span className="label">Loại anomaly</span><Select value={form.anomalyType} onChange={(e) => setForm({ ...form, anomalyType: e.target.value })}>{['Untriaged','ProductBug','TestScript','TestData','Environment','FlakyTest','RequirementMismatch','Duplicate','ExpectedBehavior'].map((value) => <option key={value}>{value}</option>)}</Select></label><div className="grid grid-cols-2 gap-2"><label><span className="label">Severity</span><Select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })}>{['Critical','Major','Minor','Trivial'].map((value) => <option key={value}>{value}</option>)}</Select></label><label><span className="label">Priority</span><Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>{['Urgent','High','Medium','Low'].map((value) => <option key={value}>{value}</option>)}</Select></label></div><label><span className="label">Trạng thái</span><Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{(transitions[bug.status] || [bug.status]).map((value) => <option key={value}>{value}</option>)}</Select></label><p className="text-xs text-slate-500">Workflow chỉ hiển thị những chuyển trạng thái hợp lệ từ {bug.status}.</p><Button className="w-full" disabled={update.isPending} onClick={() => update.mutate()}>Lưu thay đổi</Button>{bug.status === 'Resolved' && <div className="grid grid-cols-2 gap-2"><Button variant="outline" disabled={retest.isPending} onClick={() => retest.mutate('Passed')}>Retest Pass</Button><Button variant="danger" disabled={retest.isPending} onClick={() => retest.mutate('Failed')}>Retest Fail</Button></div>}</div>
      </div>
      <BugRootCausePanel rootCause={bug.rootCause} analyze={analyze} review={review} />
      <div className="grid items-start gap-4 lg:grid-cols-2"><div className="min-w-0 rounded-xl border border-sky-200 bg-sky-50 p-4 dark:border-sky-900 dark:bg-sky-950/45"><h3 className="font-bold text-sky-950 dark:text-sky-100">Evidence ({bug.attachments?.length || 0})</h3>{bug.attachments?.length ? <div className="mt-3 space-y-2">{bug.attachments.map((item, i) => <div key={`${item.fileUrl}-${i}`} className="flex items-center justify-between rounded-lg bg-slate-50 p-2 text-sm dark:bg-slate-800"><span className="min-w-0 break-all">{item.fileName}</span><Badge>{item.fileType || 'File'}</Badge></div>)}</div> : <p className="mt-2 text-sm text-slate-500">Chưa có evidence.</p>}<h3 className="mt-5 font-bold">Bình luận</h3><div className="mt-2 max-h-40 space-y-2 overflow-auto">{bug.comments?.map((item, index) => <div key={index} className="rounded-lg bg-slate-50 p-2 text-sm dark:bg-slate-800"><p>{item.body}</p><p className="mt-1 text-[10px] text-slate-400">{item.source} · {formatDate(item.createdAt)}</p></div>)}</div><div className="mt-2 flex gap-2"><Input placeholder="Thêm bình luận hoặc ghi chú điều tra…" value={comment} onChange={(event) => setComment(event.target.value)} /><Button disabled={!comment.trim() || addComment.isPending} onClick={() => addComment.mutate()}>Gửi</Button></div></div><div className="min-w-0 rounded-xl border border-teal-200 bg-teal-50 p-4 dark:border-teal-900 dark:bg-teal-950/45"><h3 className="font-bold text-teal-950 dark:text-teal-100">Lịch sử và retest</h3><div className="mt-3 max-h-52 space-y-2 overflow-auto">{detail.data.history?.map((item) => <div key={item._id} className="border-l-2 border-violet-300 pl-3 text-sm"><strong>{item.fromStatus} → {item.toStatus}</strong><p className="text-xs text-slate-500">{item.changedBy?.fullName} · {formatDate(item.changeDate)}</p>{item.comment && <p>{item.comment}</p>}</div>)}{detail.data.retests?.map((item) => <div key={item._id} className="border-l-2 border-emerald-300 pl-3 text-sm"><strong>Retest #{item.retestRound}: {item.result}</strong><p className="text-xs text-slate-500">{item.retester?.fullName}</p></div>)}</div></div></div>
    </div>}
  </Dialog>
}

export default function BugTrackingPage() {
  const qc = useQueryClient(); const [search, setSearch] = useState(''); const [status, setStatus] = useState(''); const [project, setProject] = useState(''); const [selected, setSelected] = useState('')
  const query = useQuery({ queryKey: ['bugs', project], queryFn: () => bugApi.list(`limit=100${project ? `&project=${project}` : ''}`) })
  const projects = useQuery({ queryKey: ['projects'], queryFn: workspaceApi.projects }); const roles = new Map((projects.data || []).map((item) => [item._id, item.currentRole]))
  const decide = useMutation({ mutationFn: ({ id, ...body }) => bugApi.decide(id, body), onSuccess: () => { qc.invalidateQueries({ queryKey: ['bugs'] }); toast.success('Đã cập nhật quyết định Bug') }, onError: (error) => toast.error(error.message) })
  const bugs = useMemo(() => (query.data || []).filter((bug) => { const keyword = search.trim().toLowerCase(); return (!status || bug.status === status) && (!keyword || `${bug.title} ${bug.project?.name || ''} ${bug.externalIssue?.key || ''}`.toLowerCase().includes(keyword)) }), [query.data, search, status])
  const all = query.data || []; const open = all.filter((bug) => !['Closed', 'Verified'].includes(bug.status)).length; const critical = all.filter((bug) => bug.severity === 'Critical' && !['Closed', 'Verified'].includes(bug.status)).length
  return <div className="space-y-5"><PageHeader eyebrow="Quality" title="Bug Tracking" description="Triage anomaly, quản lý defect, evidence, retest, AI RCA và đồng bộ Jira trong một workflow." />
    <div className="grid gap-3 sm:grid-cols-3"><MetricCard label="Tổng số Bug" value={all.length} icon={Bug} /><MetricCard label="Đang mở" value={open} icon={Filter} tone="amber" /><MetricCard label="Critical chưa xử lý" value={critical} icon={AlertTriangle} tone="rose" /></div>
    <div className="flex flex-col gap-3 lg:flex-row"><div className="relative flex-1 lg:max-w-sm"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><Input className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm Bug hoặc Jira key…" /></div><Select className="lg:w-52" value={project} onChange={(event) => setProject(event.target.value)}><option value="">Tất cả Project</option>{projects.data?.map((item) => <option key={item._id} value={item._id}>{item.key} · {item.name}</option>)}</Select><Select className="lg:w-48" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">Tất cả trạng thái</option>{statuses.map((item) => <option key={item}>{item}</option>)}</Select></div>
    {query.isLoading ? <Skeleton className="h-96" /> : bugs.length ? <Card className="overflow-hidden p-0"><div className="overflow-x-auto"><table className="w-full min-w-[1050px] text-left"><thead className="border-b bg-slate-50 text-[10px] uppercase tracking-wider text-slate-400 dark:border-slate-800 dark:bg-slate-900"><tr><th className="px-4 py-3">Bug</th><th className="px-4 py-3">Project</th><th className="px-4 py-3">Severity</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Triage / RCA</th><th className="px-4 py-3">Jira</th><th className="px-4 py-3">Phê duyệt</th><th className="px-4 py-3"></th></tr></thead><tbody className="divide-y divide-slate-100 text-xs dark:divide-slate-800">{bugs.map((bug) => { const projectId = bug.project?._id || bug.project; const canManage = ['Owner', 'QA_Manager'].includes(roles.get(projectId)); return <tr key={bug._id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40"><td className="max-w-sm px-4 py-3"><p className="truncate font-semibold">{bug.title}</p><p className="mt-0.5 truncate text-[10px] text-slate-400">{bug.actualResult || bug.description}</p></td><td className="px-4 py-3"><strong>{bug.project?.key}</strong> {bug.project?.name}</td><td className="px-4 py-3"><Badge tone={severityTone[bug.severity]}>{bug.severity}</Badge><p className="mt-1">{bug.priority}</p></td><td className="px-4 py-3"><Badge tone={statusTone[bug.status]}>{bug.status}</Badge></td><td className="px-4 py-3"><Badge tone="blue">{bug.anomalyType || 'Untriaged'}</Badge><p className="mt-1 text-[10px] text-slate-500">RCA: {bug.rootCause?.reviewStatus || (bug.rootCause?.summary ? 'NotReviewed' : 'Chưa có')}</p></td><td className="px-4 py-3">{bug.externalIssue?.key ? <a className="font-semibold text-violet-600" href={bug.externalIssue.url} target="_blank" rel="noreferrer">{bug.externalIssue.key}</a> : bug.jiraRequested ? 'Chờ duyệt để sync' : 'Nội bộ'}</td><td className="px-4 py-3">{canManage && bug.approvalStatus === 'PendingApproval' ? <div className="flex gap-1"><Button size="sm" variant="ghost" disabled={decide.isPending} onClick={() => { const reviewNote = window.prompt('Lý do từ chối Bug:'); if (reviewNote?.trim()) decide.mutate({ id: bug._id, decision: 'Rejected', reviewNote }) }}><X className="h-3.5 w-3.5" /></Button><Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: bug._id, decision: 'Approved', createJira: bug.jiraRequested })}><Check className="h-3.5 w-3.5" />Duyệt</Button></div> : <Badge tone={bug.approvalStatus === 'Rejected' ? 'red' : bug.approvalStatus === 'PendingApproval' ? 'amber' : 'green'}>{bug.approvalStatus || 'Approved'}</Badge>}</td><td className="px-4 py-3"><Button size="sm" variant="outline" onClick={() => setSelected(bug._id)}>Mở chi tiết</Button></td></tr> })}</tbody></table></div></Card> : <EmptyState title="Không tìm thấy Bug" description="Bug được tạo sau bước triage từ Manual hoặc Automation execution sẽ xuất hiện tại đây." />}
    <BugDetail id={selected} open={Boolean(selected)} onOpenChange={(value) => { if (!value) setSelected('') }} />
  </div>
}
