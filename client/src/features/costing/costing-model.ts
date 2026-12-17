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
import { dictLabel } from "@/lib/dict-label";
import { tr, tv, currentLocale } from "@/lib/i18n";
import { amount, num } from "@/lib/format";
import * as api from "@/lib/costing-api";

/** Where a costing sheet lives. One route, whether it opens as a page or in a
 *  dialog — a pasted link has to land on the same sheet (FRONTEND_GUIDE §3.11). */
export const COSTING_BASE = "/costing/costing";

/** Statuses are said out loud, never shown raw. Nobody outside the schema
 *  should have to read `SUBMITTED_FOR_VALIDATION` on an A4 document
 *  (FRONTEND_GUIDE §5). */
const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  // Only costings the old flow left waiting for a validator (E2E-02).
  SUBMITTED_FOR_VALIDATION: "To validate",
  SUBMITTED_FOR_APPROVAL: "Waiting for approval",
  APPROVED_LOCKED: "Approved",
  UNLOCK_REQUESTED: "Unlock requested",
  REJECTED: "Rejected",
};

export const statusLabel = (s?: string | null) =>
  tr(STATUS_LABEL[String(s || "")] || String(s || ""));

/** What a suggested line is keyed by while it is being ticked. Must stay equal
 *  to `lineKey` below — see (1) at the top of this file. */
export const suggestionKey = (l: api.SuggestedLine) =>
  `${l.dictionary_item_id}|${l.container_type_ref_id || "-"}`;


/** The standard rate, as a last-resort default when the tax-code list has not
 *  loaded yet. The real TVA_STD from the catalogue is preferred everywhere it
 *  is available (see `defaultVatCode`). */
export const STD_RATE = 19.25;

/** A sales tax code as the worksheet holds it. `rate_percent` arrives from
 *  Postgres as text ("19.25"); read it through `rateOf`, never directly. */
export type VatCode = { tax_code_id: string; code: string; rate_percent?: number | string | null };

/** A rate as a number, or null. E2E-01: a code's rate was carried onto the
 *  line as the text the API sent, and the save was refused with "expected
 *  number, received string". Every rate that reaches a line goes through here. */
export const rateOf = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** "4,500,000" and "1", never "4500000" or "1.0000"; blank stays blank. */
export const qtyText = (v: unknown, maxDecimals = 4): string => {
  const n = rateOf(v);
  return n === null ? "" : n.toLocaleString(currentLocale(), { maximumFractionDigits: maxDecimals });
};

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
export const pct = (v: unknown): string => {
  const n = rateOf(v);
  return n === null ? "" : `${num(n)}%`;
};

/** The default a new VAT control lands on: TVA_STD, by code then by rate, else
 *  the first available (Q — "all VAT controls default to TVA_STD 19.25%"). */
export const defaultVatCode = (codes: VatCode[]): VatCode | undefined =>
  codes.find((c) => c.code === "TVA_STD")
  || codes.find((c) => rateOf(c.rate_percent) === STD_RATE)
  || codes[0];

/** The "No VAT" choice in a disbursement's VAT box: rate 0, no code. */
export const NO_VAT = "none";

/**
 * Which choice a disbursement's VAT box shows (E2E-10). Keyed by TAX CODE, not
 * by rate: "No VAT" and TVA_EXPORT are both 0%, and keying by rate reloaded a
 * line saved as "No VAT" as TVA_EXPORT. A line saved before 15560 carries only
 * a rate, so it is matched to the first code with that rate, and 0% with no
 * code is "No VAT". A rate no code carries is shown as itself (`rate:<n>`).
 */
export const deboursVatChoice = (l: LineDraft, codes: VatCode[]): string => {
  if (l.upstream_vat_tax_code_id && codes.some((c) => c.tax_code_id === l.upstream_vat_tax_code_id))
    return l.upstream_vat_tax_code_id;
  const rate = rateOf(l.upstream_vat_rate_percent);
  if (rate === null || rate === 0) return NO_VAT;
  const byRate = codes.find((c) => rateOf(c.rate_percent) === rate);
  return byRate ? byRate.tax_code_id : `rate:${rate}`;
};

/**
 * The VAT a line carries, in words, the same on every screen (E2E-07, E2E-10):
 * "Supplier VAT TVA_STD 19.25%" on a disbursement, "TVA_STD 19.25%" on a
 * service line, "No VAT" when there is none. A disbursement's VAT typed as an
 * amount says so. Never "(PT)" (owner, 17/12/2026).
 */
export const vatWords = (l: LineDraft, codes: VatCode[]): string => {
  if (l.is_disbursement) {
    if (l.vat_mode === "AMOUNT")
      return Number(l.upstream_vat_amount) > 0 ? tr("Supplier VAT, typed amount") : tr("No VAT");
    const choice = deboursVatChoice(l, codes);
    if (choice === NO_VAT) return tr("No VAT");
    const code = codes.find((c) => c.tax_code_id === choice);
    const rate = rateOf(l.upstream_vat_rate_percent);
    return `${tr("Supplier VAT")} ${code ? `${code.code} ` : ""}${pct(rate)}`.trim();
  }
  if (!l.tax_code_id) return tr("No VAT");
  const code = codes.find((c) => c.tax_code_id === l.tax_code_id);
  return `${code?.code ?? ""} ${pct(l.tax_rate_percent ?? code?.rate_percent)}`.trim();
};

/** A line's VAT amount: the supplier's on a disbursement, ours on a service. */
export const lineVat = (l: LineDraft): number => {
  if (l.is_disbursement) return Number(l.upstream_vat_amount) || 0;
  const net = (Number(l.qty) || 0) * (Number(l.unit_cost) || 0);
  return Math.round(net * (rateOf(l.tax_rate_percent) ?? 0)) / 100;
};

/** How a disbursement line's VAT is being entered: a rate the standard case
 *  derives the amount from, or a free-text amount for the rare bill whose VAT
 *  is not a clean rate. Client-only — the server reads the rate and amount. */
export type VatMode = "RATE" | "AMOUNT";

/** One line as the worksheet holds it while being edited. */
export type LineDraft = {
  dictionary_item_id?: string;
  label: string;
  qty: number | null;
  unit_cost: number | null;
  is_disbursement: boolean;
  tax_code_id?: string | null;
  tax_rate_percent?: number | null;
  container_type_ref_id?: string | null;
  container_type_label?: string | null;
  /** The supplier's own VAT on a débours. 12768: now BUDGETED into the sheet's
   *  VAT and TTC, shown as "Supplier VAT". Only ever set on a disbursement line. */
  upstream_vat_amount?: number | null;
  /** 12768 — the rate that derived the amount above (default TVA_STD). Null in
   *  free-text mode. Only ever set on a disbursement line. */
  upstream_vat_rate_percent?: number | null;
  /** 15560 (E2E-10) — the code that rate was picked as. Null = No VAT. */
  upstream_vat_tax_code_id?: string | null;
  /** Which of the two boxes a débours line's VAT is entered through. */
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
  /** Same, for a débours VAT typed as a free amount (AMOUNT mode). */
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
  unit_cost: 0,
  is_disbursement: false,
};

/** The VAT a débours line's rate implies, from its net. */
const round2 = (n: number) => Math.round(n * 100) / 100;
export const deboursVatFromRate = (l: LineDraft, rate: number): number =>
  round2((Number(l.qty) || 0) * (Number(l.unit_cost) || 0) * (rate / 100));

/**
 * Give a freshly-created line its default VAT (12768). Applied only where a line
 * is BORN — added by hand, picked from the catalogue, imported from Suggest —
 * never on a saved line being re-loaded, so it cannot undo a choice already
 * made. A débours defaults to rate mode at TVA_STD; a service line whose VAT was
 * never decided (undefined/null) defaults to TVA_STD too. A rate the catalogue
 * or the user has already set is left alone.
 */
export const withVatDefault = (l: LineDraft, def?: VatCode): LineDraft => {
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
      upstream_vat_amount: deboursVatFromRate(l, rate),
    };
  }
  if (l.tax_code_id) return { ...l, tax_rate_percent: rateOf(l.tax_rate_percent) }; // already carries a real code
  if (!def) return l; // codes not loaded yet — leave it for the next pass
  return { ...l, tax_code_id: def.tax_code_id, tax_rate_percent: rate };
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
  tax_code_id: s.tax_code_id,
  tax_rate_percent: rateOf(s.tax_rate_percent),
  container_type_ref_id: s.container_type_ref_id,
  container_type_label: s.container_type_label,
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
 * A débours VAT in RATE mode needs no conversion — it is re-derived from the
 * converted net. One typed as a free AMOUNT is converted the same way.
 */
export function convertLines(
  lines: LineDraft[],
  oldRateToXaf: number,
  newRateToXaf: number,
): LineDraft[] {
  const from = oldRateToXaf > 0 ? oldRateToXaf : 1;
  const to = newRateToXaf > 0 ? newRateToXaf : 1;
  if (from === to) return lines;
  const round2 = (n: number) => Math.round(n * 100) / 100;
  return lines.map((l) => {
    const baseUnit =
      l.base_unit_cost ?? (l.unit_cost === null ? null : Number(l.unit_cost || 0) * from);
    const next: LineDraft = {
      ...l,
      base_unit_cost: baseUnit,
      unit_cost: baseUnit === null ? null : round2(baseUnit / to),
    };
    if (l.is_disbursement && l.upstream_vat_amount !== null && l.upstream_vat_amount !== undefined) {
      if (l.vat_mode === "AMOUNT") {
        const baseVat = l.base_upstream_vat ?? Number(l.upstream_vat_amount) * from;
        next.base_upstream_vat = baseVat;
        next.upstream_vat_amount = round2(baseVat / to);
      } else if (l.upstream_vat_rate_percent !== null && l.upstream_vat_rate_percent !== undefined) {
        next.upstream_vat_amount = deboursVatFromRate(next, l.upstream_vat_rate_percent);
      }
    }
    return next;
  });
}

/** A saved line, as the worksheet holds it. */
export const fromSaved = (l: api.CostingLine): LineDraft => ({
  dictionary_item_id: l.dictionary_item_id,
  label: l.label || "",
  // Postgres numerics arrive as text ("1.0000"): numbers from here on, so the
  // sheet shows "1", not "1.0000" (E2E-33), and saves numbers (E2E-01).
  qty: rateOf(l.qty) ?? 1,
  unit_cost: rateOf(l.unit_cost) ?? 0,
  is_disbursement: l.is_disbursement === true,
  tax_code_id: l.tax_code_id,
  tax_rate_percent: rateOf(l.tax_rate_percent),
  container_type_ref_id: l.container_type_ref_id,
  container_type_label: l.container_type_code,
  upstream_vat_amount: rateOf(l.upstream_vat_amount),
  upstream_vat_rate_percent: rateOf(l.upstream_vat_rate_percent),
  upstream_vat_tax_code_id: l.upstream_vat_tax_code_id ?? null,
  // Which box to show a saved débours in: rate if it was priced from one,
  // otherwise the free-text amount it carries.
  vat_mode: l.is_disbursement
    ? (l.upstream_vat_rate_percent != null || l.upstream_vat_amount == null ? "RATE" : "AMOUNT")
    : undefined,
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
  unit_cost: Number(l.unit_cost) || 0,
  is_disbursement: l.is_disbursement,
  tax_code_id: l.is_disbursement ? undefined : l.tax_code_id || undefined,
  container_type_ref_id: l.container_type_ref_id || null,
  // The server derives the amount from the rate when a rate is present, so a
  // rate mode line need not trust the amount it also sends; a free-text (AMOUNT)
  // line sends no rate. Both null on a service line.
  // Numbers, never the text a rate arrived as (E2E-01).
  upstream_vat_rate_percent:
    l.is_disbursement && l.vat_mode !== "AMOUNT" ? rateOf(l.upstream_vat_rate_percent) : null,
  upstream_vat_tax_code_id:
    l.is_disbursement && l.vat_mode !== "AMOUNT" ? (l.upstream_vat_tax_code_id || null) : null,
  upstream_vat_amount: l.is_disbursement ? rateOf(l.upstream_vat_amount) : null,
  client_heading: l.client_heading && l.client_heading.trim() ? l.client_heading.trim() : null,
});

/**
 * The footer arithmetic, computed the same way the server computes it
 * (costing.rules.computeCosting — keep the two in step).
 *
 * 12768: a disbursement's VAT is BUDGETED. Its net is in HT, its supplier VAT
 * is in the VAT total and the TTC like any other line, and `upstream_vat_total`
 * is a memo naming how much of that VAT is the suppliers' own.
 */
export function computeTotals(lines: LineDraft[]) {
  let service = 0;
  let disbursement = 0;
  let serviceVat = 0;
  let upstream = 0;
  for (const l of lines) {
    const amt = (Number(l.qty) || 0) * (Number(l.unit_cost) || 0);
    if (l.is_disbursement) {
      disbursement += amt;
      upstream += Number(l.upstream_vat_amount) || 0;
    } else {
      service += amt;
      serviceVat += (amt * (rateOf(l.tax_rate_percent) ?? 0)) / 100;
    }
  }
  const r = (n: number) => Math.round(n * 100) / 100;
  const ht = r(service + disbursement);
  const vat = r(r(serviceVat) + r(upstream));
  return {
    service_cost: r(service),
    disbursement_total: r(disbursement),
    total_ht: ht,
    vat_total: vat,
    total_ttc: r(ht + vat),
    upstream_vat_total: r(upstream),
  };
}

/**
 * Whom an approval waits on, in the owner's words (E2E-02): "Waiting for CEO
 * approval" for a role, "Waiting for approval from Awa Njoya" for a person,
 * "Waiting for approval" when the task names neither.
 */
export function waitingWords(a?: api.Costing["approval"] | null): string {
  if (a?.role_name) return tv("Waiting for {{role}} approval", { role: a.role_name });
  if (a?.user_name) return tv("Waiting for approval from {{name}}", { name: a.user_name });
  return tr("Waiting for approval");
}
