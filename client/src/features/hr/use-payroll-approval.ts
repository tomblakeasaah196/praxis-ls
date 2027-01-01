/**
 * Whose answer a submitted payroll waits for. Its buttons and the sentence under
 * them read the same one, so they never disagree about whose turn it is.
 */
import type { PendingApproval } from "@/lib/approval-state";
import type { PayrollRunDetail } from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";

/**
 * The server says who may answer: the step that waits, or with no chain whoever
 * may approve payroll and did not submit this one (the CEO apart). A payroll that
 * was submitted before its approvals were listed goes by the right alone.
 */
export function usePayrollApproval(run?: Pick<PayrollRunDetail, "status" | "approval"> | null): PendingApproval | null {
  const can = useCan("MOD-17");
  if (!run || run.status !== "SUBMITTED") return null;
  return run.approval ?? { approval_task_id: "", on_record: true, waits_for: null, may_decide: can("approve"), can_override: false };
}
