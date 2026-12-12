import { useId, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Bot, ChevronDown, CircleCheck, ClipboardCheck, Code2, ListChecks, LoaderCircle, Sparkles } from 'lucide-react'
import { api, testCaseApi } from '@/api/client'
import { Badge, Button } from '@/components/ui'

const findingTypes = {
  MissingAction: {
    label: 'Thao tác cần xem',
    color: 'border-amber-200 bg-amber-100 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100',
    guidance: 'Đối chiếu thao tác đề xuất với Test Case trước khi bổ sung vào script.',
  },
  MissingAssertion: {
    label: 'Gợi ý xác nhận kết quả',
    color: 'border-violet-200 bg-violet-100 text-violet-950 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-100',
    guidance: 'Chọn assertion khớp với kết quả mong đợi của bước.',
  },
  Unclear: {
    label: 'Cần đối chiếu',
    color: 'border-sky-200 bg-sky-100 text-sky-950 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100',
    guidance: 'Đối chiếu thao tác và kết quả mong đợi với script.',
  },
}

function StepReview({ number, step, findings, expanded, onToggle, loadingStep }) {
  const contentId = useId()
  const kinds = [...new Set(findings.map(({ kind }) => kind))]

  return <article className={`overflow-hidden rounded-xl border ${expanded ? 'border-violet-300 bg-indigo-50/40 dark:border-violet-700 dark:bg-slate-900' : 'border-indigo-200 bg-indigo-50/70 dark:border-indigo-900 dark:bg-slate-900'}`}>
    <button type="button" aria-expanded={expanded} aria-controls={contentId} onClick={onToggle}
      className={`flex w-full items-start gap-3 px-4 py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-600 ${expanded ? 'bg-violet-100/80 hover:bg-violet-100 dark:bg-violet-950/85 dark:hover:bg-violet-900' : 'hover:bg-indigo-100 dark:hover:bg-indigo-950'}`}>
      <span className={`shrink-0 rounded-lg px-2 py-1 text-xs font-bold ${expanded ? 'bg-violet-700 text-white dark:bg-violet-400 dark:text-slate-950' : 'bg-indigo-200 text-indigo-950 dark:bg-indigo-900 dark:text-indigo-100'}`}>Bước {number}</span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-bold leading-5 text-indigo-950 dark:text-indigo-50">{step?.action || (loadingStep ? 'Đang tải bước kiểm thử…' : `${findings.length} gợi ý AI`)}</span>
        <span className="mt-1.5 flex flex-wrap gap-1">{kinds.map((kind) => <Badge key={kind} className={`border ${findingTypes[kind].color}`}>{findingTypes[kind].label}</Badge>)}</span>
      </span>
      <ChevronDown aria-hidden="true" className={`mt-1 h-4 w-4 shrink-0 text-violet-800 dark:text-violet-200 ${expanded ? 'rotate-180' : ''}`} />
    </button>
    <div id={contentId} hidden={!expanded} className="border-t border-violet-200 p-3 dark:border-violet-900 sm:p-4">
      <ul className="space-y-3">
        {findings.map(({ kind, detail, observed, placement, suggestion }, index) => {
          const { label, guidance } = findingTypes[kind]
          return <li key={index} className="space-y-3">
            {findings.length > 1 && <h4 className="text-xs font-semibold text-violet-700 dark:text-violet-300">{label}</h4>}
            <dl className="grid gap-2 sm:grid-cols-2">
              <div className="min-w-0 rounded-lg border border-sky-200 bg-sky-100/70 px-3 py-2.5 text-sky-950 dark:border-sky-900 dark:bg-sky-950/60 dark:text-sky-100">
                <dt className="flex items-center gap-2 text-sm font-bold"><Code2 aria-hidden="true" className="h-4 w-4" />AI ghi nhận trong script</dt>
                <dd className="mt-1 whitespace-pre-wrap break-words text-sm">{observed || 'AI chưa nêu thao tác tương ứng.'}</dd>
              </div>
              <div className="min-w-0 rounded-lg border border-emerald-200 bg-emerald-100/65 px-3 py-2.5 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-100">
                <dt className="flex items-center gap-2 text-sm font-bold"><ListChecks aria-hidden="true" className="h-4 w-4" />Test Case mong đợi</dt>
                <dd className="mt-1 whitespace-pre-wrap break-words text-sm">{step?.expectedResult || (loadingStep ? 'Đang tải…' : 'Chưa có thông tin để hiển thị.')}</dd>
              </div>
            </dl>
            <div className="rounded-lg border border-violet-300 border-l-4 border-l-violet-600 bg-violet-100/85 px-3 py-3 text-violet-950 dark:border-violet-800 dark:border-l-violet-400 dark:bg-violet-950/65 dark:text-violet-100">
              <h4 className="flex items-center gap-2 text-sm font-bold"><Sparkles aria-hidden="true" className="h-4 w-4" />AI đề xuất</h4>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed font-medium">{suggestion || guidance}</p>
              {detail && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-600 dark:text-slate-300">{detail}</p>}
              {placement && <p className="mt-2 whitespace-pre-wrap break-words rounded-md bg-violet-200/65 px-2.5 py-1.5 text-xs text-violet-950 dark:bg-violet-900 dark:text-violet-100"><strong>Vị trí bổ sung</strong> · {placement}</p>}
            </div>
          </li>
        })}
      </ul>
    </div>
  </article>
}

export default function ScriptCoverageReview({ revision, dirty, testCase, testCaseId }) {
  const [expandedStep, setExpandedStep] = useState(null)
  const review = useMutation({
    mutationFn: () => api.post(`/automation-scripts/${revision}/review-coverage`, {}).then((response) => response.data.data),
    onSuccess: ({ findings }) => setExpandedStep(findings.length ? Math.min(...findings.map(({ stepNumber }) => stepNumber)) : null),
  })
  const linkedCase = useQuery({
    queryKey: ['test-case-coverage-context', testCaseId],
    queryFn: () => testCaseApi.get(testCaseId),
    enabled: Boolean(testCaseId && review.data && !dirty && !Array.isArray(testCase?.testSteps)),
    retry: false,
  })
  const context = linkedCase.data || testCase
  const findings = review.data?.findings || []
  const groups = new Map()
  for (const finding of findings) {
    if (!groups.has(finding.stepNumber)) groups.set(finding.stepNumber, [])
    groups.get(finding.stepNumber).push(finding)
  }
  const stepNumbers = [...groups.keys()].sort((a, b) => a - b)

  return <section aria-label="Rà soát Test Case" className="min-w-0 overflow-hidden rounded-2xl border border-indigo-200 bg-indigo-50/60 text-indigo-950 dark:border-indigo-800 dark:bg-slate-950 dark:text-indigo-100">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-violet-300 bg-gradient-to-r from-indigo-100 via-violet-100 to-sky-100 px-4 py-4 dark:border-violet-900 dark:from-indigo-950 dark:via-violet-950 dark:to-slate-900 sm:px-5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="flex items-center gap-2 text-lg font-bold"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-violet-700 text-white dark:bg-violet-400 dark:text-slate-950"><Bot aria-hidden="true" className="h-5 w-5" /></span>Gợi ý theo Test Case</h3>
          <Badge className="border border-violet-300 bg-violet-200 text-violet-950 dark:border-violet-700 dark:bg-violet-900 dark:text-violet-100">Không chặn Validate</Badge>
        </div>
        {context?.title && <p className="mt-2 flex flex-wrap items-center gap-2 break-words text-sm font-semibold text-indigo-950 dark:text-indigo-100">
          {context.testCaseId && <Badge className="bg-indigo-200 text-indigo-950 dark:bg-indigo-800 dark:text-indigo-100">{context.testCaseId}</Badge>}{context.title}
        </p>}
      </div>
      <Button disabled={dirty || review.isPending} onClick={() => review.mutate()}>
        {review.isPending ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <ClipboardCheck aria-hidden="true" className="h-4 w-4" />}
        {review.isPending ? 'Đang rà soát…' : review.data ? 'Rà soát lại' : 'Bắt đầu rà soát'}
      </Button>
    </header>
    <div className="space-y-3 p-3 sm:p-4">
      {dirty && <p role="status" className="rounded-lg border border-amber-200 bg-amber-100 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">Bấm <strong>Lưu &amp; Validate</strong> để rà soát bản vừa sửa.</p>}
      {!dirty && review.isPending && <p role="status" className="p-2 text-sm text-slate-700 dark:text-slate-300">Đang đối chiếu mã đã lưu với Test Case…</p>}
      {!dirty && review.isError && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-950 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100">
        <p className="font-semibold">Chưa tải được gợi ý AI</p>
        <p className="mt-1 break-words text-slate-600 dark:text-slate-300">{review.error.message}</p>
      </div>}
      {!dirty && review.isIdle && <p className="p-2 text-sm text-slate-600 dark:text-slate-300">Rà soát mã đã lưu để xem gợi ý cho từng bước.</p>}
      {!dirty && review.isSuccess && (stepNumbers.length ? <>
        <h4 className="flex flex-wrap items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-100 px-3 py-2 text-sm font-bold dark:border-indigo-900 dark:bg-indigo-950">
          <Sparkles aria-hidden="true" className="h-4 w-4 text-violet-700 dark:text-violet-200" />{findings.length} gợi ý AI <span className="font-medium text-indigo-800 dark:text-indigo-200">· {stepNumbers.length} bước</span>
        </h4>
        {linkedCase.isError && <p className="px-1 text-sm text-slate-600 dark:text-slate-300">Chưa tải được nội dung Test Case.</p>}
        <div className="space-y-2">
          {stepNumbers.map((number) => <StepReview key={number} number={number}
            step={context?.testSteps?.find(({ stepNumber }) => Number(stepNumber) === number)}
            findings={groups.get(number)} expanded={expandedStep === number}
            onToggle={() => setExpandedStep(expandedStep === number ? null : number)} loadingStep={linkedCase.isFetching} />)}
        </div>
      </> : <p role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-100/70 p-3 text-sm font-semibold text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
        <CircleCheck aria-hidden="true" className="h-4 w-4" />AI chưa có gợi ý bổ sung
      </p>)}
    </div>
  </section>
}
