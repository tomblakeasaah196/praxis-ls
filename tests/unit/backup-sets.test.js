/**
 * Backup sets (doc/OPS_PLATFORM_PLAN.md, PR 1): documents copied once, the
 * alerts the overview raises, and the ops server's side door.
 */
"use strict";

jest.mock("../../src/services/platform/db", () => ({
  query: jest.fn(),
  opsQuery: jest.fn(),
}));
jest.mock("../../src/services/platform/backup-crypto.service", () => {
  const real = jest.requireActual("../../src/services/platform/backup-crypto.service");
  return { ...real, resolveKey: jest.fn() };
});

const db = require("../../src/services/platform/db");
const keys = require("../../src/services/platform/backup-crypto.service");
const sets = require("../../src/services/platform/backup-set.service");
const { problems } = require("../../src/services/platform/backup-overview.service");
const agent = require("../../src/services/platform/backup-agent.service");

beforeEach(() => {
  jest.clearAllMocks();
});

describe("documents are copied once", () => {
  const { pickChanged } = sets._internal;
  const f = (p, bytes, mtime) => ({ storage_path: p, bytes, mtime_ms: mtime });

  test("only new or changed documents are picked", () => {
    const known = new Map([
      ["a.pdf", { bytes: 10, mtime_ms: 1 }],
      ["b.pdf", { bytes: 20, mtime_ms: 1 }],
    ]);
    const files = [f("a.pdf", 10, 1), f("b.pdf", 21, 2), f("c.pdf", 5, 1)];
    const r = pickChanged(files, known, 1e9);
    expect(r.take.map((x) => x.storage_path)).toEqual(["b.pdf", "c.pdf"]);
    expect(r.pending).toBe(0);
  });

  test("a chunk stops at the cap and says how many wait", () => {
    const files = [f("a", 60, 1), f("b", 60, 1), f("c", 60, 1)];
    const r = pickChanged(files, new Map(), 100);
    expect(r.take.map((x) => x.storage_path)).toEqual(["a"]);
    expect(r.pending).toBe(2);
  });

  test("one document larger than the cap still goes", () => {
    const r = pickChanged([f("huge", 500, 1)], new Map(), 100);
    expect(r.take).toHaveLength(1);
  });
});

describe("what the overview calls a problem", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const hoursAgo = (h) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const base = (over = {}) => ({
    key: { set: true },
    latest_good_set: { set_id: "20261210T0700Z", finished_at: hoursAgo(4) },
    first_set_at: hoursAgo(24 * 30),
    settings_captured_at: hoursAgo(2),
    lost_document_chunks: {},
    places: [
      { place: "main", label: "This server", configured: true, last_good_set: "20261210T0700Z" },
      { place: "ops", label: "Ops server", configured: true, last_good_set: "20261210T0700Z", last_report_at: hoursAgo(0.5) },
      { place: "cloud", label: "Cloudflare R2", configured: true, last_good_set: "20261210T0700Z" },
      { place: "drive", label: "Google Drive", configured: false, last_good_set: null },
    ],
    last_test: { ok: true, set_id: "20261206T0100Z", finished_at: hoursAgo(24 * 4) },
    recent_sets: [],
    ...over,
  });

  test("a healthy picture raises nothing", () => {
    expect(problems(base(), now)).toEqual([]);
  });

  test("a late backup is urgent; a missing key is shown but not emailed", () => {
    const p = problems(base({ key: { set: false }, latest_good_set: { set_id: "20261210T0700Z", finished_at: hoursAgo(9) } }), now);
    expect(p.map((x) => [x.event, Boolean(x.quiet)])).toEqual([
      ["backup.failed", true],
      ["backup.stale", false],
    ]);
    expect(p[1].subject).toMatch(/No backup has been made for 9 hours/);
  });

  test("before anything is set up, nothing is emailed", () => {
    const p = problems(base({ key: { set: false }, latest_good_set: null }), now);
    expect(p.every((x) => x.quiet)).toBe(true);
  });

  test("settings not yet captured is shown, not emailed", () => {
    const p = problems(base({ settings_captured_at: null }), now);
    expect(p).toHaveLength(1);
    expect(p[0].quiet).toBe(true);
  });

  test("a place that lost document copies is urgent and named", () => {
    const p = problems(base({ lost_document_chunks: { ops: 2 } }), now);
    expect(p).toHaveLength(1);
    expect(p[0].quiet).toBeFalsy();
    expect(p[0].subject).toMatch(/Ops server has lost or never received 2 document copies/);
  });

  test("a place that is behind is named", () => {
    const o = base();
    o.places[2].last_good_set = "20261209T1900Z";
    const p = problems(o, now);
    expect(p).toHaveLength(1);
    expect(p[0].subject).toMatch(/Cloudflare R2 does not have the latest backup/);
  });

  test("an ops server that has gone quiet is named", () => {
    const o = base();
    o.places[1].last_report_at = hoursAgo(5);
    expect(problems(o, now)[0].subject).toMatch(/ops server has not collected backups for 5 hours/);
  });

  test("a failed or missing restore test is urgent", () => {
    expect(problems(base({ last_test: { ok: false, set_id: "s", mismatches: [] } }), now)[0].event).toBe("restore.test.failed");
    expect(problems(base({ last_test: null }), now)[0].subject).toBe("No restore test has ever run");
    // Not owed yet: the sets are newer than a week.
    expect(problems(base({ last_test: null, first_set_at: hoursAgo(48) }), now)).toEqual([]);
  });

  test("a place nobody set up is not an alert", () => {
    const o = base();
    o.places[3].configured = false;
    expect(problems(o, now)).toEqual([]);
  });
});

describe("the ops server's side door", () => {
  const TEST_IDENTITY = keys.generateIdentity().identity;

  test("only the token derived from the key gets in", async () => {
    keys.resolveKey.mockResolvedValue({ identity: TEST_IDENTITY, recipient: keys.recipientOf(TEST_IDENTITY) });
    expect((await agent.authenticate(keys.agentToken(TEST_IDENTITY))).ok).toBe(true);
    expect((await agent.authenticate("x".repeat(64))).ok).toBe(false);
    expect((await agent.authenticate("")).ok).toBe(false);
  });

  test("with no key set, nobody gets in, and it says why", async () => {
    keys.resolveKey.mockResolvedValue(null);
    expect(await agent.authenticate("anything")).toEqual({ ok: false, reason: "no_key" });
  });

  test("only files a set row names are on offer", async () => {
    db.opsQuery.mockResolvedValue({ rows: [] });
    expect(await agent.resolveFile("../../.env")).toBeNull();
    expect(await agent.resolveFile("sets/6h/20261203T0100Z/../../../.env")).toBeNull();
    expect(await agent.resolveFile("pg/acme/x.dump")).toBeNull();
    // Well formed, but no row names it.
    expect(await agent.resolveFile("sets/6h/20261203T0100Z/platform.dump.age")).toBeNull();
    expect(db.opsQuery).toHaveBeenCalledTimes(1);
  });
});

describe("the restore test demands a clean pg_restore", () => {
  const { restoreErrors } = require("../../ops-server/backup-agent/agent.js");

  test("exit 0 passes; known-harmless errors pass; anything else fails", () => {
    expect(restoreErrors({ code: 0, err: "" })).toEqual([]);
    expect(
      restoreErrors({ code: 1, err: 'pg_restore: error: could not execute query: ERROR:  schema "public" already exists\n' }),
    ).toEqual([]);
    expect(
      restoreErrors({ code: 1, err: "pg_restore: error: could not execute query: ERROR:  function f() does not exist\n" }),
    ).toHaveLength(1);
    // A failure that names nothing is still a failure.
    expect(restoreErrors({ code: 1, err: "out of memory" })).toEqual(["pg_restore exited 1"]);
  });
});

describe("a listing that failed is not a loss", () => {
  beforeEach(() => db.opsQuery.mockResolvedValue({ rows: [] }));
  const sqlOf = () => db.opsQuery.mock.calls.map((c) => c[0]).join("\n---\n");

  test("documents: null changes nothing about chunks and forgets nothing", async () => {
    await agent.syncPlace("drive", { sets: null, documents: null, error: "lsf failed" });
    expect(sqlOf()).not.toMatch(/misses/);
    expect(sqlOf()).not.toMatch(/DELETE FROM platform\.backup_document/);
    expect(sqlOf()).not.toMatch(/REMOVED/);
  });

  test("a chunk missing from a good report is counted, and lost only at the second", async () => {
    await agent.syncPlace("ops", { sets: [], documents: ["docs-20261203T0700Z"] });
    const call = db.opsQuery.mock.calls.find((c) => /misses \+ 1/.test(c[0]));
    expect(call).toBeDefined();
    expect(call[1]).toEqual(["ops", ["docs-20261203T0700Z"], agent.MISSES_BEFORE_LOST]);
    expect(agent.MISSES_BEFORE_LOST).toBe(2);
  });

  test("what could not be listed is said plainly", () => {
    expect(agent.listingError({ sets: [], documents: [] })).toBeNull();
    expect(agent.listingError({ sets: null, documents: [], error: "permission denied" })).toBe(
      "could not list its backup sets: permission denied",
    );
  });
});

describe("a place that could not be checked", () => {
  test("is named as such, not as having lost copies", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    const o = {
      key: { set: true },
      latest_good_set: { set_id: "20261210T0700Z", finished_at: new Date(now - 4 * 3_600_000).toISOString() },
      first_set_at: new Date(now - 30 * 86_400_000).toISOString(),
      settings_captured_at: now.toISOString(),
      lost_document_chunks: {},
      places: [
        { place: "drive", label: "Google Drive", configured: true, last_good_set: "20261210T0700Z", listing_error: "could not list its document copies" },
      ],
      last_test: { ok: true, set_id: "x", finished_at: now.toISOString() },
      recent_sets: [],
    };
    const p = problems(o, now);
    expect(p.map((x) => x.subject)).toEqual(["Google Drive could not be checked"]);
  });
});
