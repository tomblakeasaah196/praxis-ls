/**
 * Asset management (MOD-54) — acquisition → depreciation → disposal (KB §11).
 * On create, the full monthly depreciation schedule is generated (asset.rules).
 * `depreciate(period)` posts one period's dotation to the ledger; `dispose` marks
 * the asset out and recognises gain/loss. Schedule maths are pure + verified; GL
 * posting is STRICT: a GL rejection fails the call rather than recording the
 * period as posted without an entry (audit DATA 5.5). Method surface matches
 * the controller.
 */
"use strict";
const { rounding: { round } } = require("@praxis/shared");
const repo = require("./asset.repo");
const events = require("./asset.events");
const { buildSchedule, scheduleTotal } = require("./asset.rules");
const journal = require("../journal_entry/journal_entry.service");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { companyToday } = require("../../../services/documents/numbering.service");

const ref = (id) => "asset:" + id;
/** A sum or a difference of amounts already rounded to their currency: this only drops the binary dust. */
const round2 = (n) => Math.round(Number(n) * 100) / 100;

async function create(client, { data, actor = {} }) {
  const decimals = await decimalsOf(client);
  const money = { acquisition_cost: round(data.acquisition_cost, decimals) };
  if (data.residual_value !== undefined) money.residual_value = round(data.residual_value, decimals);
  await client.query("BEGIN");
  try {
    const asset = await repo.insert(client, { ...data, ...money, status: "ACTIVE" });
    const rows = buildSchedule(asset, { decimals });
    for (const r of rows) {
      await repo.insertScheduleRow(client, { asset_id: asset.asset_id, period_code: r.period_code, amount: r.amount, posted: false });
    }
    await emitEvent(client, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: ref(asset.asset_id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(asset.asset_id), after: asset });
    await client.query("COMMIT");
    return { ...asset, schedule_periods: rows.length, depreciable_base: scheduleTotal(rows) };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

// Read when used: the payment requests load the sources they pay.
const requests = () => require("../../costing/cash_request/cash_request.repo");

async function get(client, id) {
  const asset = await repo.inFull(client, id);
  if (!asset) return null;
  const schedule = await repo.listSchedule(client, id);
  const accumulated = await repo.accumulatedPosted(client, id);
  const nbv = round2(Number(asset.acquisition_cost) - accumulated);
  const payment_requests = await requests().requestsForSource(client, "ASSET_PURCHASE", id);
  // What a new request would be for, as the payment requests count it: one closed short asked for what it paid.
  const { asked } = await requests().askedForSource(client, "ASSET_PURCHASE", id);
  const left_to_request = Math.max(0, round2(Number(asset.acquisition_cost) - asked));
  return { ...asset, schedule, accumulated_depreciation: accumulated, net_book_value: nbv, payment_requests, left_to_request };
}

const list = (client, q) => repo.list(client, q);

async function update(client, { id, patch, actor = {} }) {
  const before = await repo.findById(client, id);
  if (!before) return null;
  const row = await repo.update(client, id, patch);
  await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
  return row;
}

/**
 * What a period books. A schedule drawn up before whole francs holds cents: its
 * periods book the rounded amount, and the last one still open takes the rest.
 */
async function amountToPost(client, asset, row) {
  const decimals = await decimalsOf(client);
  const open = (await repo.listSchedule(client, asset.asset_id)).filter((r) => !r.posted);
  if (open.length > 1) return round(row.amount, decimals);
  const base = round(Number(asset.acquisition_cost) - Number(asset.residual_value || 0), decimals);
  return round2(base - (await repo.accumulatedPosted(client, asset.asset_id)));
}

/** Post one period's depreciation. Debit 6813 (dotation), credit the asset's
 *  accumulated-depreciation account (coa_depr_code). Idempotent per period. */
async function depreciate(client, { id, period_code, actor = {} }) {
  // One transaction, on a locked asset: the entry and the month it writes down
  // stand or fall together, and two people posting at once take turns. The entry
  // used to commit first and its answer was then misread: the month stayed open,
  // and every new try posted it once more.
  return atomically(client, async () => {
    const asset = await repo.lockById(client, id);
    if (!asset) throw new AppError("NOT_FOUND", "Asset not found", 404);
    if (asset.status !== "ACTIVE") throw new AppError("ASSET_DISPOSED", "Asset is disposed", 422);
    const row = await repo.scheduleRow(client, id, period_code);
    if (!row) throw new AppError("NO_SCHEDULE", `No depreciation scheduled for ${period_code}`, 422);
    if (row.posted) return { already_posted: true, depreciation: row };

    const amount = await amountToPost(client, asset, row);
    const entry = await postMonth(client, { asset, period_code, amount, actor });
    const updated = await repo.markPosted(client, row.depreciation_id, { entryId: entry.entry_id, amount });
    await emitEvent(client, { eventTypeKey: events.DEPRECIATED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null, payload: { period_code, amount, posted_to_gl: true } });
    await audit(client, { actorUserId: actor.user_id || null, action: events.DEPRECIATED, moduleKey: events.MODULE, entityRef: ref(id), after: updated });
    return { depreciation: updated, posted_to_gl: true };
  });
}

/** The month's entry, inside the caller's transaction. The ledger's own refusal keeps its facts. */
async function postMonth(client, { asset, period_code, amount, actor }) {
  // ---------------------------------------------------------------------
  // Audit DATA 5.5 (Critical) — this never reached the general ledger.
  //
  // Two defects compounded:
  //
  //   1. The lines used `account:`. buildAndInsert reads `ln.account_code`
  //      (journal_entry.service.js:69). It also requires `sourceDocRef` when
  //      validating (:42, SOURCE_DOC_REQUIRED), and none was passed — so the
  //      call threw before it ever looked at the account.
  //   2. `catch (err) { entryId = null }` swallowed that, and markPosted then
  //      set posted = true with entry_id NULL.
  //
  // Net effect: depreciation never posted, on any asset, ever — and was
  // recorded as posted. `accumulatedPosted()` sums `WHERE posted = true`, so
  // the fixed-asset register reported accumulated depreciation and a net book
  // value that the trial balance did not contain. `dispose()` then computed
  // gain/loss from that same phantom figure.
  //
  // This is the IDENTICAL bug that was found and fixed in payroll — the fix is
  // documented in a comment at payroll.service.js:149-151 — and was never
  // applied here. A sweep of the codebase on 2026-08-04 found these two the
  // only occurrences of either pattern.
  //
  // The swallow is gone. A ledger rejection is a closed period, an unbalanced
  // entry or a non-postable account: all things an accountant must be told
  // about. Recording "posted" for an entry that does not exist is the worse
  // outcome by a wide margin, and it is what made this invisible for so long.
  // ---------------------------------------------------------------------
  try {
    const { entry } = await journal.postWithin(client, {
      entityId: asset.entity_id,
      entryDate: lastDayOf(period_code),
      journalCode: "OD",
      description: `Depreciation ${asset.label} ${period_code}`,
      sourceDocRef: ref(asset.asset_id),
      source: "SYSTEM_AUTO",
      lines: [
        { account_code: "6813", debit: amount, credit: 0, label: "Dotation aux amortissements" },
        { account_code: asset.coa_depr_code || "2845", debit: 0, credit: amount, label: "Amortissements cumulés" },
      ],
      actor,
    });
    if (!entry || !entry.entry_id) throw new Error("the ledger gave back no entry");
    return entry;
  } catch (err) {
    logger.error(
      { err, asset_id: asset.asset_id, period_code, amount },
      "asset depreciation could not be posted to the GL — NOT marking it posted",
    );
    throw new AppError(
      "GL_POST_FAILED",
      `Depreciation for ${period_code} could not be posted to the general ledger: ${err.message}`,
      422,
      err.details,
    );
  }
}

/** Dispose an asset: mark DISPOSED and report the gain/loss vs net book value. */
/** Held while it is disposed of, so it happens once, and never while a month of it is being posted. */
const dispose = (client, opts) => atomically(client, () => disposeHeld(client, opts));
async function disposeHeld(client, { id, disposed_on, proceeds = 0, actor = {} }) {
  const asset = await repo.lockById(client, id);
  if (!asset) throw new AppError("NOT_FOUND", "Asset not found", 404);
  if (asset.status === "DISPOSED") throw new AppError("ALREADY_DISPOSED", "Asset already disposed", 422);
  const accumulated = await repo.accumulatedPosted(client, id);
  const nbv = round2(Number(asset.acquisition_cost) - accumulated);
  const sold = round(proceeds, await decimalsOf(client));
  const gainLoss = round2(sold - nbv); // + gain, − loss
  const row = await repo.update(client, id, { status: "DISPOSED", disposed_on: disposed_on || (await companyToday(client, asset.entity_id)) });
  await emitEvent(client, { eventTypeKey: events.DISPOSED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null, payload: { nbv, proceeds: sold, gain_loss: gainLoss } });
  await audit(client, { actorUserId: actor.user_id || null, action: events.DISPOSED, moduleKey: events.MODULE, entityRef: ref(id), before: asset, after: row });
  return { asset: row, net_book_value: nbv, proceeds: sold, gain_loss: gainLoss };
}

function lastDayOf(periodCode) {
  const [y, m] = String(periodCode).split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

module.exports = { create, get, list, update, depreciate, dispose };
