import { isApprovalPending } from "@/features/approvals/ApprovalInboxLink";
import { toast } from "sonner";

export function isReadyForBaseline(item) {
  return !isApprovalPending(item) && item.status !== "Baselined" && item.status !== "Retired" && item.quality?.canApprove === true;
}

export function showRequirementBaselineResult({ results, summary }) {
  const title = `Đã gửi duyệt ${summary.succeeded}/${summary.requested} yêu cầu.`;
  if (!summary.failed) {
    toast.success(title);
    return;
  }

  const failures = new Map();
  for (const { success, reason, requirementId } of results) {
    if (success) continue;
    const group = failures.get(reason) || { count: 0, codes: [] };
    group.count += 1;
    if (requirementId) group.codes.push(requirementId);
    failures.set(reason, group);
  }
  const description = [...failures].map(([reason, { count, codes }]) => {
    const affected = codes.length > 0 && codes.length === count && count <= 3
      ? codes.join(", ")
      : `${count} yêu cầu`;
    return `${affected} — ${reason}`;
  }).join("\n");
  const options = { description, duration: 15000 };
  if (summary.succeeded) toast.warning(title, options);
  else toast.error(title, options);
}
