"use strict";
/**
 * Calls audit D2 and §4: one limiter per provider key, shared by every
 * worker; a fair share per tenant, so one tenant's backlog cannot starve
 * another's transcripts; and when Redis is down, the same limits per process
 * — fail safe, never unlimited.
 */
jest.mock("../../src/config/logger", () => ({
  logger: { warn: jest.fn(), info: jest.fn(), debug: jest.fn(), error: jest.fn() },
}));
const { logger } = require("../../src/config/logger");
const { createFakeRedis } = require("../helpers/fake-redis");
const gate = require("../../src/modules/smartcomm/smartcomm.call.gate");

const T0 = Date.parse("2026-09-25T10:00:10Z");
let redis;
beforeEach(() => {
  redis = createFakeRedis({ now: () => T0 });
  gate.resetLocalForTests();
  logger.warn.mockClear();
});

describe("the per-tenant fair share", () => {
  const opts = { tenantPerMin: 12, tenantBurst: 20, now: T0 };

  test("a burst goes straight through, then parts are spaced at the tenant's rate", async () => {
    const waits = [];
    for (let i = 0; i < 25; i += 1) waits.push(await gate.reserveTenantSlot(redis, { slug: "busy", ...opts }));
    expect(waits.slice(0, 20).every((w) => w === 0)).toBe(true);
    expect(waits.slice(20)).toEqual([5000, 10000, 15000, 20000, 25000]);
  });

  test("2,000 queued parts at one tenant do not delay another tenant's first part", async () => {
    for (let i = 0; i < 2000; i += 1) await gate.reserveTenantSlot(redis, { slug: "busy", ...opts });
    expect(await gate.reserveTenantSlot(redis, { slug: "quiet", ...opts })).toBe(0);
    // …and the busy tenant's 2,001st part waits its own turn, ~166 minutes out.
    const w = await gate.reserveTenantSlot(redis, { slug: "busy", ...opts });
    expect(w).toBeGreaterThan(160 * 60_000);
  });

  test("each part gets its own slot: no two waits are the same, so nothing churns", async () => {
    for (let i = 0; i < 20; i += 1) await gate.reserveTenantSlot(redis, { slug: "t", ...opts });
    const waits = [];
    for (let i = 0; i < 50; i += 1) waits.push(await gate.reserveTenantSlot(redis, { slug: "t", ...opts }));
    expect(new Set(waits).size).toBe(50);
  });

  test("Redis down: the same share per process, never unlimited, logged at WARN", async () => {
    redis._state.fail = true;
    const waits = [];
    for (let i = 0; i < 22; i += 1) waits.push(await gate.reserveTenantSlot(redis, { slug: "busy", ...opts }));
    expect(waits.slice(0, 20).every((w) => w === 0)).toBe(true);
    expect(waits[20]).toBe(5000);
    expect(waits[21]).toBe(10000);
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe("the provider limiters", () => {
  const lim = { groqRpm: 3, groqAudioPerHour: 400, geminiRpm: 2, now: T0 };

  test("Groq while it has room, then Gemini, then nobody (with the wait to the next minute)", async () => {
    const lanes = [];
    for (let i = 0; i < 6; i += 1) lanes.push((await gate.route(redis, { seconds: 100, ...lim })).provider);
    expect(lanes).toEqual(["groq", "groq", "groq", "gemini", "gemini", null]);
    const none = await gate.route(redis, { seconds: 100, ...lim });
    expect(none.retryInMs).toBe(60_000 - (T0 % 60_000) + 250);
  });

  test("Groq's audio-seconds an hour is a limit too: a full hour sends parts to Gemini", async () => {
    expect((await gate.route(redis, { seconds: 120, ...lim, groqRpm: 100 })).provider).toBe("groq");
    expect((await gate.route(redis, { seconds: 120, ...lim, groqRpm: 100 })).provider).toBe("groq");
    expect((await gate.route(redis, { seconds: 120, ...lim, groqRpm: 100 })).provider).toBe("groq");
    expect((await gate.route(redis, { seconds: 120, ...lim, groqRpm: 100 })).provider).toBe("gemini");
  });

  test("a refused take does not use up the window", async () => {
    for (let i = 0; i < 3; i += 1) await gate.takeProvider(redis, "groq", { seconds: 1, ...lim });
    expect(await gate.takeProvider(redis, "groq", { seconds: 1, ...lim })).toBe(false);
    const minute = Math.floor(T0 / 60_000);
    expect(await redis.get(gate.keys.RPM_KEY("groq", minute))).toBe("3");
  });

  test("the limit is shared: two workers on one Redis take from one window", async () => {
    const w1 = gate.takeProvider;
    let taken = 0;
    for (let i = 0; i < 10; i += 1) if (await w1(redis, "gemini", lim)) taken += 1;
    expect(taken).toBe(2);
  });

  test("Redis down: per-process windows with the same limits, never unlimited", async () => {
    redis._state.fail = true;
    const lanes = [];
    for (let i = 0; i < 6; i += 1) lanes.push((await gate.route(redis, { seconds: 100, ...lim })).provider);
    expect(lanes).toEqual(["groq", "groq", "groq", "gemini", "gemini", null]);
  });
});

describe("calls of two go first (group calls, G4)", () => {
  const lim = { groqRpm: 10, groqAudioPerHour: 1800, geminiRpm: 10, now: T0 };
  const two = (seconds) => gate.route(redis, { seconds, ...lim });
  const group = (seconds) => gate.route(redis, { seconds, group: true, ...lim });

  test("groups use up to their share of the hour, and the rest is there for a call of two", async () => {
    const asked = [];
    for (let i = 0; i < 12; i += 1) asked.push((await gate.route(redis, { seconds: 120, group: true, ...lim, groqRpm: 1000, geminiRpm: 1000 })).provider);
    expect(asked.filter((p) => p === "groq")).toHaveLength((1800 * gate.GROUP_SHARE) / 120);
    expect(await two(120)).toEqual({ provider: "groq" });
  });

  test("the same for the minute, on both services", async () => {
    const asked = [];
    for (let i = 0; i < 20; i += 1) asked.push((await group(1)).provider);
    expect(asked.filter((p) => p === "groq")).toHaveLength(6);
    expect(asked.filter((p) => p === "gemini")).toHaveLength(6);
    expect(asked[19]).toBeNull();
    expect(await two(1)).toEqual({ provider: "groq" });
  });

  test("a call of two may use everything, groups or not", async () => {
    const asked = [];
    for (let i = 0; i < 11; i += 1) asked.push((await two(1)).provider);
    expect(asked.slice(0, 10).every((p) => p === "groq")).toBe(true);
    expect(asked[10]).toBe("gemini");
  });
});

describe("a service that says it is full (429)", () => {
  const lim = { groqRpm: 10, groqAudioPerHour: 7200, geminiRpm: 10 };

  test("is not asked again before it said, whatever we counted; the other one is", async () => {
    await gate.markFull(redis, "groq", 90_000, T0);
    expect(await gate.route(redis, { seconds: 1, ...lim, now: T0 + 1000 })).toEqual({ provider: "gemini", groqFull: true });
    expect(await gate.fullForMs(redis, "groq", T0 + 1000)).toBe(89_000);
    expect(await gate.route(redis, { seconds: 1, ...lim, now: T0 + 91_000 })).toEqual({ provider: "groq" });
  });

  test("the same without Redis, in this process", async () => {
    redis._state.fail = true;
    await gate.markFull(redis, "groq", 90_000, T0);
    expect((await gate.route(redis, { seconds: 1, ...lim, now: T0 })).provider).toBe("gemini");
  });

  test("until when: its header, else its words, and never more than an hour", () => {
    const of = (headers, message = "429") => gate.retryAfterMs(Object.assign(new Error(message), { headers }));
    expect(of({ "retry-after": "95" })).toBe(95_000);
    expect(of(new Map([["retry-after", "12"]]))).toBe(12_000);
    expect(gate.retryAfterMs({ response: { status: 429, headers: { "retry-after": "7" } } })).toBe(7000);
    expect(of({}, "Rate limit reached: Limit 7200, Used 7190. Please try again in 1m15.5s.")).toBe(75_500);
    expect(of({}, "Please try again in 1h2m.")).toBe(3_600_000);
    expect(of({}, "Please try again in 12m0.4s.")).toBe(720_400);
    expect(of({}, "Please try again in 250ms.")).toBe(1000);
    expect(of({ "retry-after": "86000" })).toBe(3_600_000);
    expect([gate.retryAfterMs(new Error("429")), gate.retryAfterMs(null)]).toEqual([null, null]);
  });

  describe.each([["with Redis", false], ["without Redis, in this process", true]])("one that does not say until when, %s", (_name, fail) => {
    const no = (headers = {}) => Object.assign(new Error("429"), { status: 429, headers });
    beforeEach(() => { redis._state.fail = fail; });
    /** Refused at every moment it is asked again: how long it is left alone each time. */
    const waits = async (from, times) => {
      const out = [];
      for (let at = from, i = 0; i < times; i += 1) {
        await gate.refused(redis, "groq", no(), at);
        out.push(await gate.fullForMs(redis, "groq", at));
        at += out[i] + 1;
      }
      return out;
    };

    test("a minute, then twice as long each time, to an hour; and from the start once it has answered", async () => {
      expect(await waits(T0, 9)).toEqual([1, 2, 4, 8, 16, 32, 60, 60, 60].map((m) => m * 60_000));
      await gate.answered(redis, "groq");
      expect(await waits(T0 + 24 * 3_600_000, 2)).toEqual([60_000, 120_000]);
    });

    test("four requests that were on their way together are one refusal; a time it names itself wins", async () => {
      for (let i = 0; i < 4; i += 1) await gate.refused(redis, "groq", no(), T0 + i);
      expect(await gate.fullForMs(redis, "groq", T0)).toBe(60_000);
      await gate.refused(redis, "groq", no({ "retry-after": "600" }), T0 + 5);
      expect(await gate.fullForMs(redis, "groq", T0 + 5)).toBe(600_000);
      expect(await gate.fullForMs(redis, "gemini", T0 + 5)).toBe(0);
    });
  });
});
