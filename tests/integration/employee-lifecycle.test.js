"use strict";

/**
 * First days, last days and who a payroll run pays, against a real tenant
 * (15640). The rules are unit-tested; this proves the SQL under them: the
 * suspension rows, the job's two queries, the roster that pays somebody up to
 * the day they were suspended or left, and the list of who it leaves off.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise. Everything happens in one transaction that is rolled back.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("Employee lifecycle and the payroll roster", () => {
  let pool;
  let c;
  let entity;
  const repo = () => require("../../src/modules/master/employees/employees.repo");
  const service = () => require("../../src/modules/master/employees/employees.service");
  const lifecycle = () => require("../../src/modules/master/employees/employees.lifecycle");
  const payroll = () => require("../../src/modules/hr/payroll/payroll.repo");
  const month = { from: "2026-09-01", to: "2026-09-30" };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
  });
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });
  beforeEach(async () => {
    await c.query("BEGIN");
    const { rows } = await c.query(
      `INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ('CILIFE', 'CI Lifecycle', 'CM')
       ON CONFLICT (code) DO UPDATE SET legal_name = corporate_entity.legal_name RETURNING entity_id`,
    );
    entity = rows[0].entity_id;
  });
  afterEach(() => c.query("ROLLBACK"));

  const hire = (name, over = {}) => service().create(c, { data: { full_name: name, entity_id: entity, hired_on: "2024-01-08", base_salary: 300000, ...over } });
  const roster = async () => (await payroll().payrollRoster(c, { entityId: entity, ...month })).map((r) => r.full_name);
  const off = async (paidBefore = []) => (await payroll().leftOff(c, { entityId: entity, ...month, paidBefore })).map((r) => r.full_name);

  test("a start date to come is Pending, and the job makes it Active on the day", async () => {
    const e = await hire("Later", { hired_on: "2099-01-04" });
    expect(e.status).toBe("PENDING");
    expect(e.is_active).toBe(false);
    await c.query("UPDATE employee SET hired_on = '2026-01-05' WHERE employee_id = $1", [e.employee_id]);
    expect((await lifecycle().morning(c)).started).toBeGreaterThanOrEqual(1);
    expect(await repo().getBare(c, e.employee_id)).toMatchObject({ status: "ACTIVE", is_active: true });
  });

  test("suspended mid-month stays on the run for the days before; the whole month off is named instead", async () => {
    const mid = await hire("Mid");
    const all = await hire("Whole");
    await repo().update(c, mid.employee_id, { status: "SUSPENDED" });
    await repo().update(c, all.employee_id, { status: "SUSPENDED" });
    await repo().openSuspension(c, { employeeId: mid.employee_id, startsOn: "2026-09-22" });
    await repo().openSuspension(c, { employeeId: all.employee_id, startsOn: "2026-08-10" });
    expect(await roster()).toEqual(["Mid"]);
    const [row] = await payroll().payrollRoster(c, { entityId: entity, ...month });
    expect(row.suspensions).toEqual([{ from: "2026-09-22", to: null }]);
    expect(await off()).toEqual(["Whole"]);
    // A second Suspend while one runs opens nothing.
    expect(await repo().openSuspension(c, { employeeId: mid.employee_id, startsOn: "2026-09-25" })).toBeNull();
  });

  test("somebody who left on the 12th is paid for September even when it is run in October", async () => {
    const e = await hire("Leaver");
    await lifecycle().endEmployment(c, { id: e.employee_id, data: { last_day: "2026-09-12", reason: "RESIGNATION" } });
    expect(await repo().getBare(c, e.employee_id)).toMatchObject({ status: "TERMINATED", is_active: false, terminated_on: "2026-09-12" });
    expect(await roster()).toEqual(["Leaver"]);
    const october = { from: "2026-10-01", to: "2026-10-31" };
    expect(await payroll().payrollRoster(c, { entityId: entity, ...october })).toEqual([]);
    expect((await payroll().leftOff(c, { entityId: entity, ...october, paidBefore: [] })).map((r) => r.full_name)).toEqual(["Leaver"]);
  });

  test("a departure recorded ahead is finished the morning after the last day", async () => {
    const e = await hire("Ahead");
    const out = await lifecycle().endEmployment(c, { id: e.employee_id, data: { last_day: "2099-06-30", reason: "RETIREMENT" } });
    expect(out.when).toBe("scheduled");
    expect(await repo().departuresDue(c, "2099-06-30")).toEqual([]);
    expect((await repo().departuresDue(c, "2099-07-01")).map((r) => r.employee_id)).toEqual([e.employee_id]);
    await lifecycle().morning(c, { now: new Date("2099-07-01T03:00:00Z") });
    expect((await repo().getBare(c, e.employee_id)).status).toBe("TERMINATED");
  });
});
