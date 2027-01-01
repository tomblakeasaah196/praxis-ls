/**
 * Approval-chain executor (doc/BUILD_CONVENTIONS.md §2/§6) — the runtime that
 * turns a tenant's configurable workflow into live approval tasks.
 *
 * A tenant designs `workflow` + ordered `workflow_step`s (each: VALIDATE|APPROVE,
 * a role/capability, a scope, and min/max amount thresholds). When an approvable
 * event fires, `start` opens the first applicable step as an `approval_task`;
 * `act` records a decision and advances to the next applicable step, or completes
 * (approved/rejected). Modules react to completion to post the record. Step
 * routing is pure (amount thresholds + ordering) so it is unit-testable.
 */
"use strict";

const { insertOne } = require("../../shared/db/query-helpers");
const { AppError } = require("../../utils/errors");
const { codeWords } = require("../../utils/code-words");
const { logger } = require("../../config/logger");
const { acrossTheWall } = require("../../shared/db/viewer");

const num = (v) => (v === null || v === undefined ? null : Number(v));

/**
 * Does a step apply to this amount? (null bound = unbounded.)
 *
 * An UNKNOWN amount (null/undefined) applies to EVERY step, so the full chain
 * runs. It used to be coerced to 0 (`num(amount) || 0`), which inverted the
 * intent of threshold routing: in a workflow whose steps all carry a
 * `min_amount_xaf`, a record arriving with no total matched no step, `start`
 * returned `{ autoApproved: true, reason: "no_applicable_step" }`, and the
 * record skipped approval entirely. Several callers legitimately pass null when
 * a total is not yet computed (cash_request, payroll, purchase_order,
 * supplier_invoice), so "amount unknown" is a real, reachable state — and it
 * must mean *needs the most scrutiny*, not *needs none*. Audit finding W10.
 *
 * A genuine zero is still a zero and still only matches steps whose band
 * includes it.
 */
function stepApplies(step, amount) {
  const a = num(amount);
  if (a === null) return true;
  const min = num(step.min_amount_xaf);
  const max = num(step.max_amount_xaf);
  return (min === null || a >= min) && (max === null || a <= max);
}

/** All steps that apply, in order. */
function applicableSteps(steps, amount) {
  return steps.filter((s) => stepApplies(s, amount)).sort((a, b) => a.step_seq - b.step_seq);
}

/** The next applicable step after `afterSeq`, or null. */
function nextStep(steps, afterSeq, amount) {
  return applicableSteps(steps, amount).find((s) => s.step_seq > afterSeq) || null;
}

// ── DB layer ────────────────────────────────────────────────────────────────

async function getWorkflowForEvent(client, eventTypeKey) {
  const { rows } = await client.query(
    "SELECT w.*, et.module_key FROM workflow w JOIN event_type et ON et.event_type_id = w.event_type_id " +
      "WHERE et.key = $1 AND w.is_active = true AND w.retired_at IS NULL AND et.is_approvable = true " +
      // An event the owner marked as needing no approval never opens a chain,
      // even if one is still defined for it (WF-09). NULL is "not decided yet"
      // and follows the chain, which is what every event did before 15130.
      "AND COALESCE(et.approval_needed, true) = true ORDER BY w.created_at DESC LIMIT 1",
    [eventTypeKey],
  );
  return rows[0] || null;
}

async function getSteps(client, workflowId) {
  const { rows } = await client.query(
    // Retired steps (removed after past approvals used them, 15130) are kept for
    // those approvals' history and never route anything new.
    "SELECT * FROM workflow_step WHERE workflow_id = $1 AND retired_at IS NULL ORDER BY step_seq ASC",
    [workflowId],
  );
  return rows;
}

/**
 * `module_key` (0488) is the module whose `approve` grant gates a decision on
 * this task — carried on the task rather than derived from the entity_ref prefix
 * at decision time, so it cannot drift from on-approved.js's handler map. It
 * comes from the workflow's bound event type; null is tolerated and falls back
 * to MOD-67 in the permission check, because a task nobody can action is worse
 * than one gated slightly too broadly.
 */
function createTask(client, wf, step, { entityRef, amountXaf, assignedUserId = null, assignedRoleId, status = "PENDING", note = null, requestedBy = null, actedBy = null, override = false }) {
  const row = {
    workflow_id: wf.workflow_id, workflow_step_id: step.workflow_step_id,
    entity_ref: entityRef, amount_xaf: amountXaf ?? null,
    assigned_role_id: assignedRoleId !== undefined ? assignedRoleId : (step.role_id || null),
    assigned_user_id: assignedUserId || null,
    status,
    module_key: wf.module_key || null,
    // Who asked (15190): the person told the outcome, and kept from deciding.
    requested_by: requestedBy || null,
  };
  if (status !== "PENDING") {
    row.acted_at = new Date().toISOString();
    row.note = note;
    if (actedBy) row.acted_by = actedBy;
    if (override) row.ceo_override = true;
  }
  return insertOne(client, "approval_task", row);
}

/* ── Line manager steps (tracker WF-01, owner decision Q11) ──────────────────
 *
 * A LINE_MANAGER step is decided by whoever the requester reports to
 * (employee.reports_to), resolved when the step opens and written on the task
 * as `assigned_user_id`, which Awaiting Me and the approvals queue already read.
 *
 * WHO the requester is: the person the record is about where the record says
 * so (a leave request is about its employee, even when HR typed it), otherwise
 * the person who raised it (the first attributed actor on the record, the same
 * person maker-checker compares against). A record sent for the first time names
 * nobody yet: its first task is the one being opened here. The caller's own word
 * answers then (`requestedBy`).
 *
 * No manager, a manager with no active account, or a manager who IS the
 * requester: the step is SKIPPED and recorded as such, and the request moves to
 * the next step (owner decision of 10/12/2026). A line manager step that is the
 * LAST step cannot skip to nothing, because five of the modules that start a
 * chain do not finalise an auto-approval (W8); it goes to the CEO instead, so
 * the request always reaches somebody who can decide it.
 */
const SUBJECT_EMPLOYEE = {
  leave_allowance: "SELECT employee_id FROM leave_request WHERE leave_request_id = $1",
};

async function one(client, sql, params) {
  try {
    const res = await client.query(sql, params);
    return res && res.rows && res.rows[0] ? res.rows[0] : null;
  } catch (err) {
    logger.warn({ err }, "[workflow] line manager lookup failed; the step is treated as having no manager");
    return null;
  }
}

async function lineManagerFor(client, entityRef, requestedBy = null) {
  const { identityPrefix } = require("../../shared/db/identity-schema");
  const repo = require("../../modules/notification/notification.repo");
  const id = await identityPrefix(client);
  const [type, recordId] = String(entityRef).split(":");
  const maker = (await repo.requesterFor(client, entityRef)) || requestedBy;

  let employeeId = null;
  if (SUBJECT_EMPLOYEE[type] && recordId) {
    const row = await one(client, SUBJECT_EMPLOYEE[type], [recordId]);
    employeeId = row ? row.employee_id : null;
  }
  if (!employeeId && maker) {
    const row = await one(client, `SELECT employee_id FROM ${id}app_user WHERE user_id = $1`, [maker]);
    employeeId = row ? row.employee_id : null;
  }
  if (!employeeId) return { userId: null, reason: "No employee record for the requester, so there is no line manager." };

  const mgr = await one(
    client,
    "SELECT m.employee_id, m.full_name FROM employee e JOIN employee m ON m.employee_id = e.reports_to " +
      "WHERE e.employee_id = $1 AND m.is_active = true",
    [employeeId],
  );
  if (!mgr) return { userId: null, reason: "The requester has no line manager." };

  const user = await one(
    client,
    `SELECT user_id FROM ${id}app_user WHERE employee_id = $1 AND status = 'ACTIVE' ORDER BY created_at LIMIT 1`,
    [mgr.employee_id],
  );
  if (!user) return { userId: null, reason: `${mgr.full_name || "The line manager"} has no active account.` };
  if (maker && String(user.user_id) === String(maker)) {
    return { userId: null, reason: "The line manager raised this request." };
  }
  return { userId: user.user_id, name: mgr.full_name || null };
}

async function ceoRoleId(client) {
  const { identityPrefix } = require("../../shared/db/identity-schema");
  const id = await identityPrefix(client);
  const row = await one(client, `SELECT role_id FROM ${id}role WHERE code = 'CEO' LIMIT 1`, []);
  return row ? row.role_id : null;
}

/**
 * Open the next applicable step after `afterSeq` and return it, recording any
 * line manager step that had to be skipped on the way. Null when the chain has
 * no further step.
 */
// Who decides next is the same whoever decided last, so it is worked out past the company wall.
const openNext = acrossTheWall(async (client, wf, steps, afterSeq, { entityRef, amountXaf, excludeUserId = null, requestedBy = null }) => {
  const applicable = applicableSteps(steps, amountXaf);
  let cursor = afterSeq;
  for (;;) {
    const step = applicable.find((s) => s.step_seq > cursor);
    if (!step) return null;
    let assignedUserId = null;
    let assignedRoleId;
    if (step.approver_kind === "LINE_MANAGER") {
      const mgr = await lineManagerFor(client, entityRef, requestedBy);
      if (mgr.userId) {
        assignedUserId = mgr.userId;
        assignedRoleId = null;
      } else if (applicable.some((s) => s.step_seq > step.step_seq)) {
        await createTask(client, wf, step, { entityRef, amountXaf, assignedRoleId: null, status: "SKIPPED", note: mgr.reason, requestedBy });
        cursor = step.step_seq;
        continue;
      } else {
        assignedRoleId = await ceoRoleId(client);
      }
    }
    const task = await createTask(client, wf, step, { entityRef, amountXaf, assignedUserId, assignedRoleId, requestedBy });
    const roleId = assignedRoleId !== undefined ? assignedRoleId : step.role_id;
    // Tell whoever decides it (best-effort; never blocks task creation).
    await require("./notify-approvals").onTaskOpened(client, {
      entityRef, roleId, userId: assignedUserId, amountXaf, excludeUserId,
      taskId: task && task.approval_task_id ? task.approval_task_id : null,
    });
    return { task, step };
  }
});

/**
 * `autoApproved: true` is a CONTRACT, not an outcome: it means "no chain applies,
 * so the caller must finalise this record itself". Exactly one of the six
 * integrating callers honours it — final_invoice.service.js:116 posts on the
 * flag. The other five (costing, cash_request, payroll, purchase_order,
 * supplier_invoice) discard the return value, so with no workflow bound their
 * records sit in a submitted state with no approval task to act on and nothing
 * to finalise them (audit finding W8).
 *
 * Fixing those five properly means finalising AFTER their transaction commits —
 * their finalise handlers open their own BEGIN, and nesting would close the
 * caller's (the trap session 17 hit with milestone instantiation). That belongs
 * with the pass that closes the manual bypass routes (W4), because until then
 * the manual path is the escape hatch that makes the condition survivable.
 *
 * Until then this at least makes it DIAGNOSABLE rather than silent: every
 * auto-approval is logged with the event and the entity, so "why is this PO
 * still ISSUED_LOCKED" has an answer in the log instead of requiring someone to
 * re-derive it from the schema.
 */
function warnAutoApproved(eventTypeKey, entityRef, reason) {
  logger.warn(
    { eventTypeKey, entityRef, reason },
    "[workflow] no approval chain applied — the record will not finalise unless the caller handles autoApproved",
  );
}

/**
 * Who asked already for what this chain decides. Nobody, when it is whoever
 * submits the record now.
 *
 * The next leg of a record (`nextLeg`: a cash request, validated and now to be
 * approved) is opened by the approver of the leg before, who did not ask for
 * it: it keeps that leg's requester. A record that has already been through
 * this same chain was sent back or reopened: whoever submits it again asks.
 */
async function priorRequester(client, { entityRef, workflowId = null, nextLeg }) {
  const res = nextLeg
    ? await client.query(
      "SELECT requested_by FROM approval_task WHERE entity_ref = $1 AND requested_by IS NOT NULL ORDER BY created_at DESC LIMIT 1",
      [entityRef],
    )
    : await client.query(
      `SELECT requested_by FROM approval_task
        WHERE entity_ref = $1 AND requested_by IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM approval_task WHERE entity_ref = $1 AND workflow_id = $2)
        ORDER BY created_at ASC LIMIT 1`,
      [entityRef, workflowId],
    );
  return res && res.rows && res.rows[0] ? res.rows[0].requested_by : null;
}

/**
 * Open the first approval task for an approvable event. If no active workflow or
 * no applicable step, the record needs no approval → { autoApproved: true }.
 * `nextLeg` when an approval of the same record leads straight to this one.
 */
async function start(client, { eventTypeKey, entityRef, amountXaf = null, actorUserId = null, fallback = null, nextLeg = false }) {
  const result = await startChain(client, { eventTypeKey, entityRef, amountXaf, actorUserId, nextLeg });
  // No chain applies, and the record still waits on a person (it does not
  // finalise itself on autoApproved): its module's own decision goes on the
  // Approvals list instead, so it is never waiting where nobody looks (owner,
  // 10/12/2026). `fallback` names that decision: { moduleKey, action, label }.
  if (result.autoApproved && fallback && fallback.moduleKey) {
    const asked = nextLeg ? await priorRequester(client, { entityRef, nextLeg }) : null;
    const task = await require("./decisions").open(client, {
      entityRef, amountXaf, requestedBy: asked || actorUserId, ...fallback,
    });
    return { ...result, direct: true, task };
  }
  return result;
}

async function startChain(client, { eventTypeKey, entityRef, amountXaf = null, actorUserId = null, nextLeg = false }) {
  if (!entityRef) throw new AppError("NO_ENTITY_REF", "entityRef is required", 422);
  // Idempotency guard: never open a second chain for an entity that already has
  // a pending task. This lets the universal emit-hook and a module's explicit
  // start() coexist without ever double-opening.
  const dup = await client.query(
    "SELECT 1 FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING' LIMIT 1",
    [entityRef],
  );
  if (dup.rows.length) return { autoApproved: false, alreadyPending: true };
  const wf = await getWorkflowForEvent(client, eventTypeKey);
  if (!wf) {
    warnAutoApproved(eventTypeKey, entityRef, "no_workflow");
    return { autoApproved: true, reason: "no_workflow" };
  }
  const steps = await getSteps(client, wf.workflow_id);
  if (applicableSteps(steps, amountXaf).length === 0) {
    warnAutoApproved(eventTypeKey, entityRef, "no_applicable_step");
    return { autoApproved: true, reason: "no_applicable_step" };
  }
  // Who asked (15190): whoever asked before this chain, else the submitter the
  // caller names, else the earliest attributed actor on the record.
  const requestedBy = (await priorRequester(client, { entityRef, workflowId: wf.workflow_id, nextLeg }))
    || actorUserId
    || (await require("../../modules/notification/notification.repo").requesterFor(client, entityRef));
  const opened = await openNext(client, wf, steps, -Infinity, { entityRef, amountXaf, excludeUserId: actorUserId, requestedBy });
  if (!opened) {
    warnAutoApproved(eventTypeKey, entityRef, "no_applicable_step");
    return { autoApproved: true, reason: "no_applicable_step" };
  }
  return { autoApproved: false, task: opened.task, workflow_id: wf.workflow_id, step_seq: opened.step.step_seq };
}

const ACTION_STATUS = { validate: "VALIDATED", approve: "APPROVED", reject: "REJECTED", skip: "SKIPPED" };

/** Which actions a step of each kind will accept. reject/skip are terminal or
 *  procedural and are allowed on both — only the affirmative verb is pinned, so
 *  a VALIDATE step cannot be cleared with `approve` and vice versa. Before this,
 *  the action was mapped straight to a status with no reference to step_kind, so
 *  either verb cleared either kind of step. */
const KIND_ACTIONS = {
  VALIDATE: ["validate", "reject", "skip"],
  APPROVE: ["approve", "reject", "skip"],
};

/**
 * May this actor act on this step?
 *
 * Two independent gates, both from the step's own configuration (audit findings
 * W2/W6 — before this, `act` checked only that the task was still PENDING, so
 * anyone holding the route's permission could clear any task at any step of any
 * document, and the step's role/scope binding survived only as the notification
 * recipient list):
 *
 *   role  — the actor must hold the step's role. A step with no role is
 *           unrestricted, which is what every step built through the UI is today
 *           (the designer has no role picker), so this cannot lock out an
 *           existing tenant.
 *   scope — the step's scope must fall inside the actor's downward scope closure
 *           (their nodes plus everything beneath them). A step with no scope is
 *           tenant-wide. An actor with no scope assignment satisfies only
 *           unscoped steps: not being in the organigramme is not the same as
 *           being everywhere in it.
 *
 * The CEO bypasses both, consistent with requirePermission (PRD §3). The CEO
 * passes maker-checker below only by confirming it as an override (APR-01).
 */
function assertEligible(task, actor) {
  if (actor.is_ceo === true) return;

  // A task assigned to one person (a line manager step, WF-01) is theirs alone.
  if (task.assigned_user_id) {
    if (String(task.assigned_user_id) !== String(actor.user_id || "")) {
      throw new AppError(
        "NOT_ELIGIBLE",
        "This step is for the requester's line manager",
        403,
      );
    }
    return;
  }

  const roleId = task.step_role_id || task.assigned_role_id || null;
  if (roleId) {
    const held = Array.isArray(actor.role_ids) ? actor.role_ids : [];
    if (!held.includes(roleId)) {
      throw new AppError(
        "NOT_ELIGIBLE",
        "This step is assigned to a role you do not hold",
        403,
      );
    }
  }

  if (task.step_scope_id) {
    const closure = Array.isArray(actor.scope_ids) ? actor.scope_ids : [];
    if (!closure.includes(task.step_scope_id)) {
      throw new AppError(
        "NOT_ELIGIBLE",
        "This step belongs to a part of the organisation you are not responsible for",
        403,
      );
    }
  }

  // Capability (the ISSUER/VALIDATOR/APPROVER authority overlay). The step
  // designer has always collected this and nothing has ever enforced it:
  // `requireCapability` exists in middleware/rbac.js with ZERO call sites, and
  // createTask dropped the column, so segregation of duties was labelling
  // (audit findings W6/W7). Same null-means-unrestricted rule as role and scope,
  // which matters here because `user_capability` is as unpopulated as
  // `user_scope` was — a step that names no capability is unaffected, so this
  // cannot lock out an existing tenant.
  if (task.step_capability_code) {
    const held = Array.isArray(actor.capabilities) ? actor.capabilities : [];
    if (!held.includes(task.step_capability_code)) {
      throw new AppError(
        "NOT_ELIGIBLE",
        `This step requires the ${codeWords(task.step_capability_code)} authority`,
        403,
      );
    }
  }
}

/**
 * One person answers a request once (seen while filming Leave, 23/12/2026).
 *
 * Leave goes to the line manager, then to the CEO. For whoever reports to the
 * CEO both are the same person: their Approve closed the manager's step, opened
 * their own second one, and the screen looked as if nothing had happened.
 *
 * Only after a LINE MANAGER step, and only when the person who just answered
 * could answer the next one in their own right: they HOLD the role it names (the
 * CEO passing every check is not holding it, so a Finance step still goes to
 * Finance), and its scope, authority and register right. Two role steps stay two
 * decisions, even for somebody holding both roles: a company that asks for two
 * roles in a row is asking for two looks.
 */
function alsoTheirs(step, actor) {
  if (!step || step.approver_kind === "LINE_MANAGER" || !step.role_id) return false;
  const held = Array.isArray(actor.role_ids) ? actor.role_ids.map(String) : [];
  if (!held.includes(String(step.role_id))) return false;
  if (actor.is_ceo === true) return true;
  // `may_approve` is the act route's own answer for this register; a caller
  // that did not work it out does not get the short way.
  if (actor.may_approve !== true) return false;
  try {
    assertEligible(
      { step_role_id: step.role_id, step_scope_id: step.scope_id, step_capability_code: step.capability_code },
      actor,
    );
    return true;
  } catch {
    /* @silent:expected the step's scope or authority is not theirs: it opens for whoever holds it. */
    return false;
  }
}

/**
 * Maker-checker: the person who raised a record does not decide it, nor does
 * whoever submitted it this time. A record sent back may be corrected by a
 * colleague, and an approver who corrects it cannot approve it alone either.
 *
 * The "maker" is the earliest attributed actor on the entity in `event_log`,
 * which is how `notify-approvals` identifies the requester to notify (audit
 * finding W5).
 *
 * The CEO is the one exception (tracker APR-01, owner decision Q9 of
 * 10/12/2026): the CEO may decide what the CEO raised, so that work never waits
 * on a call to unblock it. It is deliberate and visible, never accidental: the
 * decision must carry `ceoOverride: true` (the screen asks "You raised this.
 * Approve it as CEO?" first), the task is marked `ceo_override`, and the audit
 * log records `approval.ceo_override`. Without the flag the CEO gets
 * CEO_OVERRIDE_CONFIRM, which is the screen's cue to ask.
 *
 * A null maker (nothing attributed on the entity, e.g. a system-generated record,
 * or TEST mode where actor attribution is dropped to survive the cross-schema FK)
 * means there is no one to check against: an absence, not a bypass.
 */
async function assertNotMaker(client, task, actor, { ceoOverride = false } = {}) {
  if (!actor.user_id) return { override: false };
  const repo = require("../../modules/notification/notification.repo");
  const makers = [await repo.requesterFor(client, task.entity_ref), task.requested_by];
  const maker = makers.find((m) => m && String(m) === String(actor.user_id));
  if (!maker) return { override: false };
  if (actor.is_ceo === true && !ceoOverride) {
    throw new AppError(
      "CEO_OVERRIDE_CONFIRM",
      "You raised this item. Confirm that you are deciding it as CEO.",
      409,
    );
  }
  const { makerCheck } = require("./maker-checker");
  return makerCheck(client, {
    actor,
    makerId: maker,
    entityRef: task.entity_ref,
    moduleKey: task.module_key || null,
    code: "SELF_APPROVAL",
    message: "You raised this item, so someone else must decide it.",
    what: "approval task",
  });
}

/** Records about one person: that person is not the one who decides them. */
const SUBJECT_SQL = {
  leave_allowance: "SELECT employee_id FROM leave_request WHERE leave_request_id = $1",
};

/**
 * Nobody decides their own leave, whoever typed it in. `assertNotMaker` reads
 * who RAISED the record, so leave HR filed for a colleague in HR could be
 * approved by that colleague (TIM-15's rule, applied to the chain). The CEO
 * passes, as everywhere.
 */
async function assertNotOwnRequest(client, task, actor) {
  if (actor.is_ceo === true || !actor.employee_id) return;
  const [type, id] = String(task.entity_ref || "").split(":");
  const sql = SUBJECT_SQL[type];
  if (!sql || !id) return;
  const { rows } = await client.query(sql, [id]);
  if (rows[0] && rows[0].employee_id && String(rows[0].employee_id) === String(actor.employee_id)) {
    throw new AppError("SELF_APPROVAL", "This is your own leave, so someone else must decide it.", 403);
  }
}

/** The Audit Log line for one decision: approval.approved, .validated, .rejected or .skipped. */
async function logDecision(client, { task, status, actor, note, override }) {
  const { audit } = require("../../shared/events/emit");
  await audit(client, {
    actorUserId: actor.user_id || null,
    action: `approval.${String(status).toLowerCase()}`,
    moduleKey: task.module_key || "MOD-67",
    entityRef: task.entity_ref,
    isSensitive: override === true,
    after: {
      approval_task_id: task.approval_task_id,
      workflow_id: task.workflow_id,
      step_seq: task.step_seq,
      step_kind: task.step_kind,
      decision: status,
      ...(note ? { note } : {}),
      ...(override ? { ceo_override: true } : {}),
    },
  });
}

/**
 * Record a decision on a task and advance. Returns one of:
 *   { completed: true, approved: false }        — rejected
 *   { advanced: true, task, step }              — next step opened; `step` says
 *                                                 which one this was: { n, of, next }
 *   { completed: true, approved: true }         — final step cleared → caller posts
 *
 * `actor` is `{ user_id, role_ids, is_ceo, scope_ids }` — role_ids and is_ceo come
 * from the session (middleware/auth.js), scope_ids is the caller's scope CLOSURE
 * resolved on the identity client by the controller. It must be the closure, not
 * the raw `user_scope` rows, and it must come from identity: scope membership is
 * env-independent like grants, so reading it on the env client would judge a TEST
 * approval against an empty sandbox.user_scope.
 *
 * `beforeCleared(entityRef)` runs when this decision clears the chain, before
 * anybody is told: a record its last approver signs asks for the confirmation
 * there (on-approved registerLast). A throw refuses the decision.
 */
async function act(client, { approvalTaskId, action, actor = {}, note = null, ceoOverride = false, beforeCleared = null }) {
  const status = ACTION_STATUS[action];
  if (!status) throw new AppError("BAD_ACTION", "action must be validate|approve|reject|skip", 422);

  // A decision a module takes on its own screen (decisions.js) is on the list
  // so nobody misses it, and is decided where its rules and evidence are.
  const probe = await client.query("SELECT workflow_id FROM approval_task WHERE approval_task_id = $1", [approvalTaskId]);
  if (probe.rows[0] && !probe.rows[0].workflow_id) {
    throw new AppError("DECIDE_ON_RECORD", "Open the record to decide this one: it is decided on its own screen.", 422);
  }

  const { rows } = await client.query(
    "SELECT at.*, ws.step_seq, ws.workflow_id, ws.step_kind, ws.approver_kind, " +
      "ws.role_id AS step_role_id, ws.scope_id AS step_scope_id, " +
      "ws.capability_code AS step_capability_code " +
      "FROM approval_task at " +
      "JOIN workflow_step ws ON ws.workflow_step_id = at.workflow_step_id WHERE at.approval_task_id = $1",
    [approvalTaskId],
  );
  const task = rows[0];
  if (!task) throw new AppError("NOT_FOUND", "Approval task not found", 404);
  if (task.status !== "PENDING") throw new AppError("ALREADY_ACTED", `Already decided: ${codeWords(task.status)}`, 422);

  const allowed = KIND_ACTIONS[task.step_kind] || Object.keys(ACTION_STATUS);
  if (!allowed.includes(action)) {
    throw new AppError(
      "WRONG_ACTION_FOR_STEP",
      `Step ${task.step_seq} is for "${codeWords(task.step_kind)}": "${codeWords(action)}" is not possible there`,
      422,
    );
  }

  // A rejection always says why: the requester reads it to know what to change
  // (owner, 10/12/2026). The route checks it too; this covers the AI and any
  // other caller that reaches the engine without the route.
  if (action === "reject" && String(note || "").trim().length < 3) {
    throw new AppError("REASON_REQUIRED", "Say why this is rejected", 422, {
      note: ["Say why this is rejected, so the requester knows what to change."],
    });
  }

  assertEligible(task, actor);
  await assertNotOwnRequest(client, task, actor);
  const { override } = await assertNotMaker(client, task, actor, { ceoOverride });

  await client.query(
    "UPDATE approval_task SET status = $2, acted_by = $3, acted_at = now(), note = $4, ceo_override = $5 WHERE approval_task_id = $1",
    [approvalTaskId, status, actor.user_id || null, note, override === true],
  );

  // One Audit Log line per decision (Control audit A-07, 15/12/2026). Only a
  // party change was logged, by its own module; a leave, payroll, costing,
  // purchase or cash decision left nothing, though the Log promises every
  // approval. Written in the decision's transaction, so it goes with it.
  await logDecision(client, { task, status, actor, note, override: override === true });

  const notifyApprovals = require("./notify-approvals");

  if (action === "reject") {
    await notifyApprovals.onOutcome(client, {
      entityRef: task.entity_ref, approved: false, actorUserId: actor.user_id || null, note, requestedBy: task.requested_by || null,
    });
    return { completed: true, approved: false, entityRef: task.entity_ref, ceo_override: override === true };
  }

  const steps = await getSteps(client, task.workflow_id);
  const wf = { workflow_id: task.workflow_id, module_key: task.module_key || null };
  let afterSeq = task.step_seq;
  if (task.approver_kind === "LINE_MANAGER") {
    for (let mine = nextStep(steps, afterSeq, task.amount_xaf); alsoTheirs(mine, actor); mine = nextStep(steps, afterSeq, task.amount_xaf)) {
      const decided = mine.step_kind === "VALIDATE" ? "VALIDATED" : "APPROVED";
      const why = "Answered with the line manager step: the same person decides both.";
      const also = await createTask(client, wf, mine, {
        entityRef: task.entity_ref, amountXaf: task.amount_xaf, requestedBy: task.requested_by || null,
        status: decided, note: why, actedBy: actor.user_id || null, override: override === true,
      });
      await logDecision(client, {
        task: { ...task, approval_task_id: also ? also.approval_task_id : null, step_seq: mine.step_seq, step_kind: mine.step_kind },
        status: decided, actor, note: why, override: override === true,
      });
      afterSeq = mine.step_seq;
    }
  }
  const opened = await openNext(client, wf, steps, afterSeq, {
    entityRef: task.entity_ref, amountXaf: task.amount_xaf, excludeUserId: actor.user_id || null,
    requestedBy: task.requested_by || null,
  });
  if (!opened) {
    if (beforeCleared) await beforeCleared(task.entity_ref);
    await notifyApprovals.onOutcome(client, {
      entityRef: task.entity_ref, approved: true, actorUserId: actor.user_id || null, requestedBy: task.requested_by || null,
    });
    return { completed: true, approved: true, entityRef: task.entity_ref, ceo_override: override === true };
  }
  // The requester hears each step quietly, in-app (owner, 10/12/2026); the
  // push is kept for the final decision above.
  await notifyApprovals.onStep(client, {
    entityRef: task.entity_ref,
    actorUserId: actor.user_id || null,
    nextRoleId: opened.task ? opened.task.assigned_role_id : null,
    nextUserId: opened.task ? opened.task.assigned_user_id : null,
  });
  // Counted as the reader counts them: the steps this amount goes through.
  const order = applicableSteps(steps, task.amount_xaf).map((s) => s.step_seq);
  const at = (seq) => order.indexOf(seq) + 1;
  return {
    advanced: true, task: opened.task, step_seq: opened.step.step_seq, ceo_override: override === true,
    step: { n: at(afterSeq), of: order.length, next: at(opened.step.step_seq) },
  };
}

/**
 * The record behind these tasks stopped waiting (a leave request withdrawn,
 * tracker APR-05): its pending tasks close as CANCELLED, so nothing sits in
 * Approvals asking for a decision that no longer exists. Returns how many closed.
 */
async function closeForEntity(client, entityRef, { note = "Closed because the request was withdrawn." } = {}) {
  if (!entityRef) return 0;
  const res = await client.query(
    "UPDATE approval_task SET status = 'CANCELLED', acted_at = now(), note = $2 " +
      "WHERE entity_ref = $1 AND status = 'PENDING'",
    [entityRef, note],
  );
  return (res && res.rowCount) || 0;
}

/**
 * Whether the tenant's chain decides a record of this event, by its amount in
 * francs: what a screen offers (send it, or post it) is asked before anybody
 * sends it. The chain is read once, for one record or a whole list.
 */
async function chainDecides(client, eventTypeKey) {
  const wf = await getWorkflowForEvent(client, eventTypeKey);
  const steps = wf ? await getSteps(client, wf.workflow_id) : [];
  return (amountXaf) => applicableSteps(steps, amountXaf).length > 0;
}

async function pendingForEntity(client, entityRef) {
  const { rows } = await client.query(
    "SELECT * FROM approval_task WHERE entity_ref = $1 ORDER BY created_at ASC",
    [entityRef],
  );
  return rows;
}

module.exports = {
  stepApplies, applicableSteps, nextStep, start, act, chainDecides, pendingForEntity, closeForEntity, lineManagerFor,
  // Whether a chain is bound to an event: lets a module prefer a specific
  // event over its generic one (cash_request's per-kind chains, TRX-36).
  workflowFor: getWorkflowForEvent,
  // The live steps of a chain, in order: a printed costing draws a box for each
  // (costing.service signatories, CST-08).
  stepsOf: getSteps,
  // Exported for unit tests — the routing and eligibility rules are pure and are
  // the part worth pinning down, same rationale as stepApplies/nextStep above.
  assertEligible, KIND_ACTIONS,
};
