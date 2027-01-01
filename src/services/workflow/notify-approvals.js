/**
 * Approval-flow notifications — the first real domain events wired through the
 * canonical notification producer (notification.service.notify).
 *
 *   onTaskOpened → tells the eligible approvers (active holders of the step's
 *                  role) that something awaits their approval. Fires when a chain
 *                  opens (executor.start) and when it advances a step (executor.act).
 *   onOutcome    → tells whoever asked for it that it was approved/rejected.
 *   onReopened   → tells whoever approved it, and whoever works from it, that it
 *                  was unlocked to be changed.
 *
 * Category is "approvals", so it honours each recipient's per-channel preference
 * (in-app and email by default since 23/12/2026: somebody is waiting). EVERYTHING here is best-effort:
 * a notification failure must never break approval creation/decisioning, so the
 * whole body is wrapped and errors are swallowed (logged). Runs on the acting
 * transaction's client — in-app writes are atomic with the approval change.
 */
"use strict";

const { logger } = require("../../config/logger");
const recordLabel = require("../../shared/notifications/record-label");
const { workingFrom } = require("../../shared/notifications/paper-people");
const { moneyText } = require("../../shared/text/figures");
const { acrossTheWall } = require("../../shared/db/viewer");

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** "Quotation QT-2026-0042, Acme", and only what it is when it cannot be read: never its id (APP-55). */
const whole = (resolved, entityRef) => {
  if (resolved) return `${resolved.noun} ${recordLabel.describe(resolved)}`;
  const kind = recordLabel.fallbackRef(entityRef);
  const noun = recordLabel.nounOf(entityRef);
  // "An invoice is awaiting your approval", where there is not even a number.
  return !/\d/.test(kind) && noun ? cap(noun.a[0]) : kind || "A request";
};
/** The same after "Your": "quotation QT-2026-0042". */
const yours = (resolved, entityRef) => {
  const said = resolved ? `${resolved.noun} ${resolved.label}` : recordLabel.fallbackRef(entityRef) || "request";
  return said.charAt(0).toLowerCase() + said.slice(1);
};

/**
 * What is decided, then the record: "Costing unlock request: SLS-CST-2026-0004,
 * Acme". A record that says what is decided ("Cash count CC-2026-0001", a change
 * and its summary) is said once, and so is a decision on one that cannot be read.
 */
function subjectOf(label, resolved, entityRef) {
  const what = whole(resolved, entityRef);
  if (!label || what.includes(label)) return what;
  if (!resolved) return /\d/.test(what) ? `${label}: ${what}` : label;
  return `${label}: ${recordLabel.named(resolved)}`;
}

/**
 * How an approval notification travels, the same for every one of them.
 *
 *   urgency "high"   FCM and APNs may hold a "normal" push until a dozing phone
 *                    next wakes on its own, which is tens of minutes. A request
 *                    waiting on a decision is the case "high" exists for.
 *   tag + renotify   one banner per record: the next step, or the outcome,
 *                    replaces the last one and still alerts, so a phone does
 *                    not stack "Approval needed" for something already decided.
 *   emailFallback    push reached no device (none registered, all lapsed): the
 *                    email goes anyway. A person who never turned push on still
 *                    hears about the decision they are waiting on.
 *   confirmCommitted the push leaves only once the approval it announces is
 *                    saved: it is queued from inside the acting transaction,
 *                    and a rolled-back decision must not ring a phone.
 *   ctx.env          the worker opens the schema the approval lives in, so a
 *                    TEST approval is confirmed against TEST, and stays in the
 *                    TEST bell: nothing from TEST pushes or emails anyone
 *                    (meeting 6, PR 4; push.service and email.service).
 */
function delivery(client, entityRef) {
  const env = client && client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live";
  return {
    urgency: "high",
    pushTag: `approval:${entityRef}`,
    renotify: true,
    emailFallback: true,
    confirmCommitted: true,
    ctx: { env },
  };
}

/** As every record writes it: whole francs, "89,438 XAF" (CST-12). Null for nothing to say. */
const fmtAmount = (x) => (Number(x) > 0 ? moneyText(x) : null);

/**
 * What a person can act on, for the records where a name is not enough.
 * A LEAVE request says who and when (meeting 03/12/2026, B-07). Null for
 * everything else, and on any failure: the generic line still goes out.
 */
async function describeEntity(client, entityRef) {
  try {
    const [type, id] = String(entityRef || "").split(":");
    if (type !== "leave_allowance" || !id || !client || typeof client.query !== "function") return null;
    const { rows } = await client.query(
      `SELECT lr.kind, lr.days, lr.starts_on, lr.ends_on, e.full_name, lt.name AS type_name
         FROM leave_request lr
         LEFT JOIN staff_seen e ON e.employee_id = lr.employee_id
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
 *  are told.
 *
 *  A decision a module takes on its own screen (decisions.js) passes its own
 *  `recipients` (the holders of the grant that decides it), a `label` naming
 *  what is being decided, and a `url` to the record, where its buttons are.
 *  `reminder` is the 24-hour nudge (approval-reminders.js): same people, same
 *  link, worded as a reminder. */
async function onTaskOpened(client, {
  entityRef, roleId = null, userId = null, amountXaf = null, excludeUserId = null, taskId = null,
  recipients: given = null, label = null, url = null, reminder = false,
}) {
  try {
    if (!roleId && !userId && !(Array.isArray(given) && given.length)) return 0;
    const repo = require("../../modules/notification/notification.repo");
    const service = require("../../modules/notification/notification.service");
    const recipients = userId ? [userId] : Array.isArray(given) && given.length ? given : await repo.roleRecipients(client, roleId);
    const amt = fmtAmount(amountXaf);
    const described = await describeEntity(client, entityRef);
    const resolved = described ? null : await recordLabel.resolve(client, entityRef);
    // A colon, never a dash (CLAUDE.md rule six): the bell is copy a tenant reads.
    const waiting = reminder ? "is still awaiting your approval" : "is awaiting your approval";
    const subject = subjectOf(label, resolved, entityRef);
    const body = described
      ? `${described} It ${waiting}.`
      : `${subject} ${waiting}${amt && !subject.includes(amt) ? `: ${amt}` : ""}.`;
    let sent = 0;
    for (const recipient of new Set(recipients)) {
      if (!recipient || (excludeUserId && String(recipient) === String(excludeUserId))) continue;
      await service.notify(client, {
        userId: recipient,
        eventTypeKey: reminder ? "approval.reminder" : "approval.pending",
        title: reminder ? "Approval still waiting" : "Approval needed",
        body,
        entityRef,
        // Straight to the decision: the queue opens on this approval,
        // highlighted, with Approve and Reject on its row. A module's own
        // decision opens the record instead, where its buttons are.
        url: url || (taskId ? `/approvals?focus=${taskId}` : "/approvals"),
        category: "approvals",
        priority: reminder ? "HIGH" : "NORMAL",
        // The email: which decision it is, and the amount in the company's own
        // currency when the record is in another (mail/compose.js).
        about: { label, facts: [[["Amount", "Montant"], { money: amountXaf, currency: "XAF" }]] },
        ...delivery(client, entityRef),
      });
      sent += 1;
    }
    return sent;
  } catch (err) {
    logger.error({ err, entityRef }, "[notify-approvals] onTaskOpened failed");
    return 0;
  }
}

/**
 * Tell the requester a step of their approval is done and who has it now
 * (owner, 10/12/2026: each step in-app and quiet, a push only for the final
 * decision). `inAppOnly`: the bell and the badge, no push, no email.
 */
async function onStep(client, { entityRef, actorUserId = null, nextRoleId = null, nextUserId = null }) {
  try {
    const repo = require("../../modules/notification/notification.repo");
    const service = require("../../modules/notification/notification.service");
    const requester = await repo.requesterFor(client, entityRef);
    if (!requester || String(requester) === String(actorUserId || "")) return 0;
    const resolved = await recordLabel.resolve(client, entityRef);
    const what = yours(resolved, entityRef);
    const holder = await holderOf(client, { roleId: nextRoleId, userId: nextUserId });
    const who = holder && (holder.isRole ? `the ${holder.name}` : holder.name);
    await service.notify(client, {
      userId: requester,
      eventTypeKey: "approval.step",
      title: "Approval step done",
      body: `Your ${what} passed a step${who ? ` and is now with ${who}` : ""}.`,
      about: { holder: holder ? holder.name : null },
      entityRef,
      category: "approvals",
      priority: "NORMAL",
      inAppOnly: true,
    });
    return 1;
  } catch (err) {
    logger.error({ err, entityRef }, "[notify-approvals] onStep failed");
    return 0;
  }
}

/** The person, or the role when any holder of it may decide. */
async function holderOf(client, { roleId, userId }) {
  try {
    if (!client || typeof client.query !== "function") return null;
    const { identityPrefix } = require("../../shared/db/identity-schema");
    const id = await identityPrefix(client);
    if (userId) {
      const { rows } = await client.query(`SELECT full_name FROM ${id}app_user WHERE user_id = $1`, [userId]);
      return rows && rows[0] && rows[0].full_name ? { name: rows[0].full_name, isRole: false } : null;
    }
    if (roleId) {
      const { rows } = await client.query(`SELECT name FROM ${id}role WHERE role_id = $1`, [roleId]);
      return rows && rows[0] && rows[0].name ? { name: rows[0].name, isRole: true } : null;
    }
    return null;
  } catch {
    /* @silent:storage who has it is an enrichment; the step line still goes out. */
    return null;
  }
}

/** What a rejection hands back as a draft, to be corrected and submitted again. For the rest it is the end. */
const COMES_BACK = new Set(["costing", "quotation", "invoice", "credit_note", "invoice_package", "supplier_invoice", "transit_order", "delivery_note", "debt_engagement",
  ...[...require("../../modules/vault/document_signature/fact-papers").PAPERS.keys()].map((docType) => docType.toLowerCase())]);
const ended = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);

function outcomeBody({ what, approved, note, back }) {
  if (approved) return `Your ${what} was approved.`;
  const reason = String(note || "").trim();
  if (back) return `Your ${what} was rejected. ${reason ? `Reason: ${ended(reason)} ` : ""}Correct it and submit it again.`;
  return reason ? `Your ${what} was rejected. Reason: ${reason}` : `Your ${what} was rejected.`;
}

/**
 * Tell whoever asked of the final decision, with the reason when it was
 * rejected (a rejection always carries one since 15130). That is the record's
 * first requester, and `requestedBy`, who asked this time: a record sent back
 * may be corrected and submitted again by a colleague.
 */
async function onOutcome(client, { entityRef, approved, actorUserId = null, note = null, url = null, requestedBy = null }) {
  try {
    const repo = require("../../modules/notification/notification.repo");
    const service = require("../../modules/notification/notification.service");
    const requester = await repo.requesterFor(client, entityRef);
    // The person a request is ABOUT hears the outcome too: leave HR typed for
    // somebody is that person's leave, and they are the one waiting on it.
    const people = new Set([requester, requestedBy, ...(await subjectUsers(client, entityRef))].filter(Boolean).map(String));
    if (actorUserId) people.delete(String(actorUserId)); // not about their own decision
    if (!people.size) return 0;
    const resolved = await recordLabel.resolve(client, entityRef);
    const what = yours(resolved, entityRef);
    const back = !approved && COMES_BACK.has(String(entityRef).split(":")[0]);
    for (const userId of people) {
      await service.notify(client, {
        userId,
        eventTypeKey: approved ? "approval.approved" : "approval.rejected",
        title: approved ? "Approved" : "Not approved",
        body: outcomeBody({ what, approved, note, back }),
        entityRef,
        url,
        category: "approvals",
        priority: approved ? "NORMAL" : "HIGH",
        about: { actorUserId, note: approved ? null : note, ...(back ? { variant: "again" } : {}) },
        ...delivery(client, entityRef),
      });
    }
    return people.size;
  } catch (err) {
    logger.error({ err, entityRef }, "[notify-approvals] onOutcome failed");
    return 0;
  }
}

/**
 * A paper was opened again to be changed (CST-17, TRO-20). Told, with the
 * reason: whoever approved it last, since what they approved is no longer what
 * leaves, and whoever works from it, since it must not be used until it comes
 * back (paper-people.js, `workingFrom`). Each once, and nobody of their own
 * unlocking.
 */
async function onReopened(client, { entityRef, eventKey, actorUserId = null, reason = null, sentBy = null }) {
  try {
    const { rows } = await client.query(
      "SELECT acted_by FROM approval_task WHERE entity_ref = $1 AND status = 'APPROVED' AND acted_by IS NOT NULL ORDER BY acted_at DESC NULLS LAST LIMIT 1",
      [entityRef],
    );
    const same = (a, b) => String(a || "") === String(b || "");
    const approver = rows && rows[0] && !same(rows[0].acted_by, actorUserId) ? rows[0].acted_by : null;
    const team = (await workingFrom(client, { entityRef, sentBy, except: actorUserId })).filter((id) => !same(id, approver));
    if (!approver && !team.length) return 0;
    const resolved = await recordLabel.resolve(client, entityRef);
    const noun = recordLabel.kindOf(entityRef);
    const what = whole(resolved, entityRef);
    const why = reason ? ` Reason: ${ended(String(reason).trim())}` : "";
    const tell = (userId, body, variant = null) => require("../../modules/notification/notification.service").notify(client, {
      userId,
      eventTypeKey: eventKey,
      title: `${noun} unlocked`,
      body,
      entityRef,
      category: "approvals",
      about: { actorUserId, note: reason, ...(variant ? { variant } : {}) },
      ...delivery(client, entityRef),
    });
    if (approver) await tell(approver, `${what} was opened again to be changed, after your approval.${why}`);
    for (const userId of team) await tell(userId, `${what} was opened again to be changed.${why}`, "team");
    return (approver ? 1 : 0) + team.length;
  } catch (err) {
    logger.error({ err, entityRef }, "[notify-approvals] onReopened failed");
    return 0;
  }
}

/**
 * 48 hours and still waiting: the CEO is told (approval-reminders.js), with
 * who it is waiting on, so the next move is a call rather than a search.
 */
async function onOverdue(client, { userId, entityRef, label = null, url = null, roleId = null, assignedUserId = null }) {
  try {
    if (!userId) return 0;
    const service = require("../../modules/notification/notification.service");
    const resolved = await recordLabel.resolve(client, entityRef);
    const subject = subjectOf(label, resolved, entityRef);
    const holder = await holderOf(client, { roleId, userId: assignedUserId });
    const who = holder && (holder.isRole ? `the ${holder.name}` : holder.name);
    await service.notify(client, {
      userId,
      eventTypeKey: "approval.overdue",
      title: "Approval overdue",
      body: `${subject} has waited over two days${who ? ` for ${who}` : ""}.`,
      entityRef,
      url: url || "/approvals",
      category: "approvals",
      priority: "HIGH",
      about: { label, holder: holder && holder.name },
      ...delivery(client, entityRef),
    });
    return 1;
  } catch (err) {
    logger.error({ err, entityRef }, "[notify-approvals] onOverdue failed");
    return 0;
  }
}

/** Several reminders for one person in one sweep, said once. */
async function onBunch(client, { userId, count, escalation = false }) {
  try {
    if (!userId || !count) return 0;
    const service = require("../../modules/notification/notification.service");
    await service.notify(client, {
      userId,
      eventTypeKey: escalation ? "approval.overdue" : "approval.reminder",
      title: escalation ? "Approvals overdue" : "Approvals still waiting",
      body: escalation
        ? `${count} approvals have waited over two days.`
        : `${count} approvals are still awaiting your decision.`,
      entityRef: null,
      url: "/approvals",
      category: "approvals",
      priority: "HIGH",
      about: { variant: "many", count },
      ...delivery(client, `reminders:${escalation ? "overdue" : "waiting"}`),
    });
    return 1;
  } catch (err) {
    logger.error({ err, userId }, "[notify-approvals] onBunch failed");
    return 0;
  }
}

/** The records that are about one person, and how to find that person. */
const SUBJECT_SQL = {
  leave_allowance: "SELECT employee_id FROM leave_request WHERE leave_request_id = $1",
};

/** Active sign-ins of the person a record is about, or [] (most records). */
async function subjectUsers(client, entityRef) {
  try {
    const [type, id] = String(entityRef || "").split(":");
    const sql = SUBJECT_SQL[type];
    if (!sql || !id || !client || typeof client.query !== "function") return [];
    const { rows } = await client.query(sql, [id]);
    const employeeId = rows && rows[0] ? rows[0].employee_id : null;
    if (!employeeId) return [];
    const { identityPrefix } = require("../../shared/db/identity-schema");
    const idp = await identityPrefix(client);
    const res = await client.query(`SELECT user_id FROM ${idp}app_user WHERE employee_id = $1 AND status = 'ACTIVE'`, [employeeId]);
    return (res.rows || []).map((r) => r.user_id);
  } catch {
    /* @silent:storage the subject is an extra recipient; the requester is still told. */
    return [];
  }
}

module.exports = {
  // Who decides and who asked can be of either company, whoever pressed the button.
  onTaskOpened: acrossTheWall(onTaskOpened), onStep: acrossTheWall(onStep), onOutcome: acrossTheWall(onOutcome),
  onOverdue: acrossTheWall(onOverdue), onBunch: acrossTheWall(onBunch), onReopened: acrossTheWall(onReopened), delivery,
};
