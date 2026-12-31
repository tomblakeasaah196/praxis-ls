/**
 * Reporting & Insights (MOD-63). A read-first module: `run(reportKey, params)`
 * dispatches to a registry of report producers — most delegate to the finance/
 * costing/operations services that already own the maths (single source of
 * truth), a few are this module's own cross-module rollups (repo). Also persists
 * saved reports and a user's dashboard-tile layout. Powers chat-on-dashboards via
 * the .ai.js read tools. All SQL is in the repo.
 */
"use strict";

const repo = require("./report.repo");
const events = require("./report.events");
const statements = require("../../finance/financial_statement/financial_statement.service");
const receivables = require("../../finance/smart_receivables/smart_receivables.service");
const dossier = require("../../operations/operations_file/operations_file.service");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");

/** The books are one company's or every one's, between two days. */
const OF_THE_BOOKS = ["entity_id", "from", "to"];

// report_key -> { describe, takes, run(client, params) }. `takes`: what it can
// be asked for, by the names the assistant asks with (report.ai.js). One asked
// for anything else says so, rather than answer as if it had been narrowed.
const REPORTS = {
  income_statement: { describe: "OHADA Compte de résultat for a period.", takes: OF_THE_BOOKS, run: (c, p) => statements.compteDeResultat(c, p) },
  balance_sheet: { describe: "OHADA Bilan as of a date.", takes: OF_THE_BOOKS, run: (c, p) => statements.bilan(c, p) },
  trial_balance: { describe: "Trial balance for a period.", takes: OF_THE_BOOKS, run: (c, p) => statements.trialBalance(c, p) },
  cash_flow: { describe: "Cash flow statement (operating/investing/financing).", takes: OF_THE_BOOKS, run: (c, p) => statements.cashFlow(c, p) },
  receivables_ageing: { describe: "Customer receivables ageing buckets.", takes: ["client_id", "as_of"], run: (c, p) => receivables.ageing(c, p) },
  receivables_reminders: { describe: "Overdue invoices needing dunning.", takes: ["as_of"], run: (c, p) => receivables.reminders(c, p) },
  dossier_360: { describe: "360° view of one dossier (needs dossier_id).", takes: ["dossier_id"], run: (c, p) => dossier.overview(c, p.dossier_id) },
  cash_position: { describe: "Cash balance per treasury (class-5) account.", takes: ["entity_id"], run: (c, p) => repo.cashPosition(c, p) },
  procurement_spend: { describe: "PO + posted supplier-invoice spend for a period.", takes: OF_THE_BOOKS, run: async (c, p) => repo.procurementSpend(c, await statements.byDays(c, p)) },
  dossier_margin_portfolio: { describe: "Billed before VAT, actual cost and margin per operations file.", takes: [], run: (c, p) => repo.dossierMarginPortfolio(c, p) },

  // ── G9: group read layer (PRD §13 / Settings §12) ─────────────────────────
  // A tenant with two entities has two sets of books and, until now, no group
  // view. Each consolidated producer runs the SAME producer the single-entity
  // report uses, once per group member (resolved through corporate_entity
  // parent/consolidates), and sums field-wise — the single source of truth
  // for the maths, with a group wrapper around it.
  consolidated_income_statement: {
    describe: "Consolidated Compte de résultat across a corporate group (parent + consolidating children).",
    takes: OF_THE_BOOKS,
    run: (c, p) => consolidated(c, p, "income_statement", (a, b) => ({ charges: a.charges + b.charges, produits: a.produits + b.produits, hao_net: a.hao_net + b.hao_net, result: a.result + b.result })),
  },
  consolidated_balance_sheet: {
    describe: "Consolidated Bilan across a corporate group.",
    takes: OF_THE_BOOKS,
    run: (c, p) => consolidated(c, p, "balance_sheet", (a, b) => ({ active: a.active + b.active, passif: a.passif + b.passif, result: a.result + b.result, balanced: Math.abs(a.active - a.passif) < 0.01 && Math.abs(b.active - b.passif) < 0.01 })),
  },
  consolidated_trial_balance: {
    describe: "Consolidated trial balance across a corporate group (accounts summed by code).",
    takes: OF_THE_BOOKS,
    run: (c, p) => consolidated(c, p, "trial_balance", null, true),
  },
};

/**
 * Run a producer across every entity in a group and combine the results.
 * `entityId` in params is the group parent; `combine(a, b)` folds two single-
 * entity results field-wise; `sumRows` is used by the trial balance, whose
 * result is a row list that must be summed per account code and re-balanced.
 * Returns the single-entity result unchanged when the group has one member,
 * so a leaf report is byte-identical to the non-consolidated one.
 */
async function consolidated(client, params, reportKey, combine, sumRows = false) {
  const members = await repo.entityGroup(client, params.entityId);
  if (members.length <= 1) return REPORTS[reportKey].run(client, params);
  // A month of the books is one company's: the group is read on the days it covers.
  const asked = await statements.byDays(client, params);

  if (sumRows) {
    const perEntity = [];
    for (const m of members) {
      perEntity.push(await REPORTS[reportKey].run(client, { ...asked, entityId: m.entity_id }));
    }
    const byCode = new Map();
    let debit = 0;
    let credit = 0;
    for (const tb of perEntity) {
      for (const r of tb.rows || []) {
        const key = r.account_code;
        const acc = byCode.get(key) || { account_code: key, debit: 0, credit: 0 };
        acc.debit += Number(r.debit) || 0;
        acc.credit += Number(r.credit) || 0;
        byCode.set(key, acc);
      }
      debit += Number(tb.totals && tb.totals.debit) || 0;
      credit += Number(tb.totals && tb.totals.credit) || 0;
    }
    const round2 = (n) => Math.round(Number(n) * 100) / 100;
    const rows = [...byCode.values()].map((r) => ({ account_code: r.account_code, debit: round2(r.debit), credit: round2(r.credit) })).sort((a, b) => (a.account_code < b.account_code ? -1 : 1));
    return {
      period: params,
      members: members.map((m) => m.entity_id),
      rows,
      totals: { debit: round2(debit), credit: round2(credit), balanced: Math.abs(debit - credit) < 0.01 },
    };
  }

  let out = null;
  for (const m of members) {
    const single = await REPORTS[reportKey].run(client, { ...asked, entityId: m.entity_id });
    out = out ? combine(out, single) : single;
  }
  return { period: params, members: members.map((m) => m.entity_id), ...out };
}

const catalogue = () => Object.entries(REPORTS).map(([key, r]) => ({ report_key: key, describe: r.describe, takes: r.takes }));

async function run(client, { reportKey, params = {} }) {
  const r = REPORTS[reportKey];
  if (!r) throw new AppError("UNKNOWN_REPORT", "No report '" + reportKey + "'. See /reports/catalogue.", 404);
  const data = await r.run(client, params || {});
  return { report_key: reportKey, params, data };
}

// ── Saved reports ──
async function saveReport(client, { name, reportKey, params = {}, isShared = false, actor = {} }) {
  if (!REPORTS[reportKey]) throw new AppError("UNKNOWN_REPORT", "No report '" + reportKey + "'", 422);
  const row = await repo.insertSaved(client, { name, report_key: reportKey, params: JSON.stringify(params || {}), owner_user_id: actor.user_id || null, is_shared: isShared === true });
  await emitEvent(client, { eventTypeKey: events.REPORT_SAVED, moduleKey: events.MODULE, entityRef: "saved_report:" + row.saved_report_id, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.REPORT_SAVED, moduleKey: events.MODULE, entityRef: "saved_report:" + row.saved_report_id, after: row });
  return row;
}
const listSaved = (client, q, actor) => repo.listSaved(client, { userId: actor.user_id, limit: q.limit, offset: q.offset });
async function deleteSaved(client, { id, actor = {} }) {
  const ok = await repo.deleteSaved(client, id, actor.user_id || null);
  if (!ok) throw new AppError("NOT_FOUND", "Saved report not found or not yours", 404);
  await audit(client, { actorUserId: actor.user_id || null, action: events.REPORT_DELETED, moduleKey: events.MODULE, entityRef: "saved_report:" + id });
  return { deleted: true };
}
/** Run a saved report by id (merging any ad-hoc param overrides). */
async function runSaved(client, { id, overrides = {}, actor = {} }) {
  const saved = await repo.getSaved(client, id);
  if (!saved) throw new AppError("NOT_FOUND", "Saved report not found", 404);
  if (!saved.is_shared && saved.owner_user_id !== (actor.user_id || null)) throw new AppError("FORBIDDEN", "Not your report", 403);
  return run(client, { reportKey: saved.report_key, params: { ...saved.params, ...overrides } });
}

// ── Dashboard tiles ──
const listTiles = (client, actor) => repo.listTiles(client, actor.user_id);
async function setTile(client, { tileKey, position, isVisible, config, actor = {} }) {
  const row = await repo.upsertTile(client, { userId: actor.user_id, tileKey, position, isVisible, config });
  await audit(client, { actorUserId: actor.user_id || null, action: events.TILE_SET, moduleKey: events.MODULE, entityRef: "dashboard_tile:" + tileKey, after: row });
  return row;
}

module.exports = {
  catalogue, run, saveReport, listSaved, deleteSaved, runSaved, listTiles, setTile,
};
