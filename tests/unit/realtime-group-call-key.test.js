"use strict";
/**
 * A locked page on a group call (guide §3.10, §0.1 point 9): the key to the
 * call opens the live connection for that call only, and it hears who is there
 * by number. A screen that shows no name is sent none. A REAL socket.io server
 * and client, as in realtime-call-key-socket.test.js: what a page hears is what
 * the server really sends it.
 */
const http = require("http");
const jwt = require("jsonwebtoken");

const CALL = "55555555-5555-5555-5555-555555555555";
const OTHER = "66666666-6666-6666-6666-666666666666";
const ME = "11111111-1111-1111-1111-111111111111";

jest.mock("../../src/config/redis", () => {
  const { EventEmitter } = require("node:events");
  const fake = require("../helpers/fake-redis").createFakeRedis();
  const bus = Object.assign(new EventEmitter(), { subscribe: async () => {} });
  return { getClient: () => fake, getSubscriber: () => bus, createConnection: () => { throw new Error("one server only"); } };
});
jest.mock("../../src/shared/cache/identity-cache", () => ({
  getAuthUser: jest.fn(async (_c, id) => ({ user_id: id, status: "ACTIVE" })),
}));
/** On the group: who came in, and is not taken out, while it lives. */
const mockOn = { live: true };
jest.mock("../../src/services/tenant/registry.service", () => ({
  resolveByHost: async () => ({ slug: "acme", status: "LIVE" }),
  withTenantConnection: async (_tenant, _env, fn) => fn({
    query: async (sql) => ({ rows: mockOn.live && /comms_call_participant/.test(sql) ? [{ "?column?": 1 }] : [] }),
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
afterAll(async () => { await new Promise((r) => io.close(r)); });
beforeEach(() => { mockOn.live = true; });
afterEach(() => { for (const s of open.splice(0)) s.disconnect(); });

async function page(token) {
  const s = connect(url, { transports: ["websocket"], reconnection: false, auth: { token } });
  open.push(s);
  s.heard = [];
  s.onAny((event, payload) => s.heard.push([event, payload]));
  await new Promise((resolve, reject) => { s.once("connect", resolve); s.once("connect_error", reject); });
  return s;
}
const key = () => callKey.issue({ callId: CALL, userId: ME, slug: "acme" });
const session = () => jwt.sign({ typ: "access" }, config.JWT_ACCESS_SECRET, { subject: ME });
const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const say = (event, payload) => realtime.publishToCommsUser("acme", ME, event, payload);

const STATE = {
  call_id: CALL, rev: 7, status: "IN_CALL", channel_name: "Payroll 2026", host_id: ME,
  people: [
    { user_id: ME, seat: 1, name: "Ann Mbah", avatar_url: "/a.png", state: "JOINED", in_room: true },
    { user_id: OTHER, seat: 2, name: "Bob Tagne", avatar_url: "/b.png", state: "RINGING", in_room: false },
  ],
};

test("it hears who is there by number, and a signed-in page beside it hears the names", async () => {
  const locked = await page(key());
  const mine = await page(session());
  await wait();
  mine.heard.length = 0;
  say("call:group_state", STATE);
  say("call:group_notice", { call_id: CALL, what: "added", at: "2026-12-30T10:00:00.000Z", name: "Bob Tagne", by: "Ann Mbah" });
  say("call:group_ended", { call_id: CALL, status: "ENDED", reason: "ended_by_host" });
  await wait();
  expect(mine.heard.map(([event]) => event)).toEqual(["call:group_state", "call:group_notice", "call:group_ended"]);
  expect(mine.heard[0][1]).toEqual(STATE);
  expect(locked.heard).toEqual([
    ["call:group_state", {
      ...STATE, channel_name: null,
      people: [{ user_id: ME, seat: 1, state: "JOINED", in_room: true }, { user_id: OTHER, seat: 2, state: "RINGING", in_room: false }],
    }],
    ["call:group_notice", { call_id: CALL, what: "added", at: "2026-12-30T10:00:00.000Z" }],
    ["call:group_ended", { call_id: CALL, status: "ENDED", reason: "ended_by_host" }],
  ]);
  expect(JSON.stringify(locked.heard)).not.toMatch(/Mbah|Tagne|Payroll|\.png/);
});

test("nothing of another call, and no ring", async () => {
  const locked = await page(key());
  await wait();
  say("call:group_state", { ...STATE, call_id: OTHER });
  say("call:group_ringing", { call_id: CALL, from: { name: "Ann Mbah" } });
  say("notification:new", { title: "Payroll approved" });
  await wait();
  expect(locked.heard).toEqual([]);
});

test("whoever was taken out, or whose call is over, opens nothing with the key", async () => {
  mockOn.live = false;
  await expect(page(key())).rejects.toThrow("CALL_OVER");
});
