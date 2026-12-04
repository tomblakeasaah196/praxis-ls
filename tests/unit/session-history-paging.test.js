"use strict";
/**
 * My Security's session list used to be `SELECT … FROM user_session WHERE
 * user_id = $1 ORDER BY created_at DESC` with no LIMIT and no retention: about
 * seven rows a day for one person, so some 2,500 a year, all fetched and all
 * drawn. These pin the page, the search, the state filter and the retention
 * window, which a screen test cannot see (it answers from a canned array).
 */

const repo = require("../../src/modules/security/session/session.repo");
const { sendPaged } = require("../../src/shared/http/paged");

function fakeClient(rows = []) {
  return {
    calls: [],
    async query(text, params) {
      this.calls.push({ text, params });
      return { rows, rowCount: rows.length };
    },
  };
}

describe("session.repo listForUser — paged, searchable, bounded", () => {
  it("serves one page of 25 by default and never reads the whole table", async () => {
    const c = fakeClient();
    await repo.listForUser(c, "u1");
    const { text, params } = c.calls[0];
    expect(text).toMatch(/LIMIT \$\d+ OFFSET \$\d+/);
    expect(params.slice(-2)).toEqual([25, 0]);
  });

  it("clamps the page size and ignores a negative or junk offset", async () => {
    const c = fakeClient();
    await repo.listForUser(c, "u1", { limit: "100000", offset: "-5" });
    expect(c.calls[0].params.slice(-2)).toEqual([100, 0]);
    await repo.listForUser(c, "u1", { limit: "abc", offset: "xyz" });
    expect(c.calls[1].params.slice(-2)).toEqual([25, 0]);
  });

  it("reads only the retention window", async () => {
    const c = fakeClient();
    await repo.listForUser(c, "u1");
    expect(c.calls[0].text).toMatch(/created_at > now\(\) - make_interval\(months => \$6::int\)/);
    expect(c.calls[0].params[5]).toBe(repo.RETENTION_MONTHS);
    expect(repo.RETENTION_MONTHS).toBe(12);
  });

  it("puts live sessions first, then newest, with a stable tiebreak", async () => {
    const c = fakeClient();
    await repo.listForUser(c, "u1");
    expect(c.calls[0].text).toMatch(
      /ORDER BY \(killed_at IS NULL AND NOT expired\) DESC, created_at DESC, session_id/,
    );
  });

  it("searches the IP, device and both dates as the screen prints them, escaping wildcards", async () => {
    const c = fakeClient();
    await repo.listForUser(c, "u1", { q: " 100%_x " });
    const { text, params } = c.calls[0];
    expect(params[6]).toBe("%100\\%\\_x%");
    for (const f of ["ip::text", "user_agent", "device_label", "'DD Mon YYYY'", "'DD/MM/YYYY'", "'YYYY-MM-DD'"]) {
      expect(text).toContain(f);
    }
    // The term is a bound parameter, never spliced into the SQL.
    expect(text).not.toContain("100");
  });

  it("filters by state, and ignores a state it does not know", async () => {
    const c = fakeClient();
    await repo.listForUser(c, "u1", { state: "revoked" });
    expect(c.calls[0].text).toMatch(/WHERE killed_at IS NOT NULL/);
    await repo.listForUser(c, "u1", { state: "active" });
    expect(c.calls[1].text).toMatch(/WHERE killed_at IS NULL AND NOT expired/);
    await repo.listForUser(c, "u1", { state: "ended" });
    expect(c.calls[2].text).toMatch(/WHERE killed_at IS NULL AND expired/);
    await repo.listForUser(c, "u1", { state: "'; DROP TABLE user_session; --" });
    expect(c.calls[3].text).not.toMatch(/\) AS s|\n\s+WHERE (killed_at|\()/);
  });

  it("returns the match count and strips it from the rows", async () => {
    const c = fakeClient([
      { session_id: "a", total_count: "212" },
      { session_id: "b", total_count: "212" },
    ]);
    const out = await repo.listForUser(c, "u1", { limit: 2 });
    expect(out.total).toBe(212);
    expect(out.rows).toEqual([{ session_id: "a" }, { session_id: "b" }]);
  });

  it("reports zero when the page is empty", async () => {
    expect(await repo.listForUser(fakeClient([]), "u1", { offset: 500 })).toEqual({ rows: [], total: 0 });
  });

  it("is sent with the count on X-Total-Count", () => {
    const res = { set: jest.fn(), json: jest.fn() };
    sendPaged(res, { rows: [{ session_id: "a" }], total: 212 });
    expect(res.set).toHaveBeenCalledWith("X-Total-Count", "212");
  });
});

describe("session.repo purgeExpired — retention", () => {
  it("deletes only revoked rows and rows idle past the day-long ceiling, past the window", async () => {
    const c = fakeClient();
    c.query = async function (text, params) {
      this.calls.push({ text, params });
      return { rowCount: 7 };
    };
    const out = await repo.purgeExpired(c);
    expect(out).toEqual({ deleted: 7 });
    const { text, params } = c.calls[0];
    expect(text).toMatch(/DELETE FROM user_session/);
    expect(text).toMatch(/created_at < now\(\) - make_interval\(months => \$1::int\)/);
    // A live session is neither revoked nor idle, so it can never match.
    expect(text).toMatch(/killed_at IS NOT NULL\s+OR last_seen_at < now\(\)/);
    expect(params[0]).toBe(12);
  });
});

describe("session-retention job", () => {
  it("purges every tenant's live schema and carries on past one that fails", async () => {
    jest.resetModules();
    const purgeExpired = jest.fn().mockResolvedValueOnce({ deleted: 3 }).mockRejectedValueOnce(new Error("boom"));
    jest.doMock("../../src/services/tenant/registry.service", () => ({
      listActiveTenants: async () => [{ slug: "a" }, { slug: "b" }, { slug: "c" }],
      withTenantConnection: jest.fn(async (meta, env, fn) => fn({ meta, env })),
    }));
    jest.doMock("../../src/modules/security/session/session.repo", () => ({ purgeExpired }));
    jest.doMock("../../src/config/logger", () => ({ logger: { info: jest.fn(), error: jest.fn() } }));
    purgeExpired.mockResolvedValueOnce({ deleted: 0 });
    const registry = require("../../src/services/tenant/registry.service");
    const job = require("../../src/jobs/handlers/session-retention");
    const out = await job();
    expect(out).toEqual({ tenants: 3, deleted: 3, failed: 1 });
    expect(registry.withTenantConnection.mock.calls.map((c) => c[1])).toEqual(["live", "live", "live"]);
  });
});
