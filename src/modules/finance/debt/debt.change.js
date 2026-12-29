/**
 * What changes the cost of a loan that runs: a penalty, and a new rate (BIL-11).
 *
 * One person records it, another approves it, and only then is it owed and in
 * the books (INV-39). Until then it waits on the Approvals list and on the
 * loan's own page, where it is approved, refused, or taken back by whoever
 * recorded it.
 */
"use strict";

const { loan: rules, financing, rounding: { round } } = require("@praxis/shared");
const repo = require("./debt.repo");
const events = require("./debt.events");
const entries = require("./debt.entries");
const costs = require("./debt.costs");
const monthly = require("./debt.interest");
const journalEntry = require("../journal_entry/journal_entry.service");
const fx = require("../../../shared/finance/foreign-currency");
const numbering = require("../../../services/documents/numbering.service");
const decisions = require("../../../services/workflow/decisions");
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { AppError } = require("../../../utils/errors");

const same = (a, b) => Boolean(a && b) && String(a).toLowerCase() === String(b).toLowerCase();
const ref = (id) => "debt_change:" + id;
const no = (field, message) => new AppError("VALIDATION_ERROR", message, 422, { [field]: [message] });
const log = (client, id, action, after, actor) => audit(client, {
  actorUserId: actor.user_id || null, action, moduleKey: events.MODULE, entityRef: entries.ref(id), after,
});

async function held(client, id) {
  const loan = await repo.getForUpdate(client, id);
  if (!loan) throw new AppError("NOT_FOUND", "Loan not found", 404);
  return loan;
}

/* ── What each kind needs, before it is asked for and again when it is approved ── */

function assertPenalty(loan) {
  if (loan.status !== "ACTIVE" || !financing.isMoney(loan) || !loan.coa_code) throw new AppError("NOT_ACTIVE", "Only a loan that is running can be charged a penalty.", 409);
}

/** A loan that follows a repayment table takes the lender's new table instead: its amounts are the bank's, not our rate's. */
function assertRate(loan, from) {
  if (!monthly.runs(loan)) throw new AppError("BAD_STATE", "Only the rate of a loan that is running can change.", 409);
  if (loan.interest_on === "TABLE") throw new AppError("FOLLOWS_A_TABLE", "This loan follows a repayment table. Ask for the new one and enter it under Repayment Table.", 409);
  if (["NONE", "UPFRONT"].includes(loan.interest_method)) throw no("rate", "This loan bears no interest month by month.");
  if (from < rules.dayOf(loan.received_on)) throw no("from_on", "Choose a day after the loan started.");
}

/* ── Recording ───────────────────────────────────────────────────────────── */

async function record(client, loan, { fields, label, amountXaf = null, actor }) {
  const id = loan.debt_engagement_id;
  const row = await repo.insertChange(client, { debt_engagement_id: id, status: "PENDING", created_by: await resolveActorId(client, actor.user_id), ...fields });
  await log(client, id, events.CHANGE, { kind: row.kind, on_day: fields.on_day, amount: row.amount, rate: row.rate, note: row.note }, actor);
  await decisions.open(client, {
    entityRef: ref(row.debt_change_id), moduleKey: events.MODULE, action: "approve", label, requestedBy: actor.user_id || null, amountXaf,
    url: `/treasury/financing/${id}?tab=payments`,
  });
  return row;
}

/** What the lender asks for paying late, or what we ask of a borrower. */
const penalty = (client, { id, data, actor = {} }) => atomically(client, async () => {
  const loan = await held(client, id);
  assertPenalty(loan);
  if (data.charged_on > await numbering.companyToday(client, loan.entity_id)) throw no("charged_on", "Choose today or an earlier day.");
  if (data.charged_on < rules.dayOf(loan.received_on || loan.started_on)) throw no("charged_on", "Choose a day after the loan started.");
  const amount = round(data.amount, await decimalsOf(client, loan.currency));
  return record(client, loan, {
    fields: { kind: "PENALTY", on_day: data.charged_on, amount, note: data.note }, label: "Penalty on a loan", actor,
    amountXaf: await fx.francsOrNull(client, amount, loan.currency, data.charged_on),
  });
});

/** The rate changes from a day on. */
const rate = (client, { id, data, actor = {} }) => atomically(client, async () => {
  const loan = await held(client, id);
  assertRate(loan, data.from_on);
  if ((await repo.changes(client, id)).some((c) => c.kind === "RATE" && c.status === "PENDING")) {
    throw new AppError("ALREADY_WAITING", "A new rate already waits for approval on this loan. Have it decided first.", 409);
  }
  return record(client, loan, { fields: { kind: "RATE", on_day: data.from_on, rate: data.rate, note: data.note }, label: "New rate on a loan", actor });
});

/* ── Deciding ────────────────────────────────────────────────────────────── */

/** The change, held with its loan, still waiting. */
async function waiting(client, { id, changeId }) {
  const loan = await held(client, id);
  const row = await repo.changeForUpdate(client, changeId);
  if (!row || row.debt_engagement_id !== id) throw new AppError("NOT_FOUND", "This change is no longer on the loan. Reload the page.", 404);
  if (row.status !== "PENDING") throw new AppError("BAD_STATE", "This change is already decided.", 409);
  return { loan, row };
}

const decided = async (client, row, { status, note = null, actor }) => repo.updateChange(client, row.debt_change_id, {
  status, decision_note: note, decided_by: await resolveActorId(client, actor.user_id), decided_at: new Date().toISOString(),
});

/** The penalty enters the books on its own day, or on the first open day after it. */
async function chargePenalty(client, loan, row, actor) {
  assertPenalty(loan);
  const on = await entries.bookingDay(client, { entityId: loan.entity_id, on: row.on_day });
  // No month is open after it either: say so in words that name the way out.
  if (!on) await journalEntry.openPeriodFor(client, { entityId: loan.entity_id, entryDate: row.on_day });
  const amount = Number(row.amount);
  const entry = await entries.penalty(client, { loan, on, amount, actor });
  await repo.insertCharge(client, {
    debt_engagement_id: loan.debt_engagement_id, kind: "PENALTY", charged_on: row.on_day, booked_on: on, amount, owed: true, note: row.note,
    entry_id: entry.entry_id, created_by: row.created_by,
  });
  await costs.share(client, loan, { actor });
  await log(client, loan.debt_engagement_id, events.PENALTY, { amount, charged_on: row.on_day, decision_note: row.note }, actor);
}

/** The rate holds from its day; what the months already recorded should have borne is put right now. */
async function setRate(client, loan, row, actor) {
  assertRate(loan, row.on_day);
  await repo.setRate(client, loan.debt_engagement_id, { from_on: row.on_day, rate: row.rate, note: row.note, created_by: row.created_by });
  await log(client, loan.debt_engagement_id, events.RATE, { from_on: row.on_day, rate: row.rate, note: row.note }, actor);
  await monthly.bringUpTo(client, loan, { to: await numbering.companyToday(client, loan.entity_id), actor });
}

const approve = (client, { id, changeId, actor = {} }) => atomically(client, async () => {
  const { loan, row } = await waiting(client, { id, changeId });
  if (same(row.created_by, actor.user_id)) throw new AppError("SELF_APPROVAL", "You recorded this change, so someone else must approve it.", 403);
  await (row.kind === "RATE" ? setRate : chargePenalty)(client, loan, row, actor);
  await decided(client, row, { status: "APPROVED", actor });
  await decisions.settle(client, ref(changeId), { approved: true, actor });
  return row;
});

const reject = (client, { id, changeId, note, actor = {} }) => atomically(client, async () => {
  const { row } = await waiting(client, { id, changeId });
  if (same(row.created_by, actor.user_id)) throw new AppError("SELF_APPROVAL", "You recorded this change, so someone else must decide it. You can take it back instead.", 403);
  const said = String(note).trim();
  await decided(client, row, { status: "REJECTED", note: said, actor });
  await log(client, id, events.CHANGE_REFUSED, { kind: row.kind, decision_note: said }, actor);
  await decisions.settle(client, ref(changeId), { approved: false, actor, note: said });
  return row;
});

/** Taken back by whoever recorded it, before anybody decided. */
const withdraw = (client, { id, changeId, actor = {} }) => atomically(client, async () => {
  const { row } = await waiting(client, { id, changeId });
  if (row.created_by && !same(row.created_by, actor.user_id)) throw new AppError("NOT_YOURS", "Only the person who recorded it can take it back.", 403);
  const said = "Taken back by the person who recorded it";
  await decided(client, row, { status: "REJECTED", note: said, actor });
  await log(client, id, events.CHANGE_REFUSED, { kind: row.kind, decision_note: said }, actor);
  await decisions.cancel(client, ref(changeId), "Closed because it was taken back.");
  return row;
});

module.exports = { penalty, rate, approve, reject, withdraw };
