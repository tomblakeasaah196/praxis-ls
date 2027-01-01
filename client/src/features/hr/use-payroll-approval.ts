/**
 * Whose answer a submitted payroll waits for. Its buttons and the sentence under
 * them read the same one, so they never disagree about whose turn it is.
 */
import type { PendingApproval } from "@/lib/approval-state";
import type { PayrollRunDetail } from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";

/**
 * On a chain the answer goes to the step that waits, and the server keeps the
 * direct way shut meanwhile. With none, the right alone decides, as on the server.
 */
export function usePayrollApproval(run?: Pick<PayrollRunDetail, "status" | "approval"> | null): PendingApproval | null {
  const can = useCan("MOD-17");
  if (!run || run.status !== "SUBMITTED") return null;
  const asked = run.approval ?? null;
  if (asked && !asked.on_record) return asked;
  return { approval_task_id: asked?.approval_task_id ?? "", on_record: true, waits_for: asked?.waits_for ?? null, may_decide: can("approve"), can_override: false };
}
