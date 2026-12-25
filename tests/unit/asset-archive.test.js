/**
 * Faults c3c11a11 and 2d6b9bfd (16/12/2026, came back): a tab opened before a
 * deploy, still running the old app, asks for a screen file the deploy
 * removed. The app-side cure (#881) cannot reach that tab, because the tab is
 * running code from before it. So the SERVER keeps each version's screen files
 * for a week and answers the old names (src/shared/http/asset-archive.js).
 *
 * The first test is the one that fails on main: there, an earlier version's
 * file is a 404 and the tab shows "This screen couldn't be displayed".
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");
const request = require("supertest");

const { isBuildFile, sendMissingBuildFile } = require("../../src/shared/http/spa-cache");
const { archiveBuildAssets, sendArchivedAsset, keepsVersion, KEEP_MS, KEEP_SITE_MS } = require("../../src/shared/http/asset-archive");

let root;
let dist;
let archive;

function writeBuild(files) {
  fs.rmSync(path.join(dist, "assets"), { recursive: true, force: true });
  fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dist, "assets", name), body);
}

/** The client-app mount as server.js builds it. */
function appFor() {
  const app = express();
  app.use(express.static(dist, { index: false, maxAge: "1h" }));
  app.get("*", (req, res) => {
    if (isBuildFile(req.path)) return sendArchivedAsset(archive, req, res, () => sendMissingBuildFile(res));
    return res.sendFile(path.join(dist, "index.html"));
  });
  return app;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "asset-archive-"));
  dist = path.join(root, "dist");
  archive = path.join(root, "data", "build-archive", "client-assets");
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, "index.html"), "<html></html>");
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("a tab opened before a deploy", () => {
  it("still opens its screen: the earlier version's file is served, not refused", async () => {
    // Yesterday's version boots and keeps its files.
    writeBuild({ "index-C-zeiH6-.js": "export const old = 1;" });
    await archiveBuildAssets({ distAssets: path.join(dist, "assets"), archiveDir: archive });

    // Today's deploy replaces them.
    writeBuild({ "index-NEWHASH1.js": "export const fresh = 1;" });
    await archiveBuildAssets({ distAssets: path.join(dist, "assets"), archiveDir: archive });

    const res = await request(appFor()).get("/assets/index-C-zeiH6-.js");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/javascript/);
    expect(res.text).toBe("export const old = 1;");
  });

  it("the current version's files are still served from the build itself", async () => {
    writeBuild({ "index-NEWHASH1.js": "export const fresh = 1;" });
    const res = await request(appFor()).get("/assets/index-NEWHASH1.js");
    expect(res.status).toBe(200);
    expect(res.text).toBe("export const fresh = 1;");
  });

  it("a file no version kept is still the honest 404, never the shell", async () => {
    writeBuild({ "index-NEWHASH1.js": "x" });
    await archiveBuildAssets({ distAssets: path.join(dist, "assets"), archiveDir: archive });
    const res = await request(appFor()).get("/assets/index-NEVERWAS.js");
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("nothing outside the archive can be asked for", async () => {
    fs.mkdirSync(archive, { recursive: true });
    fs.writeFileSync(path.join(root, "data", "build-archive", "secret.js"), "no");
    const app = appFor();
    for (const url of ["/assets/..%2Fsecret.js", "/assets/../secret.js", "/assets/.hidden.js"]) {
      const res = await request(app).get(url);
      expect(res.status).toBe(404);
    }
  });
});

describe("archiveBuildAssets", () => {
  it("keeps a file a week after its last version ran, then removes it", async () => {
    const t0 = Date.parse("2026-12-16T08:00:00Z");
    writeBuild({ "old-AAAA.js": "a" });
    await archiveBuildAssets({ distAssets: path.join(dist, "assets"), archiveDir: archive, now: t0 });

    writeBuild({ "new-BBBB.js": "b" });
    const sixDays = await archiveBuildAssets({ distAssets: path.join(dist, "assets"), archiveDir: archive, now: t0 + KEEP_MS - 60_000 });
    expect(sixDays.removed).toBe(0);
    expect(fs.existsSync(path.join(archive, "old-AAAA.js"))).toBe(true);

    const pastAWeek = await archiveBuildAssets({ distAssets: path.join(dist, "assets"), archiveDir: archive, now: t0 + KEEP_MS + 60_000 });
    expect(pastAWeek.removed).toBe(1);
    expect(fs.existsSync(path.join(archive, "old-AAAA.js"))).toBe(false);
    // The running version's own files are never removed, however old the copy.
    expect(fs.existsSync(path.join(archive, "new-BBBB.js"))).toBe(true);
  });

  it("keeps the website's a month, and says which versions it holds (67e8c4d4)", async () => {
    const DAY = 24 * 60 * 60_000;
    const [old, next] = ["a".repeat(40), "b".repeat(40)];
    const t0 = Date.parse("2026-12-24T18:17:00Z");
    const boot = (release, now) => archiveBuildAssets({ distAssets: path.join(dist, "assets"), archiveDir: archive, keepMs: KEEP_SITE_MS, release, now });
    writeBuild({ "old-AAAA.js": "a" });
    await boot(old, t0);

    writeBuild({ "new-BBBB.js": "b" });
    await boot(next, t0 + 29 * DAY);
    expect(fs.existsSync(path.join(archive, "old-AAAA.js"))).toBe(true);
    expect([old, next].map((v) => keepsVersion(archive, v))).toEqual([true, true]);

    // Its files and its name go together.
    await boot(next, t0 + 31 * DAY);
    expect(fs.existsSync(path.join(archive, "old-AAAA.js"))).toBe(false);
    expect([old, next].map((v) => keepsVersion(archive, v))).toEqual([false, true]);
  });

  it("a name that is not a version's is held by nobody, and writes nothing", async () => {
    writeBuild({ "index-AAAA.js": "a" });
    for (const release of ["", "unknown", "../../etc/passwd"]) {
      await archiveBuildAssets({ distAssets: path.join(dist, "assets"), archiveDir: archive, release });
      expect(keepsVersion(archive, release)).toBe(false);
    }
    expect(fs.readdirSync(archive)).toEqual(["index-AAAA.js"]);
  });

  it("copies a file once, and a second process booting the same version changes nothing", async () => {
    writeBuild({ "index-AAAA.js": "a", "index-AAAA.css": "b" });
    const first = await archiveBuildAssets({ distAssets: path.join(dist, "assets"), archiveDir: archive });
    const second = await archiveBuildAssets({ distAssets: path.join(dist, "assets"), archiveDir: archive });
    expect(first).toMatchObject({ current: 2, copied: 2 });
    expect(second).toMatchObject({ current: 2, copied: 0, removed: 0 });
    expect(fs.readdirSync(archive).sort()).toEqual(["index-AAAA.css", "index-AAAA.js"]);
  });
});
