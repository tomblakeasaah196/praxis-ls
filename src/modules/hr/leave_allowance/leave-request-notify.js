/**
 * Telling HR about a leave request the moment it is made (meeting 03/12/2026,
 * B-07: "a leave request did not reach HR straight away").
 *
 * ── HOW HR HEARD BEFORE ─────────────────────────────────────────────────────
 *
 * Only through the approval chain. `leave_allowance.created` is approvable, so
 * emit.js opens the chain's first task and notify-approvals tells the holders
 * of THAT step's role, as "Approval needed: Leave allowance 1a2b3c4d is
 * awaiting your approval". Two gaps:
 *
 *   · an HR person who can decide leave (MOD-15 `approve`) but does not hold
 *     the step's role (the default chain names HR_MANAGER; a tenant's HR
 *     officer often has a role of its own) was told nothing at all, and found
 *     the request on the list whenever they next opened it;
 *   · the line said nothing a person could act on: no name, no dates.
 *
 * (The other half of B-07 was on the client: the live channel that pops a
 * notification up went silent after its token expired. See comms-socket.ts.)
 *
 * ── WHAT THIS DOES ──────────────────────────────────────────────────────────
 *
 * After a LEAVE request is stored, everyone who can decide leave, other than
 * the requester and the people the chain has just told, gets "New leave
 * request: Ama Nkeng asked for 3 days of Annual leave, 08/12/2026 to
 * 10/12/2026." In-app at once, on their phone through the same push path. One
 * request is one bell per person.
 *
 * Best effort, like every notification: a failure here never fails the
 * request.
 */
"use strict";

const { logger } = require("../../../config/logger");
const { categoryFor } = require("../../../shared/notifications/categories");
const { quantityText } = require("../../../shared/text/figures");

const MODULE = "MOD-15";
const EVENT = "leave_allowance.created";

/** "2026-12-08" → "08/12/2026": day-first, the way a person here reads it. */
function dmy(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value instanceof Date ? value.toISOString() : value || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** "08/12/2026 to 10/12/2026", "on 08/12/2026" for one day. A request always has both dates. */
function datesText(startsOn, endsOn) {
  const from = dmy(startsOn);
  const to = dmy(endsOn);
  return from === to ? `on ${from}` : `${from} to ${to}`;
}

/** "1 day", "3 days", "2.5 days". */
function daysText(days) {
  const n = Number(days);
  if (!Number.isFinite(n) || n <= 0) return null;
  const shown = Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
  return `${shown} ${n === 1 ? "day" : "days"}`;
}

/** The one line HR reads. Pure, so the test can read it. */
function describe({ employeeName, days, typeName, startsOn, endsOn, mission = false }) {
  const who = employeeName || "An employee";
  const span = daysText(days);
  const what = mission ? "a mission" : typeName || "leave";
  const dates = datesText(startsOn, endsOn);
  return span ? `${who} asked for ${span} of ${what}, ${dates}.` : `${who} asked for ${what}, ${dates}.`;
}

/** The leave types every company starts with, in French. A type a company named
 *  itself keeps its name. */
const TYPE_FR = {
  "Annual leave": "congé annuel",
  "Sick leave": "congé maladie",
  "Unpaid leave": "congé sans solde",
  "Compassionate leave": "congé de circonstance",
  "Maternity leave": "congé de maternité",
  "Paternity leave": "congé de paternité",
  "Family events leave": "congé pour événements familiaux",
  "Maternity extension (illness)": "prolongation de maternité (maladie)",
  "Workers' education leave": "congé d'éducation ouvrière",
  mission: "mission",
};
const typeFr = (name) => TYPE_FR[name] || name || "congé";
const daysFr = (days) => {
  const n = Number(days);
  return Number.isFinite(n) && n > 0 ? `${quantityText(Math.round(n * 10) / 10, "fr")} ${n < 2 ? "jour" : "jours"}` : "";
};
const spanFr = (from, to) => (from && to ? (from === to ? `le ${from}` : `du ${from} au ${to}`) : "");
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** What `describe` says, under a French headline that names the person. */
function describeFr({ days, typeName, startsOn, endsOn, mission = false }) {
  const what = capital(typeFr(mission ? "mission" : typeName));
  return `${[what, daysFr(days), spanFr(dmy(startsOn), dmy(endsOn))].filter(Boolean).join(", ")}.`;
}

/**
 * Notify HR of one new leave request. `row` is the stored leave_request;
 * `typeName` the leave type's name. Returns the number told.
 */
async function tellHr(client, { row, typeName = null, actor = {} }) {
  try {
    if (!row || !row.leave_request_id) return 0;
    const notifRepo = require("../../notification/notification.repo");
    const notifService = require("../../notification/notification.service");
    const entityRef = `leave_allowance:${row.leave_request_id}`;

    const everyone = await notifRepo.recipientsWithPermission(client, MODULE, "approve");
    if (!everyone.length) return 0;
    // Whoever the chain just told ("Approval needed") is not told twice.
    // user_role is identity data, in the live schema in TEST too.
    const { identityPrefix } = require("../../../shared/db/identity-schema");
    const idp = await identityPrefix(client);
    const { rows: chain } = await client.query(
      `SELECT DISTINCT ur.user_id
         FROM approval_task at
         JOIN ${idp}user_role ur ON ur.role_id = at.assigned_role_id
        WHERE at.entity_ref = $1 AND at.status = 'PENDING'`,
      [entityRef],
    );
    const told = new Set(chain.map((r) => r.user_id));
    const targets = everyone.filter((u) => u !== actor.user_id && !told.has(u));
    if (!targets.length) return 0;

    const { rows: emp } = await client.query(
      "SELECT full_name FROM employee WHERE employee_id = $1",
      [row.employee_id],
    );
    const body = describe({
      employeeName: emp[0] ? emp[0].full_name : null,
      days: row.days,
      typeName,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      mission: row.kind === "mission",
    });
    return await notifService.notifyMany(client, targets, {
      eventTypeKey: EVENT,
      title: row.kind === "mission" ? "New mission request" : "New leave request",
      body,
      fr: { body: describeFr({ days: row.days, typeName, startsOn: row.starts_on, endsOn: row.ends_on, mission: row.kind === "mission" }) },
      entityRef,
      about: { variant: row.kind === "mission" ? "mission" : null },
      category: categoryFor(EVENT),
      priority: "NORMAL",
      // The approval push contract (high urgency, one banner per request, email
      // when no device took it), and the queued delivery in THIS connection's
      // environment (notify-approvals.delivery).
      ...require("../../../services/workflow/notify-approvals").delivery(client, entityRef),
    });
  } catch (err) {
    logger.warn({ err }, "[leave] could not tell HR about a new request");
    return 0;
  }
}

/**
 * The line the employee reads when approved leave is cancelled. Pure.
 * "Your Annual leave, 07/12/2026 to 08/12/2026, was cancelled. 2 days returned,
 * balance 6 days. Note: Plans changed."
 * Leave stopped part-way keeps the days taken, so it "ends", it is not cancelled.
 */
function describeCancelled({ typeName, startsOn, endsOn, returned, balance, note, endedOn = null }) {
  const leave = typeName || "leave";
  const dates = datesText(startsOn, endsOn);
  const back = daysText(returned);
  const left = balance === null || balance === undefined ? null : daysText(balance) || "0 days";
  const money = back && left ? `${back} returned, balance ${left}.` : back ? `${back} returned.` : null;
  return [
    endedOn ? `Your ${leave}, ${dates}, now ends on ${dmy(endedOn)}.` : `Your ${leave}, ${dates}, was cancelled.`,
    money,
    note ? `Note: ${note}` : null,
  ].filter(Boolean).join(" ");
}

/** The same facts in French, for the employee (`balance`) and for HR (no `balance`). */
function describeCancelledFr({ typeName, startsOn, endsOn, returned, balance, note, endedOn = null }) {
  const what = [capital(typeFr(typeName)), spanFr(dmy(startsOn), dmy(endsOn))].filter(Boolean).join(", ");
  const back = daysFr(returned);
  const left = balance === null || balance === undefined ? "" : daysFr(balance) || "0 jour";
  return [
    `${what}${endedOn ? `, se termine maintenant le ${dmy(endedOn)}` : ""}.`,
    back && `Jours rendus\u00a0: ${back}${left ? `, solde\u00a0: ${left}` : ""}.`,
    note && `Note\u00a0: ${note}`,
  ].filter(Boolean).join(" ");
}

/**
 * Tell the employee, and HR, that a leave was cancelled (owner, 4 Dec 2026).
 *
 * The employee is told what happened to THEIR days, with the note. HR people who
 * can decide leave get the same fact in a line about the person, except whoever
 * did it. Best effort, like every notification: the days are already back.
 * Returns the number told.
 */
async function tellCancelled(client, { row, typeName = null, returned = 0, balance = null, note = "", endedOn = null, actor = {} }) {
  try {
    if (!row || !row.leave_request_id) return 0;
    const notifRepo = require("../../notification/notification.repo");
    const notifService = require("../../notification/notification.service");
    const entityRef = `leave_allowance:${row.leave_request_id}`;
    const ctx = { env: client && client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live" };
    const EVENT_CANCELLED = "leave_allowance.cancelled";

    const { rows: emp } = await client.query(
      `SELECT e.full_name,
              COALESCE((SELECT array_agg(u.user_id) FROM app_user u
                         WHERE u.employee_id = e.employee_id AND u.status = 'ACTIVE'), '{}') AS user_ids
         FROM employee e WHERE e.employee_id = $1`,
      [row.employee_id],
    );
    const employeeUsers = (emp[0] && emp[0].user_ids) || [];
    const name = emp[0] ? emp[0].full_name : null;
    // What both emails say: who did it, why, and the days that came back.
    const about = {
      actorUserId: actor.user_id || null, note, on: endedOn,
      facts: [[["Days returned", "Jours rendus"], Number(returned) > 0 ? { days: returned } : null]],
    };
    let told = 0;

    // The employee, unless they are the one who cancelled.
    const own = employeeUsers.filter((u) => u !== actor.user_id);
    if (own.length) {
      told += await notifService.notifyMany(client, own, {
        eventTypeKey: EVENT_CANCELLED,
        title: endedOn ? "Your leave ends early" : "Your leave was cancelled",
        body: describeCancelled({ typeName, startsOn: row.starts_on, endsOn: row.ends_on, returned, balance, note, endedOn }),
        fr: { body: describeCancelledFr({ typeName, startsOn: row.starts_on, endsOn: row.ends_on, returned, balance, note, endedOn }) },
        entityRef,
        url: "/workspace/my-hr?tab=leave",
        about: {
          ...about, variant: endedOn ? "own_early" : "own",
          facts: [...about.facts, [["Your balance now", "Votre solde"], balance === null || balance === undefined ? null : { days: balance }]],
        },
        category: categoryFor(EVENT_CANCELLED),
        priority: "NORMAL",
        ctx,
      });
    }

    // HR: everyone who can decide leave, other than the actor and the employee.
    const everyone = await notifRepo.recipientsWithPermission(client, MODULE, "approve");
    const targets = everyone.filter((u) => u !== actor.user_id && !employeeUsers.includes(u));
    if (targets.length) {
      const span = daysText(returned);
      const who = name || "An employee";
      const leave = typeName || "leave";
      const dates = datesText(row.starts_on, row.ends_on);
      const happened = endedOn ? `${who}'s ${leave}, ${dates}, now ends on ${dmy(endedOn)}.` : `${who}'s ${leave}, ${dates}, was cancelled.`;
      told += await notifService.notifyMany(client, targets, {
        eventTypeKey: EVENT_CANCELLED,
        title: endedOn ? "Leave ended early" : "Leave cancelled",
        body: [happened, span ? `${span} returned.` : null, `Note: ${note}`].filter(Boolean).join(" "),
        fr: { body: describeCancelledFr({ typeName, startsOn: row.starts_on, endsOn: row.ends_on, returned, balance: null, note, endedOn }) },
        entityRef,
        about: { ...about, variant: endedOn ? "early" : null, person: name },
        category: categoryFor(EVENT_CANCELLED),
        priority: "NORMAL",
        ctx,
      });
    }
    return told;
  } catch (err) {
    logger.warn({ err }, "[leave] could not tell anyone a leave was cancelled");
    return 0;
  }
}

module.exports = { tellHr, tellCancelled, describe, describeFr, describeCancelled, describeCancelledFr, dmy };
