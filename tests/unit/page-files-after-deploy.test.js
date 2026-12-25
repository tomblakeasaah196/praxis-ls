"use strict";
/**
 * Fault 67e8c4d4 (`/careers`, 24/12/2026 22:43), which CAME BACK.
 *
 * #1013 fixed it for a robot that skips a file we deliver. This time the file
 * was really gone: a deploy at 22:37 had replaced the website's files, and at
 * 22:43 Bing opened the careers page from the copy it had read before. Five of
 * that page's files answered 404. The staff app has kept its earlier files
 * since 16/12 (asset-archive.js); nobody had wired the website to do the same,
 * and the archive's own test builds its mount by hand, so it could not say so.
 *
 * So this one starts the REAL server, for both apps, and deploys under it.
 */
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const request = require("supertest");

const mockPersist = jest.fn();
jest.mock("../../src/shared/observability/error-store", () => ({
  ...jest.requireActual("../../src/shared/observability/error-store"),
  persist: (p) => mockPersist(p),
}));
/** The version running, which a deploy changes. */
let mockSha = "";
jest.mock("../../src/config/env", () => {
  const actual = jest.requireActual("../../src/config/env");
  return { ...actual, config: Object.defineProperty({ ...actual.config }, "BUILD_SHA", { get: () => mockSha }) };
});
/** Two hosts: a company's own website, and its workspace. */
jest.mock("../../src/services/tenant/registry.service", () => ({
  ...jest.requireActual("../../src/services/tenant/registry.service"),
  resolveByHost: async (host) => ({ slug: "acme", surface: host === "site.example.test" ? "public" : "erp" }),
}));

const OLD = "4b6bd51daf0d1ff7651a14612d7e8953b3704818";
const NEW = "65c29447b59a60c52708116acb8442545c5917aa";
const BING = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/136.0.0.0 Safari/537.36";
/** The folder public-web really builds into. */
const SITE_ASSETS = /assetsDir:\s*"([^"]+)"/.exec(fs.readFileSync(path.join(__dirname, "../../public-web/vite.config.ts"), "utf8"))[1];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let root;
let live;

/** One deploy: new files in place of the old ones, and the server started on them. */
async function deploy(sha, files) {
  for (const [app, assets] of [["public-web", SITE_ASSETS], ["client", "assets"]]) {
    const dist = path.join(root, app);
    fs.rmSync(dist, { recursive: true, force: true });
    fs.mkdirSync(path.join(dist, assets), { recursive: true });
    fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>x</title>");
    for (const f of files) fs.writeFileSync(path.join(dist, assets, f), `/* ${sha.slice(0, 7)} */`);
  }
  mockSha = sha;
  live.removeAllListeners("request");
  live.on("request", require("../../src/server").buildApp());
  await wait(300); // the files are kept in the background
}

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-deploy-"));
  live = http.createServer();
  await new Promise((r) => live.listen(0, "127.0.0.1", r));
  Object.assign(process.env, {
    PORT: String(live.address().port), // where a robot's report is checked (crawler-asset.service.js)
    CLIENT_ASSET_ARCHIVE_PATH: path.join(root, "kept", "client"),
    PUBLIC_ASSET_ARCHIVE_PATH: path.join(root, "kept", "site"),
  });
  // The two builds this server serves are this test's own.
  const resolve = path.resolve;
  jest.spyOn(path, "resolve").mockImplementation((...parts) => {
    const app = /^\.\.\/(public-web|client)\/dist$/.exec(parts[parts.length - 1]);
    return app ? path.join(root, app[1]) : resolve(...parts);
  });
  await deploy(OLD, ["message-button-CQc4LGQa.js", "inter-Dx4kXJ.woff2"]);
  await deploy(NEW, ["message-button-NEWHASH1.js"]);
}, 120_000);

afterAll(async () => {
  jest.restoreAllMocks();
  await new Promise((r) => live.close(r));
  fs.rmSync(root, { recursive: true, force: true });
});
beforeEach(() => mockPersist.mockClear());

const get = (host, url) => request(live).get(url).set("Host", host);

describe.each([
  ["a company's website", "site.example.test", SITE_ASSETS],
  ["the website on a workspace address", "acme.example.test", SITE_ASSETS],
  ["the staff app", "acme.example.test", "assets"],
])("%s, opened before a deploy", (_what, host, assets) => {
  test("still gets the files it was built with", async () => {
    const res = await get(host, `/${assets}/message-button-CQc4LGQa.js`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/javascript/);
    expect(res.text).toContain(OLD.slice(0, 7));
  });

  test("its fonts and pictures too, never a page in their place", async () => {
    const res = await get(host, `/${assets}/inter-Dx4kXJ.woff2`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/woff2/);
    expect((await get(host, `/${assets}/inter-NEVERWAS.woff2`)).status).toBe(404);
  });

  test("and a file no version had is still a 404", async () => {
    const res = await get(host, `/${assets}/message-button-NEVERWAS.js`);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});

describe("Bing, reading the careers page from its own copy (67e8c4d4)", () => {
  const report = async (file, release) => {
    await request(live).post("/api/client-errors").set("Host", "site.example.test").set("User-Agent", BING).send({
      kind: "chunk", surface: "public-web", severity: "warning", name: "ChunkLoadFailed", route: "/careers", release,
      message: "Part of a page would not load, even after a reload: the page was shown without it",
      detail: { error: `Failed to fetch dynamically imported module: https://site.example.test/${SITE_ASSETS}/${file}` },
    }).expect(204);
    await wait(250);
    return mockPersist.mock.calls.map(([p]) => p.name);
  };

  test("is no fault: the file is there", async () => {
    expect(await report("message-button-CQc4LGQa.js", OLD)).toEqual([]);
  });

  test("a file we should have and do not is one", async () => {
    expect(await report("message-button-LOST0000.js", NEW)).toEqual(["ChunkLoadFailed"]);
  });
});
