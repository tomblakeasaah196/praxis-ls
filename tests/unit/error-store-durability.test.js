"use strict";
/**
 * Audit 08/12/2026, "When the error store's own write fails (faults are LOST)"
 * and "Fingerprinting".
 *
 *   - A failed write put the fault on the floor: the buffer was cleared first
 *     and a failed upsert was only logged. Now it goes back in the buffer.
 *   - SIGTERM did not flush the buffer. Now drain() writes it, and whatever the
 *     database cannot take goes to a spill file the next process replays.
 *   - The buffer could grow without bound during a flush. Now it has a hard
 *     ceiling, past which reports are counted into one overflow fault.
 *   - One fault hit by 30 routes kept only the last route. Now each route's
 *     count and latest request id are written (platform.error_route).
 *   - Every Postgres error shared the pg driver's frame, so the same message
 *     from different code collapsed into one fault. Now the first frame of OUR
 *     code is the one in the signature.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");

const store = require("../../src/shared/observability/error-store");
const { fingerprint } = require("../../src/shared/observability/error-reporter");

const SIG_PARAM = 1;
const COUNT_PARAM = 16;

const mk = (message, extra = {}) => ({
  fingerprint: `E|${message}`,
  message,
  name: "Error",
  origin: "server",
  severity: "error",
  stack: `Error: ${message}\n    at fn (/app/src/modules/x/x.service.js:10:5)`,
  ts: new Date().toISOString(),
  ...extra,
});

const down = () => Object.assign(new Error("Connection terminated unexpectedly"), {});
let spillFile;

beforeEach(() => {
  store.__reset();
  spillFile = path.join(os.tmpdir(), `faults-pending-${process.pid}-${Date.now()}.jsonl`);
  process.env.ERROR_SPILL_FILE = spillFile;
});
afterEach(() => {
  store.__reset();
  delete process.env.ERROR_SPILL_FILE;
  try {
    fs.unlinkSync(spillFile);
  } catch {
    /* @silent:teardown nothing was spilled */
  }
});

describe("a failed write is retried, not lost", () => {
  test("the database being down puts every row back in the buffer", async () => {
    let calls = 0;
    store.__setQuery(async () => {
      calls += 1;
      throw down();
    });
    store.persist(mk("a"));
    store.persist(mk("b"));
    store.persist(mk("c"));
    await store.flush();
    expect(store.size()).toBe(3);
    // It stopped at the first failure instead of waiting out a timeout per row.
    expect(calls).toBe(1);
  });

  test("the retried row carries every occurrence, including ones that arrived meanwhile", async () => {
    let up = false;
    const written = [];
    store.__setQuery(async (q, p) => {
      if (!up) throw down();
      if (q.includes("INSERT INTO platform.error_event")) written.push([p[SIG_PARAM], p[COUNT_PARAM]]);
      return { rows: [] };
    });
    store.persist(mk("a"));
    store.persist(mk("a"));
    await store.flush();
    store.persist(mk("a"));
    up = true;
    await store.flush();
    expect(written).toEqual([["E|a", 3]]);
    expect(store.size()).toBe(0);
  });

  test("a row the database refuses for its content is spilled after 3 tries, not retried forever", async () => {
    store.__setQuery(async () => {
      throw Object.assign(new Error("value too long"), { code: "22001" });
    });
    store.persist(mk("bad"));
    await store.flush();
    await store.flush();
    expect(store.size()).toBe(1);
    await store.flush();
    expect(store.size()).toBe(0);
    expect(fs.readFileSync(spillFile, "utf8")).toContain("E|bad");
  });
});

describe("SIGTERM: drain and the spill file", () => {
  test("drain writes what is buffered", async () => {
    const written = [];
    store.__setQuery(async (q, p) => {
      if (q.includes("INSERT INTO platform.error_event")) written.push(p[SIG_PARAM]);
      return { rows: [] };
    });
    store.persist(mk("a"));
    store.persist(mk("b"));
    const out = await store.drain(1000);
    expect(written.sort()).toEqual(["E|a", "E|b"]);
    expect(out).toEqual({ written: true, spilled: 0 });
  });

  test("what the database cannot take is spilled, and the next process replays it", async () => {
    store.__setQuery(async () => {
      throw down();
    });
    store.persist(mk("a", { route: "GET /api/tenant/invoices/12", request_id: "r1" }));
    store.persist(mk("a", { route: "GET /api/tenant/invoices/13", request_id: "r2" }));
    const out = await store.drain(1000);
    expect(out.spilled).toBe(1);
    expect(store.size()).toBe(0);

    // A new process boots and the database is back.
    store.__reset();
    const written = [];
    store.__setQuery(async (q, p) => {
      if (q.includes("INSERT INTO platform.error_event")) {
        written.push([p[SIG_PARAM], p[COUNT_PARAM]]);
        return { rows: [{ error_id: "f1" }] };
      }
      if (q.includes("platform.error_route")) written.push(JSON.parse(p[1]));
      return { rows: [] };
    });
    expect(store.replaySpill()).toBe(1);
    await store.flush();
    expect(written[0]).toEqual(["E|a", 2]);
    expect(written[1]).toEqual([expect.objectContaining({ route: "GET /api/tenant/invoices/:id", n: 2, request_id: "r2" })]);
    expect(fs.existsSync(spillFile)).toBe(false);
  });
});

describe("the buffer has a hard ceiling", () => {
  test("past it, new signatures are counted into one overflow fault", () => {
    store.__setQuery(async () => {
      throw down();
    });
    for (let i = 0; i < store.HARD_MAX + 25; i += 1) store.persist(mk(`m${i}`));
    expect(store.size()).toBe(store.HARD_MAX + 1);
  });
});

describe("a fault keeps every route and the count on each", () => {
  test("routes fold ids and query strings to the declared route", () => {
    expect(store.routeKey("GET /api/tenant/invoices/41f2a3b4-1111-2222-3333-444455556666?x=1")).toBe("GET /api/tenant/invoices/:id");
    expect(store.routeKey("POST /api/tenant/files/12/lines/7")).toBe("POST /api/tenant/files/:id/lines/:id");
    expect(store.routeKey(null)).toBe("(no route)");
  });

  test("one flush writes the count per route with the latest request id", async () => {
    const routes = [];
    store.__setQuery(async (q, p) => {
      if (q.includes("INSERT INTO platform.error_event")) return { rows: [{ error_id: "f1" }] };
      if (q.includes("platform.error_route")) routes.push(...JSON.parse(p[1]));
      return { rows: [] };
    });
    store.persist(mk("pool", { route: "GET /api/tenant/public/site/social", request_id: "a" }));
    store.persist(mk("pool", { route: "GET /api/tenant/invoices/5", request_id: "b" }));
    store.persist(mk("pool", { route: "GET /api/tenant/invoices/6", request_id: "c" }));
    await store.flush();
    expect(routes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ route: "GET /api/tenant/public/site/social", n: 1, request_id: "a" }),
        expect.objectContaining({ route: "GET /api/tenant/invoices/:id", n: 2, request_id: "c" }),
      ]),
    );
  });
});

describe("the fingerprint is keyed on our own code, not the driver", () => {
  const pgErr = (ours) => ({
    name: "error",
    message: "null value in column \"x\" violates not-null constraint",
    stack:
      "error: null value\n" +
      "    at Parser.parseErrorMessage (/app/node_modules/pg-protocol/dist/parser.js:283:98)\n" +
      "    at processTicksAndRejections (node:internal/process/task_queues:95:5)\n" +
      `    at async ${ours} (/app/src/modules/${ours}/${ours}.repo.js:40:3)`,
  });

  test("the same pg message from two repos is two faults", () => {
    expect(fingerprint(pgErr("invoice"))).not.toBe(fingerprint(pgErr("payment")));
  });

  test("the signature names our frame", () => {
    expect(fingerprint(pgErr("invoice"))).toContain("src/modules/invoice/invoice.repo.js");
  });

  test("an error with no frame of ours still has a location", () => {
    const e = { name: "Error", message: "x", stack: "Error: x\n    at f (/app/node_modules/lib/a.js:1:1)" };
    expect(fingerprint(e)).toContain("node_modules/lib/a.js");
  });
});
