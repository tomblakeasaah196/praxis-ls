/**
 * Who is never asked about lateness (owner decision, 22 Dec 2026; TIM-41).
 *
 * Two reasons, kept apart because only one of them can be changed:
 *
 *   TOP   the person at the top of the company: no manager, and the CEO role on
 *         their sign-in or the title of managing director. A letter from Praxis
 *         asking them to explain themselves goes to nobody above them.
 *   HR    HR took this person out, from their employee page, with a reason.
 *
 * An exemption is about being ASKED. The clock, the figures and the house rules
 * are the same for everybody.
 */
"use strict";

const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { identityPrefix } = require("../../../shared/db/identity-schema");
const { AppError } = require("../../../utils/errors");
const { assertNotOwnCase, MODULE } = require("./hr_discipline.own");

/** Written in full in the title field, so a deputy or an assistant is not one. */
const TOP_TITLES = [
  "managing director", "chief executive officer", "chief executive", "ceo",
  "directeur général", "directrice générale", "président directeur général", "président-directeur général", "pdg",
];

const EVENTS = { EXEMPTED: "hr_discipline.lateness_exempted", INCLUDED: "hr_discipline.lateness_included" };
const ref = (id) => `employee:${id}`;

/** Map of employee_id to "TOP" or "HR", for the exempt among `employeeIds`. */
async function exemptAmong(client, employeeIds) {
  const ids = [...new Set((employeeIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT e.employee_id, e.lateness_exempt,
            (e.reports_to IS NULL AND (
               lower(btrim(coalesce(e.job_title, ''))) = ANY($2::text[])
               OR EXISTS (SELECT 1 FROM ${id}app_user u
                            JOIN ${id}user_role ur ON ur.user_id = u.user_id
                            JOIN ${id}role r ON r.role_id = ur.role_id
                           WHERE u.employee_id = e.employee_id AND u.status = 'ACTIVE' AND r.code = 'CEO')
            )) AS is_top
       FROM employee e
      WHERE e.employee_id = ANY($1::uuid[])`,
    [ids, TOP_TITLES],
  );
  const out = new Map();
  for (const r of rows) {
    if (r.is_top) out.set(r.employee_id, "TOP");
    else if (r.lateness_exempt) out.set(r.employee_id, "HR");
  }
  return out;
}

/** What the employee page shows. */
async function get(client, employeeId) {
  const { rows } = await client.query(
    `SELECT e.employee_id, e.lateness_exempt_note AS note, e.lateness_exempt_at AS exempt_at, u.full_name AS exempt_by_name
       FROM employee e LEFT JOIN app_user u ON u.user_id = e.lateness_exempt_by
      WHERE e.employee_id = $1`,
    [employeeId],
  );
  if (!rows[0]) throw new AppError("NOT_FOUND", "Employee not found", 404);
  const source = (await exemptAmong(client, [employeeId])).get(employeeId) || null;
  return { ...rows[0], exempt: !!source, source };
}

async function set(client, { employeeId, data, actor = {} }) {
  return atomically(client, async () => {
    const before = await get(client, employeeId);
    await assertNotOwnCase(client, {
      employeeId, actor, entityRef: ref(employeeId), what: "lateness exemption",
      message: "You cannot exempt yourself. Ask someone else in HR.",
    });
    if (before.source === "TOP") {
      throw new AppError("TOP_NEVER_ASKED", "This person is at the top of the company and never gets a lateness query.", 409);
    }
    const actorId = await resolveActorId(client, actor.user_id);
    await client.query(
      `UPDATE employee
          SET lateness_exempt = $2,
              lateness_exempt_note = $3,
              lateness_exempt_by = CASE WHEN $2 THEN $4::uuid END,
              lateness_exempt_at = CASE WHEN $2 THEN now() END,
              updated_at = now()
        WHERE employee_id = $1`,
      [employeeId, data.exempt, data.exempt ? data.note : null, actorId],
    );
    const after = await get(client, employeeId);
    const key = data.exempt ? EVENTS.EXEMPTED : EVENTS.INCLUDED;
    await emitEvent(client, { eventTypeKey: key, moduleKey: MODULE, entityRef: ref(employeeId), actorUserId: actor.user_id });
    await audit(client, { actorUserId: actor.user_id, action: key, moduleKey: MODULE, entityRef: ref(employeeId), before, after });
    if (data.exempt) await settleExempt(client, { employeeIds: [employeeId], actor });
    return after;
  });
}

/**
 * Nothing is left waiting on somebody who is no longer asked: their open weekly
 * lateness queries are closed and a warning Praxis prepared is dropped, each
 * with a note. Nothing is deleted, an answer already given stays on file, and a
 * query HR wrote by hand is HR's to close.
 *
 * Every morning this also catches whoever became the person at the top, and it
 * is what closes the queries sent before the exemption existed.
 */
async function settleExempt(client, { employeeIds = null, actor = {} } = {}) {
  const { rows: waiting } = await client.query(
    `SELECT DISTINCT employee_id FROM (
       SELECT employee_id FROM hr_query WHERE source = 'WEEKLY' AND status <> 'CLOSED'
       UNION ALL
       SELECT employee_id FROM hr_sanction WHERE status = 'PROPOSED'
     ) w WHERE $1::uuid[] IS NULL OR employee_id = ANY($1::uuid[])`,
    [employeeIds],
  );
  const exempt = await exemptAmong(client, waiting.map((r) => r.employee_id));
  const out = { queries: 0, warnings: 0 };
  if (!exempt.size) return out;
  const actorId = await resolveActorId(client, actor.user_id);
  for (const [employeeId, source] of exempt) {
    const note = source === "TOP"
      ? "Closed by Praxis: the person at the top of the company is not asked about lateness."
      : "Closed by Praxis: HR exempted this person from lateness queries.";
    const { rows: closed } = await client.query(
      `UPDATE hr_query
          SET status = 'CLOSED', closed_at = now(), closed_by = $2, close_note = $3
        WHERE employee_id = $1 AND source = 'WEEKLY' AND status <> 'CLOSED'
        RETURNING *`,
      [employeeId, actorId, note],
    );
    for (const row of closed) await record(client, "hr_query.closed", `hr_query:${row.hr_query_id}`, row, actor);
    const { rows: dropped } = await client.query(
      `UPDATE hr_sanction SET status = 'DROPPED', approved_by = $2, approved_at = now(), decision_note = $3
        WHERE employee_id = $1 AND status = 'PROPOSED'
        RETURNING *`,
      [employeeId, actorId, note],
    );
    for (const row of dropped) await record(client, "hr_sanction.dropped", `hr_sanction:${row.hr_sanction_id}`, row, actor);
    out.queries += closed.length;
    out.warnings += dropped.length;
  }
  return out;
}

async function record(client, key, entityRef, row, actor) {
  await emitEvent(client, { eventTypeKey: key, moduleKey: MODULE, entityRef, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: key, moduleKey: MODULE, entityRef, after: row });
}

module.exports = { exemptAmong, get, set, settleExempt, TOP_TITLES };
