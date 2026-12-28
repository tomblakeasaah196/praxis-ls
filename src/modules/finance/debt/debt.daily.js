/**
 * What each loan does by itself, day after day (BIL-11): its month's interest
 * enters the books, a payment about to fall due gets its payment request, and
 * the people picked are reminded. Nothing here pays anybody: the request waits
 * for a person's approval, and another says it was paid.
 *
 * One loan at a time, each in a transaction of its own: one that cannot be
 * recorded is said and set aside, and never stops the others.
 */
"use strict";

const repo = require("./debt.repo");
const interest = require("./debt.interest");
const reminders = require("./debt.reminders");
const requests = require("./debt.request");
const numbering = require("../../../services/documents/numbering.service");
const { atomically } = require("../../../shared/db/tx");
const { logger } = require("../../../config/logger");

/** Everything the loans of one company database have to do today. `today` is for a test: each company has its own day. */
async function run(client, { today = null } = {}) {
  const out = { loans: 0, booked: 0, asked: 0, reminded: 0, failed: [] };
  for (const id of await repo.running(client)) {
    out.loans += 1;
    let day = today;
    let refused = null;
    try {
      out.booked += await atomically(client, async () => {
        const held = await repo.getForUpdate(client, id);
        day = day || await numbering.companyToday(client, held.entity_id);
        return held.status === "ACTIVE" ? (await interest.bringUpTo(client, held, { to: day })).length : 0;
      });
    } catch (err) {
      refused = err;
      logger.warn({ err, loan: id }, "[loans] a month's interest could not be recorded"); // taxonomy: reported
      out.failed.push({ loan: id, reason: err.message });
    }
    try {
      if (day) out.asked += await requests.prepareDue(client, id, { today: day });
    } catch (err) {
      logger.error({ err, loan: id }, "[loans] the payment requests of a loan could not be prepared"); // taxonomy: reported
      out.failed.push({ loan: id, reason: err.message });
    }
    try {
      out.reminded += await atomically(client, async () => {
        await repo.getForUpdate(client, id);
        const loan = await repo.get(client, id);
        const said = refused && day ? await reminders.tellNotBooked(client, loan, { today: day }) : 0;
        return (said ? 1 : 0) + await reminders.remind(client, loan, { today: day });
      });
    } catch (err) {
      logger.error({ err, loan: id }, "[loans] the reminders of a loan could not be sent"); // taxonomy: reported
      out.failed.push({ loan: id, reason: err.message });
    }
  }
  return out;
}

module.exports = { run };
