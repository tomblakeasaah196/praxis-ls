/**
 * Where a record stands, in the reader's words. Its code alone read "Posted
 * locked", and in English on a French screen (E2E-80).
 */
import { enumLabel } from "./format";
import { tr } from "./i18n";

/** Codes whose own words would not say it. */
const WORDS: Record<string, string> = {
  SUBMITTED_FOR_VALIDATION: "Waiting for approval",
  SUBMITTED_FOR_APPROVAL: "Waiting for approval",
  PARTIAL: "Part paid",
  PART_PAID: "Part paid",
  PARTIALLY_DISBURSED: "Part paid",
  CLOSED_SHORT: "Settled short",
  DELIVERED_NOT_SIGNED: "Delivered, not signed",
};

/** The same code can say something else of another document. */
const OF_TYPE: Record<string, Record<string, string>> = {
  QUOTATION: { REJECTED: "Declined", CONVERTED: "Invoiced" },
  CASH_REQUEST: { SUBMITTED: "To validate", VALIDATED: "To approve", APPROVED: "To disburse" },
};

/** Requests: in French their status is feminine, « Approuvée », and a costing's is « Approuvé ». */
const REQUESTS = new Set(["PURCHASE_REQUEST", "CASH_REQUEST"]);

export function statusWords(status: string, docType = ""): string {
  const code = status.toUpperCase();
  const words = OF_TYPE[docType]?.[code] ?? WORDS[code];
  // The lock is how a decided record is kept, not where it stands.
  return words ? tr(words) : enumLabel(code.replace(/_LOCKED$/, ""), REQUESTS.has(docType) ? "request" : "state");
}
