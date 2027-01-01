/**
 * Money — the currency-bearing tiles.
 *
 * WHY THE OVERDUE TILE CALLS THE RECEIVABLES SERVICE INSTEAD OF WRITING ITS
 * OWN SQL. "Past due" is a definition, not a count: what an invoice still owes
 * (invoice-owed.sql), aged against payment_due_on, in minor units so
 * float addition cannot drift the total away from the ageing report's. The
 * finance module owns that definition (`smart_receivables.service.overdue`);
 * a second SQL expression of it in the tower would disagree with the hub in
 * the one place a CEO notices — tile says 6.8, hub says 6.79. Importing the
 * service is the same pattern `dashboard.service.js` already uses for the
 * map's geo/itinerary reads.
 *
 * revenue is what was billed: the posted invoices less the credit notes posted
 * since, one definition too (`netBilledSql`), which By File, the reports and the
 * file's own page say as well. An invoice credited in full went on counting here
 * (30/12/2026). `dashboard.repo.js` still answers the legacy key from the same
 * expression. The pairing is documented in `doc/KPI_BAND_ENGINEERING_GUIDE.md`
 * §1: an all-time total, badged "Locked", never MTD.
 */
"use strict";

const { POSTED_SQL, owedSql, netBilledSql, supplierOwedSql, billFrancsSql } = require("../../../shared/finance/invoice-owed.sql");
const { receivedMoneySql } = require("../../../shared/finance/receipts.sql");
const { lineAmountSql, lineCostSql } = require("../../../shared/finance/line-money.sql");

const ENTRIES = [
  {
    id: "revenue",
    domain: "money",
    unit: "money",
    module: "MOD-51",
    sourceRelation: "invoice",
    status: "live",
    labelKey: "dash.revenue",
    hintKey: "dash.revenueHint",
    badgeKey: "dash.locked",
    tone: "orange",
    icon: "revenue",
    drillTo: "/billing/invoices",
    sensitive_field: null,
  },
  {
    id: "receivables_overdue",
    domain: "money",
    unit: "money",
    module: "MOD-52",
    sourceRelation: "invoice",
    status: "live",
    labelKey: "dash.pastDue",
    hintKey: "dash.pastDueHint",
    badgeKey: "dash.pastDueBadge",
    tone: "warn",
    icon: "overdue",
    drillTo: "/billing/invoices?view=ageing",
    sensitive_field: null,
  },
  {
    id: "proformas_open",
    domain: "money",
    unit: "count",
    module: "MOD-50",
    sourceRelation: "invoice",
    status: "live",
    labelKey: "dash.proformasOpen",
    hintKey: "dash.proformasOpenHint",
    badgeKey: "dash.proformasOpenBadge",
    tone: "blue",
    icon: "proforma",
    drillTo: "/billing/proformas",
    sensitive_field: null,
  },
  {
    id: "journals_unposted",
    domain: "money",
    unit: "count",
    module: "MOD-55",
    sourceRelation: "journal_entry",
    status: "live",
    labelKey: "dash.journalsUnposted",
    hintKey: "dash.journalsUnpostedHint",
    badgeKey: "dash.journalsUnpostedBadge",
    tone: "mute",
    icon: "journal",
    drillTo: "/accounting/journals",
    sensitive_field: null,
  },
  // Declared now, flipped by PR-3 (the guide's parallel-PR split). A hidden
  // entry costs nothing and buys the migration a stable id to seed toward.
  {
    id: "cash_collected",
    domain: "money",
    unit: "money",
    module: "MOD-52",
    sourceRelation: "payment_receipt",
    status: "live",
    labelKey: "dash.cashCollected",
    hintKey: "dash.cashCollectedHint",
    badgeKey: null,
    tone: "ok",
    icon: "receipt",
    drillTo: "/billing/invoices?view=ageing",
    sensitive_field: null,
  },
  {
    id: "payables_overdue",
    domain: "money",
    unit: "money",
    // Payables' own module: it was gated on Financing, and opened it, while it
    // adds up supplier invoices.
    module: "MOD-61",
    sourceRelation: "supplier_invoice",
    status: "live",
    labelKey: "dash.payablesOverdue",
    hintKey: "dash.payablesOverdueHint",
    badgeKey: "dash.payablesOverdueBadge",
    tone: "warn",
    icon: "overdue",
    drillTo: "/payments/payables",
    sensitive_field: null,
  },
  {
    id: "loans_due",
    domain: "money",
    unit: "money",
    module: "MOD-53",
    sourceRelation: "debt_engagement",
    status: "live",
    labelKey: "dash.loansDue",
    hintKey: "dash.loansDueHint",
    badgeKey: null,
    tone: "warn",
    icon: "overdue",
    drillTo: "/treasury/financing?tab=due",
    sensitive_field: null,
  },
  {
    id: "cash_requests_awaiting",
    domain: "money",
    unit: "count",
    module: "MOD-49",
    sourceRelation: "cash_request",
    status: "live",
    labelKey: "dash.cashRequests",
    hintKey: "dash.cashRequestsHint",
    badgeKey: "dash.cashRequestsBadge",
    tone: "bad",
    icon: "approvals",
    drillTo: "/payments/requests",
    sensitive_field: null,
  },
  {
    id: "margin_closed",
    domain: "money",
    unit: "pct",
    // MOD-27: the margin is the quotation's, so the tile is gated on the module
    // that serves it, never on Costing (MOD-46). A tile must not show a reader
    // something its own module never granted them. `costing.margin_percent` is
    // deprecated and never written, so a costing-based query would answer NULL
    // for ever. Until 23/12/2026 this read approved margin simulations, which
    // were retired then; the quotation the client accepted is the better source,
    // because it is the price that was actually sold.
    module: "MOD-27",
    sourceRelation: "quotation",
    status: "live",
    labelKey: "dash.marginClosed",
    hintKey: "dash.marginClosedHint",
    badgeKey: null,
    tone: "orange",
    icon: "margin",
    drillTo: "/sales/margins",
    // A masked reader gets NO tile — "margin 0.0" from a role that must not
    // see margin is a leak-shaped answer to a question they may not ask.
    sensitive_field: "dossier.margin",
  },
  {
    id: "dso",
    domain: "money",
    unit: "days",
    module: "MOD-51",
    sourceRelation: "invoice",
    status: "live",
    labelKey: "dash.dso",
    hintKey: "dash.dsoHint",
    badgeKey: null,
    tone: "blue",
    icon: "overdue",
    drillTo: "/billing/invoices?view=ageing",
    sensitive_field: null,
  },
];

/**
 * Values for the LIVE money tiles. Guarded in the repo's own style — a
 * missing table answers null (unavailable), an empty one answers 0 (an
 * asserted zero). Never let an error past here: the band is additive, a
 * broken query costs one tile, not the tower.
 */
async function values(client, { num, count, ratio }) {
  const out = {};
  out.revenue = await num(client, `SELECT ${netBilledSql("i", "total_ttc")} n FROM invoice i`);
  try {
    // LAZY require, inside the try: if the receivables module cannot even
    // load — feature off in a stripped deploy, its own dependency missing —
    // the failure must cost ONE tile, not the whole `/kpis` response. A
    // require that throws at the top of this function took the band down with
    // it in the first smoke run; the ordering below makes each tile's answer
    // independent of every other's.
    const receivables = require("../../finance/smart_receivables/smart_receivables.service");
    const over = await receivables.overdue(client);
    out.receivables_overdue = Number(over && over.total) || 0;
  } catch {
    // The guard swallow of `count()`, deliberate: the receivables feature may
    // be off; null means the tile is UNAVAILABLE, which is exactly right.
    out.receivables_overdue = null;
  }
  out.proformas_open = await count(
    client,
    "SELECT count(*) n FROM invoice WHERE type='PROFORMA'",
  );
  out.journals_unposted = await count(
    client,
    "SELECT count(*) n FROM journal_entry WHERE status='draft'",
  );

  // ── PR-3 — Money (guide §5.1) ───────────────────────────────────────────
  //
  // The zero policy, per tile, because each of these had to be decided:
  //
  //   cash_collected    a SUM over a period: an installed tenant that has
  //                     collected nothing this month has collected 0, and 0 is
  //                     the truth. COALESCE to 0 is correct here exactly as it
  //                     is for `revenue` above — the period is always defined,
  //                     so there is always something to assert.
  //
  //   payables_overdue  same shape, over what is still owed: the total less the
  //                     tax withheld and what was paid, on invoices the tenant
  //                     has committed to (MATCHED or POSTED_LOCKED: a DRAFT is
  //                     not yet a debt, PAID and REVERSED are not debts any more).
  //
  //   dso               an AVERAGE, and an average over nothing is not 0 days.
  //                     Through `num()` so SQL NULL survives: no outstanding
  //                     invoice → null → the tile is unavailable and drops out,
  //                     rather than asserting "0 days to collect", which is a
  //                     claim about collection speed, not an absence of one.
  //
  //   margin_closed     a RATIO pair, so "0 % margin over 12 closed files" and
  //                     "no file closed with an approved costing" stay
  //                     different statements (§6.4). Its `sensitive_field` is
  //                     honoured upstream by the eligibility resolver: a reader
  //                     for whom `dossier.margin` is masked does not get a
  //                     zeroed tile, they get no tile.
  out.cash_collected = await num(
    client,
    // One reversed since never came (INV-53).
    `SELECT COALESCE(SUM(r.amount), 0) n FROM payment_receipt r WHERE ${receivedMoneySql("r")} ` +
      "AND r.received_on >= date_trunc('month', (SELECT company_today()))::date",
  );
  out.payables_overdue = await num(
    client,
    `SELECT COALESCE(SUM(${billFrancsSql(supplierOwedSql("si"))}), 0) n FROM supplier_invoice si ` +
      "WHERE status IN ('MATCHED','POSTED_LOCKED') " +
      "AND due_on IS NOT NULL AND due_on < (SELECT company_today())",
  );
  try {
    // Financing owns what a loan still has to pay; a second reading of it here
    // would one day disagree with its Due Soon list. Loaded here for the same
    // reason as the receivables above.
    const agenda = require("../../finance/debt/debt.agenda");
    out.loans_due = (await agenda.within(client, { days: 30, accounts: false })).to_pay;
  } catch {
    // Financing may be off, or its tables not there yet: no tile, never a zero.
    out.loans_due = null;
  }
  out.cash_requests_awaiting = await count(
    client,
    // Awaiting a HUMAN: SUBMITTED waits on a validator, VALIDATED waits on an
    // approver. Everything after APPROVED is money in motion, not a queue.
    "SELECT count(*) n FROM cash_request WHERE status IN ('SUBMITTED','VALIDATED')",
  );
  out.margin_closed = await ratio(
    client,
    // Accepted quotations on COMPLETED files: the price the client agreed to, on
    // work that is finished. The margin is the quotation's own (packages/shared
    // `figuresOf`): price less cost over its lines, and less what the costing
    // counted and nobody is billed. One with a charge nobody costed reads too
    // high, so it is left out rather than flattering the average;
    // /quotations?closed_file=1 lists the same set (quotation.repo).
    "SELECT round(AVG((f.price - f.cost) / NULLIF(f.price, 0) * 100)) AS value, count(*) AS denominator " +
      "FROM quotation q JOIN dossier_visible d ON d.dossier_id = q.dossier_id " +
      `JOIN LATERAL (SELECT SUM(${lineAmountSql("ql")}) AS price, SUM(${lineCostSql("ql", "q.currency")}) + COALESCE(q.own_cost_total, 0) AS cost, ` +
      "count(*) FILTER (WHERE ql.unit_cost IS NULL) AS uncosted " +
      "FROM quotation_line ql WHERE ql.quotation_id = q.quotation_id) f ON TRUE " +
      "WHERE q.status IN ('ACCEPTED','CONVERTED') AND q.superseded_at IS NULL AND d.status = 'COMPLETED' " +
      "AND f.uncosted = 0 AND f.price > 0",
  );
  out.dso = await num(
    client,
    // Days Sales Outstanding: the age of what is still owed, weighted by how
    // much of it is owed, so one large stale invoice moves the figure more
    // than five small fresh ones. Age runs from the invoice date, which is the
    // convention the ratio is named for. NULLIF guards the divisor; with no
    // outstanding invoice the whole expression is NULL and the tile hides.
    "SELECT round(SUM(o.outstanding * o.age) / NULLIF(SUM(o.outstanding), 0)) AS n FROM (" +
      `SELECT ${owedSql("i")} AS outstanding, ` +
      // An invoice dated ahead of today has no age yet, never a negative one.
      "GREATEST(0, (SELECT company_today()) - COALESCE(i.issued_on, company_today(i.created_at))) AS age " +
      `FROM invoice i WHERE i.type = 'FINAL' AND i.status IN ${POSTED_SQL}` +
      ") o WHERE o.outstanding > 0",
  );
  return out;
}

module.exports = { ENTRIES, values };
