"use strict";

/**
 * A bank loan with its money in the bank, for the suites that are about
 * something else: recorded by one person, approved by another, received on the
 * day given. The loan's own suites use `loan-case.js`.
 *
 * `into` is one of the company's accounts. Everything it makes goes with the
 * suite's own transaction.
 */
module.exports = async function bankLoan(c, { entityId, into, on, ...terms }) {
  const { financing } = require("@praxis/shared");
  const loans = require("../../../src/modules/finance/debt/debt.service");
  const numbering = require("../../../src/services/documents/numbering.service");
  const person = async (who) => (await c.query(
    "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id",
    [`${who}.${Date.now()}${Math.random()}@example.test`, `Loan ${who}`],
  )).rows[0];
  const clerk = await person("clerk");
  const boss = await person("boss");
  await c.query("UPDATE workflow w SET is_active = false FROM event_type et WHERE et.event_type_id = w.event_type_id AND et.key = 'debt.engaged'");
  const today = jest.spyOn(numbering, "companyToday").mockResolvedValue(on);
  try {
    const data = financing.create.parse({
      entity_id: entityId, direction: "BORROWED", facility: "TERM_LOAN", party: { kind: "BANK", name: `Example Bank ${Date.now()}${Math.random()}` },
      currency: "XAF", interest_method: terms.interest_rate ? "SIMPLE" : "NONE", rate_period: "YEAR", plan: terms.due_on ? "EQUAL" : "FREE", started_on: on,
      remind: { user_ids: [clerk.user_id], reminders: financing.DEFAULT_REMINDERS }, ...terms,
    });
    const { debt_engagement_id: id } = await loans.create(c, { data, actor: clerk });
    await loans.approve(c, { id, actor: boss });
    return await loans.receive(c, { id, actor: boss, data: { received_on: on, treasury_account_id: into.treasury_account_id } });
  } finally {
    today.mockRestore();
  }
};
