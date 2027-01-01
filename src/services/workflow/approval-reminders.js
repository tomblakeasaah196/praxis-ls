/**
 * Approval reminders: 24 hours to the people who can decide, 48 hours to the
 * CEO (owner, 10/12/2026: "Remind at 24h, CEO at 48h").
 *
 * Each fires ONCE per approval. The task is claimed first, by stamping
 * `reminded_at` or `escalated_at` in the same statement that picks it
 * (15190), and only then is anybody told. Two sweeps racing for the same
 * tick cannot both claim a row, and a sweep that dies after the claim loses
 * a reminder rather than sending it twice: a reminder said twice teaches
 * people to ignore the third.
 *
 * Who is reminded is who the approval is waiting on, worked out the way it
 * was when the task opened:
 *   a person   the step was assigned to (a line manager, a costing validator);
 *   the holders of the step's role, for a chain;
 *   the holders of the grant that decides it, for a decision a module takes
 *   on its own screen (decisions.js: module_key and decide_action);
 *   the people of the paper's approval chain, for a request to unlock it
 *   (unlock-deciders.js).
 * The requester is never reminded of their own request.
 *
 * Bunched: somebody owed more than BUNCH reminders in one sweep gets one
 * notification naming the count and opening the list, not a phone that rings
 * twelve times. The first sweep after this ships meets every approval already
 * older than two days at once, and that is the case it is for.
 */
"use strict";

const { logger } = require("../../config/logger");

const REMIND_AFTER_HOURS = 24;
const ESCALATE_AFTER_HOURS = 48;
/** At most this many separate reminders to one person in one sweep. */
const BUNCH = 3;
/** Rows claimed per sweep; the rest wait for the next one. */
const CLAIM_LIMIT = 500;

const repo = () => require("../../modules/notification/notification.repo");
const notifyApprovals = () => require("./notify-approvals");

/** Claim the tasks due for one stage, stamping them in the same statement. */
async function claim(client, column, hours) {
  const { rows } = await client.query(
    `UPDATE approval_task t
        SET ${column} = now()
      WHERE t.approval_task_id IN (
              SELECT approval_task_id FROM approval_task
               WHERE status = 'PENDING' AND ${column} IS NULL
                 AND created_at <= now() - make_interval(hours => $1)
               ORDER BY created_at
               LIMIT $2
               FOR UPDATE SKIP LOCKED)
      RETURNING t.approval_task_id, t.entity_ref, t.workflow_id, t.assigned_role_id, t.assigned_user_id,
                t.module_key, t.decide_action, t.decision_label, t.requested_by, t.amount_xaf, t.open_url`,
    [hours, CLAIM_LIMIT],
  );
  return rows;
}

/** The people a pending task is waiting on. */
async function decidersOf(client, task) {
  if (task.assigned_user_id) return [task.assigned_user_id];
  if (task.assigned_role_id) return repo().roleRecipients(client, task.assigned_role_id);
  const unlocks = require("./unlock-deciders");
  if (unlocks.isUnlock(task)) {
    return unlocks.decidersOf(client, {
      entityRef: task.entity_ref, except: task.requested_by,
      amountXaf: task.amount_xaf === null || task.amount_xaf === undefined ? null : Number(task.amount_xaf),
    });
  }
  if (task.module_key) return repo().recipientsWithPermission(client, task.module_key, task.decide_action || "approve");
  return [];
}

/** Where a reminder opens: the queue row for a chain, the record otherwise. */
function urlOf(task) {
  if (task.workflow_id) return `/approvals?focus=${task.approval_task_id}`;
  return require("./decisions").recordUrl(task.entity_ref, task.approval_task_id, task.open_url);
}

async function ceoUsers(client) {
  const { identityPrefix } = require("../../shared/db/identity-schema");
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT DISTINCT u.user_id
       FROM ${id}app_user u
       JOIN ${id}user_role ur ON ur.user_id = u.user_id
       JOIN ${id}role r ON r.role_id = ur.role_id
      WHERE r.code = 'CEO' AND u.status = 'ACTIVE'`,
  );
  return rows.map((r) => r.user_id);
}

/** person → the tasks they are to hear about. */
function byPerson(pairs) {
  const out = new Map();
  for (const [userId, task] of pairs) {
    if (!userId) continue;
    if (task.requested_by && String(task.requested_by) === String(userId)) continue;
    const key = String(userId);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(task);
  }
  return out;
}

/**
 * One sweep for one tenant environment.
 * @returns {{ reminded: number, escalated: number, notified: number }}
 */
async function sweep(client) {
  const out = { reminded: 0, escalated: 0, notified: 0 };

  // 24 hours: the people who can decide.
  const due = await claim(client, "reminded_at", REMIND_AFTER_HOURS);
  out.reminded = due.length;
  if (due.length) {
    const pairs = [];
    for (const task of due) {
      let people = [];
      try {
        people = await decidersOf(client, task);
      } catch (err) {
        logger.error({ err, entityRef: task.entity_ref }, "[approval-reminders] could not work out who decides");
      }
      for (const p of people) pairs.push([p, task]);
    }
    for (const [userId, tasks] of byPerson(pairs)) {
      if (tasks.length > BUNCH) {
        out.notified += await notifyApprovals().onBunch(client, { userId, count: tasks.length, escalation: false });
        continue;
      }
      for (const task of tasks) {
        out.notified += await notifyApprovals().onTaskOpened(client, {
          entityRef: task.entity_ref, recipients: [userId], amountXaf: task.amount_xaf,
          label: task.workflow_id ? null : task.decision_label, taskId: task.approval_task_id,
          url: urlOf(task), reminder: true,
        });
      }
    }
  }

  // 48 hours: the CEO, who can decide anything (executor, APR-01).
  const late = await claim(client, "escalated_at", ESCALATE_AFTER_HOURS);
  out.escalated = late.length;
  if (late.length) {
    const ceos = await ceoUsers(client);
    const pairs = [];
    for (const task of late) for (const c of ceos) pairs.push([c, task]);
    for (const [userId, tasks] of byPerson(pairs)) {
      if (tasks.length > BUNCH) {
        out.notified += await notifyApprovals().onBunch(client, { userId, count: tasks.length, escalation: true });
        continue;
      }
      for (const task of tasks) {
        out.notified += await notifyApprovals().onOverdue(client, {
          userId, entityRef: task.entity_ref, label: task.workflow_id ? null : task.decision_label,
          url: urlOf(task), roleId: task.assigned_role_id, assignedUserId: task.assigned_user_id,
        });
      }
    }
  }
  return out;
}

module.exports = { sweep, decidersOf, urlOf, byPerson, REMIND_AFTER_HOURS, ESCALATE_AFTER_HOURS, BUNCH };
