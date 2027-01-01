/**
 * The formal warning Praxis prepares after repeated lateness (owner decision,
 * 22 Dec 2026; TIM-40).
 *
 * Three weekly lateness queries in three months, answered or not, and a warning
 * is written with every date, the minutes and the answers. It is a DRAFT for
 * HR: they issue it, change it, or drop it. The employee sees nothing until it
 * is issued, and no money is involved at any point.
 *
 * ── WHAT COUNTS ────────────────────────────────────────────────────────────
 *
 *   · A weekly query raised under the rule of 22 Dec 2026, which is one that
 *     lists its days (`details`). The ones sent before it asked about a single
 *     late morning and were never meant to add up to a warning.
 *   · Once. A query behind a warning that was issued or dropped has been dealt
 *     with, and so has one HR already sanctioned on its own. A warning the
 *     approver declined was not a decision about the lateness, so its queries
 *     count again.
 */
"use strict";

const { emitEvent, audit } = require("../../../shared/events/emit");
const { bestEffort } = require("../attendance/attendance.best-effort");
const { dayFirst, lateDayLines } = require("../attendance/attendance.text");
const { hrDiscipline } = require("@praxis/shared");
const { logger } = require("../../../config/logger");
const events = require("./hr_sanction.events");

const REPEAT_QUERIES = 3;
const REPEAT_MONTHS = 3;
/** The whole text must fit the reason field HR edits it in. */
const LONGEST = 4900;
const LONGEST_ANSWER = 600;

const ref = (id) => `hr_sanction:${id}`;
const shortened = (s, n) => (s.length > n ? `${s.slice(0, n - 3).trimEnd()}...` : s);

/**
 * The warning, from the queries behind it. Pure. Stored in English; My HR says
 * each sentence HR left as it is in the reader's language (client/src/features/
 * hr/written-by-praxis.ts), so a change here is a change there.
 */
function composeWarning(queries) {
  const weeks = queries.map((q) => {
    const d = q.details || {};
    const days = d.days || [];
    const head = `Week of ${dayFirst(d.week_start)} to ${dayFirst(d.week_end || q.work_date)}: ` +
      `${days.length} late ${days.length === 1 ? "day" : "days"}, ${d.total_minutes || q.minutes_late || 0} minutes in all.`;
    const answer = q.response ? `Your answer: ${shortened(String(q.response).trim(), LONGEST_ANSWER)}` : "No answer was given.";
    return [head, ...lateDayLines(days), answer].join("\n");
  });
  const text = [
    "Formal warning for repeated lateness.",
    `You were asked ${queries.length} times in ${REPEAT_MONTHS} months to explain why you arrived late.`,
    ...weeks,
    "You are expected to arrive on time from now on. If this continues, a further sanction may follow.",
  ].join("\n\n");
  return shortened(text, LONGEST);
}

/** The person's lateness queries that no decision has used yet, oldest first. */
async function countedQueries(client, employeeId) {
  const { rows } = await client.query(
    `SELECT q.*
       FROM hr_query q
      WHERE q.employee_id = $1
        AND q.source = 'WEEKLY' AND q.details IS NOT NULL
        AND q.work_date > ((SELECT company_today()) - ($2 || ' months')::interval)
        AND NOT EXISTS (
              SELECT 1 FROM hr_sanction s
               WHERE s.employee_id = q.employee_id
                 AND s.status NOT IN ('PROPOSED','REJECTED')
                 AND (q.hr_query_id = ANY(s.basis_query_ids) OR (s.hr_query_id = q.hr_query_id AND s.status <> 'DROPPED')))
      ORDER BY q.work_date`,
    [employeeId, String(REPEAT_MONTHS)],
  );
  return rows;
}

/**
 * Prepare the warning for one person if they have reached the limit, or bring
 * the one HR has not decided yet up to date. Null below the limit.
 */
async function prepareWarning(client, { employeeId }) {
  const queries = await countedQueries(client, employeeId);
  if (queries.length < REPEAT_QUERIES) return null;
  const reason = composeWarning(queries);
  const ids = queries.map((q) => q.hr_query_id);
  const unanswered = queries.some((q) => !q.response);
  const { rows } = await client.query(
    `INSERT INTO hr_sanction (employee_id, type, reason, status, basis_query_ids, query_unanswered)
     VALUES ($1, 'WARNING', $2, 'PROPOSED', $3::uuid[], $4)
     ON CONFLICT (employee_id) WHERE status = 'PROPOSED'
     DO UPDATE SET reason = EXCLUDED.reason, basis_query_ids = EXCLUDED.basis_query_ids,
                   query_unanswered = EXCLUDED.query_unanswered
     RETURNING *, (xmax = 0) AS inserted`,
    [employeeId, reason, ids, unanswered],
  );
  const { inserted, ...row } = rows[0];
  if (inserted) {
    await emitEvent(client, { eventTypeKey: events.PROPOSED, moduleKey: events.MODULE, entityRef: ref(row.hr_sanction_id), actorUserId: null });
    await audit(client, { actorUserId: null, action: events.PROPOSED, moduleKey: events.MODULE, entityRef: ref(row.hr_sanction_id), after: row });
    await tellHr(client, row, queries.length);
  }
  return row;
}

/** An answer has just come in: a warning still with HR should quote it. */
async function refreshFor(client, employeeId) {
  const { rows } = await client.query("SELECT 1 FROM hr_sanction WHERE employee_id = $1 AND status = 'PROPOSED'", [employeeId]);
  return rows[0] ? prepareWarning(client, { employeeId }) : null;
}

/** Whoever may record a sanction decides it. Best effort: the row is the fact. */
async function tellHr(client, row, count) {
  try {
    await bestEffort(client, "warning_prepared", async () => {
      const notifRepo = require("../../notification/notification.repo");
      const notifications = require("../../notification/notification.service");
      const { rows } = await client.query("SELECT full_name FROM employee WHERE employee_id = $1", [row.employee_id]);
      const { rows: own } = await client.query("SELECT user_id FROM app_user WHERE employee_id = $1", [row.employee_id]);
      const theirs = new Set(own.map((u) => u.user_id));
      const to = (await notifRepo.recipientsWithPermission(client, events.MODULE, "create")).filter((u) => !theirs.has(u));
      await notifications.notifyMany(client, to, {
        eventTypeKey: events.PROPOSED,
        title: `A formal warning is ready for ${(rows[0] && rows[0].full_name) || "an employee"}`,
        body: `${count} lateness queries in ${REPEAT_MONTHS} months. Issue it, choose another sanction, or drop it.`,
        fr: { body: `Avertissement\u00a0: ${count} demandes d'explication pour retard en ${REPEAT_MONTHS} mois. Émettez-le, choisissez une autre sanction ou abandonnez-le.` },
        about: { person: rows[0] && rows[0].full_name },
        entityRef: ref(row.hr_sanction_id),
        url: `/hr/discipline/sanction-${row.hr_sanction_id}`,
      });
    });
  } catch (err) {
    logger.warn({ err: err && err.message, hr_sanction_id: row.hr_sanction_id }, "hr sanction: HR could not be told about a prepared warning");
  }
}

/** The queries behind a warning, as the case dialog lists them. */
async function basisOf(client, row) {
  if (!row || !Array.isArray(row.basis_query_ids) || !row.basis_query_ids.length) return [];
  const { rows } = await client.query(
    `SELECT hr_query_id, subject, work_date, status, minutes_late, details, response, responded_at, due_at, close_note
       FROM hr_query WHERE hr_query_id = ANY($1::uuid[]) ORDER BY work_date`,
    [row.basis_query_ids],
  );
  return rows;
}

/** The one the employee can still answer latest, if any. */
const lastAnswerable = (queries, now = new Date()) =>
  queries.filter((q) => hrDiscipline.stillAnswerable(q, now)).sort((a, b) => new Date(b.due_at) - new Date(a.due_at))[0] || null;

module.exports = { REPEAT_QUERIES, REPEAT_MONTHS, composeWarning, prepareWarning, refreshFor, basisOf, lastAnswerable };
