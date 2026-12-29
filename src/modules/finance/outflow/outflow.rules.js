/**
 * Outflows (MOD-77, Transact restructure §6, TRX-50 to TRX-56): pure rules.
 *
 * An OUTFLOW is money that left the company for good (§2.2). Two things are:
 *
 *   1. A DIRECT PAYMENT: an instalment of a payment request that is not a cash
 *      advance, on its payment date. One row per request line, the line's share
 *      of the instalment split exactly the way the disbursement split it
 *      (cash_request.rules.paymentShares), so a row is what that line cost, its
 *      VAT included.
 *   2. A JUSTIFIED ADVANCE LINE: one debit leg of the entry that retired a cash
 *      advance against a receipt (Dr 6xx / 4731 / 2x, Cr 581), on the receipt
 *      date, and the write-off of one (Dr 658 / Cr 581).
 *
 * NOT outflows, and never rows: paying a cash advance out (Dr 581 / Cr 52x, the
 * money is still the company's), unspent cash returned (Dr 57x / Cr 581), an
 * advance aged into a staff receivable (Dr 4211 / Cr 581, the person owes it,
 * §10 default 7), a treasury transfer (Dr 585), and money coming in.
 *
 * Every row gets a FAMILY and SUB-FAMILY derived from what asked for the money
 * (§6.2); Finance can move one line elsewhere, and that is a label on the
 * report only. Nothing here posts, and nothing a person does on the report
 * changes the ledger.
 */
"use strict";

const { outflow, rounding: { round } } = require("@praxis/shared");
const { paymentShares } = require("../../costing/cash_request/cash_request.rules");
const { spread } = require("../../../shared/finance/foreign-currency");

const { FAMILIES, SUB_FAMILIES, FAMILY_LABEL, SUB_FAMILY_LABEL } = outflow;
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/** Where a request came from when nobody raised it on a screen (15540). */
const ORIGINS = ["LEGACY_OFFICE_EXPENSE"];

/** The line key an override names (15540): one request line, or one leg. */
const lineKey = {
  requestLine: (id) => "line:" + id,
  leg: (journalLineId) => "jl:" + journalLineId,
};
const LINE_KEY = /^(line|jl):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isLineKey = (k) => LINE_KEY.test(String(k || ""));

/** The old office expense categories that are rent or a utility bill. */
const RENT_UTILITY_CATEGORIES = ["RENT", "UTILITIES"];
/**
 * Accounts that are rent or a utility on the seeded SYSCOHADA chart: 6221 rent,
 * 6282 water and electricity, 6052 electricity on the plain plan. A tenant
 * whose chart differs moves a line with an override.
 */
const RENT_UTILITY_ACCOUNTS = ["6221", "6282", "6052"];

/** What a loan's repayment request calls its lines (debt.request.js): the interest is owed on the lender's account too, so its account cannot tell. */
const LOAN_COST_LINES = ["Interest", "Penalty", "Fees"];

const starts = (acct, prefixes) => prefixes.some((p) => acct.startsWith(p));

/** An administrative line's sub-family, from its account or the old category. */
function administrativeSub(acct, legacyCategory) {
  if (RENT_UTILITY_CATEGORIES.includes(String(legacyCategory || "").toUpperCase())) return "RENT_UTILITIES";
  if (starts(acct, RENT_UTILITY_ACCOUNTS)) return "RENT_UTILITIES";
  if (starts(acct, ["66", "42"])) return "SALARIES";
  if (starts(acct, ["64", "44"])) return "TAXES";
  if (starts(acct, ["631"])) return "BANK_CHARGES";
  return "OTHER";
}

/** An asset's sub-family, from its SYSCOHADA class 2 account. */
function investingSub(acct) {
  if (acct.startsWith("245")) return "VEHICLES";
  if (acct.startsWith("23")) return "BUILDINGS";
  if (acct.startsWith("24")) return "EQUIPMENT";
  return "OTHER";
}

/**
 * §6.2, one row at a time. Returns { family, sub_family, basis }: `basis` says
 * in words why, so the row detail can show it.
 *
 * The order matters where two rules could both apply:
 *   · a write-off is Administrative whatever the advance was for (§10.7);
 *   · a loan instalment's principal (class 1) and interest (67x) are Financing
 *     (§10.8), and a class 1 account is Financing whatever asked;
 *   · an asset (class 2) is Investing whatever asked;
 *   · then the source kinds that name their own family;
 *   · then a file: the request's operations file, or the line's own;
 *   · everything else is the office's own running cost.
 */
function deriveFamily(r = {}) {
  const acct = String(r.account_code || "");
  const kind = String(r.source_kind || "").toUpperCase();

  if (r.kind === "WRITE_OFF") return { family: "ADMINISTRATIVE", sub_family: "WRITTEN_OFF", basis: "Cash advance written off" };
  if (kind === "LOAN_REPAYMENT" || acct.startsWith("1")) {
    return { family: "FINANCING", sub_family: starts(acct, ["67", "631"]) || (kind === "LOAN_REPAYMENT" && LOAN_COST_LINES.includes(r.description)) ? "INTEREST" : "PRINCIPAL", basis: kind === "LOAN_REPAYMENT" ? "Loan instalment" : "Settles a class 1 account" };
  }
  // Money we lend, whoever borrows it: an investment, as SYSCOHADA's cash flow has it.
  if (kind === "LOAN_ADVANCE") return { family: "INVESTING", sub_family: "OTHER", basis: "Loan granted" };
  if (kind === "ASSET_PURCHASE" || acct.startsWith("2")) {
    return { family: "INVESTING", sub_family: investingSub(acct), basis: kind === "ASSET_PURCHASE" ? "Asset purchase" : "Settles an asset account" };
  }
  if (kind === "PAYROLL") return { family: "ADMINISTRATIVE", sub_family: "SALARIES", basis: "Payroll" };
  if (kind === "SALARY_ADVANCE") return { family: "ADMINISTRATIVE", sub_family: "SALARIES", basis: "Salary advance" };
  if (kind === "TAX") return { family: "ADMINISTRATIVE", sub_family: "TAXES", basis: "Tax return" };
  if (kind === "BANK_CHARGE") return { family: "ADMINISTRATIVE", sub_family: "BANK_CHARGES", basis: "Bank charge" };
  if (kind === "CLIENT_REFUND") return { family: "OPERATING", sub_family: "CLIENT_REFUND", basis: "Credit note refunded" };
  if (kind === "DEPOSIT_REFUND") return { family: "OPERATING", sub_family: "CLIENT_REFUND", basis: "Client deposit given back" };
  // A treasury transfer (#939) raises a request after the fact for what the
  // move cost: the bank's fee (631), or cash a custodian counted short (658),
  // which is money lost, as a written-off advance is.
  if (kind === "TREASURY_TRANSFER") {
    return acct.startsWith("631")
      ? { family: "ADMINISTRATIVE", sub_family: "BANK_CHARGES", basis: "Bank fee on a transfer" }
      : { family: "ADMINISTRATIVE", sub_family: "WRITTEN_OFF", basis: "Cash short on a transfer" };
  }
  if (r.dossier_id || r.is_recoverable || kind === "MANUAL_OPS") {
    return r.is_recoverable
      ? { family: "OPERATING", sub_family: "RECOVERABLE", basis: "Disbursement billed back to the client" }
      : { family: "OPERATING", sub_family: "OWN_COST", basis: r.dossier_id ? "Spent on an operations file" : "Operations request" };
  }
  return {
    family: "ADMINISTRATIVE",
    sub_family: administrativeSub(acct, r.legacy_category),
    basis: r.origin === "LEGACY_OFFICE_EXPENSE" ? "Office expense carried over" : "Office running cost",
  };
}

/**
 * Is this line a débours (Recoverable)? The line says so (is_disbursement,
 * set from the dictionary when it was picked), or its dictionary item's
 * direction is DISBURSEMENT (0640). The whole gross is recoverable: a débours
 * is paid Dr 4731 gross, with no VAT leg, and re-billed at that amount, the
 * supplier's VAT passed through (12766; only a disbursement keeps that flag
 * since #933).
 */
const isRecoverable = (l = {}) => l.is_disbursement === true || String(l.direction || "").toUpperCase() === "DISBURSEMENT";

/**
 * Of a Recoverable line's gross, the supplier's VAT paid on the client's
 * behalf, when the dictionary item passes it through (disclosed on the row,
 * never deducted: it is part of what left and of what is billed back).
 */
function passedThroughVat(l, gross, decimals) {
  if (!isRecoverable(l) || l.disbursement_vat_transparent !== true) return 0;
  const vat = Number(l.vat_percent || 0);
  if (!(vat > 0)) return 0;
  return round2(gross - round(gross / (1 + vat / 100), decimals));
}

/**
 * Direct payments into rows: each instalment split across its request's lines
 * exactly as disbursing split it. `payments` carry the request fields and what
 * the request had paid before (`paid_before`), and, for one in another currency,
 * the francs it was worth (`worth`), which its rows share; `lines`
 * map cash_request_id to its lines in line order (cash_request.repo.listLines'
 * order), each with the account it settled (`account_code`).
 */
function rowsFromPayments(payments = [], linesByRequest = new Map()) {
  const out = [];
  for (const p of payments) {
    const lines = linesByRequest.get(p.cash_request_id) || [];
    const pay = Number(p.amount || 0);
    const { shares } = paymentShares(lines, { before: p.paid_before, pay, decimals: p.decimals });
    const worth = p.worth === undefined || p.worth === null ? pay : Number(p.worth);
    const inFrancs = worth === pay ? shares : spread(shares, worth, 0);
    const decimals = worth === pay ? p.decimals : 0;
    lines.forEach((l, i) => {
      const amount = round2(inFrancs[i] || 0);
      if (!(amount > 0)) return;
      const recoverable = isRecoverable(l);
      out.push({
        row_id: "pay:" + p.cash_request_payment_id + ":" + l.cash_request_line_id,
        line_key: lineKey.requestLine(l.cash_request_line_id),
        kind: "PAYMENT",
        date: p.paid_on,
        amount,
        entry_id: p.entry_id,
        entity_id: p.entity_id,
        account_code: l.account_code || null,
        source_kind: p.source_kind,
        source_id: p.source_id || null,
        origin: p.origin || null,
        legacy_category: p.legacy_category || null,
        dossier_id: l.dossier_id || p.dossier_id || null,
        dossier_ref: p.dossier_ref || null,
        cash_request_id: p.cash_request_id,
        doc_number: p.doc_number || null,
        payee: p.beneficiary || null,
        description: l.label || p.label || null,
        treasury_account_id: p.treasury_account_id || null,
        treasury_account_label: p.treasury_account_label || null,
        is_recoverable: recoverable,
        passed_through_vat: passedThroughVat(l, amount, decimals),
      });
    });
  }
  return out;
}

/** Retirement legs (receipts and write-offs of cash advances) into rows. */
function rowsFromLegs(legs = []) {
  return legs.map((g) => ({
    row_id: "leg:" + g.line_id,
    line_key: lineKey.leg(g.line_id),
    kind: g.retirement_kind === "WRITE_OFF" ? "WRITE_OFF" : "RECEIPT",
    date: g.retired_on,
    amount: round2(g.debit),
    entry_id: g.entry_id,
    entity_id: g.entity_id,
    account_code: g.account_code,
    source_kind: g.source_kind || null,
    source_id: g.source_id || null,
    origin: g.origin || null,
    legacy_category: null,
    dossier_id: g.dossier_id || g.request_dossier_id || null,
    dossier_ref: g.dossier_ref || null,
    cash_request_id: g.cash_request_id || null,
    doc_number: g.doc_number || null,
    regie_advance_id: g.regie_advance_id,
    payee: g.holder_name || g.beneficiary || null,
    description: g.memo || g.label || null,
    treasury_account_id: null,
    treasury_account_label: null,
    is_recoverable: isRecoverable(g),
    passed_through_vat: passedThroughVat(g, round2(g.debit), 2),
  }));
}

/**
 * Family and sub-family on every row: derived, then Finance's override where
 * there is one. `derived_*` stays on the row, because the reconciliation to the
 * cash-flow statement is on the derived family: an override is a label, and
 * the statement reads the ledger.
 */
function classify(rows = [], overrides = new Map()) {
  return rows.map((r) => {
    const d = deriveFamily(r);
    const o = overrides.get(r.line_key) || null;
    return {
      ...r,
      derived_family: d.family,
      derived_sub_family: d.sub_family,
      basis: d.basis,
      family: o ? o.family : d.family,
      sub_family: o ? o.sub_family : d.sub_family,
      override: o ? { reason: o.reason, set_by: o.set_by || null, set_by_name: o.set_by_name || null, set_at: o.set_at } : null,
    };
  });
}

const monthOf = (iso) => String(iso || "").slice(0, 7);

/**
 * The report's figures over classified rows: totals by family and
 * sub-family, by month and family (the stacked chart), and the top payees.
 */
function summarise(rows = [], { topPayees = 8 } = {}) {
  const byFamily = Object.fromEntries(FAMILIES.map((f) => [f, { total: 0, sub: Object.fromEntries(SUB_FAMILIES[f].map((s) => [s, 0])) }]));
  const months = new Map();
  const payees = new Map();
  let total = 0;
  for (const r of rows) {
    const f = byFamily[r.family];
    if (!f) continue;
    f.total = round2(f.total + r.amount);
    f.sub[r.sub_family] = round2((f.sub[r.sub_family] || 0) + r.amount);
    total = round2(total + r.amount);
    const m = monthOf(r.date);
    if (!months.has(m)) months.set(m, Object.fromEntries(FAMILIES.map((x) => [x, 0])));
    months.get(m)[r.family] = round2(months.get(m)[r.family] + r.amount);
    const who = r.payee || "";
    if (who) payees.set(who, round2((payees.get(who) || 0) + r.amount));
  }
  return {
    total,
    by_family: FAMILIES.map((f) => ({
      family: f,
      total: byFamily[f].total,
      sub_families: SUB_FAMILIES[f].map((s) => ({ sub_family: s, total: byFamily[f].sub[s] || 0 })),
    })),
    by_month: [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, fam]) => ({ month, ...fam })),
    top_payees: [...payees.entries()].sort((a, b) => b[1] - a[1]).slice(0, topPayees).map(([payee, amount]) => ({ payee, amount })),
  };
}

/** Which section of the cash-flow statement each family reports under (D12). */
const STATEMENT_SECTION = {
  OPERATING: "operating",
  ADMINISTRATIVE: "operating",
  INVESTING: "investing",
  FINANCING: "financing",
};

/**
 * Outflows against the cash-flow statement (§6.1: "a test pins this").
 *
 * `statement` is the statement's outflow line per section; `unmatched` lists
 * the ledger's outflows that are not Outflows rows (an advance aged into a
 * staff receivable, a transfer fee, money paid before payment requests), each
 * with its section. On the DERIVED family: Finance's override is a label the
 * statement never sees.
 *
 * Returns one line per section: what Outflows reports, what the statement
 * reports, the explained difference and what is left unexplained (zero when
 * the two agree).
 */
function reconcile(rows = [], statement = {}, unmatched = []) {
  const sections = ["operating", "investing", "financing"];
  const ours = Object.fromEntries(sections.map((s) => [s, 0]));
  for (const r of rows) {
    const s = STATEMENT_SECTION[r.derived_family || r.family];
    if (s) ours[s] = round2(ours[s] + r.amount);
  }
  const explained = Object.fromEntries(sections.map((s) => [s, []]));
  for (const u of unmatched) if (explained[u.section]) explained[u.section].push(u);
  return sections.map((s) => {
    const items = explained[s];
    const explainedTotal = round2(items.reduce((a, u) => a + Number(u.amount || 0), 0));
    const stmt = round2(statement[s] || 0);
    return {
      section: s,
      outflows: ours[s],
      statement: stmt,
      explained: items,
      unexplained: round2(stmt - ours[s] - explainedTotal),
    };
  });
}

/**
 * Loan payments the statement places elsewhere. A director's loan sits in class
 * 4, a group company's too, and a bank's short credit in class 5 where paying it
 * back moves nothing the statement calls cash. `placed` is what the statement
 * made of each of those entries: { entry_id, section, amount }. Returned as
 * explanations, one per section, none where both agree. Pure.
 */
function loansPlacedElsewhere(rows = [], placed = []) {
  const by = { operating: 0, investing: 0, financing: 0 };
  const entries = new Set(placed.map((p) => p.entry_id));
  for (const p of placed) by[p.section] = round2(by[p.section] + Number(p.amount || 0));
  for (const r of rows) {
    const s = STATEMENT_SECTION[r.derived_family || r.family];
    if (s && entries.has(r.entry_id)) by[s] = round2(by[s] - r.amount);
  }
  return Object.entries(by).filter(([, amount]) => amount !== 0).map(([section, amount]) => ({ section, reason: "LOANS", amount, entries: entries.size }));
}

/** A row in words for its family and sub-family, in the reader's language. */
function words(row, lang = "en") {
  const f = FAMILY_LABEL[row.family];
  const s = SUB_FAMILY_LABEL[row.sub_family];
  return { family: f ? f[lang] : row.family, sub_family: s ? s[lang] : row.sub_family };
}

module.exports = {
  ORIGINS, lineKey, isLineKey, deriveFamily, isRecoverable, passedThroughVat,
  rowsFromPayments, rowsFromLegs, classify, summarise, reconcile, loansPlacedElsewhere, words,
  STATEMENT_SECTION, administrativeSub, investingSub,
};
