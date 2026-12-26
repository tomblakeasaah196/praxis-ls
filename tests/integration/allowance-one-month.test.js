"use strict";

/**
 * An allowance for one month on the Pay tab, against a real schema (PPL-05):
 * it is in sight from the day it is added, also when its month is still to
 * come, and it leaves the list once its month is well past. Rolled back;
 * self-skips without DATABASE_URL.
 */
const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("An allowance for one month only", () => {
  let pool;
  let c;
  const employees = require("../../src/modules/master/employees/employees.service");

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
  });
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });
  beforeEach(() => c.query("BEGIN"));
  afterEach(() => c.query("ROLLBACK"));

  test("is listed until the month after its own, and an allowance for every month as before", async () => {
    const { rows } = await c.query("INSERT INTO employee (full_name, hired_on, base_salary) VALUES ('One Month', '2020-01-01', 300000) RETURNING employee_id");
    const id = rows[0].employee_id;
    const add = (label, periodicity, effective_on) => employees.addAllowance(c, { id, body: { label, kind: "ALLOWANCE", amount: 50000, periodicity, effective_on, in_gross: true } });
    await add("Transport", "MONTHLY", null);
    await add("Later", "MONTHLY", "2026-12-01");
    await add("Relocation", "ONE_OFF", "2026-12-01");
    const on = async (day) => (await employees.pay(c, id, { on: day })).lines.map((l) => l.label);
    expect(await on("2026-11-15")).toEqual(["Relocation", "Transport"]);
    expect(await on("2026-12-31")).toEqual(["Later", "Relocation", "Transport"]);
    expect(await on("2027-01-31")).toEqual(["Later", "Relocation", "Transport"]);
    expect(await on("2027-02-01")).toEqual(["Later", "Transport"]);
    expect((await employees.pay(c, id, { on: "2026-12-31" })).monthly_gross).toBe(400000);
  });

  test("is refused for a month whose payroll is validated", async () => {
    const co = (await c.query("INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ('ZZM', 'One Month Test', 'CM') RETURNING entity_id")).rows[0].entity_id;
    const { rows } = await c.query("INSERT INTO employee (full_name, hired_on, base_salary, entity_id) VALUES ('One Month', '2020-01-01', 300000, $1) RETURNING employee_id", [co]);
    await c.query("INSERT INTO payroll_run (entity_id, period_code, status) VALUES ($1, '2026-12', 'VALIDATED')", [co]);
    const add = (effective_on) => employees.addAllowance(c, { id: rows[0].employee_id, body: { label: "Relocation", amount: 50000, periodicity: "ONE_OFF", effective_on } }).then(() => null, (e) => e.code);
    expect(await add("2026-12-01")).toBe("MONTH_ALREADY_PAID");
    expect(await add("2027-01-01")).toBeNull();
  });
});
