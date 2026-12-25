"use strict";
/**
 * Faults 696e400d (a page's styles) and 67e8c4d4 (a page's code), 24/12/2026:
 * OpenAI's search robot read a tenant's website and skipped some of its files.
 * The owner's decision: a robot counts only when the problem is ours.
 */
const mockReport = jest.fn(async () => ({}));
jest.mock("../../src/shared/observability/error-reporter", () => ({ report: (...a) => mockReport(...a) }));

const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const express = require("express");
const request = require("supertest");

const ROBOT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36; compatible; OAI-SearchBot/1.4; +https://openai.com/searchbot";
const PERSON = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1";

const styles = (file) => ({ kind: "chunk", surface: "public-web", severity: "warning", name: "StylesLoadFailed", message: "A page's styles would not load, even on a second try: it was shown without them", detail: { file, online: true } });
const code = (file) => ({ kind: "chunk", surface: "public-web", severity: "error", name: "ChunkLoadFailed", message: "A page's code would not load, even after a reload", detail: { error: `Failed to fetch dynamically imported module: https://site.example.test${file}` } });

const RUNNING = "a".repeat(40);
const KEPT = "b".repeat(40);
const LONG_GONE = "c".repeat(40);

let site;
let asked;
let archive;

/**
 * Our own server, with one stylesheet and one piece of code in its build. It
 * listens first: the port it is asked on is read once, when the app loads.
 */
beforeAll(async () => {
  const app = express();
  site = http.createServer(app);
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  archive = fs.mkdtempSync(path.join(os.tmpdir(), "site-files-"));
  Object.assign(process.env, { PORT: String(site.address().port), BUILD_SHA: RUNNING, PUBLIC_ASSET_ARCHIVE_PATH: archive });
  app.use(require("../../src/routes/client-errors").router);
  app.use("/public-assets", (req, res) => {
    asked.push(`${req.method} ${req.headers.host} ${req.path}`);
    if (req.path === "/hero-DkTvdCym.css") return res.type("css").send("x");
    if (req.path === "/message-button-UtA6t911.js") return res.type("js").send("x");
    if (req.path === "/page-instead.js") return res.type("html").send("<html>");
    return res.status(404).end();
  });
});
afterAll(async () => {
  await new Promise((r) => site.close(r));
  fs.rmSync(archive, { recursive: true, force: true });
});
/** The versions whose files are kept (asset-archive.js). */
function keep(...versions) {
  for (const f of fs.readdirSync(archive)) fs.rmSync(path.join(archive, f));
  for (const v of versions) fs.writeFileSync(path.join(archive, `version-${v}.txt`), "");
}
beforeEach(() => {
  asked = [];
  keep(RUNNING, KEPT);
  mockReport.mockClear();
});

async function send(body, userAgent) {
  await request(site).post("/client-errors").set("User-Agent", userAgent).set("Host", "site.example.test").send(body).expect(204);
  await new Promise((r) => setTimeout(r, 60));
  return mockReport.mock.calls.length;
}

describe("a robot that says a file would not load", () => {
  test("is not a fault when this server delivers that file (696e400d, 67e8c4d4)", async () => {
    expect(await send(styles("/public-assets/hero-DkTvdCym.css"), ROBOT)).toBe(0);
    expect(await send(code("/public-assets/message-button-UtA6t911.js"), ROBOT)).toBe(0);
    expect(asked).toEqual(["HEAD site.example.test /hero-DkTvdCym.css", "HEAD site.example.test /message-button-UtA6t911.js"]);
  });

  test("is a fault when the file is missing", async () => {
    expect(await send(styles("/public-assets/gone-AAAAAAAA.css"), ROBOT)).toBe(1);
  });

  test("is a fault when something else is sent in the file's place", async () => {
    expect(await send(code("/public-assets/page-instead.js"), ROBOT)).toBe(1);
  });

  test("is a fault when it does not say which file, or names one that is not ours to look for", async () => {
    expect(await send({ ...code(""), detail: { error: "Importing a module script failed." } }, ROBOT)).toBe(1);
    expect(await send(styles("/public-assets/../../etc/passwd"), ROBOT)).toBe(2);
    expect(await send(styles("/api/tenant/x.js"), ROBOT)).toBe(3);
    expect(asked).toEqual([]);
  });

  test("is still a fault for anything else that went wrong", async () => {
    expect(await send({ kind: "render", fatal: true, name: "TypeError", message: "x is undefined" }, ROBOT)).toBe(1);
  });
});

/** 67e8c4d4 again, 24/12/2026 22:43: Bing's copy of the page was older than the files. */
describe("a robot reading its own old copy of a page", () => {
  const gone = (release) => ({ ...code("/public-assets/message-button-CQc4LGQa.js"), release });

  test("from a version older than the files we keep, is not a fault", async () => {
    expect(await send(gone(LONG_GONE), ROBOT)).toBe(0);
  });

  test("from a version whose files we keep, is one: a file of it is lost", async () => {
    expect(await send(gone(KEPT), ROBOT)).toBe(1);
    expect(await send(gone(RUNNING), ROBOT)).toBe(2);
  });

  test("is one when it does not say which version, or says something else", async () => {
    expect(await send(gone(undefined), ROBOT)).toBe(1);
    expect(await send(gone("unknown"), ROBOT)).toBe(2);
    expect(await send(gone({ toString: "x" }), ROBOT)).toBe(3);
  });

  test("is one when we keep no files at all: then nothing says its copy is old", async () => {
    keep();
    expect(await send(gone(LONG_GONE), ROBOT)).toBe(1);
  });

  test("and a person on that same old page is always believed", async () => {
    expect(await send(gone(LONG_GONE), PERSON)).toBe(1);
  });
});

describe("a real visitor", () => {
  test("is always believed, whatever the server says about the file", async () => {
    expect(await send(styles("/public-assets/hero-DkTvdCym.css"), PERSON)).toBe(1);
    expect(asked).toEqual([]);
  });

  test("with a Cubot phone is not a robot", async () => {
    const { isCrawler } = require("../../src/services/platform/crawler-asset.service");
    expect(isCrawler("Mozilla/5.0 (Linux; Android 14; CUBOT X90) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36")).toBe(false);
    for (const ua of ["bingbot/2.0", "Googlebot/2.1", "meta-externalagent/1.1", "GPTBot/1.2", "Bytespider"]) expect(isCrawler(ua)).toBe(true);
  });
});
