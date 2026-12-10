"use strict";
/**
 * HR sanctions (MOD-71): the decision at the end of a discipline case
 * (tracker I-07). The owner's rules, 4 Dec 2026:
 *
 *   · a sanction may follow a query (`hr_query_id`) or stand alone;
 *   · sanctioning from a query CLOSES the query in the same transaction, and
 *     records whether the employee had answered (`query_unanswered`);
 *   · a Suspension or Dismissal waits for the CEO (PENDING_APPROVAL) unless the
 *     issuer may approve MOD-71 themselves. Approving makes it ACTIVE; declining
 *     makes it REJECTED and puts the query back where it was, so HR can decide
 *     again. Nothing is deleted.
 *   · no fines: money from pay goes through the payroll deductions engine.
 */
const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { hrDiscipline } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const repo = require("./hr_sanction.repo");
const queryRepo = require("../hr_query/hr_query.repo");
const events = require("./hr_sanction.events");
const decisions = require("../../../services/workflow/decisions");
const { delivery: approvalDelivery } = require("../../../services/workflow/notify-approvals");

const base = makeService({ repo, moduleKey: events.MODULE, entity: "hr_sanction", events });
const ref = (id) => `hr_sanction:${id}`;
const MY_DISCIPLINE = "/workspace/my-hr?tab=discipline";
const TYPE_WORD = {
  WARNING: "warning", REPRIMAND: "reprimand", SUSPENSION: "suspension",
  DEMOTION: "demotion", DISMISSAL: "dismissal", FINE: "fine",
};

/**
 * May this actor make a serious sanction take effect on their own? The CEO
 * always may (the same bypass the grant gate applies); anyone else needs MOD-71
 * `approve`, which the controller reads from the grants and passes in. The AI
 * path passes no grant, so an assistant-drafted suspension waits unless the
 * CEO asked for it.
 */
const canApprove = (actor) => !!actor && (actor.is_ceo === true || actor.can_approve_discipline === true);

/* ── Notifications: best-effort. The decision is the fact; the bell is not. ── */

async function notify(client, userIds, opts, what) {
  try {
    const notifications = require("../../notification/notification.service");
    await notifications.notifyMany(client, userIds, opts);
  } catch (err) {
    logger.warn({ err: err && err.message }, `hr sanction: ${what} could not be notified`);
  }
}

async function employeeUsers(client, employeeId) {
  const { rows } = await client.query(
    "SELECT user_id FROM app_user WHERE employee_id = $1 AND status = 'ACTIVE'",
    [employeeId],
  );
  return rows.map((r) => r.user_id);
}

/** Everyone who can approve: MOD-71 `approve` holders and the CEO role. */
async function approvers(client) {
  // Identity data is in the live schema in TEST too (identity-schema.js): the
  // sandbox copies of these tables are empty, so TEST told nobody.
  const { identityPrefix } = require("../../../shared/db/identity-schema");
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT DISTINCT u.user_id
       FROM ${id}app_user u
       JOIN ${id}user_role ur ON ur.user_id = u.user_id
       JOIN ${id}role r       ON r.role_id  = ur.role_id
       LEFT JOIN ${id}permission p ON p.role_id = r.role_id AND p.module_key = $1
      WHERE u.status = 'ACTIVE' AND (r.code = 'CEO' OR p.can_approve = true)`,
    [events.MODULE],
  );
  return rows.map((r) => r.user_id);
}

const tellEmployee = async (client, row) => notify(client, await employeeUsers(client, row.employee_id), {
  eventTypeKey: events.CREATED,
  title: `A ${TYPE_WORD[row.type] || "sanction"} was recorded on your file`,
  body: row.reason,
  entityRef: ref(row.hr_sanction_id),
  url: MY_DISCIPLINE,
}, "the employee");

/* ── Reads ─────────────────────────────────────────────────────────────── */

/** The employee's own record: only what has taken effect. */
async function mine(client, employeeId) {
  if (!employeeId) return [];
  return repo.list(client, { employee_id: employeeId, visibleToEmployee: true, limit: 200 });
}

/* ── Writes ────────────────────────────────────────────────────────────── */

async function create(client, { data, actor }) {
  return atomically(client, async () => {
    const actorId = await resolveActorId(client, actor && actor.user_id);
    let query = null;
    if (data.hr_query_id) {
      query = await queryRepo.lockForDecision(client, data.hr_query_id);
      if (!query) throw new AppError("NOT_FOUND", "The query this sanction follows was not found", 404);
      if (String(query.employee_id) !== String(data.employee_id)) {
        throw new AppError("QUERY_EMPLOYEE_MISMATCH", "This query was raised to a different employee", 422);
      }
      if (await repo.liveForQuery(client, query.hr_query_id)) {
        throw new AppError("QUERY_ALREADY_SANCTIONED", "A sanction already follows this query", 409);
      }
    }

    const waits = hrDiscipline.isSeriousSanction(data.type) && !canApprove(actor);
    const selfApproved = hrDiscipline.isSeriousSanction(data.type) && !waits;
    const row = await base.create(client, {
      data: {
        ...data,
        status: waits ? "PENDING_APPROVAL" : "ACTIVE",
        query_unanswered: !!query && !query.response,
        issued_by: actorId,
        ...(selfApproved ? { approved_by: actorId, approved_at: new Date().toISOString() } : {}),
      },
      actor,
    });

    if (query) await queryRepo.close(client, query.hr_query_id, { closedBy: actorId });

    if (waits) {
      await emitEvent(client, { eventTypeKey: events.APPROVAL_REQUESTED, moduleKey: events.MODULE, entityRef: ref(row.hr_sanction_id), actorUserId: actor && actor.user_id });
      // On the Approvals list and in Awaiting Me until it is decided; the
      // approvers are told just below, in this module's words.
      await decisions.open(client, {
        entityRef: ref(row.hr_sanction_id), moduleKey: events.MODULE, label: "Sanction approval",
        requestedBy: (actor && actor.user_id) || null, notify: false,
      });
      const { rows } = await client.query("SELECT full_name FROM employee WHERE employee_id = $1", [row.employee_id]);
      const who = (rows[0] && rows[0].full_name) || "An employee";
      await notify(client, (await approvers(client)).filter((u) => u !== (actor && actor.user_id)), {
        eventTypeKey: events.APPROVAL_REQUESTED,
        category: "approvals",
        priority: "HIGH",
        title: `A ${TYPE_WORD[row.type]} for ${who} needs your approval`,
        body: row.reason,
        entityRef: ref(row.hr_sanction_id),
        url: `/hr/discipline?sanction=${row.hr_sanction_id}`,
        ...approvalDelivery(client, ref(row.hr_sanction_id)),
      }, "the approvers");
    } else {
      await tellEmployee(client, row);
    }
    return row;
  });
}

/** Approve or decline a waiting Suspension or Dismissal. */
async function decide(client, { id, approve, note = null, actor }) {
  return atomically(client, async () => {
    const row = await repo.decide(client, id, {
      approve, decidedBy: await resolveActorId(client, actor && actor.user_id), note: note || null,
    });
    if (!row) throw new AppError("SANCTION_NOT_PENDING", "This sanction is not waiting for approval", 409);
    // Declined: the query it followed is open again, so HR can decide again.
    if (!approve && row.hr_query_id) await queryRepo.reopen(client, row.hr_query_id);

    const key = approve ? events.APPROVED : events.REJECTED;
    await emitEvent(client, { eventTypeKey: key, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor && actor.user_id });
    // Off the Approvals list; the issuer is told just below.
    await decisions.settle(client, ref(id), { approved: approve === true, actor, note, notifyRequester: false });
    await audit(client, { actorUserId: actor && actor.user_id, action: key, moduleKey: events.MODULE, entityRef: ref(id), after: row });

    if (approve) await tellEmployee(client, row);
    if (row.issued_by && row.issued_by !== (actor && actor.user_id)) {
      await notify(client, [row.issued_by], {
        eventTypeKey: key,
        category: "approvals",
        title: approve ? `The ${TYPE_WORD[row.type]} you recorded was approved` : `The ${TYPE_WORD[row.type]} you recorded was declined`,
        body: note || row.reason,
        entityRef: ref(id),
        url: `/hr/discipline?sanction=${id}`,
        ...approvalDelivery(client, ref(id)),
      }, "the issuer");
    }
    return row;
  });
}

async function lift(client, { id, actor }) {
  return atomically(client, async () => {
    const row = await repo.lift(client, id);
    if (!row) throw new AppError("NOT_FOUND", "Sanction not found or already lifted", 404);
    await emitEvent(client, { eventTypeKey: events.LIFTED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id });
    await audit(client, { actorUserId: actor.user_id, action: events.LIFTED, moduleKey: events.MODULE, entityRef: ref(id), after: row });
    return row;
  });
}

module.exports = {
  ...base,
  get: (client, id) => repo.get(client, id),
  create,
  mine,
  approve: (client, { id, note, actor }) => decide(client, { id, approve: true, note, actor }),
  reject: (client, { id, note, actor }) => decide(client, { id, approve: false, note, actor }),
  lift,
  canApprove,
};
