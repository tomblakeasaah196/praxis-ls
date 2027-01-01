/**
 * An invoice's lines while they are written (owner, 23/12/2026): the VAT each
 * carries, why one carries none, and what the file really paid for a charge its
 * client pays back.
 *
 * A line whose VAT nobody has chosen is left to the server, which gives it the
 * VAT the client accepted for that charge, else the charge's own
 * (src/shared/finance/line-vat.js). The window shows the charge's own until then.
 */
import { lineMoney, rounding } from "@shared";
import { boxName } from "@/lib/container-types";
import { lineName } from "@/lib/dict-label";
import * as fin from "@/lib/finance-api";
import type { DictSearchHit } from "@/lib/masterdata-api";
import { NO_SUPPLIER_VAT, storedSupplierVat } from "@/lib/supplier-vat";
import { useResource } from "@/lib/use-resource";
import { useSalesTaxCodes } from "@/lib/use-sales-tax-codes";
import { asksVatReason, rateOf, vatOfCharge, type CompanyVat, type VatCode } from "@/lib/vat";
import type { InvLine } from "./shared";

/** `tax_code_id` is null once "No VAT" was chosen, and undefined while nobody has said. */
export type InvoiceLine = InvLine & {
  vat_reason?: string | null;
  /** The VAT its charge is sold at. */
  sale_tax_code_id?: string | null;
  sale_tax_rate_percent?: number | string | null;
  /** The amount it was saved with, until its figures change: in a family sold at
   *  one price it is a share, which no price for one comes to (QUO-07). */
  line_ht?: number | string | null;
};

export type InvoiceVat = { codes: VatCode[]; company: CompanyVat | null; degraded: boolean; ready: boolean };

/** The codes a line may carry, and what the company charges when a charge says nothing. */
export function useInvoiceVat(entityId: string, open: boolean): InvoiceVat {
  const { codes, degraded, ready } = useSalesTaxCodes(open);
  const company = useResource(() => (open && entityId ? fin.getSalesVat(entityId) : Promise.resolve(null)), [open, entityId]);
  return { codes, degraded, company: company.data ?? null, ready: ready && !company.loading };
}

/** What a charge brings with it when it is picked: its own VAT, and nothing of the line it replaces. */
export const vatOfHit = (hit?: DictSearchHit): Partial<InvoiceLine> => ({
  tax_code_id: undefined,
  vat_reason: undefined,
  sale_tax_code_id: hit?.sale_tax_code_id ?? null,
  sale_tax_rate_percent: hit?.sale_tax_rate_percent ?? null,
});

/** The code a line carries: the one chosen, else the one its charge starts with. Null for no VAT. */
export function codeOf(l: InvoiceLine, { codes, company }: InvoiceVat): string | null {
  if (l.is_disbursement) return null;
  return l.tax_code_id !== undefined ? l.tax_code_id : (vatOfCharge(l, codes, company)?.tax_code_id ?? null);
}

/** A line as it is kept, read back into the form: one of the draft, or one the client accepted (INV-63). */
export const lineRead = (l: fin.StoredInvoiceLine, decimals: number): InvoiceLine => ({
  dictionary_item_id: l.dictionary_item_id ? String(l.dictionary_item_id) : "",
  // The UNIT price and the quantity, read back as stored: not the extended
  // line_ht, which a re-save turned into one unit at the total.
  qty: l.qty !== undefined && l.qty !== null ? String(Number(l.qty)) : "1",
  amount:
    l.unit_price !== undefined && l.unit_price !== null
      ? String(Number(l.unit_price))
      : l.line_ht !== undefined && l.line_ht !== null
        ? String(l.line_ht)
        : "",
  is_disbursement: !!l.is_disbursement,
  ...(l.is_disbursement ? storedSupplierVat(l.supplier_vat_amount, { qty: l.qty ?? 1, unit_cost: l.unit_price }, decimals) : NO_SUPPLIER_VAT),
  // In the reader's language, as the quotation shows it.
  label: lineName(l),
  // Read back so a re-save does not silently strip the equipment tag off every line.
  container_type_ref_id: l.container_type_ref_id ? String(l.container_type_ref_id) : undefined,
  container_type_label: boxName(l) || undefined,
  client_heading: l.client_heading ? String(l.client_heading) : null,
  tax_code_id: l.tax_code_id ? String(l.tax_code_id) : typeof l.vat_reason === "string" ? null : undefined,
  vat_reason: l.vat_reason,
  sale_tax_code_id: l.sale_tax_code_id,
  sale_tax_rate_percent: l.sale_tax_rate_percent,
  line_ht: l.line_ht,
});

const moneyOf = (l: InvoiceLine) => ({ ...l, qty: l.qty ?? "1", unit_price: l.amount });
export const amountOf = (l: InvoiceLine, decimals: number) => lineMoney.lineAmount(moneyOf(l), decimals);

export function vatAmountOf(l: InvoiceLine, vat: InvoiceVat, decimals: number): number {
  const code = codeOf(l, vat);
  return rounding.percentOf(amountOf(l, decimals), rateOf(vat.codes.find((c) => c.tax_code_id === code)?.rate_percent) ?? 0, decimals);
}

/** Whether a line has to say why it has no VAT. */
export const asksReason = (l: InvoiceLine, vat: InvoiceVat) => asksVatReason({ ...moneyOf(l), tax_code_id: codeOf(l, vat) }, vat.codes, vat.company);

/** What is sent of it. An empty reason with no code says that no VAT was chosen, and that the reason is still owed. */
export const vatToSave = (l: InvoiceLine): Pick<fin.InvoiceLineInput, "tax_code_id" | "vat_reason"> =>
  l.tax_code_id === undefined ? {} : { tax_code_id: l.tax_code_id, vat_reason: l.vat_reason?.trim() ?? "" };

/** What the file paid for the charges its client pays back. Read again each time the window opens: a cost is recorded any minute. */
export function useRealCosts(dossierId: string, invoiceId: string | null = null): fin.RealCost[] {
  return useResource(() => (dossierId ? fin.listRealCosts(dossierId, invoiceId) : Promise.resolve([])), [dossierId, invoiceId], { fresh: true }).data ?? [];
}

/** What the file's other invoices bill already (E2E-117). Read again each time the window opens, for the same reason. */
export function useAlreadyBilled(dossierId: string, invoiceId: string | null = null): fin.AlreadyBilled[] {
  return useResource(() => (dossierId ? fin.listAlreadyBilled(dossierId, invoiceId) : Promise.resolve([])), [dossierId, invoiceId], { fresh: true }).data ?? [];
}

/**
 * The lines of one charge, for what is said once under the last of them: how
 * many they are and what they come to. Null on every other line, and on one
 * that names no charge.
 */
export function chargeEndingAt(lines: InvoiceLine[], at: number, decimals: number): { count: number; amount: number } | null {
  const id = lines[at].dictionary_item_id;
  if (!id || lines.slice(at + 1).some((l) => l.dictionary_item_id === id)) return null;
  const same = lines.filter((l) => l.dictionary_item_id === id);
  return { count: same.length, amount: rounding.sumOf(same.map((l) => amountOf(l, decimals)), decimals) };
}

/** The line at what is left to bill of that cost: its quantity kept when a price for one comes to it, else as one amount. */
export function atRealCost(l: InvoiceLine, { left, left_vat }: fin.RealCost, decimals: number): Partial<InvoiceLine> {
  const priced = (qty: string) => {
    const each = String(rounding.round((left - left_vat) / (Number(qty) || 1), 2));
    return { qty, amount: each, ...storedSupplierVat(left_vat, { qty, unit_cost: each }, decimals) };
  };
  const kept = priced(l.qty || "1");
  return amountOf({ ...l, ...kept, line_ht: null }, decimals) === left ? kept : priced("1");
}

/** What the lines come to, as the invoice will print them. */
export function totalsOf(lines: InvoiceLine[], vat: InvoiceVat, decimals: number): NonNullable<fin.InvoiceTotals["totals"]> {
  const sum = (kept: InvoiceLine[], of: (l: InvoiceLine) => number) => rounding.sumOf(kept.map(of), decimals);
  const services = lines.filter((l) => !l.is_disbursement);
  const subtotal_ht = sum(services, (l) => amountOf(l, decimals));
  const disbursement_total = sum(lines.filter((l) => l.is_disbursement), (l) => amountOf(l, decimals));
  const tax_total = sum(services, (l) => vatAmountOf(l, vat, decimals));
  return { subtotal_ht, disbursement_total, tax_total, total: rounding.sumOf([subtotal_ht, disbursement_total, tax_total], decimals) };
}
