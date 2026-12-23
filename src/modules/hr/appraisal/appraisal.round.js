/**
 * Running an appraisal round (MOD-13 / 15000): starting one, setting targets,
 * the employee's self-assessment, and what the employee is allowed to see.
 *
 * ── THE LEAN FLOW (owner, 5 Dec 2026) ──────────────────────────────────────
 *
 *   OPEN      the manager's targets are in and each person rates themselves.
 *   SCORING   managers rate; the evidence scorer suggests; self-ratings freeze.
 *   RELEASED  everyone sees their result the same day and answers it.
 *   CLOSED    an archive flag.
 *
 * There is no Draft (a round is Open the moment it exists) and no Calibration.
 * Starting a round copies each person's KPI template into `kpi_target` rows and
 * gives each KPI an empty `appraisal` row, so the employee has something to
 * rate before anyone has scored anything.
 *
 * ── WHAT AN EMPLOYEE MAY SEE ───────────────────────────────────────────────
 *
 * Their targets and their own self-ratings, always. The manager's rating, the
 * evidence score, the working, the overall figure and the manager's comment only
 * once the round is RELEASED. Before that, `shapeMine` does not delete those
 * fields from a screen: they are never put in the payload.
 */
"use strict";
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { atomically } = require("../../../shared/db/tx");
const kpi = require("./appraisal.kpi");
const employeeService = require("../../master/employees/employees.service");
const employeesRepo = require("../../master/employees/employees.repo");
const events = require("./appraisal.events");
const ev = require("./appraisal.evidence");
const templates = require("./appraisal.template");
const training = require("./appraisal.training");
const notify = require("./appraisal-notify");
const { getCycle } = require("./appraisal.review");

const cycleRef = (id) => `appraisal_cycle:${id}`;
const targetRef = (id) => `kpi_target:${id}`;

/* ── Starting a round ────────────────────────────────────────────────────── */

/**
 * "H1 Review" in 2026 becomes "H1-REVIEW-2026". A code is what the cycle is
 * known by in the audit trail and on payslips, and nobody wants to type one.
 */
function codeFor(name, startsOn) {
  const year = String(startsOn || "").slice(0, 4);
  const slug = String(name || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  if (!slug) return `ROUND-${year}`;
  return slug.includes(year) ? slug : `${slug}-${year}`;
}

async function freeCode(client, wanted) {
  for (let n = 1; n <= 50; n += 1) {
    const candidate = n === 1 ? wanted : `${wanted}-${n}`;
    const { rows } = await client.query("SELECT 1 FROM appraisal_cycle WHERE code = $1", [candidate]);
    if (!rows[0]) return candidate;
  }
  throw new AppError("DUPLICATE", "Could not find a free code for this round", 409);
}

/** Who a round covers. */
async function peopleIn(client, scope = { mode: "all" }) {
  const params = [];
  const wh = ["e.is_active"];
  if (scope.mode === "departments") {
    params.push((scope.departments || []).map((d) => String(d).trim().toLowerCase()));
    wh.push(`lower(e.department::text) = ANY($${params.length}::text[])`);
  } else if (scope.mode === "people") {
    params.push(scope.employee_ids || []);
    wh.push(`e.employee_id = ANY($${params.length}::uuid[])`);
  }
  const { rows } = await client.query(
    `SELECT e.employee_id, e.full_name, e.job_title
       FROM employee e WHERE ${wh.join(" AND ")} ORDER BY e.full_name`,
    params,
  );
  return rows;
}

/**
 * Who a round would reach, before it starts: the people in it and how many of
 * them have an account to be told on. Start Round used to alert the whole
 * company in one press without ever giving the number (PAY-46).
 */
async function reach(client, scope) {
  const people = await peopleIn(client, scope);
  const told = await notify.usersOf(client, people.map((p) => p.employee_id));
  return { people: people.length, told: told.length };
}

/** The departments a round can be limited to, with how many active people each has. */
const departments = (client) => employeesRepo.departments(client);

/** A person's review row, once. */
const ensureReview = (client, cycleId, employeeId) =>
  client.query(
    `INSERT INTO appraisal_review (appraisal_cycle_id, employee_id) VALUES ($1,$2)
     ON CONFLICT (appraisal_cycle_id, employee_id) DO NOTHING`,
    [cycleId, employeeId],
  );

/**
 * Start a round: the cycle, a review and KPI targets for each person in scope
 * (copied from the template for their role), and a bell to each of them.
 *
 * NOBODY IS SKIPPED (owner, 17 Dec 2026). Before anything is written, every
 * role in scope without a template gets one from the shared role library, or
 * a one-off Praxis AI draft kept there for every company (template.fillRoles).
 * Whoever is still uncovered falls to the company default. If even that leaves
 * someone with nothing (the default was emptied), the round is refused and
 * names them: a round that quietly leaves people out is the fault this fixes.
 *
 * The role fill happens BEFORE the round's own transaction: a model call takes
 * seconds and must not hold the round's locks, and a role filled for a round
 * that is then refused is still filled for the next one.
 */
async function createRound(client, { data, actor = {}, fillRoles = templates.fillRoles }) {
  const scope = data.scope || { mode: "all" };
  const people = await peopleIn(client, scope);
  if (!people.length) {
    throw new AppError("NO_ONE_IN_SCOPE", "No active employee matches who you chose", 422, {
      scope: ["Choose at least one person."],
    });
  }
  if (data.code) {
    const { rows } = await client.query("SELECT 1 FROM appraisal_cycle WHERE code = $1", [data.code]);
    if (rows[0]) throw new AppError("DUPLICATE", `A round with code ${data.code} already exists`, 409);
  }

  const missing = templates.rolesWithout(await templates.list(client), people);
  const filled = missing.length ? await fillRoles(client, { titles: missing, actor }) : { added: [], unfilled: [] };
  const all = await templates.list(client);

  const plan = people.map((p) => ({ person: p, template: templates.pickFor(all, p.job_title) }));
  const without = plan.filter((x) => !x.template).map((x) => x.person);
  if (without.length) {
    const names = without.slice(0, 8).map((p) => p.full_name).join(", ");
    const more = without.length > 8 ? ` and ${without.length - 8} more` : "";
    throw new AppError(
      "NO_TEMPLATE",
      `This round would leave out ${names}${more}: they have no KPI template and the company default has no KPIs. Add KPIs to the default template, then start the round.`,
      422,
      { without_targets: without.slice(0, 100).map((p) => ({ employee_id: p.employee_id, full_name: p.full_name, job_title: p.job_title || null })) },
    );
  }

  const made = await atomically(client, async () => {
    const code = data.code ? data.code : await freeCode(client, codeFor(data.name, data.starts_on));
    const { rows } = await client.query(
      `INSERT INTO appraisal_cycle (code, name, starts_on, ends_on, status)
       VALUES ($1,$2,$3,$4,'OPEN') RETURNING *`,
      [code, data.name.trim(), data.starts_on, data.ends_on],
    );
    const cycle = rows[0];
    const setBy = await resolveActorId(client, actor.user_id);
    const byDefault = [];
    for (const { person: p, template: t } of plan) {
      const { rows: targets } = await client.query(
        `INSERT INTO kpi_target (employee_id, set_by, period_code, metric, kind, target_value, target_unit, target_text,
                                 weight, appraisal_cycle_id, auto_source, scale_max)
         SELECT $1,$2,$3,l.metric,l.kind,l.target_value,l.target_unit,l.target_text,l.weight,$4,l.auto_source,l.scale_max
           FROM kpi_template_line l WHERE l.kpi_template_id = $5
          ORDER BY l.sort_order, l.metric
         RETURNING kpi_target_id`,
        [p.employee_id, setBy, cycle.code, cycle.appraisal_cycle_id, t.kpi_template_id],
      );
      await client.query(
        `INSERT INTO appraisal (kpi_target_id, employee_id, period_code, appraisal_cycle_id)
         SELECT k, $1, $2, $3 FROM unnest($4::uuid[]) AS k`,
        [p.employee_id, cycle.code, cycle.appraisal_cycle_id, targets.map((r) => r.kpi_target_id)],
      );
      await ensureReview(client, cycle.appraisal_cycle_id, p.employee_id);
      if (t.is_default) byDefault.push({ employee_id: p.employee_id, full_name: p.full_name, job_title: p.job_title || null });
    }
    await audit(client, {
      actorUserId: actor.user_id || null,
      action: "appraisal_cycle.created",
      moduleKey: events.MODULE,
      entityRef: cycleRef(cycle.appraisal_cycle_id),
      after: { ...cycle, scope, with_targets: plan.length, without_targets: 0, roles_added: filled.added, by_default: byDefault.length },
    });
    return { cycle, byDefault };
  });

  const notified = await notify.tellOpened(client, { cycle: made.cycle, employeeIds: plan.map((x) => x.person.employee_id) });

  return {
    cycle: made.cycle,
    employees: people.length,
    with_targets: plan.length,
    // Kept for older screens: always empty now, since a round that would leave
    // anyone out is refused instead.
    without_targets: [],
    notified,
    roles_added: filled.added,
    by_default: made.byDefault.slice(0, 100),
  };
}

/* ── Targets ─────────────────────────────────────────────────────────────── */

async function listTargets(client, { cycleId, employeeId = null }) {
  const params = [cycleId];
  let extra = "";
  if (employeeId) {
    params.push(employeeId);
    extra = " AND kt.employee_id = $2";
  }
  const { rows } = await client.query(
    `SELECT kt.*, e.full_name AS employee_name
       FROM kpi_target kt
       LEFT JOIN employee e ON e.employee_id = kt.employee_id
      WHERE kt.appraisal_cycle_id = $1${extra}
      ORDER BY e.full_name, kt.metric`,
    params,
  );
  return rows;
}

/** Targets move only while the round is Open: after that the grid is being scored. */
function assertOpen(cycle) {
  if (!cycle) throw new AppError("NOT_FOUND", "Round not found", 404);
  if (cycle.status !== "OPEN") {
    throw new AppError("INVALID_TRANSITION", "Targets can only change while the round is open", 422);
  }
}

async function addTarget(client, { cycleId, employeeId, data, actor = {} }) {
  const cycle = await getCycle(client, cycleId);
  assertOpen(cycle);
  await employeeService.assertActive(client, employeeId);
  const l = kpi.cleanLine(data);
  const { rows } = await client.query(
    `INSERT INTO kpi_target (employee_id, set_by, period_code, metric, kind, target_value, target_unit, target_text,
                             weight, appraisal_cycle_id, auto_source, scale_max)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [employeeId, await resolveActorId(client, actor.user_id), cycle.code, l.metric, l.kind,
      l.target_value, l.target_unit, l.target_text, l.weight, cycleId, l.auto_source, l.scale_max],
  );
  const target = rows[0];
  await client.query(
    `INSERT INTO appraisal (kpi_target_id, employee_id, period_code, appraisal_cycle_id)
     VALUES ($1,$2,$3,$4)`,
    [target.kpi_target_id, employeeId, cycle.code, cycleId],
  );
  await ensureReview(client, cycleId, employeeId);
  await audit(client, { actorUserId: actor.user_id || null, action: "kpi_target.created", moduleKey: events.MODULE, entityRef: targetRef(target.kpi_target_id), after: target });
  return target;
}

async function targetWithCycle(client, id) {
  const { rows } = await client.query(
    `SELECT kt.*, c.status AS cycle_status
       FROM kpi_target kt LEFT JOIN appraisal_cycle c ON c.appraisal_cycle_id = kt.appraisal_cycle_id
      WHERE kt.kpi_target_id = $1`,
    [id],
  );
  return rows[0] || null;
}

async function updateTarget(client, { id, patch, actor = {} }) {
  const before = await targetWithCycle(client, id);
  if (!before) return null;
  assertOpen({ status: before.cycle_status });
  const has = (k) => Object.prototype.hasOwnProperty.call(patch, k);
  const pick = (k) => (has(k) ? patch[k] : before[k]);
  // The merged line, made consistent with its kind: turning a KPI into words
  // drops its figure, unit and evidence source.
  const l = kpi.cleanLine({
    metric: pick("metric"), kind: pick("kind"), target_value: pick("target_value"), target_unit: pick("target_unit"),
    target_text: pick("target_text"), weight: pick("weight"), auto_source: pick("auto_source"), scale_max: pick("scale_max"),
  });
  const { rows } = await client.query(
    `UPDATE kpi_target
        SET metric = $2, kind = $3, target_value = $4, target_unit = $5, target_text = $6,
            weight = $7, auto_source = $8, scale_max = $9
      WHERE kpi_target_id = $1 RETURNING *`,
    [id, l.metric, l.kind, l.target_value, l.target_unit, l.target_text, l.weight, l.auto_source, l.scale_max],
  );
  await audit(client, { actorUserId: actor.user_id || null, action: "kpi_target.updated", moduleKey: events.MODULE, entityRef: targetRef(id), before, after: rows[0] });
  return rows[0];
}

async function removeTarget(client, { id, actor = {} }) {
  const before = await targetWithCycle(client, id);
  if (!before) return null;
  assertOpen({ status: before.cycle_status });
  // The FK cascades the KPI's appraisal row away with it.
  await client.query("DELETE FROM kpi_target WHERE kpi_target_id = $1", [id]);
  // A review with nothing left to rate would only block the release later.
  await client.query(
    `DELETE FROM appraisal_review r
      WHERE r.appraisal_cycle_id = $1 AND r.employee_id = $2 AND r.status = 'DRAFT'
        AND NOT EXISTS (SELECT 1 FROM kpi_target kt
                         WHERE kt.appraisal_cycle_id = $1 AND kt.employee_id = $2)`,
    [before.appraisal_cycle_id, before.employee_id],
  );
  await audit(client, { actorUserId: actor.user_id || null, action: "kpi_target.deleted", moduleKey: events.MODULE, entityRef: targetRef(id), before });
  return { deleted: true, kpi_target_id: id };
}

/* ── The employee's self-assessment ──────────────────────────────────────── */

/**
 * The caller rates one of their OWN KPI lines, while the round is Open.
 *
 * Someone else's line is a 404, not a 403: whether it exists is not theirs to
 * learn. `rating = null` clears it. It never enters the overall score.
 */
async function selfRate(client, { appraisalId, rating, note = null, employeeId, actor = {} }) {
  const { rows } = await client.query(
    `SELECT a.*, kt.scale_max, c.status AS cycle_status
       FROM appraisal a
       LEFT JOIN kpi_target kt ON kt.kpi_target_id = a.kpi_target_id
       LEFT JOIN appraisal_cycle c ON c.appraisal_cycle_id = a.appraisal_cycle_id
      WHERE a.appraisal_id = $1`,
    [appraisalId],
  );
  const row = rows[0];
  if (!employeeId || !row || row.employee_id !== employeeId) {
    throw new AppError("NOT_FOUND", "That KPI was not found", 404);
  }
  if (row.cycle_status !== "OPEN") {
    throw new AppError("INVALID_TRANSITION", "Self-assessment is closed for this round", 422);
  }
  if (rating !== null) {
    const scale = Number(row.scale_max) || ev.DEFAULT_SCALE;
    if (typeof rating !== "number" || !Number.isFinite(rating) || rating < 0 || rating > scale) {
      throw new AppError("VALIDATION_ERROR", `Rating must be between 0 and ${scale}`, 422, {
        rating: [`A rating between 0 and ${scale}.`],
      });
    }
  }
  const text = String(note || "").trim() || null;
  const { rows: saved } = await client.query(
    `UPDATE appraisal
        SET self_rating = $2, self_note = $3,
            self_rated_at = CASE WHEN $2::numeric IS NULL AND $3::text IS NULL THEN NULL ELSE now() END
      WHERE appraisal_id = $1
      RETURNING appraisal_id, self_rating, self_note, self_rated_at`,
    [appraisalId, rating, text],
  );
  await audit(client, { actorUserId: actor.user_id || null, action: "appraisal.self_rated", moduleKey: events.MODULE, entityRef: `appraisal:${appraisalId}`, before: { self_rating: row.self_rating, self_note: row.self_note }, after: saved[0] });
  return saved[0];
}

/* ── What the employee sees ──────────────────────────────────────────────── */

const isReleased = (review) => ["RELEASED", "CLOSED"].includes(review.cycle_status) && review.status !== "DRAFT";

/**
 * One review as its OWN employee may read it. Pure: the payload is built from an
 * allow-list, so a column added to the tables later is hidden until somebody
 * decides to show it.
 *
 * `action` is what the employee has to do: rate themselves while the round is
 * Open, or answer once it is released. It drives the badge and the Overview.
 */
function shapeMine(review, lines, trainingSuggestion = null) {
  const released = isReleased(review);
  const base = {
    appraisal_review_id: review.appraisal_review_id,
    appraisal_cycle_id: review.appraisal_cycle_id,
    status: review.status,
    cycle_code: review.cycle_code,
    cycle_name: review.cycle_name,
    cycle_status: review.cycle_status,
    starts_on: review.starts_on,
    ends_on: review.ends_on,
    scores_visible: released,
    action: null,
    employee_comment: review.employee_comment || null,
    responded_at: review.responded_at || null,
    lines: lines.map((l) => ({
      appraisal_id: l.appraisal_id,
      metric: l.metric,
      kind: l.kind || "numeric",
      target_value: l.target_value,
      target_unit: l.target_unit || null,
      target_text: l.target_text || null,
      weight: l.weight,
      scale_max: l.scale_max,
      self_rating: l.self_rating,
      self_note: l.self_note,
      // The scored columns exist only once the round is released.
      ...(released
        ? {
            rating: l.rating !== null && l.rating !== undefined ? l.rating : l.ai_rating,
            evidence_rating: l.ai_rating,
            evidence: l.ai_evidence || null,
            comments: l.comments || null,
          }
        : {}),
    })),
  };
  if (released) {
    base.overall_score = review.overall_score;
    base.band = review.band;
    base.manager_comment = review.manager_comment;
    base.dispute_answer = review.dispute_answer || null;
    base.dispute_answered_at = review.dispute_answered_at || null;
    base.training = trainingSuggestion;
    if (review.status === "SUBMITTED") base.action = "respond";
  } else if (review.cycle_status === "OPEN" && lines.some((l) => l.self_rating === null || l.self_rating === undefined)) {
    base.action = "self_assess";
  }
  return base;
}

/**
 * The caller's reviews, newest round first, a page at a time (`limit` and
 * `offset`), with `q` matching the round's name, code, band or status and
 * `year` the year the round ends in.
 *
 * Without `limit` it is the whole list, which is what the badge and the
 * Overview read; a person has a review or two a year.
 */
async function minePage(client, employeeId, q = {}) {
  if (!employeeId) return { rows: [], total: 0 };
  const paged = q.limit !== undefined;
  const { limit, offset } = paged ? page(q) : { limit: 200, offset: 0 };
  const params = [employeeId, limit, offset];
  const wh = ["r.employee_id = $1"];
  if (/^\d{4}$/.test(String(q.year || ""))) {
    params.push(Number(q.year));
    wh.push(`EXTRACT(YEAR FROM c.ends_on) = $${params.length}`);
  }
  const text = String(q.q || "").trim();
  if (text) {
    params.push(`%${text}%`);
    const n = params.length;
    wh.push(`(c.name ILIKE $${n} OR c.code::text ILIKE $${n} OR coalesce(r.band, '') ILIKE $${n} OR r.status ILIKE $${n})`);
  }
  const { rows: found } = await client.query(
    `SELECT r.appraisal_review_id, r.appraisal_cycle_id, r.employee_id, r.status, r.overall_score,
            r.band, r.manager_comment, r.employee_comment, r.responded_at,
            r.dispute_answer, r.dispute_answered_at,
            c.code AS cycle_code, c.name AS cycle_name, c.status AS cycle_status, c.starts_on, c.ends_on,
            ${TOTAL_COL}
       FROM appraisal_review r
       JOIN appraisal_cycle c ON c.appraisal_cycle_id = r.appraisal_cycle_id
      WHERE ${wh.join(" AND ")}
      ORDER BY c.starts_on DESC, r.created_at DESC
      LIMIT $2 OFFSET $3`,
    params,
  );
  const split = splitTotal(found);
  if (!split.rows.length) return split;

  const { rows: lines } = await client.query(
    `SELECT a.appraisal_id, a.appraisal_cycle_id, a.rating, a.ai_rating, a.ai_evidence, a.comments,
            a.self_rating, a.self_note, kt.metric, kt.kind, kt.target_value, kt.target_unit, kt.target_text,
            kt.weight, kt.scale_max
       FROM appraisal a
       LEFT JOIN kpi_target kt ON kt.kpi_target_id = a.kpi_target_id
      WHERE a.employee_id = $1 AND a.appraisal_cycle_id = ANY($2::uuid[])
      ORDER BY kt.metric`,
    [employeeId, split.rows.map((r) => r.appraisal_cycle_id)],
  );
  const out = [];
  for (const r of split.rows) {
    const mine = lines.filter((l) => l.appraisal_cycle_id === r.appraisal_cycle_id);
    const suggestion = isReleased(r) ? await training.suggestFor(client, { employeeId, lines: mine }) : null;
    out.push(shapeMine(r, mine, suggestion));
  }
  return { rows: out, total: split.total };
}

module.exports = {
  codeFor, peopleIn, reach, departments, createRound,
  listTargets, addTarget, updateTarget, removeTarget,
  selfRate,
  shapeMine, minePage,
};
