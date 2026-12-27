/** A line of a quotation or an invoice, as a screen or the server holds it. */
export type MoneyLine = {
  qty?: unknown;
  unit_price?: unknown;
  unit_cost?: unknown;
  /** The supplier's VAT for the whole line, on a charge passed on. */
  supplier_vat_amount?: unknown;
  is_disbursement?: boolean;
  /** The amount the line was saved with; a line being edited has none. */
  line_ht?: unknown;
};
/** The shortest reason a line without VAT may give. */
export declare const VAT_REASON_MIN: number;
/** True for a service sold without VAT, or at 0 %, that neither its own sale rule nor the company explains. */
export declare function needsVatReason(l: MoneyLine, vat?: { rate?: unknown; ruled?: unknown; charged?: boolean }): boolean;
/** True when a reason was really written: at least VAT_REASON_MIN characters. */
export declare function vatReasonGiven(text: unknown): boolean;
/** The catalogue's natures that are never billed: EXPENSE and ASSET. */
export declare const OWN_NATURES: readonly string[];
/** The supplier's VAT a passed-on charge carries; 0 on a service. `decimals` is the document's currency's. */
export declare function supplierVatOf(l: MoneyLine, decimals: number): number;
/** What the line bills, before our own VAT: the amount it was saved with, else its price over its quantity. */
export declare function lineAmount(l: MoneyLine, decimals: number): number;
/** What the line costs us, the supplier's VAT included. */
export declare function lineCost(l: MoneyLine, decimals: number): number;
/** The price for one a client reads: with a supplier's VAT, the line's `amount` shared over the quantity. */
export declare function unitBilled(l: MoneyLine, amount: number): number;
/** The rate a supplier's VAT was charged at; null when there is none, or nothing under it. */
export declare function supplierVatRate(l: MoneyLine): number | null;
/** The supplier's VAT at that rate, on another quantity or unit cost. */
export declare function supplierVatAt(rate: number, l: MoneyLine, decimals: number): number;
/** True when a passed-on charge states a price that is not its cost. */
export declare function pricedOffCost(l: MoneyLine): boolean;
/** A passed-on charge with its price at its cost; any other line as it is. */
export declare function atCost<T extends MoneyLine>(l: T): T;
/** True for a catalogue charge no client is ever billed: an own cost, a deposit, or Billable off. */
export declare function neverBilled(item: { direction?: string | null; is_disbursement?: boolean | null; is_billable?: boolean | null } | null | undefined): boolean;
