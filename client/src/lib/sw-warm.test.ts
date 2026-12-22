/**
 * The background download keeps the screens of the build a tab RUNS
 * (public/sw-warm.js, owner 16/12/2026: 7 days).
 *
 * THE DEFECT. The warm read only the server's newest list and kept its two
 * newest, so a tab two deploys behind (several deploys a day) had its own
 * screens deleted from the device, and could not open them offline.
 *
 * Runs the real public/sw-warm.js against a fake cache and a fake server. The
 * first test is the one that fails on main.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { entryScript, buildListPath } from "../../config/precache";

const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../public/sw-warm.js"), "utf8");
const DAY = 24 * 60 * 60 * 1000;
const ORIGIN = "https://smartls.praxisls.com";

/** A Cache Storage with one cache, keyed by pathname. */
function fakeCaches() {
  const store = new Map<string, string>();
  const cache = {
    async match(url: string) {
      const body = store.get(new URL(url, ORIGIN).pathname);
      return body === undefined ? undefined : new Response(body);
    },
    async put(url: string, res: Response) {
      store.set(new URL(url, ORIGIN).pathname, await res.text());
    },
    async delete(req: { url: string }) {
      return store.delete(new URL(req.url).pathname);
    },
    async keys() {
      return Array.from(store.keys()).map((p) => ({ url: ORIGIN + p }));
    },
  };
  return { store, api: { open: async () => cache } };
}

/** A server answering from `files`; anything else is a 404. `offline` refuses everything. */
function fakeServer(files: Record<string, unknown>) {
  const state = { offline: false, asked: [] as string[] };
  const fetchFn = async (url: string) => {
    state.asked.push(url);
    if (state.offline) throw new TypeError("Failed to fetch");
    if (!(url in files)) return new Response("Not found", { status: 404 });
    const v = files[url];
    return new Response(typeof v === "string" ? v : JSON.stringify(v), { status: 200 });
  };
  return { state, fetchFn };
}

/** Load sw-warm.js into a fake service worker; returns `warm(build?)`. */
function loadWorker(cachesApi: unknown, fetchFn: unknown) {
  let listener: ((e: unknown) => void) | null = null;
  const self = { addEventListener: (type: string, fn: (e: unknown) => void) => { if (type === "message") listener = fn; } };
  new Function("self", "caches", "fetch", SOURCE)(self, cachesApi, fetchFn);
  return async (build?: string) => {
    let done: Promise<unknown> = Promise.resolve();
    listener!({ data: build ? { type: "PRAXIS_WARM", build } : { type: "PRAXIS_WARM" }, waitUntil: (p: Promise<unknown>) => { done = p; } });
    await done;
  };
}

// Build A is what the tab runs; the server has since moved on to build C.
const A_FILES = ["/assets/hr-page-AAAA.js", "/assets/finance-hub-AAAA.js"];
const C_FILES = ["/assets/hr-page-CCCC.js", "/assets/finance-hub-CCCC.js"];
const SERVER = {
  "/asset-list.json": C_FILES,
  "/assets/index-AAAA.files.json": A_FILES,
  "/assets/index-CCCC.files.json": C_FILES,
  ...Object.fromEntries([...A_FILES, ...C_FILES].map((u) => [u, `/* ${u} */`])),
};

let now: number;
beforeEach(() => {
  now = Date.parse("2026-12-16T09:00:00Z");
  vi.spyOn(Date, "now").mockImplementation(() => now);
});
afterEach(() => vi.restoreAllMocks());

describe("the background download", () => {
  it("keeps the screens of the build a tab runs, two deploys later, and they open offline", async () => {
    const c = fakeCaches();
    const s = fakeServer(SERVER);
    const warm = loadWorker(c.api, s.fetchFn);

    await warm("/assets/index-AAAA.js");

    for (const u of A_FILES) expect(c.store.has(u)).toBe(true);
    // The newest build's screens too, ready for after the update.
    for (const u of C_FILES) expect(c.store.has(u)).toBe(true);
  });

  it("another tab's warm, or a later one offline, never drops a build asked for this week", async () => {
    const c = fakeCaches();
    const s = fakeServer(SERVER);
    const warm = loadWorker(c.api, s.fetchFn);
    await warm("/assets/index-AAAA.js");

    now += 3 * DAY;
    await warm("/assets/index-CCCC.js");
    for (const u of A_FILES) expect(c.store.has(u)).toBe(true);

    s.state.offline = true;
    now += 1 * DAY;
    await warm("/assets/index-AAAA.js");
    for (const u of [...A_FILES, ...C_FILES]) expect(c.store.has(u)).toBe(true);
  });

  it("drops a build no tab has asked for in 7 days", async () => {
    const c = fakeCaches();
    const s = fakeServer(SERVER);
    const warm = loadWorker(c.api, s.fetchFn);
    await warm("/assets/index-AAAA.js");

    now += 7 * DAY + 60_000;
    await warm("/assets/index-CCCC.js");
    for (const u of A_FILES) expect(c.store.has(u)).toBe(false);
    for (const u of C_FILES) expect(c.store.has(u)).toBe(true);
  });

  it("a page that names no build (an app from before this change) warms the newest, as before", async () => {
    const c = fakeCaches();
    const s = fakeServer(SERVER);
    const warm = loadWorker(c.api, s.fetchFn);
    await warm();
    for (const u of C_FILES) expect(c.store.has(u)).toBe(true);
    for (const u of A_FILES) expect(c.store.has(u)).toBe(false);
  });

  it("keeps what the old record kept, so the upgrade itself drops nothing", async () => {
    const c = fakeCaches();
    c.store.set("/__praxis-warm/lists", JSON.stringify({ current: C_FILES, previous: A_FILES }));
    for (const u of A_FILES) c.store.set(u, "cached");
    const warm = loadWorker(c.api, fakeServer(SERVER).fetchFn);
    await warm("/assets/index-CCCC.js");
    for (const u of A_FILES) expect(c.store.get(u)).toBe("cached");
  });

  it("asks only for a build's own list beside its entry script, never an arbitrary path", async () => {
    const c = fakeCaches();
    const s = fakeServer(SERVER);
    const warm = loadWorker(c.api, s.fetchFn);
    await warm("/assets/index-AAAA.js");
    expect(s.state.asked).toContain("/assets/index-AAAA.files.json");

    s.state.asked = [];
    await warm("https://elsewhere.example/x.js");
    await warm("/assets/../secret.js");
    expect(s.state.asked.filter((u) => u.endsWith(".files.json"))).toEqual([]);
  });
});

describe("giving way to an update", () => {
  /** Like loadWorker, but the test holds each asset download open and sees the listener. */
  function slowWorker() {
    const c = fakeCaches();
    const s = fakeServer(SERVER);
    const waiting: Array<() => void> = [];
    const fetchFn = (url: string, init?: { signal?: AbortSignal }) => {
      if (url.endsWith(".json")) return s.fetchFn(url);
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        waiting.push(() => void s.fetchFn(url).then(resolve));
      });
    };
    let listener: (e: unknown) => void = () => {};
    const self = { addEventListener: (_: string, fn: (e: unknown) => void) => { listener = fn; } };
    new Function("self", "caches", "fetch", SOURCE)(self, c.api, fetchFn);
    const send = (data: unknown) => {
      let done: Promise<unknown> = Promise.resolve();
      listener({ data, waitUntil: (p: Promise<unknown>) => { done = p; } });
      return done;
    };
    return { c, waiting, send };
  }

  it("drops the files under way when the page is about to update, so the new version can take over", async () => {
    const w = slowWorker();
    const warming = w.send({ type: "PRAXIS_WARM", build: "/assets/index-AAAA.js" });
    await vi.waitFor(() => expect(w.waiting.length).toBeGreaterThan(0));

    void w.send({ type: "PRAXIS_WARM_STOP" });

    // Never answered by the server: without the stop this would hang.
    await warming;
    for (const u of A_FILES) expect(w.c.store.has(u)).toBe(false);
  });

  it("downloads them the next time a page asks", async () => {
    const w = slowWorker();
    const warming = w.send({ type: "PRAXIS_WARM", build: "/assets/index-AAAA.js" });
    await vi.waitFor(() => expect(w.waiting.length).toBeGreaterThan(0));
    void w.send({ type: "PRAXIS_WARM_STOP" });
    await warming;

    w.waiting.length = 0;
    const again = w.send({ type: "PRAXIS_WARM", build: "/assets/index-AAAA.js" });
    await vi.waitFor(() => expect(w.waiting.length).toBeGreaterThan(0));
    w.waiting.forEach((go) => go());
    await again;
    for (const u of A_FILES) expect(w.c.store.has(u)).toBe(true);
  });
});

describe("each build's own list, as the build writes it (config/precache.ts)", () => {
  it("is named after the entry script, beside it, where the warm asks for it", () => {
    const html = '<script type="module" crossorigin src="/assets/index-AAAA.js"></script>';
    expect(entryScript(html)).toBe("assets/index-AAAA.js");
    expect(buildListPath("assets/index-AAAA.js")).toBe("/assets/index-AAAA.files.json");
    expect(buildListPath("/assets/index-AAAA.js")).toBe("/assets/index-AAAA.files.json");
    // The same name sw-warm.js asks for (the first test above serves it).
    expect(Object.keys(SERVER)).toContain(buildListPath(entryScript(html)!));
  });

  it("has no entry to name in a page without a built script", () => {
    expect(entryScript("<html><head></head></html>")).toBeNull();
  });
});
