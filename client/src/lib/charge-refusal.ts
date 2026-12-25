import { ApiError } from "@/lib/api-client";
import { money } from "@/lib/format";
import { tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { dictLabel } from "@/lib/dict-label";

type Named = { label?: string; label_fr?: string; label_en?: string; code?: string };
type At = Named & { instead?: Named | null };

/** "Ocean Freight (#R003)": the charge it replaces has the same name, so the code tells them apart. */
const withCode = (c: Named) => `${dictLabel({ label_en: c.label_en ?? c.label, label_fr: c.label_fr })} (${c.code})`;

/**
 * Why a charge may not be on a costing, a quotation or an invoice, in the
 * reader's language. The server answers in English and names the charges inside its
 * sentence, so no dictionary can carry it; they also come beside it, and the
 * sentence is written here from those. Any other failure reads as usual.
 */
export function chargeRefusal(e: unknown): string {
  const at = e instanceof ApiError ? (e.fields as unknown as { lines?: At[] } | undefined)?.lines : null;
  if (Array.isArray(at) && at.length && (e as ApiError).code === "CHARGE_RETIRED") {
    return at.map((l) => (l.instead
      ? tv("{{charge}} is no longer offered. Use {{instead}}.", { charge: withCode(l), instead: withCode(l.instead) })
      : tv("{{charge}} is no longer offered. Choose another charge.", { charge: withCode(l) }))).join(" ");
  }
  // One charge on two lines, a box of each size, is named once.
  const names = Array.isArray(at) ? [...new Set(at.map((l) => l.label).filter(Boolean))].join(", ") : "";
  if (names && (e as ApiError).code === "CHARGE_NEVER_BILLED") return tv("Not billed to clients: {{names}}. Remove it, then save again.", { names });
  if (names && (e as ApiError).code === "PRICE_NOT_AT_COST") return tv("What we pay for the client is billed at what it cost us: {{names}}. Set the price to the cost.", { names });
  return errMsg(e);
}

/** Why a credit note is not posted: it would take back more than its invoice was issued for. */
export function creditRefusal(e: unknown): string {
  const credit =
    e instanceof ApiError && e.code === "CREDIT_ABOVE_INVOICE"
      ? (e.fields as unknown as { credit?: { number?: string; currency?: string; total: number; open: number } } | undefined)?.credit
      : null;
  if (!credit?.number) return errMsg(e);
  const { number: invoice, currency = "XAF", total, open } = credit;
  if (!(open > 0)) return tv("{{invoice}} is already credited in full, so nothing is left to credit.", { invoice });
  return tv("This credit note comes to {{total}} with its VAT, and only {{open}} of {{invoice}} is left to credit. Lower its lines, then post it again.", {
    total: money(total, currency), open: money(open, currency), invoice,
  });
}
