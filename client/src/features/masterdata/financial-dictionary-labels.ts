/**
 * The words the Financial Dictionary shows for its stored codes (services audit
 * FD-15): "Sale" and not `sale`, "Any Operation" and not "any operations",
 * "19.25% (TVA_STD)" and not "TVA_STD (19.2500%)". One place, so the 360, the
 * form, its review step and the import preview say the same thing.
 */
import { readerName } from "@/lib/dict-label";
import { enumLabel, labelOf, percentFmt } from "@/lib/format";
import { dictionaryPosting } from "@shared";
import type * as api from "@/lib/masterdata-api";

/**
 * What kind of line it is. Said with `trc(label, "line")`: an "Asset" line is
 * money that comes back (a deposit, a caution), « Actif », and never the
 * « Immobilisation » of the fixed assets register.
 */
export const DIRECTION_LABEL: Record<api.Direction, string> = {
  REVENUE: "Revenue",
  EXPENSE: "Expense",
  DISBURSEMENT: "Disbursement",
  ASSET: "Asset",
};

export const CATEGORY_LABEL: Record<string, string> = {
  service: "Service",
  disbursement: "Disbursement",
  overhead: "Overhead",
  asset: "Asset",
  other: "Other",
};

export const APPLICABILITY_LABEL: Record<api.ApplicabilityMode, string> = {
  SERVICE_SCOPED: "Service-Scoped",
  ANY_OPERATIONS: "Any Operation",
  NON_OPERATIONAL: "Overhead / Admin",
};

export const RECEIPT_LABEL: Record<api.ReceiptRequirement, string> = {
  NOT_REQUIRED: "Not Required",
  CONDITIONALLY_REQUIRED: "Conditionally Required",
  ALWAYS_REQUIRED: "Always Required",
};

/** A stored code in the reader's words; an unknown one humanised. */
const fromMap = (map: Record<string, string>, v?: string | null, context?: string) =>
  v ? labelOf(map, v, context) : "—";

export const directionLabel = (v?: string | null) => fromMap(DIRECTION_LABEL, v, "line");
export const categoryLabel = (v?: string | null) => fromMap(CATEGORY_LABEL, v, "line");
export const applicabilityLabel = (v?: string | null) => fromMap(APPLICABILITY_LABEL, v);
export const receiptLabel = (v?: string | null) => fromMap(RECEIPT_LABEL, v);

/** A posting context: "Sale", "Purchase", "Disbursement" (the shared words). */
export const contextLabel = (c?: string | null) =>
  c ? labelOf(dictionaryPosting.CONTEXT_LABEL as Record<string, string>, c) : "—";

/** "19.25% (TVA_STD)": the rate a person reads first, the code after it. */
export function taxCodeLabel(t: {
  code?: string | null;
  rate_percent?: number | string | null;
}): string {
  const code = t.code ?? "";
  if (t.rate_percent === null || t.rate_percent === undefined || t.rate_percent === "")
    return code;
  const rate = Number(t.rate_percent);
  return Number.isFinite(rate) ? `${percentFmt(rate)} (${code})` : code;
}

/** A reference value (unit, sub-category, provider kind, proof source) by its
 *  name in the company's list, or its code humanised when it is not listed. */
export function refLabel(
  list: readonly { code: string; name_en?: string | null; name_fr?: string | null }[] | null | undefined,
  code?: string | null,
): string {
  if (!code) return "—";
  const hit = (list || []).find((r) => r.code === code);
  return (hit && readerName(hit.name_en, hit.name_fr)) || enumLabel(code);
}
