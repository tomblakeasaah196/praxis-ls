/**
 * What Google Drive keeps of the backups (owner, 4 Dec 2026): every set of the
 * last 30 days, plus one set a month for 12 months. Drive only, inside the
 * backup folder only: the same Google account holds the owner's own files.
 * ops-server/backup-agent/agent.js driveRetentionPlan, drivePath,
 * setsDriveDoesNotKeep; the morning summary's Google Drive section.
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-drive-retention-"));
process.env.DATA_DIR = path.join(dir, "data");
process.env.STATE_DIR = path.join(dir, "state");
process.env.MAIL_FILE = path.join(dir, "no-mail.env");

const agent = require("../../ops-server/backup-agent/agent.js");

const NOW = new Date("2026-12-05T10:00:00Z");
const ids = (list) => list.map((s) => s.id).sort();

describe("the plan: 30 days whole, then one a month for 12 months", () => {
  const sets = [
    // The last 30 days: every one, whatever its tier.
    { id: "20261205T0700Z", tier: "daily" },
    { id: "20261204T1300Z", tier: "6h" },
    { id: "20261201T0100Z", tier: "monthly" },
    { id: "20261110T0100Z", tier: "daily" },
    // Older than 30 days: only each month's pick stays.
    { id: "20261101T0100Z", tier: "monthly" },
    { id: "20261031T0100Z", tier: "daily" },
    { id: "20261020T0100Z", tier: "daily" },
    { id: "20261001T0100Z", tier: "monthly" },
    // A month with no monthly set: its first set is the pick.
    { id: "20260903T0100Z", tier: "daily" },
    { id: "20260915T0100Z", tier: "daily" },
    // January 2026 is the 12th month back: kept. December 2025 is not.
    { id: "20260101T0100Z", tier: "monthly" },
    { id: "20251201T0100Z", tier: "monthly" },
  ];

  test("what is kept and what goes", () => {
    const plan = agent.driveRetentionPlan(sets, [], { now: NOW, maxShare: 1 });
    expect(ids(plan.remove)).toEqual(["20251201T0100Z", "20260915T0100Z", "20261020T0100Z", "20261031T0100Z"]);
    expect(ids(plan.keep)).toEqual([
      "20260101T0100Z",
      "20260903T0100Z",
      "20261001T0100Z",
      "20261101T0100Z",
      "20261110T0100Z",
      "20261201T0100Z",
      "20261204T1300Z",
      "20261205T0700Z",
    ]);
    expect(plan.stopped).toBeNull();
  });

  test("a set it cannot read is kept, never removed", () => {
    const plan = agent.driveRetentionPlan([{ id: "not-a-set", tier: "daily" }, ...sets], [], { now: NOW, maxShare: 1 });
    expect(ids(plan.keep)).toContain("not-a-set");
  });

  test("document chunks stay while any kept set needs them (a restore replays every chunk up to its set)", () => {
    const chunks = ["docs-20251201T0100Z", "docs-20251201T0100Z-legacy", "docs-20261020T0100Z", "docs-20261205T0700Z", "odd-name"];
    const plan = agent.driveRetentionPlan(sets, chunks, { now: NOW, maxShare: 1 });
    expect(plan.removeChunks).toEqual([]);
  });

  test("more than half the sets in one go: it stops and removes nothing", () => {
    const old = Array.from({ length: 6 }, (_, i) => ({ id: `202510${String(10 + i)}T0100Z`, tier: "daily" }));
    const plan = agent.driveRetentionPlan([...old, { id: "20261205T0700Z", tier: "daily" }], ["docs-20251010T0100Z"], { now: NOW });
    // October 2025 is beyond the 12 months: all six would go.
    expect(plan.stopped).toMatch(/would remove 6 of the 7 sets on Drive, more than 50%/);
    expect(plan.remove).toEqual([]);
    expect(plan.removeChunks).toEqual([]);
  });

  test("Lagos months count back across a year", () => {
    expect(agent.monthsBefore("2026-12", 11)).toBe("2026-01");
    expect(agent.monthsBefore("2026-01", 1)).toBe("2025-12");
  });
});

describe("the path guard: inside the backup folder, sets and chunks only", () => {
  const original = agent.CFG.driveRemote;
  afterEach(() => {
    agent.CFG.driveRemote = original;
  });

  test("a set's files and folders, and a document chunk, under the backup folder", () => {
    agent.CFG.driveRemote = "gdrive:Praxis LS backups";
    expect(agent.drivePath("sets/daily/20261204T1039Z/platform.dump.age", "set")).toBe("gdrive:Praxis LS backups/sets/daily/20261204T1039Z/platform.dump.age");
    expect(agent.drivePath("sets/daily/20261204T1039Z/tenants/acme.dump.age", "set")).toBe("gdrive:Praxis LS backups/sets/daily/20261204T1039Z/tenants/acme.dump.age");
    expect(agent.drivePath("sets/monthly/20261203T1602Z", "set")).toBe("gdrive:Praxis LS backups/sets/monthly/20261203T1602Z");
    expect(agent.drivePath("documents/docs-20261204T1039Z-legacy.tar.age", "chunk")).toBe("gdrive:Praxis LS backups/documents/docs-20261204T1039Z-legacy.tar.age");
  });

  test("anything else is refused: the owner's own files, climbing out, odd names", () => {
    agent.CFG.driveRemote = "gdrive:Praxis LS backups";
    for (const p of [
      "",
      "Photos/holiday.jpg",
      "sets",
      "sets/daily",
      "sets/daily/../../Photos",
      "sets/daily/20261204T1039Z/../../../Photos",
      "sets/weekly/20261204T1039Z/x",
      "sets/daily/notanid/x",
      "documents/docs-20261204T1039Z.tar.age/../x",
      "documents/notes.txt",
      "/sets/daily/20261204T1039Z/x",
    ]) {
      expect(() => agent.drivePath(p, "set")).toThrow(/refusing to remove/);
    }
    expect(() => agent.drivePath("documents/docs-20261204T1039Z.tar.age", "set")).toThrow(/refusing to remove/);
    expect(() => agent.drivePath("sets/daily/20261204T1039Z/x", "chunk")).toThrow(/refusing to remove/);
  });

  test("a remote that names no folder (the account's top) refuses everything", () => {
    for (const remote of ["gdrive:", "gdrive:/", "gdrive", ""]) {
      agent.CFG.driveRemote = remote;
      expect(() => agent.drivePath("sets/daily/20261204T1039Z/x", "set")).toThrow(/names no backup folder/);
    }
  });

  test("nothing in the agent removes from Drive any other way: no sync, no purge", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../ops-server/backup-agent/agent.js"), "utf8");
    const calls = [...src.matchAll(/rclone\(\[\s*"([a-z]+)"/g)].map((m) => m[1]);
    expect(calls).not.toContain("sync");
    expect(calls).not.toContain("purge");
    expect(calls).not.toContain("delete");
    // Every deletefile and rmdir names its target through drivePath.
    for (const m of src.matchAll(/rclone\(\[\s*"(deletefile|rmdir)",\s*([^\]]+)\]/g)) {
      expect(m[2]).toMatch(/drivePath\(|^base$/);
    }
  });
});

describe("the upload does not send back what Drive retention removed", () => {
  test("held here but not kept on Drive: excluded by name; within retention: sent", () => {
    const local = [
      { id: "20261205T0700Z", tier: "daily" },
      { id: "20261001T0100Z", tier: "monthly" }, // October's pick
      { id: "20261020T0100Z", tier: "daily" }, // older than 30 days, not the pick
      { id: "20251101T0100Z", tier: "monthly" }, // beyond 12 months
      { id: "20261101T0100Z", tier: "monthly" },
    ];
    const skip = agent.setsDriveDoesNotKeep(local, [], NOW);
    expect(ids(skip)).toEqual(["20251101T0100Z", "20261020T0100Z"]);
    const [sets, documents] = agent.driveCopyArgs("/data", "gdrive:Praxis LS backups", skip);
    expect(sets).toEqual(expect.arrayContaining(["--exclude", "/daily/20261020T0100Z/**", "/monthly/20251101T0100Z/**"]));
    expect(sets.join(" ")).not.toMatch(/20261205T0700Z|20261101T0100Z|20261001T0100Z|--(max|min)-age/);
    expect(documents.join(" ")).not.toMatch(/T0100Z/);
  });
});

describe("the daily report", () => {
  test("only what the main server accepts goes in the report", () => {
    const r = agent.retentionReport({ at: "2026-12-05T00:10:00Z", kept: 8, removed: ["20261020T0100Z", "bad"], chunks_removed: ["docs-20251201T0100Z", "x"], stopped: null, errors: [] });
    expect(r).toEqual({ at: "2026-12-05T00:10:00Z", kept: 8, removed: ["20261020T0100Z"], chunks_removed: ["docs-20251201T0100Z"], stopped: null, errors: [] });
  });

  test("the morning summary says what Drive kept and removed, or why it stopped", () => {
    const monitoring = require("../../src/services/platform/monitoring-alerts.service");
    const base = { configured: true, sets_held: 8, detail: { documents_held: 9 } };
    const removed = monitoring.driveSection({ ...base, detail: { ...base.detail, retention: { at: "2026-12-05T00:10:00Z", kept: 8, removed: ["20261020T0100Z"], chunks_removed: [], stopped: null, errors: [] } } });
    expect(removed.title).toBe("Google Drive");
    expect(removed.facts).toEqual(expect.arrayContaining([["Holds", "8 backup sets, 9 document copies"]]));
    expect(removed.items).toEqual([{ tag: "Removed", tone: "neutral", text: "Backup set 20261020T0100Z" }]);
    const stopped = monitoring.driveSection({ ...base, detail: { ...base.detail, retention: { at: "2026-12-05T00:10:00Z", kept: 7, removed: [], chunks_removed: [], stopped: "it would remove 5 of the 7 sets on Drive, more than 50%", errors: [] } } });
    expect(stopped.items[0]).toMatchObject({ tag: "Stopped", tone: "bad" });
    const nothing = monitoring.driveSection({ ...base, detail: { ...base.detail, retention: { at: "2026-12-05T00:10:00Z", kept: 8, removed: [], chunks_removed: [], stopped: null, errors: [] } } });
    expect(nothing.items[0]).toMatchObject({ tag: "Kept" });
    expect(monitoring.driveSection({ configured: false })).toBeNull();
    for (const s of [removed, stopped, nothing]) expect(JSON.stringify(s)).not.toMatch(/—/);
  });
});
