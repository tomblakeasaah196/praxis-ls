/**
 * Approval-flow notifications — the first real domain events wired through the
 * canonical notification producer (notification.service.notify).
 *
 *   onTaskOpened → tells the eligible approvers (active holders of the step's
 *                  role) that something awaits their approval. Fires when a chain
 *                  opens (executor.start) and when it advances a step (executor.act).
 *   onOutcome    → tells the original requester their item was approved/rejected.
 *
 * Category is "approvals", so it honours each recipient's per-channel preference
 * (in-app by default; email if they opted in). EVERYTHING here is best-effort:
 * a notification failure must never break approval creation/decisioning, so the
 * whole body is wrapped and errors are swallowed (logged). Runs on the acting
 * transaction's client — in-app writes are atomic with the approval change.
 */
"use strict";

const { logger } = require("../../config/logger");
const recordLabel = require("../../shared/notifications/record-label");

/** "invoice:9f8c…" → "invoice 9f8c" (type + short id). */
function shortEntity(entityRef) {
  const [type, id] = String(entityRef || "").split(":");
  if (!type) return "an item";
  const label = type.replace(/_/g, " ");
  const shortId = id && id.length > 8 ? id.slice(0, 8) : id;
  return shortId ? `${label} ${shortId}` : label;
}
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function fmtAmount(x) {
  const n = Number(x);
  if (!Number.isFinite(n) || n <= 0) return null;
  return `${new Intl.NumberFormat("en-US").format(n)} XAF`;
}

/**
 * What a person can act on, for the records where a short id is not enough.
 * A LEAVE request says who and when (meeting 03/12/2026, B-07): "Leave
 * allowance 1a2b3c4d is awaiting your approval" told HR nothing. Null for
 * everything else, and on any failure: the generic line still goes out.
 */
async function describeEntity(client, entityRef) {
  try {
    const [type, id] = String(entityRef || "").split(":");
    if (type !== "leave_allowance" || !id || !client || typeof client.query !== "function") return null;
    const { rows } = await client.query(
      `SELECT lr.kind, lr.days, lr.starts_on, lr.ends_on, e.full_name, lt.name AS type_name
         FROM leave_request lr
         LEFT JOIN employee e ON e.employee_id = lr.employee_id
         LEFT JOIN leave_type lt ON lt.leave_type_id = lr.leave_type_id
        WHERE lr.leave_request_id = $1`,
      [id],
    );
    const r = rows && rows[0];
    if (!r || r.kind !== "leave") return null;
    const { describe } = require("../../modules/hr/leave_allowance/leave-request-notify");
    return describe({ employeeName: r.full_name, days: r.days, typeName: r.type_name, startsOn: r.starts_on, endsOn: r.ends_on });
  } catch {
    /* @silent:storage the description is an enrichment; the generic line still goes out. */
    return null;
  }
}

/** Notify the approvers for a freshly-opened step. `excludeUserId` drops the
 *  person who just triggered/advanced it (no "approve your own action" noise).
 *  `userId` is a step assigned to one person (a line manager, WF-01): only they
 *  are told. */
async function onTaskOpened(client, { entityRef, roleId, userId = null, amountXaf = null, excludeUserId = null }) {
  try {
    if (!roleId && !userId) return 0;
    const repo = require("../../modules/notification/notification.repo");
    const service = require("../../modules/notification/notification.service");
    const recipients = userId ? [userId] : await repo.roleRecipients(client, roleId);
    const amt = fmtAmount(amountXaf);
    const described = await describeEntity(client, entityRef);
    // The record by its reference and name ("Quotation QT-2026-0042, Acme"), and
    // by type and short id only when it cannot be read (record-label.js).
    const resolved = described ? null : await recordLabel.resolve(client, entityRef);
    const what = resolved ? `${resolved.noun} ${recordLabel.describe(resolved)}` : cap(shortEntity(entityRef));
    // A colon, never a dash (CLAUDE.md rule six): the bell is copy a tenant reads.
    const body = described
      ? `${described} It is awaiting your approval.`
      : `${what} is awaiting your approval${amt ? `: ${amt}` : ""}.`;
    let sent = 0;
    for (const recipient of recipients) {
      if (excludeUserId && recipient === excludeUserId) continue;
      await service.notify(client, {
        userId: recipient,
        eventTypeKey: "approval.pending",
        title: "Approval needed",
        body,
        entityRef,
        category: "approvals",
        priority: "NORMAL",
      });
      sent += 1;
    }
    return sent;
  } catch (err) {
    logger.error({ err, entityRef }, "[notify-approvals] onTaskOpened failed");
    return 0;
  }
}

/** Notify the original requester of the final decision, with the reason when
 *  it was rejected (a rejection always carries one since 15120). */
async function onOutcome(client, { entityRef, approved, actorUserId = null, note = null }) {
  try {
    const repo = require("../../modules/notification/notification.repo");
    const service = require("../../modules/notification/notification.service");
    const requester = await repo.requesterFor(client, entityRef);
    if (!requester || requester === actorUserId) return 0; // don't ping the actor about their own decision
    const resolved = await recordLabel.resolve(client, entityRef);
    const what = resolved ? `${resolved.noun.toLowerCase()} ${resolved.label}` : shortEntity(entityRef);
    await service.notify(client, {
      userId: requester,
      eventTypeKey: approved ? "approval.approved" : "approval.rejected",
      title: approved ? "Approved" : "Not approved",
      body: approved || !note
        ? `Your ${what} was ${approved ? "approved" : "rejected"}.`
        : `Your ${what} was rejected. Reason: ${String(note).trim()}`,
      entityRef,
      category: "approvals",
      priority: approved ? "NORMAL" : "HIGH",
    });
    return 1;
  } catch (err) {
    logger.error({ err, entityRef }, "[notify-approvals] onOutcome failed");
    return 0;
  }
}

module.exports = { onTaskOpened, onOutcome };
