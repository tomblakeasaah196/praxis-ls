"use strict";
/**
 * Removing a person who never had a sign-in (PRG-06), and the shared-mailbox
 * handover (PRG-05), against the real platform and tenant databases.
 *
 * A person HR recorded who never got a login has no app_user row. They must be
 * found by their employee record, removed whole when nothing hangs on them, and
 * set Terminated when something does. Same approval flow as every purge: the
 * CEO's link, a code, the admin's password. Mail is captured, not sent. Needs the
 * same databases as purge-console.test.js, and COMMITS (the service opens its
 * own connection), so what it creates it removes.
 */
const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID && !!process.env.TENANT_DB_SUPERUSER;
const d = hasDb ? describe : describe.skip;

const mockSent = [];
jest.mock("../../src/services/platform/platform-mail.service", () => ({
  send: jest.fn(async (msg) => {
    mockSent.push(msg);
    return { ok: true };
  }),
  transportFrom: jest.fn(),
}));

const sent = mockSent;

d("purge: a person with no sign-in (real Postgres)", () => {
  const SLUG = "citenant";
  const PASSWORD = "Purge-test-password-2";
  const entityId = process.env.TEST_ENTITY_ID;
  const tag = Math.random().toString(36).slice(2, 8);
  const made = { employees: [], users: [], scopes: [] };
  let pool;
  let platformDb;
  let service;
  let adminId;
  let passwordHash;
  const admins = [];
  // An admin may ask for five codes in fifteen minutes, and this file removes more people than that.
  const newAdmin = async () => {
    const { rows: [admin] } = await platformDb.query(
      `INSERT INTO platform.platform_user (email, full_name, password_hash, role, is_active)
       VALUES ($1, 'Purge Person Admin', $2, 'PLATFORM_ROOT_ADMIN', true) RETURNING platform_user_id`,
      [`purge-person-admin-${tag}-${admins.length}@example.test`, passwordHash],
    );
    adminId = admin.platform_user_id;
    admins.push(adminId);
  };
  let ceoUserId;
  let ceoEmail;

  const tokenFrom = (msg) => (String(msg.text).match(/purge\/approve\/([A-Za-z0-9_-]{20,})/) || [])[1];
  const codeFrom = (msg) => (String(msg.text).match(/\b(\d{6})\b/) || [])[1];
  const exists = async (table, pk, id) => (await pool.query(`SELECT 1 FROM ${table} WHERE ${pk} = $1`, [id])).rowCount > 0;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    platformDb = require("../../src/services/platform/db");
    service = require("../../src/services/platform/purge/purge.service");
    const argon2 = require("argon2");

    passwordHash = await argon2.hash(PASSWORD);
    await newAdmin();

    // The tenant's CEO: the one already there, or one made for the test.
    const { rows: ceos } = await pool.query(
      `SELECT u.user_id, u.email FROM app_user u JOIN user_role ur ON ur.user_id = u.user_id
         JOIN role r ON r.role_id = ur.role_id WHERE r.code = 'CEO' AND u.status = 'ACTIVE'
        ORDER BY u.created_at ASC LIMIT 1`,
    );
    if (ceos[0]) {
      ceoEmail = ceos[0].email;
    } else {
      const { rows: [u] } = await pool.query(
        "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Test Ceo', 'x', 'ACTIVE') RETURNING user_id, email",
        [`ceo-person-${tag}@example.test`],
      );
      await pool.query("INSERT INTO user_role (user_id, role_id) SELECT $1, role_id FROM role WHERE code = 'CEO'", [u.user_id]);
      ceoUserId = u.user_id;
      ceoEmail = u.email;
    }
  });

  afterAll(async () => {
    for (const id of made.scopes) await pool.query("DELETE FROM scope WHERE scope_id = $1", [id]).catch(() => {});
    for (const id of made.users) {
      await pool.query("DELETE FROM email_connection_member WHERE user_id = $1", [id]).catch(() => {});
      await pool.query("DELETE FROM app_user WHERE user_id = $1", [id]).catch(() => {});
    }
    for (const id of made.employees) {
      for (const t of ["attendance_log", "attendance_day", "leave_ledger", "hr_contract", "employee_allowance"]) await pool.query(`DELETE FROM ${t} WHERE employee_id = $1`, [id]).catch(() => {});
      await pool.query("UPDATE employee SET reports_to = NULL WHERE reports_to = $1", [id]).catch(() => {});
      await pool.query("DELETE FROM employee WHERE employee_id = $1", [id]).catch(() => {});
    }
    if (ceoUserId) {
      await pool.query("DELETE FROM user_role WHERE user_id = $1", [ceoUserId]).catch(() => {});
      await pool.query("DELETE FROM app_user WHERE user_id = $1", [ceoUserId]).catch(() => {});
    }
    for (const id of admins) await platformDb.query("UPDATE platform.platform_user SET is_active = false WHERE platform_user_id = $1", [id]).catch(() => {});
    if (pool) await pool.end();
    if (platformDb) await platformDb.close();
  });

  const mkEmployee = async (name, reportsTo = null) => {
    const { rows: [e] } = await pool.query(
      "INSERT INTO employee (full_name, status, staff_no, email, reports_to) VALUES ($1, 'ACTIVE', $2, $3, $4) RETURNING employee_id",
      [name, `PT-${tag}-${made.employees.length}`, `${name.toLowerCase().replace(/ /g, ".")}-${tag}@example.test`, reportsTo],
    );
    made.employees.push(e.employee_id);
    return e.employee_id;
  };

  const mkUser = async (name, employeeId = null) => {
    const { rows: [u] } = await pool.query(
      "INSERT INTO app_user (email, full_name, password_hash, status, employee_id) VALUES ($1, $2, 'x', 'ACTIVE', $3) RETURNING user_id",
      [`${name.toLowerCase().replace(/ /g, ".")}-${tag}@example.test`, name, employeeId],
    );
    made.users.push(u.user_id);
    return u.user_id;
  };

  /** Ask, approve on the link, take the code, run. */
  async function removePerson(id, extra = {}) {
    await newAdmin();
    sent.length = 0;
    const req = await service.createRequest(adminId, { slug: SLUG, type: "person", id, reason: "Hired by mistake and never used the system.", ...extra }, null);
    const mail = sent.find((m) => [].concat(m.to).includes(ceoEmail));
    await service.decide(tokenFrom(mail), { decision: "approve", name: "Test Ceo" }, null);
    sent.length = 0;
    await service.sendCode(adminId, req.purge_id, null);
    const done = await service.run(adminId, req.purge_id, { password: PASSWORD, code: codeFrom(sent[0]) }, null);
    return { req, done, mail };
  }

  test("search finds an employee with no sign-in by name, first name, email or staff number, once", async () => {
    const lonely = await mkEmployee("Zoelle Nosignin");
    const linked = await mkEmployee("Yvanne Haslogin");
    const login = await mkUser("Yvanne Haslogin", linked);

    for (const q of ["Zoelle Nosignin", "zoelle", `zoelle.nosignin-${tag}`, `PT-${tag}-0`]) {
      const hits = await service.search(SLUG, { type: "person", q });
      expect(hits.find((h) => h.id === lonely)).toMatchObject({ label: "Zoelle Nosignin", has_login: false, what: "Person" });
      expect(hits.filter((h) => h.id === lonely)).toHaveLength(1);
    }
    // A login and its employee are one person, answered with the login.
    const both = await service.search(SLUG, { type: "person", q: "Yvanne" });
    expect(both.filter((h) => h.label === "Yvanne Haslogin")).toHaveLength(1);
    expect(both.find((h) => h.label === "Yvanne Haslogin")).toMatchObject({ id: login, has_login: true });
    expect(both.some((h) => h.id === linked)).toBe(false);

    // The hidden employee root is not a record type anyone may ask for.
    await expect(service.search(SLUG, { type: "employee", q: "x" })).rejects.toMatchObject({ code: "PURGE_BAD_TYPE" });
    expect(service.types().some((t) => t.key === "employee")).toBe(false);
  });

  test("with no history the employee is deleted completely; links to them are cleared; the log keeps the snapshot", async () => {
    const gone = await mkEmployee("Wanda Neverhere");
    const report = await mkEmployee("Vic Reportsto", gone);
    await pool.query("INSERT INTO employee_allowance (employee_id, label, amount) VALUES ($1, 'Transport', 5000)", [gone]);
    await pool.query("INSERT INTO hr_contract (employee_id, kind, status) VALUES ($1, 'CDI', 'DRAFT')", [gone]);
    const { rows: [scope] } = await pool.query(
      "INSERT INTO scope (entity_id, code, name, head_employee_id) VALUES ($1, $2, 'Unit', $3) RETURNING scope_id",
      [entityId, `PT${tag}`, gone],
    );
    made.scopes.push(scope.scope_id);

    const preview = await service.preview(SLUG, { type: "person", id: gone });
    expect(preview.person).toMatchObject({ has_login: false, full_name: "Wanda Neverhere" });
    expect(preview.employee.mode).toBe("delete");
    expect(preview.employee.history).toEqual([]);
    expect(preview.employee.sentences.join(" ")).toMatch(/deleted completely/);
    expect(preview.blockers).toEqual([]);
    expect(preview.dry_run.ok).toBe(true);
    const attached = Object.fromEntries(preview.employee.attached.map((a) => [`${a.table}|${a.outcome}`, a.count]));
    expect(attached["hr_contract|goes"]).toBe(1);
    expect(attached["employee_allowance|goes"]).toBe(1);
    expect(attached["employee|link cleared"]).toBe(1);
    expect(attached["scope|link cleared"]).toBe(1);
    // A dry run changes nothing.
    expect(await exists("employee", "employee_id", gone)).toBe(true);

    const { req, done, mail } = await removePerson(gone);
    expect(done.status).toBe("executed");
    expect(mail.text).toMatch(/deleted completely/);
    expect(done.result.account).toMatchObject({ login: "none", employee: "deleted" });

    expect(await exists("employee", "employee_id", gone)).toBe(false);
    // TEST's one-way copy of the employee goes too, so they leave its roster.
    expect((await pool.query("SELECT 1 FROM sandbox.employee WHERE employee_id = $1", [gone])).rowCount).toBe(0);
    expect((await pool.query("SELECT count(*)::int AS n FROM hr_contract WHERE employee_id = $1", [gone])).rows[0].n).toBe(0);
    expect((await pool.query("SELECT count(*)::int AS n FROM employee_allowance WHERE employee_id = $1", [gone])).rows[0].n).toBe(0);
    expect((await pool.query("SELECT reports_to FROM employee WHERE employee_id = $1", [report])).rows[0].reports_to).toBeNull();
    expect((await pool.query("SELECT head_employee_id FROM scope WHERE scope_id = $1", [scope.scope_id])).rows[0].head_employee_id).toBeNull();

    // Gone from the search, so from every list that reads the same table.
    expect((await service.search(SLUG, { type: "person", q: `wanda.neverhere-${tag}` })).length).toBe(0);

    const { rows: [tlog] } = await pool.query("SELECT * FROM purge_log WHERE purge_id = $1", [req.purge_id]);
    expect(tlog).toMatchObject({ kind: "person", root_type: "person", root_label: "Person Wanda Neverhere" });
    expect(tlog.snapshot.rows.some((r) => r.table === "employee" && r.row.employee_id === gone)).toBe(true);
    expect(tlog.unlinked.map((u) => `${u.table}.${u.column}`).sort()).toEqual(["employee.reports_to", "scope.head_employee_id"]);
    expect(JSON.stringify(tlog.snapshot)).not.toMatch(/password_hash/);
    expect((await service.getLog(req.purge_id)).kind).toBe("person");
    expect(done.result.mirrored).toBe(true);
  });

  test("with history the employee is set Terminated and keeps their name; nothing is deleted", async () => {
    const kept = await mkEmployee("Ugo Hadattendance");
    const { rows: [att] } = await pool.query("INSERT INTO attendance_log (employee_id, clock_in_at) VALUES ($1, now()) RETURNING attendance_id", [kept]);

    const preview = await service.preview(SLUG, { type: "person", id: kept });
    expect(preview.employee.mode).toBe("terminate");
    expect(preview.employee.history).toEqual([{ key: "attendance", label: "Attendance records", count: 1 }]);
    expect(preview.employee.sentences.join(" ")).toMatch(/marked Terminated/);
    expect(preview.dry_run.ok).toBe(true);
    expect(preview.employee.attached.find((a) => a.table === "attendance_log")).toMatchObject({ outcome: "kept", count: 1 });
    // Each thing once: no second "attendance records" line beside the rows themselves.
    expect(preview.employee.attached.filter((a) => a.table === "attendance")).toEqual([]);

    const { req, done } = await removePerson(kept);
    expect(done.status).toBe("executed");
    expect(done.result.account).toMatchObject({ login: "none", employee: "terminated" });
    const { rows: [e] } = await pool.query("SELECT full_name, status, is_active, terminated_on FROM employee WHERE employee_id = $1", [kept]);
    expect(e).toMatchObject({ full_name: "Ugo Hadattendance", status: "TERMINATED", is_active: false });
    expect(e.terminated_on).not.toBeNull();
    expect(await exists("attendance_log", "attendance_id", att.attendance_id)).toBe(true);
    const { rows: [tlog] } = await pool.query("SELECT kind, snapshot, counts FROM purge_log WHERE purge_id = $1", [req.purge_id]);
    expect(tlog.kind).toBe("person");
    expect(tlog.counts).toEqual({ employee: 1 });
    expect(tlog.snapshot.rows[0]).toMatchObject({ table: "employee", action: "terminate" });
  });

  /** A leave type for ledger lines, made once. */
  async function leaveType() {
    const { rows } = await pool.query("SELECT leave_type_id FROM leave_type LIMIT 1");
    if (rows[0]) return rows[0].leave_type_id;
    const { rows: [t] } = await pool.query("INSERT INTO leave_type (code, name) VALUES ($1, 'Annual') RETURNING leave_type_id", [`PT${tag}`]);
    return t.leave_type_id;
  }

  const absentDay = (employeeId, date, extra = "") => pool.query(
    `INSERT INTO attendance_day (employee_id, work_date, status ${extra ? ", " + extra.split("=")[0] : ""})
     VALUES ($1, $2, 'ABSENT' ${extra ? ", " + extra.split("=")[1] : ""}) RETURNING attendance_day_id`,
    [employeeId, date],
  );

  test("reconciler absences, accruals and opening balances are not history: a full delete that lists each thing once", async () => {
    const quiet = await mkEmployee("Sia Systemrows");
    const lt = await leaveType();
    for (const day of ["2026-12-01", "2026-12-02", "2026-12-03"]) await absentDay(quiet, day);
    await pool.query("INSERT INTO leave_ledger (employee_id, leave_type_id, period_year, period_month, kind, days, note) VALUES ($1, $2, 2026, 12, 'ACCRUAL', 1.5, 'Accrual 12/2026')", [quiet, lt]);
    await pool.query("INSERT INTO leave_ledger (employee_id, leave_type_id, period_year, kind, days, note) VALUES ($1, $2, 2026, 'ADJUSTMENT', 10, 'Opening balance set by employee import')", [quiet, lt]);

    const preview = await service.preview(SLUG, { type: "person", id: quiet });
    expect(preview.employee.mode).toBe("delete");
    expect(preview.employee.history).toEqual([]);
    expect(preview.dry_run.ok).toBe(true);
    const lines = preview.employee.attached;
    expect(lines.filter((a) => a.what === "attendance days")).toEqual([{ table: "attendance_day", what: "attendance days", outcome: "goes", count: 3 }]);
    expect(lines.filter((a) => a.what === "leave entries")).toEqual([{ table: "leave_ledger", what: "leave entries", outcome: "goes", count: 2 }]);
    expect(lines.some((a) => /records$/.test(a.what))).toBe(false);

    const { done } = await removePerson(quiet);
    expect(done.result.account).toMatchObject({ employee: "deleted" });
    expect(await exists("employee", "employee_id", quiet)).toBe(false);
    expect((await pool.query("SELECT count(*)::int AS n FROM attendance_day WHERE employee_id = $1", [quiet])).rows[0].n).toBe(0);
    expect((await pool.query("SELECT count(*)::int AS n FROM leave_ledger WHERE employee_id = $1", [quiet])).rows[0].n).toBe(0);
  });

  test("an absence that was justified, corrected or charged is history: set Terminated, rows kept", async () => {
    const cases = [
      ["Jad Justified", "justified=true", 1],
      ["Cor Corrected", "corrected_at=now()", 1],
      ["Dee Deducted", "deduction_amount=2500", 1],
    ];
    for (const [name, extra] of cases) {
      const id = await mkEmployee(name);
      await absentDay(id, "2026-12-01");
      await absentDay(id, "2026-12-02", extra);
      const preview = await service.preview(SLUG, { type: "person", id });
      expect(preview.employee.mode).toBe("terminate");
      expect(preview.employee.history).toEqual([{ key: "attendance", label: "Attendance records", count: 1 }]);
      // The bare absence is kept with the rest, listed once.
      expect(preview.employee.attached.filter((a) => a.table === "attendance_day")).toEqual([{ table: "attendance_day", what: "attendance days", outcome: "kept", count: 2 }]);
    }
    // A leave request is history, and the ledger line tied to it with it.
    const lt = await leaveType();
    const tied = await mkEmployee("Tia Tiedleave");
    const { rows: [lr] } = await pool.query("INSERT INTO leave_request (employee_id, kind, starts_on, ends_on) VALUES ($1, 'leave', '2026-12-07', '2026-12-08') RETURNING leave_request_id", [tied]);
    await pool.query("INSERT INTO leave_ledger (employee_id, leave_type_id, period_year, kind, days, leave_request_id) VALUES ($1, $2, 2026, 'TAKEN', -2, $3)", [tied, lt, lr.leave_request_id]);
    const preview = await service.preview(SLUG, { type: "person", id: tied });
    expect(preview.employee.mode).toBe("terminate");
    expect(preview.employee.history).toEqual([{ key: "leave", label: "Leave records", count: 2 }]);
    await pool.query("DELETE FROM leave_ledger WHERE employee_id = $1", [tied]);
    await pool.query("DELETE FROM leave_request WHERE leave_request_id = $1", [lr.leave_request_id]);
  });

  test("attendance that appears after the CEO said yes turns a deletion into a refusal; nothing is removed", async () => {
    const raced = await mkEmployee("Tess Racedwith");
    sent.length = 0;
    const req = await service.createRequest(adminId, { slug: SLUG, type: "person", id: raced, reason: "Hired by mistake and never used the system." }, null);
    await service.decide(tokenFrom(sent.find((m) => [].concat(m.to).includes(ceoEmail))), { decision: "approve", name: "Test Ceo" }, null);
    await pool.query("INSERT INTO attendance_log (employee_id, clock_in_at) VALUES ($1, now())", [raced]);
    sent.length = 0;
    await service.sendCode(adminId, req.purge_id, null);
    await expect(service.run(adminId, req.purge_id, { password: PASSWORD, code: codeFrom(sent[0]) }, null)).rejects.toMatchObject({ code: "PURGE_PLAN_CHANGED" });
    expect(await exists("employee", "employee_id", raced)).toBe(true);
    await service.cancel(adminId, req.purge_id, null);
  });

  /** An employee holding a matricule from the real sequence, as a hire would. */
  const mkNumbered = async (name) => {
    const repo = require("../../src/modules/master/employees/employees.repo");
    const staffNo = await repo.allocateStaffNo(pool, { entity_id: null });
    const { rows: [e] } = await pool.query(
      "INSERT INTO employee (full_name, status, staff_no, email) VALUES ($1, 'ACTIVE', $2, $3) RETURNING employee_id",
      [name, staffNo, `${name.toLowerCase().replace(/ /g, ".")}-${tag}@example.test`],
    );
    made.employees.push(e.employee_id);
    return { id: e.employee_id, staffNo };
  };
  const nextNumber = async () => require("../../src/modules/master/employees/employees.repo").allocateStaffNo(pool, { entity_id: null });

  test("a person already set Terminated by a purge, with only system-made rows, can be deleted, and the last matricule goes back to the pool", async () => {
    const { id, staffNo } = await mkNumbered("Lena Alreadygone");
    // The old flow: a punch counted, so the person was set Terminated, and the log has the run.
    const { rows: [punch] } = await pool.query("INSERT INTO attendance_log (employee_id, clock_in_at) VALUES ($1, now()) RETURNING attendance_id", [id]);
    const { req: first, done: terminated } = await removePerson(id);
    expect(terminated.result.account).toMatchObject({ employee: "terminated" });
    await pool.query("DELETE FROM attendance_log WHERE attendance_id = $1", [punch.attendance_id]);
    // What is left is what the system made.
    const lt = await leaveType();
    for (const day of ["2026-12-01", "2026-12-02"]) await absentDay(id, day);
    await pool.query("INSERT INTO leave_ledger (employee_id, leave_type_id, period_year, period_month, kind, days, note) VALUES ($1, $2, 2026, 12, 'ACCRUAL', 1.5, 'Accrual 12/2026')", [id, lt]);
    const { rows: [now] } = await pool.query("SELECT status, is_active, terminated_on FROM employee WHERE employee_id = $1", [id]);
    expect(now).toMatchObject({ status: "TERMINATED", is_active: false });

    // Search does not care about status.
    const hits = await service.search(SLUG, { type: "person", q: "Lena Alreadygone" });
    expect(hits.find((h) => h.id === id)).toMatchObject({ has_login: false, status: "TERMINATED", staff_no: staffNo });

    // The termination the purge set is not history.
    const preview = await service.preview(SLUG, { type: "person", id });
    expect(preview.employee.mode).toBe("delete");
    expect(preview.employee.history).toEqual([]);
    expect(preview.employee.sentences.join(" ")).toContain(`Their staff number ${staffNo} goes back to the pool`);

    const { req: second, done } = await removePerson(id);
    expect(done.status).toBe("executed");
    expect(done.result.outcome.employee.staff_no).toMatch(/returned to the pool/);
    expect(await exists("employee", "employee_id", id)).toBe(false);
    const { rows: left } = await pool.query("SELECT 1 FROM attendance_day WHERE employee_id = $1 UNION ALL SELECT 1 FROM leave_ledger WHERE employee_id = $1", [id]);
    expect(left).toHaveLength(0);
    const { rows: logs } = await pool.query("SELECT purge_id FROM purge_log WHERE purge_id = ANY($1::uuid[]) AND kind = 'person'", [[first.purge_id, second.purge_id]]);
    expect(logs).toHaveLength(2);

    // The next hire gets the freed number.
    expect(await nextNumber()).toBe(staffNo);
    await pool.query("UPDATE employee_number_sequence SET next_no = next_no - 1 WHERE sequence_key = '*'");
  });

  test("a matricule that is not the last one issued becomes a gap: free in the unique index, not handed out by the sequence", async () => {
    const early = await mkNumbered("Gus Earlynumber");
    const later = await mkNumbered("Hal Laternumber");

    const preview = await service.preview(SLUG, { type: "person", id: early.id });
    expect(preview.employee.mode).toBe("delete");
    expect(preview.employee.sentences.join(" ")).toContain(`Their staff number ${early.staffNo} becomes free, but later numbers are already in use`);

    const { done } = await removePerson(early.id);
    expect(done.result.outcome.employee.staff_no).toMatch(/a gap in the series/);
    // The sequence went on: the next number is not the gap, and is not the later one either.
    const next = await nextNumber();
    expect(next).not.toBe(early.staffNo);
    expect(next).not.toBe(later.staffNo);
    // And the freed number can be set by hand on a new employee.
    const { rows: [again] } = await pool.query("INSERT INTO employee (full_name, status, staff_no) VALUES ('Ivy Byhand', 'ACTIVE', $1) RETURNING employee_id", [early.staffNo]);
    made.employees.push(again.employee_id);
    expect(again.employee_id).toBeTruthy();
  });

  test("shared mailbox access is counted,handed over when a colleague is named and ended when not", async () => {
    const leaver = await mkUser("Sam Sharedbox");
    const heir = await mkUser("Hana Heir");
    const { rows: [shared] } = await pool.query(
      "INSERT INTO email_connection (email_address, kind) VALUES ($1, 'SHARED') RETURNING email_connection_id",
      [`shared-${tag}@example.test`],
    );
    await pool.query("INSERT INTO email_connection_member (email_connection_id, user_id, member_role) VALUES ($1, $2, 'AGENT')", [shared.email_connection_id, leaver]);
    const live = async (uid) => (await pool.query(
      "SELECT count(*)::int AS n FROM email_connection_member WHERE email_connection_id = $1 AND user_id = $2 AND revoked_at IS NULL",
      [shared.email_connection_id, uid],
    )).rows[0].n;

    const plain = await service.preview(SLUG, { type: "person", id: leaver });
    const row = plain.categories.find((c) => c.key === "mailbox");
    expect(row.count).toBe(1);
    expect(row.items[0]).toMatchObject({ what: "Shared Mailbox Access", label: `shared-${tag}@example.test` });
    expect(plain.categories.find((c) => c.key === "mailbox").outcome).toMatch(/access to shared mailboxes ends/);
    const handed = await service.preview(SLUG, { type: "person", id: leaver, handover: { mailbox: heir } });
    expect(handed.categories.find((c) => c.key === "mailbox")).toMatchObject({ count: 1, handover_name: "Hana Heir" });

    const { done } = await removePerson(leaver, { handover: { mailbox: heir } });
    expect(done.result.outcome.mailbox).toMatchObject({ handed_over: 1 });
    expect(await live(heir)).toBe(1);
    expect(await live(leaver)).toBe(0);

    // Not handed over: the access just ends.
    const second = await mkUser("Ned Noheir");
    await pool.query("INSERT INTO email_connection_member (email_connection_id, user_id, member_role) VALUES ($1, $2, 'AGENT')", [shared.email_connection_id, second]);
    const { done: ended } = await removePerson(second);
    expect(ended.result.outcome.mailbox).toMatchObject({ access_ended: 1 });
    expect(await live(second)).toBe(0);

    await pool.query("DELETE FROM email_connection_member WHERE email_connection_id = $1", [shared.email_connection_id]);
    await pool.query("DELETE FROM email_connection WHERE email_connection_id = $1", [shared.email_connection_id]);
  });
});
