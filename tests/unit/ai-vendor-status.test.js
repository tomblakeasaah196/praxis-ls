"use strict";
/**
 * `vendor-status`: what each AI vendor last did on a real call, kept in Redis
 * so both API containers see it, read by the admin console's AI providers card.
 */
const mockStore = new Map();
const mockRedis = {
  set: jest.fn(async (k, v) => {
    mockStore.set(k, v);
    return "OK";
  }),
  mget: jest.fn(async (keys) => keys.map((k) => (mockStore.has(k) ? mockStore.get(k) : null))),
};
let mockRedisUp = true;
jest.mock("../../src/config/redis", () => ({
  getClient: () => {
    if (!mockRedisUp) throw new Error("redis not initialised");
    return mockRedis;
  },
}));

const status = require("../../src/services/ai/vendor-status");

const flush = () => new Promise((r) => setImmediate(r));

beforeEach(() => {
  mockStore.clear();
  jest.clearAllMocks();
  status._reset();
  mockRedisUp = true;
});

test("a failure is kept with the vendor's own words, its status and a 14-day expiry", async () => {
  status.noteFailure("anthropic", { status: 400, message: "tools.3.custom.input_schema:\n bad", streaming: true, now: Date.UTC(2026, 11, 4, 5, 38) });
  await flush();
  expect(mockRedis.set).toHaveBeenCalledWith(`${status.PREFIX}:fail:anthropic`, expect.any(String), "EX", 14 * 24 * 3600);
  const out = await status.read(["anthropic", "gemini"]);
  expect(out).toEqual({
    anthropic: {
      last_ok_at: null,
      last_failure: { at: "2026-12-04T05:38:00.000Z", status: 400, message: "tools.3.custom.input_schema: bad", streaming: true },
    },
  });
});

test("a success is written at most once a minute per vendor", async () => {
  const t0 = Date.UTC(2026, 11, 4, 6, 0);
  status.noteSuccess("gemini", { now: t0 });
  status.noteSuccess("gemini", { now: t0 + 30 * 1000 });
  status.noteSuccess("gemini", { now: t0 + 61 * 1000 });
  await flush();
  expect(mockRedis.set).toHaveBeenCalledTimes(2);
  const out = await status.read(["gemini"]);
  expect(out.gemini.last_ok_at).toBe(new Date(t0 + 61 * 1000).toISOString());
});

test("with Redis down nothing throws: notes are skipped and the card reads no activity", async () => {
  mockRedisUp = false;
  expect(() => status.noteFailure("anthropic", { status: 500, message: "x" })).not.toThrow();
  expect(() => status.noteSuccess("anthropic")).not.toThrow();
  await expect(status.read(["anthropic"])).resolves.toEqual({});
});

test("a malformed entry reads as no failure, never an error", async () => {
  mockStore.set(`${status.PREFIX}:fail:gemini`, "{not json");
  mockStore.set(`${status.PREFIX}:ok:gemini`, "2026-12-04T06:00:00.000Z");
  await expect(status.read(["gemini"])).resolves.toEqual({ gemini: { last_ok_at: "2026-12-04T06:00:00.000Z", last_failure: null } });
});
