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
 *
 * And of 22 December 2026:
 *
 *   · while the employee can still answer, a sanction says why it cannot wait
 *     (`early_reason`): their query promised them until the deadline;
 *   · a warning Praxis prepared (hr_sanction.prepared) is issued or dropped here;
 *   · a suspension ends by itself after its last day (`endSuspensions`), and the
 *     days it covers read Suspended in Attendance;
 *   · nobody decides their own case, the CEO excepted (hr_discipline.own).
 */
const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { hrDiscipline } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const repo = require("./hr_sanction.repo");
const queryRepo = require("../hr_query/hr_query.repo");
const prepared = require("./hr_sanction.prepared");
const { assertNotOwnCase } = require("../hr_discipline/hr_discipline.own");
const reconcile = require("../attendance/attendance.reconcile");
const { resettleDays } = require("../attendance/attendance.resettle");
const { localDate, wallClock } = require("../attendance/attendance.rules");
const { dayFirst } = require("../attendance/attendance.text");
const { isoOf } = require("../leave_allowance/leave.rules");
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
const TYPE_WORD_FR = {
  WARNING: "avertissement", REPRIMAND: "blâme", SUSPENSION: "suspension",
  DEMOTION: "rétrogradation", DISMISSAL: "licenciement", FINE: "amende",
};

/** "Avertissement": the sanction's kind, to open a line. */
const typeFr = (row) => {
  const w = TYPE_WORD_FR[row.type] || "sanction";
  return w.charAt(0).toUpperCase() + w.slice(1);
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

const tellEmployee = async (client, row, { event = events.CREATED, title = null, body = row.reason, fr = null } = {}) =>
  notify(client, await employeeUsers(client, row.employee_id), {
    eventTypeKey: event,
    title: title || `A ${TYPE_WORD[row.type] || "sanction"} was recorded on your file`,
    body,
    fr: fr || { title: `Une décision est ajoutée à votre dossier\u00a0: ${TYPE_WORD_FR[row.type] || "sanction"}`, body: row.reason },
    entityRef: ref(row.hr_sanction_id),
    url: MY_DISCIPLINE,
  }, "the employee");

/* ── Reads ─────────────────────────────────────────────────────────────── */

/** One sanction, with the lateness queries a prepared warning answers for. */
async function get(client, id) {
  const row = await repo.get(client, id);
  return row ? { ...row, basis: await prepared.basisOf(client, row) } : null;
}

/** The employee's own record: only what has taken effect. */
async function mine(client, employeeId) {
  if (!employeeId) return [];
  return repo.list(client, { employee_id: employeeId, visibleToEmployee: true, limit: 200 });
}

/* ── Writes ────────────────────────────────────────────────────────────── */

const localToday = async (client) => localDate(new Date(), await reconcile.timezoneOf(client));

/** "24/12/2026 at 17:00", on the company's own clock. */
function momentIn(at, timeZone) {
  const p = (n) => String(n).padStart(2, "0");
  const { minutes } = wallClock(at, timeZone);
  return `${dayFirst(localDate(at, timeZone))} at ${p(Math.floor(minutes / 60))}:${p(minutes % 60)}`;
}

/**
 * The employee still has time to answer one of these queries (TIM-14). A
 * sanction can still be taken, but it has to say why it could not wait.
 */
async function assertMayDecideNow(client, queries, earlyReason) {
  const open = prepared.lastAnswerable(queries.filter(Boolean));
  if (!open || (earlyReason && earlyReason.trim().length >= 3)) return open;
  const until = momentIn(open.due_at, await reconcile.timezoneOf(client));
  throw new AppError(
    "ANSWER_STILL_POSSIBLE",
    `The employee can still answer until ${until}. Wait for the answer or the deadline, or say why this cannot wait.`,
    422, { early_reason: ["Say why this cannot wait for the answer."] },
  );
}

/** A suspension covers days: the ones already past are settled again. */
async function settleSuspension(client, row, { from = null, to = null, actor } = {}) {
  if (row.type !== "SUSPENSION") return;
  await resettleDays(client, { employeeId: row.employee_id, from: from || row.effective_date, to: to || row.end_date, actor });
}

/** What follows a sanction the moment it is recorded: the approver or the
 *  employee is told, and a suspension reaches the days it covers. */
async function announceDecision(client, row, { waits, actor }) {
  if (!waits) {
    await settleSuspension(client, row, { actor });
    return tellEmployee(client, row);
  }
  await emitEvent(client, { eventTypeKey: events.APPROVAL_REQUESTED, moduleKey: events.MODULE, entityRef: ref(row.hr_sanction_id), actorUserId: actor && actor.user_id });
  // On the Approvals list and in Awaiting Me until it is decided; the
  // approvers are told just below, in this module's words.
  await decisions.open(client, {
    entityRef: ref(row.hr_sanction_id), moduleKey: events.MODULE, label: "Sanction approval",
    requestedBy: (actor && actor.user_id) || null, notify: false,
  });
  const { rows } = await client.query("SELECT full_name FROM employee WHERE employee_id = $1", [row.employee_id]);
  const who = (rows[0] && rows[0].full_name) || "An employee";
  return notify(client, (await approvers(client)).filter((u) => u !== (actor && actor.user_id)), {
    eventTypeKey: events.APPROVAL_REQUESTED,
    category: "approvals",
    priority: "HIGH",
    title: `A ${TYPE_WORD[row.type]} for ${who} needs your approval`,
    body: row.reason,
    fr: { body: `${typeFr(row)}. ${row.reason || ""}`.trim() },
    about: { person: rows[0] && rows[0].full_name },
    entityRef: ref(row.hr_sanction_id),
    url: `/hr/discipline?sanction=${row.hr_sanction_id}`,
    ...approvalDelivery(client, ref(row.hr_sanction_id)),
  }, "the approvers");
}

/** Who approved a serious sanction the issuer could decide alone. */
const selfApproval = (type, waits, actorId) =>
  hrDiscipline.isSeriousSanction(type) && !waits ? { approved_by: actorId, approved_at: new Date().toISOString() } : {};

async function create(client, { data, actor }) {
  return atomically(client, async () => {
    const actorId = await resolveActorId(client, actor && actor.user_id);
    await assertNotOwnCase(client, { employeeId: data.employee_id, actor, entityRef: `employee:${data.employee_id}`, what: "sanction" });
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
    const early = await assertMayDecideNow(client, [query], data.early_reason);

    const waits = hrDiscipline.isSeriousSanction(data.type) && !canApprove(actor);
    const row = await base.create(client, {
      data: {
        ...data,
        status: waits ? "PENDING_APPROVAL" : "ACTIVE",
        early_reason: early ? data.early_reason : null,
        query_unanswered: !!query && !query.response,
        issued_by: actorId,
        ...selfApproval(data.type, waits, actorId),
      },
      actor,
    });

    if (query) await queryRepo.close(client, query.hr_query_id, { closedBy: actorId });
    await announceDecision(client, row, { waits, actor });
    return row;
  });
}

/** Written on the queries a warning answers for, and what finds them again if
 *  the approver declines it. */
const basisNote = (id) => `Closed by the sanction that followed these queries (${String(id).slice(0, 8)}).`;

/** The warning Praxis prepared, held for this decision by somebody else. */
async function lockPrepared(client, id, actor) {
  const row = await repo.lock(client, id);
  if (!row) throw new AppError("NOT_FOUND", "Sanction not found", 404);
  if (row.status !== "PROPOSED") throw new AppError("SANCTION_NOT_PREPARED", "This warning has already been issued or dropped.", 409);
  await assertNotOwnCase(client, { employeeId: row.employee_id, actor, entityRef: ref(id), what: "prepared warning" });
  return row;
}

/**
 * HR issues a warning Praxis prepared, as it is or as another sanction (TIM-40).
 * From here it is a sanction like any other: a serious one waits for the CEO,
 * and the queries it answers for are closed with it.
 */
async function issue(client, { id, data = {}, actor }) {
  return atomically(client, async () => {
    const before = await lockPrepared(client, id, actor);
    const basis = await prepared.basisOf(client, before);
    const early = await assertMayDecideNow(client, basis, data.early_reason);
    const actorId = await resolveActorId(client, actor && actor.user_id);
    const type = data.type || before.type;
    const waits = hrDiscipline.isSeriousSanction(type) && !canApprove(actor);
    const row = await repo.issue(client, id, {
      type,
      reason: data.reason || before.reason,
      effective_date: data.effective_date || await localToday(client),
      end_date: data.end_date || null,
      early_reason: early ? data.early_reason : null,
      query_unanswered: basis.some((q) => !q.response),
      status: waits ? "PENDING_APPROVAL" : "ACTIVE",
      issued_by: actorId,
      ...selfApproval(type, waits, actorId),
    });
    await queryRepo.closeMany(client, before.basis_query_ids || [], { closedBy: actorId, note: basisNote(id) });
    await emitEvent(client, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor && actor.user_id });
    await audit(client, { actorUserId: actor && actor.user_id, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
    await announceDecision(client, row, { waits, actor });
    return row;
  });
}

/** HR decides against it. Kept, with the reason; the employee never knew. */
async function drop(client, { id, note, actor }) {
  return atomically(client, async () => {
    const before = await lockPrepared(client, id, actor);
    const row = await repo.drop(client, id, { decidedBy: await resolveActorId(client, actor && actor.user_id), note });
    await emitEvent(client, { eventTypeKey: events.DROPPED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor && actor.user_id });
    await audit(client, { actorUserId: actor && actor.user_id, action: events.DROPPED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
    return row;
  });
}

/** Refuse a decision on one's own sanction, whatever the decision (TIM-15). */
async function assertNotOwnSanction(client, id, actor) {
  const row = await repo.lock(client, id);
  if (row) await assertNotOwnCase(client, { employeeId: row.employee_id, actor, entityRef: ref(id), what: "sanction" });
  return row;
}

/** Approve or decline a waiting Suspension or Dismissal. */
async function decide(client, { id, approve, note = null, actor }) {
  return atomically(client, async () => {
    await assertNotOwnSanction(client, id, actor);
    const row = await repo.decide(client, id, {
      approve, decidedBy: await resolveActorId(client, actor && actor.user_id), note: note || null,
    });
    if (!row) throw new AppError("SANCTION_NOT_PENDING", "This sanction is not waiting for approval", 409);
    // Declined: the query it followed is open again, so HR can decide again.
    if (!approve && row.hr_query_id) await queryRepo.reopen(client, row.hr_query_id);
    // The same for a warning Praxis prepared and HR made more serious: its
    // queries open again and the warning is prepared afresh.
    if (!approve && Array.isArray(row.basis_query_ids) && row.basis_query_ids.length) {
      await queryRepo.reopenMany(client, row.basis_query_ids, { note: basisNote(id) });
      await prepared.prepareWarning(client, { employeeId: row.employee_id });
    }

    const key = approve ? events.APPROVED : events.REJECTED;
    await emitEvent(client, { eventTypeKey: key, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor && actor.user_id });
    // Off the Approvals list; the issuer is told just below.
    await decisions.settle(client, ref(id), { approved: approve === true, actor, note, notifyRequester: false });
    await audit(client, { actorUserId: actor && actor.user_id, action: key, moduleKey: events.MODULE, entityRef: ref(id), after: row });

    if (approve) {
      await settleSuspension(client, row, { actor });
      await tellEmployee(client, row);
    }
    if (row.issued_by && row.issued_by !== (actor && actor.user_id)) {
      await notify(client, [row.issued_by], {
        eventTypeKey: key,
        category: "approvals",
        title: approve ? `The ${TYPE_WORD[row.type]} you recorded was approved` : `The ${TYPE_WORD[row.type]} you recorded was declined`,
        body: note || row.reason,
        fr: { body: `${typeFr(row)}. ${note || row.reason || ""}`.trim() },
        entityRef: ref(id),
        url: `/hr/discipline?sanction=${id}`,
        ...approvalDelivery(client, ref(id)),
      }, "the issuer");
    }
    return row;
  });
}

/** The dates of a suspension may change: the days it gains and the days it
 *  loses are both settled again. */
async function update(client, { id, patch, actor }) {
  return atomically(client, async () => {
    const before = await assertNotOwnSanction(client, id, actor);
    const row = await base.update(client, { id, patch, actor });
    if (row && before && row.status !== "PENDING_APPROVAL") {
      const early = (a, b) => (!b || String(isoOf(a)) < String(isoOf(b)) ? a : b);
      const late = (a, b) => (!b || String(isoOf(a)) > String(isoOf(b)) ? a : b);
      await settleSuspension(client, row, {
        from: early(row.effective_date, before.effective_date), to: late(row.end_date, before.end_date), actor,
      });
    }
    return row;
  });
}

async function archive(client, { id, actor }) {
  await assertNotOwnSanction(client, id, actor);
  return base.archive(client, { id, actor });
}

/** End a sanction early. It ends today, whatever its last day was going to be,
 *  and the employee is told, as they were when it was recorded (TIM-29). */
async function lift(client, { id, actor }) {
  return atomically(client, async () => {
    await assertNotOwnSanction(client, id, actor);
    const row = await repo.lift(client, id, await localToday(client));
    if (!row) throw new AppError("NOT_FOUND", "Sanction not found or already lifted", 404);
    await emitEvent(client, { eventTypeKey: events.LIFTED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id });
    await audit(client, { actorUserId: actor.user_id, action: events.LIFTED, moduleKey: events.MODULE, entityRef: ref(id), after: row });
    await tellEmployee(client, row, {
      event: events.LIFTED,
      title: `Your ${TYPE_WORD[row.type] || "sanction"} was lifted`,
      body: `It ended on ${dayFirst(row.end_date)}. It stays on your file as lifted.`,
      fr: {
        title: `Une décision de votre dossier est levée\u00a0: ${TYPE_WORD_FR[row.type] || "sanction"}`,
        body: `Elle a pris fin le ${dayFirst(row.end_date)}. Elle reste dans votre dossier, marquée comme levée.`,
      },
    });
    return row;
  });
}

/**
 * Every morning: a suspension whose last day was yesterday or before is over
 * (TIM-16). It used to read In Effect until somebody remembered to lift it.
 */
async function endSuspensions(client) {
  const over = await repo.endSuspensions(client, await localToday(client));
  for (const row of over) {
    await emitEvent(client, { eventTypeKey: events.ENDED, moduleKey: events.MODULE, entityRef: ref(row.hr_sanction_id), actorUserId: null });
    await audit(client, { actorUserId: null, action: events.ENDED, moduleKey: events.MODULE, entityRef: ref(row.hr_sanction_id), after: row });
    await tellEmployee(client, row, {
      event: events.ENDED, title: "Your suspension has ended",
      body: `Its last day was ${dayFirst(row.end_date)}. You are expected back at work.`,
      fr: { title: "Votre suspension est terminée", body: `Son dernier jour était le ${dayFirst(row.end_date)}. Vous reprenez le travail.` },
    });
  }
  return over.length;
}

module.exports = {
  ...base,
  get,
  create,
  update,
  archive,
  issue,
  drop,
  endSuspensions,
  mine,
  approve: (client, { id, note, actor }) => decide(client, { id, approve: true, note, actor }),
  reject: (client, { id, note, actor }) => decide(client, { id, approve: false, note, actor }),
  lift,
  canApprove,
};
