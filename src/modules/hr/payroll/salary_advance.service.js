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
const { atomically } = require("../../../shared/db/tx");
const { assertNotOwn } = require("../../../shared/rbac/own-record");
const { sortable } = require("../../../shared/records/changed-at");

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
 * The kinds that hand money over before anything is taken back. The others
 * recover money already owed: nothing is paid out for them.
 */
const PAYS_OUT = ["ADVANCE", "ACOMPTE", "LOAN"];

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

/*
 * `payment_state` says whether the money went out (PAY-06), for the kinds that
 * hand it over: NOT_PAID, REQUESTED (a payment request asks for it), PART_PAID,
 * PAID, or PAID_OUTSIDE (handed over without a request). NONE for the rest.
 * `payment_request` is the newest request, so a screen can name and open it.
 */
const SELECT = `
  SELECT a.*, e.full_name AS employee_name,
         coalesce(r.applied, 0)::numeric(18,2) AS recovered,
         (a.amount - coalesce(r.applied, 0))::numeric(18,2) AS outstanding,
         coalesce(pr.paid, 0)::numeric(18,2) AS paid_out,
         pr.request AS payment_request,
         CASE WHEN coalesce(a.kind, 'ADVANCE') NOT IN (${PAYS_OUT.map((k) => `'${k}'`).join(",")}) THEN 'NONE'
              WHEN a.paid_outside THEN 'PAID_OUTSIDE'
              WHEN coalesce(pr.paid, 0) >= a.amount THEN 'PAID'
              WHEN coalesce(pr.paid, 0) > 0 THEN 'PART_PAID'
              WHEN pr.request IS NOT NULL THEN 'REQUESTED'
              ELSE 'NOT_PAID' END AS payment_state
    FROM salary_advance a
    LEFT JOIN employee e ON e.employee_id = a.employee_id
    LEFT JOIN (
      SELECT salary_advance_id, sum(amount) AS applied
        FROM salary_advance_repayment WHERE status = 'APPLIED'
       GROUP BY salary_advance_id
    ) r ON r.salary_advance_id = a.salary_advance_id
    LEFT JOIN LATERAL (
      SELECT sum(c.disbursed_amount) AS paid,
             (array_agg(json_build_object('cash_request_id', c.cash_request_id, 'doc_number', c.doc_number, 'status', c.status)
                        ORDER BY c.created_at DESC))[1] AS request
        FROM cash_request c
       WHERE c.source_kind = 'SALARY_ADVANCE' AND c.source_id = a.salary_advance_id AND c.status <> 'REJECTED'
    ) pr ON true`;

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

const ORDER = sortable("salary_advance", "a", { created_at: "a.created_at" });

/**
 * The totals above the Deductions list, each of which narrows it: a state, or
 * what still has to be done about it. `unbacked` applies `legalWarning`'s own
 * rule: what payroll may take only under an instrument, taken with none.
 */
const SHOW = {
  active: "a.status = 'ACTIVE'",
  on_hold: "a.status = 'SUSPENDED'",
  not_paid_out: "a.status = 'ACTIVE' AND a.payment_state IN ('NOT_PAID','REQUESTED')",
  unbacked: `a.status IN ('ACTIVE', 'SUSPENDED') AND (
               (coalesce(a.kind, 'ADVANCE') = 'GARNISHMENT' AND coalesce(a.legal_basis, 'NONE') <> 'COURT_ORDER')
               OR (coalesce(a.kind, 'ADVANCE') IN (${[...NEEDS_INSTRUMENT].map((k) => `'${k}'`).join(",")}) AND coalesce(a.legal_basis, 'NONE') = 'NONE'))`,
  settled: "a.status = 'SETTLED'",
  cancelled: "a.status = 'WRITTEN_OFF'",
};
const count = (name) => `(count(*) FILTER (WHERE ${SHOW[name]}))::int AS ${name}`;

/**
 * One page of deductions, newest first, with the true count of matches.
 *
 * `q` finds the employee, the kind, the reason or the status; `status` takes a
 * comma list; `kind` and `employee_id` narrow it. The same filters `list`
 * takes, plus the page, and `show`: one of the totals above the list. They are
 * counted under everything else that was asked, so each says what a press gives.
 */
async function listPage(client, q = {}) {
  const { page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
  const { limit, offset } = page(q);
  const params = [];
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
    wh.push(`(a.employee_name ILIKE ${p} OR coalesce(a.kind, 'ADVANCE') ILIKE ${p} OR a.status ILIKE ${p} OR coalesce(a.reason, '') ILIKE ${p})`);
  }
  const under = () => (wh.length ? "WHERE " + wh.join(" AND ") : "");
  const { rows: [figures] } = await client.query(
    `SELECT count(*)::int AS "all", ${Object.keys(SHOW).map(count).join(", ")} FROM (${SELECT}) a ${under()}`, params);
  if (q.show) wh.push(`(${Object.hasOwn(SHOW, q.show) ? SHOW[q.show] : "false"})`);
  const { rows } = await client.query(
    `SELECT a.*, ${ORDER.changed}, ${TOTAL_COL}
       FROM (${SELECT}) a
      ${under()}
      ORDER BY ${ORDER.by(q, "a.created_at DESC")}, a.salary_advance_id DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset],
  );
  return { ...splitTotal(rows), figures };
}

/**
 * What is owed, over EVERY deduction. A page of twenty-five cannot total the
 * rest, and a total of the page in view would change as somebody turned it.
 * What the next payroll takes is not a sum of instalments: a plan may start
 * later, wait for its payment or meet the legal limit. Payroll works it out
 * (payroll.service.deductionsSummary, PAY-27).
 */
async function summary(client) {
  const { rows } = await client.query(
    `SELECT coalesce(sum(a.outstanding) FILTER (WHERE a.status IN ('ACTIVE', 'SUSPENDED')), 0)::numeric(18,2) AS outstanding,
            ${["on_hold", "not_paid_out", "unbacked"].map(count).join(", ")}
       FROM (${SELECT}) a`,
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

/**
 * Record a deduction. `signedRequest` is the employee's own approved request
 * (advance_request.approve), whose approval has already been checked; anybody
 * else recording money for themselves is refused (PAY-23).
 */
async function create(client, { data, actor = {}, signedRequest = false }) {
  if (!signedRequest && PAYS_OUT.includes(data.kind || "ADVANCE")) {
    await assertNotOwn(client, {
      actor, employeeId: data.employee_id, moduleKey: MODULE, action: "approve",
      message: "You cannot record an advance for yourself. Ask somebody else who approves payroll.",
    });
  }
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
                                 legal_verified_on, evidence_document_id, paid_outside, paid_outside_on)
     VALUES ($1,$2,$3,$4,$5,$6,$7,coalesce($8,'ACTIVE'),$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *`,
    [data.employee_id, data.leave_request_id ?? null, data.entity_id ?? null, amount, instalments,
      instalmentAmount, data.first_period_code, data.status, data.note ?? null, actorId,
      kind, data.reason ?? null, data.incident_on ?? null, legalBasis, data.legal_ref ?? null,
      data.legal_verified_on ?? null, data.evidence_document_id ?? null,
      data.paid_outside === true && PAYS_OUT.includes(kind), data.paid_outside === true ? data.paid_outside_on ?? null : null],
  );
  await audit(client, { actorUserId: actorId, action: "salary_advance.created", moduleKey: MODULE, entityRef: ref(rows[0].salary_advance_id), after: rows[0] });
  return get(client, rows[0].salary_advance_id);
}

/* `kind` is not here: an instalment already taken as an advance does not
 * become a damage recovery after the fact. Record a new deduction instead. */
const PATCHABLE = [
  "instalments", "instalment_amount", "first_period_code", "status", "note",
  "reason", "incident_on", "legal_basis", "legal_ref", "legal_verified_on", "evidence_document_id",
  "paid_outside", "paid_outside_on",
];

async function update(client, { id, patch, actor = {} }) {
  const before = await get(client, id);
  if (!before) return null;
  if (before.status === "SETTLED" && patch.status !== "ACTIVE") {
    // Reopening a settled plan is a deliberate act, not a side effect of
    // editing a note on it.
    throw new AppError("INVALID_TRANSITION", "This advance is fully recovered", 422);
  }
  if (patch.paid_outside === true && !before.paid_outside) {
    if (before.payment_state === "NONE") {
      throw new AppError("NOTHING_TO_PAY", "This deduction recovers money already owed. Nothing is paid out for it", 422);
    }
    if (before.payment_state !== "NOT_PAID") {
      const number = before.payment_request && before.payment_request.doc_number;
      throw new AppError("PAYMENT_REQUESTED", `A payment request${number ? ` (${number})` : ""} already covers this advance. Marking it as paid outside would pay it twice.`, 409);
    }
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

/**
 * Cancel a deduction, with the reason (PAY-15). One recorded by mistake could
 * only be paused, and then stood under On Hold for ever.
 *
 * What was already recovered stays recovered: this stops the rest. A payment
 * request that has paid nothing is withdrawn with it; money already handed over
 * is not refused, because forgiving it is somebody's decision, but the audit
 * line and the answer both say it went out.
 */
async function cancel(client, { id, reason, actor = {} }) {
  const why = String(reason || "").trim();
  if (!why) throw new AppError("VALIDATION_ERROR", "Say why the deduction is cancelled", 422, { reason: ["Say why. It stays on the deduction."] });
  return atomically(client, async () => {
    const before = await get(client, id);
    if (!before) return null;
    if (!["ACTIVE", "SUSPENDED"].includes(before.status)) {
      throw new AppError("INVALID_TRANSITION", before.status === "SETTLED" ? "This deduction is already fully recovered" : "This deduction is already cancelled", 409);
    }
    const paidOut = Number(before.paid_out) > 0 || before.paid_outside === true;
    if (!paidOut && before.payment_request) {
      const cashRequest = require("../../costing/cash_request/cash_request.service");
      await cashRequest.withdrawForSource(client, { sourceKind: "SALARY_ADVANCE", sourceId: id, reason: `The deduction was cancelled: ${why}`, actor });
    }
    await client.query("DELETE FROM salary_advance_repayment r USING payroll_run p WHERE r.payroll_run_id = p.payroll_run_id AND r.salary_advance_id = $1 AND r.status = 'PENDING' AND p.status IN ('OPEN','COMPUTED')", [id]);
    await client.query("UPDATE salary_advance SET status = 'WRITTEN_OFF', cancel_reason = $2, updated_at = now() WHERE salary_advance_id = $1", [id, why]);
    const after = await get(client, id);
    await audit(client, {
      actorUserId: await resolveActorId(client, actor.user_id), action: "salary_advance.cancelled", moduleKey: MODULE, entityRef: ref(id),
      before, after: { ...after, money_had_gone_out: paidOut },
    });
    return after;
  });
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
 * What each employee should repay in a period: `{ due, waiting }`.
 *
 * ACTIVE plans only, and only once recovery has started (`first_period_code`).
 * The instalment is capped at what is still owed, so the last one is the
 * remainder rather than an overpayment the employer then has to give back.
 *
 * An advance is taken back only once it is handed over (PAY-06): 30,000 came
 * out of a salary for an advance nobody had paid. Until then the plan is in
 * `waiting`, and the run says so. Paid in part, only that part is recovered.
 */
async function plansForPeriod(client, { periodCode, entityId = null }) {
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
  const plans = rows.map((a) => {
    const handedOver = ["NOT_PAID", "REQUESTED", "PART_PAID"].includes(a.payment_state) ? Number(a.paid_out) : Number(a.amount);
    const owed = Math.min(Number(a.outstanding), handedOver - Number(a.recovered || 0));
    const due = round(Math.max(0, Math.min(Number(a.instalment_amount), owed)));
    return { ...a, kind: a.kind || "ADVANCE", due, legal_warning: legalWarning(a) };
  });
  return {
    due: plans
      .filter((a) => a.due > 0)
      // The order the cap is spent in (see KINDS), oldest plan first within a kind.
      .sort((x, y) =>
        (PRIORITY[x.kind] ?? KINDS.length) - (PRIORITY[y.kind] ?? KINDS.length)
        || new Date(x.created_at) - new Date(y.created_at)),
    waiting: plans.filter((a) => a.due <= 0 && ["NOT_PAID", "REQUESTED"].includes(a.payment_state)),
  };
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

/** The names behind this run's instalments whose plan is no longer active. */
async function heldInRun(client, payrollRunId) {
  const { rows } = await client.query(
    `SELECT DISTINCT e.full_name
       FROM salary_advance_repayment r
       JOIN salary_advance a ON a.salary_advance_id = r.salary_advance_id
       LEFT JOIN employee e ON e.employee_id = a.employee_id
      WHERE r.payroll_run_id = $1 AND r.status = 'PENDING' AND a.status <> 'ACTIVE'
      ORDER BY 1`,
    [payrollRunId],
  );
  return rows.map((r) => r.full_name);
}

/**
 * The run was cancelled before it was paid: what it recovered is owed again.
 * The rows stay, REVERSED, so the plan shows what happened; one it had settled
 * is active again.
 */
async function unapplyForRun(client, { payrollRunId, actor = {} }) {
  const { rows } = await client.query(
    `UPDATE salary_advance_repayment SET status = 'REVERSED', updated_at = now()
      WHERE payroll_run_id = $1 AND status = 'APPLIED'
      RETURNING salary_advance_id, amount`,
    [payrollRunId],
  );
  await clearPending(client, { payrollRunId });
  if (!rows.length) return { reversed: 0 };
  await client.query(
    "UPDATE salary_advance SET status = 'ACTIVE', updated_at = now() WHERE salary_advance_id = ANY($1) AND status = 'SETTLED'",
    [rows.map((r) => r.salary_advance_id)],
  );
  await audit(client, {
    actorUserId: await resolveActorId(client, actor.user_id), action: "salary_advance.recovery_reversed", moduleKey: MODULE,
    entityRef: `payroll_run:${payrollRunId}`,
    after: { instalments: rows.length, total: round(rows.reduce((n, r) => n + Number(r.amount), 0)) },
  });
  return { reversed: rows.length };
}

module.exports = {
  KINDS, LEGAL_BASES, PAYS_OUT, EVIDENCE_TYPES, legalWarning,
  list, listPage, summary, get, mine, minePage, create, update, cancel, attachEvidence, evidence, plansForPeriod, heldInRun, schedule, clearPending, applyForRun, unapplyForRun,
};
