/**
 * Appraisal cycles and reviews (MOD-13 / 0701).
 *
 * ── THE THREE THINGS THIS ADDS, AND WHY EACH ONE MATTERS ───────────────────
 *
 *   A CYCLE, so "who has not been appraised for H1?" is answerable. It was not:
 *   `period_code` was a string on each KPI row, and nothing knew a round was
 *   open, scoring, or done.
 *
 *   EVIDENCE, so the objective half of a review is not somebody's recollection.
 *   The product already knew how punctual each person was, what rules they
 *   breached, what leave they took and what training they completed — and the
 *   appraisal ignored all of it.
 *
 *   THE EMPLOYEE, so a performance record that may later justify a dismissal
 *   has been seen by the person it is about. There was `rated_by` and nothing
 *   else.
 *
 * ── WHAT THE SCORER WILL NOT DO ────────────────────────────────────────────
 *
 * It never touches a CALIBRATED row. A manager's judgement has to survive
 * somebody pressing "re-score" a fortnight later — otherwise the button is a
 * way to quietly erase a decision, and nobody would dare press it.
 *
 * It writes `ai_rating`, never `rating`. The two sit side by side permanently:
 * the entire value of showing a manager an evidence-derived number is that they
 * can disagree with it, and a column that silently becomes one or the other
 * destroys exactly that.
 */
"use strict";
const { audit, emitEvent, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const events = require("./appraisal.events");
const ev = require("./appraisal.evidence");
const training = require("./appraisal.training");
const notify = require("./appraisal-notify");
const llm = require("../../../services/ai/llm.service");
const { assertNotOwn } = require("../../../shared/rbac/own-record");
const { logger } = require("../../../config/logger");

const cycleRef = (id) => `appraisal_cycle:${id}`;
const reviewRef = (id) => `appraisal_review:${id}`;

/* ── Cycles ──────────────────────────────────────────────────────────────── */

async function listCycles(client) {
  const { rows } = await client.query(
    `SELECT c.*,
            (SELECT count(*) FROM appraisal_review r WHERE r.appraisal_cycle_id = c.appraisal_cycle_id)::int AS review_count,
            (SELECT count(*) FROM appraisal_review r
              WHERE r.appraisal_cycle_id = c.appraisal_cycle_id
                AND r.status IN ('ACKNOWLEDGED','FINALISED'))::int AS settled_count,
            (SELECT count(DISTINCT a.employee_id) FROM appraisal a
              WHERE a.appraisal_cycle_id = c.appraisal_cycle_id
                AND a.self_rating IS NOT NULL)::int AS self_count
       FROM appraisal_cycle c
      ORDER BY c.starts_on DESC`,
  );
  return rows;
}

const getCycle = async (client, id) => {
  const { rows } = await client.query("SELECT * FROM appraisal_cycle WHERE appraisal_cycle_id = $1", [id]);
  return rows[0] || null;
};

/** Three stages and an archive flag, forward only (owner, 5 Dec 2026). A round
 *  is created OPEN (see appraisal.round.js), and there is no Calibration. */
const CYCLE_TRANSITIONS = {
  OPEN: ["SCORING"],
  SCORING: ["RELEASED"],
  RELEASED: ["CLOSED"],
  CLOSED: [],
};

/** "Ama, Kofi and 3 others" for a message that has to stay one line. */
function namesOf(list, max = 5) {
  const names = [...new Set(list.filter(Boolean))];
  if (names.length <= max) return names.join(", ");
  const rest = names.length - max;
  return `${names.slice(0, max).join(", ")} and ${rest} ${rest === 1 ? "other" : "others"}`;
}

/**
 * Scoring starts on weights that add up. The screen only mentioned it, so a KPI
 * with no weight counted for nothing and nobody was told (PAY-17).
 */
async function assertWeights(client, cycleId) {
  const { rows } = await client.query(
    `SELECT kt.employee_id, e.full_name, kt.weight
       FROM kpi_target kt LEFT JOIN employee e ON e.employee_id = kt.employee_id
      WHERE kt.appraisal_cycle_id = $1 ORDER BY e.full_name`,
    [cycleId],
  );
  const people = new Map();
  for (const r of rows) {
    const p = people.get(r.employee_id) || { name: r.full_name, lines: [] };
    p.lines.push(r);
    people.set(r.employee_id, p);
  }
  const wrong = [...people.values()].map((p) => ({ name: p.name, ...ev.weightCheck(p.lines) })).filter((p) => !p.balanced);
  if (!wrong.length) return;
  const said = wrong.map((p) => `${p.name || "Someone"} (${p.unweighted ? "a KPI has no weight" : `${p.total}%`})`);
  throw new AppError(
    "WEIGHTS_NOT_100",
    `The KPI weights must add up to 100 before scoring starts. Correct them for ${namesOf(said)}.`,
    422,
    // Objects, not strings: a screen prints strings here as the message.
    { people: wrong.filter((p) => p.name).map((p) => ({ name: p.name })) },
  );
}

async function setCycleStatus(client, { id, status, actor = {} }) {
  const before = await getCycle(client, id);
  if (!before) return null;
  const allowed = CYCLE_TRANSITIONS[before.status] || [];
  if (!allowed.includes(status)) {
    // Said in the stage words the screen uses (UX-01: no codes, no arrows).
    const word = { OPEN: "Open", SCORING: "Scoring", RELEASED: "Released", CLOSED: "Closed" };
    throw new AppError(
      "INVALID_TRANSITION",
      `This round is ${word[before.status] || before.status} and cannot move to ${word[status] || status}`,
      422,
    );
  }
  if (status === "SCORING") await assertWeights(client, id);
  // Releasing is the moment employees can read their reviews. A review still in
  // DRAFT at that point would be shown half-written, which is worse than being
  // late — so the cycle refuses to release until every review has been
  // submitted.
  if (status === "RELEASED") {
    const { rows } = await client.query(
      "SELECT count(*)::int AS n FROM appraisal_review WHERE appraisal_cycle_id = $1 AND status = 'DRAFT'",
      [id],
    );
    if (rows[0].n > 0) {
      const n = rows[0].n;
      const message =
        n === 1
          ? "1 review is still a draft. Submit it, then release the round."
          : `${n} reviews are still drafts. Submit them, then release the round.`;
      throw new AppError("REVIEWS_INCOMPLETE", message, 422, {
        status: ["Submit every review before releasing the cycle."],
      });
    }
  }
  const { rows } = await client.query(
    "UPDATE appraisal_cycle SET status = $2, updated_at = now() WHERE appraisal_cycle_id = $1 RETURNING *",
    [id, status],
  );
  await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: cycleRef(id), actorUserId: actor.user_id || null, payload: { from: before.status, to: status } });
  await audit(client, { actorUserId: actor.user_id || null, action: "appraisal_cycle.status_changed", moduleKey: events.MODULE, entityRef: cycleRef(id), before, after: rows[0] });
  // Managers hear that their team is ready to be rated (PAY-61).
  if (status === "SCORING") await notify.tellScoring(client, { cycle: rows[0], actor });
  // Everyone hears the same day: each person that their review is ready, and HR
  // that the round went out.
  if (status === "RELEASED") await notify.tellReleased(client, { cycle: rows[0], actor });
  return rows[0];
}

/* ── Evidence ────────────────────────────────────────────────────────────── */

/**
 * Everything the system already knows about one employee over a window.
 *
 * One query per source rather than one giant join: the sources are independent,
 * a tenant may have none of them (the reconciler unrun, no training rostered),
 * and a join would turn "no attendance" into "no row" for training as well.
 */
async function gather(client, { employeeId, from, to }) {
  const facts = {};

  const { rows: att } = await client.query(
    `SELECT count(*) FILTER (WHERE status IN ('PRESENT','LATE'))::int AS present_days,
            count(*) FILTER (WHERE status = 'LATE' AND NOT justified)::int AS late_days,
            count(*) FILTER (WHERE status = 'ABSENT' AND NOT justified)::int AS absent_days,
            count(*) FILTER (WHERE status IN ('PRESENT','LATE','ABSENT'))::int AS expected_days,
            count(*) FILTER (WHERE hr_rule_id IS NOT NULL AND NOT justified)::int AS breaches
       FROM attendance_day
      WHERE employee_id = $1 AND work_date BETWEEN $2 AND $3`,
    [employeeId, from, to],
  );
  Object.assign(facts, att[0] || {});

  // Discipline: sanctions HR issued over the period for something Attendance did
  // not already count. One that came out of a lateness or absence query is the
  // same breach as the day above, and nobody is marked down twice for a morning.
  const { rows: disc } = await client.query(
    `SELECT count(*)::int AS sanctions
       FROM hr_sanction s
       LEFT JOIN hr_query q ON q.hr_query_id = s.hr_query_id
      WHERE s.employee_id = $1 AND s.status = 'ACTIVE'
        AND s.effective_date BETWEEN $2 AND $3
        AND coalesce(q.source, 'MANUAL') = 'MANUAL'`,
    [employeeId, from, to],
  );
  Object.assign(facts, disc[0] || {});

  const { rows: tr } = await client.query(
    `SELECT count(*)::int AS rostered, count(*) FILTER (WHERE ta.attended)::int AS attended
       FROM training_attendance ta
       JOIN training t ON t.training_id = ta.training_id
      WHERE ta.employee_id = $1
        AND t.status = 'DONE'
        AND t.scheduled_on BETWEEN $2 AND $3`,
    [employeeId, from, to],
  );
  Object.assign(facts, tr[0] || {});

  // Sales (MOD-20 leads): the leads this person owns through their Praxis
  // account(s). Gained = came in during the period. Turned into a client = was
  // made a client during the period, whenever it came in (owner, 17 Dec 2026).
  // The moment it was made a client is the lead.converted event; a lead tied to
  // a client before events were kept falls back to when that client was created.
  const { rows: crm } = await client.query(
    `WITH mine AS (SELECT user_id FROM app_user WHERE employee_id = $1)
     SELECT EXISTS (SELECT 1 FROM mine) AS has_login,
            count(*) FILTER (WHERE l.created_at::date BETWEEN $2 AND $3)::int AS prospects_gained,
            count(*) FILTER (WHERE l.client_id IS NOT NULL
                               AND coalesce(conv.at, cm.created_at)::date BETWEEN $2 AND $3)::int AS prospects_converted
       FROM (SELECT 1) one
       LEFT JOIN lead l ON l.owner_user_id IN (SELECT user_id FROM mine)
       LEFT JOIN client_master cm ON cm.client_id = l.client_id
       LEFT JOIN LATERAL (SELECT min(ev.created_at) AS at FROM event_log ev
                           WHERE ev.event_type_key = 'lead.converted'
                             AND ev.entity_ref = 'lead:' || l.lead_id::text) conv ON l.client_id IS NOT NULL`,
    [employeeId, from, to],
  );
  Object.assign(facts, crm[0] || {});

  return facts;
}

/** The counts behind a score, and why there is none when there is none. */
const working = (out) => JSON.stringify({ ...(out.evidence || {}), ...(out.reason ? { reason: out.reason } : {}) });

/**
 * Score every auto-sourced target for one employee in a cycle.
 *
 * Writes `ai_rating` and the working onto the appraisal row, creating the row
 * if the target has none yet — a KPI nobody has scored by hand still deserves
 * its evidence gathered, and that is most of them at the start of a round.
 *
 * A review already submitted is left alone (PAY-19): its lines used to change
 * under an overall score that did not, and the employee read figures that do
 * not give the total.
 */
async function scoreEmployee(client, { cycleId, employeeId, actor = {} }) {
  const cycle = await getCycle(client, cycleId);
  if (!cycle) throw new AppError("NOT_FOUND", "Cycle not found", 404);
  if (["RELEASED", "CLOSED"].includes(cycle.status)) {
    throw new AppError("INVALID_TRANSITION", "This round has been released, so its scores can no longer change", 422);
  }
  const { rows: held } = await client.query(
    "SELECT 1 FROM appraisal_review WHERE appraisal_cycle_id = $1 AND employee_id = $2 AND status <> 'DRAFT'",
    [cycleId, employeeId],
  );
  if (held.length) return { scored: 0, skipped: 0, targets: 0, submitted: true };

  const { rows: targets } = await client.query(
    `SELECT * FROM kpi_target
      WHERE employee_id = $1 AND (appraisal_cycle_id = $2 OR appraisal_cycle_id IS NULL)
      ORDER BY metric`,
    [employeeId, cycleId],
  );
  if (!targets.length) return { scored: 0, skipped: 0, targets: 0 };

  const facts = await gather(client, { employeeId, from: cycle.starts_on, to: cycle.ends_on });
  const actorId = await resolveActorId(client, actor.user_id);
  let scored = 0;
  let skipped = 0;

  for (const t of targets) {
    const { rows: existing } = await client.query(
      "SELECT * FROM appraisal WHERE kpi_target_id = $1 AND employee_id = $2 ORDER BY created_at LIMIT 1",
      [t.kpi_target_id, employeeId],
    );
    const row = existing[0] || null;
    // A judgement a human has made is never overwritten. The button must be
    // safe to press, or nobody will press it.
    if (row && row.is_calibrated) {
      skipped += 1;
      continue;
    }

    const out = ev.scoreTarget(t, {
      ...facts,
      actual: row ? row.actual_value : null,
      target: t.target_value,
    });

    if (row) {
      await client.query(
        `UPDATE appraisal SET ai_rating = $2, ai_evidence = $3, ai_scored_at = now(), appraisal_cycle_id = $4
          WHERE appraisal_id = $1`,
        [row.appraisal_id, out.rating, working(out), cycleId],
      );
    } else {
      await client.query(
        `INSERT INTO appraisal (kpi_target_id, employee_id, period_code, appraisal_cycle_id,
                                ai_rating, ai_evidence, ai_scored_at, rated_by)
         VALUES ($1,$2,$3,$4,$5,$6, now(), $7)`,
        [t.kpi_target_id, employeeId, cycle.code, cycleId, out.rating,
          working(out), actorId],
      );
    }
    if (out.rating !== null) scored += 1;
  }

  return { scored, skipped, targets: targets.length, facts };
}

/* ── Reviews ─────────────────────────────────────────────────────────────── */

const REVIEW_SELECT = `
  SELECT r.*, e.full_name AS employee_name, c.code AS cycle_code, c.name AS cycle_name,
         c.status AS cycle_status, c.starts_on, c.ends_on
    FROM appraisal_review r
    LEFT JOIN employee e ON e.employee_id = r.employee_id
    LEFT JOIN appraisal_cycle c ON c.appraisal_cycle_id = r.appraisal_cycle_id`;

async function listReviews(client, q = {}) {
  const params = [];
  const wh = [];
  if (q.cycle_id) { params.push(q.cycle_id); wh.push(`r.appraisal_cycle_id = $${params.length}`); }
  if (q.employee_id) { params.push(q.employee_id); wh.push(`r.employee_id = $${params.length}`); }
  if (q.status) { params.push(q.status); wh.push(`r.status = $${params.length}`); }
  const { rows } = await client.query(
    `${REVIEW_SELECT} ${wh.length ? "WHERE " + wh.join(" AND ") : ""} ORDER BY e.full_name`,
    params,
  );
  return rows;
}

/**
 * One review, with the rows behind its number.
 *
 * The KPI lines always travel with it: a score without its working is exactly
 * what an employee cannot argue with, and being unable to argue with it is what
 * makes an appraisal process feel arbitrary.
 */
async function getReview(client, id) {
  const { rows } = await client.query(`${REVIEW_SELECT} WHERE r.appraisal_review_id = $1`, [id]);
  const review = rows[0];
  if (!review) return null;
  const { rows: lines } = await client.query(
    `SELECT a.appraisal_id, a.kpi_target_id, a.rating, a.ai_rating, a.ai_evidence, a.is_calibrated, a.comments,
            a.self_rating, a.self_note, a.override_note,
            a.actual_value, kt.metric, kt.kind, kt.target_value, kt.target_unit, kt.target_text,
            kt.weight, kt.auto_source, kt.scale_max
       FROM appraisal a
       LEFT JOIN kpi_target kt ON kt.kpi_target_id = a.kpi_target_id
      WHERE a.employee_id = $1 AND a.appraisal_cycle_id = $2
      ORDER BY kt.metric`,
    [review.employee_id, review.appraisal_cycle_id],
  );
  // Low scores carry a training suggestion, for the manager to see while rating.
  const suggestion = await training.suggestFor(client, { employeeId: review.employee_id, lines });
  return { ...review, lines, weights: ev.weightCheck(lines), training: suggestion };
}

/** Open (or refresh) the review for one employee in a cycle. */
async function upsertReview(client, { cycleId, employeeId, actor = {} }) {
  const { rows } = await client.query(
    `INSERT INTO appraisal_review (appraisal_cycle_id, employee_id)
     VALUES ($1,$2)
     ON CONFLICT (appraisal_cycle_id, employee_id) DO UPDATE SET updated_at = now()
     RETURNING *`,
    [cycleId, employeeId],
  );
  await audit(client, { actorUserId: actor.user_id || null, action: "appraisal_review.opened", moduleKey: events.MODULE, entityRef: reviewRef(rows[0].appraisal_review_id), after: rows[0] });
  return getReview(client, rows[0].appraisal_review_id);
}

const OWN_REVIEW = "This is your own review. Ask a colleague who may rate appraisals to do it.";
const mayEdit = (client, review, actor, action = "edit") =>
  assertNotOwn(client, { actor, employeeId: review.employee_id, moduleKey: events.MODULE, action, message: OWN_REVIEW });

/** A line's figure: the manager's, else the evidence's. Null when neither. */
const figureOf = (l) => (l.rating === null || l.rating === undefined ? l.ai_rating ?? null : l.rating);

/** The overall score and its band, from a review's lines. */
function rollUp(lines) {
  const roll = ev.overall(lines.map((l) => ({ rating: figureOf(l), weight: l.weight })));
  const scale = lines.reduce((m, l) => Math.max(m, Number(l.scale_max) || ev.DEFAULT_SCALE), ev.DEFAULT_SCALE);
  return { score: roll.score, band: ev.bandFor(roll.score, scale) };
}

/**
 * Freeze the figures and send the review up.
 *
 * The roll-up is computed HERE and stored, not derived on read: a score an
 * employee has acknowledged must not change afterwards because somebody edited
 * a KPI weight in the next cycle.
 *
 * One press used to freeze an empty review for good (PAY-07). It now waits for
 * Scoring and for a rating on every KPI, and names the ones missing.
 */
async function submitReview(client, { id, managerComment = null, actor = {} }) {
  const review = await getReview(client, id);
  if (!review) return null;
  if (review.status !== "DRAFT") {
    throw new AppError("INVALID_TRANSITION", `This review is already ${review.status.toLowerCase()}`, 422);
  }
  if (review.cycle_status === "OPEN") {
    throw new AppError("ROUND_OPEN", "People are still rating themselves. Move the round to Scoring, then submit this review", 422);
  }
  const own = await mayEdit(client, review, actor);
  const missing = review.lines.filter((l) => figureOf(l) === null);
  if (!review.lines.length || missing.length) {
    const what = missing.length
      ? `Rate every KPI before submitting. Still without a rating: ${namesOf(missing.map((l) => l.metric))}`
      : "This review has no KPI to rate, so there is nothing to submit";
    throw new AppError("RATINGS_MISSING", what, 422, { lines: missing.map((l) => ({ metric: l.metric })) });
  }
  // The human rating decides; the machine's suggestion is only used where no
  // human has given one. It becomes the rating here (PAY-25): left null, the
  // KPI vanished from the Ratings list and could never carry a reward.
  // `is_calibrated` stays false, which is how a reader tells the two apart.
  const roll = rollUp(review.lines);
  const actorId = await resolveActorId(client, actor.user_id);
  await client.query(
    `UPDATE appraisal SET rating = ai_rating, rated_at = now(), rated_by = $3
      WHERE employee_id = $1 AND appraisal_cycle_id = $2 AND rating IS NULL AND ai_rating IS NOT NULL`,
    [review.employee_id, review.appraisal_cycle_id, actorId],
  );

  const { rows } = await client.query(
    `UPDATE appraisal_review
        SET status = 'SUBMITTED', overall_score = $2, band = $3,
            manager_comment = coalesce($4, manager_comment),
            submitted_by = $5, submitted_at = now(), updated_at = now()
      WHERE appraisal_review_id = $1 RETURNING *`,
    [id, roll.score, roll.band, managerComment, actorId],
  );
  await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: reviewRef(id), actorUserId: actor.user_id || null, payload: { status: "SUBMITTED", score: roll.score } });
  await audit(client, { actorUserId: actor.user_id || null, action: "appraisal_review.submitted", moduleKey: events.MODULE, entityRef: reviewRef(id), before: review, after: { ...rows[0], ...(own ? { own_record: true } : {}) } });
  return getReview(client, id);
}

/** The manager's comment, kept as it is written: it was lost on Close (PAY-21). */
async function saveComment(client, { id, managerComment, actor = {} }) {
  const review = await getReview(client, id);
  if (!review) return null;
  if (review.status !== "DRAFT") {
    throw new AppError("INVALID_TRANSITION", `This review is already ${review.status.toLowerCase()}`, 422);
  }
  await mayEdit(client, review, actor);
  const text = String(managerComment || "").trim() || null;
  if (text === (review.manager_comment || null)) return review;
  await client.query("UPDATE appraisal_review SET manager_comment = $2, updated_at = now() WHERE appraisal_review_id = $1", [id, text]);
  await audit(client, { actorUserId: actor.user_id || null, action: "appraisal_review.updated", moduleKey: events.MODULE, entityRef: reviewRef(id), before: { manager_comment: review.manager_comment }, after: { manager_comment: text } });
  return getReview(client, id);
}

/**
 * Send a submitted review back to Draft, until the round is released.
 *
 * Figures the evidence supplied at submission go back to being a suggestion, so
 * Score From Evidence can refresh them; a person's own ratings stay.
 */
async function sendBack(client, { id, actor = {} }) {
  const review = await getReview(client, id);
  if (!review) return null;
  if (review.status !== "SUBMITTED" || !["OPEN", "SCORING"].includes(review.cycle_status)) {
    const why = review.status === "DRAFT"
      ? "This review is already a draft"
      : "The person has been able to read this review since the round was released, so it can no longer go back to draft";
    throw new AppError("INVALID_TRANSITION", why, 422);
  }
  const own = await mayEdit(client, review, actor, "approve");
  await client.query(
    `UPDATE appraisal SET rating = NULL, rated_at = NULL, rated_by = NULL
      WHERE employee_id = $1 AND appraisal_cycle_id = $2 AND NOT is_calibrated`,
    [review.employee_id, review.appraisal_cycle_id],
  );
  const { rows } = await client.query(
    `UPDATE appraisal_review
        SET status = 'DRAFT', overall_score = NULL, band = NULL, submitted_by = NULL, submitted_at = NULL, updated_at = now()
      WHERE appraisal_review_id = $1 RETURNING *`,
    [id],
  );
  await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: reviewRef(id), actorUserId: actor.user_id || null, payload: { status: "DRAFT" } });
  await audit(client, { actorUserId: actor.user_id || null, action: "appraisal_review.reopened", moduleKey: events.MODULE, entityRef: reviewRef(id), before: review, after: { ...rows[0], ...(own ? { own_record: true } : {}) } });
  return getReview(client, id);
}

/**
 * Take somebody out of a round that has not been released: a leaver, or a
 * person added by mistake. Their empty review otherwise had to be submitted
 * before anybody else's could be released.
 */
async function removeFromRound(client, { id, actor = {} }) {
  const review = await getReview(client, id);
  if (!review) return null;
  if (!["OPEN", "SCORING"].includes(review.cycle_status)) {
    throw new AppError("INVALID_TRANSITION", "The round has been released, so this review stays on the person's record", 422);
  }
  const refs = review.lines.map((l) => `appraisal:${l.appraisal_id}`);
  const { rows: paid } = await client.query(
    "SELECT 1 FROM employee_earning WHERE source_ref = ANY($1) AND status <> 'PENDING' LIMIT 1", [refs],
  );
  if (paid.length) {
    throw new AppError("REWARD_LOCKED", "A reward on this review has already been paid, so the review has to stay", 409);
  }
  await client.query("DELETE FROM employee_earning WHERE source_ref = ANY($1) AND status = 'PENDING'", [refs]);
  await client.query("DELETE FROM appraisal WHERE employee_id = $1 AND appraisal_cycle_id = $2", [review.employee_id, review.appraisal_cycle_id]);
  await client.query("DELETE FROM kpi_target WHERE employee_id = $1 AND appraisal_cycle_id = $2", [review.employee_id, review.appraisal_cycle_id]);
  await client.query("DELETE FROM appraisal_review WHERE appraisal_review_id = $1", [id]);
  await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: cycleRef(review.appraisal_cycle_id), actorUserId: actor.user_id || null, payload: { removed_employee_id: review.employee_id } });
  await audit(client, { actorUserId: actor.user_id || null, action: "appraisal_review.removed", moduleKey: events.MODULE, entityRef: reviewRef(id), before: review });
  return { removed: true, appraisal_review_id: id, employee_name: review.employee_name };
}

/**
 * The employee's answer — the half that did not exist.
 *
 * A DISPUTE requires words. "I disagree" with no reason is not a record
 * anybody can act on, and the whole point of storing the employee's side is
 * that it can be read later by somebody who was not in the room.
 */
async function respond(client, { id, agree, comment = null, employeeId, actor = {} }) {
  const review = await getReview(client, id);
  if (!review) return null;
  if (review.employee_id !== employeeId) {
    // Not 403: telling a caller that somebody else's review exists is itself a
    // disclosure. They simply do not have one with this id.
    throw new AppError("NOT_FOUND", "Review not found", 404);
  }
  if (!["RELEASED", "CLOSED"].includes(review.cycle_status) || review.status === "DRAFT") {
    throw new AppError("NOT_RELEASED", "This review has not been released yet", 422);
  }
  if (!["SUBMITTED"].includes(review.status)) {
    throw new AppError("INVALID_TRANSITION", `You have already ${review.status.toLowerCase()} this review`, 422);
  }
  if (!agree && !String(comment || "").trim()) {
    throw new AppError("VALIDATION_ERROR", "Say why you disagree", 422, {
      comment: ["A dispute needs a reason: it is the part that gets read later."],
    });
  }
  const { rows } = await client.query(
    `UPDATE appraisal_review
        SET status = $2, employee_comment = $3, responded_at = now(), updated_at = now()
      WHERE appraisal_review_id = $1 RETURNING *`,
    [id, agree ? "ACKNOWLEDGED" : "DISPUTED", comment],
  );
  // HR and the manager who wrote it are told the same day; a dispute is HIGH.
  await notify.tellResponded(client, { review: { ...review, ...rows[0] }, agree, comment, actor });
  await emitEvent(client, {
    eventTypeKey: events.UPDATED,
    moduleKey: events.MODULE,
    entityRef: reviewRef(id),
    actorUserId: actor.user_id || null,
    // A dispute is something a manager must see today, not in a digest.
    priority: agree ? "NORMAL" : "HIGH",
    payload: { status: rows[0].status },
  });
  await audit(client, { actorUserId: actor.user_id || null, action: `appraisal_review.${agree ? "acknowledged" : "disputed"}`, moduleKey: events.MODULE, entityRef: reviewRef(id), before: review, after: rows[0] });
  return rows[0];
}

/**
 * HR or the manager answers a disputed review, once, and it is Finalised
 * (PAY-22). Until now nobody could: it stayed Disputed for good.
 *
 * The dispute stays on the record in the employee's words, with the answer
 * beside it. Where the employee was right the answer may correct a rating; the
 * overall score follows, and the audit line keeps both figures.
 */
async function answerDispute(client, { id, answer, ratings = [], actor = {} }) {
  const review = await getReview(client, id);
  if (!review) return null;
  if (review.status !== "DISPUTED") {
    throw new AppError("INVALID_TRANSITION", review.status === "FINALISED" ? "This disagreement has already been answered" : "Nobody has disagreed with this review", 422);
  }
  const own = await mayEdit(client, review, actor);
  const text = String(answer || "").trim();
  if (text.length < 3) {
    throw new AppError("VALIDATION_ERROR", "Write an answer. The employee reads it", 422, { answer: ["Write an answer. The employee reads it."] });
  }
  const actorId = await resolveActorId(client, actor.user_id);
  const lines = review.lines.map((l) => ({ ...l }));
  const changed = [];
  for (const r of ratings || []) {
    const line = lines.find((l) => l.appraisal_id === r.appraisal_id);
    if (!line) throw new AppError("NOT_FOUND", "That KPI is not part of this review", 404);
    assertOnScale(r.rating, line);
    if (Math.abs(Number(figureOf(line) ?? -1) - r.rating) < 0.005) continue;
    changed.push({ appraisal_id: line.appraisal_id, metric: line.metric, from: figureOf(line), to: r.rating });
    line.rating = r.rating;
    await client.query(
      "UPDATE appraisal SET rating = $3, is_calibrated = true, rated_at = now(), rated_by = $4 WHERE appraisal_id = $1 AND employee_id = $2",
      [line.appraisal_id, review.employee_id, r.rating, actorId],
    );
  }
  const roll = changed.length ? rollUp(lines) : { score: review.overall_score, band: review.band };
  const { rows } = await client.query(
    `UPDATE appraisal_review
        SET status = 'FINALISED', dispute_answer = $2, dispute_answered_by = $3, dispute_answered_at = now(),
            overall_score = $4, band = $5, updated_at = now()
      WHERE appraisal_review_id = $1 AND status = 'DISPUTED' RETURNING *`,
    [id, text, actorId, roll.score, roll.band],
  );
  if (!rows[0]) throw new AppError("INVALID_TRANSITION", "This disagreement has already been answered", 409);
  await notify.tellAnswered(client, { review: { ...review, ...rows[0] }, answer: text, changed: changed.length, actor });
  await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: reviewRef(id), actorUserId: actor.user_id || null, payload: { status: "FINALISED", ratings_changed: changed.length } });
  await audit(client, { actorUserId: actor.user_id || null, action: "appraisal_review.dispute_answered", moduleKey: events.MODULE, entityRef: reviewRef(id), before: review, after: { ...rows[0], ratings_changed: changed, ...(own ? { own_record: true } : {}) } });
  return getReview(client, id);
}

/** A rating has to sit on its KPI's own scale. */
function assertOnScale(rating, line) {
  const scale = Number(line.scale_max) || ev.DEFAULT_SCALE;
  if (typeof rating !== "number" || !Number.isFinite(rating) || rating < 0 || rating > scale) {
    throw new AppError("VALIDATION_ERROR", `Rating must be between 0 and ${scale}`, 422, {
      rating: [`A rating between 0 and ${scale}.`],
    });
  }
}

/**
 * The figure a person reached, for a KPI scored from its target (PAY-18). No
 * screen let anybody type it, so the source could never score. The suggestion
 * follows at once; a rating a person gave stays theirs.
 */
async function setActual(client, { reviewId, appraisalId, actual, actor = {} }) {
  const review = await getReview(client, reviewId);
  if (!review) return null;
  if (review.status !== "DRAFT") {
    throw new AppError("INVALID_TRANSITION", `This review is already ${review.status.toLowerCase()}`, 422);
  }
  const line = review.lines.find((l) => l.appraisal_id === appraisalId);
  if (!line) throw new AppError("NOT_FOUND", "That KPI is not part of this review", 404);
  if (line.auto_source !== "kpi_attainment") {
    throw new AppError("VALIDATION_ERROR", "This KPI is not scored from a figure you type", 422);
  }
  await mayEdit(client, review, actor);
  const out = ev.scoreTarget(line, { actual, target: line.target_value });
  await client.query(
    "UPDATE appraisal SET actual_value = $3, ai_rating = $4, ai_evidence = $5, ai_scored_at = now() WHERE appraisal_id = $1 AND employee_id = $2",
    [appraisalId, review.employee_id, actual, out.rating, working(out)],
  );
  await audit(client, { actorUserId: actor.user_id || null, action: "appraisal_review.actual_set", moduleKey: events.MODULE, entityRef: reviewRef(reviewId), before: { appraisal_id: appraisalId, actual_value: line.actual_value }, after: { appraisal_id: appraisalId, actual_value: actual, ai_rating: out.rating } });
  return getReview(client, reviewId);
}

/**
 * The manager's own rating for one KPI line (10708).
 *
 * ── WHY THIS EXISTS SEPARATELY FROM SUBMIT ────────────────────────────────
 *
 * 0701 shipped the evidence scorer and the two-column display, and the only
 * way to record a manager's DIFFERENT verdict was to leave `rating` null and
 * let submit fall back to the machine's suggestion. That made the whole
 * "a human may disagree with the model" property theoretical: there was no
 * control that wrote the human's number. This is that control.
 *
 * ── WHAT IT WRITES ────────────────────────────────────────────────────────
 *
 * `rating` — the human's number, in its own column beside `ai_rating`, never
 * merged. `is_calibrated` goes true, which is what stops a later
 * "Score from evidence" run from touching the row. `rating = null` CLEARS the
 * decision (back to the evidence suggestion) and reopens the row to the
 * scorer. Both directions are audit-logged.
 *
 * Only while the review is DRAFT: once submitted the figures are frozen, so
 * the employee reads exactly what was submitted, not a later revision.
 */
async function rateLine(client, { reviewId, appraisalId, rating, comments = null, overrideNote = null, actor = {} }) {
  const review = await getReview(client, reviewId);
  if (!review) return null;
  if (review.status !== "DRAFT") {
    throw new AppError("INVALID_TRANSITION", `This review is already ${review.status.toLowerCase()}`, 422);
  }
  const line = (review.lines || []).find((l) => l.appraisal_id === appraisalId);
  if (!line) throw new AppError("NOT_FOUND", "That KPI is not part of this review", 404);

  if (rating !== null) assertOnScale(rating, line);
  await mayEdit(client, review, actor);

  // The manager decides and the evidence is a suggestion, so disagreeing with
  // it needs a reason (owner, 5 Dec 2026). The reason is kept for HR; clearing
  // the rating clears it too.
  const suggested = line.ai_rating === null || line.ai_rating === undefined ? null : Number(line.ai_rating);
  const differs = rating !== null && suggested !== null && Math.abs(rating - suggested) >= 0.005;
  const why = String(overrideNote ?? line.override_note ?? "").trim();
  if (differs && why.length < 3) {
    throw new AppError("VALIDATION_ERROR", "Say why you differ from the evidence", 422, {
      override_note: ["Give a short reason for rating differently from the evidence."],
    });
  }

  await client.query(
    `UPDATE appraisal
        SET rating = $3,
            is_calibrated = $4,
            rated_at = now(),
            rated_by = $5,
            comments = coalesce($6, comments),
            override_note = $7
      WHERE appraisal_id = $1 AND employee_id = $2
      RETURNING *`,
    [appraisalId, review.employee_id, rating, rating !== null,
      await resolveActorId(client, actor.user_id), comments, differs ? why : null],
  );

  await emitEvent(client, {
    eventTypeKey: events.UPDATED, moduleKey: events.MODULE,
    entityRef: reviewRef(reviewId), actorUserId: actor.user_id || null,
    payload: { line: appraisalId, calibrated: rating !== null },
  });
  await audit(client, {
    actorUserId: actor.user_id || null,
    action: rating !== null ? "appraisal_review.line_calibrated" : "appraisal_review.line_cleared",
    moduleKey: events.MODULE, entityRef: reviewRef(reviewId),
    before: line, after: { appraisal_id: appraisalId, rating, is_calibrated: rating !== null },
  });
  return getReview(client, reviewId);
}

/* ── The narrative ───────────────────────────────────────────────────────── */

/**
 * Write a review narrative from the evidence, grounded in the tenant's SOPs.
 *
 * The model writes PROSE about numbers it is given. It is told the score and
 * the counts and asked to explain them; it is not asked what the score should
 * be. `ai_summary` is a suggestion the manager edits into `manager_comment` —
 * it is never shown to the employee as it stands, which is why the two are
 * different columns.
 *
 * Never throws: an HR manager with no AI vendor writes their own narrative, as
 * they always have.
 */
async function narrate(client, { review, sopTitles = [] }) {
  const lines = (review.lines || []).map((l) => ({
    metric: l.metric,
    rating: l.rating ?? l.ai_rating,
    weight: l.weight,
    evidence: l.ai_evidence || null,
  }));
  const messages = [
    {
      role: "system",
      content: [
        "You write performance review narratives for a line manager to edit. You are given scores and the evidence behind them.",
        "",
        "RULES:",
        "1. Explain the figures you are given. Never state a different score, and never suggest one.",
        "2. Refer only to the evidence provided. Do not infer attitude, effort or intent from a number — 'was late 4 times' is a fact, 'is careless' is not.",
        "3. Where a metric could not be measured, say so plainly. Do not treat it as poor performance.",
        "4. Refer to company policies by the names given; do not restate them.",
        "5. Three short paragraphs: what went well, what needs attention, and what to do next. No headings, no bullet points, no salutation.",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        `Employee: ${review.employee_name || "the employee"}`,
        `Cycle: ${review.cycle_name || review.cycle_code} (${review.starts_on} to ${review.ends_on})`,
        review.overall_score !== null && review.overall_score !== undefined
          ? `Overall score: ${review.overall_score}${review.band ? ` — ${review.band}` : ""}`
          : "Overall score: not yet computed",
        "",
        "Scores and evidence:",
        JSON.stringify(lines, null, 1),
        sopTitles.length ? `\nCompany policies: ${sopTitles.join("; ")}` : "",
      ].join("\n"),
    },
  ];

  try {
    const { text, provider } = await llm.chat({ client, messages, temperature: 0.4 });
    const body = String(text || "").trim();
    if (body.length > 120) return { ai_summary: body, ai_model: provider || "ai" };
    logger.warn({ provider }, "[appraisal] narrative too short to be useful — leaving it unset");
  } catch (err) {
    logger.warn({ err }, "[appraisal] narrative failed — the manager writes their own");
  }
  return { ai_summary: null, ai_model: null };
}

async function saveNarrative(client, { id, ai_summary, ai_model, evidence = null }) {
  const { rows } = await client.query(
    `UPDATE appraisal_review SET ai_summary = $2, ai_model = $3,
            ai_evidence = coalesce($4, ai_evidence), updated_at = now()
      WHERE appraisal_review_id = $1 RETURNING *`,
    [id, ai_summary, ai_model, evidence ? JSON.stringify(evidence) : null],
  );
  return rows[0] || null;
}

module.exports = {
  listCycles, getCycle, setCycleStatus, CYCLE_TRANSITIONS,
  gather, scoreEmployee,
  listReviews, getReview, upsertReview, submitReview, respond,
  rateLine, setActual, saveComment, sendBack, removeFromRound, answerDispute,
  narrate, saveNarrative,
};
