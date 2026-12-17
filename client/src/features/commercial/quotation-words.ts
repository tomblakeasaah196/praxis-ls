/**
 * The words the quotation screens share (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md
 * §3.4): status labels, where a draft stands with its approval, and the two
 * languages (never both, LNG-01). §5 of the frontend guide forbids a raw code
 * on screen: a declined quotation reads "Declined", never REJECTED.
 */
import type { QuotationApprovalState, QuotationLanguage } from "@shared";
import { tr } from "@/lib/i18n";
import type { Tone } from "@/components/ui/pill";

/** §3.4 "Statuses": the proposal's IN_REVIEW is not carried over. */
const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  SENT: "Sent",
  ACCEPTED: "Accepted",
  REJECTED: "Declined",
  EXPIRED: "Expired",
  CONVERTED: "Invoiced",
};
const STATUS_TONE: Record<string, Tone> = {
  DRAFT: "mute",
  SENT: "blue",
  ACCEPTED: "ok",
  REJECTED: "bad",
  EXPIRED: "warn",
  CONVERTED: "ok",
};
export const statusLabel = (s: string | null | undefined) => tr(STATUS_LABEL[String(s || "DRAFT")] || String(s || ""));
export const statusTone = (s: string | null | undefined): Tone => STATUS_TONE[String(s || "DRAFT")] || "mute";

/** The list's chips (§3.4): All, Draft, Sent, Accepted, Declined, Expired. */
export const STATUS_CHIPS = [
  { value: "", label: "All" },
  { value: "DRAFT", label: "Draft" },
  { value: "SENT", label: "Sent" },
  { value: "ACCEPTED", label: "Accepted" },
  { value: "REJECTED", label: "Declined" },
  { value: "EXPIRED", label: "Expired" },
] as const;

export const LANGUAGE_OPTIONS: { value: QuotationLanguage; label: string }[] = [
  { value: "EN", label: "EN" },
  { value: "FR", label: "FR" },
];

/** Where a draft stands with the Quotation approval chain (owner, 17/12/2026). */
const APPROVAL_LABEL: Record<QuotationApprovalState, string> = {
  PENDING: "Awaiting Approval",
  APPROVED: "Approved",
  REJECTED: "Not Approved",
};
const APPROVAL_TONE: Record<QuotationApprovalState, Tone> = { PENDING: "warn", APPROVED: "ok", REJECTED: "bad" };
export const approvalLabel = (s: QuotationApprovalState) => tr(APPROVAL_LABEL[s] || s);
export const approvalTone = (s: QuotationApprovalState): Tone => APPROVAL_TONE[s] || "mute";
