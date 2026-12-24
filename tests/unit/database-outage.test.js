"use strict";
/**
 * What an outage of the database is worth on the Faults list (owner's
 * decisions, 24/12/2026): nothing when it is back within a minute, one fault
 * when it is not, and always one when the database crashed.
 */

const { EventEmitter } = require("events");

const mockCapture = jest.fn();
jest.mock("../../src/shared/observability/capture", () => ({ capture: (...a) => mockCapture(...a) }));

const requestContext = require("../../src/config/request-context");
const { config } = require("../../src/config/env");
const outage = require("../../src/shared/db/db-outage");
const { judge, databaseWasAway } = require("../../src/services/platform/edge-watch.service");

/** A pool with nothing behind it: `fail` is what its next connection meets. */
function pool({ host = config.DB_HOST, port = config.DB_PORT } = {}) {
  const p = new EventEmitter();
  p.options = { host, port, database: "d", user: "u" };
  p.fail = null;
  p.asked = 0;
  p.connect = async () => {
    p.asked += 1;
    if (p.fail) throw p.fail;
    return new EventEmitter();
  };
  p.dropped = jest.fn();
  return outage.guardPool(p, { onDrop: p.dropped });
}
const refused = () => Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
const names = () => mockCapture.mock.calls.map(([e]) => e.name);

let up;
beforeEach(() => {
  jest.useFakeTimers({ now: new Date("2026-12-24T01:47:00Z"), doNotFake: ["nextTick"] });
  mockCapture.mockClear();
  up = false;
  outage.__reset({ probe: async () => up });
});
afterEach(() => {
  outage.__reset();
  jest.useRealTimers();
});

/** The database goes away as an organisation's request finds out. */
async function goesAway(p = pool()) {
  p.fail = refused();
  await requestContext.run({ tenant: "acme" }, () => p.connect().catch(() => {}));
  await jest.advanceTimersByTimeAsync(0);
  return p;
}

describe("how long it lasted decides", () => {
  test("back within a minute: nothing is listed", async () => {
    await goesAway();
    await jest.advanceTimersByTimeAsync(50_000);
    up = true;
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(mockCapture).not.toHaveBeenCalled();
  });

  test("longer than a minute: one fault, belonging to no organisation", async () => {
    let tenant = "unset";
    mockCapture.mockImplementation(() => {
      tenant = (requestContext.get() || {}).tenant;
    });
    await goesAway();
    await jest.advanceTimersByTimeAsync(3 * 60_000);
    expect(names()).toEqual(["DatabaseDown"]);
    expect(mockCapture.mock.calls[0][0].message).toBe("The database did not answer for more than a minute");
    expect(mockCapture.mock.calls[0][1]).toMatchObject({ severity: "error", route: "db/outage" });
    expect(tenant).toBeUndefined();
  });

  test("and the same fault is counted again while it goes on", async () => {
    await goesAway();
    await jest.advanceTimersByTimeAsync(12 * 60_000);
    expect(names()).toEqual(["DatabaseDown", "DatabaseDown", "DatabaseDown"]);
  });

  test("a crash of the database is listed once, however fast it came back", async () => {
    const p = pool();
    up = true;
    for (let i = 0; i < 5; i += 1) {
      const client = new EventEmitter();
      p.emit("connect", client);
      client.emit("notice", { code: "57P02", message: "terminating connection because of crash of another server process" });
    }
    expect(names()).toEqual(["DatabaseCrashed"]);
  });
});

describe("following an outage never adds a failure of its own", () => {
  test("whoever lost the connection still gets the reason they lost it", async () => {
    const run = jest.spyOn(requestContext, "run").mockImplementationOnce(() => {
      throw new TypeError("could not follow it");
    });
    const p = pool();
    p.fail = refused();
    await expect(p.connect()).rejects.toMatchObject({ code: "ECONNREFUSED" });
    run.mockRestore();
    // And the next one to notice starts it properly.
    await goesAway(p);
    expect(outage.isMainAway()).toBe(true);
  });

  test("an outage that cannot be recorded goes on being followed", async () => {
    mockCapture.mockImplementationOnce(() => {
      throw new Error("the recorder is broken");
    });
    await goesAway();
    await jest.advanceTimersByTimeAsync(90_000);
    expect(outage.isMainAway()).toBe(true);
    up = true;
    await jest.advanceTimersByTimeAsync(outage.PROBE_EVERY_MS);
    expect(outage.isMainAway()).toBe(false);
  });
});

describe("while it is known to be away", () => {
  test("a request is refused at once, without waiting for a connection", async () => {
    const p = await goesAway();
    expect(p.asked).toBe(1);
    const err = await p.connect().catch((e) => e);
    expect(outage.kindOf(err)).toBe("away");
    const viaCallback = await new Promise((r) => p.connect((e, client) => r([e, client])));
    expect(outage.kindOf(viaCallback[0])).toBe("away");
    expect(p.asked).toBe(1);
  });

  test("and asked again as soon as it answers", async () => {
    const p = await goesAway();
    up = true;
    p.fail = null;
    await jest.advanceTimersByTimeAsync(outage.PROBE_EVERY_MS);
    await expect(p.connect()).resolves.toBeTruthy();
    expect(p.asked).toBe(2);
  });

  test("one lost connection refuses nobody: the database answers when asked", async () => {
    const p = pool();
    up = true;
    const client = new EventEmitter();
    p.emit("connect", client);
    p.emit("acquire", client);
    client.emit("error", Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }));
    await expect(p.connect()).resolves.toBeTruthy();
    expect(p.dropped).toHaveBeenCalledTimes(1);
  });

  test("another server's database being away does not say ours is", async () => {
    await goesAway(pool({ host: "elsewhere", port: 1 }));
    expect(outage.isMainAway()).toBe(false);
    await goesAway();
    expect(outage.isMainAway()).toBe(true);
  });

  test("/api/health still answers 200 and says so, so the connection screen stays until it is over", async () => {
    const health = require("../../src/routes/health");
    const layer = (health.router || health).stack.find((l) => l.route && l.route.path === "/health");
    const ask = () => {
      let body;
      layer.route.stack[0].handle({}, { json: (b) => (body = b) });
      return body;
    };
    expect(ask()).not.toHaveProperty("database");
    await goesAway();
    expect(ask()).toMatchObject({ ok: true, database: "away" });
    up = true;
    await jest.advanceTimersByTimeAsync(outage.PROBE_EVERY_MS);
    expect(ask()).not.toHaveProperty("database");
  });
});

/**
 * What brings fault c96af756 back is one new pool or client that nobody
 * listens to: it works, until the day the database is restarted.
 */
test("every connection the server opens is guarded", () => {
  const fs = require("fs");
  const path = require("path");
  const src = path.join(__dirname, "..", "..", "src");
  const files = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith(".js")).map((f) => path.join(src, f));
  const opens = files.filter((f) => /new (?:pg\.)?(?:Pool|Client)\(/.test(fs.readFileSync(f, "utf8")));
  const unguarded = opens.filter((f) => !/guard(?:Pool|Client)\(/.test(fs.readFileSync(f, "utf8"))).map((f) => path.basename(f));
  expect(opens.length).toBeGreaterThan(4);
  // The pooler's own statistics: only ever `pool.query`, where pg-pool listens itself.
  expect(unguarded).toEqual(["pooler-stats.service.js"]);
});

describe("what is not the database being away", () => {
  test.each([
    ["a full pool", new Error("timeout exceeded when trying to connect")],
    ["a wrong password", Object.assign(new Error("password authentication failed"), { code: "28P01" })],
    ["too many connections", Object.assign(new Error("sorry, too many clients already"), { code: "53300" })],
    ["a mail server refusing us", refused()],
    ["our own bug", new TypeError("x is not a function")],
    ["nothing", null],
  ])("%s", (_what, err) => {
    expect(outage.kindOf(err)).toBeNull();
  });
});

/**
 * Fault f90abf42. The app now answers 504 while its database is away, and nginx
 * counts that. What it must go on counting is the app not being there.
 */
describe("nginx's count for the minute (f90abf42)", () => {
  const minute = (edge) => ({ fresh: true, doc: { taken_at: "2026-12-24T01:48:00Z", edge } });
  const run = async (edge, away) => {
    const report = jest.fn(async () => ({}));
    const out = await judge(minute(edge), { report, planned: { planned: false }, databaseAway: async () => away });
    return out;
  };

  test("our own 504s are not a fault when the database was away, and are one when it was not", async () => {
    expect(await run({ total: 60, s504: 20 }, true)).toEqual([]);
    expect(await run({ total: 60, s504: 20 }, false)).toEqual(["edge"]);
  });

  test("the app not being there is always a fault, database or no database", async () => {
    expect(await run({ total: 60, s502: 5, s503: 1, s504: 20 }, true)).toEqual(["edge"]);
  });

  test("a restart is known from the database's own start time, or from it not answering", async () => {
    expect(await databaseWasAway({ query: async () => ({ rows: [{ restarted: true }] }) })).toBe(true);
    expect(await databaseWasAway({ query: async () => ({ rows: [{ restarted: false }] }) })).toBe(false);
    expect(await databaseWasAway({ query: async () => { throw Object.assign(new Error("starting up"), { code: "57P03" }); } })).toBe(true);
    expect(await databaseWasAway({ query: async () => { throw new TypeError("broken"); } })).toBe(false);
  });
});
