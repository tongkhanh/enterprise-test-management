import { useMutation } from '@tanstack/react-query'
import { api } from '@/api/client'
import { Button } from '@/components/ui'

const labels = {
  MissingAction: 'Thiếu thao tác',
  MissingAssertion: 'Thiếu kiểm tra kết quả',
  Unclear: 'Chưa rõ',
}

export default function ScriptCoverageReview({ revision, code, dirty }) {
  const inputs = [...new Set(String(code || '').match(/CODEGEN_INPUT_\d+/g) || [])]
  const review = useMutation({
    mutationFn: () => api.post(`/automation-scripts/${revision}/review-coverage`, {}).then(response => response.data.data),
  })
  return <section aria-label="Rà soát Test Case" className="mt-3 rounded-lg border p-3 text-sm">
    {inputs.length > 0 && <p className="mb-2 text-slate-600 dark:text-slate-300">
      Trước khi chạy thử, tạo các secret trong môi trường đã chọn hoặc đổi tham chiếu sang secret có sẵn: {inputs.join(', ')}.
    </p>}
    <Button size="sm" variant="outline" disabled={dirty || review.isPending} onClick={() => review.mutate()}>
      {review.isPending ? 'Đang rà soát…' : 'AI rà soát theo Test Case'}
    </Button>
    {dirty && <p className="mt-2 text-slate-500">Lưu revision trước khi rà soát lại.</p>}
    {review.isError && !dirty && <p role="alert" className="mt-2 text-rose-700">{review.error.message}</p>}
    {review.data && !dirty && <div className="mt-2 max-h-36 overflow-auto">
      {review.data.findings.length
        ? <ul className="space-y-1">{review.data.findings.map(({ stepNumber, kind, detail }, index) =>
          <li key={index}><strong>Bước {stepNumber} · {labels[kind]}</strong> {detail}</li>)}</ul>
        : <p>AI chưa phát hiện bước hoặc kiểm tra kết quả còn thiếu.</p>}
    </div>}
  </section>
}
