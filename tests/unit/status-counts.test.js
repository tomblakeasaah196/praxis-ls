"use strict";
/** The totals above a list that filter it when pressed: counted without the status itself. */
const { countByStatus } = require("../../src/shared/records/status-counts");

const answering = (rows) => ({ query: jest.fn(async () => ({ rows })) });

describe("countByStatus", () => {
  it("names every status asked for, and says nought for one nobody stands at", async () => {
    const client = answering([{ status: "LIVE", n: 2 }, { status: "DONE", n: "7" }]);
    const out = await countByStatus(client, { column: "t.status", from: "training t", statuses: ["SCHEDULED", "LIVE", "DONE"] });
    expect(out).toEqual({ all: 9, scheduled: 0, live: 2, done: 7 });
  });

  it("counts a status nobody asked about, or none at all, in the whole only", async () => {
    const client = answering([{ status: "OLD", n: 1 }, { status: null, n: 1 }, { status: "LIVE", n: 1 }]);
    const out = await countByStatus(client, { column: "t.status", from: "training t", statuses: ["LIVE"] });
    expect(out).toEqual({ all: 3, live: 1 });
  });

  it("carries the list's other filters, as parameters", async () => {
    const client = answering([]);
    await countByStatus(client, {
      column: "t.status", from: "training t", where: ["t.mode = $1", "t.title ILIKE $2"], params: ["ONLINE", "%fire%"], statuses: [],
    });
    const [sql, params] = client.query.mock.calls[0];
    expect(sql).toBe("SELECT t.status AS status, COUNT(*)::int AS n FROM training t WHERE t.mode = $1 AND t.title ILIKE $2 GROUP BY 1");
    expect(params).toEqual(["ONLINE", "%fire%"]);
  });
});
