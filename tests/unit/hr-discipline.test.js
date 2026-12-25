"use strict";

/**
 * Discipline as one flow: query, the employee's answer, the sanction
 * (tracker I-07, owner's answers of 4 Dec 2026).
 *
 * What is pinned here:
 *
 *   · the owner's rules, in the ONE place both sides read them
 *     (@praxis/shared hrDiscipline): the five types offered, no fines, which
 *     ones wait for the CEO, the 48-hour default deadline;
 *   · sanctioning from a query closes the query in the same transaction and
 *     records whether an answer had come;
 *   · a Suspension or Dismissal waits unless the issuer may approve, and a
 *     decline puts the query back so HR can decide again;
 *   · the SQL stage in the Discipline list says what caseStage() says;
 *   · migration 14930 moves no data: it only widens CHECKs and adds columns,
 *     and every type and status already on file stays legal.
 */

jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/shared/db/tx", () => ({ atomically: jest.fn(async (_c, fn) => fn()) }));
jest.mock("../../src/modules/notification/notification.service", () => ({ notifyMany: jest.fn(async () => 1) }));
jest.mock("../../src/modules/hr/hr_sanction/hr_sanction.repo");
jest.mock("../../src/modules/hr/hr_query/hr_query.repo");

const fs = require("fs");
const path = require("path");
const { hrDiscipline } = require("@praxis/shared");
const { emitEvent } = require("../../src/shared/events/emit");
const notifications = require("../../src/modules/notification/notification.service");
const sanctionRepo = require("../../src/modules/hr/hr_sanction/hr_sanction.repo");
const queryRepo = require("../../src/modules/hr/hr_query/hr_query.repo");
const sanctions = require("../../src/modules/hr/hr_sanction/hr_sanction.service");
const queries = require("../../src/modules/hr/hr_query/hr_query.service");

const EMP = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
const QRY = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const HR = { user_id: "hr-user" };
const CEO = { user_id: "ceo-user", is_ceo: true };

/** A client whose only direct SQL is the notification lookups. */
const client = () => ({
  query: jest.fn(async (sql) => {
    if (/FROM employee WHERE employee_id/.test(sql)) return { rows: [{ full_name: "Ngo Marie" }] };
    if (/FROM app_user WHERE employee_id/.test(sql)) return { rows: [{ user_id: "emp-user" }] };
    if (/r\.code = 'CEO'/.test(sql)) return { rows: [{ user_id: "ceo-user" }, { user_id: "hr-user" }] };
    return { rows: [] };
  }),
});

beforeEach(() => {
  jest.clearAllMocks();
  sanctionRepo.cfg = { pk: "hr_sanction_id", table: "hr_sanction" };
  queryRepo.cfg = { pk: "hr_query_id", table: "hr_query" };
  sanctionRepo.create.mockImplementation(async (_c, data) => ({ hr_sanction_id: "s-1", ...data }));
  sanctionRepo.liveForQuery.mockResolvedValue(null);
  queryRepo.create.mockImplementation(async (_c, data) => ({ hr_query_id: QRY, ...data }));
  queryRepo.close.mockResolvedValue({ hr_query_id: QRY, status: "CLOSED" });
});

describe("the owner's rules, shared by the API and the screen", () => {
  test("offers Warning, Reprimand, Suspension, Demotion, Dismissal and no fine", () => {
    expect(hrDiscipline.SANCTION_TYPES).toEqual(["WARNING", "REPRIMAND", "SUSPENSION", "DEMOTION", "DISMISSAL"]);
    expect(hrDiscipline.SANCTION_TYPES).not.toContain("FINE");
    const fine = hrDiscipline.sanctionCreate.safeParse({ employee_id: EMP, type: "FINE", reason: "x" });
    expect(fine.success).toBe(false);
  });

  test("a Suspension and a Dismissal are the serious ones", () => {
    expect(hrDiscipline.SANCTION_TYPES.filter(hrDiscipline.isSeriousSanction)).toEqual(["SUSPENSION", "DISMISSAL"]);
  });

  test("a suspension needs an end date, and no sanction ends before it starts", () => {
    const base = { employee_id: EMP, reason: "x", effective_date: "2026-12-10" };
    expect(hrDiscipline.sanctionCreate.safeParse({ ...base, type: "SUSPENSION" }).success).toBe(false);
    expect(hrDiscipline.sanctionCreate.safeParse({ ...base, type: "SUSPENSION", end_date: "2026-12-12" }).success).toBe(true);
    expect(hrDiscipline.sanctionCreate.safeParse({ ...base, type: "WARNING", end_date: "2026-12-01" }).success).toBe(false);
  });

  test("an amendment cannot change the type, which would step around the approval", () => {
    const p = hrDiscipline.sanctionUpdate.safeParse({ type: "DISMISSAL", reason: "y" });
    expect(p.success).toBe(true);
    expect(p.data).toEqual({ reason: "y" });
  });

  test("the answer deadline is the end of the working day that leaves 48 hours", () => {
    const due = (from, opts) => hrDiscipline.defaultDueAt(new Date(from), { timeZone: "Africa/Douala", ...opts }).toISOString();
    // Friday morning: 48 hours is Sunday, so Monday, 17:00 in Douala.
    expect(due("2026-12-04T09:00:00Z")).toBe("2026-12-07T16:00:00.000Z");
    // Tuesday evening: Thursday 17:00 would be less than 48 hours, so Friday.
    expect(due("2026-12-08T18:00:00Z")).toBe("2026-12-11T16:00:00.000Z");
    // A day the Working Calendar closes is not a working day either.
    expect(due("2026-12-04T09:00:00Z", { isWorkingDay: (iso) => iso > "2026-12-08" })).toBe("2026-12-09T16:00:00.000Z");
  });

  test("a question can be answered until its deadline, and not once it has an answer", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    expect(hrDiscipline.stillAnswerable({ status: "OPEN", due_at: "2026-12-08T16:00:00Z" }, now)).toBe(true);
    expect(hrDiscipline.stillAnswerable({ status: "OPEN", due_at: "2026-12-08T11:00:00Z" }, now)).toBe(false);
    expect(hrDiscipline.stillAnswerable({ status: "RESPONDED", due_at: "2026-12-08T16:00:00Z" }, now)).toBe(false);
  });

  test("an exemption says why", () => {
    expect(hrDiscipline.latenessExemption.safeParse({ exempt: true }).success).toBe(false);
    expect(hrDiscipline.latenessExemption.safeParse({ exempt: true, note: "Field work, keeps their own hours" }).success).toBe(true);
    expect(hrDiscipline.latenessExemption.safeParse({ exempt: false }).success).toBe(true);
  });

  test("caseStage reads a case the way HR does", () => {
    const now = new Date("2026-12-04T12:00:00Z");
    const st = (query, sanction) => hrDiscipline.caseStage({ query, sanction, now });
    expect(st({ status: "OPEN", due_at: "2026-12-05T00:00:00Z" })).toBe("AWAITING_ANSWER");
    expect(st({ status: "OPEN", due_at: "2026-12-03T00:00:00Z" })).toBe("OVERDUE");
    expect(st({ status: "RESPONDED" })).toBe("TO_DECIDE");
    expect(st({ status: "CLOSED" })).toBe("CLOSED");
    expect(st({ status: "CLOSED" }, { status: "PENDING_APPROVAL" })).toBe("AWAITING_APPROVAL");
    expect(st({ status: "CLOSED" }, { status: "ACTIVE" })).toBe("SANCTIONED");
    expect(st({ status: "CLOSED" }, { status: "LIFTED" })).toBe("LIFTED");
    // A declined sanction does not decide the case: the query speaks again.
    expect(st({ status: "RESPONDED" }, { status: "REJECTED" })).toBe("TO_DECIDE");
    expect(st(null, { status: "REJECTED" })).toBe("REJECTED");
    // A warning Praxis prepared waits on HR; one HR dropped is finished with.
    expect(st(null, { status: "PROPOSED" })).toBe("TO_DECIDE");
    expect(st(null, { status: "DROPPED" })).toBe("CLOSED");
    // A suspension that has run its course happened.
    expect(st({ status: "CLOSED" }, { status: "ENDED" })).toBe("SANCTIONED");
  });
});

describe("the Discipline list computes the same stages in SQL", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../../src/modules/hr/hr_discipline/hr_discipline.repo.js"), "utf8");

  test("every stage the shared rules name is one the SQL can produce", () => {
    for (const stage of hrDiscipline.CASE_STAGES) expect(sql).toContain(`'${stage}'`);
  });

  test("a declined sanction is left out of its query's case, and overdue is due_at in the past", () => {
    expect(sql).toMatch(/WHERE hr_query_id = q\.hr_query_id AND status NOT IN \('REJECTED','DROPPED'\)/);
    expect(sql).toMatch(/q\.due_at < now\(\) THEN 'OVERDUE'/);
  });

  test("it pages on the server and counts in the same statement", () => {
    expect(sql).toMatch(/LIMIT \$1 OFFSET \$2/);
    expect(sql).toMatch(/TOTAL_COL/);
  });
});

describe("raising a query", () => {
  test("leaves the employee at least 48 hours, to the end of a working day, and tells them", async () => {
    const before = Date.now();
    const row = await queries.create(client(), { data: { employee_id: EMP, subject: "Late", body: "Why?" }, actor: HR });
    const due = new Date(row.due_at).getTime();
    expect(due - before).toBeGreaterThanOrEqual(48 * 3600 * 1000 - 1000);
    expect(due - before).toBeLessThan(6 * 24 * 3600 * 1000); // over a weekend at the longest
    expect(new Date(due).toISOString()).toMatch(/:00:00\.000Z$/);
    expect(notifications.notifyMany).toHaveBeenCalledWith(expect.anything(), ["emp-user"],
      expect.objectContaining({ url: "/workspace/my-hr?tab=discipline" }));
  });

  test("never proposes a day the person does not work: a holiday moves it on", async () => {
    const calendar = require("../../src/modules/hr/leave_allowance/leave.calendar");
    const { answerBy } = require("../../src/modules/hr/hr_discipline/hr_discipline.deadline");
    const spy = jest.spyOn(calendar, "workingDayOf").mockResolvedValue((iso) => !["2026-12-25", "2026-12-26", "2026-12-27"].includes(iso));
    // Asked on the 22nd in the evening: 48 hours lands on Christmas, a Friday.
    const due = await answerBy(client(), { employeeId: EMP, timeZone: "Africa/Douala", now: new Date("2026-12-22T18:00:00Z") });
    expect(due).toBe("2026-12-28T16:00:00.000Z");
    spy.mockRestore();
  });

  test("keeps a deadline the query set itself", async () => {
    const row = await queries.create(client(), {
      data: { employee_id: EMP, subject: "Late", body: "Why?", due_at: "2026-12-05T17:00:00.000Z" }, actor: HR,
    });
    expect(row.due_at).toBe("2026-12-05T17:00:00.000Z");
  });

  test("closing with no sanction records who closed it, once", async () => {
    await queries.close(client(), { id: QRY, note: "Explanation accepted", actor: HR });
    expect(queryRepo.close).toHaveBeenCalledWith(expect.anything(), QRY, { closedBy: "hr-user", note: "Explanation accepted" });
    queryRepo.close.mockResolvedValueOnce(null);
    await expect(queries.close(client(), { id: QRY, actor: HR })).rejects.toMatchObject({ code: "QUERY_ALREADY_CLOSED" });
  });
});

describe("sanctioning from the query", () => {
  const answered = { hr_query_id: QRY, employee_id: EMP, status: "RESPONDED", response: "The ferry was cancelled" };

  test("a warning takes effect, closes the query and notes the answer came", async () => {
    queryRepo.lockForDecision.mockResolvedValue(answered);
    const row = await sanctions.create(client(), {
      data: { employee_id: EMP, hr_query_id: QRY, type: "WARNING", reason: "Late three times" }, actor: HR,
    });
    expect(row).toMatchObject({ status: "ACTIVE", query_unanswered: false, issued_by: "hr-user" });
    expect(queryRepo.close).toHaveBeenCalledWith(expect.anything(), QRY, { closedBy: "hr-user" });
    expect(notifications.notifyMany).toHaveBeenCalledWith(expect.anything(), ["emp-user"], expect.anything());
  });

  test("after the deadline with no answer, the sanction records that none came", async () => {
    queryRepo.lockForDecision.mockResolvedValue({ ...answered, status: "OPEN", response: null });
    const row = await sanctions.create(client(), {
      data: { employee_id: EMP, hr_query_id: QRY, type: "REPRIMAND", reason: "No explanation" }, actor: HR,
    });
    expect(row.query_unanswered).toBe(true);
  });

  test("a suspension by HR waits for the CEO, who is told; the employee is not yet", async () => {
    queryRepo.lockForDecision.mockResolvedValue(answered);
    const row = await sanctions.create(client(), {
      data: { employee_id: EMP, hr_query_id: QRY, type: "SUSPENSION", reason: "x", end_date: "2026-12-12" }, actor: HR,
    });
    expect(row.status).toBe("PENDING_APPROVAL");
    expect(row.approved_by).toBeUndefined();
    expect(emitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventTypeKey: "hr_sanction.approval_requested" }));
    const [, recipients, opts] = notifications.notifyMany.mock.calls[0];
    // Read inside the app: the kind and the reason, not the email's "sign in to read it".
    expect(opts.fr.body).toMatch(/^(Suspension|Rétrogradation|Licenciement|Amende)\. ./);
    expect(recipients).toEqual(["ceo-user"]); // the issuer is not asked to approve their own
    expect(opts).toMatchObject({ priority: "HIGH", url: "/hr/discipline?sanction=s-1" });
  });

  test("the CEO's own dismissal takes effect at once, approved by the CEO", async () => {
    queryRepo.lockForDecision.mockResolvedValue(answered);
    const row = await sanctions.create(client(), {
      data: { employee_id: EMP, hr_query_id: QRY, type: "DISMISSAL", reason: "x" }, actor: CEO,
    });
    expect(row).toMatchObject({ status: "ACTIVE", approved_by: "ceo-user" });
  });

  test("anyone holding MOD-71 approve may issue a serious one directly", async () => {
    const row = await sanctions.create(client(), {
      data: { employee_id: EMP, type: "DISMISSAL", reason: "Gross misconduct" },
      actor: { user_id: "hr-head", can_approve_discipline: true },
    });
    expect(row.status).toBe("ACTIVE");
    expect(queryRepo.close).not.toHaveBeenCalled(); // a sanction on its own
  });

  test("refuses a query raised to someone else, and a second sanction on one query", async () => {
    queryRepo.lockForDecision.mockResolvedValue({ ...answered, employee_id: "11111111-1111-4111-8111-111111111111" });
    await expect(sanctions.create(client(), {
      data: { employee_id: EMP, hr_query_id: QRY, type: "WARNING", reason: "x" }, actor: HR,
    })).rejects.toMatchObject({ code: "QUERY_EMPLOYEE_MISMATCH" });

    queryRepo.lockForDecision.mockResolvedValue(answered);
    sanctionRepo.liveForQuery.mockResolvedValue({ hr_sanction_id: "s-0", status: "ACTIVE" });
    await expect(sanctions.create(client(), {
      data: { employee_id: EMP, hr_query_id: QRY, type: "WARNING", reason: "x" }, actor: HR,
    })).rejects.toMatchObject({ code: "QUERY_ALREADY_SANCTIONED" });
  });
});

describe("while the employee can still answer", () => {
  const open = { hr_query_id: QRY, employee_id: EMP, status: "OPEN", response: null, due_at: new Date(Date.now() + 86400000).toISOString() };
  const data = { employee_id: EMP, hr_query_id: QRY, type: "WARNING", reason: "Late" };

  test("a sanction is refused in plain words, naming the deadline", async () => {
    queryRepo.lockForDecision.mockResolvedValue(open);
    await expect(sanctions.create(client(), { data, actor: HR })).rejects.toMatchObject({
      code: "ANSWER_STILL_POSSIBLE", status: 422,
      message: expect.stringMatching(/can still answer until \d\d\/\d\d\/\d{4} at \d\d:\d\d\. Wait/),
      details: { early_reason: ["Say why this cannot wait for the answer."] },
    });
    expect(sanctionRepo.create).not.toHaveBeenCalled();
  });

  test("it goes through with a reason, which is kept", async () => {
    queryRepo.lockForDecision.mockResolvedValue(open);
    const row = await sanctions.create(client(), { data: { ...data, early_reason: "Theft seen on camera" }, actor: HR });
    expect(row).toMatchObject({ status: "ACTIVE", early_reason: "Theft seen on camera", query_unanswered: true });
  });

  test("a reason nobody needed is not stored", async () => {
    queryRepo.lockForDecision.mockResolvedValue({ ...open, status: "RESPONDED", response: "Ferry" });
    const row = await sanctions.create(client(), { data: { ...data, early_reason: "Left in the form" }, actor: HR });
    expect(row.early_reason).toBeNull();
  });
});

describe("nobody decides their own case", () => {
  const own = { user_id: "hr-user", employee_id: EMP };
  const mine = { hr_sanction_id: "s-1", employee_id: EMP, status: "ACTIVE", type: "SUSPENSION" };
  const refused = expect.objectContaining({ code: "SELF_APPROVAL", status: 403 });

  test.each([
    ["close a query", () => queries.close(client(), { id: QRY, actor: own })],
    ["write down an answer", () => queries.recordAnswer(client(), { id: QRY, response: "Traffic", actor: own })],
    ["remove a query", () => queries.archive(client(), { id: QRY, actor: own })],
    ["sanction", () => sanctions.create(client(), { data: { employee_id: EMP, type: "WARNING", reason: "x" }, actor: own })],
    ["lift", () => sanctions.lift(client(), { id: "s-1", actor: own })],
    ["approve", () => sanctions.approve(client(), { id: "s-1", actor: { ...own, can_approve_discipline: true } })],
    ["drop", () => sanctions.drop(client(), { id: "s-1", note: "No", actor: own })],
  ])("%s", async (_what, act) => {
    queryRepo.lockForDecision.mockResolvedValue({ hr_query_id: QRY, employee_id: EMP, status: "OPEN" });
    sanctionRepo.lock.mockResolvedValue({ ...mine, status: _what === "drop" ? "PROPOSED" : "ACTIVE" });
    await expect(act()).rejects.toEqual(refused);
    expect(queryRepo.close).not.toHaveBeenCalled();
    expect(sanctionRepo.lift).not.toHaveBeenCalled();
    expect(sanctionRepo.decide).not.toHaveBeenCalled();
  });

  test("the CEO may, and somebody else's case is nobody's own", async () => {
    sanctionRepo.lock.mockResolvedValue(mine);
    sanctionRepo.lift.mockResolvedValue({ ...mine, status: "LIFTED", end_date: "2026-12-10" });
    await expect(sanctions.lift(client(), { id: "s-1", actor: { ...own, is_ceo: true } })).resolves.toMatchObject({ status: "LIFTED" });
    await expect(sanctions.lift(client(), { id: "s-1", actor: { user_id: "x", employee_id: "someone-else" } })).resolves.toBeTruthy();
  });
});

describe("lifting", () => {
  test("ends it today and tells the employee, as recording it did", async () => {
    sanctionRepo.lock.mockResolvedValue({ hr_sanction_id: "s-1", employee_id: EMP, type: "SUSPENSION" });
    sanctionRepo.lift.mockResolvedValue({ hr_sanction_id: "s-1", employee_id: EMP, type: "SUSPENSION", status: "LIFTED", end_date: "2026-12-10" });
    await sanctions.lift(client(), { id: "s-1", actor: HR });
    expect(sanctionRepo.lift).toHaveBeenCalledWith(expect.anything(), "s-1", expect.stringMatching(/^\d{4}-\d\d-\d\d$/));
    expect(notifications.notifyMany).toHaveBeenCalledWith(expect.anything(), ["emp-user"],
      expect.objectContaining({ title: "Your suspension was lifted", body: "It ended on 10/12/2026. It stays on your file as lifted." }));
  });
});

describe("the CEO's decision", () => {
  const waiting = { hr_sanction_id: "s-1", employee_id: EMP, hr_query_id: QRY, type: "SUSPENSION", reason: "x", issued_by: "hr-user" };

  test("approving makes it active and tells the employee and the issuer", async () => {
    sanctionRepo.decide.mockResolvedValue({ ...waiting, status: "ACTIVE" });
    await sanctions.approve(client(), { id: "s-1", actor: CEO });
    expect(sanctionRepo.decide).toHaveBeenCalledWith(expect.anything(), "s-1", { approve: true, decidedBy: "ceo-user", note: null });
    expect(queryRepo.reopen).not.toHaveBeenCalled();
    const told = notifications.notifyMany.mock.calls.map((c) => c[1]);
    expect(told).toEqual([["emp-user"], ["hr-user"]]);
  });

  test("declining keeps the record and opens the query again", async () => {
    sanctionRepo.decide.mockResolvedValue({ ...waiting, status: "REJECTED" });
    await sanctions.reject(client(), { id: "s-1", note: "Too harsh: a reprimand", actor: CEO });
    expect(sanctionRepo.decide).toHaveBeenCalledWith(expect.anything(), "s-1", { approve: false, decidedBy: "ceo-user", note: "Too harsh: a reprimand" });
    expect(queryRepo.reopen).toHaveBeenCalledWith(expect.anything(), QRY);
  });

  test("only a waiting sanction can be decided", async () => {
    sanctionRepo.decide.mockResolvedValue(null);
    await expect(sanctions.approve(client(), { id: "s-1", actor: CEO })).rejects.toMatchObject({ code: "SANCTION_NOT_PENDING" });
  });

  test("the employee's own record shows only what took effect", async () => {
    await sanctions.mine(client(), EMP);
    expect(sanctionRepo.list).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ employee_id: EMP, visibleToEmployee: true }));
  });
});

describe("routes: approving needs the approve grant", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../src/modules/hr/hr_sanction/hr_sanction.routes.js"), "utf8");
  test.each(["approve", "reject"])("POST /:id/%s asks for MOD-71 approve", (verb) => {
    expect(src).toMatch(new RegExp(`router\\.post\\("/:id/${verb}", requirePermission\\(M, "approve"\\)`));
  });
});

describe("migration 14930 moves no data", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/14930_hr_discipline_one_flow.sql"), "utf8");
  const up = sql.split("-- DOWN")[0];

  test("deletes, rewrites and drops nothing that holds a record", () => {
    expect(up).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(up).not.toMatch(/\bUPDATE\s+hr_/i);
    expect(up).not.toMatch(/\bDROP\s+(TABLE|COLUMN)\b/i);
    expect(up).not.toMatch(/\bTRUNCATE\b/i);
  });

  test("the narrow CHECKs go and none is added: the shared validator and the service hold the rules", () => {
    // A constraint on a pre-existing table above 13791 breaks provisioning a
    // new tenant (migration-constraint-ordering.test.js), so the 0475 CHECKs,
    // which refuse REPRIMAND / PENDING_APPROVAL / REJECTED, are dropped and
    // not replaced. Every value already on file, FINE included, stays legal.
    expect(up).toMatch(/DROP CONSTRAINT IF EXISTS hr_sanction_type_check/);
    expect(up).toMatch(/DROP CONSTRAINT IF EXISTS hr_sanction_status_check/);
    const code = up.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/ADD CONSTRAINT|CHECK\s*\(|REFERENCES/);
    // What refuses a type now: the shared schema, on the one write path.
    expect(hrDiscipline.sanctionCreate.safeParse({ employee_id: EMP, type: "BANISHMENT", reason: "x" }).success).toBe(false);
  });

  test("new columns default to empty, so old rows read as they did", () => {
    expect(up).toMatch(/query_unanswered boolean NOT NULL DEFAULT false/);
    for (const col of ["approved_by", "approved_at", "decision_note", "closed_at", "closed_by", "close_note"]) {
      expect(up).toMatch(new RegExp(`ADD COLUMN IF NOT EXISTS ${col}\\b`));
    }
  });

  test("carries a reversal", () => {
    expect(sql).toMatch(/-- DOWN/);
  });
});
