/**
 * The first day and the last one (Empower QA PEO-02, PEO-03, PEO-45, PAY-02;
 * owner decisions 1 and 2, 22/12/2026).
 *
 * ── WHAT WAS WRONG ──────────────────────────────────────────────────────────
 *
 * HR could suspend somebody and nothing else. A leaver was suspended, so
 * payroll dropped them from the whole month, their login went on working and
 * their contract stayed Signed. A new hire sat at Pending until somebody
 * remembered to press Activate, and could not be given a contract before it.
 *
 * ── THE FIRST DAY ───────────────────────────────────────────────────────────
 *
 * Somebody is Active once their start date has come and Pending before it. The
 * same rule for the wizard, the import, an applicant marked Hired and the AI
 * (`statusOnCreate`), and the employee-lifecycle job applies it every night, so
 * nobody has to remember anything on the day.
 *
 * ── THE LAST DAY ────────────────────────────────────────────────────────────
 *
 * End Employment takes the last working day and a reason, and offers to close
 * the login and end the contract. The last day is WORKED: pay runs up to it.
 *
 *   today or earlier   the person has left. Everything happens now.
 *   later              nothing changes yet but the record says when. The job
 *                      finishes it the morning after the last day.
 *
 * ── SUSPENDED DAYS ──────────────────────────────────────────────────────────
 *
 * `status` says somebody is suspended now. `employee_suspension` says which days
 * they were, and payroll reads those: without them a person suspended on the
 * 22nd loses the 21 days they worked. Every status change goes through
 * `trackSuspension`.
 *
 * Days are the COMPANY's, never the server's: a person starting on the 2nd
 * starts at midnight in Douala, which is still the 1st in UTC.
 */
"use strict";

const repo = require("./employees.repo");
const events = require("./employees.events");
const papers = require("./employees.papers.service");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");
const { localDate } = require("../../hr/attendance/attendance.rules");

const ref = (id) => "employee:" + id;
const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null);
const dayFirst = (d) => { const s = iso(d); return s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : ""; };

function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Today at the company, as YYYY-MM-DD. */
async function localToday(client, now = new Date()) {
  return localDate(now, await timezoneOf(client));
}

/* ── The first day ──────────────────────────────────────────────────────── */

const hasStarted = (hiredOn, today) => !!iso(hiredOn) && iso(hiredOn) <= today;

/**
 * The status a new record is saved with. Pending before the start date whatever
 * the caller says, Active from it. Without a start date nobody knows whether
 * they work here yet: Pending, unless the caller says Active outright.
 */
function statusOnCreate({ status = null, hired_on = null } = {}, today) {
  if (status === "SUSPENDED" || status === "TERMINATED") return status;
  if (!iso(hired_on)) return status === "ACTIVE" ? "ACTIVE" : "PENDING";
  return hasStarted(hired_on, today) ? "ACTIVE" : "PENDING";
}

/**
 * The status an edit of the start date brings with it, or null for none: a
 * pending person whose first day has now come is Active, and an Active one
 * whose start date is moved to a later day has not started.
 */
function statusOnStartDate(before, hiredOn, today) {
  const next = iso(hiredOn);
  if (!next || next === iso(before.hired_on)) return null;
  if (before.status === "PENDING" && next <= today) return "ACTIVE";
  if (before.status === "ACTIVE" && next > today) return "PENDING";
  return null;
}

/* ── Suspended days ─────────────────────────────────────────────────────── */

/**
 * Keep employee_suspension in step with a status change made on `today`.
 * The day of the suspension is the first day off; the day somebody comes back
 * is a day at work. Suspended and brought back the same day never happened.
 */
async function trackSuspension(client, { before, after, today }) {
  const was = before && before.status === "SUSPENDED";
  const is = after.status === "SUSPENDED";
  if (is && !was) return repo.openSuspension(client, { employeeId: after.employee_id, startsOn: today });
  if (was && !is) {
    const left = after.status === "TERMINATED" ? iso(after.terminated_on) : null;
    return repo.closeSuspension(client, { employeeId: after.employee_id, endsOn: left || addDays(today, -1) });
  }
  return null;
}

/** The event a status change is written as. */
function eventFor(before, status) {
  if (status === "TERMINATED") return events.LEFT;
  if (status === "ACTIVE") return before && before.status === "PENDING" ? events.STARTED : events.REACTIVATED;
  return events.DEACTIVATED;
}

/** What coming back from a departure clears. */
const NO_DEPARTURE = Object.freeze({
  terminated_on: null, termination_reason: null, termination_note: null,
  leaving_close_login: false, leaving_end_contract: false, leaving_recorded_at: null,
});

/* ── End Employment ─────────────────────────────────────────────────────── */

/** Logins are LIVE's: TEST holds a copy, and closing the copy closes nothing. */
const loginsAreHere = async (client) => !(await repo.inSandbox(client));

/** The logins still open for this person, with whether each is a CEO's. */
async function openLogins(client, employeeId) {
  if (!(await loginsAreHere(client))) return [];
  const users = require("../../security/app_user/app_user.repo");
  const out = [];
  for (const a of await repo.accountsFor(client, employeeId)) {
    if (a.status !== "ACTIVE") continue;
    const codes = await users.roleCodes(client, a.user_id);
    out.push({ user_id: a.user_id, email: a.email, username: a.username, is_ceo: codes.map((c) => String(c).toUpperCase()).includes("CEO") });
  }
  return out;
}

/** Refused before anything is written, and in words that say which box to untick. */
async function assertMayCloseLogins(client, { logins, actor }) {
  const ceo = logins.filter((l) => l.is_ceo);
  if (!ceo.length) return;
  if (!actor || !actor.is_ceo) {
    throw new AppError("PRIVILEGED_TARGET", "Only a CEO can close a CEO's login. Untick the login, and ask a CEO to close it in Users", 403);
  }
  const users = require("../../security/app_user/app_user.repo");
  if ((await users.countActiveCeos(client)) <= ceo.length) {
    throw new AppError("LAST_CEO", "This is the last CEO who can sign in. Give the CEO role to somebody else first, or untick the login", 409);
  }
}

const lifecycleOf = (e) => ({
  employee_id: e.employee_id, full_name: e.full_name, status: e.status, hired_on: iso(e.hired_on),
  terminated_on: iso(e.terminated_on), termination_reason: e.termination_reason || null, termination_note: e.termination_note || null,
  leaving_close_login: e.leaving_close_login === true, leaving_end_contract: e.leaving_end_contract === true,
});

/** What End Employment will touch, for the dialog to say before anybody presses. */
async function preview(client, { id, actor = {} }) {
  const e = await repo.getBare(client, id);
  if (!e) throw new AppError("NOT_FOUND", "Employee not found", 404);
  const logins = await openLogins(client, id);
  return {
    today: await localToday(client),
    employee: lifecycleOf(e),
    is_self: !!(actor.employee_id && actor.employee_id === id),
    // TEST cannot close a login; the dialog says so instead of offering it.
    logins_here: await loginsAreHere(client),
    logins: logins.map(({ user_id, email, username }) => ({ user_id, email, username })),
    contracts: await repo.openContracts(client, id),
    reports: (await repo.directReports(client, id)).filter((r) => r.is_active).map(({ employee_id, full_name }) => ({ employee_id, full_name })),
    heads: await repo.departmentsHeaded(client, id),
  };
}

/** The departure itself: the status, the suspended days, the contract, the login. */
async function depart(client, { before, fields, actor = {}, skipLogins = false }) {
  const id = before.employee_id;
  const today = await localToday(client);
  const row = await repo.update(client, id, { ...fields, status: "TERMINATED" });
  await trackSuspension(client, { before, after: row, today });

  const contracts = [];
  if (row.leaving_end_contract) {
    const contractSvc = require("../../hr/hr_contract/hr_contract.service");
    for (const c of await repo.openContracts(client, id)) {
      await contractSvc.setStatus(client, { id: c.hr_contract_id, status: "ENDED", ended_on: iso(row.terminated_on), actor });
      contracts.push(c.hr_contract_id);
    }
  }
  const logins = [];
  if (row.leaving_close_login && !skipLogins) {
    const users = require("../../security/app_user/app_user.service");
    for (const l of await openLogins(client, id)) {
      await users.setStatus(client, { id: l.user_id, status: "SUSPENDED", actor });
      logins.push(l.user_id);
    }
  }
  // Correcting the last day of somebody who has already gone is an edit: a
  // second "left" would count them twice among the departures.
  const evt = before.status === "TERMINATED" ? events.UPDATED : events.LEFT;
  await emitEvent(client, {
    eventTypeKey: evt, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null,
    payload: { last_day: iso(row.terminated_on), reason: row.termination_reason, logins_closed: logins.length, contracts_ended: contracts.length },
  });
  await audit(client, { actorUserId: actor.user_id || null, action: evt, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
  return { employee: row, when: "now", logins_closed: logins.length, contracts_ended: contracts.length };
}

/**
 * Record that somebody leaves, or change what was recorded.
 *
 * One transaction: a contract that cannot be ended, or a login that cannot be
 * closed, leaves the person exactly as they were rather than half gone.
 */
async function endEmployment(client, { id, data, actor = {} }) {
  if (actor.employee_id && actor.employee_id === id) {
    throw new AppError("OWN_EMPLOYMENT", "You cannot end your own employment. Ask a colleague in HR", 422);
  }
  const { last_day, reason, note = null, close_login = true, end_contract = true } = data;
  const out = await atomically(client, async () => {
    const before = await repo.getBare(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Employee not found", 404);
    const today = await localToday(client);
    const hired = iso(before.hired_on);
    // Somebody who never started may leave before their first day.
    if (before.status !== "PENDING" && hired && last_day < hired) {
      const message = `They started on ${dayFirst(hired)}, so the last working day cannot be earlier`;
      throw new AppError("BEFORE_START_DATE", message, 422, { last_day: [message] });
    }
    const fields = {
      terminated_on: last_day, termination_reason: reason, termination_note: note || null,
      leaving_close_login: close_login !== false, leaving_end_contract: end_contract !== false,
      leaving_recorded_at: new Date(),
    };
    if (before.status === "TERMINATED") {
      if (last_day > today) {
        const message = "They have already left. Bring them back first, then record a later last day";
        throw new AppError("ALREADY_LEFT", message, 422, { last_day: [message] });
      }
      return depart(client, { before, fields, actor });
    }
    if (fields.leaving_close_login) {
      await assertMayCloseLogins(client, { logins: await openLogins(client, id), actor });
    }
    if (last_day <= today) return depart(client, { before, fields, actor });

    const row = await repo.update(client, id, fields);
    await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null, payload: { leaving_on: last_day, reason } });
    await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
    return { employee: row, when: "scheduled", logins_closed: 0, contracts_ended: 0 };
  });
  await papers.syncQuietly(client, id);
  return out;
}

/** They are staying: forget a departure that has not happened yet. */
async function cancelDeparture(client, { id, actor = {} }) {
  return atomically(client, async () => {
    const before = await repo.getBare(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Employee not found", 404);
    if (before.status === "TERMINATED") {
      throw new AppError("ALREADY_LEFT", "They have already left. Use Bring Back", 422);
    }
    if (!before.terminated_on) return before;
    const row = await repo.update(client, id, { ...NO_DEPARTURE });
    await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null, payload: { leaving_cancelled: iso(before.terminated_on) } });
    await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
    return row;
  });
}

/* ── Every morning ──────────────────────────────────────────────────────── */

/**
 * The employee-lifecycle job, for one company in one mode: finish the
 * departures whose last day has passed, then start whoever starts today.
 *
 * The actor is nobody: HR decided on the day they recorded it, and was allowed
 * to. One person who cannot be moved never stops the rest.
 */
async function morning(client, { now = new Date() } = {}) {
  const today = await localToday(client, now);
  const actor = { user_id: null, is_ceo: true };
  const out = { started: 0, left: 0, logins_left_open: 0, failed: 0 };
  const attempt = async (id, what, fn) => {
    try { await fn(); return true; }
    catch (err) {
      out.failed += 1;
      logger.error({ err, employee_id: id }, `[employees] ${what} not applied`);
      return false;
    }
  };
  for (const before of await repo.departuresDue(client, today)) {
    await attempt(before.employee_id, "departure", async () => {
      const logins = before.leaving_close_login ? await openLogins(client, before.employee_id) : [];
      let skipLogins = false;
      try { await assertMayCloseLogins(client, { logins, actor }); }
      catch (err) {
        // The last CEO who can sign in: the person leaves, the login stays.
        skipLogins = true;
        out.logins_left_open += logins.length;
        logger.warn({ err, employee_id: before.employee_id }, "[employees] leaver's login left open");
      }
      await atomically(client, () => depart(client, { before, fields: {}, actor, skipLogins }));
      await papers.syncQuietly(client, before.employee_id);
      out.left += 1;
    });
  }
  const service = require("./employees.service");
  for (const { employee_id: id } of await repo.startsDue(client, today)) {
    await attempt(id, "first day", async () => {
      await service.setStatus(client, { id, status: "ACTIVE", actor });
      out.started += 1;
    });
  }
  return out;
}

module.exports = {
  localToday, addDays, dayFirst, iso, hasStarted, statusOnCreate, statusOnStartDate, trackSuspension, eventFor, NO_DEPARTURE,
  preview, endEmployment, cancelDeparture, morning,
};
