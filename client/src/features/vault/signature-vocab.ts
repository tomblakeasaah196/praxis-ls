/**
 * Signature vocabulary — the words the three signature surfaces share.
 *
 * Separate from `signature-cards.tsx` so that file exports components only:
 * mixing constants into a component module breaks React Fast Refresh, and the
 * vault page, My Signature and the signing page all need these strings.
 *
 * Everything here translates a stored enum into something a person can act on.
 * The enums themselves (AES_OTP, NOT_ENABLED_BY_TENANT) must never reach a
 * screen — a document a court reads should not need a glossary, and neither
 * should an administrator.
 *
 * ⚠ Read through `look()`, never with a bare `MAP[key] ?? fallback`.
 * A plain object literal inherits from Object.prototype, so MAP["constructor"]
 * returns a FUNCTION — truthy, so `??` does not catch it, and React throws on a
 * function child. The same hole was a High CodeQL finding on the server side of
 * this feature (services/signatures/canonical.js). The maps below are
 * null-prototype and the helper checks own-properties: either alone would fix
 * it, and neither costs anything.
 */

/** Safe lookup: own properties only, with a fallback for everything else. */
export function look(map: Record<string, string>, key: unknown, fallback = ""): string {
  if (typeof key !== "string") return fallback;
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : fallback;
}

const dict = (entries: Record<string, string>): Record<string, string> =>
  Object.assign(Object.create(null) as Record<string, string>, entries);

/**
 * Why a signature method is not on offer.
 *
 * Blocked methods are shown DISABLED rather than hidden: a counterparty who was
 * told "you can sign this by hand" needs to see why that option is greyed out,
 * not wonder whether the page is broken — and an administrator needs to know
 * whether the switch is theirs to flip or fixed in the product.
 */
export const BLOCKED_REASON: Record<string, string> = dict({
  NOT_AVAILABLE_FOR_DOC_TYPE: "Not available for this kind of document",
  FEATURE_OFF: "Not switched on for this workspace yet",
  NOT_ENABLED_BY_TENANT: "Not offered for this kind of document",
  PAPER_NOT_ALLOWED: "The sender did not allow signing on paper",
  NOT_IN_MENU: "Not available for this document",
});

/** Plain language for the evidence a method collects. Never the enum token. */
export const ASSURANCE_WORDS: Record<string, string> = dict({
  SES: "Signed from your account",
  AES_OTP: "Confirmed by a code sent to your email",
  AES_PASSKEY: "Confirmed with a fingerprint or face (passkey)",
  // Meeting 6, F6: the 2nd, 3rd… signature of a run, within 5 minutes of one
  // confirmation on the same session — never shown as a fresh confirmation.
  AES_PASSKEY_WINDOW: "Within a 5-minute signing window opened by a fingerprint or face",
  AES_OTP_WINDOW: "Within a 5-minute signing window opened by an emailed code",
  WET: "Signed by hand, then matched back to this record",
});

/* The live state of a stored signature, as a person would say it.
 *
 * NAMED `STATUS_LABEL` AND NOT `STATUS_WORDS`, which is what it was called.
 * These four render inside a <StatusPill>, and §3.18 calls a status pill chrome
 * outright, so they are Title Case. The two maps above keep names that say
 * "prose", because that is what they hold: `ASSURANCE_WORDS` is a sentence
 * about what a method proves, not a pill. check:prose reads a map by its NAME,
 * so the rename is what puts these four under the rule and leaves those alone.
 */
export const STATUS_LABEL: Record<string, string> = dict({
  VALID: "Valid",
  AMENDED: "Document Changed",
  REVOKED: "Revoked",
  REPLACED: "Replaced",
  UNKNOWN: "Cannot Check",
});

/** Where a request sent to several people has got to. */
export const CHAIN_LABEL: Record<string, string> = dict({
  DRAFT: "Draft",
  SENT: "Sent",
  PARTIALLY_SIGNED: "Partly Signed",
  COMPLETED: "Signed by All",
  DECLINED: "Declined",
  AMENDED: "Document Changed",
  EXPIRED: "Expired",
  VOIDED: "Cancelled",
});

type Tone = "ok" | "warn" | "bad" | "mute";

const TONES: Record<string, Tone> = Object.assign(Object.create(null) as Record<string, Tone>, {
  VALID: "ok",
  AMENDED: "bad",
  REVOKED: "bad",
  REPLACED: "mute",
  UNKNOWN: "mute",
});

/** Tone for a signature status. Unknown input is neutral, never a crash. */
export const statusTone = (status: unknown): Tone =>
  (typeof status === "string" && Object.prototype.hasOwnProperty.call(TONES, status)
    ? TONES[status]
    : "mute");

/**
 * The kind of document a signature is on, in words. The history used to print
 * the stored code (`TRANSIT_ORDER`) under each document number. A code with no
 * entry here falls back to `docTypeLabel`'s reading of it, in Title Case.
 */
export const DOC_TYPE_LABEL: Record<string, string> = dict({
  FINAL_INVOICE: "Invoice",
  PROFORMA_ADVANCE: "Advance Receipt",
  DEPOSIT_INVOICE: "Deposit Invoice",
  QUOTATION: "Quotation",
  PRO_FORMA: "Pro Forma Invoice",
  PROPOSAL: "Proposal",
  PURCHASE_ORDER: "Purchase Order",
  PURCHASE_REQUEST: "Purchase Request",
  DELIVERY_NOTE: "Delivery Note",
  DELIVERY_SUMMARY: "Delivery Summary",
  TRANSIT_ORDER: "Transit Order",
  TRANSIT_ORDER_SIGNED: "Signed Transit Order",
  QUOTATION_SIGNED: "Signed Quotation",
  QUOTATION_ACCEPTANCE_EMAIL: "Acceptance Email",
  CLIENT_PURCHASE_ORDER: "Client's Purchase Order",
  POD: "Proof of Delivery",
  DELIVERY_CONFIRMATION: "Client's Message",
  EMPLOYMENT_CONTRACT: "Employment Contract",
  PAYSLIP: "Payslip",
  COSTING: "Costing",
  CASH_REQUEST: "Cash Request",
  CREDIT_NOTE: "Credit Note",
  SUPPLIER_INVOICE: "Supplier Invoice",
  PAYMENT_RECEIPT: "Payment Receipt",
  CASH_PAYMENT_RECEIPT: "Cash Payment Receipt",
  GOODS_RECEIVED: "Goods Received Note",
  GRN: "Warehouse Receipt",
  WORK_ORDER: "Work Order",
  EXTRA_CHARGES: "Extra Charges Estimate",
  EXTRA_CHARGE_SIMULATION: "Extra-charge Simulation",
  TRIP_SHEET: "Trip Sheet",
  SALARY_ADVANCE_AGREEMENT: "Salary Advance Agreement",
  BANK_RECONCILIATION: "Bank Reconciliation",
  CASH_COUNT_SHEET: "Cash Count Sheet",
  RECONCILIATION_STATEMENT: "Budget Reconciliation",
  ACCOUNT_OPENING: "Account Opening Form",
  REGIE_ADVANCE: "Cash Advance",
  CYCLE_COUNT_SHEET: "Stock Count Sheet",
  DUNNING_LETTER: "Payment Reminder",
  BANK_AUTHORISATION: "Signatory Authorisation Letter",
  SOP_DOCUMENT: "Procedure",
  // What a milestone stage asks for as its proof.
  ACCEPTANCE_CERTIFICATE: "Acceptance Certificate",
  ASSESSMENT: "Assessment",
  AWB: "Air Waybill",
  BL: "Bill of Lading",
  BOND: "Customs Bond",
  BOOKING_CONFIRMATION: "Booking Confirmation",
  CONTRACT: "Contract",
  COUNT_SHEET: "Count Sheet",
  DECLARATION: "Customs Declaration",
  INSPECTION_REPORT: "Inspection Report",
  INSURANCE: "Insurance Certificate",
  INVOICE: "Invoice",
  METHOD_STATEMENT: "Method Statement",
  PACKING_LIST: "Packing List",
  PAYMENT_PROOF: "Proof of Payment",
  PERMIT: "Permit",
  RELEASE_ORDER: "Release Order",
  REPORT: "Report",
  SCOPE_DOCUMENT: "Scope of Work",
});

export function docTypeLabel(code: unknown): string {
  const known = look(DOC_TYPE_LABEL, code);
  if (known) return known;
  if (typeof code !== "string" || !code) return "";
  return code
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
