"use strict";
/**
 * The key to one call (owner, 29/12/2026): locking Praxis ends the session on
 * the server and wipes the page's tokens, so a locked page could not end its
 * call, say it was alive or send its recording. Dial and answer return a
 * signed key for that one call instead of the session being kept alive.
 *
 * What is proved here, through the real router and the REAL auth middleware:
 * the key opens this call's own routes and nothing else in the product, for as
 * long as the call and its recording need it, and never for an account that has
 * been switched off.
 */
// Express 4 does not catch an async middleware that throws; the server loads this first.
require("../../src/shared/http/async-safe");
const express = require("express");
const request = require("supertest");
const jwt = require("jsonwebtoken");

const ME = "11111111-1111-1111-1111-111111111111";
const THEM = "22222222-2222-2222-2222-222222222222";
const CALL = "55555555-5555-5555-5555-555555555555";
const OTHER_CALL = "66666666-6666-6666-6666-666666666666";

const mockUsers = new Map();
jest.mock("../../src/shared/cache/identity-cache", () => ({
  getAuthUser: jest.fn(async (_c, id) => mockUsers.get(id) || null),
}));
jest.mock("../../src/middleware/rbac", () => ({
  requirePermission: () => (_req, _res, next) => next(),
  readPermissions: async () => [],
}));
jest.mock("rate-limit-redis", () => {
  const { MemoryStore } = jest.requireActual("express-rate-limit");
  return {
    RedisStore: class {
      constructor() { this.m = new MemoryStore(); }
      init(o) { this.m.init(o); }
      increment(k) { return this.m.increment(k); }
      decrement(k) { return this.m.decrement(k); }
      resetKey(k) { return this.m.resetKey(k); }
    },
  };
});
jest.mock("../../src/config/redis", () => ({ getClient: () => ({ call: jest.fn() }) }));

const { config } = require("../../src/config/env");
const callKey = require("../../src/modules/smartcomm/smartcomm.call.key");
const calls = require("../../src/modules/smartcomm/smartcomm.call.service");
const pipeline = require("../../src/modules/smartcomm/smartcomm.call.pipeline.service");
const rateLimit = require("../../src/shared/http/rate-limit");
const { router } = require("../../src/modules/smartcomm/smartcomm.routes");
const { errorHandler } = require("../../src/middleware/error-handler");

const rows = new Map();
let parts = [];
let features;
/** Who the database was told is reading, at each question asked (ACC-09). */
let readAs;

function app(slug = "acme") {
  const a = express();
  a.use(express.json());
  let viewer = "";
  const db = (fn) => fn({
    query: async (sql, params = []) => {
      readAs.push(viewer);
      if (/FROM feature_state/.test(sql)) return { rows: features.has(params[0]) ? [{ state: "on" }] : [] };
      if (/SELECT \* FROM comms_call WHERE call_id = \$1/.test(sql)) return { rows: rows.has(params[0]) ? [rows.get(params[0])] : [] };
      if (/FROM comms_call_recording/.test(sql)) return { rows: parts };
      return { rows: [] };
    },
  });
  a.use((req, _res, next) => {
    req.tenant = { slug };
    req.env = "live";
    req.tenantDb = db;
    req.identityDb = (fn) => { readAs.push(viewer); return db(fn); };
    req.viewAs = (who) => { viewer = who; };
    next();
  });
  a.use(router);
  a.use(errorHandler);
  return a;
}

const minutesAgo = (m) => new Date(Date.now() - m * 60_000).toISOString();
const call = (over = {}) => ({
  call_id: CALL, group_id: "g1", caller_id: ME, callee_id: THEM, status: "IN_CALL",
  started_at: minutesAgo(3), connected_at: minutesAgo(2.8), ended_at: null, end_reason: null, duration_seconds: null,
  caller_parts_declared: null, callee_parts_declared: null, turn_token: "secret-relay-token", ...over,
});
const key = (over = {}) => callKey.issue({ callId: CALL, userId: ME, slug: "acme", ...over });
const as = (req, k = key()) => req.set("Authorization", `Bearer ${k}`);

beforeAll(() => rateLimit.initRateLimitStore());
beforeEach(() => {
  rows.clear();
  rows.set(CALL, call());
  rows.set(OTHER_CALL, call({ call_id: OTHER_CALL }));
  parts = [];
  readAs = [];
  features = new Set(["calls", "call_recording"]);
  mockUsers.clear();
  mockUsers.set(ME, { user_id: ME, status: "ACTIVE", role_ids: [] });
  mockUsers.set(THEM, { user_id: THEM, status: "ACTIVE", role_ids: [] });
  jest.spyOn(calls, "hangup").mockResolvedValue({ call_id: CALL, status: "ENDED" });
  jest.spyOn(calls, "reportFailure").mockResolvedValue({ call_id: CALL, status: "ENDED" });
  jest.spyOn(calls, "recordMediaBeat").mockResolvedValue({ recorded: true, status: "IN_CALL" });
  for (const name of ["hold", "resume", "view", "rejoin"]) jest.spyOn(calls, name).mockResolvedValue({ call_id: CALL });
  jest.spyOn(pipeline, "registerPart").mockResolvedValue({ part_index: 1 });
  jest.spyOn(pipeline, "completeSide").mockResolvedValue({ parts: 1 });
});
afterEach(() => jest.restoreAllMocks());

describe("what the key opens", () => {
  test("the call's state, without the relay's secret", async () => {
    const res = await as(request(app()).get("/held-call"));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ call_id: CALL, status: "IN_CALL" });
    expect(JSON.stringify(res.body)).not.toContain("secret-relay-token");
  });

  // The company wall (ACC-09): a connection nobody was named on finds no person
  // at all, so with the wall on a locked page could not end its own call.
  test("the database answers as the person it was given to, from the first question on", async () => {
    expect((await as(request(app()).get("/held-call"))).status).toBe(200);
    expect(readAs.length).toBeGreaterThan(1);
    expect(new Set(readAs)).toEqual(new Set([ME]));
  });

  test("a key that is refused names nobody", async () => {
    await as(request(app()).get("/held-call"), "not-a-key");
    await as(request(app("other-tenant")).get("/held-call"));
    expect(readAs).toEqual([]);
  });

  test("the beat, End Call and a lost connection, for the person it was given to", async () => {
    const a = app();
    expect((await as(request(a).post("/held-call/alive"))).status).toBe(200);
    expect((await as(request(a).post("/held-call/hangup")).send({})).status).toBe(200);
    expect((await as(request(a).post("/held-call/fail")).send({ reason: "ice_failed", stage: "media" })).status).toBe(200);
    for (const fn of [calls.recordMediaBeat, calls.hangup, calls.reportFailure]) {
      expect(fn.mock.calls[0][1]).toMatchObject({ id: CALL, actor: { user_id: ME }, env: "live" });
    }
    expect(calls.reportFailure.mock.calls[0][1].stage).toBe("media");
  });

  // Owner, 29/12/2026: a locked phone loses its microphone to a phone call too,
  // and a locked page can be refreshed.
  test("going on hold, coming back, leaving the screen, and taking the call up again", async () => {
    const a = app();
    expect((await as(request(a).post("/held-call/hold")).send({})).status).toBe(200);
    expect((await as(request(a).post("/held-call/hold")).send({ of: "them" })).status).toBe(200);
    expect((await as(request(a).post("/held-call/resume")).send({})).status).toBe(200);
    expect((await as(request(a).post("/held-call/view")).send({ out: true, mic: true })).status).toBe(200);
    expect((await as(request(a).post("/held-call/rejoin")).send({ device: "page-2" })).status).toBe(200);
    expect(calls.hold.mock.calls.map(([, args]) => args.of)).toEqual(["me", "them"]);
    expect(calls.view.mock.calls[0][1]).toMatchObject({ id: CALL, out: true, mic: true });
    for (const fn of [calls.hold, calls.resume, calls.view, calls.rejoin]) {
      expect(fn.mock.calls[0][1]).toMatchObject({ id: CALL, actor: { user_id: ME }, env: "live" });
    }
    // Never another call: going from one to the other is a signed-in page's.
    expect((await as(request(a).post("/held-call/switch")).send({})).status).not.toBe(200);
  });

  // The caller decides (G0): a locked page that is refreshed says how new it is,
  // and hears whether its call is recorded, since when, and whose choice it is.
  test("the return carries the caller's choice about recording", async () => {
    const choice = { recording_enabled: true, recording_on_at: "2026-12-30T10:04:12.000Z", recording_available: true };
    calls.rejoin.mockResolvedValue({ call_id: CALL, ...choice });
    const back = await as(request(app()).post("/held-call/rejoin")).send({ device: "page-2", app: 1 });
    expect(back.body.data).toMatchObject(choice);
    expect(calls.rejoin.mock.calls[0][1]).toMatchObject({ id: CALL, app: 1 });
    calls.recordMediaBeat.mockResolvedValue({ recorded: true, status: "IN_CALL", ...choice });
    const beat = await as(request(app()).post("/held-call/alive")).send({ app: 1 });
    expect(beat.body.data).toMatchObject(choice);
  });

  test("this side's recording, and the word that it is complete", async () => {
    const a = app();
    const sent = await as(request(a).post("/held-call/recording"))
      .field("side", "caller").field("part_index", "1").field("part_count", "1").field("duration_ms", "2000")
      .attach("file", Buffer.from("audio"), "caller-1.webm");
    expect(sent.status).toBe(201);
    expect(pipeline.registerPart.mock.calls[0][1]).toMatchObject({ callId: CALL, actor: { user_id: ME }, side: "caller", partIndex: 1 });
    expect((await as(request(a).post("/held-call/recording/complete")).send({ side: "caller", parts: 1 })).status).toBe(200);
    expect(pipeline.completeSide.mock.calls[0][1]).toMatchObject({ callId: CALL, side: "caller", parts: 1 });
  });

  test("End Call works while calls or recording are being switched off; recording does not", async () => {
    features = new Set();
    expect((await as(request(app()).post("/held-call/hangup")).send({})).status).toBe(200);
    expect((await as(request(app()).post("/held-call/recording/complete")).send({ side: "caller", parts: 0 })).status).toBe(403);
  });
});

describe("what it does not open", () => {
  test.each([
    ["get", "/calls"], ["get", `/calls/${CALL}`], ["get", "/calls/current"], ["get", `/calls/${CALL}/transcript`],
    ["get", `/calls/${CALL}/turn`], ["post", `/calls/${CALL}/hangup`], ["post", "/calls"],
    ["get", "/channels"], ["get", "/colleagues"], ["get", "/config"],
  ])("%s %s refuses it as a sign-in", async (method, path) => {
    const res = await as(request(app())[method](path));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("INVALID_TOKEN");
  });

  test("another call: the call is the one in the key, and an address cannot name another", async () => {
    await as(request(app()).post("/held-call/hangup")).send({ call_id: OTHER_CALL });
    for (const [, args] of calls.hangup.mock.calls) expect(args.id).toBe(CALL);
    expect((await as(request(app()).post(`/held-call/${OTHER_CALL}/hangup`)).send({})).status).not.toBe(200);
  });

  test("another company, a sign-in token, a forged or an expired key", async () => {
    const refused = async (k, slug) => {
      const res = await as(request(app(slug)).get("/held-call"), k);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("CALL_KEY_REFUSED");
    };
    await refused(key(), "umbrella");
    await refused(jwt.sign({ sub: ME, typ: "access", call: CALL, slug: "acme" }, config.JWT_ACCESS_SECRET));
    await refused(jwt.sign({ sub: ME, typ: "call", call: CALL, slug: "acme" }, "another-secret-of-enough-length-000"));
    await refused(jwt.sign({ sub: ME, typ: "call", call: CALL, slug: "acme" }, config.JWT_ACCESS_SECRET, { expiresIn: -1 }));
    expect((await request(app()).get("/held-call")).status).toBe(401);
  });

  test("a person who is not on the call, whatever their key says", async () => {
    const res = await as(request(app()).get("/held-call"), key({ userId: "99999999-9999-9999-9999-999999999999" }));
    expect(res.status).toBe(401);
  });

  test("an account that has been switched off", async () => {
    mockUsers.set(ME, { user_id: ME, status: "INACTIVE", role_ids: [] });
    const res = await as(request(app()).post("/held-call/alive"));
    expect(res.status).toBe(401);
    expect(calls.recordMediaBeat).not.toHaveBeenCalled();
  });
});

describe("how long it opens it", () => {
  const status = async () => (await as(request(app()).post("/held-call/recording/complete")).send({ side: "caller", parts: 2 })).status;
  const ended = (m, over = {}) => rows.set(CALL, call({ status: "ENDED", end_reason: "hangup", ended_at: minutesAgo(m), ...over }));

  test("after the end, until the recording is in", async () => {
    ended(1);
    expect(await status()).toBe(200);
    // Declared, one part still on its way: the key must outlive the declaration.
    ended(1, { caller_parts_declared: 2 });
    parts = [{ side: "caller", part_index: 1 }, { side: "callee", part_index: 1 }];
    expect(await status()).toBe(200);
    parts = [{ side: "caller", part_index: 1 }, { side: "caller", part_index: 2 }];
    expect(await status()).toBe(401);
  });

  test("and never more than ten minutes after it", async () => {
    ended(9.9);
    expect(await status()).toBe(200);
    ended(10.1);
    expect(await status()).toBe(401);
  });

  test("a call that never connected has no end time of its own: its ring's end counts", async () => {
    rows.set(CALL, call({ status: "NO_ANSWER", connected_at: null, started_at: minutesAgo(5) }));
    expect((await as(request(app()).get("/held-call"))).status).toBe(200);
    rows.set(CALL, call({ status: "NO_ANSWER", connected_at: null, started_at: minutesAgo(12) }));
    expect((await as(request(app()).get("/held-call"))).status).toBe(401);
  });
});
