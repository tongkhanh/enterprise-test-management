const levels = new Set(['Critical', 'Major', 'Minor', 'Trivial']);

const severityGuidance = `Chỉ gợi ý Severity cho ProductBug có bằng chứng về ảnh hưởng thực tế. Không suy ra Severity từ Priority, trạng thái Fail hoặc tên tệp.
Critical: chức năng thiết yếu bị chặn trên diện rộng và không có cách thay thế, hoặc có hậu quả nghiêm trọng như mất dữ liệu đã quan sát.
Major: chức năng quan trọng bị suy giảm đáng kể với phạm vi giới hạn hoặc có cách thay thế.
Minor: ảnh hưởng chức năng nhỏ, vẫn hoàn thành được luồng chính.
Trivial: lỗi hiển thị hoặc câu chữ, không ảnh hưởng chức năng.
Nếu thiếu bằng chứng hoặc không phải ProductBug, trả severity và severityReason rỗng. Nếu đủ, severityReason giải thích ngắn gọn ảnh hưởng quan sát được.`;

function suggestedSeverity(classification, { severity, severityReason }) {
  const reason = typeof severityReason === 'string' ? severityReason.trim().slice(0, 1000) : '';
  return classification === 'ProductBug' && levels.has(severity) && reason
    ? { severity, severityReason: reason }
    : { severity: '', severityReason: '' };
}

module.exports = { levels, severityGuidance, suggestedSeverity };
