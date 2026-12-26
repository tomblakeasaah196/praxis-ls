"use strict";

/**
 * A login and the employee record it is linked to, against a real tenant
 * (PPL-01, PPL-02; owner decision D15 of the year-end review). What the unit
 * test cannot prove: that saving the staff file renames the login, that it
 * leaves the sign-in email exactly as it was, and what Users is told.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise. Everything happens in one transaction that is rolled back, so the
 * service's own BEGIN and COMMIT are passed over.
 */
jest.mock("../../src/services/email.service", () => ({ send: jest.fn(async () => undefined) }));

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("A login takes its name from the employee record, and its email only from an administrator", () => {
  let pool;
  let raw;
  let c;
  const employees = () => require("../../src/modules/master/employees/employees.service");
  const users = () => require("../../src/modules/security/app_user/app_user.service");
  const repo = () => require("../../src/modules/security/app_user/app_user.repo");
  const { takeNames } = require("../../src/modules/security/app_user/app_user.from_employee");
  const email = require("../../src/services/email.service");

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    raw = await pool.connect();
    c = { query: (sql, params) => (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) ? Promise.resolve({ rows: [] }) : raw.query(sql, params)) };
  });
  afterAll(async () => {
    if (raw) raw.release();
    if (pool) await pool.end();
  });
  beforeEach(async () => {
    email.send.mockClear();
    await raw.query("BEGIN");
  });
  afterEach(() => raw.query("ROLLBACK"));

  /** Somebody on file, with a login. */
  async function person(name, workEmail, { signIn = workEmail, linked = true } = {}) {
    const e = await employees().create(c, { data: { full_name: name, email: workEmail, hired_on: "2024-01-08", base_salary: 300000 } });
    const { rows } = await raw.query(
      "INSERT INTO app_user (email, full_name, password_hash, employee_id) VALUES ($1, $2, 'x', $3) RETURNING user_id",
      [signIn, name, linked ? e.employee_id : null],
    );
    return { employeeId: e.employee_id, userId: rows[0].user_id };
  }
  const login = async (id) => (await raw.query("SELECT full_name, email::text AS email FROM app_user WHERE user_id = $1", [id])).rows[0];
  const listed = async (id) => (await repo().listUsersSafe(c, { limit: 500 })).find((u) => u.user_id === id);

  test("a name corrected in HR is the login's name at once, and nobody else's", async () => {
    const ada = await person("Ada Wrong", "ada@ci.test");
    const bea = await person("Bea Third", "bea@ci.test");
    await employees().update(c, { id: ada.employeeId, patch: { full_name: "Ada Right" } });
    expect(await login(ada.userId)).toEqual({ full_name: "Ada Right", email: "ada@ci.test" });
    expect(await login(bea.userId)).toEqual({ full_name: "Bea Third", email: "bea@ci.test" });
  });

  test("no change on the employee record moves the sign-in email: the form, the import's way, or the morning job", async () => {
    const ada = await person("Ada Second", "ada@ci.test");
    await employees().update(c, { id: ada.employeeId, patch: { email: "ada@moved.test", personal_email: "ada@home.test", full_name: "Ada Married" } });
    await takeNames(c);
    expect(await login(ada.userId)).toEqual({ full_name: "Ada Married", email: "ada@ci.test" });
    expect(email.send).not.toHaveBeenCalled();
    expect(await listed(ada.userId)).toMatchObject({ email: "ada@ci.test", work_email: "ada@moved.test", new_work_email: "ada@moved.test" });
  });

  test("an administrator confirms it: the sign-in email moves, and both addresses are written to", async () => {
    const ada = await person("Ada Second", "ada@ci.test");
    await employees().update(c, { id: ada.employeeId, patch: { email: "Ada@Moved.test" } });
    const out = await users().decideWorkEmail(c, { id: ada.userId, email: "ada@moved.test", use: true });
    expect(out).toMatchObject({ email: "ada@moved.test", new_work_email: null });
    expect((await login(ada.userId)).email).toBe("ada@moved.test");
    expect(email.send.mock.calls.map(([, m]) => m.to)).toEqual(["ada@ci.test", "ada@moved.test"]);
  });

  test("or keeps the one in use: Users stops asking, until HR writes another", async () => {
    const ada = await person("Ada Second", "ada@ci.test");
    await employees().update(c, { id: ada.employeeId, patch: { email: "ada@moved.test" } });
    await users().decideWorkEmail(c, { id: ada.userId, email: "ada@moved.test", use: false });
    expect(await listed(ada.userId)).toMatchObject({ email: "ada@ci.test", new_work_email: null });
    await employees().update(c, { id: ada.employeeId, patch: { email: "ada@again.test" } });
    expect((await listed(ada.userId)).new_work_email).toBe("ada@again.test");
  });

  test("an address that cannot be signed in with is not offered", async () => {
    const ada = await person("Ada Second", "ada@ci.test");
    await raw.query("UPDATE employee SET email = 'none yet' WHERE employee_id = $1", [ada.employeeId]);
    expect(await listed(ada.userId)).toMatchObject({ work_email: null, new_work_email: null });
    await raw.query("UPDATE employee SET email = NULL WHERE employee_id = $1", [ada.employeeId]);
    expect(await listed(ada.userId)).toMatchObject({ work_email: null, new_work_email: null });
  });

  test("names that differed before are put right for everybody linked, and only for them", async () => {
    const ada = await person("Ada Second", "ada@ci.test");
    const desk = await person("Desk Person", "desk@ci.test", { linked: false });
    await raw.query("UPDATE app_user SET full_name = 'A. Second' WHERE user_id = $1", [ada.userId]);
    await raw.query("UPDATE app_user SET full_name = 'Operations Desk' WHERE user_id = $1", [desk.userId]);
    const changed = (await takeNames(c)).map((r) => [r.user_id, r.was, r.full_name]);
    expect(changed).toContainEqual([ada.userId, "A. Second", "Ada Second"]);
    expect((await login(desk.userId)).full_name).toBe("Operations Desk");
    expect(await takeNames(c)).toEqual([]);
  });
});
