/**
 * Google Drive, the third copy of the backups (ops-server/backup-agent/agent.js).
 *
 * On 4 Dec 2026 Drive's Google account was full and refused every upload for
 * hours while the agent reported only "drive: 3" (a count), because the last
 * line of rclone's output, which it kept, was rclone failing to save its
 * refreshed token into the read-only secret. These pin the two fixes: the
 * alert says what Drive answered, in plain words, and rclone works on a
 * private copy of its settings that it may write.
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-agent-drive-"));
process.env.DATA_DIR = path.join(dir, "data");
process.env.STATE_DIR = path.join(dir, "state");
process.env.RCLONE_CONFIG = path.join(dir, "secrets", "rclone.conf");
process.env.MAIL_FILE = path.join(dir, "no-mail.env");

const agent = require("../../ops-server/backup-agent/agent.js");

const SEED = "[gdrive]\ntype = drive\ntoken = {\"access_token\":\"seeded\"}\n";

describe("rclone's settings: a private copy it may write", () => {
  beforeAll(() => {
    fs.mkdirSync(path.dirname(process.env.RCLONE_CONFIG), { recursive: true });
    fs.writeFileSync(process.env.RCLONE_CONFIG, SEED);
  });

  test("seeded from the secret on the first run, under the state folder", async () => {
    expect(agent.CFG.rcloneConf).toBe(path.join(process.env.STATE_DIR, "rclone", "rclone.conf"));
    expect(await agent.ensureRcloneConf()).toBe(true);
    expect(fs.readFileSync(agent.CFG.rcloneConf, "utf8")).toBe(SEED);
    if (process.platform !== "win32") {
      expect(fs.statSync(agent.CFG.rcloneConf).mode & 0o777).toBe(0o600);
      expect(fs.statSync(path.dirname(agent.CFG.rcloneConf)).mode & 0o777).toBe(0o700);
    }
  });

  test("a token rclone refreshed survives the next run", async () => {
    const refreshed = SEED.replace("seeded", "refreshed-by-rclone");
    fs.writeFileSync(agent.CFG.rcloneConf, refreshed);
    await agent.ensureRcloneConf();
    expect(fs.readFileSync(agent.CFG.rcloneConf, "utf8")).toBe(refreshed);
  });

  test("a new secret (a new Drive sign-in) is taken up", async () => {
    const signedInAgain = SEED.replace("seeded", "new-sign-in");
    fs.writeFileSync(process.env.RCLONE_CONFIG, signedInAgain);
    await agent.ensureRcloneConf();
    expect(fs.readFileSync(agent.CFG.rcloneConf, "utf8")).toBe(signedInAgain);
  });
});

describe("what Drive answered", () => {
  const full = [
    "2026/12/04 12:18:39 ERROR : daily/20261204T1039Z/tenants/acme.dump.age: Failed to copy: googleapi: Error 403: The user's Drive storage quota has been exceeded., storageQuotaExceeded",
    "2026/12/04 12:18:47 ERROR : Attempt 3/3 failed with 6 errors and: googleapi: Error 403: The user's Drive storage quota has been exceeded., storageQuotaExceeded",
    "2026/12/04 12:18:47 ERROR : Failed to save config after 10 tries: failed to create temp file for new config: open /secrets/rclone.conf2329880496: read-only file system",
  ].join("\n");

  test("the refusal, never rclone's own notice about its settings", () => {
    const answer = agent.driveAnswer(full);
    expect(answer).toBe("googleapi: Error 403: The user's Drive storage quota has been exceeded., storageQuotaExceeded");
    expect(agent.isDriveFull(answer)).toBe(true);
    expect(agent.isDriveFull("googleapi: Error 401: Invalid Credentials")).toBe(false);
  });

  test("rclone about, in its own words", () => {
    const about = agent.parseAbout("Total:   15 GiB\nUsed:    99.234 GiB\nFree:    off\nTrashed: 12.067 GiB\nOther:   102.570 MiB\n");
    expect(about).toEqual({ total: "15 GiB", used: "99.234 GiB", free: "off", trashed: "12.067 GiB" });
  });

  test("a full Drive says so, with its space; another refusal quotes Drive", () => {
    const since = "2026-12-04T10:43:00Z";
    const a = agent.driveAlert({ uploadError: agent.driveAnswer(full), full: true, about: { total: "15 GiB", used: "99.234 GiB", free: "off", trashed: "12.067 GiB" } }, since);
    expect(a.subject).toBe("Google Drive is full: backups are not reaching it");
    expect(a.facts).toEqual(expect.arrayContaining([["Space", "99.234 GiB used of 15 GiB, free: off, 12.067 GiB in the trash"]]));
    expect(a.facts[0][1]).toMatch(/storage quota has been exceeded/);
    const b = agent.driveAlert({ uploadError: "googleapi: Error 401: Invalid Credentials", full: false }, since);
    expect(b.subject).toBe("Backups are not reaching Google Drive");
    expect(b.facts[0]).toEqual(["Drive Answered", "googleapi: Error 401: Invalid Credentials"]);
    for (const x of [a, b]) expect(JSON.stringify(x)).not.toMatch(/—/);
  });
});

describe("the alert: at once, every 6 hours while it lasts, then an All Clear", () => {
  test("the state it keeps", async () => {
    const state = {};
    const t0 = new Date("2026-12-04T12:00:00Z");
    const failing = { configured: true, uploadError: "googleapi: Error 403: storageQuotaExceeded", full: true, about: null };
    // No mail settings here, so nothing is sent: the times are not marked sent
    // either, and the failing-since time is kept for when mail works again.
    await agent.mailAboutDrive(state, failing, t0);
    expect(state.drive_failing_since).toBe(t0.toISOString());
    expect(state.drive_mailed_at).toBeFalsy();
    // Recovery clears it.
    await agent.mailAboutDrive(state, { configured: true, uploadError: null }, new Date(t0.getTime() + 3_600_000));
    expect(state.drive_failing_since).toBeNull();
    // Not set up: nothing changes.
    const quiet = { drive_failing_since: "x" };
    await agent.mailAboutDrive(quiet, { configured: false });
    expect(quiet.drive_failing_since).toBe("x");
  });
});

describe("when Drive takes uploads again, the next cycle catches up on its own", () => {
  test("every cycle copies the whole sets and documents folders: copy, never sync, no age filter", () => {
    const calls = agent.driveCopyArgs("/data", "gdrive:Praxis LS backups");
    expect(calls.map((a) => [a[0], a[1].split(path.sep).join("/"), a[2]])).toEqual([
      ["copy", "/data/sets", "gdrive:Praxis LS backups/sets"],
      ["copy", "/data/documents", "gdrive:Praxis LS backups/documents"],
    ]);
    for (const args of calls) {
      expect(args).not.toContain("sync");
      expect(args.join(" ")).not.toMatch(/--(max|min)-age|--max-transfer|--files-from|--include|--delete/);
    }
  });
});

describe("Drive alerts: one email, one reminder a day, one All Clear (owner, 8 Dec 2026)", () => {
  const mail = require("../../ops-server/backup-agent/mail.js");
  const t0 = Date.parse("2026-12-05T08:00:00Z");
  const at = (h) => new Date(t0 + h * 3_600_000);
  let sent;
  let real;
  beforeEach(() => {
    sent = [];
    real = mail.send;
    // Count what the agent would send, without a mail server: notify goes
    // through mail.send, which is replaced here.
    mail.send = async (_file, brake, message) => {
      sent.push(message.subject);
      return { sent: true, brake };
    };
  });
  afterEach(() => {
    mail.send = real;
  });

  test("a full Drive is told at once, then once a day, then an All Clear once", async () => {
    const full = { configured: true, uploadError: "googleapi: Error 403: storageQuotaExceeded", full: true };
    const state = {};
    for (const h of [0, 1, 6, 12, 23]) await agent.mailAboutDrive(state, full, at(h));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/^\[Praxis LS\] Urgent: Google Drive is full: backups are not reaching it/);
    await agent.mailAboutDrive(state, full, at(24));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatch(/^\[Praxis LS\] Still happening: Google Drive is full/);
    await agent.mailAboutDrive(state, { configured: true, uploadError: null }, at(25));
    await agent.mailAboutDrive(state, { configured: true, uploadError: null }, at(26));
    expect(sent).toHaveLength(3);
    expect(sent[2]).toMatch(/All clear: Backups are reaching Google Drive again/);
    expect(state.recovered || []).toHaveLength(0);
  });

  test("any other refusal waits 6 hours, then is told once a day", async () => {
    const other = { configured: true, uploadError: "googleapi: Error 401: Invalid Credentials", full: false };
    const state = {};
    for (const h of [0, 1, 3, 5]) await agent.mailAboutDrive(state, other, at(h));
    expect(sent).toHaveLength(0);
    for (const h of [6, 11, 12, 18, 29]) await agent.mailAboutDrive(state, other, at(h));
    expect(sent).toHaveLength(1);
    await agent.mailAboutDrive(state, other, at(30));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatch(/Still happening/);
  });

  test("a refusal Drive got over by itself is not emailed: it goes to the morning summary", async () => {
    const other = { configured: true, uploadError: "googleapi: Error 500: backendError", full: false };
    const state = {};
    await agent.mailAboutDrive(state, other, at(0));
    await agent.mailAboutDrive(state, other, at(2));
    await agent.mailAboutDrive(state, { configured: true, uploadError: null }, at(3));
    expect(sent).toHaveLength(0);
    expect(state.recovered).toEqual([
      { what: "Google Drive refused uploads, then took them again", from: at(0).toISOString(), to: at(3).toISOString() },
    ]);
    expect(state.drive_failing_since).toBeNull();
  });

  test("the reminder spacing is a day less five minutes, so a daily cycle never slips a day", () => {
    expect(agent.DAILY_MS).toBe(24 * 3_600_000 - 5 * 60_000);
    expect(agent.DRIVE_HOLD_MS).toBe(6 * 3_600_000);
  });
});
