"use strict";
/**
 * The monthly accrual job (0696).
 *
 * TWO PROPERTIES ARE LOAD-BEARING, and neither is visible by reading the happy
 * path:
 *
 *   IT IS FREE TO RE-RUN. A monthly job gets re-run by hand — after a deploy,
 *   after a failure, after somebody wonders whether it ran. Without the unique
 *   index behind `insertAccrual`, the second run would hand every employee
 *   another month of leave, and nothing downstream would flag it because a
 *   larger balance looks like a happier employee.
 *
 *   IT STOPS AT THE CEILING. `max_days_per_year` is enforced against the LEDGER
 *   rather than against a count of months, so a hand adjustment or a partial
 *   earlier run cannot push the year past its cap.
 *
 * The repo is faked rather than mocked at the SQL level: what is under test is
 * the loop's arithmetic and its stopping conditions, and a fake that enforces
 * the unique index is a truer stand-in for Postgres here than a query spy.
 */

const repo = require("../../src/modules/hr/leave_allowance/leave_allowance.repo");
const { accrueOn } = require("../../src/jobs/handlers/leave-accrual");

const ANNUAL = {
  leave_type_id: "type-annual",
  code: "ANNUAL",
  name: "Annual leave",
  accrual_days_per_month: 1.5,
  max_days_per_year: null,
  is_active: true,
};
const SICK = {
  leave_type_id: "type-sick",
  code: "SICK",
  name: "Sick leave",
  // Granted per event, never banked — the job must not touch it.
  accrual_days_per_month: null,
  max_days_per_year: 30,
  is_active: true,
};

/** Stands in for the ledger, including the partial unique index that makes a
 *  re-run a no-op, and the personal allowances (15450). */
function fakeLedger({ types = [ANNUAL, SICK], roster, seed = [], overrides = [] } = {}) {
  const rows = [...seed];
  jest.spyOn(repo, "listTypes").mockResolvedValue(types);
  jest.spyOn(repo, "accrualRoster").mockResolvedValue(roster);
  jest.spyOn(repo, "listOverrides").mockImplementation(async () => overrides);
  jest.spyOn(repo, "findOverride").mockImplementation(async (_c, { employeeId, leaveTypeId }) =>
    overrides.find((o) => o.employee_id === employeeId && o.leave_type_id === leaveTypeId) || null);
  jest.spyOn(repo, "ledgerFor").mockImplementation(async (_c, { employeeId, leaveTypeId, year }) =>
    rows.filter((r) =>
      r.employee_id === employeeId &&
      (!leaveTypeId || r.leave_type_id === leaveTypeId) &&
      (!year || r.period_year === year)));
  jest.spyOn(repo, "insertAccrual").mockImplementation(async (_c, e) => {
    // ux_leave_ledger_accrual: one ACCRUAL per (employee, type, year, month).
    const clash = rows.some((r) =>
      r.kind === "ACCRUAL" && r.employee_id === e.employee_id && r.leave_type_id === e.leave_type_id &&
      r.period_year === e.period_year && r.period_month === e.period_month);
    if (clash) return null;
    const row = { ...e, kind: "ACCRUAL" };
    rows.push(row);
    return row;
  });
  jest.spyOn(repo, "insertLedger").mockImplementation(async (_c, e) => {
    const row = { period_month: null, ...e };
    rows.push(row);
    return row;
  });
  return rows;
}

const sum = (rows) => Math.round(rows.reduce((n, r) => n + Number(r.days), 0) * 100) / 100;

const TODAY = new Date("2026-04-16T00:00:00Z");
const ONE = [{ employee_id: "e1", full_name: "Ada", hired_on: "2026-01-01" }];
const annualOnly = (rows) => rows.filter((r) => r.leave_type_id === ANNUAL.leave_type_id);

describe("leave accrual", () => {
  afterEach(() => jest.restoreAllMocks());

  it("posts one entry per completed month of service", async () => {
    const rows = fakeLedger({ types: [ANNUAL], roster: ONE });
    const out = await accrueOn({}, { today: TODAY });

    expect(out.posted).toBe(4); // January through April
    expect(rows.map((r) => r.period_month)).toEqual([1, 2, 3, 4]);
    expect(rows.every((r) => r.days === 1.5)).toBe(true);
  });

  it("posts nothing on a second run", async () => {
    const rows = fakeLedger({ roster: ONE });
    await accrueOn({}, { today: TODAY });
    const second = await accrueOn({}, { today: TODAY });

    // The property the whole design rests on: re-running is free, not a
    // doubling that nobody would notice.
    expect(second.posted).toBe(0);
    expect(annualOnly(rows)).toHaveLength(4);
  });

  it("grants a yearly type its whole allowance once, on 1 January", async () => {
    // Owner, 16 Dec 2026. Before 15450 sick leave got nothing at all, so every
    // approval was refused for "0 days available".
    const rows = fakeLedger({ roster: ONE });
    await accrueOn({}, { today: TODAY });
    await accrueOn({}, { today: TODAY });

    const sick = rows.filter((r) => r.leave_type_id === SICK.leave_type_id);
    expect(sick).toEqual([expect.objectContaining({ kind: "ACCRUAL", period_year: 2026, period_month: 1, days: 30 })]);
  });

  it("grants a yearly type only once the person has started", async () => {
    const rows = fakeLedger({ types: [SICK], roster: [{ employee_id: "e3", hired_on: "2026-05-04" }] });
    await accrueOn({}, { today: TODAY });
    expect(rows).toHaveLength(0);

    await accrueOn({}, { today: new Date("2026-05-04T00:00:00Z") });
    expect(sum(rows)).toBe(30);
  });

  it("gives maternity leave to mothers and paternity leave to fathers", async () => {
    const MATERNITY = { ...SICK, leave_type_id: "type-mat", code: "MATERNITY", max_days_per_year: 98 };
    const PATERNITY = { ...SICK, leave_type_id: "type-pat", code: "PATERNITY", max_days_per_year: 3 };
    const rows = fakeLedger({
      types: [MATERNITY, PATERNITY],
      roster: [
        { employee_id: "f", hired_on: "2025-01-01", gender: "FEMALE" },
        { employee_id: "m", hired_on: "2025-01-01", gender: "MALE" },
      ],
    });
    await accrueOn({}, { today: TODAY });

    expect(rows.map((r) => `${r.employee_id}:${r.leave_type_id}`).sort()).toEqual(["f:type-mat", "m:type-pat"]);
  });

  it("stops at the annual ceiling, part-way through a month if it has to", async () => {
    const capped = { ...ANNUAL, max_days_per_year: 5 };
    const rows = fakeLedger({ types: [capped], roster: ONE });
    await accrueOn({}, { today: TODAY });

    // 1.5 + 1.5 + 1.5 = 4.5, then 0.5 to reach the cap and nothing after.
    expect(rows.map((r) => r.days)).toEqual([1.5, 1.5, 1.5, 0.5]);
    expect(rows.reduce((n, r) => n + r.days, 0)).toBe(5);
  });

  it("counts a hand adjustment against the ceiling", async () => {
    // The cap is enforced against the ledger, not against a month count — so
    // days granted by hand reduce what the job will add.
    const capped = { ...ANNUAL, max_days_per_year: 5 };
    const rows = fakeLedger({
      types: [capped],
      roster: ONE,
      seed: [{ employee_id: "e1", leave_type_id: "type-annual", period_year: 2026, period_month: 1, kind: "ACCRUAL", days: 4 }],
    });
    await accrueOn({}, { today: TODAY });

    expect(rows.reduce((n, r) => n + r.days, 0)).toBe(5);
    // January was already posted, so the top-up lands on February and stops.
    expect(rows.filter((r) => r.period_month === 2).map((r) => r.days)).toEqual([1]);
    expect(rows.some((r) => r.period_month === 3)).toBe(false);
  });

  it("skips the month somebody joined part-way through", async () => {
    const rows = fakeLedger({ types: [ANNUAL], roster: [{ employee_id: "e2", full_name: "Bo", hired_on: "2026-02-14" }] });
    await accrueOn({}, { today: TODAY });

    expect(rows.map((r) => r.period_month)).toEqual([3, 4]);
  });

  it("does nothing at all when no type has an allowance", async () => {
    const UNPAID = { ...SICK, leave_type_id: "type-unpaid", code: "UNPAID", max_days_per_year: null };
    const rows = fakeLedger({ types: [UNPAID], roster: ONE });
    const out = await accrueOn({}, { today: TODAY });

    expect(out.posted).toBe(0);
    expect(rows).toHaveLength(0);
    // And it does not even read the roster: there is nothing to accrue.
    expect(repo.accrualRoster).not.toHaveBeenCalled();
  });
});

describe("personal allowances (15450)", () => {
  afterEach(() => jest.restoreAllMocks());

  const own = (patch) => ({
    override_id: "o1", employee_id: "e1", leave_type_id: ANNUAL.leave_type_id,
    days: 2, effective_from: "2026-03-01", reason: "Collective agreement", ...patch,
  });

  it("tops up the months since its date, and only those", async () => {
    // Owner, 16 Dec 2026: a date in the past tops up the months already
    // credited since then. January and February stay at 1.5.
    const rows = fakeLedger({ types: [ANNUAL], roster: ONE, overrides: [own()] });
    await accrueOn({}, { today: TODAY });

    const topUps = rows.filter((r) => r.kind === "ADJUSTMENT");
    expect(topUps.map((r) => [r.period_month, r.days])).toEqual([[3, 0.5], [4, 0.5]]);
    expect(topUps[0].note).toBe("Own allowance from 01/03/2026: 2 days a month");
    expect(sum(rows)).toBe(7); // 1.5 + 1.5 + 2 + 2
  });

  it("posts nothing more on a second run", async () => {
    const rows = fakeLedger({ types: [ANNUAL], roster: ONE, overrides: [own()] });
    await accrueOn({}, { today: TODAY });
    const second = await accrueOn({}, { today: TODAY });

    expect(second.posted).toBe(0);
    expect(rows).toHaveLength(6);
  });

  it("takes the top-ups back when it is removed", async () => {
    const overrides = [own()];
    const rows = fakeLedger({ types: [ANNUAL], roster: ONE, overrides });
    await accrueOn({}, { today: TODAY });
    overrides.length = 0;
    await accrueOn({}, { today: TODAY });

    expect(sum(rows)).toBe(6); // back to 4 x 1.5
    expect(rows.filter((r) => r.kind === "ADJUSTMENT").pop().note).toBe("Back to the company rate for 04/2026");
  });

  it("moves with its date", async () => {
    const overrides = [own()];
    const rows = fakeLedger({ types: [ANNUAL], roster: ONE, overrides });
    await accrueOn({}, { today: TODAY });
    overrides[0] = own({ effective_from: "2026-01-01" });
    await accrueOn({}, { today: TODAY });

    expect(sum(rows)).toBe(8); // all four months at 2
  });

  it("can lower a rate as well as raise it", async () => {
    const rows = fakeLedger({ types: [ANNUAL], roster: ONE, overrides: [own({ days: 1, effective_from: "2026-01-01" })] });
    await accrueOn({}, { today: TODAY });
    expect(sum(rows)).toBe(4);
  });

  it("sets a yearly allowance for the whole year", async () => {
    const rows = fakeLedger({
      types: [SICK], roster: ONE,
      overrides: [own({ leave_type_id: SICK.leave_type_id, days: 45, effective_from: "2026-04-01" })],
    });
    await accrueOn({}, { today: TODAY });

    expect(sum(rows)).toBe(45);
    expect(rows.find((r) => r.kind === "ADJUSTMENT").note).toBe("Own allowance from 01/04/2026: 45 days a year");
  });

  it("brings a yearly allowance up to a raised company default", async () => {
    const rows = fakeLedger({ types: [SICK], roster: ONE });
    await accrueOn({}, { today: TODAY });
    repo.listTypes.mockResolvedValue([{ ...SICK, max_days_per_year: 40 }]);
    await accrueOn({}, { today: TODAY });

    expect(sum(rows)).toBe(40);
    expect(rows.pop().note).toBe("Allowance for 2026 changed to 40 days");
  });

  it("never re-prices a month earned at the old company rate", async () => {
    const rows = fakeLedger({ types: [ANNUAL], roster: ONE });
    await accrueOn({}, { today: TODAY });
    repo.listTypes.mockResolvedValue([{ ...ANNUAL, accrual_days_per_month: 2 }]);
    await accrueOn({}, { today: TODAY });

    expect(sum(rows)).toBe(6);
  });
});

describe("use it or lose it (15450)", () => {
  afterEach(() => jest.restoreAllMocks());

  const JAN = new Date("2027-01-01T03:00:00Z");
  const last = (days) => ({ employee_id: "e1", leave_type_id: ANNUAL.leave_type_id, period_year: 2026, period_month: 6, kind: "ACCRUAL", days });

  it("lapses what was left on 31 December", async () => {
    const annual = { ...ANNUAL, max_carryover_days: 0 };
    const rows = fakeLedger({ types: [annual], roster: ONE, seed: [last(9), { ...last(-4), kind: "TAKEN", period_month: null }] });
    await accrueOn({}, { today: JAN });
    await accrueOn({}, { today: JAN });

    const lapsed = rows.filter((r) => r.kind === "FORFEIT");
    expect(lapsed).toEqual([expect.objectContaining({ period_year: 2026, days: -5, note: "Unused on 31/12/2026: lapsed" })]);
    expect(rows.some((r) => r.kind === "CARRYOVER")).toBe(false);
  });

  it("carries up to the limit when the company sets one", async () => {
    const annual = { ...ANNUAL, max_carryover_days: 3 };
    const rows = fakeLedger({ types: [annual], roster: ONE, seed: [last(9)] });
    await accrueOn({}, { today: JAN });
    await accrueOn({}, { today: JAN });

    expect(rows.filter((r) => r.kind === "FORFEIT").map((r) => r.days)).toEqual([-6]);
    expect(rows.filter((r) => r.kind === "CARRYOVER").map((r) => [r.period_year, r.days])).toEqual([[2027, 3]]);
  });

  it("leaves a negative balance alone", async () => {
    const rows = fakeLedger({ types: [ANNUAL], roster: ONE, seed: [{ ...last(-2), kind: "TAKEN" }] });
    await accrueOn({}, { today: JAN });
    expect(rows.some((r) => r.kind === "FORFEIT" || r.kind === "CARRYOVER")).toBe(false);
  });
});

/*
 * LEA-03 (owner, 17 Dec 2026). The employee import states a balance on the day
 * it runs, and that figure already counts every month up to then. Moving the
 * hire date earlier afterwards must not credit those months again; moving it
 * later takes back months the person did not serve, except inside that figure.
 * Invented people and dates throughout.
 */
describe("hire date moved after an opening balance (LEA-03)", () => {
  afterEach(() => jest.restoreAllMocks());

  const { OPENING_BALANCE_NOTE } = require("../../src/modules/hr/leave_allowance/leave.rules");
  const person = (hired_on) => ({ employee_id: "e9", full_name: "Kim", hired_on });
  const opening = (days, created_at) => ({
    employee_id: "e9", leave_type_id: ANNUAL.leave_type_id, period_year: 2026, period_month: null,
    kind: "ADJUSTMENT", days, note: `${OPENING_BALANCE_NOTE} to 12.5 days`, created_at,
  });
  const annual = (rows) => rows.filter((r) => r.leave_type_id === ANNUAL.leave_type_id);

  /** The import on 02/12/2026: accrue under the hire date it knew, then post the
   *  difference to the stated 12.5 days, as `setLeaveBalance` does. */
  async function importOn(roster, rows) {
    await accrueOn({}, { today: new Date("2026-12-02T09:00:00Z") });
    const delta = Math.round((12.5 - sum(annual(rows))) * 100) / 100;
    rows.push(opening(delta, new Date("2026-12-02T09:00:05Z")));
  }

  it("posts nothing when the hire date moves from March to January after the import", async () => {
    const roster = [person("2026-03-01")];
    const rows = fakeLedger({ types: [ANNUAL], roster });
    await importOn(roster, rows);
    expect(sum(annual(rows))).toBe(12.5);
    const before = rows.length;

    roster[0] = person("2026-01-28"); // February is now a month served
    const out = await accrueOn({}, { today: new Date("2026-12-17T02:00:00Z") });

    expect(out.posted).toBe(0);
    expect(rows).toHaveLength(before);
    expect(rows.some((r) => r.period_month === 2)).toBe(false);
    expect(sum(annual(rows))).toBe(12.5);
  });

  it("still credits the months after the import", async () => {
    const roster = [person("2026-03-01")];
    const rows = fakeLedger({ types: [ANNUAL], roster });
    await accrueOn({}, { today: new Date("2026-06-15T09:00:00Z") });
    rows.push(opening(1, new Date("2026-06-15T09:00:05Z")));

    roster[0] = person("2026-01-01");
    await accrueOn({}, { today: new Date("2026-08-01T02:00:00Z") });

    const credited = annual(rows).filter((r) => r.kind === "ACCRUAL").map((r) => r.period_month);
    expect(credited).toEqual([3, 4, 5, 6, 7, 8]); // never January or February
  });

  it("ignores a hand adjustment with no month: it is not an opening balance", async () => {
    const roster = [person("2026-03-01")];
    const rows = fakeLedger({
      types: [ANNUAL], roster,
      seed: [{ ...opening(-1, new Date("2026-02-20T00:00:00Z")), note: "Correction agreed with HR" }],
    });
    roster[0] = person("2026-01-01");
    await accrueOn({}, { today: TODAY });

    expect(annual(rows).filter((r) => r.kind === "ACCRUAL").map((r) => r.period_month)).toEqual([1, 2, 3, 4]);
  });

  it("credits months served and never credited when no opening balance covers them", async () => {
    // Owner: the person worked them, so they are credited, once.
    const roster = [person("2026-03-01")];
    const rows = fakeLedger({ types: [ANNUAL], roster });
    await accrueOn({}, { today: TODAY });
    roster[0] = person("2026-01-01");
    await accrueOn({}, { today: TODAY });
    const third = await accrueOn({}, { today: TODAY });

    expect(third.posted).toBe(0);
    expect(annual(rows).map((r) => r.period_month).sort()).toEqual([1, 2, 3, 4]);
    expect(sum(rows)).toBe(6);
  });

  it("takes back months no longer served when the hire date moves later, once", async () => {
    // Owner: a hire date fixed from January to March takes January and
    // February back.
    const roster = [person("2026-01-01")];
    const rows = fakeLedger({ types: [ANNUAL], roster });
    await accrueOn({}, { today: TODAY });
    roster[0] = person("2026-03-01");
    await accrueOn({}, { today: TODAY });
    const again = await accrueOn({}, { today: TODAY });

    expect(again.posted).toBe(0);
    const back = rows.filter((r) => r.kind === "ADJUSTMENT");
    expect(back.map((r) => [r.period_month, r.days])).toEqual([[1, -1.5], [2, -1.5]]);
    expect(back[0].note).toBe("Hire date moved to 01/03/2026: 01/2026 not served");
    expect(sum(rows)).toBe(3);
  });

  it("takes a personal top-up back with its month", async () => {
    const roster = [person("2026-01-01")];
    const overrides = [{ override_id: "o9", employee_id: "e9", leave_type_id: ANNUAL.leave_type_id, days: 2, effective_from: "2026-01-01" }];
    const rows = fakeLedger({ types: [ANNUAL], roster, overrides });
    await accrueOn({}, { today: TODAY });
    expect(sum(rows)).toBe(8);

    roster[0] = person("2026-02-01");
    await accrueOn({}, { today: TODAY });
    expect(sum(rows)).toBe(6); // February to April at 2
    expect(rows.filter((r) => r.period_month === 1).reduce((n, r) => n + r.days, 0)).toBe(0);
  });

  it("never takes back a month inside an opening balance", async () => {
    const roster = [person("2026-01-01")];
    const rows = fakeLedger({ types: [ANNUAL], roster });
    await importOn(roster, rows);
    roster[0] = person("2026-03-01");
    const out = await accrueOn({}, { today: new Date("2026-12-17T02:00:00Z") });

    expect(out.posted).toBe(0);
    expect(sum(annual(rows))).toBe(12.5);
  });

  it("gives a month back exactly once when the hire date moves later and then back", async () => {
    const roster = [person("2026-01-01")];
    const rows = fakeLedger({ types: [ANNUAL], roster });
    await accrueOn({}, { today: TODAY });
    roster[0] = person("2026-03-01");
    await accrueOn({}, { today: TODAY });
    roster[0] = person("2026-01-01");
    await accrueOn({}, { today: TODAY });
    const again = await accrueOn({}, { today: TODAY });

    expect(again.posted).toBe(0);
    expect(sum(rows)).toBe(6); // four months at 1.5, not more
    for (const m of [1, 2, 3, 4]) {
      expect(rows.filter((r) => r.period_month === m).reduce((n, r) => n + r.days, 0)).toBe(1.5);
    }
  });
});
