import { Badge } from '@/components/ui'
import { scriptMatchesCase, scriptMatchesEnvironment } from './scriptSelection'

function executionCondition(script, targetUrl) {
  if (!script) return { ready: false, reason: 'Chưa có script.', action: 'Chọn Environment và Test Case, sau đó bấm “Sinh và kiểm tra”.' }
  if (script.archivedAt) return { ready: false, reason: 'Script đã lưu trữ.', action: 'Khôi phục script trong thư viện và kiểm tra lại.' }
  if (!['Approved', 'Active'].includes(script.testCase?.status)) return { ready: false, reason: 'Test Case chưa được duyệt hoặc không còn hoạt động.', action: 'Nhờ QA Manager duyệt hoặc kích hoạt Test Case, sau đó kiểm tra lại script.' }
  if (!scriptMatchesCase(script, script.testCase)) return { ready: false, reason: 'Test Case đã thay đổi sau khi sinh script.', action: 'Chọn case và bấm “Sinh và kiểm tra” để tạo revision mới; kiểm tra và gửi QA Manager duyệt.' }
  if (script.scenarioIssues?.length) return { ready: false, reason: script.scenarioIssues[0].message, action: 'Mở script, bổ sung thao tác và kiểm tra kết quả mong đợi theo Test Case; bấm “Lưu & Validate”, rồi gửi QA Manager duyệt lại. Nếu chưa biết sửa code, bổ sung bước, locator và kết quả mong đợi trong Test Case rồi sinh lại script.' }
  const error = script.validation?.find((issue) => issue.level === 'error')
  if (error) return { ready: false, reason: error.message, action: 'Mở script và sửa lỗi được liệt kê, bấm “Lưu & Validate”, rồi gửi QA Manager duyệt.' }
  if (script.status !== 'Approved') return { ready: false, reason: script.status === 'Validated' ? 'Đã Validate, đang chờ phê duyệt.' : 'Script chưa được duyệt.', action: script.status === 'Validated' ? 'QA Manager đối chiếu kịch bản và duyệt script trước khi chạy.' : 'Mở script, bấm “Lưu & Validate”; khi hợp lệ, gửi QA Manager duyệt.' }
  if (targetUrl !== undefined && !scriptMatchesEnvironment(script, targetUrl)) return { ready: false, reason: 'Environment chưa được chọn hoặc khác nơi sinh script.', action: 'Chọn Environment Ready đúng với URL sinh script; nếu đổi URL, sinh và duyệt script mới.' }
  return { ready: true, reason: 'Đạt kiểm tra kịch bản hiện tại.', action: 'Chọn case, chuyển sang “Chạy & kết quả” và chọn Environment Ready phù hợp để chạy.' }
}

export default function ScriptStatus({ script, targetUrl, compact = false }) {
  const condition = executionCondition(script, targetUrl)
  const approval = { Approved: 'Đã duyệt', Validated: 'Chờ duyệt', Rejected: 'Bị từ chối', Generated: 'Chưa duyệt' }[script?.status] || 'Chưa duyệt'
  if (compact) return script?.validation?.some(({ level }) => level === 'error') ? (
    <Badge tone={script.status === 'Approved' ? 'green' : 'amber'}>{approval}</Badge>
  ) : (
    <details className={`rounded-lg border px-3 py-2 text-sm ${condition.ready ? 'border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100' : 'border-indigo-200 bg-indigo-100/80 text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-100'}`}>
      <summary className="cursor-pointer font-medium">
        {condition.ready ? 'Sẵn sàng chạy' : script?.status === 'Approved' ? 'Đã duyệt · ' + condition.reason : condition.reason}
      </summary>
      <p className="mt-1 text-xs">{condition.action}</p>
    </details>
  )
  return <div className="space-y-2 text-xs">
    <div><span className="mr-1 text-slate-500">Phê duyệt:</span><Badge tone={script?.status === 'Approved' ? 'green' : 'slate'}>{approval}</Badge></div>
    <div><span className="mr-1 text-slate-500">Điều kiện chạy:</span><Badge tone={condition.ready ? 'green' : 'amber'}>{condition.ready ? 'Đủ' : 'Chưa đủ'}</Badge></div>
    <details className="text-slate-600 dark:text-slate-300"><summary className="cursor-pointer font-semibold text-violet-600">{condition.ready ? 'Cách chạy' : 'Vì sao? Cần làm gì?'}</summary><p className="mt-2">{condition.reason}</p><p className="mt-2">{condition.action}</p></details>
  </div>
}
