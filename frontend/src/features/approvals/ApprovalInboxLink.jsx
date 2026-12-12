import { Link } from 'react-router-dom'
import { Button } from '@/components/ui'

export function isApprovalPending(item) {
  return Boolean(item?.approvalRequest?.version && item.approvalRequest.version === item.updatedAt)
}

export function ApprovalInboxLink() {
  return <Button asChild size="sm" variant="outline"><Link to="/approvals">Chờ duyệt · Approval Inbox</Link></Button>
}
