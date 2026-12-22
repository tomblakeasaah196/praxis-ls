"use strict";
/**
 * Fault 14fbebaa: "Server unreachable: no answer", 68 times by 22/12/2026 and
 * back three times after being closed. The last one was a phone that lost the
 * server for four minutes in which the server answered everybody else.
 *
 * What is held here: our own record is asked before the server is accused, and
 * anything it cannot show is still filed. Never silenced on a guess.
 */
const mockReport = jest.fn(async () => ({}));
const mockQuery = jest.fn();
jest.mock("../../src/shared/observability/error-reporter", () => ({ report: (...a) => mockReport(...a) }));
jest.mock("../../src/services/platform/db", () => ({ opsQuery: (...a) => mockQuery(...a), query: (...a) => mockQuery(...a) }));

const express = require("express");
const request = require("supertest");
const { wasTheirConnection, serverWasAnswering, CROWD_MIN, _reset } = require("../../src/services/platform/unreachable-spell.service");

const at = (hms) => Date.parse(`2026-12-22T${hms}Z`);
const row = (hm, over = {}) => ({ minute: new Date(at(`${hm}:00`)), api_up: true, planned: false, edge: { total: 40, s5xx: 0, s502: 0, s503: 0, s504: 0 }, ...over });
/** The real one: 10:40:53 to 10:44:58, with a deploy's roll at 10:43. */
const from = at("10:40:53");
const to = at("10:44:58");
const real = [row("10:40"), row("10:41"), row("10:42"), row("10:43", { planned: true, edge: { total: 60, s5xx: 6, s502: 6 } }), row("10:44")];
const longUp = at("09:00:00");
const duringIt = at("10:43:19");

beforeEach(() => {
  _reset();
  mockReport.mockClear();
  mockQuery.mockReset();
});

describe("was the server answering others all along", () => {
  test("yes, minute by minute, even through a deploy's short roll", () => {
    expect(serverWasAnswering({ from, to, rows: real, upSince: duringIt })).toBe(true);
    expect(serverWasAnswering({ from, to, rows: real, upSince: longUp })).toBe(true);
  });

  test.each([
    ["a minute of unplanned gateway errors", [row("10:41"), row("10:42", { edge: { total: 50, s5xx: 9, s502: 9 } }), row("10:43"), row("10:44")]],
    ["the app down in one of them", [row("10:41"), row("10:42", { api_up: false }), row("10:43"), row("10:44")]],
    ["nobody answered in one of them", [row("10:41"), row("10:42", { edge: { total: 0 } }), row("10:43"), row("10:44")]],
    ["nginx not measured", [row("10:41"), row("10:42", { edge: null }), row("10:43"), row("10:44")]],
    ["no record at all", []],
  ])("no, when the record shows %s", (_what, rows) => {
    expect(serverWasAnswering({ from, to, rows, upSince: longUp })).toBe(false);
  });

  test("no, when this process started during the spell and a minute has no sample", () => {
    const gap = [row("10:41"), row("10:43"), row("10:44")];
    expect(serverWasAnswering({ from, to, rows: gap, upSince: duringIt })).toBe(false);
    // Up since before it, the process is its own witness for the gap.
    expect(serverWasAnswering({ from, to, rows: gap, upSince: longUp })).toBe(true);
  });
});

describe("what is asked, and what is never assumed", () => {
  const query = jest.fn(async () => ({ rows: real }));
  const ask = (detail, ip = "a", opts = {}) => wasTheirConnection({ detail, ip }, { now: to, upSince: longUp, query, ...opts });

  test("reads the minutes of the spell, counted back from now", async () => {
    expect(await ask({ started_ms_ago: to - from, duration_ms: 1000, last_status: null })).toBe(true);
    expect(query.mock.calls[0][1]).toEqual([new Date(from).toISOString(), new Date(to).toISOString()]);
  });

  test("a tab from before this change says only how long it lasted", async () => {
    expect(await ask({ duration_ms: to - from, last_status: null })).toBe(true);
  });

  test("a gateway status is ours, no question asked; so is a spell with no usable length", async () => {
    query.mockClear();
    expect(await ask({ started_ms_ago: 60_000, last_status: 502 })).toBe(false);
    expect(await ask({ started_ms_ago: "x" })).toBe(false);
    expect(await ask({ started_ms_ago: 30 * 86400_000 })).toBe(false);
    expect(await ask(undefined)).toBe(false);
    expect(query).not.toHaveBeenCalled();
  });

  test("the database not answering is not an alibi", async () => {
    expect(await ask({ started_ms_ago: 60_000 }, "a", { query: async () => { throw new Error("down"); } })).toBe(false);
  });

  test("several networks at once are a broken route, not several weak phones", async () => {
    const d = { started_ms_ago: to - from };
    for (let i = 1; i < CROWD_MIN; i += 1) expect(await ask(d, `net-${i}`)).toBe(true);
    expect(await ask(d, "net-1")).toBe(true); // the same one again is still one
    expect(await ask(d, `net-${CROWD_MIN}`)).toBe(false);
  });
});

describe("POST /api/client-errors", () => {
  const app = express();
  app.use("/api", require("../../src/routes/client-errors").router);
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const spell = { kind: "unreachable", name: "Unreachable", message: "Server unreachable: no answer", severity: "notice", detail: { duration_ms: 40_000, started_ms_ago: 45_000, last_status: null } };
  const nowRow = (over) => ({ ...row("10:41"), minute: new Date(), ...over });

  test("files no fault when the server was answering others", async () => {
    mockQuery.mockResolvedValue({ rows: [nowRow()] });
    jest.spyOn(process, "uptime").mockReturnValue(3600);
    expect((await request(app).post("/api/client-errors").send(spell)).status).toBe(204);
    await settle();
    expect(mockReport).not.toHaveBeenCalled();
    process.uptime.mockRestore();
  });

  test("files it, whole, when the record cannot show that", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    await request(app).post("/api/client-errors").send(spell);
    await settle();
    expect(mockReport).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Unreachable" }),
      expect.objectContaining({ severity: "notice", extra: expect.objectContaining({ kind: "unreachable", detail: spell.detail }) }),
    );
  });

  test("no other report waits for the database", async () => {
    await request(app).post("/api/client-errors").send({ kind: "render", name: "TypeError", message: "x is undefined", fatal: true });
    await settle();
    expect(mockReport).toHaveBeenCalledTimes(1);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
