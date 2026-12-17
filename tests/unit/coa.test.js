"use strict";
/** COA rules (MOD-06): class-consistency + hierarchy. */
const {
  classOf,
  assertCodeClass,
  isChildOf,
} = require("../../src/modules/master/chart_of_accounts/chart_of_accounts.rules");
describe("chart of accounts rules", () => {
  it("classOf = first digit", () => {
    expect(classOf("4111")).toBe(4);
    expect(classOf("706")).toBe(7);
  });
  it("assertCodeClass passes when class matches", () => {
    expect(() => assertCodeClass("4111", 4)).not.toThrow();
  });
  it("rejects class/code mismatch", () => {
    expect(() => assertCodeClass("4111", 5)).toThrow(/class/i);
  });
  it("rejects non-numeric codes", () => {
    expect(() => assertCodeClass("ABC", 4)).toThrow(/code/i);
  });
  it("isChildOf by prefix", () => {
    expect(isChildOf("4731", "473")).toBe(true);
    expect(isChildOf("706", "707")).toBe(false);
  });
});

describe("chart of accounts list", () => {
  const repo = require("../../src/modules/master/chart_of_accounts/chart_of_accounts.repo");
  const capture = () => {
    const calls = [];
    return { calls, client: { query: async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; } } };
  };

  // The page of 50 cut a 173-account chart off at class 4: class 6 and 7 never
  // showed, and a new account's parent lookup found nothing (17 Dec 2026).
  it("with no page asked for, returns the whole chart, guarded by a ceiling instead of a page", async () => {
    const { calls, client } = capture();
    await repo.list(client, {});
    expect(calls[0].sql).not.toMatch(/OFFSET/);
    expect(calls[0].sql).toMatch(/ORDER BY code LIMIT 5001$/);
    expect(calls[0].params).toEqual([]);
  });

  it("filters still apply to the whole chart", async () => {
    const { calls, client } = capture();
    await repo.list(client, { class: "6", q: "613" });
    expect(calls[0].sql).toMatch(/WHERE class = \$1 AND \(code ILIKE \$2/);
    expect(calls[0].params).toEqual([6, "%613%"]);
  });

  it("a caller that asks for a page gets one", async () => {
    const { calls, client } = capture();
    await repo.list(client, { limit: "20", offset: "40" });
    expect(calls[0].sql).toMatch(/LIMIT \$1 OFFSET \$2/);
    expect(calls[0].params).toEqual([20, 40]);
  });
});
