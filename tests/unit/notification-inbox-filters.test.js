/**
 * The inbox is paged and filtered ON THE SERVER.
 *
 * It used to hand the browser the newest 50 rows and let the page count them, so
 * "Total" read 50 for anyone with more, and a filter could only ever find
 * something inside that prefix. What is pinned here:
 *
 * 1. THE COUNT IS THE TRUE MATCH COUNT, from a window function in the same
 *    statement as the filter (so the two cannot drift), exposed on `_total`.
 * 2. EVERY FILTER IS A BOUND PARAMETER, and a search term is LIKE-escaped, so
 *    typing "100%" finds "100%" and not everything.
 * 3. A DAY IS THE WORKPLACE'S DAY. `to` is inclusive, so the window ends at the
 *    start of the NEXT day on the tenant clock, not at UTC midnight.
 */
"use strict";

jest.mock("../../src/shared/config/settings", () => ({
  getSetting: jest.fn(async () => "Africa/Lagos"),
}));
jest.mock("../../src/shared/push/push.service", () => ({}));
jest.mock("../../src/services/email.service", () => ({}));
jest.mock("../../src/services/mail-layout", () => ({ systemMailHtml: () => "" }));
jest.mock("../../src/realtime", () => ({}));

const repo = require("../../src/modules/notification/notification.repo");
const service = require("../../src/modules/notification/notification.service");

function fakeClient(rows = []) {
  const calls = [];
  return { calls, query: jest.fn(async (sql, params) => { calls.push({ sql, params }); return { rows }; }) };
}

describe("repo.mine", () => {
  test("reports the true total and strips it from the rows", async () => {
    const c = fakeClient([
      { notification_id: "a", _total: "312" },
      { notification_id: "b", _total: "312" },
    ]);
    const rows = await repo.mine(c, "u1", { limit: "2" });
    expect(rows).toEqual([{ notification_id: "a" }, { notification_id: "b" }]);
    expect(rows._total).toBe(312);
    expect(rows._page).toEqual({ limit: 2, offset: 0 });
    expect(c.calls[0].sql).toContain("COUNT(*) OVER()");
  });

  test("an empty page has a total of 0", async () => {
    const rows = await repo.mine(fakeClient([]), "u1", {});
    expect(rows._total).toBe(0);
  });

  test("filters are bound, never interpolated", async () => {
    const c = fakeClient();
    await repo.mine(c, "u1", {
      unread: "true", category: "finance", priority: "high",
      createdFrom: "2026-12-01T00:00:00.000Z", createdBefore: "2026-12-05T00:00:00.000Z",
    });
    const { sql, params } = c.calls[0];
    expect(sql).toContain("read_at IS NULL");
    expect(params).toEqual(expect.arrayContaining([
      "u1", "finance", "HIGH", "2026-12-01T00:00:00.000Z", "2026-12-05T00:00:00.000Z",
    ]));
    expect(sql).not.toMatch(/finance|HIGH/);
  });

  test("an unknown priority is ignored rather than passed through", async () => {
    const c = fakeClient();
    await repo.mine(c, "u1", { priority: "'; DROP TABLE notification; --" });
    expect(c.calls[0].sql).not.toContain("priority =");
  });

  test("search matches title, body, category and the spaced-out event type, LIKE-escaped", async () => {
    const c = fakeClient();
    await repo.mine(c, "u1", { q: "  100%_off  " });
    const { sql, params } = c.calls[0];
    expect(params).toContain("%100\\%\\_off%");
    for (const col of ["title ILIKE", "body ILIKE", "category ILIKE", "event_type_key"]) expect(sql).toContain(col);
  });

  test("a blank search adds no condition", async () => {
    const c = fakeClient();
    await repo.mine(c, "u1", { q: "   " });
    expect(c.calls[0].sql).not.toContain("ILIKE");
  });
});

describe("service.mine date window", () => {
  test("from/to are inclusive days on the workplace clock", async () => {
    const c = fakeClient();
    await service.mine(c, { user_id: "u1" }, { from: "2026-12-03", to: "2026-12-04" });
    // Lagos is UTC+1: its 3 Dec starts at 23:00 UTC on the 2nd, and the window
    // ends where 5 Dec starts, so 4 Dec is INCLUDED.
    expect(c.calls[0].params).toEqual(expect.arrayContaining([
      "2026-12-02T23:00:00.000Z", "2026-12-04T23:00:00.000Z",
    ]));
  });

  test("the end of a month rolls into the next", async () => {
    const c = fakeClient();
    await service.mine(c, { user_id: "u1" }, { to: "2026-12-31" });
    expect(c.calls[0].params).toContain("2026-12-31T23:00:00.000Z");
  });

  test.each(["04/12/2026", "2026-13-01", "2026-02-30", "x"])("%s is refused with a 422", async (bad) => {
    await expect(service.mine(fakeClient(), { user_id: "u1" }, { from: bad })).rejects.toMatchObject({ status: 422 });
  });

  test("no dates, no timezone lookup", async () => {
    const { getSetting } = require("../../src/shared/config/settings");
    getSetting.mockClear();
    await service.mine(fakeClient(), { user_id: "u1" }, {});
    expect(getSetting).not.toHaveBeenCalled();
  });
});

describe("repo.summary", () => {
  test("counts the whole inbox in one statement", async () => {
    const c = fakeClient([{ total: 50, unread: 49, high: 10 }]);
    await expect(repo.summary(c, "u1")).resolves.toEqual({ total: 50, unread: 49, high: 10 });
    expect(c.calls).toHaveLength(1);
  });
});
