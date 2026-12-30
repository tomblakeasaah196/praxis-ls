"use strict";
/**
 * "This process is here to hear a call's beats" is said every 15 seconds, for as
 * long as the live connection is open. Left running, the beat went on after its
 * test file had ended and failed whichever file came next.
 */
const mockServing = jest.fn(async () => {});
const mockRedis = { getClient: jest.fn(() => ({ the: "client" })) };
jest.mock("../../src/config/redis", () => ({
  getClient: () => mockRedis.getClient(),
  createConnection: () => ({ subscribe: async () => {}, on() {}, duplicate: () => ({ on() {} }) }),
}));
jest.mock("@socket.io/redis-adapter", () => ({ createAdapter: () => require("socket.io-adapter").Adapter }));

const http = require("http");
const presence = require("../../src/modules/smartcomm/smartcomm.presence");
const { logger } = require("../../src/config/logger");
const realtime = require("../../src/realtime");

const BEAT = presence.PRESENCE.servingBeatMs;
let io;

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
  mockServing.mockClear();
  mockRedis.getClient.mockImplementation(() => ({ the: "client" }));
  jest.spyOn(presence, "markServing").mockImplementation(mockServing);
  io = realtime.initSocket(http.createServer());
});
afterEach(async () => {
  await new Promise((r) => io.close(() => r()));
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test("said at once, then with every beat", async () => {
  expect(mockServing).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(BEAT * 3);
  expect(mockServing).toHaveBeenCalledTimes(4);
  expect(mockServing).toHaveBeenLastCalledWith({ the: "client" });
});

test("closed, it is not said again", async () => {
  await new Promise((r) => io.close(() => r()));
  mockServing.mockClear();
  await jest.advanceTimersByTimeAsync(BEAT * 3);
  expect(mockServing).not.toHaveBeenCalled();
});

test("a beat that cannot reach the cache is noted, and the next one is said", async () => {
  const warned = jest.spyOn(logger, "warn").mockImplementation(() => {});
  mockRedis.getClient.mockImplementationOnce(() => { throw new Error("the cache is away"); });
  mockServing.mockClear();
  await jest.advanceTimersByTimeAsync(BEAT);
  expect(mockServing).not.toHaveBeenCalled();
  expect(warned).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(BEAT);
  expect(mockServing).toHaveBeenCalledTimes(1);
});
