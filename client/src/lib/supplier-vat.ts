/**
 * The supplier's VAT on a charge paid for the client, on a line of a quotation
 * or an invoice (QUO-05): an amount for the whole line, billed as we paid it.
 *
 * While a quantity or a unit cost is typed the amount follows the rate it was
 * charged at, as on the costing sheet. An amount typed by hand stays as typed.
 * `decimals` are the currency's own (`useDecimalsOf`).
 */
import { lineMoney } from "@shared";
import { defaultVat, rateOf, type CompanyVat, type VatCode } from "@/lib/vat";

/** The standard rate, as a last-resort default when the tax-code list has not loaded yet. */
export const STD_RATE = 19.25;

export type SupplierVat = {
  /** For the whole line; "" when there is none. */
  supplier_vat_amount: string;
  /** The rate the amount follows, in percent. 0: no VAT. Null: the amount itself was typed. */
  supplier_vat_rate: number | null;
};

/** What the VAT is charged on: the quantity at what one costs us. */
export type Net = { qty: unknown; unit_cost: unknown };

export const NO_SUPPLIER_VAT: SupplierVat = { supplier_vat_amount: "", supplier_vat_rate: 0 };

/** The rate a supplier's VAT starts at, in percent: the standard one, on the costing and here alike. */
export const startingRate = (codes: VatCode[], company?: CompanyVat | null): number =>
  rateOf(defaultVat(codes, company)?.rate_percent) ?? STD_RATE;

/** The VAT at a rate, in percent. */
export const supplierVatOn = (net: Net, percent: number, decimals: number): SupplierVat => ({
  supplier_vat_amount: percent > 0 ? String(lineMoney.supplierVatAt(percent / 100, net, decimals)) : "",
  supplier_vat_rate: percent,
});

/** The same VAT once the quantity or the cost under it has changed. */
export const followSupplierVat = (vat: Partial<SupplierVat>, net: Net, decimals: number): SupplierVat =>
  vat.supplier_vat_rate === null
    ? { supplier_vat_amount: vat.supplier_vat_amount ?? "", supplier_vat_rate: null }
    : supplierVatOn(net, vat.supplier_vat_rate ?? 0, decimals);

/** A stored amount, with the rate it was charged at when one explains it to the franc. */
export function storedSupplierVat(amount: unknown, net: Net, decimals: number): SupplierVat {
  const stored = rateOf(amount) ?? 0;
  if (!(stored > 0)) return NO_SUPPLIER_VAT;
  const share = lineMoney.supplierVatRate({ ...net, supplier_vat_amount: stored });
  const percent = share === null ? null : Math.round(share * 10000) / 100;
  const explained = percent !== null && Math.abs(lineMoney.supplierVatAt(percent / 100, net, decimals) - stored) < 1;
  return { supplier_vat_amount: String(stored), supplier_vat_rate: explained ? percent : null };
}

/** What a save sends: the amount, or null when there is none. */
export const supplierVatToSave = (vat: Partial<SupplierVat>): number | null => {
  const n = rateOf(String(vat.supplier_vat_amount ?? "").trim());
  return n !== null && n > 0 ? n : null;
};
