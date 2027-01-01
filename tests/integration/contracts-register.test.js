"use strict";

/**
 * The Contracts register's own queries, against a real tenant.
 *
 *   PEO-04  a contract already warned about stays on the page's list, and is
 *           left out of the daily job's
 *   PEO-15  a contract past its end stays listed until it is renewed or ended
 *   PEO-16  a salary signed in a contract and not yet on the staff record
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise. Everything happens in one transaction that is rolled back.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("The contracts register", () => {
  let pool;
  let c;
  let employee;
  const repo = () => require("../../src/modules/hr/hr_contract/hr_contract.repo");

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
      `INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ('CICTR', 'CI Contracts', 'CM')
       ON CONFLICT (code) DO UPDATE SET legal_name = corporate_entity.legal_name RETURNING entity_id`,
    );
    employee = await require("../../src/modules/master/employees/employees.service")
      .create(c, { data: { full_name: "CI Contract Person", entity_id: rows[0].entity_id, hired_on: "2024-01-08", base_salary: 300000 } });
  });
  afterEach(() => c.query("ROLLBACK"));

  const contract = async (over) => (await c.query(
    `INSERT INTO hr_contract (employee_id, kind, status, effective_on, end_on, gross_salary, signed_on)
     VALUES ($1, $2, $3, CURRENT_DATE - 300, CURRENT_DATE + $4::int, $5, CURRENT_DATE - $6::int) RETURNING hr_contract_id`,
    [employee.employee_id, over.kind || "EMPLOYMENT", over.status || "SIGNED", over.endsIn, over.salary ?? 300000, over.signedAgo ?? 10],
  )).rows[0].hr_contract_id;
  const ids = (rows) => rows.filter((r) => r.employee_id === employee.employee_id).map((r) => r.hr_contract_id);

  test("a warned contract leaves the job's list and stays on the page", async () => {
    const id = await contract({ endsIn: 12 });
    expect(ids(await repo().lapsingWithin(c, { days: 30, unwarned: true }))).toEqual([id]);
    const { warnOn } = require("../../src/jobs/handlers/contract-lapse");
    expect((await warnOn(c)).expiring).toBeGreaterThanOrEqual(1);
    expect(ids(await repo().lapsingWithin(c, { days: 30, unwarned: true }))).toEqual([]);
    expect(ids(await repo().lapsingWithin(c, { days: 60 }))).toEqual([id]);
  });

  test("a contract past its end is listed until it is ended", async () => {
    const id = await contract({ endsIn: -3 });
    const [row] = (await repo().pastEnd(c)).filter((r) => r.hr_contract_id === id);
    expect(row.days_left).toBe(-3);
    expect(ids(await repo().lapsingWithin(c, { days: 60 }))).toEqual([]);
    await c.query("UPDATE hr_contract SET status = 'ENDED' WHERE hr_contract_id = $1", [id]);
    expect(ids(await repo().pastEnd(c))).toEqual([]);
  });

  test("a contract's own page says whose it is", async () => {
    const { contract: page } = await require("../../src/modules/hr/hr_contract/hr_contract.engine").workspace(c, await contract({ endsIn: 200 }));
    expect(page.employee_name).toBe("CI Contract Person");
  });

  test("a raise signed and not on the staff record is named, with both figures", async () => {
    const raise = await contract({ endsIn: 200, salary: 350000 });
    expect(await repo().salaryBehind(c, raise)).toMatchObject({ on_contract: 350000, on_file: 300000 });
    expect(await repo().salaryBehind(c, await contract({ endsIn: 200, salary: 300000 }))).toBeNull();
    expect(await repo().salaryBehind(c, await contract({ endsIn: 200, salary: 350000, signedAgo: 200 }))).toBeNull();
  });
});
