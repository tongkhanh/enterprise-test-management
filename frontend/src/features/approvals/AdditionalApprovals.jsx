import { runApprovalItems } from '@/features/e2e/approvalBatch'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { approvalInboxApi, automationLabApi, bugApi, e2eApi, executionApi } from '@/api/client'
import { Badge, Button, Card, Dialog, Textarea } from '@/components/ui'

const labels = {
  script: 'Test Script',
  requirement: 'Requirement',
  useCase: 'Use Case',
  bug: 'Bug',
  report: 'Test Report',
}
const statuses = { Pending: 'Chờ duyệt', Approved: 'Đã duyệt', Rejected: 'Đã từ chối', Cancelled: 'Yêu cầu hết hiệu lực' }
const detailLabels = {
  code: 'Mã nguồn', engine: 'Công cụ', revision: 'Revision', runtimeUrl: 'Môi trường',
  severity: 'Severity', priority: 'Priority', environment: 'Môi trường', steps: 'Các bước',
  expected: 'Kết quả mong đợi', actual: 'Kết quả thực tế', evidence: 'Evidence',
  metrics: 'Số liệu', scope: 'Phạm vi', risks: 'Rủi ro', recommendations: 'Khuyến nghị', release: 'Phát hành',
  coverage: 'Coverage', defects: 'Defect', highlights: 'Điểm nổi bật',
  acceptanceCriteria: 'Tiêu chí chấp nhận', businessRules: 'Quy tắc nghiệp vụ', objective: 'Mục tiêu',
}
const decide = {
  script: (id, body) => automationLabApi.reviewScript(id, { ...body, status: body.decision }),
  requirement: (id, body) => e2eApi.decideRequirement(id, { ...body, decision: body.decision === 'Approved' ? 'Baselined' : body.decision }),
  useCase: e2eApi.decideUseCase,
  bug: bugApi.decide,
  report: executionApi.decideReport,
}

export default function AdditionalApprovals({ scope, status, search, query }) {
  const [dialog, setDialog] = useState(null)
  const [note, setNote] = useState('')
  const [selected, setSelected] = useState([])
  const client = useQueryClient()
  const mutation = useMutation({
    mutationFn: async () => {
      const submit = (item) => decide[item.type](item._id, {
        decision: dialog.decision, reviewNote: note.trim(), approvalVersion: item.version,
      })
      if (dialog.items.length === 1) {
        await submit(dialog.items[0])
        return
      }
      const byId = new Map(dialog.items.map(item => [item._id, item]))
      return runApprovalItems([...byId.keys()], id => submit(byId.get(id)))
    },
    onSuccess: async (batch) => {
      if (batch?.summary.failed) {
        toast.warning(`Đã xử lý ${batch.summary.succeeded}/${batch.summary.requested} mục`, {
          description: batch.results.find(item => !item.success)?.error,
        })
      } else toast.success('Đã lưu quyết định phê duyệt')
      setDialog(null)
      setSelected([])
      await client.invalidateQueries()
    },
    onError: (error) => { toast.error(error.message); query.refetch() },
  })
  const keyword = search.trim().toLocaleLowerCase('vi')
  const items = (query.data || []).filter((item) =>
    (status === 'All' || item.status === status) &&
    (scope === 'Related' || (scope === 'Action' ? item.canDecide : item.submitted)) &&
    (!keyword || [item.title, item.description, labels[item.type], item.workflowContext.project.name].some(text => String(text || '').toLocaleLowerCase('vi').includes(keyword))))
  const selectedItems = items.filter(item => item.canDecide && selected.includes(item._id))
  const begin = (items, decision) => { setNote(''); setDialog({ items, decision }) }
  const minimum = dialog?.decision === 'Rejected' ? 1 : dialog?.items.some(item => item.requiresReason) ? 10 : 0

  return <div className="space-y-3">
    {query.isError && <Card className="p-4 text-rose-700">Không thể tải yêu cầu phê duyệt. <Button size="sm" variant="outline" onClick={() => query.refetch()}>Tải lại</Button></Card>}
    {selectedItems.length > 0 && <div className="flex items-center gap-2">
      <span className="text-sm">Đã chọn {selectedItems.length} mục</span>
      <Button size="sm" onClick={() => begin(selectedItems, 'Approved')}>Duyệt đã chọn</Button>
    </div>}
    {items.map(item => <Card key={item.type + ':' + item._id} className="space-y-3 p-5">
      <div className="flex flex-wrap items-center gap-2">{item.canDecide && ['script', 'requirement', 'useCase'].includes(item.type) && <input
        type="checkbox" aria-label={`Chọn ${item.title}`} checked={selected.includes(item._id)}
        onChange={() => setSelected(current => current.includes(item._id) ? current.filter(id => id !== item._id) : [...current, item._id])}
      />}<Badge tone="violet">{labels[item.type]}</Badge><Badge tone={item.status === 'Pending' ? 'amber' : 'slate'}>{statuses[item.status]}</Badge><span className="text-xs text-slate-500">{item.workflowContext.project.name}</span></div>
      <h3 className="text-lg font-bold">{item.title}</h3>
      {item.description && <p className="whitespace-pre-wrap text-sm">{item.description}</p>}
      {item.jiraRequested && item.status === 'Pending' && <p className="text-sm text-amber-700">Bug sẽ được đồng bộ Jira sau khi duyệt.</p>}
      <details className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-900">
        <summary className="cursor-pointer font-semibold">Xem nội dung</summary>
        {Object.entries(item.details).filter(([, value]) => value && (!Array.isArray(value) || value.length)).map(([key, value]) => <div key={key} className="mt-3">
          <p className="font-semibold">{detailLabels[key]}</p>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs">{typeof value === 'object' ? JSON.stringify(value, null, 2) : value}</pre>
        </div>)}
      </details>
      {item.reviewNote && <p className="text-sm">Nhận xét của người duyệt: {item.reviewNote}</p>}
      {item.canDecide && <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => begin([item], 'Rejected')}>Từ chối</Button>
        <Button size="sm" onClick={() => begin([item], 'Approved')}>{item.type === 'requirement' ? 'Baseline' : 'Duyệt'}</Button>
      </div>}
    </Card>)}
    <Dialog open={Boolean(dialog)} onOpenChange={open => { if (!open && !mutation.isPending) setDialog(null) }} title={dialog?.decision === 'Rejected' ? 'Từ chối yêu cầu' : 'Xác nhận duyệt'} description={dialog?.items.length === 1 ? dialog.items[0].title : dialog ? `${dialog.items.length} mục đã chọn` : ''}>
      <label className="block text-sm">Nhận xét {minimum > 0 && '(bắt buộc)'}
        <Textarea className="mt-2" rows={4} maxLength={2000} value={note} onChange={event => setNote(event.target.value)} />
      </label>
      {minimum === 10 && <p className="mt-2 text-sm text-amber-700">Ngoại lệ tự duyệt cần lý do tối thiểu 10 ký tự.</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" disabled={mutation.isPending} onClick={() => setDialog(null)}>Hủy</Button>
        <Button disabled={!dialog || mutation.isPending || note.trim().length < minimum} onClick={() => mutation.mutate()}>Xác nhận</Button>
      </div>
    </Dialog>
  </div>
}

export function useAdditionalApprovals(userId) {
  return useQuery({ queryKey: ['additional-approvals', userId], queryFn: approvalInboxApi.list, enabled: Boolean(userId) })
}
