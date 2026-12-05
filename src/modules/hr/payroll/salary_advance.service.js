/**
 * Salary advances and their recovery (MOD-17 / 0698).
 *
 * ── WHAT THIS CLOSES ───────────────────────────────────────────────────────
 *
 * `leave_request` has carried `kind = 'salary_advance'` and an `amount` since
 * 0330. A manager approved it, the employee was paid, and nothing ever took it
 * back — the service's own comment said recovery was "deferred to the Phase 1
 * posting engine", and the posting engine landed while the recovery did not.
 * Every advance ever approved is an interest-free loan the system has no record
 * of expecting back.
 *
 * ── THE BALANCE IS DERIVED, ALWAYS ─────────────────────────────────────────
 *
 * `outstanding = amount − sum(APPLIED instalments)`. There is no running-total
 * column, for the same reason there is no leave-balance column (0696): it would
 * be written by the run that applies an instalment, the reversal that unwinds
 * one and the correction that reschedules, and would eventually disagree with
 * all three.
 *
 * ── PENDING VERSUS APPLIED ─────────────────────────────────────────────────
 *
 * A payroll run is recomputed freely while it is OPEN or COMPUTED, so an
 * instalment it works out is PENDING and changes nothing. Only VALIDATED —
 * the point at which the money is real — flips it to APPLIED and moves the
 * balance. That is the same rule the variable-pay earnings already follow, and
 * it is what makes recomputing a month free of consequences.
 */
"use strict";
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");

const MODULE = "MOD-17";

/* ── The kinds of deduction, and the order payroll takes them in (14790) ───
 *
 * Code du travail art. 75 makes the list of permitted deductions closed and
 * art. 30 forbids fines, so there is no FINE here and there must never be.
 *
 * The order matters when the décret 94/197 cap runs out before the list does.
 * An ACOMPTE is pay already earned and paid early: it is settled in full and
 * sits outside the cap (art. 75(2)), so it goes first. A court attachment
 * (GARNISHMENT) is next because a court ordered it and the employer answers
 * for it personally. Then what the employee agreed to, then recoveries of the
 * employer's own losses, then anything else. */
const KINDS = ["ACOMPTE", "GARNISHMENT", "ADVANCE", "LOAN", "DAMAGE", "OVERPAYMENT", "OTHER"];
const PRIORITY = Object.fromEntries(KINDS.map((k, i) => [k, i]));
const LEGAL_BASES = ["NONE", "ASSIGNMENT", "COURT_ORDER"];
/** Kinds the law lets payroll take only under a signed instrument. */
const NEEDS_INSTRUMENT = new Set(["GARNISHMENT", "ADVANCE", "LOAN", "DAMAGE", "OVERPAYMENT", "OTHER"]);

/**
 * Why this plan would not survive an inspection, or null.
 *
 * Owner's decision (2 Dec 2026): warn, do not block. The deduction still runs,
 * within the cap; this is what the run page and the payslip line say about it.
 * Never printed on the PDF the employee receives.
 */
function legalWarning(plan) {
  const kind = plan.kind || "ADVANCE";
  const basis = plan.legal_basis || "NONE";
  if (kind === "GARNISHMENT" && basis !== "COURT_ORDER") return "COURT_ORDER_MISSING";
  if (NEEDS_INSTRUMENT.has(kind) && basis === "NONE") return "NO_INSTRUMENT";
  return null;
}

function assertKnown(field, value, allowed, message) {
  if (value !== undefined && value !== null && !allowed.includes(value)) {
    throw new AppError("VALIDATION_ERROR", message, 422, { [field]: [`"${value}" is not one of ${allowed.join(", ")}.`] });
  }
}
const ref = (id) => `salary_advance:${id}`;
const round = (n) => Math.round(Number(n || 0) * 100) / 100;

const SELECT = `
  SELECT a.*, e.full_name AS employee_name,
         coalesce(r.applied, 0)::numeric(18,2) AS recovered,
         (a.amount - coalesce(r.applied, 0))::numeric(18,2) AS outstanding
    FROM salary_advance a
    LEFT JOIN employee e ON e.employee_id = a.employee_id
    LEFT JOIN (
      SELECT salary_advance_id, sum(amount) AS applied
        FROM salary_advance_repayment WHERE status = 'APPLIED'
       GROUP BY salary_advance_id
    ) r ON r.salary_advance_id = a.salary_advance_id`;

async function list(client, q = {}) {
  const params = [];
  const wh = [];
  if (q.employee_id) { params.push(q.employee_id); wh.push(`a.employee_id = $${params.length}`); }
  if (q.status) { params.push(q.status); wh.push(`a.status = $${params.length}`); }
  if (q.kind) { params.push(q.kind); wh.push(`a.kind = $${params.length}`); }
  if (q.entity_id) { params.push(q.entity_id); wh.push(`(a.entity_id IS NULL OR a.entity_id = $${params.length})`); }
  const { rows } = await client.query(
    `${SELECT} ${wh.length ? "WHERE " + wh.join(" AND ") : ""} ORDER BY a.created_at DESC`,
    params,
  );
  return rows;
}

/**
 * One page of deductions, newest first, with the true count of matches.
 *
 * `q` finds the employee, the kind, the reason or the status; `status` takes a
 * comma list; `kind` and `employee_id` narrow it. The same filters `list`
 * takes, plus the page.
 */
async function listPage(client, q = {}) {
  const { page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.employee_id) { params.push(q.employee_id); wh.push(`a.employee_id = $${params.length}`); }
  const statuses = String(q.status || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (statuses.length) { params.push(statuses); wh.push(`a.status = ANY($${params.length}::text[])`); }
  if (q.kind) { params.push(q.kind); wh.push(`coalesce(a.kind, 'ADVANCE') = $${params.length}`); }
  if (q.entity_id) { params.push(q.entity_id); wh.push(`(a.entity_id IS NULL OR a.entity_id = $${params.length})`); }
  const text = String(q.q || "").trim();
  if (text) {
    params.push(`%${text}%`);
    const p = `$${params.length}`;
    wh.push(`(e.full_name ILIKE ${p} OR coalesce(a.kind, 'ADVANCE') ILIKE ${p} OR a.status ILIKE ${p} OR coalesce(a.reason, '') ILIKE ${p})`);
  }
  const { rows } = await client.query(
    `${SELECT.replace("SELECT a.*,", `SELECT a.*, ${TOTAL_COL},`)}
      ${wh.length ? "WHERE " + wh.join(" AND ") : ""}
      ORDER BY a.created_at DESC, a.salary_advance_id DESC
      LIMIT $1 OFFSET $2`,
    params,
  );
  return splitTotal(rows);
}

/**
 * The four figures above the Deductions table, over EVERY deduction. A page of
 * twenty-five cannot total the rest, and a total of the page in view would
 * change as somebody turned it. The unbacked count applies `legalWarning`'s own
 * rule: what payroll may take only under an instrument, taken with none.
 */
async function summary(client) {
  const needs = [...NEEDS_INSTRUMENT];
  const { rows } = await client.query(
    `SELECT coalesce(sum(outstanding) FILTER (WHERE status IN ('ACTIVE', 'SUSPENDED')), 0)::numeric(18,2) AS outstanding,
            coalesce(sum(LEAST(instalment_amount, outstanding)) FILTER (WHERE status = 'ACTIVE'), 0)::numeric(18,2) AS monthly,
            (count(*) FILTER (WHERE status = 'SUSPENDED'))::int AS on_hold,
            (count(*) FILTER (WHERE status IN ('ACTIVE', 'SUSPENDED') AND (
               (coalesce(kind, 'ADVANCE') = 'GARNISHMENT' AND coalesce(legal_basis, 'NONE') <> 'COURT_ORDER')
               OR (coalesce(kind, 'ADVANCE') = ANY($1::text[]) AND coalesce(legal_basis, 'NONE') = 'NONE'))))::int AS unbacked
       FROM (${SELECT}) a`,
    [needs],
  );
  return rows[0];
}

async function get(client, id) {
  const { rows } = await client.query(`${SELECT} WHERE a.salary_advance_id = $1`, [id]);
  if (!rows[0]) return null;
  const { rows: repayments } = await client.query(
    `SELECT r.*, pr.status AS run_status
       FROM salary_advance_repayment r
       LEFT JOIN payroll_run pr ON pr.payroll_run_id = r.payroll_run_id
      WHERE r.salary_advance_id = $1
      ORDER BY r.period_code`,
    [id],
  );
  return { ...rows[0], repayments };
}

/** An employee's own advances (My HR) — "what do I still owe?" */
const mine = (client, employeeId) => (employeeId ? list(client, { employee_id: employeeId }) : Promise.resolve([]));

/**
 * One page of the caller's own deductions, with the true total.
 *
 * `status` takes a comma list ("ACTIVE,SUSPENDED") so the Overview can ask for
 * only what is still being recovered. `q` matches the kind, the reason and the
 * status.
 */
async function minePage(client, employeeId, q = {}) {
  if (!employeeId) return { rows: [], total: 0 };
  const { page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
  const { limit, offset } = page(q);
  const params = [employeeId, limit, offset];
  const wh = ["a.employee_id = $1"];
  const statuses = String(q.status || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (statuses.length) { params.push(statuses); wh.push(`a.status = ANY($${params.length}::text[])`); }
  const text = String(q.q || "").trim();
  if (text) {
    params.push(`%${text}%`);
    wh.push(`(a.kind ILIKE $${params.length} OR a.status ILIKE $${params.length} OR coalesce(a.reason, '') ILIKE $${params.length})`);
  }
  const { rows } = await client.query(
    `${SELECT.replace("SELECT a.*,", `SELECT a.*, ${TOTAL_COL},`)}
      WHERE ${wh.join(" AND ")}
      ORDER BY a.created_at DESC
      LIMIT $2 OFFSET $3`,
    params,
  );
  return splitTotal(rows);
}

async function create(client, { data, actor = {} }) {
  const instalments = Number(data.instalments || 1);
  const amount = round(data.amount);
  // Derived unless stated: an employer agreeing "300,000 over three months"
  // should not have to do the division, and a plan whose instalments cannot
  // reach the amount is a plan that never finishes.
  // Whole francs, rounded UP: a payslip takes whole francs, so 100,000 over
  // three months is 33,334 a month (the last one takes the 33,332 left), not
  // 33,333.33 a month and a one-franc fourth month nobody agreed to.
  const instalmentAmount = round(data.instalment_amount || Math.ceil(amount / instalments));
  if (instalmentAmount <= 0) {
    throw new AppError("VALIDATION_ERROR", "The instalment must be more than nothing", 422, {
      instalment_amount: ["Set an amount above zero."],
    });
  }
  if (round(instalmentAmount * instalments) < amount) {
    throw new AppError("VALIDATION_ERROR", "These instalments never clear the advance", 422, {
      instalment_amount: [`${instalments} × ${instalmentAmount} does not reach ${amount}.`],
    });
  }
  const kind = data.kind || "ADVANCE";
  const legalBasis = data.legal_basis || "NONE";
  assertKnown("kind", kind, KINDS, "Not a deduction payroll may take");
  assertKnown("legal_basis", legalBasis, LEGAL_BASES, "Unknown legal basis");
  const actorId = await resolveActorId(client, actor.user_id);
  const { rows } = await client.query(
    `INSERT INTO salary_advance (employee_id, leave_request_id, entity_id, amount, instalments,
                                 instalment_amount, first_period_code, status, note, created_by,
                                 kind, reason, incident_on, legal_basis, legal_ref,
                                 legal_verified_on, evidence_document_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,coalesce($8,'ACTIVE'),$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
    [data.employee_id, data.leave_request_id ?? null, data.entity_id ?? null, amount, instalments,
      instalmentAmount, data.first_period_code, data.status, data.note ?? null, actorId,
      kind, data.reason ?? null, data.incident_on ?? null, legalBasis, data.legal_ref ?? null,
      data.legal_verified_on ?? null, data.evidence_document_id ?? null],
  );
  await audit(client, { actorUserId: actorId, action: "salary_advance.created", moduleKey: MODULE, entityRef: ref(rows[0].salary_advance_id), after: rows[0] });
  return get(client, rows[0].salary_advance_id);
}

/* `kind` is not here: an instalment already taken as an advance does not
 * become a damage recovery after the fact. Record a new deduction instead. */
const PATCHABLE = [
  "instalments", "instalment_amount", "first_period_code", "status", "note",
  "reason", "incident_on", "legal_basis", "legal_ref", "legal_verified_on", "evidence_document_id",
];

async function update(client, { id, patch, actor = {} }) {
  const before = await get(client, id);
  if (!before) return null;
  if (before.status === "SETTLED" && patch.status !== "ACTIVE") {
    // Reopening a settled plan is a deliberate act, not a side effect of
    // editing a note on it.
    throw new AppError("INVALID_TRANSITION", "This advance is fully recovered", 422);
  }
  const sets = [];
  const params = [id];
  for (const c of PATCHABLE) {
    if (patch[c] === undefined) continue;
    params.push(patch[c]);
    sets.push(`${c} = $${params.length}`);
  }
  assertKnown("legal_basis", patch.legal_basis, LEGAL_BASES, "Unknown legal basis");
  if (!sets.length) return before;
  const actorId = await resolveActorId(client, actor.user_id);
  await client.query(`UPDATE salary_advance SET ${sets.join(", ")}, updated_at = now() WHERE salary_advance_id = $1`, params);
  const after = await get(client, id);
  // Writing one off forgives real money. Named separately so it is findable in
  // the audit rather than sitting inside a generic "updated".
  const action = patch.status === "WRITTEN_OFF" && before.status !== "WRITTEN_OFF"
    ? "salary_advance.written_off"
    : "salary_advance.updated";
  await audit(client, { actorUserId: actorId, action, moduleKey: MODULE, entityRef: ref(id), before, after });
  return after;
}

/* ── Evidence (14790) ──────────────────────────────────────────────────────
 *
 * The scan behind a deduction: the damage report, the signed assignment, the
 * court order. Filed through Payroll rather than POST /documents because the
 * person who records a deduction holds the Payroll grant, not the vault
 * administrator's, and the document belongs to the deduction (its doc type is
 * gated on MOD-17 in document_vault.types).
 *
 * A PDF or a photograph, nothing else: evidence somebody may one day show a
 * labour inspector should be something an inspector can open. Contents are
 * sniffed, so a renamed executable is refused rather than stored. */
const EVIDENCE_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
const EVIDENCE_MAX_BYTES = 15 * 1024 * 1024;

async function attachEvidence(client, { id, file = null, dataUrl = null, originalName = null, slug, actor = {} }) {
  const before = await get(client, id);
  if (!before) return null;
  const vault = require("../../vault/document_vault/document_vault.service");
  const doc = await vault.createDocument(client, {
    entityRef: ref(id),
    docType: "PAYROLL_DEDUCTION_EVIDENCE",
    file,
    dataUrl,
    originalName: originalName || (file && file.originalname) || null,
    fileContext: before.reason || before.note || null,
    maxBytes: EVIDENCE_MAX_BYTES,
    allowedTypes: EVIDENCE_TYPES,
    sniff: true,
    slug,
    actor,
  });
  const actorId = await resolveActorId(client, actor.user_id);
  await client.query(
    "UPDATE salary_advance SET evidence_document_id = $2, updated_at = now() WHERE salary_advance_id = $1",
    [id, doc.doc_id],
  );
  const after = await get(client, id);
  await audit(client, {
    actorUserId: actorId,
    action: "salary_advance.evidence_attached",
    moduleKey: MODULE,
    entityRef: ref(id),
    before: { evidence_document_id: before.evidence_document_id || null },
    after: { evidence_document_id: doc.doc_id },
  });
  return after;
}

/** The evidence's bytes, for whoever may view the deduction. Null when there is none. */
async function evidence(client, id) {
  const row = await get(client, id);
  if (!row || !row.evidence_document_id) return null;
  const vault = require("../../vault/document_vault/document_vault.service");
  return vault.fetchBytes(client, row.evidence_document_id);
}

/**
 * What each employee should repay in a period.
 *
 * ACTIVE plans only, and only once recovery has started (`first_period_code`).
 * The instalment is capped at what is still owed, so the last one is the
 * remainder rather than an overpayment the employer then has to give back.
 */
async function dueForPeriod(client, { periodCode, entityId = null }) {
  const params = [periodCode];
  let entity = "";
  if (entityId) {
    params.push(entityId);
    // A plan with no entity belongs to whoever is running payroll — an advance
    // recorded before entities were used must not become unrecoverable.
    entity = `AND (a.entity_id IS NULL OR a.entity_id = $${params.length})`;
  }
  const { rows } = await client.query(
    `${SELECT}
      WHERE a.status = 'ACTIVE'
        AND a.first_period_code <= $1
        ${entity}`,
    params,
  );
  return rows
    .map((a) => {
      const due = round(Math.min(Number(a.instalment_amount), Number(a.outstanding)));
      return { ...a, kind: a.kind || "ADVANCE", due, legal_warning: legalWarning(a) };
    })
    .filter((a) => a.due > 0)
    // The order the cap is spent in (see KINDS), oldest plan first within a kind.
    .sort((x, y) =>
      (PRIORITY[x.kind] ?? KINDS.length) - (PRIORITY[y.kind] ?? KINDS.length)
      || new Date(x.created_at) - new Date(y.created_at));
}

/**
 * Record what a run intends to recover. PENDING — nothing has moved yet.
 *
 * Called on every recompute, so it replaces rather than accumulates: the unique
 * index refuses a second live row for the same (plan, period), and a recompute
 * that lands on a smaller figure must not leave the larger one behind.
 */
async function schedule(client, { advanceId, periodCode, payrollRunId, amount }) {
  const { rows } = await client.query(
    `INSERT INTO salary_advance_repayment (salary_advance_id, period_code, payroll_run_id, amount, status)
     VALUES ($1,$2,$3,$4,'PENDING')
     ON CONFLICT (salary_advance_id, period_code) WHERE status <> 'REVERSED'
     DO UPDATE SET amount = EXCLUDED.amount, payroll_run_id = EXCLUDED.payroll_run_id, updated_at = now()
       WHERE salary_advance_repayment.status = 'PENDING'
     RETURNING *`,
    [advanceId, periodCode, payrollRunId ?? null, amount],
  );
  // Null = the row exists and is already APPLIED. That period was validated;
  // recomputing must not reopen it, and the caller reads the applied figure.
  return rows[0] || null;
}

/** Drop this run's PENDING instalments — a recompute starts from clean. */
async function clearPending(client, { payrollRunId }) {
  await client.query("DELETE FROM salary_advance_repayment WHERE payroll_run_id = $1 AND status = 'PENDING'", [payrollRunId]);
}

/**
 * The run was validated: the money is real. Instalments become APPLIED, and any
 * plan they finish is SETTLED in the same pass — so a fully-recovered advance
 * stops being taken from the next payslip without anybody having to notice.
 */
async function applyForRun(client, { payrollRunId, actor = {} }) {
  const { rows } = await client.query(
    `UPDATE salary_advance_repayment SET status = 'APPLIED', updated_at = now()
      WHERE payroll_run_id = $1 AND status = 'PENDING'
      RETURNING salary_advance_id, amount, period_code`,
    [payrollRunId],
  );
  if (!rows.length) return { applied: 0, settled: 0 };
  const { rows: settled } = await client.query(
    `UPDATE salary_advance a SET status = 'SETTLED', updated_at = now()
      WHERE a.salary_advance_id = ANY($1)
        AND a.status = 'ACTIVE'
        AND a.amount <= (SELECT coalesce(sum(r.amount), 0) FROM salary_advance_repayment r
                          WHERE r.salary_advance_id = a.salary_advance_id AND r.status = 'APPLIED')
      RETURNING salary_advance_id`,
    [rows.map((r) => r.salary_advance_id)],
  );
  const actorId = await resolveActorId(client, actor.user_id);
  await audit(client, {
    actorUserId: actorId,
    action: "salary_advance.recovered",
    moduleKey: MODULE,
    entityRef: `payroll_run:${payrollRunId}`,
    after: { instalments: rows.length, settled: settled.length, total: round(rows.reduce((n, r) => n + Number(r.amount), 0)) },
  });
  return { applied: rows.length, settled: settled.length };
}

module.exports = {
  KINDS, LEGAL_BASES, EVIDENCE_TYPES, legalWarning,
  list, listPage, summary, get, mine, minePage, create, update, attachEvidence, evidence, dueForPeriod, schedule, clearPending, applyForRun,
};
