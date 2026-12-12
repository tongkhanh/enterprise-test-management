import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ClipboardCheck, GitPullRequest, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { executionApi } from '@/api/client';
import { Badge, Button, Select, Textarea } from '@/components/ui';

const types = ['ProductBug', 'TestScript', 'TestData', 'Environment', 'FlakyTest', 'RequirementMismatch', 'ExpectedBehavior', 'Duplicate'];
const severityLevels = ['Critical', 'Major', 'Minor', 'Trivial'];
export default function ExecutionTriage({ execution, refresh, qaConfirmed }) {
  const [edit, setEdit] = useState(null);
  const stored = execution.triage || {};
  const form = edit || { classification: stored.classification || '', severity: stored.severity || '', rootCause: stored.rootCause || '', solution: stored.solution || '', notes: stored.notes || '' };
  const suggestion = stored.aiSuggestion;
  const update = (field, value) => setEdit({ ...form, [field]: value });
  const analyze = useMutation({ mutationFn: () => executionApi.analyzeExecution(execution._id), onSuccess: () => { refresh(); toast.success('Đã lưu đề xuất AI; chưa phải kết luận QA'); }, onError: (error) => toast.error(error.message) });
  const review = useMutation({ mutationFn: (aiDecision) => executionApi.reviewTriage(execution._id, { ...form, ...(aiDecision ? { aiDecision } : {}) }), onSuccess: () => { setEdit(null); refresh(); toast.success('Đã xác nhận triage'); }, onError: (error) => toast.error(error.message) });
  if (!['Failed', 'Blocked'].includes(execution.result) && !execution.triage) return null;
  const hasProductBug = form.classification === 'ProductBug';
  const fieldLabel = 'mb-2 block text-sm font-semibold';
  return <section aria-label="Root Cause & Triage" className="overflow-hidden rounded-2xl border border-indigo-200 bg-indigo-50/75 shadow-sm dark:border-indigo-900 dark:bg-slate-950/50">
    <header className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-slate-950 via-indigo-950 to-violet-800 px-4 py-4 text-white sm:px-5">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/10 text-indigo-200"><GitPullRequest aria-hidden="true" className="h-5 w-5" /></span>
        <div>
          <h3 className="text-lg font-bold">Root Cause &amp; Triage</h3>
          <p className="mt-0.5 text-sm text-indigo-100">Phân loại lỗi và xác nhận kết luận QA.</p>
        </div>
      </div>
      <Badge tone={stored.reviewedAt ? 'green' : 'amber'} className="text-xs">{stored.reviewedAt ? 'QA đã xác nhận' : 'Chờ triage'}</Badge>
    </header>
    <div className="space-y-4 p-4 sm:p-5">
    <div className="grid gap-3 sm:grid-cols-2">
      <label className={`block min-w-0 rounded-xl border border-indigo-200 bg-indigo-100/80 p-3 text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-100 ${hasProductBug ? '' : 'sm:col-span-2'}`}>
        <span className={fieldLabel}>Phân loại nguyên nhân <span className="text-rose-700 dark:text-rose-300">*</span></span>
        <Select className="border-indigo-200 font-semibold dark:border-indigo-800" aria-label="Phân loại triage" value={form.classification} onChange={(event) => update('classification', event.target.value)}><option value="">Chọn loại nguyên nhân</option>{types.map((type) => <option key={type}>{type}</option>)}</Select>
      </label>
      {hasProductBug && <label className="block min-w-0 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100">
        <span className={fieldLabel}>Severity do QA xác nhận</span>
        <Select className="border-amber-200 font-semibold dark:border-amber-800" value={form.severity} onChange={(event) => update('severity', event.target.value)}>
          <option value="">Chưa xác định</option>
          {severityLevels.map((level) => <option key={level}>{level}</option>)}
        </Select>
      </label>}
    </div>
    <div className="space-y-3 rounded-xl border border-violet-200 bg-violet-100/70 p-3 dark:border-violet-800 dark:bg-violet-950/45">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-violet-950 dark:text-violet-100"><Sparkles aria-hidden="true" className="h-4 w-4 shrink-0" />Hỗ trợ phân tích bằng AI</p>
        <Button variant="outline" size="sm" className="border-violet-300 bg-violet-50 text-violet-900 dark:border-violet-700 dark:bg-violet-950 dark:text-violet-100" disabled={analyze.isPending} onClick={() => analyze.mutate()}>{analyze.isPending ? 'Đang phân tích…' : 'AI gợi ý root cause'}</Button>
      </div>
      {suggestion && <div className="space-y-2 rounded-lg border border-violet-200 bg-violet-50/90 p-3 text-violet-950 dark:border-violet-800 dark:bg-violet-950/65 dark:text-violet-100">
      <strong className="text-sm">Đề xuất AI · {suggestion.status} · Confidence {Math.round(suggestion.confidence * 100)}%</strong>
      <p className="whitespace-pre-wrap text-sm">{suggestion.rootCause || 'Chưa xác định được nguyên nhân.'}</p>
      <p className="text-sm">Hướng xử lý: {suggestion.solution || 'Chưa có đề xuất'}</p>
      <p className="text-sm">
        <strong>Severity AI đề xuất</strong>
        {' · '}{suggestion.severity ? `${suggestion.severity} · ${suggestion.severityReason}` : 'Chưa đủ căn cứ để đề xuất Severity cho lỗi sản phẩm.'}
      </p>
      <p className="text-xs text-violet-800 dark:text-violet-200">Đối chiếu với bằng chứng trước khi chấp nhận. Với kết quả chạy thủ công, AI dựa trên Actual Result và thông tin mô tả của bằng chứng.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!qaConfirmed || review.isPending} onClick={() => review.mutate('Accepted')}>Chấp nhận đề xuất</Button>
        <Button size="sm" variant="outline" onClick={() => setEdit({ ...form, classification: suggestion.classification, severity: suggestion.severity || form.severity, rootCause: suggestion.rootCause, solution: suggestion.solution, aiDecision: 'Edited' })}>Chỉnh sửa đề xuất</Button>
        <Button size="sm" variant="outline" disabled={!qaConfirmed || review.isPending || !form.classification} onClick={() => review.mutate('Rejected')}>Từ chối đề xuất</Button>
      </div>
    </div>}
    </div>
    <div className="grid gap-3 lg:grid-cols-2">
      <label className="block min-w-0 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100">
        <span className={fieldLabel}>Root cause do QA xác nhận</span>
        <Textarea className="border-sky-200 bg-sky-50/60 dark:border-sky-800" aria-label="Root cause QA" value={form.rootCause} onChange={(event) => update('rootCause', event.target.value)} />
      </label>
      <label className="block min-w-0 rounded-xl border border-teal-200 bg-teal-50 p-3 text-teal-950 dark:border-teal-900 dark:bg-teal-950/40 dark:text-teal-100">
        <span className={fieldLabel}>Giải pháp / hướng điều tra</span>
        <Textarea className="border-teal-200 bg-teal-50/60 dark:border-teal-800" aria-label="Giải pháp QA" value={form.solution} onChange={(event) => update('solution', event.target.value)} />
      </label>
    </div>
    <label className="block">
      <span className={fieldLabel}>Ghi chú triage</span>
      <Textarea rows={2} className="min-h-16 border-indigo-200 bg-indigo-50/60 dark:border-indigo-900" value={form.notes} onChange={(event) => update('notes', event.target.value)} />
    </label>
    </div>
    <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-indigo-200 bg-indigo-100/80 px-4 py-3 sm:px-5 dark:border-indigo-900 dark:bg-indigo-950/50">
      {!qaConfirmed && <p className="mr-auto rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-950 dark:bg-amber-950/65 dark:text-amber-100">Lưu xác nhận verdict QA trước khi chốt triage.</p>}
      <Button disabled={!qaConfirmed || !form.classification || review.isPending} onClick={() => review.mutate(form.aiDecision)}>
        <ClipboardCheck aria-hidden="true" className="h-4 w-4" />{review.isPending ? 'Đang xác nhận…' : 'Xác nhận triage'}
      </Button>
    </footer>
  </section>;
}
