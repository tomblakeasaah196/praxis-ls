"use strict";
/**
 * HR queries (MOD-71): the first step of a discipline case (tracker I-07).
 *
 *   raise  →  the employee answers in My HR  →  HR sanctions or closes it
 *
 * An answer given on paper is written down by HR for somebody who cannot sign
 * in (`recordAnswer`), and it is marked as such.
 *
 * The sanction itself is hr_sanction's; sanctioning FROM a query closes the
 * query in the same transaction (hr_sanction.service create).
 */
const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { bestEffort } = require("../attendance/attendance.best-effort");
const { assertNotOwnCase } = require("../hr_discipline/hr_discipline.own");
const reconcile = require("../attendance/attendance.reconcile");
const { localDate } = require("../attendance/attendance.rules");
const { dayFirst } = require("../attendance/attendance.text");
const prepared = require("../hr_sanction/hr_sanction.prepared");
const { answerBy } = require("../hr_discipline/hr_discipline.deadline");
const repo = require("./hr_query.repo");
const events = require("./hr_query.events");

const base = makeService({ repo, moduleKey: events.MODULE, entity: "hr_query", events });
const ref = (id) => `hr_query:${id}`;

/**
 * Tell the person they have a question to answer, whoever asked it: HR by hand,
 * or Praxis about a late morning (TIM-12).
 *
 * `email` sends it to their inbox as well, whatever they chose for this kind of
 * alert: the weekly lateness query has a deadline and may lead to a warning.
 *
 * Best effort, in its own savepoint: the query is the fact, the bell is not, and
 * the automatic ones are raised inside a clock-in or the nightly run.
 */
async function tellEmployee(client, row, { email = false } = {}) {
  try {
    await bestEffort(client, "hr_query_notice", async () => {
      const { rows } = await client.query(
        "SELECT user_id FROM app_user WHERE employee_id = $1 AND status = 'ACTIVE'",
        [row.employee_id],
      );
      const notifications = require("../../notification/notification.service");
      const notice = {
        eventTypeKey: events.CREATED,
        title: "You have a query to answer",
        body: row.subject,
        // The question itself stays in Praxis: the email says one is waiting and
        // until when (mail/words.js `private`).
        about: { due: row.due_at || null },
        entityRef: ref(row.hr_query_id),
        url: "/workspace/my-hr?tab=discipline",
      };
      if (!email) await notifications.notifyMany(client, rows.map((x) => x.user_id), notice);
      else for (const { user_id: userId } of rows) await notifications.notify(client, { ...notice, userId, forceEmail: true, confirmCommitted: true });
    });
  } catch (err) {
    logger.warn({ err: err && err.message, hr_query_id: row.hr_query_id }, "hr query: the employee could not be notified");
  }
}

/** The caller's own queries (self-service). */
async function mine(client, employeeId) {
  if (!employeeId) return [];
  return repo.list(client, { employee_id: employeeId, limit: 200 });
}

/**
 * One query, with the money still riding on it: the deductions on the days it
 * is about that nobody has waived (TIM-09). HR is asked about them when they
 * accept the explanation; until 22 Dec 2026 the case never mentioned them.
 */
async function get(client, id) {
  const row = await repo.get(client, id);
  if (!row) return null;
  const days = await repo.chargedDays(client, row);
  return { ...row, deduction: { days: days.length, amount: days.reduce((n, d) => n + Number(d.deduction_amount), 0) } };
}

/** The query, held for this decision, and never the caller's own (TIM-15). */
async function lockForSomeoneElse(client, id, actor, what) {
  const row = await repo.lockForDecision(client, id);
  if (row) await assertNotOwnCase(client, { employeeId: row.employee_id, actor, entityRef: ref(id), what });
  return row;
}

/** The deadline the form proposes, and the one a query raised without one gets. */
async function deadline(client, { employeeId = null } = {}) {
  return { due_at: await answerBy(client, { employeeId, timeZone: await reconcile.timezoneOf(client) }) };
}

/**
 * Raise a query. The issuer is stamped from the caller. The answer deadline, when
 * the form leaves it empty, is the end of the working day that leaves the
 * employee 48 hours (owner, 4 Dec 2026), holidays included (`deadline`).
 */
async function create(client, { data, actor }) {
  // DATA 2.4: issued_by is REFERENCES app_user(user_id); a live user id raises
  // 23503 beside sandbox data, so it goes through the same guard emit.js uses.
  const row = await base.create(client, {
    data: {
      ...data,
      due_at: data.due_at || (await deadline(client, { employeeId: data.employee_id })).due_at,
      issued_by: await resolveActorId(client, actor.user_id),
    },
    actor,
  });
  await tellEmployee(client, row);
  return row;
}

/** The employee responds to their own OPEN query. HR is told (notify-events). */
async function respond(client, { id, employeeId, response }) {
  if (!employeeId) throw new AppError("NO_EMPLOYEE", "Your account isn't linked to an employee record", 400);
  return atomically(client, async () => {
    const row = await repo.respond(client, id, employeeId, response);
    if (!row) throw new AppError("NOT_FOUND", "Query not found, not yours, or already answered", 404);
    await emitEvent(client, { eventTypeKey: events.RESPONDED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: null });
    await audit(client, { actorUserId: null, outsider: true, action: events.RESPONDED, moduleKey: events.MODULE, entityRef: ref(id), after: row });
    await prepared.refreshFor(client, row.employee_id);
    return row;
  });
}

/**
 * HR writes down an answer given on paper or in person (TIM-45). Somebody with
 * no sign-in could never answer, so their case went overdue and counted as
 * unanswered. The record says who wrote it down and the day it was given.
 */
async function recordAnswer(client, { id, response, answered_on: answeredOn = null, actor }) {
  return atomically(client, async () => {
    const before = await lockForSomeoneElse(client, id, actor, "answer to a query");
    if (!before) throw new AppError("NOT_FOUND", "Query not found", 404);
    if (before.status !== "OPEN") {
      throw new AppError("QUERY_NOT_OPEN", before.status === "CLOSED" ? "This query is already closed." : "This query already has an answer.", 409);
    }
    const timeZone = await reconcile.timezoneOf(client);
    const today = localDate(new Date(), timeZone);
    const asked = localDate(before.created_at, timeZone);
    const day = answeredOn || today;
    if (day > today || day < asked) {
      throw new AppError("VALIDATION_ERROR", "Invalid body", 422, {
        answered_on: [day > today ? "The day they answered cannot be in the future." : `The query was sent on ${dayFirst(asked)}. They cannot have answered before.`],
      });
    }
    const row = await repo.recordAnswer(client, id, {
      response, recordedBy: await resolveActorId(client, actor.user_id),
      answeredOn: day === today ? null : day, timeZone,
    });
    await emitEvent(client, { eventTypeKey: events.ANSWER_RECORDED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id });
    await audit(client, { actorUserId: actor.user_id, action: events.ANSWER_RECORDED, moduleKey: events.MODULE, entityRef: ref(id), after: row });
    await prepared.refreshFor(client, row.employee_id);
    return row;
  });
}

/**
 * HR closes a query with no sanction ("explanation accepted").
 *
 * `waive_deduction`: accepting the explanation also waives what the days it is
 * about would cost (TIM-09). The query told the employee the deduction "stands
 * until this query is resolved"; closing it used to leave the money coming off.
 */
async function close(client, { id, note = null, waive_deduction: waive = false, actor }) {
  return atomically(client, async () => {
    const before = await lockForSomeoneElse(client, id, actor, "query");
    if (waive && before) {
      const justification = `The explanation on the query was accepted${note ? `: ${note}` : "."}`;
      for (const day of await repo.chargedDays(client, before)) {
        await reconcile.setJustified(client, { id: day.attendance_day_id, justified: true, justification, actor, keepQuery: id });
      }
    }
    const row = await repo.close(client, id, { closedBy: await resolveActorId(client, actor.user_id), note: note || null });
    if (!row) throw new AppError("QUERY_ALREADY_CLOSED", "This query is already closed, or does not exist", 409);
    await emitEvent(client, { eventTypeKey: events.CLOSED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id });
    await audit(client, { actorUserId: actor.user_id, action: events.CLOSED, moduleKey: events.MODULE, entityRef: ref(id), after: row });
    return row;
  });
}

/** An edit or a removal follows the same rule as a decision: not your own. */
async function update(client, { id, patch, actor }) {
  await lockForSomeoneElse(client, id, actor, "query");
  return base.update(client, { id, patch, actor });
}
async function archive(client, { id, actor }) {
  await lockForSomeoneElse(client, id, actor, "query");
  return base.archive(client, { id, actor });
}

module.exports = {
  ...base,
  get,
  create,
  update,
  archive,
  mine,
  respond,
  recordAnswer,
  close,
  tellEmployee,
  deadline,
};
