/**
 * Decisions a module takes on its own screen, on the Approvals list too.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 *
 * The owner's rule of 10/12/2026: "Every approval must appear on the approval
 * list. EVERY." The list (and My Workspace's Awaiting Me, which reads the same
 * table) showed only what an approval CHAIN opened. A salary advance request, a
 * client's change of bank account, a held attendance punch, a portal payment
 * proof: each waited on somebody's decision, on that module's own screen, and
 * none of them was on the list. Several told nobody they were waiting.
 *
 * So each of those now opens an `approval_task` with no workflow behind it:
 *
 *   open()    when the record starts waiting. The task carries the module and
 *             the grant that decides it, so the list shows it to exactly the
 *             people the decision route would let through, and those people
 *             are told, by the same solid push as a chain's approvers.
 *   settle()  when the module's own route decides it. The task closes as
 *             APPROVED or REJECTED and the requester is told the outcome
 *             (unless the module already tells them in its own words).
 *   cancel()  when the record stops waiting without a decision (withdrawn).
 *
 * The decision itself stays where it is. The list row opens the record (owner,
 * 10/12/2026), because those screens carry what the decision needs (an advance's
 * signature, a punch's photo, a proof's scan) and their own rules. `act` in the
 * executor refuses a task with no workflow, with a message saying so.
 *
 * Everything here is best-effort in the same way notify-approvals is NOT: open
 * and settle write in the caller's transaction, so the task is atomic with the
 * change it describes. Only the notifications are swallowed on failure.
 */
"use strict";

const { logger } = require("../../config/logger");
const { insertOne } = require("../../shared/db/query-helpers");
const { entityRoute } = require("@praxis/shared");

/** The grant spelled the way permission rows and requirePermission spell it. */
const ACTIONS = new Set(["approve", "edit", "validate", "create", "disburse"]);

/** A user id that exists in the schema being written to, or null. The task's
 *  user columns reference app_user, which in TEST is the sandbox mirror. */
async function knownUser(client, userId) {
  if (!userId) return null;
  try {
    const { rows } = await client.query("SELECT user_id FROM app_user WHERE user_id = $1", [userId]);
    return rows && rows[0] ? rows[0].user_id : null;
  } catch {
    /* @silent:expected a client with no app_user reads the id as unknown. */
    return null;
  }
}

/** The record's own screen, where the decision is made. */
function recordUrl(entityRef, taskId, explicit = null) {
  const url = explicit || entityRoute.urlFor(entityRef);
  return url || (taskId ? `/approvals?focus=${taskId}` : "/approvals");
}

/**
 * The record now waits on a decision. Opens (once) the task that puts it on
 * the Approvals list and in Awaiting Me, and tells the people who decide it.
 *
 * @param {object} client     tenant client, in the caller's transaction
 * @param {object} o
 * @param {string} o.entityRef      "salary_advance_request:<uuid>"
 * @param {string} o.moduleKey      the module whose grant decides it ("MOD-17")
 * @param {string} [o.action]       that grant: approve (default), edit, validate
 * @param {string} o.label          what is being decided ("Salary advance request")
 * @param {string} [o.requestedBy]  who asked: told the outcome, never asked to decide
 * @param {string} [o.assignedUserId] one named person decides it (a costing's validator)
 * @param {Function} [o.askedOf] () => the people asked, when they are not every
 *                               holder of the grant (an unlock: unlock-deciders.js)
 * @param {number} [o.amountXaf]
 * @param {string} [o.url]         where Open goes, when the ref's type has no page
 * @param {boolean} [o.notify]      false when the module already tells the deciders
 * @returns the pending task (existing or new)
 */
async function open(client, {
  entityRef, moduleKey, action = "approve", label, requestedBy: givenRequester = null,
  assignedUserId = null, amountXaf = null, notify = true, url = null, askedOf = null,
}) {
  if (!entityRef) throw new Error("decisions.open needs an entityRef");
  if (!ACTIONS.has(action)) throw new Error(`decisions.open: unknown action ${action}`);
  // One pending task per record: a chain already deciding it, or this decision
  // opened before (a resubmission), is the one the list keeps showing.
  const dup = await client.query(
    "SELECT * FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING' ORDER BY created_at ASC LIMIT 1",
    [entityRef],
  );
  if (dup.rows.length) return dup.rows[0];

  const assigned = await knownUser(client, assignedUserId);
  // A later decision on the same record keeps the person who first asked
  // (a payroll run validated after it was approved): requesterFor says who.
  let requestedBy = givenRequester;
  if (!requestedBy) {
    requestedBy = await require("../../modules/notification/notification.repo").requesterFor(client, entityRef);
  }
  const task = await insertOne(client, "approval_task", {
    entity_ref: entityRef,
    module_key: moduleKey || null,
    decide_action: action === "approve" ? null : action,
    decision_label: label || null,
    requested_by: requestedBy || null,
    assigned_user_id: assigned,
    amount_xaf: amountXaf ?? null,
    open_url: url || null,
    status: "PENDING",
  });

  if (notify) {
    try {
      const repo = require("../../modules/notification/notification.repo");
      const recipients = assigned
        ? [assigned]
        : askedOf ? await askedOf() : await repo.recipientsWithPermission(client, moduleKey, action);
      await require("./notify-approvals").onTaskOpened(client, {
        entityRef, recipients, amountXaf, label,
        excludeUserId: requestedBy, taskId: task.approval_task_id,
        url: recordUrl(entityRef, task.approval_task_id, url),
      });
    } catch (err) {
      logger.error({ err, entityRef }, "[decisions] could not tell the deciders");
    }
  }
  return task;
}

/**
 * Who asked for the decision this record waits on, as its page and the Approvals
 * list say it: the waiting task, or the record's own history when the task names
 * nobody.
 */
async function askedBy(client, entityRef) {
  const { rows } = await client.query(
    "SELECT requested_by FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING' ORDER BY created_at DESC LIMIT 1",
    [entityRef],
  );
  return (rows[0] && rows[0].requested_by) || require("../../modules/notification/notification.repo").requesterFor(client, entityRef);
}

/**
 * The module's own route decided it. Closes the pending task(s) for the record
 * and tells the requester, with the reason when it was refused.
 *
 * @param {boolean} o.approved
 * @param {object}  [o.actor]           { user_id }
 * @param {string}  [o.note]            the reason, for a refusal
 * @param {boolean} [o.notifyRequester] false when the module already tells them
 * @returns how many tasks closed (0 when nothing was waiting)
 */
async function settle(client, entityRef, { approved, actor = {}, note = null, notifyRequester = true } = {}) {
  if (!entityRef) return 0;
  // Only the record's own decision. A chain's task is the executor's to close,
  // step by step; the pending guard keeps a module route from deciding while
  // one is open, and a chain that finished has none left PENDING.
  const by = await knownUser(client, actor && actor.user_id);
  const res = await client.query(
    "UPDATE approval_task SET status = $2, acted_by = $3, acted_at = now(), note = COALESCE($4, note) " +
      "WHERE entity_ref = $1 AND status = 'PENDING' AND workflow_id IS NULL RETURNING approval_task_id, open_url, requested_by",
    [entityRef, approved ? "APPROVED" : "REJECTED", by, note],
  );
  const closed = (res && res.rowCount) || 0;
  if (closed && notifyRequester) {
    const task = (res.rows && res.rows[0]) || {};
    await require("./notify-approvals").onOutcome(client, {
      entityRef, approved: approved === true, actorUserId: (actor && actor.user_id) || null, note, requestedBy: task.requested_by || null,
      // A record with no address of its own opens where it was decided.
      url: entityRoute.urlFor(entityRef) || task.open_url || null,
    });
  }
  return closed;
}

/**
 * Somebody asks for an approved paper to be opened again (a costing, a purchase
 * order): asked of the people of its approval chain first (unlock-deciders.js),
 * who can grant or refuse it from the record this opens.
 */
async function askToUnlock(client, { entityRef, requestedBy = null, amountXaf = null }) {
  const unlocks = require("./unlock-deciders");
  const { label, moduleKey } = unlocks.UNLOCKS[String(entityRef).split(":")[0]];
  return open(client, {
    entityRef, moduleKey, label, requestedBy, amountXaf,
    askedOf: () => unlocks.decidersOf(client, { entityRef, amountXaf, except: requestedBy }),
  });
}

/** The record stopped waiting without a decision. Its tasks close as CANCELLED. */
async function cancel(client, entityRef, note = "Closed because the request was withdrawn.") {
  return require("./executor").closeForEntity(client, entityRef, { note });
}

module.exports = { open, askToUnlock, askedBy, settle, cancel, recordUrl };
