/**
 * Leave / salary-advance / mission requests (MOD-15).
 *
 * ── WHAT CHANGED IN 0696, AND WHY IT MATTERS ───────────────────────────────
 *
 * Before: a request was a name, two unvalidated date strings and a status, and
 * `decide` flipped the status. Nothing counted the days, nothing knew what the
 * employee was entitled to, and an approver therefore approved against nothing.
 *
 * Now a leave request is priced when it is raised — working days between the
 * dates, weekends and public holidays excluded per the leave type, half days at
 * either end — and that number is CHARGED to the employee's entitlement ledger
 * when it is approved. The balance is the sum of signed ledger movements; no
 * column stores it (see the migration for why).
 *
 * ── THE THREE PLACES THIS CAN SAY NO ───────────────────────────────────────
 *
 *   AT REQUEST TIME, on facts about the request itself: no employee, dates that
 *   run backwards, a span that is entirely weekend, a missing sick note for a
 *   type that requires one, or an overlap with leave the same person already
 *   has booked. All of these are the requester's to fix and are refused with
 *   the field named.
 *
 *   AT APPROVAL TIME, on the balance — and it is re-checked here rather than
 *   trusted from request time, because a fortnight can pass between the two and
 *   three other requests can be approved in between. This is the check that did
 *   not exist at all.
 *
 *   NOWHERE, for a type with `allow_negative`. Going into debt is a real
 *   decision an employer is allowed to make; what it must not be is an
 *   accident, so it is a property of the leave type rather than an override on
 *   the button.
 *
 * Leave that starts in a year that has not begun is measured against what the
 * person will have earned by that date (`standing`, TIM-17), so January's leave
 * can be approved in December.
 *
 * Salary advances and missions are NOT leave: they have no type, consume no
 * entitlement and skip all of it. They share this table because they share the
 * request-and-approve shape, which is worth keeping.
 */
"use strict";
const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const repo = require("./leave_allowance.repo");
const events = require("./leave_allowance.events");
const rules = require("./leave.rules");
const leaveCalendar = require("./leave.calendar");
const leaveApproval = require("./leave-approval");
const { unpaidDaysInPeriod } = require("./leave.pay");
const employeeService = require("../../master/employees/employees.service");
const { assertNoPendingChain } = require("../../../services/workflow/pending-guard");
const { makerCheck } = require("../../../services/workflow/maker-checker");
const { tellHr, tellCancelled } = require("./leave-request-notify");
const decisions = require("../../../services/workflow/decisions");

const base = makeService({ repo, moduleKey: events.MODULE, entity: "leave_allowance", events });

const ref = (id) => `leave_allowance:${id}`;
const yearOf = (isoDate) => {
  const p = rules.parseDate(isoDate);
  return p ? p.y : new Date().getUTCFullYear();
};

const round = (n) => Math.round(n * 100) / 100;

/**
 * What a request may say. Anything else a caller sends (a status, a day count,
 * who decided it) is dropped here, whichever door it came through: the route,
 * the employee's own route or Praxis AI. Before, `status: "APPROVED"` in the
 * body was stored as sent, which approved leave with nobody approving it and
 * nothing taken off the balance (TIM-02).
 */
const REQUEST_FIELDS = [
  "employee_id", "kind", "leave_type_id", "starts_on", "ends_on",
  "half_day_start", "half_day_end", "reason", "document_vault_id", "amount",
];
const requestOnly = (data = {}) =>
  Object.fromEntries(REQUEST_FIELDS.filter((k) => data[k] !== undefined).map((k) => [k, data[k]]));

const isLeave = (kind) => (kind || "leave") === "leave";
const isMission = (kind) => kind === "mission";

/** What the clash is, in words: "a requested request" said nothing. */
const CLASH_STATE = { REQUESTED: "requested", APPROVED: "approved", TAKEN: "taken" };

/**
 * The refusal for a request that overlaps live leave, read as a sentence:
 * "Overlaps leave already requested from 21/12/2026 to 24/12/2026." Dates are
 * day-first because the dialog prints this as it is.
 */
function overlapMessage(clash) {
  const state = CLASH_STATE[clash.status] || "booked";
  return `Overlaps leave already ${state} from ${rules.dayFirst(clash.starts_on)} to ${rules.dayFirst(clash.ends_on)}.`;
}

/** The days a request consumes for this person, one by one, or null for dates
 *  that make no span. Their own week and the Working Calendar decide (TIM-08). */
async function portionsFor(client, data, type, employee) {
  return rules.dayPortions({
    starts_on: data.starts_on,
    ends_on: data.ends_on,
    counts_working_days: type ? type.counts_working_days : true,
    half_day_start: data.half_day_start,
    half_day_end: data.half_day_end,
    isWorking: await leaveCalendar.workingDayOf(client, employee),
  });
}

/** The two ways a pair of dates can be wrong, with the field named. */
function assertSpan(portions) {
  if (portions === null) {
    throw new AppError("VALIDATION_ERROR", "Check the dates on this request", 422, {
      ends_on: ["The end date must be on or after the start date."],
    });
  }
  if (!portions.length) {
    // Every day in the span is a day off. Approving it would charge nothing and
    // mean nothing, and it is nearly always a typo.
    throw new AppError("VALIDATION_ERROR", "That span contains no working days", 422, {
      starts_on: [NO_WORKING_DAYS],
    });
  }
}
const NO_WORKING_DAYS = "Every day in that span is a day off or a public holiday. Check the dates.";

/**
 * Price a request: how many days it consumes, refusing rather than guessing.
 * Returns the day count; throws with the offending field named.
 */
async function priceRequest(client, data, type, employee) {
  const portions = await portionsFor(client, data, type, employee);
  assertSpan(portions);
  return rules.sumDays(portions);
}

/** Dates that clash with leave or a mission already booked for this person. */
async function assertNoClash(client, data, { exceptId = null } = {}) {
  const existing = await repo.overlappingRequests(client, { employeeId: data.employee_id, ...(exceptId ? { exceptId } : {}) });
  const clash = existing.find((r) => rules.overlaps(r, data));
  if (clash) {
    throw new AppError("LEAVE_OVERLAP", "This overlaps leave already booked for that person", 409, {
      starts_on: [overlapMessage(clash)],
    });
  }
}

/** Maternity is a mother's and paternity a father's. The form hides what does
 *  not apply; the server holds the rule too (TIM-37). */
function assertApplies(type, employee) {
  if (!employee || rules.appliesTo(type, employee.gender)) return;
  throw new AppError("VALIDATION_ERROR", `${type.name} does not apply to this person`, 422, {
    leave_type_id: [`${type.name} does not apply to this person. Choose another type.`],
  });
}

/** The balance for one employee/type/year, folded from the ledger. */
async function balance(client, { employeeId, leaveTypeId, year }) {
  const entries = await repo.ledgerFor(client, { employeeId, leaveTypeId, year });
  return rules.balanceFrom(entries);
}

const todayIso = () => new Date().toISOString().slice(0, 10);

/** Today on the company's own clock: what "already taken" is measured from. */
async function localToday(client) {
  const reconcile = require("../attendance/attendance.reconcile");
  const { localDate } = require("../attendance/attendance.rules");
  return localDate(new Date(), await reconcile.timezoneOf(client));
}

/**
 * What a person has for this type of leave in the year the leave falls in, on
 * the day it starts. One function, so the form's "7 left", the Leave list's
 * balance and the check at approval can never be three different numbers.
 *
 * `limited: false` for a type with no set number of days (unpaid leave): there
 * is nothing to run out of, so there is no balance to show (TIM-43).
 * `projected: true` for a year that has not begun: `accrued` is what will have
 * been earned by `by` (rules.projectBalance).
 */
async function standing(client, { employee, type, by }) {
  const day = rules.isoOf(by) || todayIso();
  const year = Number(day.slice(0, 4));
  const thisYear = Number(todayIso().slice(0, 4));
  if (rules.grantKind(type) === "none") return { limited: false, year, projected: false, ...rules.balanceFrom([]) };
  const read = (y) => repo.ledgerFor(client, { employeeId: employee.employee_id, leaveTypeId: type.leave_type_id, year: y });
  const entries = await read(year);
  if (year <= thisYear) return { limited: true, year, projected: false, ...rules.balanceFrom(entries) };
  const override = await repo.findOverride(client, { employeeId: employee.employee_id, leaveTypeId: type.leave_type_id });
  const carries = Number(type.max_carryover_days) > 0 && year === thisYear + 1;
  const now = carries ? rules.balanceFrom(await read(thisYear)) : null;
  return {
    limited: true,
    year,
    projected: true,
    ...rules.projectBalance({
      type, override, hired_on: employee.hired_on, entries, year, by: day,
      thisYear: now ? { year: thisYear, balance: now.balance } : null,
    }),
  };
}

/**
 * Leave decided or cancelled after the day has passed changes what that day
 * was (TIM-06): Monday's sick leave approved on Wednesday turns Monday's Absent
 * into On Leave, and leave given back turns On Leave into whatever really
 * happened. The nightly run only settles yesterday, so the person's own past
 * days in the span are settled again here, and nobody else's.
 *
 * Best effort inside the decision: a day that cannot be settled must not undo
 * the approval, and Run a Day Again still can.
 */
async function resettleDays(client, { employeeId, from, to, actor = {} }) {
  const start = rules.isoOf(from);
  const end = rules.isoOf(to);
  if (!employeeId || !start || !end) return 0;
  const { bestEffort } = require("../attendance/attendance.best-effort");
  const reconcile = require("../attendance/attendance.reconcile");
  try {
    return await bestEffort(client, "leave_resettle", async () => {
      const yesterday = rules.shiftIso(await localToday(client), -1);
      const last = end < yesterday ? end : yesterday;
      let done = 0;
      // A year is the longest leave there is; a mistyped 2016 must not run ten.
      for (let day = start; day <= last && done < 366; day = rules.shiftIso(day, 1)) {
        await reconcile.reconcileDate(client, { date: day, actor, employeeIds: [employeeId], quiet: true });
        done += 1;
      }
      return done;
    });
  } catch (err) {
    logger.error({ err, employeeId, from: start, to: end }, "[leave] could not settle the days this decision changed");
    return 0;
  }
}

/**
 * Annual leave waits for the first year of service (Labour Code art. 92;
 * owner, 16 Dec 2026, no exceptions). Days accrue from the first month; this
 * only refuses leave that STARTS before the first anniversary, and says from
 * when it can be taken. Other leave types are never held back.
 */
async function assertServiceYear(client, type, employeeId, startsOn) {
  if (!type || String(type.code).toUpperCase() !== "ANNUAL") return;
  const emp = await repo.employeeFacts(client, employeeId);
  const from = emp && rules.firstAnniversary(emp.hired_on);
  const start = rules.parseDate(startsOn);
  if (!from || !start) return;
  const startIso = `${start.y}-${String(start.m).padStart(2, "0")}-${String(start.d).padStart(2, "0")}`;
  if (startIso >= from) return;
  const when = rules.dayFirst(from);
  throw new AppError(
    "LEAVE_FIRST_YEAR",
    `Annual leave can be taken from ${when}, one year after starting on ${rules.dayFirst(emp.hired_on)}.`,
    422,
    { starts_on: [`Annual leave can be taken from ${when}. Days are still earned every month until then.`] },
  );
}

/** Run accrual now for some people and types, so a settings change shows in
 *  the balance at once rather than after the nightly job. */
async function accrueNow(client, { employees, types }) {
  const { accrueEmployee } = require("./leave.accrual");
  const upto = todayIso();
  const year = Number(upto.slice(0, 4));
  for (const emp of employees) {
    for (const type of types) await accrueEmployee(client, { emp, type, upto, year });
  }
}

/** Who a personal allowance may be set on, and of what type: the person must
 *  exist and be active, the type must have an allowance to change. */
async function overrideTarget(client, { employeeId, leaveTypeId }) {
  const emp = await repo.employeeFacts(client, employeeId);
  if (!emp || !emp.is_active) {
    throw new AppError("VALIDATION_ERROR", "Choose an active employee", 422, { employee_id: ["Choose an active employee."] });
  }
  const type = await repo.findType(client, leaveTypeId);
  if (!type) throw new AppError("NOT_FOUND", "Leave type not found", 404);
  if (rules.grantKind(type) === "none") {
    throw new AppError("VALIDATION_ERROR", `${type.name} has no allowance to change`, 422, {
      leave_type_id: [`${type.name} has no set number of days. Choose another type.`],
    });
  }
  return { emp, type };
}

module.exports = {
  ...base,

  /* ── Catalogues ─────────────────────────────────────────────────────────── */

  /** One page of the caller's own requests with the total (My HR, Leave), each
   *  waiting one saying whose turn it is. */
  async minePage(client, employeeId, q = {}, viewer = {}) {
    if (!employeeId) return { rows: [], total: 0 };
    const out = await repo.pageFor(client, employeeId, q);
    await leaveApproval.attach(client, out.rows, viewer);
    return out;
  },

  listTypes: (client, q = {}) => repo.listTypes(client, { includeInactive: q.include_inactive === "true" }),
  listHolidays: (client, q = {}) => repo.listHolidays(client, { includeInactive: q.include_inactive === "true" }),

  async createType(client, { data, actor = {} }) {
    const existing = await repo.findTypeByCode(client, data.code);
    if (existing) throw new AppError("DUPLICATE", `A leave type with code ${data.code} already exists`, 409);
    const row = await repo.insertType(client, data);
    await audit(client, { actorUserId: actor.user_id || null, action: "leave_type.created", moduleKey: events.MODULE, entityRef: `leave_type:${row.leave_type_id}`, after: row });
    return row;
  },

  async updateType(client, { id, patch, actor = {} }) {
    const before = await repo.findType(client, id);
    if (!before) return null;
    const row = await repo.updateType(client, id, patch);
    await audit(client, { actorUserId: actor.user_id || null, action: "leave_type.updated", moduleKey: events.MODULE, entityRef: `leave_type:${id}`, before, after: row });
    // A changed yearly allowance reaches this year's balances now (15450). A
    // monthly rate applies from the next month credited: a month already
    // earned is never re-priced.
    const moved = ["accrual_days_per_month", "max_days_per_year", "is_active"].some(
      (k) => patch[k] !== undefined && String(patch[k]) !== String(before[k]));
    if (row && row.is_active && moved) {
      await accrueNow(client, { employees: await repo.accrualRoster(client), types: [row] });
    }
    return row;
  },

  /* ── Personal allowances (15450) ────────────────────────────────────────── */

  listOverrides: (client, q = {}) => repo.listOverrides(client, { employeeId: q.employee_id || null }),

  /**
   * Give one person their own allowance of one leave type, from a date, with a
   * reason (owner, 16 Dec 2026). Setting it again replaces it. A date in the
   * past tops up the months since (this year), at once.
   */
  async setOverride(client, { data, actor = {} }) {
    const { emp, type } = await overrideTarget(client, { employeeId: data.employee_id, leaveTypeId: data.leave_type_id });
    const before = await repo.findOverride(client, { employeeId: emp.employee_id, leaveTypeId: type.leave_type_id });
    const row = await repo.upsertOverride(client, {
      employee_id: emp.employee_id,
      leave_type_id: type.leave_type_id,
      days: data.days,
      effective_from: data.effective_from,
      reason: String(data.reason).trim(),
      actor_id: await resolveActorId(client, actor.user_id),
    });
    await audit(client, { actorUserId: actor.user_id || null, action: "leave_override.set", moduleKey: events.MODULE, entityRef: `employee:${emp.employee_id}`, before, after: row });
    await accrueNow(client, { employees: [emp], types: [type] });
    return row;
  },

  /** Back to the company default. The months it topped up this year go back
   *  too, so a mistaken allowance leaves nothing behind. */
  async removeOverride(client, { id, actor = {} }) {
    const before = await repo.findOverrideById(client, id);
    if (!before) return null;
    await repo.deleteOverride(client, id);
    await audit(client, { actorUserId: actor.user_id || null, action: "leave_override.removed", moduleKey: events.MODULE, entityRef: `employee:${before.employee_id}`, before });
    const emp = await repo.employeeFacts(client, before.employee_id);
    const type = await repo.findType(client, before.leave_type_id);
    if (emp && emp.is_active && type) await accrueNow(client, { employees: [emp], types: [type] });
    return before;
  },

  async addHoliday(client, { data, actor = {} }) {
    const row = await repo.insertHoliday(client, data);
    await audit(client, { actorUserId: actor.user_id || null, action: "public_holiday.added", moduleKey: events.MODULE, entityRef: `public_holiday:${row.public_holiday_id}`, after: row });
    return row;
  },

  async removeHoliday(client, { id, actor = {} }) {
    const row = await repo.deactivateHoliday(client, id);
    if (!row) return null;
    await audit(client, { actorUserId: actor.user_id || null, action: "public_holiday.removed", moduleKey: events.MODULE, entityRef: `public_holiday:${id}`, after: row });
    return row;
  },

  /* ── Balances ───────────────────────────────────────────────────────────── */

  /**
   * Every leave type's balance for one employee, for a year. This is what the
   * request form shows BEFORE somebody types a date — the number that was
   * missing from the whole product.
   */
  async balances(client, { employeeId, year = null }) {
    const y = year || new Date().getUTCFullYear();
    const emp = await repo.employeeFacts(client, employeeId);
    // Maternity is a mother's and paternity a father's (15450): a type this
    // person cannot take is not a balance to show them.
    const types = (await repo.listTypes(client)).filter((t) => rules.appliesTo(t, emp && emp.gender));
    const entries = await repo.ledgerFor(client, { employeeId, year: y });
    const anniversary = emp ? rules.firstAnniversary(emp.hired_on) : null;
    return types.map((t) => {
      const mine = entries.filter((e) => e.leave_type_id === t.leave_type_id);
      return {
        // False for a type with no set number of days (unpaid): "0 days left"
        // in red is not a fact about it (TIM-43).
        limited: rules.grantKind(t) !== "none",
        leave_type_id: t.leave_type_id,
        code: t.code,
        name: t.name,
        is_paid: t.is_paid,
        allow_negative: t.allow_negative,
        requires_document: t.requires_document,
        max_days_per_year: t.max_days_per_year,
        // Annual leave can be taken from this date (art. 92). Null for every
        // other type, and when the hire date is unknown.
        available_from: String(t.code).toUpperCase() === "ANNUAL" ? anniversary : null,
        period_year: y,
        ...rules.balanceFrom(mine),
      };
    });
  },

  /** The movements themselves — "where did that number come from?" */
  ledger: (client, { employeeId, leaveTypeId = null, year = null }) =>
    repo.ledgerFor(client, { employeeId, leaveTypeId, year }),

  /**
   * A manual correction. Requires a note, because a balance moved by hand with
   * no stated reason is exactly the entry an employee will later contest and
   * nobody will be able to explain.
   */
  async adjust(client, { employeeId, leaveTypeId, days, note, year = null, actor = {} }) {
    if (!note || !String(note).trim()) {
      throw new AppError("VALIDATION_ERROR", "An adjustment needs a reason", 422, {
        note: ["Say why the balance is being changed."],
      });
    }
    const type = await repo.findType(client, leaveTypeId);
    if (!type) throw new AppError("NOT_FOUND", "Leave type not found", 404);
    const row = await repo.insertLedger(client, {
      employee_id: employeeId,
      leave_type_id: leaveTypeId,
      period_year: year || new Date().getUTCFullYear(),
      kind: "ADJUSTMENT",
      days,
      note: String(note).trim(),
      // Resolved against THIS schema: app_user lives in live, and a sandbox
      // session's user id is not a row here — the FK would raise 23503 and take
      // the whole adjustment down (DATA 2.4).
      created_by: await resolveActorId(client, actor.user_id),
    });
    await audit(client, { actorUserId: actor.user_id || null, action: "leave.adjusted", moduleKey: events.MODULE, entityRef: `employee:${employeeId}`, after: row });
    return row;
  },

  /* ── Requests ───────────────────────────────────────────────────────────── */

  /**
   * A request is always bound to an active employee (HR integrity), and a leave
   * request is priced and checked for clashes before it is stored.
   */
  /**
   * File the document a leave request carries (tracker APR-03), BEFORE the
   * request exists: the request form uploads on Save, then sends the returned
   * id with the request. Filed on the employee, so it is theirs whatever
   * becomes of the request, and create() accepts only a document of that
   * employee, so one person cannot attach another's file.
   */
  async uploadEvidence(client, { employeeId, file, slug, actor = {} }) {
    if (!employeeId) throw new AppError("NO_EMPLOYEE", "No employee record on this account", 422);
    if (!file) throw new AppError("BAD_FILE", "Choose the document to attach", 400);
    await employeeService.assertActive(client, employeeId);
    const vault = require("../../vault/document_vault/document_vault.service");
    const doc = await vault.createDocument(client, {
      entityRef: `employee:${employeeId}`,
      docType: "LEAVE_EVIDENCE",
      file,
      originalName: file.originalname || null,
      fileContext: "Leave evidence",
      maxBytes: EVIDENCE_MAX_BYTES,
      allowedTypes: EVIDENCE_TYPES,
      sniff: true,
      slug,
      actor,
    });
    return { doc_id: doc.doc_id, file_name: doc.file_name || file.originalname || null };
  },

  /** Self-service request — the employee is the caller, never the body. */
  async createMine(client, { data, actor = {} }) {
    if (!actor.employee_id) throw new AppError("NO_EMPLOYEE", "No employee record on this account", 422);
    return this.create(client, { data: { ...data, employee_id: actor.employee_id }, actor });
  },

  async create(client, { data: sent, actor = {} }) {
    const data = { ...requestOnly(sent), status: "REQUESTED" };
    if (!data.employee_id) {
      // Was optional in the validator, which allowed a request attached to
      // nobody — unapprovable, uncountable, and invisible in My HR.
      throw new AppError("VALIDATION_ERROR", "A request needs an employee", 422, {
        employee_id: ["Choose who this is for."],
      });
    }
    await employeeService.assertActive(client, data.employee_id);
    if (isMission(data.kind)) return createMission(client, { data, actor });
    if (!isLeave(data.kind)) return base.create(client, { data, actor });

    const type = data.leave_type_id
      ? await repo.findType(client, data.leave_type_id)
      : await repo.findTypeByCode(client, "ANNUAL");
    if (!type) throw new AppError("NOT_FOUND", "Leave type not found", 404);
    if (!type.is_active) {
      throw new AppError("VALIDATION_ERROR", `${type.name} is no longer offered`, 422, {
        leave_type_id: ["Choose an active leave type."],
      });
    }
    const employee = await repo.employeeFacts(client, data.employee_id);
    assertApplies(type, employee);
    if (type.requires_document && !data.document_vault_id) {
      throw new AppError("VALIDATION_ERROR", `${type.name} needs supporting evidence`, 422, {
        document_vault_id: [`Attach the document ${type.name.toLowerCase()} requires.`],
      });
    }
    if (data.document_vault_id) await assertEmployeeDocument(client, data.document_vault_id, data.employee_id);
    await assertServiceYear(client, type, data.employee_id, data.starts_on);

    const days = await priceRequest(client, data, type, employee);

    // Booked twice over the same dates is the commonest data error here, and it
    // double-charges the balance. Checked against live requests only — a
    // rejected or cancelled one occupies no calendar.
    await assertNoClash(client, data);

    const row = await base.create(client, {
      data: { ...data, leave_type_id: type.leave_type_id, days },
      actor,
    });
    await announce(client, { row, typeName: type.name, actor });
    return row;
  },

  /**
   * What a request WOULD cost, before it is sent (TIM-42): the days it uses,
   * the year they come from, and what is left after. Says what is wrong with
   * the dates in the same words the refusal would use, and never throws for
   * them: the person is still typing.
   */
  async quote(client, { data }) {
    const employee = data.employee_id ? await repo.employeeFacts(client, data.employee_id) : null;
    if (!employee) throw new AppError("NOT_FOUND", "Employee not found", 404);
    const type = data.leave_type_id
      ? await repo.findType(client, data.leave_type_id)
      : await repo.findTypeByCode(client, "ANNUAL");
    if (!type) throw new AppError("NOT_FOUND", "Leave type not found", 404);

    const portions = await portionsFor(client, data, type, employee);
    const days = portions === null ? null : rules.sumDays(portions);
    const has = await standing(client, { employee, type, by: data.starts_on });
    let problem = null;
    if (days === 0) problem = NO_WORKING_DAYS;
    else if (days !== null) {
      const existing = await repo.overlappingRequests(client, { employeeId: employee.employee_id });
      const clash = existing.find((r) => rules.overlaps(r, data));
      if (clash) problem = overlapMessage(clash);
    }
    return {
      days,
      year: has.year,
      is_paid: type.is_paid,
      limited: has.limited,
      allow_negative: type.allow_negative,
      projected: has.projected,
      // Leave that starts in a year to come is measured on the day it starts.
      by: has.projected ? rules.isoOf(data.starts_on) : null,
      available: has.limited ? has.balance : null,
      left: has.limited && days !== null ? round(has.balance - days) : null,
      earned: round(has.accrued + has.carried),
      taken: has.taken,
      returned: has.returned,
      opening: has.opening,
      adjustments: has.adjustments,
      available_from: String(type.code).toUpperCase() === "ANNUAL" ? rules.firstAnniversary(employee.hired_on) : null,
      problem,
    };
  },

  /** Re-price when the dates, the half days or the type move. */
  async update(client, { id, patch: sent, actor = {} }) {
    const patch = requestOnly(sent);
    const before = await repo.findById(client, id);
    if (!before) return null;
    if (before.status !== "REQUESTED") {
      throw new AppError("INVALID_TRANSITION", `A ${before.status.toLowerCase()} request can no longer be edited`, 422);
    }
    const kind = patch.kind ?? before.kind;
    const merged = { ...before, ...patch };
    if (isMission(kind)) {
      assertMissionDates(merged);
      await assertNoClash(client, merged, { exceptId: id });
    }
    if (!isLeave(kind)) return base.update(client, { id, patch, actor });

    const type = await repo.findType(client, merged.leave_type_id);
    const employee = await repo.employeeFacts(client, merged.employee_id);
    assertApplies(type, employee);
    await assertServiceYear(client, type, merged.employee_id, merged.starts_on);
    const days = await priceRequest(client, merged, type, employee);
    await assertNoClash(client, merged, { exceptId: id });
    return base.update(client, { id, patch: { ...patch, days }, actor });
  },

  /* ── Reading one request, and whose turn it is ──────────────────────────── */

  /**
   * HR's list, with what each decision needs beside it: what the person has in
   * the year of the leave, and which step is waiting on whom (TIM-01, TIM-18).
   */
  async deskList(client, q = {}, viewer = {}) {
    const rows = await base.list(client, q);
    await leaveApproval.attach(client, rows, viewer);
    await attachStanding(client, rows);
    return rows;
  },

  /** One request in full, for HR on the Leave screen. */
  async detail(client, { id, viewer = {} }) {
    const row = await repo.findDetail(client, id);
    if (!row) return null;
    await leaveApproval.attach(client, [row], viewer);
    await attachStanding(client, [row]);
    return row;
  },

  /**
   * One request in full, for whoever its waiting step is on (TIM-18). A line
   * manager holds no Leave right, so Approvals could show them a name and two
   * dates and nothing to decide on. The approval itself is the permission: the
   * step names them, or their role, and `can_act` says so.
   */
  async forApprover(client, { taskId, viewer = {}, canView = false }) {
    const leaveId = await repo.leaveIdForTask(client, taskId);
    if (!leaveId) throw new AppError("NOT_FOUND", "Leave request not found", 404);
    const row = await this.detail(client, { id: leaveId, viewer });
    if (!row) throw new AppError("NOT_FOUND", "Leave request not found", 404);
    const theirs = row.approval && String(row.approval.approval_task_id) === String(taskId) && row.approval.can_act;
    if (!theirs && !canView && viewer.is_ceo !== true) {
      throw new AppError("PERMISSION_DENIED", "This request is waiting on someone else.", 403);
    }
    return row;
  },

  /** The document a request carries, once the caller may read the request. */
  async documentOf(client, row) {
    if (!row || !row.document_vault_id) throw new AppError("NOT_FOUND", "No document on this request", 404);
    const vault = require("../../vault/document_vault/document_vault.service");
    return vault.fetchBytes(client, row.document_vault_id);
  },

  /**
   * Approve or reject. Approving LEAVE charges the ledger — this is the moment
   * entitlement is actually consumed, and the balance is re-checked here rather
   * than trusted from request time.
   *
   * One transaction, with the request locked: two people pressing Approve in
   * the same second used to read it as waiting twice and take the days twice
   * (TIM-36).
   */
  async decide(client, { id, status, note = null, actor = {}, viaChain = false }) {
    return atomically(client, async () => {
      await repo.lockRequest(client, id);
      const before = await repo.findById(client, id);
      if (!before) return null;
      // Deciding directly while a chain is live would skip it (W4). Checked before
      // the status guard below so the message names the real reason.
      await assertNoPendingChain(client, ref(id), { viaChain, what: "leave request" });
      if (before.status !== "REQUESTED") {
        // Idempotent: if an approval chain already moved it, don't error.
        if (before.status === status) return before;
        throw new AppError("INVALID_TRANSITION", `Request already ${before.status}`, 422);
      }
      // Maker-checker on HR's direct decision (tracker APR-04). A chain applies
      // the rule in the engine; deciding directly used to skip it, so HR could
      // approve leave they raised, or their own. The CEO may, and it is logged.
      if (!viaChain) await assertNotOwnLeave(client, before, actor);

      // A refusal says why, here as in Approvals (TIM-26): the employee reads it
      // in My HR to know what to change. The chain has asked for it already, and
      // its answer is on the step that refused.
      let why = String(note || "").trim();
      if (viaChain && status === "REJECTED" && !why) why = await repo.refusalNote(client, ref(id));

      if (status === "APPROVED" && isLeave(before.kind) && before.leave_type_id) {
        await chargeEntitlement(client, before, actor);
      }

      const row = await repo.update(client, id, {
        status,
        // See `adjust` above — decided_by REFERENCES app_user, which is a live
        // table, and this row may be written in sandbox.
        decided_by: await resolveActorId(client, actor.user_id),
        decided_at: new Date().toISOString(),
        ...(why ? { decision_note: why } : {}),
      });
      await emitEvent(client, { eventTypeKey: events.DECIDED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id });
      // Off the list; the employee (and whoever filed it) told, unless the chain
      // that decided it has told them already.
      await decisions.settle(client, ref(id), { approved: status === "APPROVED", actor, note: why || null, notifyRequester: !viaChain });
      await audit(client, { actorUserId: actor.user_id, action: events.DECIDED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
      if (status === "APPROVED" && (isLeave(before.kind) || isMission(before.kind))) {
        await resettleDays(client, { employeeId: before.employee_id, from: before.starts_on, to: before.ends_on, actor });
      }
      return row;
    });
  },

  /**
   * An employee cancels their OWN request (owner, 4 Dec 2026): a pending one is
   * withdrawn, an approved one gives its days back, and either needs a note.
   *
   * Someone else's request is a 404, not a 403: whether it exists is not theirs
   * to learn. Leave that has already ended is HR's to change, because giving
   * back days that were taken is a correction, not a change of plan.
   */
  async cancelMine(client, { id, note, actor = {} }) {
    if (!actor.employee_id) throw new AppError("NO_EMPLOYEE", "No employee record on this account", 422);
    const row = await repo.findById(client, id);
    if (!row || row.employee_id !== actor.employee_id) {
      throw new AppError("NOT_FOUND", "Leave request not found", 404);
    }
    const ends = rules.isoOf(row.ends_on);
    if (row.status === "APPROVED" && isLeave(row.kind) && ends && ends < (await localToday(client))) {
      throw new AppError("INVALID_TRANSITION", "That leave has already ended. Ask HR to change it.", 422);
    }
    return this.cancel(client, { id, note, actor });
  },

  /**
   * Give the days back.
   *
   * APPROVED used to be terminal, so an employee whose plans changed left a
   * standing booking that consumed nothing but which everyone had to remember.
   * Cancelling posts the OPPOSITE ledger entry rather than deleting the
   * consumption — the record should show that leave was booked and returned,
   * not pretend it never happened.
   *
   * Leave that has STARTED ends the day before today, and only the days not
   * taken come back (TIM-07): Monday to Friday cancelled on Friday returns one
   * day, not five. The request stays Approved for the days that were taken, so
   * Attendance and pay still read them as leave. HR can give every day back,
   * which cancels the whole request, but has to say so (`giveBack: "ALL"`):
   * that is a correction (the leave was never really taken), not a change of
   * plan, and it is the only way to undo leave that is already over.
   */
  async cancel(client, { id, note, giveBack = "UNTAKEN", actor = {} }) {
    return atomically(client, async () => {
      await repo.lockRequest(client, id);
      const before = await repo.findById(client, id);
      if (!before) return null;
      if (!["REQUESTED", "APPROVED"].includes(before.status)) {
        throw new AppError("INVALID_TRANSITION", `A ${before.status.toLowerCase()} request cannot be cancelled`, 422);
      }
      // The route validates this; the service refuses it too, because the AI and
      // any later caller reach this function without the route.
      const why = String(note || "").trim();
      if (why.length < 3) {
        throw new AppError("VALIDATION_ERROR", "Say why this leave is being cancelled", 422, {
          note: ["Say why this leave is being cancelled."],
        });
      }
      const type = before.leave_type_id ? await repo.findType(client, before.leave_type_id) : null;
      const today = await localToday(client);
      const cut = before.status === "APPROVED" && giveBack !== "ALL" ? await earlyEnd(client, before, { type, today }) : null;
      if (cut && cut.over) {
        throw new AppError(
          "LEAVE_ALREADY_TAKEN",
          "That leave is already over. To cancel it, say that every day goes back to the balance.",
          409,
          { give_back: ["That leave is already over. Say that every day goes back, or keep it."] },
        );
      }

      const by = await resolveActorId(client, actor.user_id);
      const charged = before.status === "APPROVED" && isLeave(before.kind) && type && Number(before.days) > 0;
      const returned = charged ? round(Number(before.days) - (cut ? cut.taken : 0)) : 0;
      // Days going back to a year that has closed would lapse the same night
      // (use it or lose it), so a type earned month by month gets them in the
      // year that is open (TIM-37). A yearly allowance stays with its year.
      const chargedYear = yearOf(before.starts_on);
      const openYear = Number(today.slice(0, 4));
      const year = chargedYear < openYear && type && rules.grantKind(type) === "monthly" ? openYear : chargedYear;
      if (returned > 0) {
        await repo.insertLedger(client, {
          employee_id: before.employee_id,
          leave_type_id: before.leave_type_id,
          period_year: year,
          kind: "RETURNED",
          days: returned,
          leave_request_id: id,
          note: cut ? `Ended early on ${rules.dayFirst(cut.lastDay)}: ${why}` : `Cancelled after approval: ${why}`,
          created_by: by,
        });
      }
      const row = await repo.update(client, id, {
        ...(cut
          ? {
            ends_on: cut.lastDay,
            half_day_end: false,
            ...(isLeave(before.kind) ? { days: cut.taken } : {}),
            // What was approved is kept: the first cut sets it, a second does not move it.
            booked_ends_on: before.booked_ends_on || before.ends_on,
            booked_days: before.booked_days || before.days || null,
          }
          : { status: "CANCELLED" }),
        cancelled_at: new Date().toISOString(),
        cancel_note: why,
        cancelled_by: by,
      });
      // A withdrawn request leaves nothing waiting in anyone's approvals queue
      // (tracker APR-05): its open task closes in the same transaction.
      await require("../../../services/workflow/executor").closeForEntity(client, ref(id), {
        note: `Closed because the request was cancelled: ${why}`,
      });
      await emitEvent(client, { eventTypeKey: events.CANCELLED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id });
      await audit(client, {
        actorUserId: actor.user_id || null,
        action: cut ? "leave_allowance.ended_early" : "leave_allowance.cancelled",
        moduleKey: events.MODULE, entityRef: ref(id), before, after: row,
      });
      // The days given back are ordinary days again, in Attendance too.
      if (before.status === "APPROVED") {
        await resettleDays(client, {
          employeeId: before.employee_id,
          from: cut ? rules.shiftIso(cut.lastDay, 1) : before.starts_on,
          to: before.ends_on,
          actor,
        });
      }

      // The employee and HR hear what happened to the days, in the same
      // transaction as the days coming back (best effort: see tellCancelled).
      const after = returned > 0
        ? await balance(client, { employeeId: before.employee_id, leaveTypeId: before.leave_type_id, year })
        : null;
      await tellCancelled(client, {
        row: cut ? { ...row, starts_on: before.starts_on, ends_on: before.ends_on } : row,
        typeName: type ? type.name : isMission(before.kind) ? "mission" : null,
        returned,
        balance: after && type && rules.grantKind(type) !== "none" ? after.balance : null,
        note: why,
        endedOn: cut ? cut.lastDay : null,
        actor,
      });
      return row;
    });
  },

  /** For Payroll: approved unpaid working days per person in a period. */
  unpaidDaysInPeriod,
};

/**
 * Where leave that has started ends if it is cancelled today: the day before.
 * Null when nothing has been taken yet (cancel the whole request); `over: true`
 * when every counted day has passed.
 */
async function earlyEnd(client, request, { type, today }) {
  const starts = rules.isoOf(request.starts_on);
  const ends = rules.isoOf(request.ends_on);
  if (!starts || !ends || starts >= today) return null;
  if (ends < today) return { over: true };
  const lastDay = rules.shiftIso(today, -1);
  if (!isLeave(request.kind) || !type) return { lastDay, taken: null };
  const portions = await portionsFor(client, request, type, await repo.employeeFacts(client, request.employee_id));
  // Bounded by what was charged: a calendar edited since must not hand back
  // more, or less, than this request took.
  const taken = Math.min(rules.sumDays((portions || []).filter((p) => p.date <= lastDay)), Number(request.days) || 0);
  return taken > 0 ? { lastDay, taken } : null;
}

/** A mission has to say when (TIM-20): the clock and the calendar read it. */
function assertMissionDates(data) {
  const starts = rules.isoOf(data.starts_on);
  const ends = rules.isoOf(data.ends_on);
  const missing = {
    ...(starts ? {} : { starts_on: ["Say when the mission starts."] }),
    ...(ends ? {} : { ends_on: ["Say when the mission ends."] }),
  };
  if (Object.keys(missing).length) {
    throw new AppError("VALIDATION_ERROR", "A mission needs its dates", 422, missing);
  }
  if (ends < starts) {
    throw new AppError("VALIDATION_ERROR", "Check the dates on this request", 422, {
      ends_on: ["The end date must be on or after the start date."],
    });
  }
}

/** A mission is work somewhere else: no leave type, no balance, but dates, no
 *  clash with leave, and HR told, exactly as for leave (TIM-20). */
async function createMission(client, { data, actor }) {
  assertMissionDates(data);
  await assertNoClash(client, data);
  const row = await base.create(client, { data, actor });
  await announce(client, { row, typeName: null, actor });
  return row;
}

/**
 * On the Approvals list and in Awaiting Me even with no chain bound to leave:
 * HR's direct decision is still a decision somebody is waiting on. A chain that
 * opened its own task keeps it (open() finds it). HR is told by tellHr (B-07):
 * at once, by name and dates, including the HR people the chain does not name.
 */
async function announce(client, { row, typeName, actor }) {
  await decisions.open(client, {
    entityRef: ref(row.leave_request_id), moduleKey: events.MODULE,
    label: row.kind === "mission" ? "Mission request" : "Leave request",
    requestedBy: actor.user_id || null, notify: false,
  });
  await tellHr(client, { row, typeName, actor });
}

/** `standing` on every leave row still waiting: what the person has for that
 *  type, in the year of the leave. One read per person, type and year. */
async function attachStanding(client, rows = []) {
  const waiting = rows.filter((r) => r.status === "REQUESTED" && isLeave(r.kind) && r.leave_type_id && r.employee_id);
  const types = new Map();
  const people = new Map();
  const known = new Map();
  for (const r of waiting) {
    if (!types.has(r.leave_type_id)) types.set(r.leave_type_id, await repo.findType(client, r.leave_type_id));
    if (!people.has(r.employee_id)) people.set(r.employee_id, await repo.employeeFacts(client, r.employee_id));
    const type = types.get(r.leave_type_id);
    const employee = people.get(r.employee_id);
    if (!type || !employee) continue;
    const key = [r.employee_id, r.leave_type_id, rules.isoOf(r.starts_on)].join(":");
    if (!known.has(key)) known.set(key, await standing(client, { employee, type, by: r.starts_on }));
    const has = known.get(key);
    r.standing = {
      limited: has.limited, year: has.year, projected: has.projected,
      available: has.limited ? has.balance : null,
      left: has.limited ? round(has.balance - (Number(r.days) || 0)) : null,
      allow_negative: type.allow_negative,
    };
  }
  return rows;
}

const EVIDENCE_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
const EVIDENCE_MAX_BYTES = 15 * 1024 * 1024;

/** A leave request may carry only a document filed on its own employee. */
async function assertEmployeeDocument(client, docId, employeeId) {
  const { rows } = await client.query(
    "SELECT 1 FROM document_vault WHERE doc_id = $1 AND entity_ref = $2",
    [docId, `employee:${employeeId}`],
  );
  if (!rows.length) {
    throw new AppError("VALIDATION_ERROR", "That document is not on this person's file", 422, {
      document_vault_id: ["Attach the document again."],
    });
  }
}

/**
 * The person who raised a leave request, and the employee it is for, do not
 * decide it. "Raised" is the earliest attributed actor on the record, the same
 * reading the approvals engine uses.
 */
async function assertNotOwnLeave(client, request, actor = {}) {
  if (!actor || !actor.user_id) return { override: false };
  const ownLeave = actor.employee_id && String(actor.employee_id) === String(request.employee_id);
  const { requesterFor } = require("../../notification/notification.repo");
  const makerId = ownLeave ? actor.user_id : await requesterFor(client, ref(request.leave_request_id));
  return makerCheck(client, {
    actor,
    makerId,
    entityRef: ref(request.leave_request_id),
    moduleKey: events.MODULE,
    code: "SELF_APPROVAL",
    message: ownLeave
      ? "This is your own leave, so someone else must decide it."
      : "You raised this leave request, so someone else must decide it.",
    what: "leave request",
  });
}

/**
 * Check the balance and post the consumption, in that order and in the caller's
 * transaction — so a refusal leaves nothing behind and an approval cannot
 * succeed without the ledger entry that pays for it.
 */
async function chargeEntitlement(client, request, actor) {
  const type = await repo.findType(client, request.leave_type_id);
  if (!type) throw new AppError("NOT_FOUND", "Leave type not found", 404);
  const days = Number(request.days || 0);
  if (!(days > 0)) {
    // A pre-0696 row, or one whose dates were never priced. Priced now rather
    // than charged as zero, which would consume nothing and read as approved.
    throw new AppError("VALIDATION_ERROR", "This request has no day count. Reopen it and save it again.", 422);
  }
  const year = yearOf(request.starts_on);
  // Re-checked at approval: a request raised before the rule existed, or by a
  // path that skipped create(), is held to it too.
  await assertServiceYear(client, type, request.employee_id, request.starts_on);

  // Unpaid leave has no set number of days, so nothing to run out of. Before
  // 15450 its balance was always 0 and every approval was refused.
  if (!type.allow_negative && rules.grantKind(type) !== "none") {
    const employee = (await repo.employeeFacts(client, request.employee_id)) || { employee_id: request.employee_id };
    const has = await standing(client, { employee, type, by: request.starts_on });
    if (has.balance < days) {
      const name = type.name.toLowerCase();
      const count = rules.dayCount(has.balance);
      const verb = Number(has.balance) === 1 ? "is" : "are";
      throw new AppError(
        "INSUFFICIENT_LEAVE",
        `Not enough ${name}: ${count} available, ${rules.dayCount(days)} requested`,
        422,
        {
          days: [has.projected
            ? `Only ${count} of ${name} will be available by ${rules.dayFirst(request.starts_on)}.`
            : `Only ${count} of ${name} ${verb} left for ${year}.`],
        },
      );
    }
  }

  // Negative: entitlement is being consumed. The sign is the design — see the
  // migration.
  await repo.insertLedger(client, {
    employee_id: request.employee_id,
    leave_type_id: type.leave_type_id,
    period_year: year,
    kind: "TAKEN",
    days: -days,
    leave_request_id: request.leave_request_id,
    created_by: await resolveActorId(client, actor && actor.user_id),
  });
}

// Approval-engine finalize: when a configured leave workflow clears (or is
// rejected), move the request to its terminal state — so the central Approvals
// inbox and the HR leave queue stay in lockstep (single source of truth).
const onApproved = require("../../../services/workflow/on-approved");
// Atomic (Control audit A-02, 15/12/2026): `decide` opens no transaction of its
// own, so the approval and the leave commit together. A leave that can no
// longer be granted (not enough days left) leaves the task waiting with the
// reason, instead of an approval on a request that stayed Requested.
onApproved.register(
  "leave_allowance",
  (client, { id, actor }) => module.exports.decide(client, { id, status: "APPROVED", actor: actor || {}, viaChain: true }),
  { atomic: true },
);
onApproved.registerReject("leave_allowance", (client, { id, actor }) => module.exports.decide(client, { id, status: "REJECTED", actor: actor || {}, viaChain: true }));
