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



  /** A second person, with a sign-in for the "you decide your own case" checks. */
  const person = async (name, extra = {}) => {
    const cols = { full_name: name, job_title: "Clerk", ...extra };
    const keys = Object.keys(cols);
    return (await one(
      `INSERT INTO employee (${keys.join(", ")}) VALUES (${keys.map((_k, i) => `$${i + 1}`).join(", ")}) RETURNING employee_id`, Object.values(cols),
    )).employee_id;
  };
  const isoDay = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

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

    // Under a search, each total is the number of cases the list then shows at that stage.
    for (const q of ["forklift", "late arr", "50%"]) {
      const totals = await cases.summary(c, { q });
      const found = await cases.list(c, { view: "all", q, limit: 200 });
      expect(Object.values(totals).reduce((a, b) => a + b, 0)).toBe(found._total);
      for (const stage of Object.keys(totals)) expect(totals[stage]).toBe(found.filter((r) => r.stage === stage).length);
    }
    expect((await cases.summary(c, { q: "forklift" })).SANCTIONED).toBeGreaterThanOrEqual(1);
  });

  test("a case says when its person has left, so nobody is asked to end their employment again", async () => {
    const q = await one("SELECT hr_query_id FROM hr_query WHERE employee_id = $1 LIMIT 1", [emp]);
    const x = await one("SELECT hr_sanction_id FROM hr_sanction WHERE employee_id = $1 LIMIT 1", [emp]);
    const left = async () => [(await queries.get(c, q.hr_query_id)).employee_left, (await sanctions.get(c, x.hr_sanction_id)).employee_left];
    const { status } = await one("SELECT status FROM employee WHERE employee_id = $1", [emp]);
    expect(await left()).toEqual([false, false]);
    await c.query("UPDATE employee SET status = 'TERMINATED' WHERE employee_id = $1", [emp]);
    expect(await left()).toEqual([true, true]);
    await c.query("UPDATE employee SET status = $2 WHERE employee_id = $1", [emp, status]);
  });

  /* ── 22 December 2026 ──────────────────────────────────────────────────── */

  test("a sanction before the deadline says why; an answer given on paper is written down", async () => {
    const who = await person("Paper Answer");
    const q = await queries.create(c, { data: { employee_id: who, subject: "Missing stock", body: "Explain." }, actor: HR });
    const data = { employee_id: who, hr_query_id: q.hr_query_id, type: "WARNING", reason: "No explanation" };
    // The savepoint stands in for the request's own transaction.
    await c.query("SAVEPOINT early");
    await expect(sanctions.create(c, { data, actor: HR })).rejects.toMatchObject({ code: "ANSWER_STILL_POSSIBLE" });
    await c.query("ROLLBACK TO SAVEPOINT early");

    await expect(queries.recordAnswer(c, { id: q.hr_query_id, response: "x", answered_on: isoDay(3), actor: HR }))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    const row = await queries.recordAnswer(c, { id: q.hr_query_id, response: "Miscounted on Monday.", answered_on: null, actor: HR });
    expect(row).toMatchObject({ status: "RESPONDED", response: "Miscounted on Monday." });
    await expect(queries.recordAnswer(c, { id: q.hr_query_id, response: "Again", actor: HR })).rejects.toMatchObject({ code: "QUERY_NOT_OPEN" });
    // With the answer in, nothing is early any more.
    expect((await sanctions.create(c, { data, actor: HR })).status).toBe("ACTIVE");
  });

  test("closing a lateness query can waive what the day would cost", async () => {
    const who = await person("Waived Lateness");
    const q = await one(
      `INSERT INTO hr_query (employee_id, subject, body, status, source, work_date, due_at)
       VALUES ($1, 'Late', 'Explain', 'RESPONDED', 'CLOCK_IN', $2, now()) RETURNING hr_query_id`, [who, isoDay(-3)],
    );
    const day = await one(
      `INSERT INTO attendance_day (employee_id, work_date, status, minutes_late, deduction_amount, hr_query_id)
       VALUES ($1, $2, 'LATE', 90, 1500, $3) RETURNING attendance_day_id`, [who, isoDay(-3), q.hr_query_id],
    );
    expect((await queries.get(c, q.hr_query_id)).deduction).toEqual({ days: 1, amount: 1500 });
    await queries.close(c, { id: q.hr_query_id, note: "The bridge was closed", waive_deduction: true, actor: HR });
    expect(await one("SELECT justified, justification FROM attendance_day WHERE attendance_day_id = $1", [day.attendance_day_id]))
      .toEqual({ justified: true, justification: "The explanation on the query was accepted: The bridge was closed" });
    expect(await one("SELECT status, close_note FROM hr_query WHERE hr_query_id = $1", [q.hr_query_id]))
      .toEqual({ status: "CLOSED", close_note: "The bridge was closed" });
    expect((await queries.get(c, q.hr_query_id)).deduction).toEqual({ days: 0, amount: 0 });
  });

  /** A weekly lateness query as attendance.weekly writes it, `weeksAgo` back. */
  const weeklyQuery = async (who, weeksAgo, extra = {}) => {
    const end = isoDay(-7 * weeksAgo);
    const details = {
      week_start: isoDay(-7 * weeksAgo - 6), week_end: end, total_minutes: 95, waived: 0,
      days: [1, 2, 3].map((n) => ({ work_date: isoDay(-7 * weeksAgo - n), due: "08:00", clock_in: "08:30", minutes_late: 30 })),
    };
    const row = await one(
      `INSERT INTO hr_query (employee_id, subject, body, severity, status, source, work_date, minutes_late, details, due_at, response)
       VALUES ($1, 'Weekly lateness', 'Explain', 'WARNING', $2, 'WEEKLY', $3, 95, $4::jsonb, now() - interval '1 hour', $5) RETURNING hr_query_id`,
      [who, extra.response ? "RESPONDED" : "OPEN", end, JSON.stringify(details), extra.response || null],
    );
    return row.hr_query_id;
  };
  const prepared = require("../../src/modules/hr/hr_sanction/hr_sanction.prepared");
  const isoOf = (v) => (v instanceof Date ? new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : String(v).slice(0, 10));

  test("the third lateness query in three months prepares one warning, which HR issues", async () => {
    const who = await person("Repeat Lateness");
    const ids = [await weeklyQuery(who, 8, { response: "The road was flooded." }), await weeklyQuery(who, 4)];
    expect(await prepared.prepareWarning(c, { employeeId: who })).toBeNull(); // two are not three
    await weeklyQuery(who, 20); // too long ago to count
    ids.push(await weeklyQuery(who, 1));
    const w = await prepared.prepareWarning(c, { employeeId: who });
    expect(w).toMatchObject({ status: "PROPOSED", type: "WARNING", query_unanswered: true });
    expect(w.basis_query_ids).toHaveLength(3);
    expect(w.reason).toContain("Your answer: The road was flooded.");
    expect(w.reason).toContain("due 08:00, clocked in 08:30, 30 minutes late.");
    expect(w.reason.match(/No answer was given\./g)).toHaveLength(2);

    // Only HR sees it, and an answer that arrives now is quoted.
    expect(await sanctions.mine(c, who)).toHaveLength(0);
    await queries.respond(c, { id: ids[2], employeeId: who, response: "My car broke down." });
    const again = await sanctions.get(c, w.hr_sanction_id);
    expect(again.reason).toContain("Your answer: My car broke down.");
    expect(again.basis).toHaveLength(3);
    const listed = await cases.list(c, { view: "all", employee_id: who, limit: 50 });
    expect(listed.find((r) => r.case_id === w.hr_sanction_id)).toMatchObject({ stage: "TO_DECIDE", title: "Formal warning for repeated lateness." });

    const issued = await sanctions.issue(c, { id: w.hr_sanction_id, data: {}, actor: HR });
    expect(issued).toMatchObject({ status: "ACTIVE", type: "WARNING" });
    const { rows: after } = await c.query("SELECT status FROM hr_query WHERE hr_query_id = ANY($1::uuid[])", [ids]);
    expect(after.map((r) => r.status)).toEqual(["CLOSED", "CLOSED", "CLOSED"]);
    expect((await sanctions.mine(c, who)).map((r) => r.hr_sanction_id)).toEqual([w.hr_sanction_id]);
    // Used once: the next query starts a new count.
    await c.query("UPDATE hr_query SET work_date = work_date - 1 WHERE hr_query_id = $1", [ids[2]]);
    await weeklyQuery(who, 1);
    expect(await prepared.prepareWarning(c, { employeeId: who })).toBeNull();
  });

  test("HR may pick a more serious sanction, and a decline prepares the warning again", async () => {
    const who = await person("Serious Lateness");
    const ids = [await weeklyQuery(who, 3), await weeklyQuery(who, 2), await weeklyQuery(who, 1)];
    const w = await prepared.prepareWarning(c, { employeeId: who });
    const susp = await sanctions.issue(c, {
      id: w.hr_sanction_id, data: { type: "SUSPENSION", effective_date: isoDay(1), end_date: isoDay(2) }, actor: HR,
    });
    expect(susp.status).toBe("PENDING_APPROVAL");
    await sanctions.reject(c, { id: w.hr_sanction_id, note: "Too harsh", actor: CEO });
    const { rows: open } = await c.query("SELECT status, close_note FROM hr_query WHERE hr_query_id = ANY($1::uuid[])", [ids]);
    expect(open.every((r) => r.status === "OPEN" && r.close_note === null)).toBe(true);
    const next = await one("SELECT hr_sanction_id, status FROM hr_sanction WHERE employee_id = $1 AND status = 'PROPOSED'", [who]);
    expect(next.hr_sanction_id).not.toBe(w.hr_sanction_id);

    // Dropped with a note: kept, never shown to the employee, and counted once.
    await sanctions.drop(c, { id: next.hr_sanction_id, note: "Spoke to them instead", actor: HR });
    expect(await one("SELECT status, decision_note FROM hr_sanction WHERE hr_sanction_id = $1", [next.hr_sanction_id]))
      .toEqual({ status: "DROPPED", decision_note: "Spoke to them instead" });
    expect(await prepared.prepareWarning(c, { employeeId: who })).toBeNull();
    expect(await sanctions.mine(c, who)).toHaveLength(0);
  });

  test("the person at the top and the exempt are left with nothing to answer, and nothing is deleted", async () => {
    const top = await person("Top Person", { job_title: "Managing Director" });
    const staff = await person("Exempt Person", { reports_to: top });
    const other = await person("Ordinary Person", { reports_to: top });
    const ids = [await weeklyQuery(top, 1), await weeklyQuery(staff, 1), await weeklyQuery(other, 1)];
    const manual = (await queries.create(c, { data: { employee_id: top, subject: "By hand", body: "x" }, actor: HR })).hr_query_id;

    await cases.setExemption(c, { employeeId: staff, data: { exempt: true, note: "Field work" }, actor: HR });
    expect(await cases.exemption(c, staff)).toMatchObject({ exempt: true, source: "HR", note: "Field work" });
    await expect(cases.setExemption(c, { employeeId: top, data: { exempt: false }, actor: HR })).rejects.toMatchObject({ code: "TOP_NEVER_ASKED" });

    await cases.morning(c);
    const status = async (id) => one("SELECT status, close_note FROM hr_query WHERE hr_query_id = $1", [id]);
    expect(await status(ids[0])).toEqual({ status: "CLOSED", close_note: "Closed by Praxis: the person at the top of the company is not asked about lateness." });
    expect(await status(ids[1])).toEqual({ status: "CLOSED", close_note: "Closed by Praxis: HR exempted this person from lateness queries." });
    expect((await status(ids[2])).status).toBe("OPEN");
    expect((await status(manual)).status).toBe("OPEN"); // HR wrote it, so HR closes it
  });

  test("a suspension shows in Attendance from its first day and ends by itself after its last", async () => {
    // The days are counted from today, and a public holiday stays one, suspended
    // or not: with 25 December among them this failed on the 27th, 28th and 29th.
    // The holidays come back with the ROLLBACK.
    await c.query("UPDATE public_holiday SET is_active = false");
    await c.query("DELETE FROM working_calendar_holiday");
    const who = await person("Suspended Person", { hired_on: "2026-01-05", work_days: [0, 1, 2, 3, 4, 5, 6] });
    // Clocking in started weeks ago, so the days below are ones the clock covers.
    await c.query("INSERT INTO attendance_log (employee_id, clock_in_at, clock_out_at) VALUES ($1, now() - interval '30 days', now() - interval '30 days' + interval '8 hours')", [who]);
    const s = await sanctions.create(c, {
      data: { employee_id: who, type: "SUSPENSION", reason: "Under inquiry", effective_date: isoDay(-4), end_date: isoDay(-2) }, actor: CEO,
    });
    const { rows: days } = await c.query(
      "SELECT work_date, status, deduction_amount FROM attendance_day WHERE employee_id = $1 AND work_date BETWEEN $2 AND $3 ORDER BY work_date", [who, isoDay(-4), isoDay(-2)],
    );
    expect(days.map((x) => [isoOf(x.work_date), x.status])).toEqual([-4, -3, -2].map((n) => [isoDay(n), "SUSPENDED"]));
    expect(days.every((x) => Number(x.deduction_amount) === 0)).toBe(true);

    expect((await cases.morning(c)).ended).toBeGreaterThanOrEqual(1);
    expect((await one("SELECT status FROM hr_sanction WHERE hr_sanction_id = $1", [s.hr_sanction_id])).status).toBe("ENDED");
    // It happened, so it stays on their record, and a second run finds nothing.
    expect((await sanctions.mine(c, who)).map((r) => r.status)).toEqual(["ENDED"]);
    expect((await cases.morning(c)).ended).toBe(0);
  });
});
