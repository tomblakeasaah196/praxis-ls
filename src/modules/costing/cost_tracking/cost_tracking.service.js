/**
 * Cost tracking (MOD-47, KB §6.7): records an ACTUAL cost against a dossier.
 * Reconciliation compares the approved costing budget vs actual. SQL in the repo.
 *
 * IT RECORDS, IT DOES NOT PAY (15530, BUILD_CONVENTIONS §1.1). This used to
 * post Dr expense / Cr treasury on every cost it recorded, which made it one of
 * the doors money left by with no request and no approval (TRX-02), and made
 * a cost paid through a cash advance count twice: once here, once when the
 * advance was justified. The money for a cost leaves through a payment
 * request, which posts it; this keeps the analytic row the file's actuals are
 * read from, and nothing else.
 */
"use strict";
const { rounding: { round } } = require("@praxis/shared");
const repo = require("./cost_tracking.repo");
const events = require("./cost_tracking.events");
const { reconcile } = require("../costing/costing.rules");
const { moneyOfFiles } = require("../dossier_reconciliation/dossier_reconciliation.money");
const proofObligations = require("../../../services/compliance/proof-obligation.service");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { decimalsOf, decimalsSettling } = require("../../../shared/finance/currency-decimals");
const { AppError } = require("../../../utils/errors");

/** A cost somebody records, like the ledger it is compared with, is in francs. */
const inFrancs = async (client, amount) => round(amount, await decimalsOf(client, "XAF"));

async function recordCost(client, opts) {
  await client.query("BEGIN");
  try {
    const result = await recordCostInner(client, { ...opts, amount: await inFrancs(client, opts.amount) });
    await client.query("COMMIT");
    return result;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * §3.4 — fast multi-line entry. The legacy saved every category's actual in
 * ONE transaction (cost-tracking-api.php:302-341); ours only had one entry
 * per call, which would have made a 15-line sheet 15 round trips and 15
 * half-saved states to explain when the 9th failed. One BEGIN, every line
 * through the same posting path as a single entry, all or nothing.
 */
async function recordCosts(client, { dossierId, entryDate, sourceDocRef, lines = [], actor = {}, ip = null }) {
  if (!Array.isArray(lines) || !lines.length) throw new AppError("NO_LINES", "at least one line is required", 422);
  await client.query("BEGIN");
  try {
    const results = [];
    for (const ln of lines) {
       
      results.push(await recordCostInner(client, {
        dossierId, entryDate, sourceDocRef,
        dictionaryItemId: ln.dictionary_item_id || null,
        amount: await inFrancs(client, ln.amount),
        category: ln.category || null,
        proofVaultId: ln.proof_vault_id || null,
        actor, ip,
      }));
    }
    await client.query("COMMIT");
    return { recorded: results.length, entries: results.map((r) => r.cost_entry) };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** The record itself, transaction-agnostic: recordCost/recordCosts own the
 *  BEGIN/COMMIT so a bulk sheet is atomic.
 *
 *  `amount` is what the cost takes out of the company (KB §6.7): a charge of our
 *  own before VAT, a charge paid for the client with its supplier's VAT.
 *
 *  `entry_id` stays NULL: the ledger side of this cost is the payment request
 *  that paid it.
 *
 *  TWO REFERENCES, AND THEY ARE NOT THE SAME (15840). `sourceDocRef` is the paper
 *  a person names, and a bill of three lines is three costs naming one paper.
 *  `sourceRef` is an automatic recorder's own key, one cost each, which is how
 *  the fuel log or a settlement runs twice without recording twice. Both went
 *  into the unique `source_ref`, so a sheet of two lines was always refused.
 */
async function recordCostInner(client, opts) {
  const {
    dossierId, dictionaryItemId = null, amount, category = null,
    sourceDocRef = null, sourceRef = null, proofVaultId = null, entryDate = null,
    // 13802 (MOD-76 PR 2): budget-reconciliation settlement writes these so the
    // projected grid can join cost_entry (guide §4.4).
    costingLineId = null,
    spentOn = null,
    actor = {}, ip = null,
    // Who is asked for a missing paper: whoever records the cost, unless they are
    // not the one who spent it.
    proofOwedBy = actor.user_id || null,
  } = opts;
  if (!(Number(amount) > 0)) throw new AppError("BAD_AMOUNT", "amount must be > 0", 422);
  if (!dossierId) throw new AppError("NO_DOSSIER", "an operations file id is required (§6.7 analytical)", 422);

  const costEntry = await repo.insertCostEntry(client, {
    dossier_id: dossierId, dictionary_item_id: dictionaryItemId, category, amount, entry_id: null, proof_vault_id: proofVaultId,
    source_ref: sourceRef || null,
    document_ref: sourceDocRef || null,
    costing_line_id: costingLineId || null,
    spent_on: spentOn || entryDate || null,
  });
  // Advisory proof check (MOD-05 §Q4): a cost whose dictionary item always
  // requires a receipt, recorded without one, raises a WARN flag and tells the
  // person who recorded it. Never throws and never blocks.
  await proofObligations.check(client, {
    kind: "cost_entry",
    entityRef: "cost_entry:" + costEntry.cost_entry_id,
    dictionaryItemId,
    proofVaultId,
    requesterUserId: proofOwedBy,
    amount,
  });
  await emitEvent(client, { eventTypeKey: events.RECORDED, moduleKey: events.MODULE, entityRef: "dossier:" + dossierId, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.RECORDED, moduleKey: events.MODULE, entityRef: "cost_entry:" + costEntry.cost_entry_id, after: costEntry, ip });
  return { entry: null, cost_entry: costEntry };
}

/** A sum or a difference of amounts already rounded to their currency: this only drops the binary dust. */
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/**
 * Coverage — how much of what a file has cost is already funded by the client.
 *
 * The legacy answered this with `total_advance`, `total_balance` and
 * `coverage_percentage` on its master view. Restored here as DERIVED fields
 * over the `advance` table rather than a stored column, because the underlying
 * rows already carry the money and a second copy would drift.
 *
 * `coverage_percent` is null rather than 0 when nothing has been spent: 0%
 * would read as "nothing is covered" when the true answer is "there is nothing
 * to cover yet". Same rule reconcile() already applies to variance_percent.
 */
function coverage(actual, advanceReceived) {
  const spent = round2(actual);
  const received = round2(advanceReceived);
  return {
    advance_received: received,
    balance: round2(spent - received),
    coverage_percent: spent ? round2((received / spent) * 100) : null,
  };
}

async function reconcileDossier(client, { dossierId }) {
  const budget = await repo.approvedBudgetTotal(client, dossierId);
  const actual = await repo.actualTotal(client, dossierId);
  // Landing D §4: the one real gap the legacy comparison found — advances were
  // never joined to this read, so a file could not say how much of its cost the
  // client had already funded.
  const adv = await repo.advanceTotals(client, dossierId);
  return {
    dossier_id: dossierId,
    ...reconcile(budget, actual),
    ...coverage(actual, adv.received),
    advance_applied: round2(adv.applied),
  };
}

/**
 * The portfolio sheet: every dossier with a budget or an actual, each row
 * carrying the same reconciliation the single-dossier read returns.
 *
 * The per-row maths is `reconcile` and `coverage` — the SAME functions, not a
 * second SQL implementation of the same arithmetic. That is deliberate: the
 * legacy computed its status in a view AND again in PHP, and the two disagreed
 * (doc/COST_TRACKING_LEGACY_COMPARISON.md §5). One definition, applied twice.
 */
async function portfolio(client, q = {}, { money = true, ...opts } = {}) {
  const rows = await repo.portfolio(client, q, opts);
  const moneyOf = money && rows.length ? await moneyOfFiles(client, { dossierIds: rows.map((r) => r.dossier_id) }) : new Map();
  return rows.map((r) => ({
    ...r,
    ...(money ? { money: figures(moneyOf.get(r.dossier_id)) } : {}),
    ...reconcile(r.budget, r.actual),
    ...coverage(r.actual, r.advance_received),
    advance_applied: round2(r.advance_applied),
  }));
}

/** What a file shows of its money, in francs. One with no approved costing has no budget, so nothing is left of it. */
const figures = ({ budget = null, paid_out: paidOut = 0, spent = 0, left = null, over_budget: over = false } = {}) => ({ budget, paid_out: paidOut, spent, left, over_budget: over });

/**
 * One file's money, line by line (D18): what its approved costing allows, the cash
 * given on payment requests, what receipts and supplier's invoices say was spent,
 * and what is left to pay out. Amounts of the lines are in the currency of the
 * costing, the totals in francs. What the client gave is a figure of its own.
 */
async function fileMoney(client, { dossierId }) {
  const file = await repo.fileNamed(client, dossierId);
  if (!file) throw new AppError("NOT_FOUND", "Operations file not found", 404);
  const all = await moneyOfFiles(client, { dossierIds: [dossierId] });
  const { lines = [], currency = "XAF", outside = { paid_out: 0, spent: 0 }, ...totals } = all.get(dossierId) || {};
  const received = await repo.advanceTotals(client, dossierId);
  return {
    ...file, currency, totals: figures(totals), outside,
    received: round2(received.received), applied: round2(received.applied),
    lines: lines.map((l) => ({
      costing_line_id: l.costing_line_id, line_no: l.line_no, label: l.label, item_label_en: l.item_label_en, item_label_fr: l.item_label_fr,
      container_type_code: l.container_type_code, container_type_en: l.container_type_en, container_type_fr: l.container_type_fr,
      is_disbursement: l.is_disbursement, budget: l.budget_ttc, paid_out: l.paid_out, spent: l.spent, left: l.left, document_count: l.document_count,
    })),
  };
}

/** Portfolio-wide KPIs — the legacy's view_cost_tracking_kpis, minus the
 *  status counters it derived from a column this system deliberately lacks. */
async function portfolioKpis(client, q = {}) {
  // It asked for 1000, and a page holds 200: past that, every total was short (30/12/2026).
  const rows = await portfolio(client, q, { every: true });
  const sum = (f) => round2(rows.reduce((a, r) => a + Number(r[f] || 0), 0));
  const budget = sum("budget");
  const actual = sum("actual");
  const received = sum("advance_received");
  const money = (f) => round2(rows.reduce((a, r) => a + Number(r.money[f] || 0), 0));
  return {
    money: { budget: money("budget"), paid_out: money("paid_out"), spent: money("spent"), left: money("left"), over_budget: rows.filter((r) => r.money.over_budget).length },
    files_tracked: rows.length,
    over_budget: rows.filter((r) => r.over_budget).length,
    total_budget: budget,
    total_actual: actual,
    total_variance: round2(budget - actual),
    total_advance_received: received,
    total_balance: round2(actual - received),
    overall_coverage_percent: actual ? round2((received / actual) * 100) : null,
  };
}

const listByDossier = (client, dossierId, q) => repo.listByDossier(client, dossierId, q);

/**
 * §3.4 — the master-ledger matrix: the portfolio rows (same reconcile/coverage
 * as everywhere) crossed with per-item actuals. `items` is the column set,
 * DERIVED from the dictionary items that actually carry spend — the legacy's
 * fixed 15 PHP categories, matched by array index, is exactly what this
 * replaces: add a dictionary item and the grid grows a column. Untagged
 * entries appear as one OTHER column rather than vanishing.
 *
 * `every` for the page, whose heading and whose export say "every file", and for
 * the assistant, which is asked "which files are over budget" (31/12/2026).
 */
async function matrix(client, q = {}, opts = {}) {
  const [rows, cells] = await Promise.all([
    portfolio(client, q, { ...opts, money: false }),
    repo.matrixCells(client, q),
  ]);
  const items = new Map();
  const byDossier = new Map();
  for (const c of cells) {
    const key = c.dictionary_item_id || "OTHER";
    if (!items.has(key)) {
      items.set(key, {
        dictionary_item_id: c.dictionary_item_id,
        code: c.dictionary_item_id ? c.item_code : "OTHER",
        label: c.dictionary_item_id ? c.item_label : "Uncategorised",
      });
    }
    const m = byDossier.get(c.dossier_id) || {};
    m[key] = round2(Number(c.amount));
    byDossier.set(c.dossier_id, m);
  }
  const columns = [...items.values()].sort((a, b) => String(a.code).localeCompare(String(b.code)));
  return {
    items: columns,
    rows: rows.map((r) => ({
      ...r,
      cells: byDossier.get(r.dossier_id) || {},
      total_spend: r.actual,
      total_balance: r.balance,
    })),
  };
}

/** §3.4 Advances tab — per FILE (owner-decided), each advance carrying its
 *  optional per-item earmarks. */
const advances = (client, dossierId) => repo.advancesForDossier(client, dossierId);

/**
 * Earmark part of an advance onto a cost item. The advance stays the single
 * record of the money; allocations may never sum past it — the refusal names
 * the numbers so the fix is obvious.
 */
async function allocateAdvance(client, { advanceId, dictionaryItemId, amount, note = null, actor = {} }) {
  const adv = await repo.getAdvance(client, advanceId);
  if (!adv) throw new AppError("NOT_FOUND", "Advance not found", 404);
  const already = await repo.allocatedTotal(client, advanceId);
  const want = round(amount, await decimalsSettling(client, "XAF", adv.amount));
  if (round2(already + want) > round2(Number(adv.amount))) {
    throw new AppError(
      "OVER_ALLOCATED",
      `Allocating ${want} would earmark ${round2(already + want)} of a ${round2(Number(adv.amount))} advance. Reduce the amount or another allocation first`,
      422,
    );
  }
  const row = await repo.insertAllocation(client, {
    advance_id: advanceId,
    dictionary_item_id: dictionaryItemId,
    amount: want,
    note,
    created_by: await resolveActorId(client, actor.user_id),
  });
  await audit(client, { actorUserId: actor.user_id || null, action: "advance.allocated", moduleKey: events.MODULE, entityRef: "advance:" + advanceId, after: { dictionary_item_id: dictionaryItemId, amount: want } });
  return row;
}

async function removeAllocation(client, { allocationId, actor = {} }) {
  const row = await repo.deleteAllocation(client, allocationId);
  if (!row) throw new AppError("NOT_FOUND", "Allocation not found", 404);
  await audit(client, { actorUserId: actor.user_id || null, action: "advance.allocation_removed", moduleKey: events.MODULE, entityRef: "advance:" + row.advance_id, before: row });
  return row;
}

module.exports = { recordCost, recordCosts, recordCostInner, reconcileDossier, fileMoney, portfolio, portfolioKpis, listByDossier, matrix, advances, allocateAdvance, removeAllocation };
