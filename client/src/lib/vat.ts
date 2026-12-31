/**
 * VAT as a person reads it, the same on the costing, in Suggest Charges and on
 * the quotation: "VAT 19.25%", "VAT 0% (Exports)", "No VAT" (E2E-07, E2E-10,
 * E2E-41). The code behind a rate (TVA_STD) belongs to the accountant and stays
 * in Settings and in the Financial Dictionary.
 *
 * Also here: which VAT a new line starts with. The charge's own sale rule
 * decides, else the company's standard rate, both as the server works them out
 * (src/shared/finance/sales-vat.js); no screen looks a code up by its name.
 */
import { lineMoney } from "@shared";
import { currentLocale, tr } from "@/lib/i18n";

/** A sales VAT code. `rate_percent` arrives from Postgres as text ("19.2500"):
 *  read it through `rateOf`, never directly. */
export type VatCode = { tax_code_id: string; code: string; rate_percent?: number | string | null };

/** What the company charges when a charge's own rule says nothing. */
export type CompanyVat = {
  /** False on the franchise regime, or once its registration has ended. */
  charged: boolean;
  regime?: string | null;
  tax_code_id: string | null;
  rate_percent?: number | null;
};

/** A rate as a number, or null. E2E-01: a code's rate was carried onto the
 *  line as the text the API sent, and the save was refused with "expected
 *  number, received string". Every rate that reaches a line goes through here. */
export const rateOf = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** "19.25%" in English, "19,25 %" in French; no trailing zeros. Blank stays blank. */
export const rateText = (v: unknown, maxDecimals = 4): string => {
  const n = rateOf(v);
  if (n === null) return "";
  const locale = currentLocale();
  const text = n.toLocaleString(locale, { maximumFractionDigits: maxDecimals });
  return locale.startsWith("fr") ? `${text}\u00a0%` : `${text}%`;
};

/** "VAT 19.25%"; a zero rate says what it is for when the code does. */
export const vatName = (c: Pick<VatCode, "rate_percent"> & { code?: string | null }): string => {
  const rate = rateOf(c.rate_percent);
  if (rate === null) return tr("VAT");
  const name = `${tr("VAT")} ${rateText(rate)}`;
  return rate === 0 && /export/i.test(c.code ?? "") ? `${name} (${tr("Exports")})` : name;
};

/**
 * The choices a VAT box offers: one per rate, as named above. A company has two
 * codes at the standard rate (one for services, one for goods) and a box that
 * showed "VAT 19.25%" twice would ask a question nobody pricing can answer.
 * Of the codes that read the same, the one already on the line is offered, then
 * the preferred one, then the first.
 */
export function vatChoices(
  codes: VatCode[],
  { keep = null, prefer = null, zero = true }: { keep?: string | null; prefer?: string | null; zero?: boolean } = {},
): { tax_code_id: string; label: string }[] {
  const byName = new Map<string, VatCode>();
  const rank = (c: VatCode) => (c.tax_code_id === keep ? 2 : c.tax_code_id === prefer ? 1 : 0);
  for (const c of codes) {
    if (!zero && !rateOf(c.rate_percent) && c.tax_code_id !== keep) continue;
    const name = vatName(c);
    const held = byName.get(name);
    if (!held || rank(c) > rank(held)) byName.set(name, c);
  }
  return [...byName.entries()]
    .sort(([, a], [, b]) => (rateOf(b.rate_percent) ?? 0) - (rateOf(a.rate_percent) ?? 0))
    .map(([label, c]) => ({ tax_code_id: c.tax_code_id, label }));
}

/**
 * The VAT a line with no charge of its own starts with: the company's standard
 * rate. Undefined for a company that charges none. Before the server's answer
 * is in, the highest rate on the list, which is the standard one.
 */
export function defaultVat(codes: VatCode[], company?: CompanyVat | null): VatCode | undefined {
  if (company && !company.charged) return undefined;
  const known = company?.tax_code_id ? codes.find((c) => c.tax_code_id === company.tax_code_id) : undefined;
  if (known) return known;
  return [...codes]
    .filter((c) => (rateOf(c.rate_percent) ?? 0) > 0)
    .sort((a, b) => (rateOf(b.rate_percent) ?? 0) - (rateOf(a.rate_percent) ?? 0) || a.code.localeCompare(b.code))[0];
}

/** The VAT a charge picked from the dictionary starts with: its own sale rule's, else the default. */
export function vatOfCharge(
  hit: { sale_tax_code_id?: string | null } | null | undefined,
  codes: VatCode[],
  company?: CompanyVat | null,
): VatCode | undefined {
  if (company && !company.charged) return undefined;
  const own = hit?.sale_tax_code_id ? codes.find((c) => c.tax_code_id === hit.sale_tax_code_id) : undefined;
  return own ?? defaultVat(codes, company);
}

/** Does our VAT go on this line? A charge paid for the client never carries it. */
export function hasVat(l: { is_disbursement?: boolean; tax_code_id?: string | null }, codes: VatCode[]): boolean {
  if (l.is_disbursement || !l.tax_code_id) return false;
  const code = codes.find((c) => c.tax_code_id === l.tax_code_id);
  // One this screen could not load is on the line all the same.
  return !code || (rateOf(code.rate_percent) ?? 0) > 0;
}

/**
 * The VAT a line takes when its box is ticked: the rate its charge is sold at,
 * else the company's. Undefined for a company that charges none.
 */
export function vatWhenTicked(l: { sale_tax_rate_percent?: number | string | null }, codes: VatCode[], company?: CompanyVat | null): VatCode | undefined {
  const standard = defaultVat(codes, company);
  const own = rateOf(l.sale_tax_rate_percent);
  if (!standard || !own || own === rateOf(standard.rate_percent)) return standard;
  return codes.find((c) => rateOf(c.rate_percent) === own) ?? standard;
}

/** A line as `asksVatReason` reads it. `sale_tax_rate_percent` is the rate its charge is sold at. */
type VatLine = Parameters<typeof lineMoney.needsVatReason>[0] & {
  tax_code_id?: string | null;
  sale_tax_rate_percent?: number | string | null;
};

/**
 * True for a service with no VAT, or at 0 %, that neither its charge nor the
 * company explains: it says why before it is approved (owner, 23/12/2026).
 * The server asks the same (src/shared/finance/line-vat.js), and judges alone a
 * code this screen could not load.
 */
export function asksVatReason(l: VatLine, codes: VatCode[], company?: CompanyVat | null): boolean {
  const code = codes.find((c) => c.tax_code_id === l.tax_code_id);
  if (l.tax_code_id && !code) return false;
  return lineMoney.needsVatReason(l, { rate: code?.rate_percent, ruled: l.sale_tax_rate_percent, charged: company?.charged !== false });
}
