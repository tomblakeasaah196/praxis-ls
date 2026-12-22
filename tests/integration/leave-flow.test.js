"use strict";

/**
 * Leave from request to pay, against a real schema (Empower QA, 22 Dec 2026).
 *
 * What only a database can prove: the approval chain deciding a request from
 * the Leave screen's own row, the days that come back when leave is stopped
 * part-way, the Working Calendar inside the price, Attendance settling the days
 * a late approval changed, and what Payroll is told about unpaid leave.
 *
 * Today is 22 December 2026 throughout. Everything runs in one transaction
 * that is rolled back; self-skips without DATABASE_URL, like this directory.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

const TODAY = "2026-12-22"; // a Tuesday

/** A person's own week, as the employee form saves it. */
const week = (...worked) => JSON.stringify({
  days: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((day) => ({
    day, worked: worked.includes(day), start: worked.includes(day) ? "08:00" : null, end: worked.includes(day) ? "17:00" : null,
  })),
});
const FIVE_DAYS = ["MON", "TUE", "WED", "THU", "FRI"];

d("Leave, end to end", () => {
  let pool;
  let c;
  const leave = require("../../src/modules/hr/leave_allowance/leave_allowance.service");
  const workflow = require("../../src/modules/workflow/workflow.service");
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  let ada; // the employee
  let boss; // her line manager, who holds no Leave right
  let ceo;
  let roleHr;
  const types = {};
  const viewer = {};

  async function person(name, extra = {}) {
    const e = await one(
      `INSERT INTO employee (full_name, hired_on, gender, reports_to, work_schedule, base_salary, status)
       VALUES ($1, '2020-01-01', $2, $3, $4, 260000, 'ACTIVE') RETURNING employee_id`,
      [name, extra.gender || "FEMALE", extra.reports_to || null, extra.work_schedule || week(...FIVE_DAYS)],
    );
    const u = await one(
      `INSERT INTO app_user (email, full_name, password_hash, status, employee_id)
       VALUES ($1, $2, 'x', 'ACTIVE', $3) RETURNING user_id`,
      [`${name.toLowerCase().replace(/\s+/g, ".")}@leave-flow.test`, name, e.employee_id],
    );
    return { employee_id: e.employee_id, user_id: u.user_id, role_ids: [], scope_ids: [], capabilities: [] };
  }

  const balance = async (who, code, year = 2026) => {
    const rows = await leave.balances(c, { employeeId: who.employee_id, year });
    return rows.find((b) => b.code === code);
  };
  const asked = async (who, over = {}) => leave.createMine(c, {
    data: { kind: "leave", leave_type_id: types.ANNUAL, starts_on: "2026-12-28", ends_on: "2026-12-30", ...over },
    actor: who,
  });
  const task = async (id) => one(
    "SELECT * FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING'", [`leave_allowance:${id}`],
  );
  const chain = (id, actor, action = "approve", note = null) =>
    task(id).then((t) => workflow.actApproval(c, { approvalTaskId: t.approval_task_id, action, actor, note }));
  /** Line manager, then the CEO: the standard chain. */
  const approveAll = async (id) => {
    await chain(id, boss);
    await chain(id, ceo);
  };

  beforeAll(async () => {
    jest.useFakeTimers({
      now: new Date(`${TODAY}T09:00:00Z`),
      doNotFake: ["nextTick", "setImmediate", "clearImmediate", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "queueMicrotask", "performance", "hrtime"],
    });
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    await c.query("SET LOCAL search_path = live, public");
    ceo = { ...(await person("Leave Chief", { gender: "MALE" })), is_ceo: true };
    boss = await person("Leave Manager", { gender: "MALE", reports_to: ceo.employee_id });
    ada = await person("Ada Leave", { reports_to: boss.employee_id });
    roleHr = (await one("SELECT role_id FROM role WHERE code = 'HR'")).role_id;
    for (const t of (await c.query("SELECT leave_type_id, code FROM leave_type")).rows) types[t.code] = t.leave_type_id;
    // Attendance has been tracked for months, so a past day can be settled.
    await c.query(
      "INSERT INTO attendance_log (employee_id, clock_in_at, clock_out_at) VALUES ($1, '2026-01-05T07:00:00Z', '2026-01-05T16:00:00Z')",
      [ada.employee_id],
    );
    // Eleven days in hand for the year.
    await leave.adjust(c, { employeeId: ada.employee_id, leaveTypeId: types.ANNUAL, days: 11, note: "Test balance", year: 2026, actor: ceo });
    viewer.hr = { user_id: null, role_ids: [roleHr], can_approve: true, can_view: true };
  });
  afterAll(async () => {
    jest.useRealTimers();
    if (!c) return;
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  test("a status in the request is ignored: nobody approves their own leave by calling the server", async () => {
    const row = await asked(ada, { starts_on: "2027-03-01", ends_on: "2027-03-01", status: "APPROVED", days: 1, decided_by: ada.user_id });
    expect(row.status).toBe("REQUESTED");
    expect(row.decided_by).toBeNull();
    const patched = await leave.update(c, { id: row.leave_request_id, patch: { status: "APPROVED", reason: "Dentist" }, actor: ada });
    expect(patched).toMatchObject({ status: "REQUESTED", reason: "Dentist" });
    await leave.cancelMine(c, { id: row.leave_request_id, note: "Only a test", actor: ada });
  });

  test("the row says whose step is waiting, and only that person may act on it", async () => {
    const row = await asked(ada);
    const id = row.leave_request_id;
    const [seenByHr] = (await leave.deskList(c, { status: "REQUESTED" }, viewer.hr)).filter((r) => r.leave_request_id === id);
    expect(seenByHr.approval).toMatchObject({ on_chain: true, waiting_for: "Leave Manager", line_manager: true, can_act: false });
    expect(seenByHr.standing).toMatchObject({ limited: true, year: 2026, available: 11, left: 8 });

    const seenByBoss = await leave.forApprover(c, { taskId: seenByHr.approval.approval_task_id, viewer: boss });
    expect(seenByBoss).toMatchObject({ employee_name: "Ada Leave", leave_type_code: "ANNUAL", approval: { can_act: true, action: "approve" } });
    await expect(leave.forApprover(c, { taskId: seenByHr.approval.approval_task_id, viewer: ada }))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });

    // The chain decides it, and the ledger pays for it.
    await chain(id, boss);
    const ceoRow = await leave.detail(c, { id, viewer: ceo });
    expect(ceoRow.approval).toMatchObject({ on_chain: true, can_act: true });
    await chain(id, ceo);
    expect(await leave.detail(c, { id, viewer: ceo })).toMatchObject({ status: "APPROVED", decided_by_name: "Leave Chief" });
    expect((await balance(ada, "ANNUAL")).balance).toBe(8);

    // Not started: cancelling gives every day back.
    const cancelled = await leave.cancelMine(c, { id, note: "Plans changed", actor: ada });
    expect(cancelled.status).toBe("CANCELLED");
    expect((await balance(ada, "ANNUAL")).balance).toBe(11);
  });

  test("the reason for a refusal is on the request, whichever screen refused it", async () => {
    const viaChain = await asked(ada);
    await chain(viaChain.leave_request_id, boss, "reject", "Year end closing");
    expect(await leave.detail(c, { id: viaChain.leave_request_id, viewer: ada }))
      .toMatchObject({ status: "REJECTED", decision_note: "Year end closing" });

    await c.query("UPDATE workflow SET is_active = false WHERE event_type_id = (SELECT event_type_id FROM event_type WHERE key = 'leave_allowance.created')");
    const direct = await asked(ada);
    const refused = await leave.decide(c, { id: direct.leave_request_id, status: "REJECTED", note: "Two people are already away", actor: ceo });
    expect(refused).toMatchObject({ status: "REJECTED", decision_note: "Two people are already away" });
    await c.query("UPDATE workflow SET is_active = true WHERE event_type_id = (SELECT event_type_id FROM event_type WHERE key = 'leave_allowance.created')");
  });

  test("leave stopped part-way returns only the days not taken, and stays leave for the ones that were", async () => {
    // Wed 16/12 to Thu 24/12: seven working days, four of them before today.
    const row = await asked(ada, { starts_on: "2026-12-16", ends_on: "2026-12-24", half_day_end: true });
    expect(Number(row.days)).toBe(6.5);
    await approveAll(row.leave_request_id);
    expect((await balance(ada, "ANNUAL")).balance).toBe(4.5);

    const cut = await leave.cancelMine(c, { id: row.leave_request_id, note: "Back early", actor: ada });
    expect(cut).toMatchObject({ status: "APPROVED", cancel_note: "Back early", half_day_end: false });
    const saved = await one(
      `SELECT ends_on::text, days::float AS days, booked_ends_on::text, booked_days::float AS booked_days
         FROM leave_request WHERE leave_request_id = $1`, [row.leave_request_id],
    );
    expect(saved).toEqual({ ends_on: "2026-12-21", days: 4, booked_ends_on: "2026-12-24", booked_days: 6.5 });
    expect((await balance(ada, "ANNUAL")).balance).toBe(7);

    // Over now, for her; HR can still say it was never taken, out loud.
    await expect(leave.cancelMine(c, { id: row.leave_request_id, note: "Again please", actor: ada }))
      .rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    await expect(leave.cancel(c, { id: row.leave_request_id, note: "Wrong person", actor: ceo }))
      .rejects.toMatchObject({ code: "LEAVE_ALREADY_TAKEN" });
    const undone = await leave.cancel(c, { id: row.leave_request_id, note: "Wrong person", giveBack: "ALL", actor: ceo });
    expect(undone.status).toBe("CANCELLED");
    expect((await balance(ada, "ANNUAL")).balance).toBe(11);
  });

  test("leave approved after the day settles that person's days, and cancelling it settles them back", async () => {
    const day = async (iso) => one(
      "SELECT status FROM attendance_day WHERE employee_id = $1 AND work_date = $2", [ada.employee_id, iso],
    );
    const reconcile = require("../../src/modules/hr/attendance/attendance.reconcile");
    await reconcile.reconcileDate(c, { date: "2026-12-14", employeeIds: [ada.employee_id] });
    await reconcile.reconcileDate(c, { date: "2026-12-15", employeeIds: [ada.employee_id] });
    expect((await day("2026-12-14")).status).toBe("ABSENT");

    const sick = await asked(ada, { leave_type_id: types.COMPASSIONATE, starts_on: "2026-12-14", ends_on: "2026-12-15" });
    await leave.adjust(c, { employeeId: ada.employee_id, leaveTypeId: types.COMPASSIONATE, days: 5, note: "Test balance", year: 2026, actor: ceo });
    await approveAll(sick.leave_request_id);
    expect((await day("2026-12-14")).status).toBe("ON_LEAVE");
    expect((await day("2026-12-15")).status).toBe("ON_LEAVE");

    await leave.cancel(c, { id: sick.leave_request_id, note: "Filed for the wrong week", giveBack: "ALL", actor: ceo });
    expect((await day("2026-12-14")).status).toBe("ABSENT");
  });

  test("a holiday in the Working Calendar and the person's own week decide what a request costs", async () => {
    const cal = await one("SELECT working_calendar_id FROM working_calendar WHERE is_active AND entity_id IS NULL ORDER BY is_default DESC LIMIT 1");
    await c.query("UPDATE working_calendar SET is_default = false WHERE entity_id IS NULL AND working_calendar_id <> $1", [cal.working_calendar_id]);
    await c.query(
      `INSERT INTO working_calendar_holiday (working_calendar_id, holiday_date, is_recurring, name_fr, name_en)
       VALUES ($1, '2027-03-26', false, 'Vendredi saint', 'Good Friday') ON CONFLICT DO NOTHING`, [cal.working_calendar_id],
    );
    // Monday 22 to Friday 26 March 2027: Good Friday is not charged.
    const quoted = await leave.quote(c, { data: { employee_id: ada.employee_id, leave_type_id: types.UNPAID, starts_on: "2027-03-22", ends_on: "2027-03-26" } });
    expect(quoted).toMatchObject({ days: 4, limited: false, available: null, left: null, is_paid: false });

    // Works Monday to Saturday: a six-day week is six days.
    const saturday = await person("Saturday Leave", { reports_to: boss.employee_id, work_schedule: week(...FIVE_DAYS, "SAT") });
    const six = await leave.quote(c, { data: { employee_id: saturday.employee_id, leave_type_id: types.UNPAID, starts_on: "2027-04-05", ends_on: "2027-04-10" } });
    expect(six.days).toBe(6);
  });

  test("January's leave is approved in December against what will have been earned by then", async () => {
    // Nothing is in hand for 2027 yet; January's day and a half will be.
    const quoted = await leave.quote(c, { data: { employee_id: ada.employee_id, leave_type_id: types.ANNUAL, starts_on: "2027-01-05", ends_on: "2027-01-05" } });
    expect(quoted).toMatchObject({ days: 1, year: 2027, projected: true, by: "2027-01-05", available: 1.5, left: 0.5 });
    const row = await asked(ada, { starts_on: "2027-01-05", ends_on: "2027-01-05" });
    await approveAll(row.leave_request_id);
    expect(await leave.detail(c, { id: row.leave_request_id, viewer: ceo })).toMatchObject({ status: "APPROVED" });

    const tooLong = await asked(ada, { starts_on: "2027-01-11", ends_on: "2027-01-15" });
    await chain(tooLong.leave_request_id, boss);
    await expect(chain(tooLong.leave_request_id, ceo)).rejects.toMatchObject({
      code: "INSUFFICIENT_LEAVE",
      details: { days: ["Only 0.5 days of annual leave will be available by 11/01/2027."] },
    });
  });

  test("a mission needs its dates and cannot sit on top of leave", async () => {
    await expect(leave.create(c, { data: { employee_id: ada.employee_id, kind: "mission" }, actor: boss }))
      .rejects.toMatchObject({ details: { starts_on: ["Say when the mission starts."], ends_on: ["Say when the mission ends."] } });
    await expect(leave.create(c, { data: { employee_id: ada.employee_id, kind: "mission", starts_on: "2027-01-05", ends_on: "2027-01-06" }, actor: boss }))
      .rejects.toMatchObject({ code: "LEAVE_OVERLAP" });
  });

  test("payroll is told the unpaid working days of a period, days to come included and cancelled ones left out", async () => {
    const row = await asked(ada, { leave_type_id: types.UNPAID, starts_on: "2027-02-25", ends_on: "2027-03-02", half_day_start: true });
    const gone = await asked(ada, { leave_type_id: types.UNPAID, starts_on: "2027-02-08", ends_on: "2027-02-09" });
    await approveAll(row.leave_request_id);
    await approveAll(gone.leave_request_id);
    await leave.cancelMine(c, { id: gone.leave_request_id, note: "Not needed", actor: ada });

    const february = await leave.unpaidDaysInPeriod(c, { from: "2027-02-01", to: "2027-02-28", employeeIds: [ada.employee_id] });
    expect(february).toHaveLength(1);
    // Thursday 25 (half) and Friday 26.
    expect(february[0]).toMatchObject({ employee_id: ada.employee_id, days: 1.5 });
    expect(february[0].dates.map((x) => [x.date, x.days])).toEqual([["2027-02-25", 0.5], ["2027-02-26", 1]]);
    const march = await leave.unpaidDaysInPeriod(c, { from: "2027-03-01", to: "2027-03-31", employeeIds: [ada.employee_id] });
    expect(march[0].days).toBe(2);
    expect(await leave.unpaidDaysInPeriod(c, { from: "2027-01-01", to: "2027-01-31", employeeIds: [ada.employee_id] })).toEqual([]);
  });

  test("maternity is refused for a man on the server, not only hidden in the form", async () => {
    await expect(leave.create(c, {
      data: { employee_id: boss.employee_id, kind: "leave", leave_type_id: types.MATERNITY, starts_on: "2027-05-03", ends_on: "2027-05-04" }, actor: ceo,
    })).rejects.toMatchObject({ details: { leave_type_id: ["Maternity leave does not apply to this person. Choose another type."] } });
  });

  test("days given back to a year that has closed go to the year that is open", async () => {
    await c.query(
      `INSERT INTO leave_request (employee_id, kind, leave_type_id, starts_on, ends_on, days, status)
       VALUES ($1, 'leave', $2, '2025-11-10', '2025-11-12', 3, 'APPROVED')`, [ada.employee_id, types.ANNUAL],
    );
    const old = await one("SELECT leave_request_id FROM leave_request WHERE employee_id = $1 AND starts_on = '2025-11-10'", [ada.employee_id]);
    const before = (await balance(ada, "ANNUAL")).balance;
    await leave.cancel(c, { id: old.leave_request_id, note: "Never taken", giveBack: "ALL", actor: ceo });
    expect((await balance(ada, "ANNUAL")).balance).toBe(before + 3);
  });
});
