/** Who may decide a row of the 360's Pending Approval card (D1, audit A-04). */
import type { PendingChange } from "@/lib/masterdata-api";

/** On a chain, the step's role or person; with none, the approve grant. Never the requester, the CEO excepted. */
export function mayDecide(c: PendingChange, approveGrant: boolean): boolean {
  if (c.mine && !c.can_override) return false;
  return c.via_chain ? c.chain_decides === true : approveGrant;
}


/**
 * Did a save wait on the approval chain rather than apply (A-02, F-04)? The
 * edit answers `pending_changes`, a lifecycle action `pending: true`.
 */
export function sentForApproval(result: unknown): boolean {
  if (!result || typeof result !== "object") return false;
  const r = result as { pending?: unknown; pending_change?: unknown; pending_changes?: unknown };
  return r.pending === true || !!r.pending_change || (Array.isArray(r.pending_changes) && r.pending_changes.length > 0);
}
