"use strict";
/**
 * The company wall (ACC-09), live: what is sent to an open conversation is not
 * sent to a member who may not see the person it is about.
 *
 * Each open app sits in one "deaf" room for every person hidden from it
 * (`hearOnly`), and `publish` leaves those rooms out. So the whole question, for
 * each kind of event, is whether it names the person. Each kind is sent here the
 * way the app sends it.
 */
const mockSent = [];
const mockHandlers = {};
jest.mock("socket.io", () => ({
  Server: function Server() {
    const chain = (to, except = []) => ({
      except: (r) => chain(to, [].concat(r)),
      emit: (event, payload) => mockSent.push({ to, except, event, payload }),
    });
    return { to: (r) => chain(r), adapter() {}, use() {}, on: (name, fn) => { mockHandlers[name] = fn; }, emit() {}, engine: { on() {} }, of: () => ({ adapter: { rooms: new Map() }, sockets: new Map() }) };
  },
}));
jest.mock("@socket.io/redis-adapter", () => ({ createAdapter: () => ({}) }));
jest.mock("../../src/config/redis", () => ({ getClient: () => ({}), createConnection: () => ({ subscribe: async () => {}, on() {}, duplicate: () => ({}) }) }));

const realtime = require("../../src/realtime");

const SUE = "5ee00000-0000-4000-8000-000000000001";
const ANN = "a0000000-0000-4000-8000-000000000001";
const GROUP = "90000000-0000-4000-8000-000000000001";
const deafTo = (id) => `t1:deaf:${id}`;

beforeAll(() => realtime.initSocket({}));
beforeEach(() => { mockSent.length = 0; });

/** Who the one event just sent was kept from. */
const keptFrom = () => {
  expect(mockSent).toHaveLength(1);
  return mockSent[0].except;
};

describe("an event about a hidden person is not sent to those who may not see them", () => {
  test.each([
    ["a message", "comms:message", { message: { message_id: "m", sender_user_id: SUE, body: "x" } }],
    ["an edit", "comms:message_edited", { message: { message_id: "m", sender_user_id: SUE } }],
    ["read", "comms:read", { user_id: SUE }],
    ["seen and delivered ticks", "comms:receipt", { user_id: SUE, kind: "READ" }],
    ["a reaction, though somebody seen reacted too", "comms:reaction", { message_id: "m", reactions: [{ emoji: "+", count: 2, users: [ANN, SUE] }] }],
  ])("%s", (_what, event, payload) => {
    realtime.publish("t1", "live", GROUP, event, { group_id: GROUP, ...payload });
    expect(keptFrom()).toContain(deafTo(SUE));
  });

  test("an event that names nobody says whose it is beside its payload, and does not send that", () => {
    realtime.publish("t1", "live", GROUP, "comms:message_deleted", { group_id: GROUP, message_id: "m" }, SUE);
    expect(keptFrom()).toEqual([deafTo(SUE)]);
    expect(mockSent[0].payload).toEqual({ group_id: GROUP, message_id: "m" });
  });

  test("somebody joined, left or was made admin: kept from those who may not see either person", () => {
    realtime.publish("t1", "live", GROUP, "comms:channel_updated", { group_id: GROUP, event_id: "e" }, [ANN, null, SUE]);
    expect(keptFrom()).toEqual([deafTo(ANN), deafTo(SUE)]);
  });

  test("with nobody named, everybody in the conversation hears it", () => {
    realtime.publish("t1", "live", GROUP, "comms:message_edited", { group_id: GROUP });
    expect(keptFrom()).toEqual([]);
  });
});

describe("the service says whose event it is when the event does not", () => {
  const source = require("fs").readFileSync(require.resolve("../../src/modules/smartcomm/smartcomm.service"), "utf8");
  // A new event that names nobody would tell the other side that something happened.
  test("every send names a person, says whose it is, or is on the list of those that need not", () => {
    const calls = [...source.matchAll(/^.*\brtPublish\((?!groupId, event, payload).*$/gm)].map((m) => m[0].trim());
    expect(calls.length).toBeGreaterThan(8);
    const SAY_NOBODY = [/groupsWithTask/]; // a task's card was changed: read again by each reader
    const silent = calls.filter((c) => !/user_id: |message: |reactions|\}, (m\.sender_user_id|\[)|\{$/.test(c) && !SAY_NOBODY.some((re) => re.test(c)));
    expect(silent).toEqual([]);
  });
});
