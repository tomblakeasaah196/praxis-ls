/**
 * Office expenses (MOD-77) — review 16 Sep 2026 #37. The office's own running
 * costs (rent, utilities, supplies, connectivity…) recorded as business
 * objects, with GL posting as a separate explicit act.
 *
 * WHY TWO STEPS RATHER THAN POST-ON-CREATE. The person who records the water
 * bill is usually not the person allowed to move money in the ledger — that is
 * the same maker-checker split cash requests carry, expressed here as the
 * `post` route requiring the `approve` action while `create` requires only
 * `create`. A DRAFT is freely editable and deletable; a POSTED row is history
 * (its entry is in the journal) and is corrected by reversal, never by edit.
 *
 * NOTHING HERE CREATES OR POSTS ANY MORE (15530, TRX-34). Recording an
 * expense and then posting Dr 6xx / Cr treasury from this page was a door for
 * money with no request behind it. An office cost is now a payment request
 * (MANUAL_ADMIN), and this module keeps the history: the rows already posted,
 * and the drafts, which can still be corrected or deleted.
 */
"use strict";

const repo = require("./office_expense.repo");
const events = require("./office_expense.events");
const { audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");

const ref = (id) => "office_expense:" + id;

/** The analytics vocabulary. App-side per the 13791 rule; mirrored in the shared zod + the UI. */
const CATEGORIES = ["RENT", "UTILITIES", "SUPPLIES", "CONNECTIVITY", "MAINTENANCE", "CLEANING", "OTHER"];

async function update(client, { id, patch = {}, actor = {} }) {
  const row = await repo.get(client, id);
  if (!row) throw new AppError("NOT_FOUND", "Office expense not found", 404);
  if (row.status !== "DRAFT") throw new AppError("ALREADY_POSTED", "A posted expense is corrected by reversing its journal entry, not by editing it", 409);
  await client.query("BEGIN");
  try {
    const fields = {};
    for (const k of ["category", "label", "supplier_id", "expense_date", "amount", "currency", "expense_coa", "notes"]) {
      if (patch[k] !== undefined) fields[k] = patch[k];
    }
    const updated = Object.keys(fields).length ? await repo.update(client, id, fields) : row;
    await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before: row, after: updated });
    await client.query("COMMIT");
    return updated;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** Delete a DRAFT recorded in error. A POSTED row is 409 — reverse the entry instead. */
async function remove(client, { id, actor = {} }) {
  const row = await repo.get(client, id);
  if (!row) throw new AppError("NOT_FOUND", "Office expense not found", 404);
  if (row.status !== "DRAFT") throw new AppError("ALREADY_POSTED", "A posted expense cannot be deleted. Reverse its journal entry instead", 409);
  await client.query("BEGIN");
  try {
    await repo.remove(client, id);
    await audit(client, { actorUserId: actor.user_id || null, action: events.DELETED, moduleKey: events.MODULE, entityRef: ref(id), before: row });
    await client.query("COMMIT");
    return { deleted: true };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

const get = (client, id) => repo.get(client, id);
const list = (client, q) => repo.list(client, q);
const totals = (client, q) => repo.totals(client, q);

module.exports = { update, remove, get, list, totals, CATEGORIES };
