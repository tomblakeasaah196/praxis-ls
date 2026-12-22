"use strict";
/**
 * Approving leave against a balance (0696).
 *
 * ── THE BUG THIS CLOSES ────────────────────────────────────────────────────
 *
 * `decide` used to flip a status. There was no entitlement in the schema, so an
 * approver approved against NOTHING: the screen showed a name and two dates,
 * the manager clicked Approve, and no part of the system knew whether that
 * person had a day left or had now taken forty.
 *
 * The check lives at APPROVAL, not at request time, and that placement is the
 * point — a fortnight can pass between the two, and three other requests can be
 * approved in between. A request that was affordable when it was raised may not
 * be when it is decided.
 */

const repo = require("../../src/modules/hr/leave_allowance/leave_allowance.repo");
const employees = require("../../src/modules/master/employees/employees.service");
const emit = require("../../src/shared/events/emit");
const guard = require("../../src/services/workflow/pending-guard");
const service = require("../../src/modules/hr/leave_allowance/leave_allowance.service");
const { AppError } = require("../../src/utils/errors");

const ANNUAL = {
  leave_type_id: "type-annual", code: "ANNUAL", name: "Annual leave",
  is_active: true, counts_working_days: true, requires_document: false,
  allow_negative: false, accrual_days_per_month: 1.5, max_days_per_year: null,
};

/** A client that answers the settings read `weekendDays` makes. Nothing here
 *  exercises SQL — every repo call is faked below — but the service reads
 *  `hr.weekend_days` through the real settings helper, and that helper queries. */
const db = { query: async () => ({ rows: [] }) };

const REQUEST = {
  leave_request_id: "req-1", employee_id: "e1", kind: "leave",
  leave_type_id: "type-annual", starts_on: "2026-08-03", ends_on: "2026-08-07",
  days: 5, status: "REQUESTED",
};

/** The ledger as a list, so a test can say "they have 6 days" in one line. */
function withLedger(entries) {
  const posted = [];
  jest.spyOn(repo, "ledgerFor").mockResolvedValue(entries);
  jest.spyOn(repo, "insertLedger").mockImplementation(async (_c, e) => {
    posted.push(e);
    return { ...e, leave_ledger_id: "led-" + posted.length };
  });
  return posted;
}

beforeEach(() => {
  jest.spyOn(repo, "findType").mockResolvedValue(ANNUAL);
  jest.spyOn(repo, "findTypeByCode").mockResolvedValue(ANNUAL);
  jest.spyOn(repo, "listHolidays").mockResolvedValue([]);
  jest.spyOn(repo, "overlappingRequests").mockResolvedValue([]);
  jest.spyOn(repo, "update").mockImplementation(async (_c, id, patch) => ({ ...REQUEST, leave_request_id: id, ...patch }));
  jest.spyOn(employees, "assertActive").mockResolvedValue(true);
  jest.spyOn(emit, "emitEvent").mockResolvedValue(undefined);
  jest.spyOn(emit, "audit").mockResolvedValue(undefined);
  jest.spyOn(guard, "assertNoPendingChain").mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

describe("approving leave", () => {
  it("charges the ledger when the balance covers it", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue(REQUEST);
    const posted = withLedger([{ kind: "ACCRUAL", days: 9 }]);

    const row = await service.decide(db, { id: "req-1", status: "APPROVED", actor: { user_id: "u1" } });

    expect(row.status).toBe("APPROVED");
    expect(posted).toHaveLength(1);
    // NEGATIVE: entitlement is being consumed, and the sign is the design —
    // a magnitude plus a kind would make every reader remember which kinds
    // subtract.
    expect(posted[0]).toMatchObject({
      kind: "TAKEN", days: -5, employee_id: "e1", leave_type_id: "type-annual",
      period_year: 2026, leave_request_id: "req-1",
    });
  });

  it("refuses the approval when the balance is short, and posts nothing", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue(REQUEST);
    const posted = withLedger([{ kind: "ACCRUAL", days: 3 }]);

    const err = await service.decide(db, { id: "req-1", status: "APPROVED", actor: {} }).catch((e) => e);
    expect(err).toMatchObject({ code: "INSUFFICIENT_LEAVE", status: 422 });
    // A plural, not "3 day(s)": the field message is what the dialog prints.
    expect(err.message).toBe("Not enough annual leave: 3 days available, 5 days requested");
    expect(err.details).toEqual({ days: ["Only 3 days of annual leave are left for 2026."] });

    // The check runs BEFORE the status moves, in the caller's transaction — a
    // refusal must leave neither a ledger entry nor an approved request.
    expect(posted).toHaveLength(0);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it("counts leave already taken against the balance", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue(REQUEST);
    // 9 accrued, 5 already taken → 4 left, and this request wants 5.
    const posted = withLedger([{ kind: "ACCRUAL", days: 9 }, { kind: "TAKEN", days: -5 }]);

    await expect(service.decide(db, { id: "req-1", status: "APPROVED", actor: {} }))
      .rejects.toMatchObject({ code: "INSUFFICIENT_LEAVE" });
    expect(posted).toHaveLength(0);
  });

  it("lets a type that allows it go negative", async () => {
    // Advancing next year's leave is a real decision an employer makes. What it
    // must not be is an accident — so it is a property of the TYPE, not an
    // override on the button.
    jest.spyOn(repo, "findType").mockResolvedValue({ ...ANNUAL, allow_negative: true });
    jest.spyOn(repo, "findById").mockResolvedValue(REQUEST);
    const posted = withLedger([]);

    const row = await service.decide(db, { id: "req-1", status: "APPROVED", actor: {} });

    expect(row.status).toBe("APPROVED");
    expect(posted[0]).toMatchObject({ kind: "TAKEN", days: -5 });
  });

  it("charges nothing when the request is rejected", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue(REQUEST);
    const posted = withLedger([{ kind: "ACCRUAL", days: 9 }]);

    const row = await service.decide(db, { id: "req-1", status: "REJECTED", note: "Year end closing", actor: {} });

    expect(row).toMatchObject({ status: "REJECTED", decision_note: "Year end closing" });
    expect(posted).toHaveLength(0);
  });

  it("holds the request while deciding it, before reading it (TIM-36)", async () => {
    const order = [];
    jest.spyOn(repo, "lockRequest").mockImplementation(async () => { order.push("lock"); });
    jest.spyOn(repo, "findById").mockImplementation(async () => { order.push("read"); return REQUEST; });
    withLedger([{ kind: "ACCRUAL", days: 9 }]);
    await service.decide(db, { id: "req-1", status: "APPROVED", actor: { user_id: "u1" } });
    expect(order.slice(0, 2)).toEqual(["lock", "read"]);
  });

  it("charges nothing for a salary advance", async () => {
    // Advances and missions share this table because they share the
    // request-and-approve shape. They are not leave and consume no entitlement.
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, kind: "salary_advance", leave_type_id: null, days: null, amount: 50000 });
    const posted = withLedger([]);

    const row = await service.decide(db, { id: "req-1", status: "APPROVED", actor: {} });

    expect(row.status).toBe("APPROVED");
    expect(posted).toHaveLength(0);
  });

  it("refuses a request that was never priced rather than charging zero", async () => {
    // A pre-0696 row. Charging it as zero days would consume nothing and still
    // read as approved leave — the one outcome worse than refusing.
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, days: null });
    const posted = withLedger([{ kind: "ACCRUAL", days: 9 }]);

    await expect(service.decide(db, { id: "req-1", status: "APPROVED", actor: {} }))
      .rejects.toBeInstanceOf(AppError);
    expect(posted).toHaveLength(0);
  });
});

describe("cancelling leave", () => {
  it("gives the days back with an opposite entry, not by deleting the consumption", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, starts_on: "2099-08-03", ends_on: "2099-08-07", status: "APPROVED" });
    const posted = withLedger([{ kind: "ACCRUAL", days: 9 }, { kind: "TAKEN", days: -5 }]);

    const row = await service.cancel(db, { id: "req-1", note: "Plans changed", actor: { user_id: "u1" } });

    expect(row.status).toBe("CANCELLED");
    // The record should show that leave was booked and returned, not pretend it
    // never happened.
    expect(posted).toEqual([expect.objectContaining({ kind: "RETURNED", days: 5, leave_request_id: "req-1", note: "Cancelled after approval: Plans changed" })]);
  });

  /** Monday to Friday, cancelled on Friday: the four days taken stay taken. */
  describe("part-way through (TIM-07)", () => {
    const WEEK = { ...REQUEST, starts_on: "2026-12-21", ends_on: "2026-12-25", days: 5, status: "APPROVED" };
    beforeEach(() => {
      jest.useFakeTimers({ now: new Date("2026-12-24T09:00:00Z"), doNotFake: ["nextTick", "setImmediate"] });
      jest.spyOn(repo, "findById").mockResolvedValue(WEEK);
    });
    afterEach(() => jest.useRealTimers());

    it("ends the leave the day before and returns only what is left", async () => {
      const posted = withLedger([{ kind: "ACCRUAL", days: 9 }, { kind: "TAKEN", days: -5 }]);
      const row = await service.cancel(db, { id: "req-1", note: "Back early", actor: { user_id: "u1" } });
      expect(row).toMatchObject({ ends_on: "2026-12-23", days: 3, booked_ends_on: "2026-12-25", booked_days: 5 });
      // Still approved: the days that were taken are still leave.
      expect(repo.update.mock.calls[0][2]).not.toHaveProperty("status");
      expect(posted).toEqual([expect.objectContaining({ kind: "RETURNED", days: 2, note: "Ended early on 23/12/2026: Back early" })]);
    });

    it("gives every day back only when HR says so", async () => {
      const posted = withLedger([{ kind: "ACCRUAL", days: 9 }, { kind: "TAKEN", days: -5 }]);
      const row = await service.cancel(db, { id: "req-1", note: "Never taken", giveBack: "ALL", actor: { user_id: "u1" } });
      expect(row.status).toBe("CANCELLED");
      expect(posted).toEqual([expect.objectContaining({ kind: "RETURNED", days: 5 })]);
    });

    it("asks HR to say it for leave that is already over", async () => {
      jest.setSystemTime(new Date("2026-12-29T09:00:00Z"));
      const posted = withLedger([]);
      await expect(service.cancel(db, { id: "req-1", note: "Never taken", actor: {} }))
        .rejects.toMatchObject({ code: "LEAVE_ALREADY_TAKEN", status: 409 });
      expect(posted).toHaveLength(0);
    });
  });

  it("refuses a cancellation with no note, and returns nothing", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, status: "APPROVED" });
    const posted = withLedger([{ kind: "ACCRUAL", days: 9 }, { kind: "TAKEN", days: -5 }]);

    await expect(service.cancel(db, { id: "req-1", note: "  ", actor: {} }))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(posted).toHaveLength(0);
  });

  it("returns nothing for a request that was never approved", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, status: "REQUESTED" });
    const posted = withLedger([]);

    const row = await service.cancel(db, { id: "req-1", note: "Withdrawn", actor: {} });

    expect(row.status).toBe("CANCELLED");
    expect(posted).toHaveLength(0);
  });

  it("refuses to cancel a request that is already finished", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, status: "REJECTED" });
    await expect(service.cancel(db, { id: "req-1", note: "Too late", actor: {} }))
      .rejects.toMatchObject({ code: "INVALID_TRANSITION" });
  });
});

describe("an employee cancelling their own request", () => {
  const FUTURE = { starts_on: "2099-08-03", ends_on: "2099-08-07" };
  const me = { user_id: "u1", employee_id: "e1" };

  it("gives approved days back, with the note", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, ...FUTURE, status: "APPROVED" });
    const posted = withLedger([{ kind: "ACCRUAL", days: 9 }, { kind: "TAKEN", days: -5 }]);

    const row = await service.cancelMine(db, { id: "req-1", note: "Plans changed", actor: me });

    expect(row.status).toBe("CANCELLED");
    expect(row.cancel_note).toBe("Plans changed");
    expect(posted).toEqual([expect.objectContaining({ kind: "RETURNED", days: 5 })]);
  });

  it("withdraws a pending request, returning nothing", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, ...FUTURE, status: "REQUESTED" });
    const posted = withLedger([]);
    const row = await service.cancelMine(db, { id: "req-1", note: "Not needed", actor: me });
    expect(row.status).toBe("CANCELLED");
    expect(posted).toHaveLength(0);
  });

  it("needs a note", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, ...FUTURE, status: "APPROVED" });
    const posted = withLedger([]);
    await expect(service.cancelMine(db, { id: "req-1", note: "", actor: me })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(posted).toHaveLength(0);
  });

  it("will not touch someone else's request, and does not say it exists", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, ...FUTURE, status: "APPROVED" });
    const posted = withLedger([]);
    await expect(service.cancelMine(db, { id: "req-1", note: "Mine now", actor: { user_id: "u2", employee_id: "e2" } }))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    expect(posted).toHaveLength(0);
  });

  it("leaves leave that has already ended to HR", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, status: "APPROVED" }); // August 2026, over
    const posted = withLedger([]);
    await expect(service.cancelMine(db, { id: "req-1", note: "Changed my mind", actor: me }))
      .rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    expect(posted).toHaveLength(0);
  });

  it("needs an employee record on the account", async () => {
    await expect(service.cancelMine(db, { id: "req-1", note: "x y z", actor: { user_id: "u9" } }))
      .rejects.toMatchObject({ code: "NO_EMPLOYEE" });
  });
});

describe("raising a request", () => {
  it("prices it in working days and stores the count", async () => {
    const created = [];
    jest.spyOn(repo, "create").mockImplementation(async (_c, data) => {
      created.push(data);
      return { ...data, leave_request_id: "new-1" };
    });

    await service.create(db, { data: { employee_id: "e1", kind: "leave", starts_on: "2026-08-03", ends_on: "2026-08-10" }, actor: {} });

    // Mon 3rd → Mon 10th is six working days, not eight calendar ones.
    expect(created[0]).toMatchObject({ days: 6, leave_type_id: "type-annual" });
  });

  it("stores what the form may say and nothing else: a status or a day count sent along is dropped (TIM-02)", async () => {
    const created = [];
    jest.spyOn(repo, "create").mockImplementation(async (_c, data) => {
      created.push(data);
      return { ...data, leave_request_id: "new-1" };
    });
    await service.createMine(db, {
      data: { kind: "leave", starts_on: "2026-08-03", ends_on: "2026-08-04", status: "APPROVED", days: 0.5, decided_by: "u1" },
      actor: { user_id: "u1", employee_id: "e1" },
    });
    expect(created[0]).toMatchObject({ status: "REQUESTED", days: 2, employee_id: "e1" });
    expect(created[0]).not.toHaveProperty("decided_by");
  });

  it("prices with the calendar Attendance uses for that person (TIM-08)", async () => {
    const days = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((day) => ({
      day, worked: day !== "SUN", start: day !== "SUN" ? "08:00" : null, end: day !== "SUN" ? "17:00" : null,
    }));
    jest.spyOn(repo, "employeeFacts").mockResolvedValue({ employee_id: "e1", hired_on: "2020-01-01", work_schedule: { days } });
    jest.spyOn(repo, "create").mockImplementation(async (_c, data) => ({ ...data, leave_request_id: "new-1" }));
    // Monday to Saturday, for somebody who works Saturdays: six days, not five.
    await expect(service.create(db, {
      data: { employee_id: "e1", kind: "leave", starts_on: "2026-08-03", ends_on: "2026-08-08" }, actor: {},
    })).resolves.toMatchObject({ days: 6 });
  });

  it("refuses a request that overlaps leave already booked", async () => {
    jest.spyOn(repo, "overlappingRequests").mockResolvedValue([
      { leave_request_id: "other", starts_on: "2026-08-05", ends_on: "2026-08-12", status: "APPROVED" },
    ]);

    await expect(service.create(db, {
      data: { employee_id: "e1", kind: "leave", starts_on: "2026-08-03", ends_on: "2026-08-07" }, actor: {},
    })).rejects.toMatchObject({ code: "LEAVE_OVERLAP", status: 409 });
  });

  /**
   * My HR prints this sentence as it is. It used to read "Overlaps a requested
   * request from 2026-12-21 to 2026-12-24.": the status as an adjective on its
   * own noun, and the dates month-ambiguous ISO in a corridor that reads
   * day-first.
   */
  it("says what the clash is and when, day-first", async () => {
    jest.spyOn(repo, "overlappingRequests").mockResolvedValue([
      { leave_request_id: "other", starts_on: "2026-12-21", ends_on: "2026-12-24", status: "REQUESTED" },
    ]);

    const err = await service.create(db, {
      data: { employee_id: "e1", kind: "leave", starts_on: "2026-12-22", ends_on: "2026-12-23" }, actor: {},
    }).catch((e) => e);
    expect(err.details).toEqual({
      starts_on: ["Overlaps leave already requested from 21/12/2026 to 24/12/2026."],
    });
  });

  it("says an approved clash is approved, on edit as well as on create", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, starts_on: "2026-08-03", ends_on: "2026-08-04" });
    jest.spyOn(repo, "overlappingRequests").mockResolvedValue([
      { leave_request_id: "other", starts_on: "2026-08-05", ends_on: "2026-08-12", status: "APPROVED" },
    ]);

    const err = await service.update(db, { id: "req-1", patch: { ends_on: "2026-08-07" }, actor: {} }).catch((e) => e);
    expect(err.details.starts_on).toEqual(["Overlaps leave already approved from 05/08/2026 to 12/08/2026."]);
  });

  it("refuses a span with no working days in it", async () => {
    // Sat + Sun. Nearly always a typo, and an approval would charge nothing.
    const err = await service.create(db, {
      data: { employee_id: "e1", kind: "leave", starts_on: "2026-08-01", ends_on: "2026-08-02" }, actor: {},
    }).catch((e) => e);
    expect(err).toMatchObject({ code: "VALIDATION_ERROR" });
    // A sentence, and no dash: My HR prints it as it is.
    expect(err.details.starts_on).toEqual([
      "Every day in that span is a day off or a public holiday. Check the dates.",
    ]);
  });

  it("refuses a type that demands evidence when none is attached", async () => {
    jest.spyOn(repo, "findType").mockResolvedValue({ ...ANNUAL, name: "Sick leave", requires_document: true });

    await expect(service.create(db, {
      data: { employee_id: "e1", kind: "leave", leave_type_id: "type-annual", starts_on: "2026-08-03", ends_on: "2026-08-07" }, actor: {},
    })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("refuses a request attached to nobody", async () => {
    // employee_id was optional, which allowed a request that could never be
    // approved, counted or shown in My HR.
    await expect(service.create(db, { data: { kind: "leave", starts_on: "2026-08-03", ends_on: "2026-08-07" }, actor: {} }))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

/**
 * Annual leave waits for the first year of service (Labour Code art. 92; owner,
 * 16 Dec 2026, no exceptions). Days accrue from the start; taking them waits.
 */
describe("the first year of service (15450)", () => {
  const facts = (hired_on) => jest.spyOn(repo, "employeeFacts").mockResolvedValue({ employee_id: "e1", hired_on, gender: null, is_active: true });

  it("refuses annual leave that starts before the first anniversary, saying from when, day-first", async () => {
    facts("2026-01-14");
    const err = await service.create(db, {
      data: { employee_id: "e1", kind: "leave", starts_on: "2026-08-03", ends_on: "2026-08-07" }, actor: {},
    }).catch((e) => e);

    expect(err).toMatchObject({ code: "LEAVE_FIRST_YEAR", status: 422 });
    expect(err.message).toBe("Annual leave can be taken from 14/01/2027, one year after starting on 14/01/2026.");
    expect(err.details.starts_on[0]).toMatch(/^Annual leave can be taken from 14\/01\/2027\./);
  });

  it("takes annual leave from the anniversary itself", async () => {
    facts("2025-08-03");
    jest.spyOn(repo, "create").mockImplementation(async (_c, data) => ({ ...data, leave_request_id: "new-1" }));
    await expect(service.create(db, {
      data: { employee_id: "e1", kind: "leave", starts_on: "2026-08-03", ends_on: "2026-08-07" }, actor: {},
    })).resolves.toMatchObject({ days: 5 });
  });

  it("holds the rule at approval too", async () => {
    facts("2026-06-01");
    jest.spyOn(repo, "findById").mockResolvedValue(REQUEST);
    const posted = withLedger([{ kind: "ACCRUAL", days: 9 }]);
    await expect(service.decide(db, { id: "req-1", status: "APPROVED", actor: { user_id: "u1" } }))
      .rejects.toMatchObject({ code: "LEAVE_FIRST_YEAR" });
    expect(posted).toHaveLength(0);
  });

  it("never holds back another type of leave", async () => {
    facts("2026-06-01");
    const SICK = { ...ANNUAL, leave_type_id: "type-sick", code: "SICK", name: "Sick leave", accrual_days_per_month: null, max_days_per_year: 30 };
    repo.findType.mockResolvedValue(SICK);
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, leave_type_id: "type-sick" });
    const posted = withLedger([{ kind: "ACCRUAL", days: 30 }]);
    await expect(service.decide(db, { id: "req-1", status: "APPROVED", actor: { user_id: "u1" } }))
      .resolves.toMatchObject({ status: "APPROVED" });
    expect(posted[0]).toMatchObject({ kind: "TAKEN", days: -5 });
  });
});

describe("unpaid leave (15450)", () => {
  it("is approved without a balance: it has no set number of days", async () => {
    // Its balance was always 0, so every approval used to be refused.
    const UNPAID = { ...ANNUAL, leave_type_id: "type-unpaid", code: "UNPAID", name: "Unpaid leave", accrual_days_per_month: null, max_days_per_year: null };
    repo.findType.mockResolvedValue(UNPAID);
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST, leave_type_id: "type-unpaid" });
    const posted = withLedger([]);
    await expect(service.decide(db, { id: "req-1", status: "APPROVED", actor: { user_id: "u1" } }))
      .resolves.toMatchObject({ status: "APPROVED" });
    expect(posted[0]).toMatchObject({ kind: "TAKEN", days: -5 });
  });
});
