/**
 * Where a draft stands with its approval chain, in the same words on every
 * document that has one: a quotation, a transit order, a delivery note.
 */
import type { Tone } from "@/components/ui/pill";
import { tr } from "@/lib/i18n";

/** Null on a draft nobody has sent for approval yet. */
export type ApprovalState = "PENDING" | "APPROVED" | "REJECTED";

const LABEL: Record<ApprovalState, string> = {
  PENDING: "Awaiting Approval",
  APPROVED: "Approved",
  REJECTED: "Not Approved",
};
const TONE: Record<ApprovalState, Tone> = { PENDING: "warn", APPROVED: "ok", REJECTED: "bad" };

export const approvalLabel = (s: ApprovalState) => tr(LABEL[s] || s);
export const approvalTone = (s: ApprovalState): Tone => TONE[s] || "mute";
