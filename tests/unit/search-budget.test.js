"use strict";
/**
 * Fault 4e7beff5 (16/12/2026): GET /api/tenant/search?q=people held a
 * database connection of SmartLS for over 2 minutes.
 *
 * Every statement of a search had a 2-second limit, but a search is dozens of
 * statements, so on a slow database the whole thing could run for minutes,
 * and the grant and reader checks before it had no limit at all. The search
 * now has ONE budget for the whole request (search.service.js, "AND BOUNDED AS
 * A WHOLE"): it stops when the budget is spent and answers with what it found,
 * marked `partial`, which the palette turns into a short note.
 *
 * The first test is the one that fails on main: there, every provider runs
 * however long the others took.
 */

const mockGetGrants = jest.fn();
jest.mock("../../src/shared/cache/identity-cache", () => ({ getGrants: (...a) => mockGetGrants(...a) }));

const service = require("../../src/services/search/search.service");
const registry = require("../../src/services/search/registry");

let clock;
beforeEach(() => {
  clock = Date.parse("2026-12-16T08:52:00Z");
  jest.spyOn(Date, "now").mockImplementation(() => clock);
  mockGetGrants.mockReset();
});
afterEach(() => jest.restoreAllMocks());

/**
 * A database where every provider query takes `providerMs` of the clock and
 * finds one row, so a partial answer still has something to show.
 */
function slowClient(providerMs) {
  const sql = [];
  return {
    sql,
    async query(text, params) {
      if (/SAVEPOINT praxis_tx_probe/.test(text)) throw new Error("SAVEPOINT can only be used in transaction blocks");
      sql.push({ text, params });
      if (/pg_extension/.test(text)) return { rows: [{ ok: true }] };
      if (/LIMIT \$4/.test(text)) {
        clock += providerMs;
        return { rows: [{ id: "r1", title: "People Logistics" }] };
      }
      return { rows: [] };
    },
  };
}

const everyModule = () => new Set(registry.providers().map((p) => p.module).filter(Boolean));
const providerReads = (c) => c.sql.filter((s) => /LIMIT \$4/.test(s.text)).length;

describe("the search as a whole is bounded", () => {
  it("stops at its budget on a slow database, and answers with what it found, marked partial", async () => {
    const c = slowClient(1_500);
    const deadline = service.deadlineFrom();
    const out = await service.search(c, { q: "people", allowed: everyModule(), deadline });

    // On main every provider ran: dozens of 1.5 s reads, a minute and more.
    const spent = clock - (deadline - service.SEARCH_BUDGET_MS);
    expect(spent).toBeLessThanOrEqual(service.SEARCH_BUDGET_MS + 1_500);
    expect(providerReads(c)).toBeLessThan(registry.providers().length);
    expect(out.partial).toBe(true);
    // What was found before the budget ran out is kept.
    expect(out.groups.length).toBeGreaterThan(0);
  });

  it("a statement near the end of the budget may take only what is left of it", async () => {
    const c = slowClient(1_500);
    await service.search(c, { q: "people", allowed: everyModule(), deadline: service.deadlineFrom() });
    const limits = c.sql
      .filter((s) => /statement_timeout/.test(s.text))
      .map((s) => Number(s.params[0]));
    expect(limits[0]).toBe(2_000);
    expect(Math.min(...limits)).toBeLessThan(2_000);
    for (const ms of limits) expect(ms).toBeGreaterThan(0);
  });

  it("a search that fits its budget is answered whole, with no partial mark", async () => {
    const c = slowClient(1);
    const out = await service.search(c, { q: "people", allowed: new Set(["MOD-03"]), deadline: service.deadlineFrom() });
    expect(out.partial).toBeUndefined();
    expect(out.groups.map((g) => g.type).sort()).toEqual(["client", "client_application", "contact"]);
  });

  it("a provider Postgres cancelled at the end of the budget ends the search, partial", async () => {
    const deadline = service.deadlineFrom();
    const c = {
      sql: [],
      async query(text) {
        if (/SAVEPOINT praxis_tx_probe/.test(text)) throw new Error("not in a transaction");
        this.sql.push({ text });
        if (/LIMIT \$4/.test(text)) {
          clock = deadline + 1;
          throw Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
        }
        return { rows: [] };
      },
    };
    const out = await service.search(c, { q: "people", allowed: everyModule(), deadline });
    expect(out.partial).toBe(true);
    expect(providerReads(c)).toBe(1);
  });
});

describe("the grant and reader checks are held to the same budget", () => {
  it("allowedModules stops asking once the budget is spent", async () => {
    const deadline = service.deadlineFrom();
    mockGetGrants.mockImplementation(async () => {
      clock += 2_000;
      return [{ can_read: true }];
    });
    const client = { query: async () => ({ rows: [] }) };
    const user = { user_id: "u1", role_ids: ["r1"] };
    await expect(service.allowedModules(client, user, [...everyModule()], { deadline })).rejects.toBeInstanceOf(
      service.SearchOutOfTime,
    );
    expect(mockGetGrants.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("withinBudget limits each statement to what is left, and a cancelled one is out of time", async () => {
    const deadline = service.deadlineFrom();
    clock += 1_000;
    const seen = [];
    const client = {
      async query(text, params) {
        if (/SAVEPOINT praxis_tx_probe/.test(text)) throw new Error("not in a transaction");
        seen.push({ text, params });
        if (/SELECT grants/.test(text)) throw Object.assign(new Error("canceled"), { code: "57014" });
        return { rows: [] };
      },
    };
    await expect(service.withinBudget(client, deadline, () => client.query("SELECT grants"))).rejects.toBeInstanceOf(
      service.SearchOutOfTime,
    );
    const set = seen.find((s) => /statement_timeout/.test(s.text));
    expect(set.params).toEqual(["4000"]);
    expect(seen.map((s) => s.text)).toContain("ROLLBACK");
  });

  it("withinBudget does not start once the budget is spent", async () => {
    const deadline = service.deadlineFrom();
    clock = deadline;
    const fn = jest.fn();
    await expect(service.withinBudget({ query: jest.fn() }, deadline, fn)).rejects.toBeInstanceOf(service.SearchOutOfTime);
    expect(fn).not.toHaveBeenCalled();
  });
});
