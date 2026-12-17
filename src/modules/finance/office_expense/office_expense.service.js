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
 * (MANUAL_ADMIN), and this module keeps the history.
 *
 * NOTHING HERE WRITES (15540, Transact restructure §6.3). Every row became a
 * payment request: a POSTED one a JUSTIFIED request pointing at its entry, a
 * DRAFT one a DRAFT request, which is where it is corrected now. Payments ›
 * Outflows reports them.
 */
"use strict";

const repo = require("./office_expense.repo");

/** The analytics vocabulary. App-side per the 13791 rule; mirrored in the shared zod + the UI. */
const CATEGORIES = ["RENT", "UTILITIES", "SUPPLIES", "CONNECTIVITY", "MAINTENANCE", "CLEANING", "OTHER"];

const get = (client, id) => repo.get(client, id);
const list = (client, q) => repo.list(client, q);
const totals = (client, q) => repo.totals(client, q);

module.exports = { get, list, totals, CATEGORIES };
