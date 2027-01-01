/**
 * The quotation editor's plain helpers (lean revamp §3.4): the line shape the
 * editor holds and what it saves, copying a link, and the company a quotation
 * is for as the confirms name it. Kept out of the component files so each of
 * those exports components only.
 */
import { lineMoney } from "@shared";
import { boxName } from "@/lib/container-types";
import { lineName } from "@/lib/dict-label";
import { tr } from "@/lib/i18n";
import { NO_SUPPLIER_VAT, followSupplierVat, storedSupplierVat, supplierVatOn, supplierVatToSave, type SupplierVat } from "@/lib/supplier-vat";
import { useToast } from "@/components/ui/toast";
import type { Quotation, QuotationLine } from "@/lib/quotation-api";

export type QLine = Partial<SupplierVat> & {
  dictionary_item_id: string | null;
  label: string;
  qty: string;
  unit_price: string;
  /** What the line costs us; "" when nobody has said. Never printed. */
  unit_cost: string;
  /** What it comes to in a family sold at one price: its exact share of it
   *  (QUO-07), which its price for one, with two decimals, may not come to. */
  line_ht?: number | null;
  /** Its cost came from the costing: read here, and changed in Details. */
  cost_from_costing?: boolean;
  is_disbursement: boolean;
  tax_code_id: string | null;
  /** Why this service has no VAT, for its approver (`asksVatReason`). */
  vat_reason?: string | null;
  sale_tax_rate_percent?: number | string | null;
  container_type_ref_id?: string | null;
  /** The container it was priced for, in words: "40' HC". Shown, not saved. */
  container?: string;
  client_heading?: string | null;
  client_heading_code?: string | null;
  client_heading_fr?: string | null;
  client_heading_en?: string | null;
};

/** A line added by hand; it starts with the company's own VAT (lib/vat `defaultVat`). */
export const blankLine = (taxCodeId: string | null = null): QLine => ({
  dictionary_item_id: null,
  label: "",
  qty: "1",
  unit_price: "0",
  unit_cost: "",
  is_disbursement: false,
  tax_code_id: taxCodeId,
});

/**
 * A number the database sent with its full scale ("254866.0000") as the
 * number typed ("254866"): an input shows it without the trailing zeros
 * (E2E-41). Text that is not a number is kept as it came.
 */
export function plainNumber(v: unknown): string {
  const text = String(v).trim();
  const n = Number(text);
  return text !== "" && Number.isFinite(n) ? String(n) : text;
}

const blank = (v: string) => v.trim() === "";

/**
 * A line once something on it has changed. A charge paid for the client is
 * priced at its cost (QUO-04), so its cost is the one figure typed, and the
 * supplier's VAT follows it. `vatRate` is what that VAT starts at, in percent,
 * when a line becomes such a charge; `decimals` are the currency's.
 */
export function editLine(l: QLine, patch: Partial<QLine>, { vatRate, decimals }: { vatRate: number; decimals: number }): QLine {
  const next = { ...l, ...patch };
  if (!next.is_disbursement) return { ...next, ...NO_SUPPLIER_VAT };
  if (!l.is_disbursement) {
    if (blank(next.unit_cost) && Number(next.unit_price) > 0) next.unit_cost = next.unit_price;
    return { ...next, unit_price: next.unit_cost, ...supplierVatOn(next, vatRate, decimals) };
  }
  return { ...next, unit_price: next.unit_cost, ...followSupplierVat(next, next, decimals) };
}

/** The charges paid for the client whose price a draft states other than at cost, back at their cost. */
export const linesAtCost = (lines: QLine[]): QLine[] =>
  lines.map((l) => (lineMoney.pricedOffCost(l) ? { ...l, unit_price: l.unit_cost } : l));

/** The amount a service was saved with, when its price and quantity do not say it: its share of a family's price. */
function shareOf(l: Partial<QuotationLine>, decimals: number): number | null {
  if (l.is_disbursement === true || l.line_ht === null || l.line_ht === undefined) return null;
  const saved = lineMoney.lineAmount(l, decimals);
  return saved === lineMoney.lineAmount({ ...l, line_ht: null }, decimals) ? null : saved;
}

/** A stored (or costing-priced) line as the editor holds it. */
export function toQLine(l: Partial<QuotationLine> & { label?: string | null }, decimals: number): QLine {
  const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
  return {
    ...(l.is_disbursement === true ? storedSupplierVat(l.supplier_vat_amount, { qty: l.qty, unit_cost: l.unit_cost ?? l.unit_price }, decimals) : NO_SUPPLIER_VAT),
    dictionary_item_id: str(l.dictionary_item_id),
    // In the reader's language, as the costing sheet shows it.
    label: lineName(l),
    qty: l.qty != null ? plainNumber(l.qty) : "1",
    unit_price: l.unit_price != null ? plainNumber(l.unit_price) : "0",
    unit_cost: l.unit_cost != null && l.unit_cost !== "" ? plainNumber(l.unit_cost) : "",
    line_ht: shareOf(l, decimals),
    cost_from_costing: l.cost_from_costing === true,
    is_disbursement: l.is_disbursement === true,
    tax_code_id: str(l.tax_code_id),
    vat_reason: str(l.vat_reason),
    sale_tax_rate_percent: l.sale_tax_rate_percent ?? null,
    container_type_ref_id: str(l.container_type_ref_id),
    container: boxName(l),
    client_heading: str(l.client_heading),
    client_heading_code: str(l.client_heading_code),
    client_heading_fr: str(l.client_heading_fr),
    client_heading_en: str(l.client_heading_en),
  };
}

/** What PATCH /quotations/:id takes: blank lines dropped, a charge paid for the
 *  client with its supplier's VAT and never with ours. */
export function cleanLines(lines: QLine[]) {
  return lines
    .filter((l) => l.label.trim())
    .map((l) => ({
      dictionary_item_id: l.dictionary_item_id || null,
      label: l.label.trim(),
      qty: Number(l.qty) || 1,
      unit_price: Number(l.unit_price) || 0,
      unit_cost: l.unit_cost.trim() === "" ? null : Number(l.unit_cost) || 0,
      is_disbursement: l.is_disbursement,
      supplier_vat_amount: l.is_disbursement ? supplierVatToSave(l) : null,
      tax_code_id: l.is_disbursement ? null : l.tax_code_id || null,
      // One left on a line that carries VAT again is dropped by the server.
      vat_reason: l.is_disbursement ? null : l.vat_reason?.trim() || null,
      container_type_ref_id: l.container_type_ref_id || null,
      client_heading: l.client_heading || null,
    }));
}

/** Copy a link, or say how to when the browser will not. */
export function useCopy(what: "link" | "notes" = "link") {
  const toast = useToast();
  return async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(what === "notes" ? tr("Notes copied") : tr("Link copied"));
    } catch {
      /* @silent:storage: a browser that refuses the clipboard still shows the text to select */
      toast.info(what === "notes" ? tr("Select the notes and copy them") : tr("Select the link and copy it"));
    }
  };
}

/** The company the quotation is for, as the confirms and the subject name it. */
export const partyName = (q: Pick<Quotation, "client_name" | "lead_name" | "lead">) =>
  q.client_name || q.lead_name || q.lead?.company_name || tr("the client");

