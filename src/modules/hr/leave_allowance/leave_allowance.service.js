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
 *   NOWHERE, for a type with `allow_negative`. Advancing next year's leave is a
 *   real decision an employer is allowed to make; what it must not be is an
 *   accident, so it is a property of the leave type rather than an override on
 *   the button.
 *
 * Salary advances and missions are NOT leave: they have no type, consume no
 * entitlement and skip all of it. They share this table because they share the
 * request-and-approve shape, which is worth keeping.
 */
"use strict";
const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { getSetting } = require("../../../shared/config/settings");
const { AppError } = require("../../../utils/errors");
const repo = require("./leave_allowance.repo");
const events = require("./leave_allowance.events");
const rules = require("./leave.rules");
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

/** Which days the tenant does not work. `hr.weekend_days` is a list of JS day
 *  numbers — [0,6] by default; a six-day week is [0]. */
async function weekendDays(client) {
  const v = await getSetting(client, "hr", "weekend_days", null);
  const list = Array.isArray(v) ? v : v && Array.isArray(v.days) ? v.days : null;
  if (!list) return rules.DEFAULT_WEEKEND;
  const clean = list.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  // An empty or nonsense setting must not silently mean "every day is a working
  // day" — that would over-count every request by two days a week.
  return clean.length ? clean : rules.DEFAULT_WEEKEND;
}

/** The calendar the day count is measured against, read once per operation. */
async function calendar(client) {
  return { weekendDays: await weekendDays(client), holidays: await repo.listHolidays(client) };
}

const isLeave = (kind) => (kind || "leave") === "leave";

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

/**
 * Price a request: how many days it consumes, refusing rather than guessing.
 * Returns the day count; throws with the offending field named.
 */
async function priceRequest(client, data, type) {
  const { weekendDays: wd, holidays } = await calendar(client);
  const days = rules.countDays({
    starts_on: data.starts_on,
    ends_on: data.ends_on,
    counts_working_days: type ? type.counts_working_days : true,
    half_day_start: data.half_day_start,
    half_day_end: data.half_day_end,
    weekendDays: wd,
    holidays,
  });
  if (days === null) {
    throw new AppError("VALIDATION_ERROR", "Check the dates on this request", 422, {
      ends_on: ["The end date must be on or after the start date."],
    });
  }
  if (days === 0) {
    // Every day in the span is a weekend or a public holiday. Approving it
    // would charge nothing and mean nothing, and it is nearly always a typo.
    throw new AppError("VALIDATION_ERROR", "That span contains no working days", 422, {
      starts_on: ["Every day in that span is a weekend or a public holiday. Check the dates."],
    });
  }
  return days;
}

/** The balance for one employee/type/year, folded from the ledger. */
async function balance(client, { employeeId, leaveTypeId, year }) {
  const entries = await repo.ledgerFor(client, { employeeId, leaveTypeId, year });
  return rules.balanceFrom(entries);
}

const todayIso = () => new Date().toISOString().slice(0, 10);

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

  /** One page of the caller's own requests with the total (My HR, Leave). */
  minePage: (client, employeeId, q = {}) =>
    employeeId ? repo.pageFor(client, employeeId, q) : Promise.resolve({ rows: [], total: 0 }),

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
    // A changed yearly allowance reaches this year's balances now (15440). A
    // monthly rate applies from the next month credited: a month already
    // earned is never re-priced.
    const moved = ["accrual_days_per_month", "max_days_per_year", "is_active"].some(
      (k) => patch[k] !== undefined && String(patch[k]) !== String(before[k]));
    if (row && row.is_active && moved) {
      await accrueNow(client, { employees: await repo.accrualRoster(client), types: [row] });
    }
    return row;
  },

  /* ── Personal allowances (15440) ────────────────────────────────────────── */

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
    // Maternity is a mother's and paternity a father's (15440): a type this
    // person cannot take is not a balance to show them.
    const types = (await repo.listTypes(client)).filter((t) => rules.appliesTo(t, emp && emp.gender));
    const entries = await repo.ledgerFor(client, { employeeId, year: y });
    const anniversary = emp ? rules.firstAnniversary(emp.hired_on) : null;
    return types.map((t) => {
      const mine = entries.filter((e) => e.leave_type_id === t.leave_type_id);
      return {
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

  async create(client, { data, actor = {} }) {
    if (!data.employee_id) {
      // Was optional in the validator, which allowed a request attached to
      // nobody — unapprovable, uncountable, and invisible in My HR.
      throw new AppError("VALIDATION_ERROR", "A request needs an employee", 422, {
        employee_id: ["Choose who this is for."],
      });
    }
    await employeeService.assertActive(client, data.employee_id);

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
    if (type.requires_document && !data.document_vault_id) {
      throw new AppError("VALIDATION_ERROR", `${type.name} needs supporting evidence`, 422, {
        document_vault_id: [`Attach the document ${type.name.toLowerCase()} requires.`],
      });
    }
    if (data.document_vault_id) await assertEmployeeDocument(client, data.document_vault_id, data.employee_id);
    await assertServiceYear(client, type, data.employee_id, data.starts_on);

    const days = await priceRequest(client, data, type);

    // Booked twice over the same dates is the commonest data error here, and it
    // double-charges the balance. Checked against live requests only — a
    // rejected or cancelled one occupies no calendar.
    const existing = await repo.overlappingRequests(client, { employeeId: data.employee_id });
    const clash = existing.find((r) => rules.overlaps(r, data));
    if (clash) {
      throw new AppError("LEAVE_OVERLAP", "This overlaps leave already booked for that person", 409, {
        starts_on: [overlapMessage(clash)],
      });
    }

    const row = await base.create(client, {
      data: { ...data, leave_type_id: type.leave_type_id, days },
      actor,
    });
    // B-07: HR hears at once, by name and dates, including the HR people the
    // approval chain does not name (leave-request-notify.js).
    // On the Approvals list and in Awaiting Me even with no chain bound to leave:
    // HR's direct decision is still a decision somebody is waiting on. A chain
    // that opened its own task keeps it (open() finds it). HR is told by tellHr.
    await decisions.open(client, {
      entityRef: ref(row.leave_request_id), moduleKey: events.MODULE,
      label: row.kind === "mission" ? "Mission request" : row.kind === "salary_advance" ? "Salary advance request" : "Leave request",
      requestedBy: actor.user_id || null, notify: false,
    });
    await tellHr(client, { row, typeName: type.name, actor });
    return row;
  },

  /** Re-price when the dates, the half days or the type move. */
  async update(client, { id, patch, actor = {} }) {
    const before = await repo.findById(client, id);
    if (!before) return null;
    if (before.status !== "REQUESTED") {
      throw new AppError("INVALID_TRANSITION", `A ${before.status.toLowerCase()} request can no longer be edited`, 422);
    }
    if (!isLeave(patch.kind ?? before.kind)) return base.update(client, { id, patch, actor });

    const merged = { ...before, ...patch };
    const type = await repo.findType(client, merged.leave_type_id);
    await assertServiceYear(client, type, merged.employee_id, merged.starts_on);
    const days = await priceRequest(client, merged, type);

    const existing = await repo.overlappingRequests(client, { employeeId: merged.employee_id, exceptId: id });
    const clash = existing.find((r) => rules.overlaps(r, merged));
    if (clash) {
      throw new AppError("LEAVE_OVERLAP", "This overlaps leave already booked for that person", 409, {
        starts_on: [overlapMessage(clash)],
      });
    }
    return base.update(client, { id, patch: { ...patch, days }, actor });
  },

  /**
   * Approve or reject. Approving LEAVE charges the ledger — this is the moment
   * entitlement is actually consumed, and the balance is re-checked here rather
   * than trusted from request time.
   */
  async decide(client, { id, status, actor, viaChain = false }) {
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

    if (status === "APPROVED" && isLeave(before.kind) && before.leave_type_id) {
      await chargeEntitlement(client, before, actor);
    }

    const row = await repo.update(client, id, {
      status,
      // See `adjust` above — decided_by REFERENCES app_user, which is a live
      // table, and this row may be written in sandbox.
      decided_by: await resolveActorId(client, actor.user_id),
      decided_at: new Date().toISOString(),
    });
    await emitEvent(client, { eventTypeKey: events.DECIDED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id });
    // Off the list; the employee (and whoever filed it) told, unless the chain
    // that decided it has told them already.
    await decisions.settle(client, ref(id), { approved: status === "APPROVED", actor, notifyRequester: !viaChain });
    await audit(client, { actorUserId: actor.user_id, action: events.DECIDED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
    return row;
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
    const today = new Date().toISOString().slice(0, 10);
    const ends = row.ends_on instanceof Date ? row.ends_on.toISOString().slice(0, 10) : String(row.ends_on || "").slice(0, 10);
    if (row.status === "APPROVED" && isLeave(row.kind) && ends && ends < today) {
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
   */
  async cancel(client, { id, note, actor = {} }) {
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
    const by = await resolveActorId(client, actor.user_id);
    const returns = before.status === "APPROVED" && isLeave(before.kind) && before.leave_type_id && Number(before.days) > 0;
    if (returns) {
      await repo.insertLedger(client, {
        employee_id: before.employee_id,
        leave_type_id: before.leave_type_id,
        period_year: yearOf(before.starts_on),
        kind: "RETURNED",
        days: Number(before.days),
        leave_request_id: id,
        note: `Cancelled after approval: ${why}`,
        created_by: by,
      });
    }
    const row = await repo.update(client, id, {
      status: "CANCELLED",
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
    await audit(client, { actorUserId: actor.user_id || null, action: "leave_allowance.cancelled", moduleKey: events.MODULE, entityRef: ref(id), before, after: row });

    // The employee and HR hear what happened to the days, in the same
    // transaction as the days coming back (best effort: see tellCancelled).
    const type = before.leave_type_id ? await repo.findType(client, before.leave_type_id) : null;
    const after = returns
      ? await balance(client, { employeeId: before.employee_id, leaveTypeId: before.leave_type_id, year: yearOf(before.starts_on) })
      : null;
    await tellCancelled(client, {
      row,
      typeName: type ? type.name : null,
      returned: returns ? Number(before.days) : 0,
      balance: after ? after.balance : null,
      note: why,
      actor,
    });
    return row;
  },
};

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
  // 15440 its balance was always 0 and every approval was refused.
  if (!type.allow_negative && rules.grantKind(type) !== "none") {
    const bal = await balance(client, { employeeId: request.employee_id, leaveTypeId: type.leave_type_id, year });
    if (bal.balance < days) {
      throw new AppError(
        "INSUFFICIENT_LEAVE",
        `Not enough ${type.name.toLowerCase()}: ${rules.dayCount(bal.balance)} available, ${rules.dayCount(days)} requested`,
        422,
        { days: [`Only ${rules.dayCount(bal.balance)} of ${type.name.toLowerCase()} ${Number(bal.balance) === 1 ? "is" : "are"} left for ${year}.`] },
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
