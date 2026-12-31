/**
 * Group calls G1: a call server that stops is told to the platform team after
 * three minutes and not before, one-to-one calls are named as working, and the
 * daily check makes a room and closes it. Where none is installed, nothing is
 * said anywhere.
 *
 * platform.monitor_alert is the in-memory store of tenant-pool-alert.test.js.
 */
"use strict";

jest.mock("../../src/config/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const mockStore = { rows: new Map(), now: Date.parse("2026-12-07T09:00:00Z") };
const mockIso = () => new Date(mockStore.now).toISOString();
const mockQuery = async (sql, params) => {
  const s = String(sql).replace(/\s+/g, " ");
  if (/^SELECT \* FROM platform\.monitor_alert WHERE alert_key/.test(s)) {
    const r = mockStore.rows.get(params[0]);
    return { rows: r ? [{ ...r }] : [] };
  }
  if (/^INSERT INTO platform\.monitor_alert/.test(s)) {
    const [alert_key, kind, title, detail] = params;
    const had = mockStore.rows.get(alert_key);
    if (had && !had.cleared_at) return { rows: [] };
    const row = { alert_key, kind, title, detail, one_shot: false, first_at: mockIso(), last_sent_at: null, sends: 0, cleared_at: null };
    mockStore.rows.set(alert_key, row);
    return { rows: [{ ...row }] };
  }
  if (/sends = sends \+ 1/.test(s)) {
    const r = mockStore.rows.get(params[0]);
    Object.assign(r, { title: params[1], detail: params[2], last_sent_at: mockIso(), sends: r.sends + 1 });
    return { rows: [] };
  }
  if (/SET cleared_at = now\(\)/.test(s)) {
    const r = mockStore.rows.get(params[0]);
    if (r && !r.cleared_at) r.cleared_at = mockIso();
    return { rows: [] };
  }
  throw new Error(`unexpected statement: ${s}`);
};
jest.mock("../../src/services/platform/db", () => ({
  query: (t, p) => mockQuery(t, p),
  opsQuery: (t, p) => mockQuery(t, p),
}));

const mockRaise = jest.fn();
jest.mock("../../src/services/platform/alert-routing.service", () => ({
  raise: (...a) => mockRaise(...a),
  consoleUrl: () => "https://admin.praxisls.com",
}));
jest.mock("../../src/services/platform/notifications.service", () => ({
  capableUserIds: async () => [],
  mergeAlertRepeats: async () => ({ merged: 0, removed: 0 }),
}));

const alerts = require("../../src/services/platform/monitoring-alerts.service");

const canary = require("../../src/services/platform/comms-call-canary.service");

const MIN = 60_000;
const server = (over = {}) => ({ configured: () => true, answering: async () => true, ...over });
/** The minute watch, run every minute for `minutes`. */
async function everyMinute(minutes, room) {
  const sent = [];
  for (let i = 0; i < minutes; i += 1) {
    const step = await alerts.groupServerAlert(room);
    if (step) sent.push([i, step]);
    mockStore.now += MIN;
  }
  return sent;
}

beforeEach(() => {
  mockStore.rows.clear();
  mockStore.now = Date.parse("2026-12-30T09:00:00Z");
  jest.spyOn(Date, "now").mockImplementation(() => mockStore.now);
  mockRaise.mockReset().mockResolvedValue({ delivered: true });
});
afterEach(() => jest.restoreAllMocks());

describe("the watch", () => {
  test("down: told once, at three minutes, and says one-to-one calls still work; then the All Clear", async () => {
    expect(await everyMinute(6, server({ answering: async () => false }))).toEqual([[3, "urgent"]]);
    expect(mockRaise).toHaveBeenCalledTimes(1);
    expect(mockRaise.mock.calls[0][0]).toMatchObject({ severity: "page", subject: "The group call server is not answering" });
    expect(mockRaise.mock.calls[0][0].detail).toMatch(/One-to-one calls still work/);
    expect(await everyMinute(1, server())).toEqual([[0, "clear"]]);
  });

  test("a crash it recovers from by itself tells nobody", async () => {
    await everyMinute(2, server({ answering: async () => false }));
    expect(await everyMinute(3, server())).toEqual([]);
    expect(mockRaise).not.toHaveBeenCalled();
  });

  test("none installed: nothing is asked and nothing is said", async () => {
    const answering = jest.fn();
    expect(await everyMinute(5, server({ configured: () => false, answering }))).toEqual([]);
    expect(answering).not.toHaveBeenCalled();
    expect(mockStore.rows.size).toBe(0);
  });
});

describe("the daily check", () => {
  const rooms = (over = {}) => ({
    makeRoom: jest.fn(async () => {}), rooms: jest.fn(async () => [{ people: 0 }]), closeRoom: jest.fn(async () => true), ...over,
  });

  test("makes a room, sees it, and closes the same one", async () => {
    const room = rooms();
    expect(await canary.groupServerCheck(room)).toMatchObject({ ok: true });
    const { callId } = room.makeRoom.mock.calls[0][0];
    expect(callId).toMatch(/^canary-/);
    expect(room.closeRoom).toHaveBeenCalledWith(callId);
  });

  test("a room that is not listed fails, and is closed all the same", async () => {
    const room = rooms({ rooms: jest.fn(async () => []) });
    expect(await canary.groupServerCheck(room)).toMatchObject({ ok: false });
    expect(room.closeRoom).toHaveBeenCalled();
  });

  const run = (group) => canary.run({
    job: { timestamp: mockStore.now, opts: {} }, now: mockStore.now, group,
    platform: { query: async (sql) => ({ rows: /INSERT/.test(sql) ? [{ run_id: "c1" }] : [] }) },
    redis: { call: async () => ["x", 1] },
    getQueue: () => ({ getRepeatableJobs: async () => [{ pattern: "0 10 * * *", next: Date.UTC(2026, 11, 31, 9) }] }),
    providers: async () => [], relay: async () => ({ ok: true }), listTenants: async () => [], raise: async () => {},
  });

  test("the console gets the line only where a call server is installed, red when it fails", async () => {
    expect((await run(undefined)).checks.map((c) => c.key)).not.toContain("group");
    const bad = (await run(async () => { throw new Error("Group calls are not available right now."); })).checks;
    expect(bad.find((c) => c.key === "group")).toMatchObject({ label: "Group call server", ok: false });
  });
});
