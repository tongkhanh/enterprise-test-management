const { AppError } = require('../utils/http');

const inboxManagerRoles = new Set(['Owner', 'QA_Manager']);

const approvalRequestFields = {
  by: { type: require('mongoose').Schema.Types.ObjectId, ref: 'User' },
  at: Date,
  version: Date,
};

function assertApprovalVersion(body, item) {
  if (!body.approvalVersion) {
    if (item.approvalRequest?.version && item.approvalRequest.version.getTime() === item.updatedAt?.getTime()) {
      throw new AppError('Mở yêu cầu trong Approval Inbox để quyết định.', 409);
    }
    return;
  }
  const expected = new Date(body.approvalVersion).getTime();
  if (item.updatedAt?.getTime() !== expected ||
      (item.approvalRequest?.version && item.approvalRequest.version.getTime() !== expected)) {
    throw new AppError('Nội dung đã thay đổi sau khi gửi duyệt. Hãy gửi lại phiên bản hiện tại.', 409);
  }
}

function assertInboxManager(body, role) {
  if (body.approvalVersion && !inboxManagerRoles.has(role)) {
    throw new AppError('Bạn không có quyền duyệt yêu cầu này.', 403);
  }
}

module.exports = { approvalRequestFields, assertApprovalVersion, assertInboxManager, inboxManagerRoles };
