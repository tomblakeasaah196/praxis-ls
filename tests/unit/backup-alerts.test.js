/**
 * The backup alerts keep their state and end in an All Clear
 * (src/services/platform/backup-alerts.service.js).
 *
 * The state is platform.monitor_alert. It is faked here by a small in-memory
 * store that answers the handful of statements `track` makes, so what is tested
 * is the real decision and the real sending code. A "restart" is a module
 * reload against the same store: the in-memory state of the old process is gone
 * and only the database is left.
 */
"use strict";

jest.mock("../../src/config/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

// The database: one table, answered by the statements monitoring-alerts writes.
const mockStore = { rows: new Map(), now: Date.parse("2026-12-04T00:00:00Z") };
const mockIso = () => new Date(mockStore.now).toISOString();
const mockQuery = async (sql, params) => {
  const s = String(sql).replace(/\s+/g, " ");
  if (/WHERE alert_key LIKE/.test(s)) {
    const prefix = params[0].replace(/%$/, "").replace(/\\(.)/g, "$1");
    return {
      rows: [...mockStore.rows.values()].filter((r) => r.alert_key.startsWith(prefix) && !r.cleared_at && !r.one_shot).map((r) => ({ ...r })),
    };
  }
  if (/^SELECT \* FROM platform\.monitor_alert WHERE alert_key/.test(s)) {
    const r = mockStore.rows.get(params[0]);
    return { rows: r ? [{ ...r }] : [] };
  }
  if (/^INSERT INTO platform\.monitor_alert/.test(s)) {
    // track() opens a row (sends = 0) before its first send, and only ever
    // reopens a CLEARED one: ON CONFLICT ... WHERE cleared_at IS NOT NULL.
    const [alert_key, kind, title, detail] = params;
    const had = mockStore.rows.get(alert_key);
    if (had && !had.cleared_at) return { rows: [] };
    const row = { alert_key, kind, title, detail, one_shot: false, first_at: mockIso(), last_sent_at: null, sends: 0, cleared_at: null };
    mockStore.rows.set(alert_key, row);
    return { rows: [{ ...row }] };
  }
  if (/SET title = \$2, detail = \$3, last_sent_at = now\(\), sends = sends \+ 1/.test(s)) {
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

// Where the email goes: the one place that knows the recipients and the mail brake.
const mockRaise = jest.fn();
jest.mock("../../src/services/platform/alert-routing.service", () => ({
  raise: (...a) => mockRaise(...a),
  consoleUrl: () => "https://admin.praxisls.com",
}));
jest.mock("../../src/services/platform/notifications.service", () => ({
  capableUserIds: async () => [],
  mergeAlertRepeats: async () => ({ merged: 0, removed: 0 }),
}));

const mockOverview = jest.fn();
jest.mock("../../src/services/platform/backup-overview.service", () => {
  const real = jest.requireActual("../../src/services/platform/backup-overview.service");
  return { ...real, overview: (...a) => mockOverview(...a) };
});
jest.mock("../../src/services/platform/backup.service", () => ({
  backupStatus: async () => ({ rpo_hours: 26, tenants: [] }),
}));

const MIN = 60_000;
const HOUR = 60 * MIN;

/** A fresh process: modules reloaded, the database left as it is. */
function restart() {
  jest.resetModules();
  return require("../../src/services/platform/backup-alerts.service");
}

const stale = (h) => ({
  event: "backup.stale",
  subject: `No backup has been made for ${h} hours`,
  detail: { last_good_set: "20261203T2000Z", finished_at: "2026-12-03T20:39:00Z" },
});
const GOOD = { set_id: "20261204T0700Z", finished_at: "2026-12-04T10:39:00Z" };
const DAY = 24 * HOUR;
const later = (ms) => {
  mockStore.now += ms;
};
const sentSteps = () => mockRaise.mock.calls.map(([a]) => a.tone);
/** The rows people were told about: a held or undelivered problem has sends = 0. */
const told = () => [...mockStore.rows.values()].filter((r) => r.sends > 0);

beforeEach(() => {
  mockStore.rows.clear();
  mockStore.now = Date.parse("2026-12-04T00:00:00Z");
  jest.spyOn(Date, "now").mockImplementation(() => mockStore.now);
  mockRaise.mockReset();
  mockRaise.mockResolvedValue({ delivered: true });
  mockOverview.mockReset();
});
afterEach(() => jest.restoreAllMocks());

describe("a stored condition: told once, reminded once a day, ended by an All Clear (owner, 8 Dec 2026)", () => {
  test("it starts with one urgent email that names the event and opens the Backups screen", async () => {
    const alerts = restart();
    await alerts.sweep([stale(9)]);
    expect(mockRaise).toHaveBeenCalledTimes(1);
    const a = mockRaise.mock.calls[0][0];
    expect(a).toMatchObject({ event: "backup.stale", tone: "urgent", severity: "page", subject: "No backup has been made for 9 hours" });
    expect(a.action).toEqual({ label: "Open Backups", url: "https://admin.praxisls.com/#/ops/backups" });
    expect(a.detail).toMatch(/Last Good Set: 20261203T2000Z/);
    expect([...mockStore.rows.values()]).toHaveLength(1);
  });

  test("a sweep every 30 minutes for two days: one urgent, then one reminder a day", async () => {
    const alerts = restart();
    await alerts.sweep([stale(9)]);
    for (let i = 1; i <= 96; i += 1) {
      later(30 * MIN);
      await alerts.sweep([stale(9 + Math.floor(i / 2))]);
    }
    // t=0 urgent, t=24h still, t=48h still: 3 emails in two days, not 49.
    expect(sentSteps()).toEqual(["urgent", "still", "still"]);
    const row = [...mockStore.rows.values()][0];
    expect(row.sends).toBe(3);
    // Numbers are not part of the identity: one row for "9 hours" and "57 hours".
    expect(mockStore.rows.size).toBe(1);
    expect(row.title).toBe("No backup has been made for 57 hours");
  });

  test("it ends with one All Clear that names the set that fixed it and how long it lasted", async () => {
    const alerts = restart();
    await alerts.sweep([stale(9)]);
    later(14 * HOUR);
    await alerts.sweep([], { context: { fixedBy: GOOD } });
    expect(sentSteps()).toEqual(["urgent", "clear"]);
    const c = mockRaise.mock.calls[1][0];
    expect(c).toMatchObject({ event: "backup.stale", severity: "notify", headline: "Backups are being made again" });
    expect(c.detail).toMatch(/Backup 20261204T0700Z, made at 04\/12\/2026, 11:39 Lagos time, fixed this\./);
    expect(c.detail).toMatch(/It lasted 14 hours\./);
    expect(c.detail).toMatch(/Started: 04\/12\/2026, 0[01]:00 Lagos time/);
    // And nothing more, however many sweeps follow.
    for (let i = 0; i < 4; i += 1) {
      later(30 * MIN);
      await alerts.sweep([], { context: { fixedBy: GOOD } });
    }
    expect(mockRaise).toHaveBeenCalledTimes(2);
    expect([...mockStore.rows.values()][0].cleared_at).not.toBeNull();
  });

  test("cleared and then back again is a new urgent email", async () => {
    const alerts = restart();
    await alerts.sweep([stale(9)]);
    later(HOUR);
    await alerts.sweep([]);
    later(HOUR);
    await alerts.sweep([stale(9)]);
    expect(sentSteps()).toEqual(["urgent", "clear", "urgent"]);
  });

  test("quiet problems are never emailed and never kept", async () => {
    const alerts = restart();
    await alerts.sweep([{ event: "backup.failed", quiet: true, subject: "Backups cannot run until the encryption key is entered" }]);
    expect(mockRaise).not.toHaveBeenCalled();
    expect(mockStore.rows.size).toBe(0);
  });

  test("two different problems are two conditions, each with its own All Clear", async () => {
    const alerts = restart();
    const ops = { event: "backup.stale", subject: "The ops server has not collected backups for 4 hours", detail: null };
    await alerts.sweep([stale(9), ops]);
    later(30 * MIN);
    await alerts.sweep([ops]);
    expect(mockRaise.mock.calls.map(([a]) => [a.tone, a.headline || a.subject])).toEqual([
      ["urgent", "No backup has been made for 9 hours"],
      ["urgent", "The ops server has not collected backups for 4 hours"],
      ["clear", "Backups are being made again"],
    ]);
  });
});

describe("a failing restore test reminds once a day (owner's decision, 7 Dec 2026)", () => {
  const failedTest = {
    event: "restore.test.failed",
    subject: "The latest restore test (backup 20261206T0100Z) failed",
    detail: "pg_restore reported 1 error(s)",
  };

  test("swept every 30 minutes for two days: one urgent, then one reminder a day", async () => {
    const alerts = restart();
    await alerts.sweep([failedTest]);
    for (let i = 1; i <= 96; i += 1) {
      later(30 * MIN);
      await alerts.sweep([failedTest]);
    }
    // t=0 urgent, t=24h still, t=48h still. Not the 47 "Still happening" of an hourly repeat.
    expect(sentSteps()).toEqual(["urgent", "still", "still"]);
  });

  test("the All Clear still comes the moment a test passes", async () => {
    const alerts = restart();
    await alerts.sweep([failedTest]);
    later(30 * MIN);
    await alerts.sweep([], { context: { test: { set_id: "20261207T0100Z" } } });
    expect(sentSteps()).toEqual(["urgent", "clear"]);
    expect(mockRaise.mock.calls[1][0].detail).toMatch(/The restore test of backup 20261207T0100Z passed./);
  });

  test("every backup problem now reminds once a day, the restore test like the rest", () => {
    const alerts = restart();
    for (const e of ["restore.test.failed", "backup.stale", "backup.failed", "restore.memory"]) {
      expect(alerts.repeatFor(e)).toBe(alerts.REPEAT_MS);
    }
    expect(alerts.REPEAT_MS).toBe(DAY - 5 * MIN);
    expect(alerts.DAILY_REPEAT_MS).toBe(alerts.REPEAT_MS);
  });
});

describe("a copy that catches up by itself is never emailed (owner, 8 Dec 2026)", () => {
  const behind = { event: "backup.stale", subject: "Google Drive does not have the latest backup (20261204T0700Z)", detail: null, holdHours: 4 };

  test("behind for 3 hours, then caught up: no email, no bell, kept for the summary as fixed itself", async () => {
    const alerts = restart();
    await alerts.sweep([behind]);
    later(3 * HOUR);
    await alerts.sweep([behind]);
    later(30 * MIN);
    await alerts.sweep([], { context: { fixedBy: GOOD } });
    expect(mockRaise).not.toHaveBeenCalled();
    const row = [...mockStore.rows.values()][0];
    // sends = 0 and cleared: what monitoring.fixedThemselves() lists at 8am.
    expect(row).toMatchObject({ sends: 0, one_shot: false });
    expect(row.cleared_at).not.toBeNull();
  });

  test("still behind after its hold: one urgent email, counted from when it began", async () => {
    const alerts = restart();
    await alerts.sweep([behind]);
    for (let i = 1; i <= 8; i += 1) {
      later(30 * MIN);
      await alerts.sweep([behind]);
    }
    expect(sentSteps()).toEqual(["urgent"]);
    later(DAY);
    await alerts.sweep([], { context: { fixedBy: GOOD } });
    expect(sentSteps()).toEqual(["urgent", "clear"]);
    expect(mockRaise.mock.calls[1][0].headline).toBe("Google Drive has the latest backup again");
    // The All Clear counts from the start of the trouble, hold included.
    expect(mockRaise.mock.calls[1][0].detail).toMatch(/It lasted 28 hours./);
  });

  test("a restart in the middle of the hold neither forgets it nor tells it early", async () => {
    let alerts = restart();
    await alerts.sweep([behind]);
    later(2 * HOUR);
    alerts = restart();
    await alerts.sweep([behind]);
    expect(mockRaise).not.toHaveBeenCalled();
    later(2 * HOUR);
    alerts = restart();
    await alerts.sweep([behind]);
    expect(sentSteps()).toEqual(["urgent"]);
  });
});

describe("a restart does not forget or re-send", () => {
  test("an open alert told before the restart is not told again", async () => {
    let alerts = restart();
    await alerts.sweep([stale(9)]);
    later(10 * MIN);
    alerts = restart();
    await alerts.sweep([stale(9)]);
    later(10 * MIN);
    alerts = restart();
    await alerts.sweep([stale(9)]);
    expect(sentSteps()).toEqual(["urgent"]);
  });

  test("an alert open before a deploy still ends in its All Clear after it", async () => {
    let alerts = restart();
    await alerts.sweep([stale(9)]);
    later(3 * HOUR);
    alerts = restart();
    await alerts.sweep([], { context: { fixedBy: GOOD } });
    expect(sentSteps()).toEqual(["urgent", "clear"]);
  });

  test("the daily reminder is counted from the last email, across restarts and deploys", async () => {
    let alerts = restart();
    await alerts.sweep([stale(9)]);
    for (let h = 1; h <= 23; h += 1) {
      later(HOUR);
      alerts = restart();
      await alerts.sweep([stale(9 + h)]);
    }
    expect(sentSteps()).toEqual(["urgent"]);
    later(HOUR);
    alerts = restart();
    await alerts.sweep([stale(33)]);
    expect(sentSteps()).toEqual(["urgent", "still"]);
  });
});

describe("a send nobody received is not recorded as told", () => {
  test("it is tried again, after a pause, and the state moves only once it lands", async () => {
    const alerts = restart();
    mockRaise.mockResolvedValue({ delivered: false });
    await alerts.sweep([stale(9)]);
    // The problem is noted (it began now) but nobody was told: sends = 0.
    expect(told()).toHaveLength(0);
    // Not knocked on again straight away.
    later(2 * MIN);
    await alerts.sweep([stale(9)]);
    expect(mockRaise).toHaveBeenCalledTimes(1);
    mockRaise.mockResolvedValue({ delivered: true });
    later(10 * MIN);
    await alerts.sweep([stale(9)]);
    expect(mockRaise).toHaveBeenCalledTimes(2);
    expect(told()).toHaveLength(1);
    expect(mockRaise.mock.calls[1][0].tone).toBe("urgent");
  });
});

describe("backup.failed is a condition too", () => {
  const FAILED = { event: "backup.failed", id: "set-failed", subject: "Backup 20261204T0100Z failed", detail: "platform database: connection refused" };

  test("the cycle reports a failure at once, and the sweep that follows does not repeat it", async () => {
    const alerts = restart();
    await alerts.reportFailure({ id: "set-failed", subject: "Backup failed: the platform database could not be dumped", detail: "platform database: connection refused" });
    expect(mockRaise).toHaveBeenCalledTimes(1);
    expect(mockRaise.mock.calls[0][0]).toMatchObject({ event: "backup.failed", tone: "urgent", severity: "page" });
    later(5 * MIN);
    await alerts.sweep([FAILED]);
    expect(mockRaise).toHaveBeenCalledTimes(1);
    expect(mockStore.rows.size).toBe(1);
  });

  test("it reminds once a day while the newest set is still failed, then clears when a good set follows", async () => {
    const alerts = restart();
    await alerts.reportFailure({ id: "set-failed", subject: FAILED.subject, detail: FAILED.detail });
    later(30 * MIN);
    await alerts.sweep([FAILED]);
    later(DAY);
    await alerts.sweep([FAILED]);
    later(5 * HOUR);
    await alerts.sweep([], { context: { fixedBy: GOOD } });
    expect(sentSteps()).toEqual(["urgent", "still", "clear"]);
    const c = mockRaise.mock.calls[2][0];
    expect(c).toMatchObject({ event: "backup.failed", severity: "notify", headline: "Backups are working again" });
    expect(c.detail).toMatch(/Backup 20261204T0700Z/);
    expect(c.detail).toMatch(/It lasted 29 hours 30 minutes/);
  });

  test("a failure report the facts do not back up is closed by the next sweep", async () => {
    // Why raiseFailure and overview.problems() must share the same ids.
    const alerts = restart();
    await alerts.reportFailure({ id: "set-failed", subject: "x", detail: null });
    later(HOUR);
    await alerts.sweep([]);
    expect(sentSteps()).toEqual(["urgent", "clear"]);
  });

  test("a cloud copy that failed has its own condition and All Clear", async () => {
    const alerts = restart();
    const cloud = { event: "backup.failed", id: "cloud-copy-failed", subject: "Backup 20261204T0700Z was not copied to the cloud", detail: "no route to host" };
    await alerts.sweep([cloud]);
    later(2 * HOUR);
    await alerts.sweep([], { context: { fixedBy: GOOD } });
    expect(sentSteps()).toEqual(["urgent", "clear"]);
    expect(mockRaise.mock.calls[1][0].headline).toBe("The cloud has its backup copy again");
  });

  test("reportFailure never throws, even when the database is gone", async () => {
    const alerts = restart();
    const db = require("../../src/services/platform/db");
    jest.spyOn(db, "opsQuery").mockRejectedValue(new Error("db down"));
    await expect(alerts.reportFailure({ id: "set-failed", subject: "x", detail: null })).resolves.toBeNull();
  });
});

describe("evaluate()", () => {
  test("a problem list that could not be read closes nothing", async () => {
    const alerts = restart();
    await alerts.sweep([stale(9)]);
    later(HOUR);
    mockOverview.mockRejectedValue(new Error("platform database unreachable"));
    await alerts.evaluate();
    expect(sentSteps()).toEqual(["urgent"]);
    expect([...mockStore.rows.values()][0].cleared_at).toBeNull();
  });

  test("it reads the overview, tells the problem, and ends it with the set that fixed it", async () => {
    const alerts = restart();
    mockOverview.mockResolvedValue({ problems: [stale(14)], latest_good_set: GOOD, last_test: null });
    await alerts.evaluate();
    later(14 * HOUR);
    mockOverview.mockResolvedValue({ problems: [], latest_good_set: GOOD, last_test: null });
    await alerts.evaluate();
    expect(sentSteps()).toEqual(["urgent", "clear"]);
    expect(mockRaise.mock.calls[1][0].detail).toMatch(/20261204T0700Z/);
  });

  test("an organisation outside the backup window is a condition of its own", async () => {
    jest.resetModules();
    jest.doMock("../../src/services/platform/backup.service", () => ({
      backupStatus: jest
        .fn()
        .mockResolvedValueOnce({ rpo_hours: 26, tenants: [{ slug: "acme", stale: true, last_ok_at: null, never_backed_up: true }] })
        .mockResolvedValueOnce({ rpo_hours: 26, tenants: [{ slug: "acme", stale: false }] }),
    }));
    const alerts = require("../../src/services/platform/backup-alerts.service");
    mockOverview.mockResolvedValue({ problems: [], latest_good_set: GOOD, last_test: null });
    await alerts.evaluate();
    later(3 * HOUR);
    await alerts.evaluate();
    expect(sentSteps()).toEqual(["urgent", "clear"]);
    expect(mockRaise.mock.calls[0][0].subject).toMatch(/1 organisation\(s\) outside the 26h backup window/);
    expect(mockRaise.mock.calls[1][0].headline).toBe("Every organisation is back inside the backup window");
    jest.dontMock("../../src/services/platform/backup.service");
  });
});

describe("the words", () => {
  test("how long it lasted", () => {
    const { lasted } = restart();
    const t0 = Date.parse("2026-12-04T00:00:00Z");
    expect(lasted(t0, t0 + 20_000)).toBe("1 minute");
    expect(lasted(t0, t0 + 35 * MIN)).toBe("35 minutes");
    expect(lasted(t0, t0 + HOUR)).toBe("1 hour");
    expect(lasted(t0, t0 + 14 * HOUR + 20 * MIN)).toBe("14 hours 20 minutes");
    expect(lasted(t0, t0 + 51 * HOUR)).toBe("2 days 3 hours");
  });

  test("every problem the overview can raise has its own good news", () => {
    const { clearedTitle, keyOf } = restart();
    const { problems } = require("../../src/services/platform/backup-overview.service");
    const hoursAgo = (h) => new Date(Date.parse("2026-12-04T12:00:00Z") - h * HOUR).toISOString();
    const o = {
      key: { set: true },
      latest_good_set: { set_id: "20261203T0100Z", finished_at: hoursAgo(11) },
      settings_captured_at: hoursAgo(2),
      lost_document_chunks: { ops: 2 },
      first_set_at: hoursAgo(24 * 30),
      recent_sets: [{ set_id: "20261204T0700Z", status: "PARTIAL", warnings: ["tenant databases not backed up: acme"] }],
      cloud_copy_failures: [{ set_id: "20261204T0700Z", error: "no route to host" }],
      places: [
        { place: "main", label: "This server", configured: true },
        { place: "ops", label: "Ops server", configured: true, last_report_at: hoursAgo(5), last_good_set: null },
        { place: "cloud", label: "Cloudflare R2", configured: true, last_good_set: "20261203T0100Z", listing_error: "timeout" },
        { place: "drive", label: "Google Drive", configured: true, last_good_set: null, last_report_at: hoursAgo(1) },
      ],
      last_test: { ok: false, set_id: "20261201T0100Z", finished_at: hoursAgo(80), mismatches: [] },
    };
    const all = [
      ...problems(o, new Date("2026-12-04T12:00:00Z")),
      ...problems({ ...o, latest_good_set: null, last_test: null, recent_sets: [{ set_id: "x", status: "FAILED", error: "boom" }] }, new Date("2026-12-04T12:00:00Z")),
      ...problems({ ...o, last_test: null }, new Date("2026-12-04T12:00:00Z")),
    ].filter((p) => !p.quiet);
    expect(all.length).toBeGreaterThanOrEqual(8);
    for (const p of all) {
      const good = clearedTitle({ alert_key: keyOf(p), title: p.subject });
      expect(good).not.toMatch(/^Resolved:/);
      // Good news, never the old trouble's words, and no dash punctuation.
      expect(good).not.toMatch(/[—–]|--/);
    }
  });
});

describe("overview.problems() derives the failure conditions from the facts", () => {
  const { problems } = jest.requireActual("../../src/services/platform/backup-overview.service");
  const now = new Date("2026-12-04T12:00:00Z");
  const base = (over = {}) => ({
    key: { set: true },
    latest_good_set: { set_id: "20261204T0700Z", finished_at: "2026-12-04T10:39:00Z" },
    settings_captured_at: "2026-12-04T01:00:00Z",
    lost_document_chunks: {},
    first_set_at: "2026-11-01T00:00:00Z",
    places: [{ place: "main", label: "This server", configured: true }],
    last_test: { ok: true, set_id: "20261201T0100Z", finished_at: "2026-12-02T00:00:00Z" },
    recent_sets: [],
    ...over,
  });

  test("a failed newest set is backup.failed, with its reason", () => {
    const p = problems(base({ recent_sets: [{ set_id: "20261204T1300Z", status: "FAILED", error: "disk nearly full" }] }), now);
    expect(p).toEqual([{ event: "backup.failed", id: "set-failed", subject: "Backup 20261204T1300Z failed", detail: "disk nearly full" }]);
  });

  test("an incomplete newest set says so, with its warnings", () => {
    const p = problems(base({ recent_sets: [{ set_id: "20261204T1300Z", status: "PARTIAL", warnings: ["tenant databases not backed up: acme"] }] }), now);
    expect(p[0]).toMatchObject({ event: "backup.failed", id: "set-failed", subject: "Backup 20261204T1300Z is incomplete" });
    expect(p[0].detail).toMatch(/acme/);
  });

  test("a set still being made is not judged, and a good newest set ends the failure", () => {
    expect(problems(base({ recent_sets: [{ set_id: "b", status: "RUNNING" }, { set_id: "a", status: "OK" }] }), now)).toEqual([]);
    const running = problems(base({ recent_sets: [{ set_id: "b", status: "RUNNING" }, { set_id: "a", status: "FAILED", error: "x" }] }), now);
    expect(running).toHaveLength(1);
    expect(problems(base({ recent_sets: [{ set_id: "c", status: "OK" }, { set_id: "a", status: "FAILED", error: "x" }] }), now)).toEqual([]);
  });

  test("a set the cloud refused is its own condition", () => {
    const p = problems(base({ cloud_copy_failures: [{ set_id: "20261204T0700Z", error: "no route to host" }] }), now);
    expect(p).toEqual([
      { event: "backup.failed", id: "cloud-copy-failed", subject: "Backup 20261204T0700Z was not copied to the cloud", detail: "no route to host" },
    ]);
  });

  test("a company that will outgrow the restore memory is named before the test meets it (owner, 8 Dec 2026)", () => {
    const p = problems(
      base({
        company_names: { smartls: "Smart Logistics & Services Ltd" },
        restore_memory_over: [{ database: "smartls", table: "public.ai_chunk", index: "ai_chunk_embedding_idx", need_mb: 5000, cap_mb: 4096 }],
      }),
      now,
    );
    expect(p).toEqual([
      {
        event: "restore.memory",
        id: "over-cap:smartls",
        subject: "Smart Logistics & Services Ltd needs more restore memory than the ops server gives",
        detail: {
          company: "Smart Logistics & Services Ltd",
          database: "smartls",
          table: "public.ai_chunk",
          index: "ai_chunk_embedding_idx",
          needs: "5 GB to rebuild this index",
          cap: "4 GB, so the live copy beside it is never starved",
        },
      },
    ]);
  });

  test("a failed restore test names the company, the table and the cause", () => {
    const t = {
      ok: false,
      set_id: "20261206T0100Z",
      finished_at: "2026-12-04T11:00:00Z",
      error: "pg_restore reported 1 error(s). First: database smartls, table public.ai_chunk: memory required is 65 MB, maintenance_work_mem is 64 MB",
      mismatches: [],
      detail: {
        restore_errors: [{ database: "smartls", table: "public.ai_chunk", error: "memory required is 65 MB, maintenance_work_mem is 64 MB" }],
        memory: ["smartls: 512 MB, sized from the backup"],
      },
    };
    const p = problems(base({ last_test: t, company_names: { smartls: "Smart Logistics & Services Ltd" } }), now);
    const failed = p.find((x) => x.event === "restore.test.failed");
    expect(failed.detail).toMatchObject({
      company: "Smart Logistics & Services Ltd",
      database: "smartls",
      table: "public.ai_chunk",
      cause: "memory required is 65 MB, maintenance_work_mem is 64 MB",
      memory: ["smartls: 512 MB, sized from the backup"],
    });
  });

  test("a row count that came back wrong names its table too; the platform database is said as such", () => {
    const { testFailure, companyOf } = jest.requireActual("../../src/services/platform/backup-overview.service");
    const f = testFailure({ ok: false, error: "1 table(s) came back with a different row count", mismatches: [{ database: "platform", table: "public.tenant", expected: 3, got: 2 }], detail: {} });
    expect(f).toMatchObject({ company: "The platform database", database: "platform", table: "public.tenant", cause: "1 table(s) came back with a different row count" });
    expect(companyOf("acme", {})).toBe("acme");
  });
});
