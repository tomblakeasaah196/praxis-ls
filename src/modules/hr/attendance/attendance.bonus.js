/**
 * The attendance bonus (PPL-04, owner decision D14 of the year-end review).
 *
 * The company sets two marks and one amount: the share of their working days a
 * person attended, and the share of the days they attended that they started on
 * time. Whoever reaches BOTH gets the amount, the same for everybody; whoever
 * misses one gets nothing. Off until a company turns it on.
 *
 * The app works out who reached them and stops there. HR ticks each name, and
 * only a ticked name becomes a pay line, on the next payroll that is not
 * validated yet: taxed and contributory like any bonus, and paid once.
 *
 * THE FIGURES ARE THE ONES THE ATTENDANCE HISTORY SHOWS, from the same function
 * (`analytics`), so a person told "94%" can be shown where it comes from.
 * Approved leave, a mission, a holiday and a day not settled yet are not days
 * somebody missed, and count neither way. A person with nothing measured has no
 * percentage and so no bonus: nothing is not a hundred.
 *
 * Attendance is LIVE in both modes (attendance.env), so the pay line is too.
 */
"use strict";

const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { getSetting, putSetting } = require("../../../shared/config/settings");
const earningRepo = require("../payroll/earning.repo");
const { monthLabel } = require("../payroll/payroll.posting");
const { periodBounds } = require("../payroll/payroll.inputs");
const rules = require("./attendance.rules");
const reconcile = require("./attendance.reconcile");
const repo = require("./attendance.repo");
const events = require("./attendance.events");

const RULE_REF = "setting:hr.attendance_bonus";
/** One bonus per person and month, whatever is confirmed, taken back or confirmed again. */
const sourceRef = (employeeId, month) => `attendance_bonus:${employeeId}:${month}`;

const figure = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

/** The company's rule. A mark or an amount nobody set yet reads null, never a guess. */
async function rule(client) {
  const v = (await getSetting(client, "hr", "attendance_bonus", null)) || {};
  return {
    enabled: v.enabled === true,
    attendance_pct: figure(v.attendance_pct),
    punctuality_pct: figure(v.punctuality_pct),
    amount: figure(v.amount),
  };
}

/** Change the rule; what is left out keeps its value. Names already confirmed keep theirs. */
async function setRule(client, { actor = {}, ...patch }) {
  const before = await rule(client);
  const after = { ...before };
  for (const k of ["enabled", "attendance_pct", "punctuality_pct", "amount"]) if (patch[k] !== undefined) after[k] = patch[k];
  if (after.enabled && !(after.attendance_pct > 0 && after.punctuality_pct > 0 && after.amount > 0)) {
    throw new AppError("BONUS_RULE_INCOMPLETE", "Set both percentages and the amount before you turn the bonus on.", 422);
  }
  await putSetting(client, { section: "hr", key: "attendance_bonus", value: after, actor });
  await emitEvent(client, { eventTypeKey: events.BONUS_RULE_CHANGED, moduleKey: events.MODULE, entityRef: RULE_REF, actorUserId: actor.user_id || null, payload: after });
  await audit(client, { actorUserId: actor.user_id || null, action: events.BONUS_RULE_CHANGED, moduleKey: events.MODULE, entityRef: RULE_REF, before, after });
  return rule(client);
}

/** Both marks, as the percentages are shown: 95.0% reaches 95. */
const reachedBoth = (r, p) =>
  p.attendance_pct !== null && p.punctuality_pct !== null &&
  p.attendance_pct >= r.attendance_pct && p.punctuality_pct >= r.punctuality_pct;

/** Everybody's month. A company too large for one read is read fifty people at a time. */
async function figuresFor(client, { from, to }) {
  // Required here: the service requires this file.
  const { analytics } = require("./attendance.service");
  const whole = await analytics(client, { from, to });
  if (!whole.truncated) return whole.byEmployee;
  const ids = (await repo.rosterForReport(client)).map((e) => e.employee_id);
  const out = [];
  for (let i = 0; i < ids.length; i += reconcile.MAX_EMPLOYEE_IDS) {
    out.push(...(await analytics(client, { from, to, employeeIds: ids.slice(i, i + reconcile.MAX_EMPLOYEE_IDS) })).byEmployee);
  }
  return out;
}

const isOwn = (actor, p) => Boolean(actor.employee_id) && String(actor.employee_id) === String(p.employee_id);
const OWN = "You cannot confirm your own bonus. Ask a colleague who may approve attendance.";

const previousMonth = (day) => {
  const [y, m] = day.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

/**
 * Why nobody could be paid this bonus, or null. The payroll that pays it is
 * asked once per company (`months`), counted from `from`.
 */
async function payMonthOf(client, person, { months, from }) {
  if (!person || !person.entity_id) return { blocked: "NO_COMPANY", pay_month: null };
  // Payroll is prepared for companies in Cameroon only (payroll.prepare).
  if (person.country && person.country !== "CM") return { blocked: "ABROAD", pay_month: null };
  if (!months.has(person.entity_id)) months.set(person.entity_id, await earningRepo.nextPayMonth(client, person.entity_id, `${from}-01`));
  const payMonth = months.get(person.entity_id);
  const left = person.left_month;
  return left && left < payMonth ? { blocked: "LEFT", pay_month: null } : { blocked: null, pay_month: payMonth };
}

/**
 * The month's list: every person with something measured, the two figures, and
 * where their bonus stands. `finished` is false while the month still runs, so
 * the screen can say the figures may move.
 */
async function month(client, { month: code, actor = {} }) {
  const r = await rule(client);
  const { from, to } = periodBounds(code);
  const { rows: clock } = await client.query("SELECT now() AS now");
  const today = rules.localDate(clock[0].now, await reconcile.timezoneOf(client));
  if (from > today) throw new AppError("MONTH_NOT_STARTED", "That month has not started yet.", 422);
  const people = await figuresFor(client, { from, to });
  const ids = people.map((p) => p.employee_id);
  const facts = new Map((await repo.bonusPeople(client, ids)).map((p) => [p.employee_id, p]));
  const paid = await earningRepo.bySourceRefs(client, ids.map((id) => sourceRef(id, code)));
  // December's bonus belongs on December's payroll, also when that payroll is
  // only prepared in January. An older month goes on the next one still open.
  const last = previousMonth(today);
  const pay = { months: new Map(), from: code > last ? code : last };
  const list = [];
  for (const p of people) {
    const earning = paid[sourceRef(p.employee_id, code)] || null;
    if (p.attendance_pct === null && !earning) continue;
    const reached = r.enabled && reachedBoth(r, p);
    const payable = await payMonthOf(client, facts.get(p.employee_id), pay);
    // The rule every decision of this module has (`assertNotOwnDay`): somebody else, or the CEO.
    const blocked = payable.blocked || (isOwn(actor, p) && actor.is_ceo !== true ? "OWN" : null);
    list.push({
      employee_id: p.employee_id,
      employee_name: p.employee_name,
      department: p.department,
      days_attended: p.owed_attended_days,
      days_expected: p.owed_settled_days,
      attendance_pct: p.attendance_pct,
      days_on_time: p.present_days,
      days_worked: p.attended_days,
      punctuality_pct: p.punctuality_pct,
      reached,
      blocked,
      pay_month: payable.pay_month,
      bonus: earning ? { amount: Number(earning.amount), status: earning.status === "APPLIED" ? "PAID" : "CONFIRMED", pay_month: earning.period_code } : null,
    });
  }
  return { month: code, finished: to < today, rule: r, people: list };
}

/** Refused with the names it is about, and none of the batch confirmed. */
const refuse = (code, status, rows, say) => {
  if (!rows.length) return;
  const names = rows.map((p) => p.employee_name).join(", ");
  throw new AppError(code, say(names), status);
};

/**
 * HR ticked these names: each gets a pay line. Everybody is checked again
 * against the figures as they are now, and one who no longer reaches both marks
 * stops the whole batch, by name: a list read ten minutes ago is not a reason
 * to pay somebody.
 */
async function confirm(client, { month: code, employee_ids: chosen, actor = {} }) {
  const state = await month(client, { month: code, actor });
  if (!state.rule.enabled) throw new AppError("BONUS_OFF", "The attendance bonus is off. Turn it on first.", 409);
  const wanted = new Set(chosen.map(String));
  const rows = state.people.filter((p) => wanted.has(String(p.employee_id)));
  if (rows.length < wanted.size) throw new AppError("BONUS_NOT_REACHED", "Somebody you ticked has no attendance recorded that month. Open the list again.", 409);
  for (const p of rows) {
    await reconcile.assertNotOwnDay(client, { employeeId: p.employee_id, actor, entityRef: `employee:${p.employee_id}`, what: "attendance bonus", message: OWN });
  }
  refuse("BONUS_NOT_REACHED", 409, rows.filter((p) => !p.reached), (names) => `No longer at both marks: ${names}. Open the list again.`);
  refuse("BONUS_PAID", 409, rows.filter((p) => p.bonus && p.bonus.status === "PAID"), (names) => `Already paid this bonus: ${names}.`);
  refuse("NO_PAYROLL_LEFT", 422, rows.filter((p) => p.blocked), (names) => `No payroll would pay ${names}: they left, or their company has no payroll in Praxis.`);

  const facts = new Map((await repo.bonusPeople(client, rows.map((p) => p.employee_id))).map((p) => [p.employee_id, p]));
  await atomically(client, async () => {
    const createdBy = await resolveActorId(client, actor.user_id);
    for (const p of rows) {
      const earning = await earningRepo.upsertFromSource(client, {
        employee_id: p.employee_id, entity_id: facts.get(p.employee_id).entity_id, period_code: p.pay_month,
        // Printed on the payslip as it is.
        kind: "BONUS", label: `Attendance bonus, ${monthLabel(code)}`, amount: state.rule.amount,
        source_ref: sourceRef(p.employee_id, code), created_by: createdBy,
      });
      if (!earning) refuse("BONUS_PAID", 409, [p], (names) => `Already paid this bonus: ${names}.`);
      await audit(client, {
        actorUserId: actor.user_id || null, action: events.BONUS_CONFIRMED, moduleKey: events.MODULE, entityRef: `employee:${p.employee_id}`,
        // What it was decided on: the marks, and the two figures as they stood.
        after: { month: code, amount: state.rule.amount, pay_month: p.pay_month, attendance_pct: p.attendance_pct, punctuality_pct: p.punctuality_pct, marks: { attendance_pct: state.rule.attendance_pct, punctuality_pct: state.rule.punctuality_pct } },
      });
    }
    await emitEvent(client, { eventTypeKey: events.BONUS_CONFIRMED, moduleKey: events.MODULE, entityRef: RULE_REF, actorUserId: actor.user_id || null, payload: { month: code, people: rows.length } });
  });
  return month(client, { month: code, actor });
}

/** Take a confirmed bonus back while no validated payroll has paid it. */
async function withdraw(client, { month: code, employee_id: employeeId, actor = {} }) {
  await atomically(client, async () => {
    const taken = await earningRepo.withdrawPending(client, sourceRef(employeeId, code));
    if (!taken) {
      const left = (await earningRepo.bySourceRefs(client, [sourceRef(employeeId, code)]))[sourceRef(employeeId, code)];
      if (left) throw new AppError("BONUS_PAID", "This bonus was already paid in a validated payroll, so it cannot be taken back.", 409);
      throw new AppError("NOT_FOUND", "There is no bonus to take back.", 404);
    }
    await emitEvent(client, { eventTypeKey: events.BONUS_WITHDRAWN, moduleKey: events.MODULE, entityRef: RULE_REF, actorUserId: actor.user_id || null, payload: { month: code } });
    await audit(client, { actorUserId: actor.user_id || null, action: events.BONUS_WITHDRAWN, moduleKey: events.MODULE, entityRef: `employee:${employeeId}`, before: { month: code, amount: Number(taken.amount), pay_month: taken.period_code } });
  });
  return month(client, { month: code, actor });
}

module.exports = { rule, setRule, month, confirm, withdraw, reachedBoth, sourceRef };
