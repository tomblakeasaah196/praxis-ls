"use strict";

/**
 * The attendance bonus from settled days to a pay line, against a real schema
 * (PPL-04; owner decision D14 of the year-end review).
 *
 * What only a database can prove: who reaches both marks on the days the
 * attendance history counts, that a ticked name is one pay line on the payroll
 * of that month however often it is confirmed, that a name nobody ticked is on
 * none, and that one already paid stays paid.
 *
 * The month is the one before today, whatever today is. Everything runs in one
 * transaction that is rolled back; self-skips without DATABASE_URL.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

const week = JSON.stringify({
  days: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((day, i) => ({
    day, worked: i < 5, start: i < 5 ? "08:00" : null, end: i < 5 ? "17:00" : null,
  })),
});
const pad = (n) => String(n).padStart(2, "0");

d("The attendance bonus, from the settled days to the payroll", () => {
  let pool;
  let raw;
  let c;
  let month;
  let company;
  let abroad;
  let ada;
  let bea;
  let cleo;
  let dan;
  let emil;
  const bonus = require("../../src/modules/hr/attendance/attendance.bonus");
  const earningRepo = require("../../src/modules/hr/payroll/earning.repo");
  const one = async (sql, params) => (await raw.query(sql, params)).rows[0];
  const code = (p) => p.then(() => null, (e) => e.code);
  const RULE = { enabled: true, attendance_pct: 90, punctuality_pct: 90, amount: 20000 };

  /** Somebody who came every weekday of the month, but for `absent` days, and was late on `late` of them. */
  async function person(name, entityId, { absent = 0, late = 0, leave = 0 } = {}) {
    const e = await one(
      `INSERT INTO employee (full_name, entity_id, hired_on, work_schedule, base_salary, status, is_active, expected_start_time, expected_end_time, created_at)
       VALUES ($1, $2, '2020-01-01', $3, 220000, 'ACTIVE', true, '08:00', '17:00', '2020-01-02') RETURNING employee_id`,
      [name, entityId, week],
    );
    const [y, m] = month.split("-").map(Number);
    let n = 0;
    for (let day = 1; day <= new Date(Date.UTC(y, m, 0)).getUTCDate(); day += 1) {
      const wd = new Date(Date.UTC(y, m - 1, day)).getUTCDay();
      if (wd === 0 || wd === 6) continue;
      const status = n < absent ? "ABSENT" : n < absent + late ? "LATE" : n < absent + late + leave ? "ON_LEAVE" : "PRESENT";
      n += 1;
      await raw.query(
        "INSERT INTO attendance_day (employee_id, work_date, status, expected_start_time, minutes_late) VALUES ($1, $2, $3, '08:00', $4)",
        [e.employee_id, `${month}-${pad(day)}`, status, status === "LATE" ? 45 : 0],
      );
    }
    return e.employee_id;
  }
  const waiting = async (who) => (await raw.query("SELECT kind, label, amount::int AS amount, period_code, status FROM employee_earning WHERE employee_id = $1", [who])).rows;
  const row = (state, who) => state.people.find((p) => p.employee_id === who);

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    raw = await pool.connect();
    c = { query: (sql, params) => (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) ? Promise.resolve({ rows: [] }) : raw.query(sql, params)) };
    await raw.query("BEGIN");
    await raw.query("UPDATE employee SET is_active = false");
    month = (await one("SELECT to_char(date_trunc('month', (now() AT TIME ZONE 'Africa/Douala')) - interval '1 day', 'YYYY-MM') AS m")).m;
    company = (await one("INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ('ZZB', 'Bonus Test', 'CM') RETURNING entity_id")).entity_id;
    abroad = (await one("INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ('ZZA', 'Bonus Abroad', 'DE') RETURNING entity_id")).entity_id;
    ada = await person("Ada Always", company);
    bea = await person("Bea Once Late", company, { late: 1 });
    cleo = await person("Cleo Often Away", company, { absent: 6 });
    dan = await person("Dan Often Late", company, { late: 6 });
    emil = await person("Emil Abroad", abroad);
    // Both companies used the clock before that month: no day before a company's first punch is owed.
    for (const who of [ada, emil]) {
      await raw.query("INSERT INTO attendance_log (employee_id, clock_in_at, clock_out_at) VALUES ($1, $2::date - interval '30 days', $2::date - interval '30 days' + interval '9 hours')", [who, `${month}-01`]);
    }
  });
  beforeEach(() => raw.query("SAVEPOINT test_start"));
  afterEach(() => raw.query("ROLLBACK TO SAVEPOINT test_start"));
  afterAll(async () => {
    if (!raw) return;
    await raw.query("ROLLBACK");
    raw.release();
    await pool.end();
  });

  test("a company that never touched it gives no bonus, and nobody can be confirmed", async () => {
    expect(await bonus.rule(c)).toEqual({ enabled: false, attendance_pct: null, punctuality_pct: null, amount: null });
    expect((await bonus.month(c, { month })).people.some((p) => p.reached)).toBe(false);
    expect(await code(bonus.confirm(c, { month, employee_ids: [ada] }))).toBe("BONUS_OFF");
  });

  test("whoever reaches both marks is listed, whoever misses one is not", async () => {
    await bonus.setRule(c, RULE);
    const state = await bonus.month(c, { month });
    expect(state.finished).toBe(true);
    expect([ada, bea, cleo, dan].map((who) => row(state, who).reached)).toEqual([true, true, false, false]);
    expect(row(state, ada)).toMatchObject({ attendance_pct: 100, punctuality_pct: 100, pay_month: month, bonus: null, blocked: null });
    // Two different marks, so the one that was missed is the one that says so.
    expect(row(state, cleo).attendance_pct).toBeLessThan(90);
    expect(row(state, cleo).punctuality_pct).toBe(100);
    expect(row(state, dan).attendance_pct).toBe(100);
    expect(row(state, dan).punctuality_pct).toBeLessThan(90);
    expect(row(state, emil)).toMatchObject({ reached: true, blocked: "ABROAD", pay_month: null });
  });

  test("approved leave costs nobody the bonus", async () => {
    await bonus.setRule(c, RULE);
    const fay = await person("Fay On Leave", company, { leave: 8 });
    expect(row(await bonus.month(c, { month }), fay)).toMatchObject({ attendance_pct: 100, punctuality_pct: 100, reached: true });
  });

  test("a ticked name is one pay line on that month's payroll, however often it is confirmed; an unticked one is on none", async () => {
    await bonus.setRule(c, RULE);
    const state = await bonus.confirm(c, { month, employee_ids: [ada] });
    expect(row(state, ada).bonus).toEqual({ amount: 20000, status: "CONFIRMED", pay_month: month });
    await bonus.confirm(c, { month, employee_ids: [ada] });
    expect(await waiting(ada)).toEqual([{ kind: "BONUS", label: expect.stringMatching(/^Attendance bonus, \w+ \d{4}$/), amount: 20000, period_code: month, status: "PENDING" }]);
    expect(await waiting(bea)).toEqual([]);
    const pay = await earningRepo.pendingByEntityPeriod(c, company, month);
    expect(pay.map((p) => [p.employee_id, Number(p.total)])).toEqual([[ada, 20000]]);
  });

  test("one name that misses a mark stops the batch, and nobody in it is paid", async () => {
    await bonus.setRule(c, RULE);
    expect(await code(bonus.confirm(c, { month, employee_ids: [ada, cleo] }))).toBe("BONUS_NOT_REACHED");
    expect(await code(bonus.confirm(c, { month, employee_ids: [ada, emil] }))).toBe("NO_PAYROLL_LEFT");
    expect(await waiting(ada)).toEqual([]);
  });

  test("a payroll already validated is not touched: the bonus waits for the next one", async () => {
    await bonus.setRule(c, RULE);
    await raw.query("INSERT INTO payroll_run (entity_id, period_code, status) VALUES ($1, $2, 'VALIDATED')", [company, month]);
    const paid = row(await bonus.confirm(c, { month, employee_ids: [ada] }), ada).bonus.pay_month;
    expect(paid > month).toBe(true);
  });

  test("taking it back removes the pay line, and a bonus already paid cannot be taken back or confirmed again", async () => {
    await bonus.setRule(c, RULE);
    await bonus.confirm(c, { month, employee_ids: [ada, bea] });
    expect(row(await bonus.withdraw(c, { month, employee_id: bea }), bea).bonus).toBeNull();
    expect(await waiting(bea)).toEqual([]);
    expect(await code(bonus.withdraw(c, { month, employee_id: bea }))).toBe("NOT_FOUND");
    await raw.query("UPDATE employee_earning SET status = 'APPLIED' WHERE employee_id = $1", [ada]);
    expect(await code(bonus.withdraw(c, { month, employee_id: ada }))).toBe("BONUS_PAID");
    expect(await code(bonus.confirm(c, { month, employee_ids: [ada] }))).toBe("BONUS_PAID");
    expect(row(await bonus.month(c, { month }), ada).bonus.status).toBe("PAID");
  });

  test("turning it off, or changing the amount, leaves the names already confirmed as they were", async () => {
    await bonus.setRule(c, RULE);
    await bonus.confirm(c, { month, employee_ids: [ada] });
    await bonus.setRule(c, { amount: 50000 });
    await bonus.setRule(c, { enabled: false });
    expect((await waiting(ada))[0]).toMatchObject({ amount: 20000, status: "PENDING" });
    expect(await bonus.rule(c)).toEqual({ ...RULE, enabled: false, amount: 50000 });
  });
});
