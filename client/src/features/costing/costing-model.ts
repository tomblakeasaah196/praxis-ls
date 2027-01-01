/**
 * The costing worksheet's model layer — no JSX, no React.
 *
 * These are the pure pieces the sheet, the line grid, the Suggest dialog and
 * the register all need: what a line looks like while it is being edited, how
 * a line is identified, how a sheet's money adds up, and how a status enum is
 * said out loud.
 *
 * They live in their own module for two reasons.
 *
 * 1. THE TWO KEYS MUST AGREE. `lineKey` (a line already on the sheet) and
 *    `suggestionKey` (a line being offered) are the same notion of identity —
 *    dictionary item plus container type, because a charge priced per box is
 *    several lines that share an item and differ only by equipment. If they
 *    ever drift, Suggest re-offers a charge that is already on the sheet and
 *    the importer silently duplicates it. Side by side, that drift is visible.
 *
 * 2. The register imports `statusLabel` and `COSTING_BASE`. Taking them from
 *    the sheet dragged the whole worksheet — grid, dialogs, Suggest — into the
 *    register's chunk, and tripped `react-refresh/only-export-components` on
 *    every module that mixed a component with a helper.
 */
import { rounding } from "@shared";
import { boxName } from "@/lib/container-types";
import { dictLabel, lineName } from "@/lib/dict-label";
import { tr, tv, currentLocale } from "@/lib/i18n";
import { amount } from "@/lib/format";
import { STD_RATE } from "@/lib/supplier-vat";
import { rateOf, rateText, type VatCode } from "@/lib/vat";
import * as api from "@/lib/costing-api";
import type { Tone } from "@/components/ui/pill";

export { rateOf, type VatCode };

/** Where a costing sheet lives. One route, whether it opens as a page or in a
 *  dialog — a pasted link has to land on the same sheet (FRONTEND_GUIDE §3.11). */
export const COSTING_BASE = "/costing/costing";

/** Statuses are said out loud, never shown raw. Nobody outside the schema
 *  should have to read `SUBMITTED_FOR_VALIDATION` on an A4 document
 *  (FRONTEND_GUIDE §5). */
const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  // Only costings the old flow left waiting for a validator (E2E-02).
  SUBMITTED_FOR_VALIDATION: "To Validate",
  SUBMITTED_FOR_APPROVAL: "Waiting for Approval",
  APPROVED_LOCKED: "Approved",
  UNLOCK_REQUESTED: "Unlock Requested",
  REJECTED: "Rejected",
};

export const statusLabel = (s?: string | null) =>
  tr(STATUS_LABEL[String(s || "")] || String(s || ""));

/** An approver sent it back and nobody has submitted it since. */
const cameBack = (c: Pick<api.Costing, "sent_back" | "sent_back_at">) => Boolean(c.sent_back || c.sent_back_at);

/** Where a costing stands. One sent back is a draft again, and says so. */
export const stateLabel = (c: Pick<api.Costing, "status" | "sent_back" | "sent_back_at">) =>
  cameBack(c) ? tr("Sent Back") : statusLabel(c.status);

/** Its colour: the caller's own for the status, red for one to correct. */
export const stateTone = (c: Pick<api.Costing, "status" | "sent_back" | "sent_back_at">, tone: (s?: string | null) => Tone): Tone =>
  cameBack(c) ? "bad" : tone(c.status);

/** What a suggested line is keyed by while it is being ticked. Must stay equal
 *  to `lineKey` below — see (1) at the top of this file. */
export const suggestionKey = (l: api.SuggestedLine) =>
  `${l.dictionary_item_id}|${l.container_type_ref_id || "-"}`;


/** "4,500,000" and "1", never "4500000" or "1.0000"; blank stays blank. */
export const qtyText = (v: unknown, maxDecimals = 4): string => {
  const n = rateOf(v);
  return n === null ? "" : n.toLocaleString(currentLocale(), { maximumFractionDigits: maxDecimals });
};

/** What the line was, for each of its figures that moved. */
export function figureWords(was: api.CostingLineFigures, is: Omit<api.CostingLineFigures, "amount">, currency: string): string[] {
  return [
    was.qty !== is.qty && tv("Quantity was {{n}}", { n: qtyText(was.qty) }),
    was.unit_cost !== is.unit_cost && tv("Unit cost was {{amount}}", { amount: amount(was.unit_cost, currency) }),
    was.supplier_vat !== is.supplier_vat && tv("Supplier's VAT was {{amount}}", { amount: amount(was.supplier_vat, currency) }),
    was.is_disbursement !== is.is_disbursement && (was.is_disbursement ? tr("It was paid for the client") : tr("It was a cost of our own")),
    was.label !== is.label && tv("It was called {{name}}", { name: was.label || tr("line") }),
    was.family !== is.family && tr("It moved to another family"),
  ].filter((s): s is string => Boolean(s));
}

export const unchangedWords = (n: number) => (n === 1 ? tr("1 line unchanged") : tv("{{n}} lines unchanged", { n }));

/**
 * What a person typed, as a number. Spaces and thousands separators are
 * dropped; a lone comma is read as the decimal mark (French), unless it is
 * plainly grouping ("4,500,000"). `undefined` = not a number yet, so the box
 * keeps the text and the line keeps its last good value.
 */
export function parseTyped(raw: string): number | null | undefined {
  const t = raw.replace(/[\s\u00a0\u202f]/g, "");
  if (t === "") return null;
  let norm = t;
  if (t.includes(",") && t.includes(".")) norm = t.replace(/,/g, "");
  else if (/^-?\d{1,3}(,\d{3})+$/.test(t)) norm = t.replace(/,/g, "");
  else if (t.includes(",")) norm = t.replace(",", ".");
  const n = Number(norm);
  return Number.isFinite(n) ? n : undefined;
}

/** A rate as a person reads it: "19.25%", in the reader's own number format. */
export const pct = (v: unknown): string => rateText(v);

/** The "No VAT" choice in a line's box for the supplier's VAT: rate 0, no code. */
export const NO_VAT = "none";

/**
 * Which choice the box for the supplier's VAT shows (E2E-10). Keyed by TAX CODE, not
 * by rate: "No VAT" and the export code are both 0%, and keying by rate reloaded
 * a line saved as "No VAT" as an export. A line saved before 15600 carries only
 * a rate, so it is matched to the first code with that rate, and 0% with no
 * code is "No VAT". A rate no code carries is shown as itself (`rate:<n>`).
 */
export const supplierVatChoice = (l: LineDraft, codes: VatCode[]): string => {
  if (l.upstream_vat_tax_code_id && codes.some((c) => c.tax_code_id === l.upstream_vat_tax_code_id))
    return l.upstream_vat_tax_code_id;
  const rate = rateOf(l.upstream_vat_rate_percent);
  if (rate === null || rate === 0) return NO_VAT;
  const byRate = codes.find((c) => rateOf(c.rate_percent) === rate);
  return byRate ? byRate.tax_code_id : `rate:${rate}`;
};

/**
 * The VAT a line's supplier charges us, in words, the same on every screen
 * (E2E-07, E2E-10): "Supplier VAT 19.25%", or "No VAT" when there is none. An
 * amount typed off a bill says so. Never "(PT)" (owner, 17/12/2026), never the
 * code behind the rate, and never a VAT of ours: the quotation adds that.
 */
export const vatWords = (l: LineDraft, codes: VatCode[]): string => {
  if (l.vat_mode === "AMOUNT") return Number(l.upstream_vat_amount) > 0 ? tr("Supplier VAT, typed amount") : tr("No VAT");
  if (supplierVatChoice(l, codes) === NO_VAT) return tr("No VAT");
  return `${tr("Supplier VAT")} ${pct(l.upstream_vat_rate_percent)}`.trim();
};

/** Nobody has said what this charge costs. A 0 somebody typed is a price. */
export const noPrice = (l: Pick<LineDraft, "unit_cost">) => l.unit_cost === null || l.unit_cost === undefined;

/** The charges still to price before the sheet can be submitted. A row nobody has picked a charge on is not one. */
export const toPrice = (lines: LineDraft[]) =>
  lines.filter((l) => (l.label || l.dictionary_item_id) && noPrice(l));

/** What a line comes to before VAT. Here and below, `decimals` are the sheet's currency's. */
export const lineNet = (l: LineDraft, decimals: number): number =>
  rounding.round((Number(l.qty) || 0) * (Number(l.unit_cost) || 0), decimals);

/** The VAT the line's supplier charges us, as an amount. */
export const lineVat = (l: LineDraft, decimals: number): number => rounding.round(l.upstream_vat_amount, decimals);

/** Is that VAT part of the cost? On a charge paid for the client it is, and on
 *  every line of a company that charges no VAT, which recovers none (16642). */
export const vatIsCost = (l: LineDraft): boolean => Boolean(l.is_disbursement || l.vat_not_recovered);

/** Of that VAT, what we get back: it is billed on a service of ours, so it is
 *  in the cash to pay and not in the cost (costing.rules `lineAmounts`). */
export const lineRecovered = (l: LineDraft, decimals: number): number => (vatIsCost(l) ? 0 : lineVat(l, decimals));

/** How a line's supplier VAT is being entered: a rate the standard case
 *  derives the amount from, or a free-text amount for the rare bill whose VAT
 *  is not a clean rate. Client-only — the server reads the rate and amount. */
export type VatMode = "RATE" | "AMOUNT";

/** The line at `from` goes to `to`; the lines between shift by one (COST-4). Past either end is that end. */
export function moveTo<T>(rows: T[], from: number, to: number): T[] {
  const at = Math.min(Math.max(to, 0), rows.length - 1);
  const next = [...rows];
  next.splice(at, 0, ...next.splice(from, 1));
  return next;
}

/** One line as the worksheet holds it while being edited. */
export type LineDraft = {
  dictionary_item_id?: string;
  label: string;
  qty: number | null;
  unit_cost: number | null;
  is_disbursement: boolean;
  container_type_ref_id?: string | null;
  container_type_label?: string | null;
  /** The VAT the supplier charges us, on any line (16640). On a débours it is
   *  part of the cost; on a service of ours we recover it. */
  upstream_vat_amount?: number | null;
  /** 12768 — the rate that derived the amount above (default TVA_STD on a
   *  débours). Null in free-text mode. */
  upstream_vat_rate_percent?: number | null;
  /** 15600 (E2E-10) — the code that rate was picked as. Null = No VAT. */
  upstream_vat_tax_code_id?: string | null;
  /** This company recovers no VAT, so that VAT is part of the cost. The server says it. */
  vat_not_recovered?: boolean;
  /** Which of the two boxes the supplier's VAT is entered through. */
  vat_mode?: VatMode;
  /** True when the catalogue says this charge discloses its upstream VAT. */
  disbursement_vat_transparent?: boolean;
  /** Display only: where the price came from, so a number nobody can explain
   *  never reaches an approver. */
  price_note?: string | null;
  item_code?: string | null;
  /** Client-only: this line's unit cost in XAF, unrounded, when it is known —
   *  from the rate card, or pinned the first time the sheet's currency or rate
   *  changes. Converting always starts from it, so XAF → EUR → XAF lands back
   *  on the figure it started from. Cleared when a person types a unit cost. */
  base_unit_cost?: number | null;
  /** Same, for a supplier's VAT typed as a free amount (AMOUNT mode). */
  base_upstream_vat?: number | null;
  /** 14130: this line's family on the client documents, when the pricer moved
   *  it; null = the catalogue's heading (below). Saved and carried through. */
  client_heading?: string | null;
  /** The catalogue's default heading — read-only, for display and grouping. */
  client_heading_code?: string | null;
  client_heading_fr?: string | null;
  client_heading_en?: string | null;
};

export const BLANK_LINE: LineDraft = {
  label: "",
  qty: 1,
  unit_cost: null,
  is_disbursement: false,
};

/** A price for one keeps two decimals in every currency; so does a sum of rounded amounts, whose dust this drops. */
const round2 = (n: number) => Math.round(n * 100) / 100;
/** The supplier's VAT a rate comes to, on the line's net. */
export const supplierVatFromRate = (l: LineDraft, rate: number, decimals: number): number =>
  rounding.percentOf(lineNet(l, decimals), rate, decimals);

/**
 * Give a freshly-created débours its supplier's VAT (12768). Applied only where a
 * line is BORN — added by hand, picked from the catalogue, imported from Suggest
 * — never on a saved line being re-loaded, so it cannot undo a choice already
 * made. It defaults to rate mode at the standard rate; a rate the user has
 * already set is left alone. A service of ours starts with none: whether the
 * supplier behind it bills VAT is on their bill, and the VAT we sell it at is the
 * quotation's (16640).
 */
export const withVatDefault = (l: LineDraft, def: VatCode | undefined, decimals: number): LineDraft => {
  // A number, always (E2E-01): the code's rate arrives as text.
  const rate = rateOf(def?.rate_percent) ?? STD_RATE;
  if (l.is_disbursement) {
    if (l.upstream_vat_rate_percent != null)
      return { ...l, vat_mode: "RATE", upstream_vat_rate_percent: rateOf(l.upstream_vat_rate_percent) };
    if (l.upstream_vat_amount != null) return { ...l, vat_mode: "AMOUNT" };
    // E2E-07 (owner, 17/12/2026): the supplier's VAT defaults to the standard
    // rate for now; the accountant decides later. The line SAYS so.
    return {
      ...l,
      vat_mode: "RATE",
      upstream_vat_rate_percent: rate,
      upstream_vat_tax_code_id: def?.tax_code_id ?? null,
      upstream_vat_amount: supplierVatFromRate(l, rate, decimals),
    };
  }
  return l;
};

/** Identity across an edit — the same pair the server diffs on. */
export const lineKey = (l: LineDraft) =>
  `${l.dictionary_item_id || `label:${l.label.trim().toLowerCase()}`}|${l.container_type_ref_id || "-"}`;

/** A suggested line, as the worksheet holds it. */
export const fromSuggestion = (s: api.SuggestedLine): LineDraft => ({
  dictionary_item_id: s.dictionary_item_id,
  label: dictLabel({ label_en: s.label_en ?? s.label, label_fr: s.label_fr }) || s.label,
  qty: s.qty,
  unit_cost: s.unit_cost,
  is_disbursement: s.is_disbursement,
  container_type_ref_id: s.container_type_ref_id,
  container_type_label: boxName(s) || s.container_type_label,
  disbursement_vat_transparent: s.disbursement_vat_transparent,
  item_code: s.item_code,
  base_unit_cost: s.unit_cost_xaf ?? null,
  client_heading_code: s.client_heading_code ?? null,
  client_heading_fr: s.client_heading_fr ?? null,
  client_heading_en: s.client_heading_en ?? null,
  price_note: priceNote(s),
});

/**
 * Where a price came from, in words — and, when it was converted into the
 * sheet's currency, the figure it was converted FROM. The approver sees
 * "From the rate card · 72 700 XAF", so a number in EUR is never a mystery.
 */
export function priceNote(p: {
  price_source?: string | null;
  source_unit_cost?: number | null;
  source_currency?: string | null;
}): string | null {
  const from =
    p.source_unit_cost !== null && p.source_unit_cost !== undefined && p.source_currency
      ? `${amount(p.source_unit_cost)} ${p.source_currency}`
      : null;
  if (p.price_source === "NO_FX")
    return `${tr("No exchange rate on file for")} ${p.source_currency}: ${from}`;
  const where =
    p.price_source === "EXPENSE_RATE"
      ? tr("From the rate card")
      : p.price_source === "CATALOGUE_DEFAULT"
        ? tr("Catalogue default")
        : null;
  if (!where) return null;
  return from ? `${where} · ${from}` : where;
}

/**
 * Put every line into a new sheet currency / rate AT ONCE (meeting 5).
 *
 * A costing has one currency and one rate — "1 <currency> = rate XAF" — and
 * each line is in that currency. Changing either changes every line: each is
 * taken to XAF (its pinned `base_unit_cost`, or its current figure × the OLD
 * rate) and divided by the NEW rate. The XAF figure is kept on the line, so
 * a second change starts from the same place instead of compounding rounding.
 *
 * A supplier's VAT in RATE mode needs no conversion — it is re-derived from the
 * converted net. One typed as a free AMOUNT is converted the same way.
 * `decimals` are the new currency's.
 */
export function convertLines(
  lines: LineDraft[],
  oldRateToXaf: number,
  newRateToXaf: number,
  decimals: number,
): LineDraft[] {
  const from = oldRateToXaf > 0 ? oldRateToXaf : 1;
  const to = newRateToXaf > 0 ? newRateToXaf : 1;
  if (from === to) return lines;
  return lines.map((l) => {
    const baseUnit =
      l.base_unit_cost ?? (l.unit_cost === null ? null : Number(l.unit_cost || 0) * from);
    const next: LineDraft = {
      ...l,
      base_unit_cost: baseUnit,
      unit_cost: baseUnit === null ? null : round2(baseUnit / to),
    };
    if (l.upstream_vat_amount !== null && l.upstream_vat_amount !== undefined) {
      if (l.vat_mode === "AMOUNT") {
        const baseVat = l.base_upstream_vat ?? Number(l.upstream_vat_amount) * from;
        next.base_upstream_vat = baseVat;
        next.upstream_vat_amount = rounding.round(baseVat / to, decimals);
      } else if (l.upstream_vat_rate_percent !== null && l.upstream_vat_rate_percent !== undefined) {
        next.upstream_vat_amount = supplierVatFromRate(next, l.upstream_vat_rate_percent, decimals);
      }
    }
    return next;
  });
}

/** A saved line, as the worksheet holds it. */
export const fromSaved = (l: api.CostingLine): LineDraft => ({
  dictionary_item_id: l.dictionary_item_id,
  // The catalogue's name in the reader's language, as the printed sheet does:
  // an English approver opens a sheet a French colleague filled in.
  label: lineName(l),
  // Postgres numerics arrive as text ("1.0000"): numbers from here on, so the
  // sheet shows "1", not "1.0000" (E2E-33), and saves numbers (E2E-01).
  qty: rateOf(l.qty) ?? 1,
  unit_cost: l.price_missing ? null : rateOf(l.unit_cost) ?? 0,
  is_disbursement: l.is_disbursement === true,
  container_type_ref_id: l.container_type_ref_id,
  container_type_label: boxName(l) || null,
  upstream_vat_amount: rateOf(l.upstream_vat_amount),
  upstream_vat_rate_percent: rateOf(l.upstream_vat_rate_percent),
  upstream_vat_tax_code_id: l.upstream_vat_tax_code_id ?? null,
  vat_not_recovered: l.vat_not_recovered === true,
  // Which box to show it in: rate if it was priced from one, otherwise the
  // free-text amount it carries.
  vat_mode: l.upstream_vat_rate_percent != null || l.upstream_vat_amount == null ? "RATE" : "AMOUNT",
  disbursement_vat_transparent: l.disbursement_vat_transparent ?? undefined,
  item_code: l.item_code,
  client_heading: l.client_heading ?? null,
  client_heading_code: l.client_heading_code ?? null,
  client_heading_fr: l.client_heading_fr ?? null,
  client_heading_en: l.client_heading_en ?? null,
});

/** The payload shape the API takes. */
export const toPayload = (l: LineDraft) => ({
  dictionary_item_id: l.dictionary_item_id,
  label: l.label,
  qty: Number(l.qty) || 1,
  // Null, not 0: nobody has priced it, and it cannot be submitted until somebody does.
  unit_cost: noPrice(l) ? null : Number(l.unit_cost) || 0,
  // The VAT we sell it at is not said here: the server keeps the line's own, or
  // reads the charge's sale rule, for the quotation to add (16640).
  is_disbursement: l.is_disbursement,
  container_type_ref_id: l.container_type_ref_id || null,
  // The server derives the amount from the rate when a rate is present, so a
  // rate mode line need not trust the amount it also sends; a free-text (AMOUNT)
  // line sends no rate.
  // Numbers, never the text a rate arrived as (E2E-01).
  upstream_vat_rate_percent: l.vat_mode !== "AMOUNT" ? rateOf(l.upstream_vat_rate_percent) : null,
  upstream_vat_tax_code_id: l.vat_mode !== "AMOUNT" ? (l.upstream_vat_tax_code_id || null) : null,
  upstream_vat_amount: rateOf(l.upstream_vat_amount),
  client_heading: l.client_heading && l.client_heading.trim() ? l.client_heading.trim() : null,
});

/** What a sheet adds up to, as its footer shows it. */
export type SheetTotals = Pick<
  NonNullable<api.Costing["totals"]>,
  "service_cost" | "disbursement_total" | "total_ht" | "vat_total" | "total_ttc" | "upstream_vat_total" | "recoverable_vat" | "cash_budget"
>;

/**
 * The footer arithmetic, computed the same way the server computes it
 * (costing.rules.computeCosting — keep the two in step).
 *
 * The planned cost (`total_ttc`) is a service before VAT and a disbursement with
 * the VAT its supplier charges, like every other planned cost of the file. The
 * supplier's VAT on a service of ours is recovered: it is in the cash budget and
 * not in the cost (16640), unless the company recovers none (16642). Each line is rounded, then added up.
 */
export function computeTotals(lines: LineDraft[], decimals: number): SheetTotals {
  const sum = (of: (l: LineDraft) => number) => round2(lines.reduce((total, l) => total + of(l), 0));
  const service = sum((l) => (l.is_disbursement ? 0 : lineNet(l, decimals)));
  const disbursement = sum((l) => (l.is_disbursement ? lineNet(l, decimals) : 0));
  const vat = sum((l) => (vatIsCost(l) ? lineVat(l, decimals) : 0));
  const recovered = sum((l) => lineRecovered(l, decimals));
  const cost = round2(service + disbursement + vat);
  return {
    service_cost: service,
    disbursement_total: disbursement,
    total_ht: round2(service + disbursement),
    vat_total: vat,
    total_ttc: cost,
    upstream_vat_total: vat,
    recoverable_vat: recovered,
    cash_budget: round2(cost + recovered),
  };
}
