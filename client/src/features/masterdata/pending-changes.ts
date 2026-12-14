/** Who may decide a row of the 360's Pending Approval card (D1, audit A-04). */
import type { PendingChange } from "@/lib/masterdata-api";

/** On a chain, the step's role or person; with none, the approve grant. Never the requester, the CEO excepted. */
export function mayDecide(c: PendingChange, approveGrant: boolean): boolean {
  if (c.mine && !c.can_override) return false;
  return c.via_chain ? c.chain_decides === true : approveGrant;
}

