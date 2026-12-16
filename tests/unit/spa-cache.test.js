/**
 * Cache headers on the built staff PWA.
 *
 * The files that decide which build a device runs — the service worker, the
 * push handler it imports, the shell — must never be answered from a cache
 * without asking us first, or a CDN in front of the app hands every phone's
 * update check the previous build for an hour and the "New version available"
 * toast never gets a build to announce.
 *
 * Exercised through a real express.static mount rather than by calling the
 * helper with a fake response: the whole point is that `setHeaders` wins over
 * the `maxAge` express.static writes itself, and only the real middleware can
 * show that ordering.
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");
const request = require("supertest");

const { setSpaCacheHeaders, REVALIDATE_ALWAYS } = require("../../src/shared/http/spa-cache");

let dir;
let app;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "spa-cache-"));
  fs.mkdirSync(path.join(dir, "assets"));
  for (const f of ["sw.js", "push-handler.js", "index.html"]) {
    fs.writeFileSync(path.join(dir, f), "x");
  }
  fs.writeFileSync(path.join(dir, "assets", "index-4e9e9954.js"), "x");
  fs.writeFileSync(path.join(dir, "workbox-4e9e9954.js"), "x");

  app = express();
  // The same options server.js mounts client/dist with.
  app.use(express.static(dir, { index: false, maxAge: "1h", setHeaders: setSpaCacheHeaders }));
});

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("setSpaCacheHeaders", () => {
  it.each(["/sw.js", "/push-handler.js", "/index.html"])(
    "%s is revalidated on every request",
    async (url) => {
      const res = await request(app).get(url);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-cache");
    },
  );

  it.each(["/assets/index-4e9e9954.js", "/workbox-4e9e9954.js"])(
    "%s — content-hashed — keeps its hour",
    async (url) => {
      const res = await request(app).get(url);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("public, max-age=3600");
    },
  );

  it("names exactly the files that decide the build", () => {
    expect([...REVALIDATE_ALWAYS].sort()).toEqual([
      "asset-list.json",
      "index.html",
      "push-handler.js",
      "sw-warm.js",
      "sw.js",
    ]);
  });
});

describe("a build file that is not there (16/12/2026)", () => {
  // The fallback used to answer an old build's script with index.html, 200
  // text/html, kept an hour at the CDN; a tab open across a deploy could then
  // not tell "stale" from "broken". Same order of handlers as server.js.
  const { isBuildFile, sendMissingBuildFile } = require("../../src/shared/http/spa-cache");
  let spa;
  beforeAll(() => {
    spa = express();
    spa.use(express.static(dir, { index: false, maxAge: "1h", setHeaders: setSpaCacheHeaders }));
    spa.get("*", (req, res) => {
      if (isBuildFile(req.path)) return sendMissingBuildFile(res);
      res.sendFile(path.join(dir, "index.html"));
    });
  });

  test("an old script is a 404 nothing keeps, not the shell", async () => {
    const res = await request(spa).get("/assets/index-0ld0ld00.js");
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toMatch(/text\/plain/);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["cloudflare-cdn-cache-control"]).toBe("no-store");
  });

  test("a file the build has is still served", async () => {
    const res = await request(spa).get("/assets/index-4e9e9954.js");
    expect(res.status).toBe(200);
  });

  test("a page route still gets the shell", async () => {
    for (const p of ["/master/clients", "/login", "/help/getting-started"]) {
      const res = await request(spa).get(p);
      expect(res.status).toBe(200);
      expect(isBuildFile(p)).toBe(false);
    }
  });

  test("scripts, styles and maps anywhere are build files", () => {
    for (const p of ["/assets/x.png", "/portal/assets/a.css", "/x.mjs", "/a.js.map"]) expect(isBuildFile(p)).toBe(true);
  });
});
