"use strict";
/**
 * The key to one call also opens the live connection, for that call's signals
 * only (owner, 29/12/2026, point 14h).
 *
 * Locking Praxis ends the session and closes the page's live connection, and
 * the two people keep talking. Without a connection a locked page could not be
 * asked for a new offer or hear one, so a change of network behind the lock
 * ended the call. A REAL socket.io server and client: what a page hears is what
 * the server really sends it.
 */
const http = require("http");
const jwt = require("jsonwebtoken");

const CALL = "55555555-5555-5555-5555-555555555555";
const OTHER = "66666666-6666-6666-6666-666666666666";
const ME = "11111111-1111-1111-1111-111111111111";
const THEM = "22222222-2222-2222-2222-222222222222";

jest.mock("../../src/config/redis", () => {
  const { EventEmitter } = require("node:events");
  const fake = require("../helpers/fake-redis").createFakeRedis();
  const bus = Object.assign(new EventEmitter(), { subscribe: async () => {} });
  return { getClient: () => fake, getSubscriber: () => bus, createConnection: () => { throw new Error("one server only"); } };
});
const mockDb = { calls: new Map(), users: new Map() };
jest.mock("../../src/shared/cache/identity-cache", () => ({
  getAuthUser: jest.fn(async (_c, id) => mockDb.users.get(id) || null),
}));
jest.mock("../../src/services/tenant/registry.service", () => ({
  resolveByHost: async () => ({ slug: "acme", status: "LIVE" }),
  withTenantConnection: async (_tenant, _env, fn) => fn({
    query: async (sql, params) => {
      if (!/status IN \('RINGING','IN_CALL'\)/.test(sql)) return { rows: [] };
      const c = mockDb.calls.get(params[0]);
      if (!c || !["RINGING", "IN_CALL"].includes(c.status) || ![c.caller_id, c.callee_id].includes(params[1])) return { rows: [] };
      return { rows: [{ user_id: c.caller_id === params[1] ? c.callee_id : c.caller_id }] };
    },
  }),
}));

const { io: connect } = require("socket.io-client");
const { config } = require("../../src/config/env");
const callKey = require("../../src/modules/smartcomm/smartcomm.call.key");
const realtime = require("../../src/realtime");

let server;
let io;
let url;
const open = [];

beforeAll(async () => {
  server = http.createServer();
  io = realtime.initSocket(server);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  await new Promise((r) => io.close(r));
});
beforeEach(() => {
  mockDb.calls = new Map([
    [CALL, { caller_id: ME, callee_id: THEM, status: "IN_CALL" }],
    [OTHER, { caller_id: ME, callee_id: THEM, status: "IN_CALL" }],
  ]);
  mockDb.users = new Map([[ME, { user_id: ME, status: "ACTIVE" }], [THEM, { user_id: THEM, status: "ACTIVE" }]]);
});
afterEach(() => { for (const s of open.splice(0)) s.disconnect(); });

const key = (over = {}) => callKey.issue({ callId: CALL, userId: ME, slug: "acme", ...over });
const session = (userId) => jwt.sign({ typ: "access" }, config.JWT_ACCESS_SECRET, { subject: userId });

/** Connects, and keeps everything the server ever sends it. */
async function page(token) {
  const s = connect(url, { transports: ["websocket"], reconnection: false, auth: { token } });
  open.push(s);
  s.heard = [];
  s.onAny((event, payload) => s.heard.push([event, payload]));
  await new Promise((resolve, reject) => {
    s.once("connect", resolve);
    s.once("connect_error", reject);
  });
  return s;
}
const refusal = (token) => page(token).then(() => null, (err) => err.message);
const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));

test("a locked page hears its own call, in both directions, and nothing else", async () => {
  const locked = await page(key());
  const them = await page(session(THEM));
  await wait();
  expect(locked.heard).toEqual([]);

  them.emit("call:ready", { callId: CALL });
  await wait();
  expect(locked.heard).toEqual([["call:ready", { call_id: CALL }]]);

  them.heard.length = 0;
  locked.emit("call:offer", { callId: CALL, sdp: "v=0", round: 3 });
  await wait();
  expect(them.heard).toEqual([["call:offer", { call_id: CALL, sdp: "v=0", round: 3 }]]);

  // Another call of the same two people, a message, a ring, a notification.
  locked.heard.length = 0;
  them.emit("call:ready", { callId: OTHER });
  realtime.publishToCommsUser("acme", ME, "call:ringing", { call_id: OTHER, from: { name: "Somebody" } });
  realtime.publishToCommsUser("acme", ME, "notification:new", { title: "Payroll approved" });
  realtime.publishToUser("acme", "live", ME, "notification:new", { title: "Payroll approved" });
  realtime.publishToCommsUser("acme", ME, "call:ended", { call_id: CALL, reason: "hangup" });
  await wait();
  expect(locked.heard).toEqual([["call:ended", { call_id: CALL, reason: "hangup" }]]);
});

test("it hears that its call is recorded from now on, and not what is chosen about another one", async () => {
  const locked = await page(key());
  await wait();
  const on = { call_id: CALL, on: true, at: "2026-12-30T10:02:00.000Z", by: { user_id: THEM } };
  realtime.publishToCommsUser("acme", ME, "call:recording", { ...on, call_id: OTHER });
  realtime.publishToCommsUser("acme", ME, "call:recording", on);
  await wait();
  expect(locked.heard).toEqual([["call:recording", on]]);
});

test("it speaks for no other call, and joins no conversation", async () => {
  const locked = await page(key());
  const them = await page(session(THEM));
  await wait();
  them.heard.length = 0;
  locked.emit("call:offer", { callId: OTHER, sdp: "v=0" });
  locked.emit("channel:typing", "g1");
  const joined = await Promise.race([
    new Promise((r) => { locked.emit("channel:join", "g1", r); }),
    wait().then(() => "no answer"),
  ]);
  await wait();
  expect(joined).toBe("no answer");
  expect(them.heard).toEqual([]);
});

test("a signed-in page hears each signal once, with a locked one of the same person beside it", async () => {
  const signedIn = await page(session(ME));
  const locked = await page(key());
  const them = await page(session(THEM));
  await wait();
  signedIn.heard.length = 0;
  them.emit("call:offer", { callId: CALL, sdp: "v=0", round: 1 });
  await wait();
  const once = [["call:offer", { call_id: CALL, sdp: "v=0", round: 1 }]];
  expect(signedIn.heard).toEqual(once);
  expect(locked.heard).toEqual(once);
});

test("it is refused once the call is over, for a switched-off account, for another tenant, and for a stranger to the call", async () => {
  expect(await refusal(key({ slug: "somebody-else" }))).toBe("INVALID_TOKEN");
  expect(await refusal(`${key()}x`)).toBe("INVALID_TOKEN");
  expect(await refusal(key({ userId: "33333333-3333-3333-3333-333333333333" }))).toBe("USER_INACTIVE");
  mockDb.calls.get(CALL).status = "ENDED";
  expect(await refusal(key())).toBe("CALL_OVER");
  mockDb.calls.get(CALL).status = "IN_CALL";
  mockDb.users.get(ME).status = "DISABLED";
  expect(await refusal(key())).toBe("USER_INACTIVE");
});
