"use strict";

/**
 * Discipline as one flow, against a real schema (tracker I-07, 4 Dec 2026).
 *
 *   1. NO DATA LOST. Queries and sanctions written in the pre-14930 shape
 *      (a FINE with its amount, an answered query, a lifted sanction) and the
 *      event history written about them read back IDENTICALLY after 14930 is
 *      applied again over them. The migration only widens CHECKs and adds
 *      columns; this is the proof on a database, not on the file's text.
 *   2. THE PATH. Raise, answer, sanction as HR (a suspension waits), the CEO
 *      declines it (the query is open again), HR reprimands instead (the query
 *      closes), and the Discipline list shows each stage on the way. Old
 *      sanctions with no query, fines included, are in the same list.
 *
 * Everything runs in one transaction that is rolled back. Runs only with
 * DATABASE_URL pointing at a provisioned tenant; self-skips otherwise, like
 * every suite in this directory.
 */

const fs = require("fs");
const path = require("path");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("Discipline: records survive 14930, and one flow from query to sanction", () => {
  let pool;
  let c;
  const queries = require("../../src/modules/hr/hr_query/hr_query.service");
  const sanctions = require("../../src/modules/hr/hr_sanction/hr_sanction.service");
  const cases = require("../../src/modules/hr/hr_discipline/hr_discipline.service");
  const migration = fs.readFileSync(
    path.join(__dirname, "../../migrations/tenant/14930_hr_discipline_one_flow.sql"), "utf8",
  );
  const HR = { user_id: null };
  const CEO = { user_id: null, is_ceo: true };
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    await c.query("SET LOCAL search_path = live, public");
  });
  afterAll(async () => {
    if (!c) return;
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  let emp;
  const snapshot = async (ids) => ({
    queries: (await c.query(
      `SELECT hr_query_id, employee_id, subject, body, severity, status, response,
              responded_at, due_at, issued_by, source, created_at, updated_at
         FROM hr_query WHERE hr_query_id = ANY($1::uuid[]) ORDER BY hr_query_id`, [ids.q],
    )).rows,
    sanctions: (await c.query(
      `SELECT hr_sanction_id, employee_id, hr_query_id, type, reason, amount_xaf,
              effective_date, end_date, status, issued_by, created_at, updated_at
         FROM hr_sanction WHERE hr_sanction_id = ANY($1::uuid[]) ORDER BY hr_sanction_id`, [ids.s],
    )).rows,
    history: (await c.query(
      "SELECT COUNT(*)::int AS n FROM event_log WHERE entity_ref = ANY($1::text[])",
      [[...ids.q.map((x) => `hr_query:${x}`), ...ids.s.map((x) => `hr_sanction:${x}`)]],
    )).rows[0].n,
  });

  test("every query, sanction and event survives 14930 applied over them", async () => {
    emp = (await one("INSERT INTO employee (full_name, job_title) VALUES ('Discipline Trial', 'Clerk') RETURNING employee_id")).employee_id;

    // The old shapes, written the way the pre-14930 screens wrote them.
    const answered = await queries.create(c, { data: { employee_id: emp, subject: "Late arrivals", body: "Explain Tuesday." }, actor: HR });
    await c.query("UPDATE hr_query SET response = 'Ferry cancelled', status = 'RESPONDED', responded_at = now() WHERE hr_query_id = $1", [answered.hr_query_id]);
    const closed = await one(
      "INSERT INTO hr_query (employee_id, subject, body, severity, status) VALUES ($1, 'Old query', 'Closed long ago', 'INFO', 'CLOSED') RETURNING hr_query_id", [emp],
    );
    const fine = await one(
      `INSERT INTO hr_sanction (employee_id, type, reason, amount_xaf, effective_date, status)
       VALUES ($1, 'FINE', 'Damaged forklift', 25000, '2026-06-01', 'ACTIVE') RETURNING hr_sanction_id`, [emp],
    );
    const lifted = await one(
      `INSERT INTO hr_sanction (employee_id, hr_query_id, type, reason, effective_date, end_date, status)
       VALUES ($1, $2, 'WARNING', 'Old warning', '2026-01-10', '2026-03-10', 'LIFTED') RETURNING hr_sanction_id`, [emp, closed.hr_query_id],
    );
    await c.query(
      `INSERT INTO event_log (event_type_key, module_key, entity_ref) VALUES ('hr_sanction.created', 'MOD-71', $1)`,
      [`hr_sanction:${fine.hr_sanction_id}`],
    );

    const ids = { q: [answered.hr_query_id, closed.hr_query_id], s: [fine.hr_sanction_id, lifted.hr_sanction_id] };
    const before = await snapshot(ids);
    expect(before.queries).toHaveLength(2);
    expect(before.sanctions).toHaveLength(2);
    expect(before.history).toBeGreaterThanOrEqual(2);

    await c.query(migration);

    expect(await snapshot(ids)).toEqual(before);
    // And the old rows read as they always did through the new columns.
    const s = await one("SELECT query_unanswered, approved_by FROM hr_sanction WHERE hr_sanction_id = $1", [fine.hr_sanction_id]);
    expect(s).toEqual({ query_unanswered: false, approved_by: null });
  });

  test("raise, answer, a suspension waits, the CEO declines, HR reprimands", async () => {
    const stageOf = async (id) => {
      const rows = await cases.list(c, { view: "all", employee_id: emp, limit: 50 });
      const row = rows.find((r) => r.case_id === id);
      return row && row.stage;
    };

    const q = await queries.create(c, { data: { employee_id: emp, subject: "Absent Friday", body: "Explain." }, actor: HR });
    expect(new Date(q.due_at).getTime() - Date.now()).toBeGreaterThan(47 * 3600 * 1000);
    expect(await stageOf(q.hr_query_id)).toBe("AWAITING_ANSWER");

    // The employee answers in My HR (no user account is needed for the guard,
    // only the employee id the session resolves to).
    await queries.respond(c, { id: q.hr_query_id, employeeId: emp, response: "I was in hospital." });
    expect(await stageOf(q.hr_query_id)).toBe("TO_DECIDE");

    const susp = await sanctions.create(c, {
      data: { employee_id: emp, hr_query_id: q.hr_query_id, type: "SUSPENSION", reason: "Unexcused absence", effective_date: "2026-12-08", end_date: "2026-12-10" },
      actor: HR,
    });
    expect(susp.status).toBe("PENDING_APPROVAL");
    expect(await stageOf(q.hr_query_id)).toBe("AWAITING_APPROVAL");
    expect((await one("SELECT status FROM hr_query WHERE hr_query_id = $1", [q.hr_query_id])).status).toBe("CLOSED");

    // Not on the employee's own record while it waits.
    expect((await sanctions.mine(c, emp)).map((r) => r.hr_sanction_id)).not.toContain(susp.hr_sanction_id);

    await sanctions.reject(c, { id: susp.hr_sanction_id, note: "A hospital stay: a reprimand at most", actor: CEO });
    expect(await stageOf(q.hr_query_id)).toBe("TO_DECIDE");
    expect((await one("SELECT status FROM hr_sanction WHERE hr_sanction_id = $1", [susp.hr_sanction_id])).status).toBe("REJECTED");

    const rep = await sanctions.create(c, {
      data: { employee_id: emp, hr_query_id: q.hr_query_id, type: "REPRIMAND", reason: "Did not call in" }, actor: HR,
    });
    expect(rep.status).toBe("ACTIVE");
    expect(rep.query_unanswered).toBe(false);
    expect(await stageOf(q.hr_query_id)).toBe("SANCTIONED");

    // The case dialog reads the whole story from the query.
    const detail = await queries.get(c, q.hr_query_id);
    expect(detail.response).toBe("I was in hospital.");
    expect(detail.sanctions.map((s) => [s.type, s.status])).toEqual([["REPRIMAND", "ACTIVE"], ["SUSPENSION", "REJECTED"]]);
  });

  test("old sanctions with no query, a fine included, are in the same list", async () => {
    const rows = await cases.list(c, { view: "all", employee_id: emp, limit: 50 });
    const fine = rows.find((r) => r.kind === "SANCTION" && r.sanction_type === "FINE");
    expect(fine).toMatchObject({ stage: "SANCTIONED", title: "Damaged forklift" });
    // The lifted warning followed the old closed query, so it shows on that case.
    expect(rows.find((r) => r.title === "Old query")).toMatchObject({ kind: "QUERY", stage: "LIFTED" });
    expect(rows._total).toBe(rows.length);

    // Only the answered query from the first test is still open, waiting on HR.
    const open = await cases.list(c, { view: "open", employee_id: emp, limit: 50 });
    expect(open.map((r) => [r.title, r.stage])).toEqual([["Late arrivals", "TO_DECIDE"]]);
    const summary = await cases.summary(c);
    expect(summary.SANCTIONED).toBeGreaterThanOrEqual(2);
  });
});
