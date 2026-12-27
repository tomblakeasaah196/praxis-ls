import { quotation, type QuotationFamilyPriceRefusal } from "@shared";
import { ApiError } from "@/lib/api-client";
import { boxName } from "@/lib/container-types";
import { dictLabel, lineName, readerName } from "@/lib/dict-label";
import { money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";

type Named = { label?: string; label_fr?: string; label_en?: string; code?: string };

/** A line the server refused, as it comes beside its words. */
type Refused = Named & {
  line_no?: number;
  /** What a client is billed in the place of our own cost. */
  billed_as?: { label_en?: string | null; label_fr?: string | null }[];
  /** What takes the place of a charge no longer offered. */
  instead?: Named | null;
  /** A costing's line: the catalogue's names for it, and the box it is priced for. */
  item_label_en?: string | null;
  item_label_fr?: string | null;
  container_type_en?: string | null;
  container_type_fr?: string | null;
  container_type_code?: string | null;
};

/** A family that cannot be sold at the price typed for it (QUO-07). */
type RefusedFamily = { family_en?: string; family_fr?: string; reason?: QuotationFamilyPriceRefusal };

/** "Ocean Freight (#R003)": the charge it replaces has the same name, so the code tells them apart. */
const withCode = (c: Named) => `${dictLabel({ label_en: c.label_en ?? c.label, label_fr: c.label_fr })} (${c.code})`;

/** What to do about a line that names no charge: a quotation lets one be typed by hand. */
export const pickCharge = ({ line_no: n, label }: { line_no?: number; label?: string }) =>
  label
    ? tv("Pick the charge for “{{line}}”, or remove that line.", { line: label })
    : tv("Pick the charge for line {{n}}, or remove that line.", { n: n ?? "" });

/** A service with no VAT that does not say why (`asksVatReason`). */
export const sayWhyNoVat = ({ label = "" }: { label?: string }) => tv("Say why there is no VAT on “{{label}}”, in at least 10 characters.", { label });

/** What to do about the charges nobody has priced: a costing goes for approval once each has a price. */
export const typePrices = (charges: { name: string; box?: string | null }[]) =>
  tv("No price yet for {{charges}}. Type it, or 0 if it costs nothing, then submit again.", {
    charges: [...new Set(charges.map((c) => (c.box ? `${c.name} (${c.box})` : c.name)))].join(", "),
  });

/**
 * Why a charge may not be on a costing, a quotation or an invoice, in the
 * reader's language. The server answers in English and names the charges inside its
 * sentence, so no dictionary can carry it; they also come beside it, and the
 * sentence is written here from those. Any other failure reads as usual.
 */
export function chargeRefusal(e: unknown): string {
  const at = e instanceof ApiError ? (e.fields as unknown as { lines?: Refused[] } | undefined)?.lines : null;
  if (Array.isArray(at) && at.length && (e as ApiError).code === "LINE_NEEDS_CHARGE") return at.map(pickCharge).join(" ");
  if (Array.isArray(at) && at.length && (e as ApiError).code === "VAT_REASON_REQUIRED") return at.map(sayWhyNoVat).join(" ");
  if (Array.isArray(at) && at.length && (e as ApiError).code === "LINE_NEEDS_PRICE") {
    return typePrices(at.map((l) => ({ name: lineName(l), box: boxName(l) })));
  }
  if (Array.isArray(at) && at.length && (e as ApiError).code === "CHARGE_RETIRED") {
    return at.map((l) => (l.instead
      ? tv("{{charge}} is no longer offered. Use {{instead}}.", { charge: withCode(l), instead: withCode(l.instead) })
      : tv("{{charge}} is no longer offered. Choose another charge.", { charge: withCode(l) }))).join(" ");
  }
  const family = e instanceof ApiError && e.code === "FAMILY_PRICE_REFUSED" ? (e.fields as unknown as RefusedFamily | undefined) : null;
  if (family?.reason) return tv("{{field}}: {{problem}}", { field: readerName(family.family_en, family.family_fr), problem: tr(quotation.FAMILY_PRICE_REFUSALS[family.reason]) });
  // One charge on two lines, a box of each size, is named once.
  const names = Array.isArray(at) ? [...new Set(at.map((l) => l.label).filter(Boolean))].join(", ") : "";
  if (names && (e as ApiError).code === "CHARGE_NEVER_BILLED") {
    return [
      tv("Not billed to clients: {{names}}. Remove it, then save again.", { names }),
      // The same thing under the name a client is billed: our own gate pass, and theirs.
      ...new Set((at || []).filter((l) => l.billed_as?.length).map((l) =>
        tv("To bill {{name}}, use {{twin}}.", { name: l.label ?? "", twin: l.billed_as!.map((t) => readerName(t.label_en, t.label_fr)).join(" / ") }))),
    ].join(" ");
  }
  if (names && (e as ApiError).code === "PRICE_NOT_AT_COST") return tv("What we pay for the client is billed at what it cost us: {{names}}. Set the price to the cost.", { names });
  return errMsg(e);
}

/** A credit note against what is left of its invoice. */
type Credit = { number?: string | null; currency?: string; total: number; open: number };

/** The note takes back more than its invoice was issued for. */
export function creditAbove({ number, currency = "XAF", total, open }: Credit): string {
  const invoice = number ?? "";
  if (!(open > 0)) return tv("{{invoice}} is already credited in full, so nothing is left to credit.", { invoice });
  return tv("This credit note comes to {{total}} with its VAT, and only {{open}} of {{invoice}} is left to credit. Lower its lines, then post it.", {
    total: money(total, currency), open: money(open, currency), invoice,
  });
}

/** Why a credit note is not posted. */
export function creditRefusal(e: unknown): string {
  const credit =
    e instanceof ApiError && e.code === "CREDIT_ABOVE_INVOICE"
      ? (e.fields as unknown as { credit?: Credit } | undefined)?.credit
      : null;
  return credit?.number ? creditAbove(credit) : chargeRefusal(e);
}
