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
