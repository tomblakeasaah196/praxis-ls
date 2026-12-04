"use strict";
/**
 * HR queries (MOD-71): the first step of a discipline case (tracker I-07).
 *
 *   raise  →  the employee answers in My HR  →  HR sanctions or closes it
 *
 * The sanction itself is hr_sanction's; sanctioning FROM a query closes the
 * query in the same transaction (hr_sanction.service create).
 */
const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { hrDiscipline } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const repo = require("./hr_query.repo");
const events = require("./hr_query.events");

const base = makeService({ repo, moduleKey: events.MODULE, entity: "hr_query", events });
const ref = (id) => `hr_query:${id}`;

/** Best-effort: the query is the fact; the bell is not. */
async function tellEmployee(client, row) {
  try {
    const { rows } = await client.query(
      "SELECT user_id FROM app_user WHERE employee_id = $1 AND status = 'ACTIVE'",
      [row.employee_id],
    );
    const notifications = require("../../notification/notification.service");
    await notifications.notifyMany(client, rows.map((x) => x.user_id), {
      eventTypeKey: events.CREATED,
      title: "You have a query to answer",
      body: row.subject,
      entityRef: ref(row.hr_query_id),
      url: "/workspace/my-hr?tab=discipline",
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
 * Raise a query. The issuer is stamped from the caller and the answer deadline
 * defaults to 48 hours (owner, 4 Dec 2026) when the form leaves it empty.
 */
async function create(client, { data, actor }) {
  // DATA 2.4: issued_by is REFERENCES app_user(user_id); a live user id raises
  // 23503 beside sandbox data, so it goes through the same guard emit.js uses.
  const row = await base.create(client, {
    data: {
      ...data,
      due_at: data.due_at || hrDiscipline.defaultDueAt().toISOString(),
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
    await audit(client, { actorUserId: null, action: events.RESPONDED, moduleKey: events.MODULE, entityRef: ref(id), after: row });
    return row;
  });
}

/** HR closes a query with no sanction ("explanation accepted"). */
async function close(client, { id, note = null, actor }) {
  return atomically(client, async () => {
    const row = await repo.close(client, id, { closedBy: await resolveActorId(client, actor.user_id), note: note || null });
    if (!row) throw new AppError("QUERY_ALREADY_CLOSED", "This query is already closed, or does not exist", 409);
    await emitEvent(client, { eventTypeKey: events.CLOSED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id });
    await audit(client, { actorUserId: actor.user_id, action: events.CLOSED, moduleKey: events.MODULE, entityRef: ref(id), after: row });
    return row;
  });
}

module.exports = {
  ...base,
  get: (client, id) => repo.get(client, id),
  create,
  mine,
  respond,
  close,
};
