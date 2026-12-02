import { useState } from 'react'
import { AlertTriangle, Check, ChevronDown, ChevronUp, Clock3, Code2, Edit3, ListChecks, Send, XCircle } from 'lucide-react'
import { Badge, Button, Dialog, Input, Select, Textarea } from '@/components/ui'
import { idOf } from '@/lib/utils'
import { DocumentQualityBadge, DocumentQualityNotice } from '@/components/common/DocumentQuality'

const priorityTone = { Critical: 'red', High: 'amber', Medium: 'blue', Low: 'green' }
const lines = (value) => Array.isArray(value) ? value.filter(Boolean) : String(value || '').split('\n').map((item) => item.trim()).filter(Boolean)
const prettyData = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) && value.length === 0) return 'Chưa khai báo dữ liệu kiểm thử.'
  try { return JSON.stringify(value, null, 2) } catch { return String(value) }
}
export default function TestCaseCard({ testCase, canApprove, canSubmitReview, pendingReview, reviewers, onEdit, onSubmitReview, onDecision, busy, inlineReview = false, sources, reviewControls, reviewPreview, currentUserId }) {
  const [expanded, setExpanded] = useState(testCase.generatedFrom === 'SystemE2E'); const [editOpen, setEditOpen] = useState(false); const [reviewOpen, setReviewOpen] = useState(false)
  const statusTone = { Draft: 'purple', NeedsReview: 'amber', Approved: 'green', Active: 'green', Rejected: 'red' }
  const reviewable = ['Draft', 'Rejected'].includes(testCase.status || 'Draft')
  const actions = <div className={inlineReview ? 'flex flex-wrap items-center gap-2' : 'flex flex-wrap items-center gap-2 p-4'}>
    <Button variant="outline" size="sm" onClick={() => setEditOpen(true)} disabled={busy || testCase.status === 'NeedsReview' || (!testCase.e2e?.systemProfile && ['Approved', 'Active'].includes(testCase.status))}><Edit3 className="h-3.5 w-3.5" />Sửa</Button>
    {pendingReview && canApprove ? <>
      <Button size="sm" disabled={busy || testCase.quality?.canApprove === false} onClick={() => onDecision(pendingReview, 'Approved')}><Check className="h-3.5 w-3.5" />Duyệt</Button>
      <Button variant="danger" size="sm" disabled={busy} onClick={() => onDecision(pendingReview, 'Rejected')}><XCircle className="h-3.5 w-3.5" />Từ chối</Button>
    </> : reviewable && (canSubmitReview || inlineReview) ? (
      <Button size="sm" className={inlineReview ? undefined : 'ml-auto'} onClick={() => setReviewOpen(true)} disabled={!canSubmitReview || busy || testCase.quality?.canApprove === false} title={!canSubmitReview ? 'Tài khoản chưa có quyền gửi duyệt Test Case' : undefined}><Send className="h-3.5 w-3.5" />Gửi duyệt</Button>
    ) : testCase.status === 'NeedsReview' ? <span className="ml-auto flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300"><AlertTriangle className="h-3.5 w-3.5" />Đang chờ người duyệt xử lý</span> : null}
  </div>
  return <article className={`overflow-hidden rounded-2xl border border-border bg-white dark:bg-slate-950 ${inlineReview ? "shadow-sm" : "shadow-panel transition hover:-translate-y-0.5 hover:shadow-lg"}`}>
    <header className={inlineReview ? "space-y-2 px-4 py-4 sm:px-5" : "p-5"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {inlineReview && testCase.testCaseId && <span className="text-xs font-bold text-violet-700 dark:text-violet-300">{testCase.testCaseId}</span>}
            <Badge tone={statusTone[testCase.status] || "slate"}>{testCase.status || "Draft"}</Badge>
            <Badge tone={priorityTone[testCase.priority]}>{testCase.priority}</Badge>
            <DocumentQualityBadge quality={testCase.quality} />
            {!inlineReview && <span className="text-[11px] text-muted-foreground">TC · {idOf(testCase).slice(-6).toUpperCase()}</span>}
          </div>
          <h3 className="mt-2 break-words text-base font-bold leading-6">{testCase.title}</h3>
          {(testCase.description || !inlineReview) && <p className="mt-1 line-clamp-2 break-words text-sm leading-6 text-muted-foreground">{testCase.description || "Test Case được AI sinh từ User Story và website."}</p>}
        </div>
        {!inlineReview && <button type="button" aria-expanded={expanded} aria-label={expanded ? "Thu gọn Test Case" : "Mở Test Case"} className="rounded-xl p-2 text-slate-400 hover:bg-muted hover:text-slate-700" onClick={() => setExpanded(!expanded)}>{expanded ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}</button>}
        {inlineReview && actions}
      </div>
      <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground ${inlineReview ? "" : "mt-4 border-t pt-4"}`}>
        <span className="flex items-center gap-1.5"><ListChecks aria-hidden="true" className="h-3.5 w-3.5" />{testCase.testSteps?.length || 0} bước</span>
        {(!inlineReview || testCase.estimatedTime > 0) && <span className="flex items-center gap-1.5"><Clock3 aria-hidden="true" className="h-3.5 w-3.5" />{testCase.estimatedTime || 0} phút</span>}
        {!inlineReview && <span className="flex items-center gap-1.5"><Code2 aria-hidden="true" className="h-3.5 w-3.5" />Playwright DSL</span>}
      </div>
      <DocumentQualityNotice quality={testCase.quality} action="gửi/duyệt Test Case" />
      {inlineReview && reviewable && !canSubmitReview && <p className="text-xs text-slate-600 dark:text-slate-300">Tài khoản hiện tại chưa có quyền gửi duyệt Test Case.</p>}
    </header>
    {inlineReview ? <>
      {reviewControls}
      {reviewPreview || <InlineTestCaseDetails testCase={testCase} sources={sources} />}
    </> : expanded && <TestCaseSheetPreview testCase={testCase} />}
    {!inlineReview && actions}
    <EditTestCaseDialog key={idOf(testCase)} open={editOpen} onOpenChange={setEditOpen} testCase={testCase} onSave={onEdit} busy={busy} />
    <ReviewDialog open={reviewOpen} onOpenChange={setReviewOpen} testCase={testCase} reviewers={reviewers} onSubmit={onSubmitReview} busy={busy} currentUserId={currentUserId} />
  </article>
}

export function InlineTestCaseDetails({ testCase, sources }) {
  const e2e = testCase.e2e || {}
  const primary = testCase.primaryTestBasis
  const linked = [
    ['Requirement', [...(testCase.linkedRequirements || []), ...(e2e.requirements || [])]],
    ['User Story', [...(testCase.linkedUserStories || []), testCase.userStory]],
    ['Use Case', [...(testCase.linkedUseCases || []), e2e.useCase]],
  ].flatMap(([kind, items]) => {
    const records = new Map()
    for (const item of items.filter(Boolean)) {
      const id = idOf(item)
      const source = typeof item === 'object' ? item : sources?.get(id)
      const label = [source?.requirementId || source?.code || source?.externalReference?.externalId, source?.title || source?.name].filter(Boolean).join(' · ')
      if (label || !records.has(id)) records.set(id, { id, kind, label: label || id })
    }
    return [...records.values()]
  })
  const coverage = [...new Set([...(testCase.coverageItems || []), ...(testCase.storyCoverage || [])])].filter(Boolean)
  return (
    <div className="space-y-4 border-y border-violet-100 bg-slate-50 p-4 dark:border-violet-900 dark:bg-slate-900/50 sm:p-5">
      <section aria-label="Điều kiện kiểm thử" className="grid gap-3 sm:grid-cols-2">
        {[[ 'Tiền điều kiện', testCase.preconditions ], ['Hậu điều kiện', testCase.postconditions]].map(([label, value]) => (
          <div key={label} className="min-w-0 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-950">
            <h4 className="text-sm font-semibold">{label}</h4>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-600 dark:text-slate-300">{value || "Chưa khai báo"}</p>
          </div>
        ))}
      </section>
      <section className="min-w-0 overflow-hidden rounded-lg border border-violet-200 bg-white dark:border-violet-900 dark:bg-slate-950">
        <h4 className="border-b border-violet-200 bg-violet-100 px-3 py-2 text-sm font-semibold text-violet-950 dark:border-violet-900 dark:bg-violet-950/40 dark:text-violet-100">Các bước kiểm thử</h4>
        {testCase.testSteps?.length ? <div role="region" aria-label="Bảng các bước kiểm thử" tabIndex={0} className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-left text-sm">
            <thead className="bg-slate-100 text-xs text-slate-700 dark:bg-slate-900 dark:text-slate-200"><tr>
              <th scope="col" className="p-3">Bước</th><th scope="col" className="p-3">Hành động</th><th scope="col" className="p-3">Kết quả mong đợi</th><th scope="col" className="p-3">Dữ liệu kiểm thử</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">{testCase.testSteps.map((step, index) => <tr key={step._id || index} className="align-top">
              <th scope="row" className="p-3 font-semibold text-violet-700 dark:text-violet-300">{step.stepNumber || index + 1}</th>
              <td className="min-w-36 whitespace-pre-wrap break-words p-3">{step.action || "—"}</td>
              <td className="min-w-36 whitespace-pre-wrap break-words p-3">{step.expectedResult || "—"}</td>
              <td className="whitespace-pre-wrap break-words p-3">{step.testData || "—"}</td>
            </tr>)}</tbody>
          </table>
        </div> : <p className="p-3 text-sm text-slate-500">Chưa có bước kiểm thử.</p>}
      </section>
      <section className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-950">
        <h4 className="text-sm font-semibold">Truy vết nguồn</h4>
        {primary?.basisType && <p className="mt-2 break-words text-sm"><strong>Nguồn chính</strong> · {[primary.basisType, primary.code, primary.title].filter(Boolean).join(" · ")}</p>}
        {linked.length > 0 && <ul className="mt-2 list-disc space-y-1 break-words pl-5 text-sm text-slate-600 dark:text-slate-300">{linked.map(({id, kind, label}) => <li key={kind + id}>{kind} · {label}</li>)}</ul>}
        {coverage.length > 0 && <div className="mt-3 border-t pt-2 dark:border-slate-700"><p className="text-xs font-semibold">Tiêu chí được bao phủ</p><ul className="mt-1 list-disc space-y-1 break-words pl-5 text-sm">{coverage.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
        {!primary?.basisType && !linked.length && !coverage.length && <p className="mt-1 text-sm text-slate-500">Chưa có liên kết nguồn.</p>}
      </section>
    </div>
  )
}
function TestCaseSheetPreview({ testCase }) {
  const steps = testCase.testSteps || []
  const numbered = (field) => steps.map((step, index) => `${step.stepNumber || index + 1}. ${step[field] || ''}`).join('\n') || '—'
  const stepData = [...new Set(steps.map((step) => step.testData).filter(Boolean))].join('\n') || prettyData(testCase.generatedTestData)
  const journey = testCase.e2e?.journeyType || 'Functional'
  const type = /negative|permission/i.test(journey) ? `Negative / ${journey}` : `Positive / ${journey}`
  const columns = [
    ['Test Case ID', testCase.testCaseId || `TC-${idOf(testCase).slice(-6).toUpperCase()}`, 'id'],
    ['User Story', testCase.userStory?.title || '—'], ['Test Case Name', testCase.title || '—'],
    ['Preconditions', testCase.preconditions || '—'], ['Steps', numbered('action')], ['Test Data', stepData],
    ['Expected Result', numbered('expectedResult')], ['Type', type], ['Priority', testCase.priority || 'Medium', 'priority'],
    ['Actual Result', 'Chưa thực thi'], ['Status', testCase.status || 'Draft', 'status'], ['Bug ID', ''], ['Executed By', ''], ['Execution Date', ''],
  ]
  return <div className="border-y bg-slate-100/70 p-3 sm:p-5"><div className="overflow-x-auto rounded-lg border border-slate-300 bg-white shadow-sm"><table className="min-w-[1780px] w-full border-collapse text-left text-xs"><caption className="caption-top border-b border-slate-200 bg-white px-4 py-3 text-left"><p className="font-bold text-slate-900">Execution sheet · Test Case</p><p className="mt-0.5 text-slate-500">Cùng bố cục với file Excel xuất ra. Kết quả thực tế, Bug ID, người và ngày chạy chỉ có sau khi thực thi.</p></caption><thead><tr>{columns.map(([label]) => <th key={label} className="border border-slate-300 bg-rose-200 px-3 py-2.5 font-bold text-slate-950">{label}</th>)}</tr></thead><tbody><tr className="align-top">{columns.map(([label, value, tone]) => <td key={label} className={`whitespace-pre-wrap border border-slate-200 px-3 py-3 leading-5 ${tone === 'id' ? 'bg-blue-100 font-semibold text-blue-950' : tone === 'priority' ? 'bg-slate-100 font-semibold' : tone === 'status' ? 'bg-emerald-100 font-semibold text-emerald-900' : ''}`}>{value || '—'}</td>)}</tr></tbody></table></div></div>
}

function EditTestCaseDialog({ open, onOpenChange, testCase, onSave, busy }) {
  const [draft, setDraft] = useState(testCase)
  const updateStep = (index, field, value) => setDraft({ ...draft, testSteps: draft.testSteps.map((step, i) => i === index ? { ...step, [field]: value } : step) })
  const save = async (event) => { event.preventDefault(); await onSave(testCase._id, { title: draft.title, module: draft.module, feature: draft.feature, objective: draft.objective, description: draft.description, preconditions: draft.preconditions, postconditions: draft.postconditions, testDesignTechniques: lines(draft.testDesignTechniques), priority: draft.priority, estimatedTime: Number(draft.estimatedTime || 0), tags: lines(draft.tags), testSteps: draft.testSteps, e2e: { ...(draft.e2e || {}), setup: lines(draft.e2e?.setup), cleanup: lines(draft.e2e?.cleanup), routeCoverage: lines(draft.e2e?.routeCoverage) } }); onOpenChange(false) }
  const updateE2E = (field, value) => setDraft({ ...draft, e2e: { ...(draft.e2e || {}), [field]: value } })
  return <Dialog open={open} onOpenChange={onOpenChange} title="Chỉnh sửa Test Case" description="Nhập vai trò và trạng thái ban đầu ở Điều kiện tiên quyết. Mỗi bước cần hành động, dữ liệu cụ thể và kết quả có thể kiểm tra. Sửa case đã duyệt sẽ đưa case về Draft để gửi duyệt lại."><form onSubmit={save} className="space-y-4"><label><span className="label">Tiêu đề</span><Input required value={draft.title || ''} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label><div className="grid gap-4 sm:grid-cols-2"><label><span className="label">Module / nhóm sheet Excel</span><Input value={draft.module || ''} onChange={(e) => setDraft({ ...draft, module: e.target.value })} placeholder="Ví dụ: Đặt món, Thanh toán…" /></label><label><span className="label">Feature</span><Input value={draft.feature || ''} onChange={(e) => setDraft({ ...draft, feature: e.target.value })} placeholder="Tên chức năng trong Project" /></label></div><div className="grid gap-4 sm:grid-cols-2"><label><span className="label">Priority</span><Select value={draft.priority || 'Medium'} onChange={(e) => setDraft({ ...draft, priority: e.target.value })}>{['Critical','High','Medium','Low'].map((item) => <option key={item}>{item}</option>)}</Select></label><label><span className="label">Ước tính (phút)</span><Input type="number" min="0" value={draft.estimatedTime || 0} onChange={(e) => setDraft({ ...draft, estimatedTime: e.target.value })} /></label></div><label><span className="label">Mục tiêu kiểm thử</span><Textarea rows="2" value={draft.objective || ''} onChange={(e) => setDraft({ ...draft, objective: e.target.value })} /></label><label><span className="label">Mô tả</span><Textarea rows="3" value={draft.description || ''} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label><div className="grid gap-4 sm:grid-cols-2"><label><span className="label">Tiền điều kiện (mỗi dòng một ý)</span><Textarea rows="4" value={draft.preconditions || ''} onChange={(e) => setDraft({ ...draft, preconditions: e.target.value })} /></label><label><span className="label">Hậu điều kiện (mỗi dòng một ý)</span><Textarea rows="4" value={draft.postconditions || ''} onChange={(e) => setDraft({ ...draft, postconditions: e.target.value })} /></label></div><div className="grid gap-4 sm:grid-cols-2"><label><span className="label">Kỹ thuật thiết kế (mỗi dòng một ý)</span><Textarea rows="3" value={lines(draft.testDesignTechniques).join('\n')} onChange={(e) => setDraft({ ...draft, testDesignTechniques: e.target.value })} /></label><label><span className="label">Tags (mỗi dòng một ý)</span><Textarea rows="3" value={lines(draft.tags).join('\n')} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} /></label></div><div className="grid gap-4 sm:grid-cols-2"><label><span className="label">Setup (mỗi dòng một ý)</span><Textarea rows="3" value={lines(draft.e2e?.setup).join('\n')} onChange={(e) => updateE2E('setup', e.target.value)} /></label><label><span className="label">Cleanup (mỗi dòng một ý)</span><Textarea rows="3" value={lines(draft.e2e?.cleanup).join('\n')} onChange={(e) => updateE2E('cleanup', e.target.value)} /></label></div><div><p className="label">Test Steps</p><div className="scrollbar-thin max-h-72 space-y-3 overflow-auto pr-1">{(draft.testSteps || []).map((step, index) => <div key={index} className="rounded-xl border bg-slate-50 p-3"><div className="mb-2 text-xs font-bold text-primary">Step {index + 1} · {step.automationAction}</div><Input className="mb-2" value={step.action || ''} onChange={(e) => updateStep(index, 'action', e.target.value)} placeholder="Action" /><Textarea rows="2" value={step.expectedResult || ''} onChange={(e) => updateStep(index, 'expectedResult', e.target.value)} placeholder="Expected result" /><label><span className="label">Test Data</span><Input value={step.testData || ''} onChange={(event) => updateStep(index, 'testData', event.target.value)} placeholder="Ví dụ: Tài khoản hợp lệ hoặc N/A" /></label><div className="mt-2 grid gap-2 sm:grid-cols-2"><label><span className="label">Automation action</span><Select value={step.automationAction || 'manual'} onChange={(e) => updateStep(index, 'automationAction', e.target.value)}>{['manual', 'goto', 'click', 'fill', 'select', 'check', 'uncheck', 'press', 'assertText', 'assertVisible', 'assertUrl', 'assertCount', 'waitForResponse'].map((action) => <option key={action}>{action}</option>)}</Select></label><label><span className="label">Giá trị / đường dẫn</span><Input value={step.value || ''} onChange={(e) => updateStep(index, 'value', e.target.value)} placeholder={step.automationAction === 'assertCount' ? 'Ví dụ: 5 (số dòng mong đợi)' : 'Ví dụ: /login hoặc giá trị kiểm thử'} /></label><label><span className="label">Kiểu locator</span><Select value={step.locator?.strategy || 'css'} onChange={(e) => updateStep(index, 'locator', { ...(step.locator || {}), strategy: e.target.value })}><option value="css">CSS</option><option value="testId">Test ID</option><option value="text">Text</option><option value="role">Role</option></Select></label><label><span className="label">Locator</span><Input value={step.locator?.value || step.locator?.selector || step.locator?.testId || step.locator?.text || step.locator?.role || ''} onChange={(e) => updateStep(index, 'locator', { strategy: step.locator?.strategy || 'css', value: e.target.value, ...(step.locator?.strategy === 'role' ? { role: e.target.value, name: step.locator?.name || '' } : {}) })} placeholder="#login hoặc test-id" /></label>{step.locator?.strategy === 'role' && <label><span className="label">Tên role</span><Input value={step.locator?.name || ''} onChange={(e) => updateStep(index, 'locator', { ...step.locator, name: e.target.value })} /></label>}</div></div>)}</div></div><div className="flex justify-end gap-2 border-t pt-4"><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Hủy</Button><Button disabled={busy}>Lưu thay đổi</Button></div></form></Dialog>
}
function ReviewDialog({ open, onOpenChange, testCase, reviewers, onSubmit, busy, currentUserId }) {
  const [selected, setSelected] = useState(null)
  const [note, setNote] = useState('')
  const isCreator = Boolean(currentUserId && idOf(testCase.createdBy) === currentUserId)
  const onlyReviewerIsCreator = isCreator && reviewers.length === 1 && idOf(reviewers[0]) === currentUserId
  const reviewer = selected ?? (onlyReviewerIsCreator ? currentUserId : '')
  const selfReview = isCreator && reviewer === currentUserId
  const submit = async (event) => {
    event.preventDefault()
    if (!reviewer || note.trim().length < 10) return
    try {
      await onSubmit(testCase._id, { reviewer, reviewNote: note.trim() })
      onOpenChange(false)
    } catch {
      // The submission action displays the server error. Keep the form open.
    }
  }
  return <Dialog open={open} onOpenChange={onOpenChange} title="Gửi duyệt Test Case" description={testCase.title} className={currentUserId ? "document-workflow-dialog" : undefined}>
    <form onSubmit={submit} className="space-y-4">
      {reviewers.length === 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">Danh sách người duyệt đang trống. Kiểm tra thành viên của project.</p>}
      <label><span className="label">Người duyệt</span>
        <Select required value={reviewer} onChange={(event) => setSelected(event.target.value)}>
          <option value="">Chọn người duyệt</option>
          {reviewers.map((item) => <option key={item._id} value={item._id}>{item.fullName || item.email} · {item.projectRole || 'QA'}{idOf(item) === currentUserId ? ' (Bạn)' : ''}</option>)}
        </Select>
      </label>
      {selfReview && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">Nếu project đủ điều kiện tự duyệt, yêu cầu sẽ xuất hiện trong Approval Inbox, mục Cần tôi xử lý.</p>}
      <label><span className="label">{selfReview ? 'Lý do tự duyệt (tối thiểu 10 ký tự)' : 'Ghi chú cho người duyệt'}</span>
        <Textarea required rows="4" value={note} onChange={(event) => setNote(event.target.value)} placeholder={selfReview ? 'Ví dụ: Tôi là thành viên duy nhất của dự án.' : 'Ghi những điểm người duyệt cần kiểm tra.'} />
      </label>
      <div className="flex justify-end gap-2 border-t pt-4">
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Hủy</Button>
        <Button disabled={busy || !reviewer || note.trim().length < 10}><Send className="h-4 w-4" />Gửi yêu cầu</Button>
      </div>
    </form>
  </Dialog>
}
