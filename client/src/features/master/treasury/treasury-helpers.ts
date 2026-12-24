/**
 * Treasury's pure helpers, kept out of the screen files so each of those exports
 * only its component (react-refresh) and the tests can reach them directly.
 */
import { tr, tv } from "@/lib/i18n";

/** An account's kind in words (T-03). */
export const ACCOUNT_KIND: Record<string, string> = {
  BANK: "Bank",
  CASH: "Cash",
  MOMO: "Mobile Money",
};

/** Effective To before Effective From, both ISO days. */
export function datesOutOfOrder(from: string, to: string): boolean {
  return !!from && !!to && to < from;
}

// @prose:keep each rung is a reason read as a phrase beside the percentage, not a name
const TIER_LABEL: Record<number, string> = {
  1: "Same reference",
  2: "Reference in the description",
  3: "Same amount and date",
  4: "Same amount, near date",
  5: "Same amount, similar description",
  6: "Amount within tolerance",
};
export function matchStrength(tier: number, confidence: number): string {
  const why = TIER_LABEL[tier] ? tr(TIER_LABEL[tier]) : tr("Possible match");
  return `${why} · ${tv("{{pct}}% sure", { pct: Math.round(confidence * 100) })}`;
}

/** The code the server accepts: capitals, digits, underscores, a letter first. */
export const codeOf = (typed: string) =>
  typed.trim().toUpperCase().replace(/[\s-]+/g, "_").replace(/[^A-Z0-9_]/g, "");

// @prose:keep timeline entries are sentences saying what happened, not names
const ACTION_LABEL: Record<string, string> = {
  "treasury_account.created": "Account created",
  "treasury_account.updated": "Details changed",
  "treasury_account.verified": "Verified",
  "treasury_account.unverified": "Marked unverified",
  "treasury_account.verification_invalidated": "Verification cleared by a bank detail change",
  "treasury_account.primary_set": "Set as primary",
  "treasury_account.activated": "Activated",
  "treasury_account.deactivated": "Deactivated",
  "treasury_account.archived": "Archived",
  "treasury_account.document_added": "Document added",
  "treasury_account.document_scan_attached": "File attached to a document",
  "treasury_account.document_verified": "Document verified",
  "treasury_account.document_removed": "Document removed",
  "treasury_account.document_trashed": "Document moved to the Library Trash",
  "treasury_account.signatory_added": "Signatory added",
  "treasury_account.signatory_updated": "Signatory changed",
  "treasury_account.signatory_removed": "Signatory removed",
  "treasury_account.authorisation_letter_generated": "Authorisation letter generated",
  "treasury_account.change_requested": "Change sent for approval",
};

export function actionLabel(action: string): string {
  const known = ACTION_LABEL[action];
  if (known) return tr(known);
  const last = String(action || "").split(".").pop() || "";
  const words = last.replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : tr("Change");
}

/**
 * Why Create or Save is unavailable, in the form's own labels (TF-05), or null
 * when the form can be sent. Exported for its test.
 */
export function missingFields(f: {
  isEdit: boolean;
  entityId: string;
  categoryId: string;
  label: string;
  needCust: boolean;
  custodian: string;
  showMomo: boolean;
  momoNetwork: string;
  reasonRequired: boolean;
  reason: string;
}): string[] {
  const out: string[] = [];
  if (!f.isEdit && !f.entityId) out.push("Corporate Entity");
  if (!f.isEdit && !f.categoryId) out.push("Category");
  if (!f.label.trim()) out.push("Label");
  if (f.needCust && !f.custodian) out.push("Custodian");
  // TF-04: the server refuses a Mobile Money account with no network, so the
  // form asks first instead of sending a save that comes back refused.
  if (f.showMomo && !f.momoNetwork) out.push("MoMo Network");
  if (f.reasonRequired && !f.reason.trim()) out.push("Reason for the Change");
  return out;
}
