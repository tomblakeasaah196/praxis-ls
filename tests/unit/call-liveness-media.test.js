"use strict";

/**
 * Who decides that a call is over when nobody has said so (field notes FN-2
 * and FN-5): the SOUND, never who is online.
 *
 * Liveness used to answer "not gone" as soon as either person was online. So a
 * call nobody was on any more kept both people busy for up to 30 minutes when
 * one of them merely had Praxis open (measured 29/12/2026), and 3 minutes when
 * both were away.
 *
 * Each browser beats over HTTP, every 20 s, while its sound is up. The rule:
 *   1. no beat from EITHER side for 75 s, counted from the answer if there was
 *      never one, whoever is online;
 *   2. confirmed by a second check 30 s later, so a worker that was itself away
 *      never ends a healthy call;
 *   3. and only for time in which a server was there to hear a beat;
 *   4. if Redis cannot be read, nothing is ended.
 *
 * No database: `livenessVerdict` is reached through the exported
 * `checkLiveness`, with the repo read faked. Redis is the in-memory stand-in.
 */

jest.mock("../../src/config/redis", () => {
  const fake = require("../helpers/fake-redis").createFakeRedis();
  return { getClient: () => fake, __fake: fake };
});
jest.mock("../../src/jobs/queue-producer", () => ({ enqueue: jest.fn(async () => null) }));
jest.mock("../../src/realtime", () => ({ publishToUser: jest.fn(), publishToCommsUser: jest.fn(), publish: jest.fn() }));
// The event and audit writes are another suite's subject; here they would only
// pull a real database in behind the one decision under test.
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => null),
  audit: jest.fn(async () => null),
  resolveActorId: jest.fn(() => null),
}));

const redis = require("../../src/config/redis").__fake;
const repo = require("../../src/modules/smartcomm/smartcomm.call.repo");
const service = require("../../src/modules/smartcomm/smartcomm.call.service");

const SLUG = "fn2tenant";
const CALL = "11111111-1111-1111-1111-111111111111";
const CALLER = "aaaaaaaa-0000-0000-0000-000000000001";
const CALLEE = "bbbbbbbb-0000-0000-0000-000000000002";

const tenantMeta = { slug: SLUG };
/** Enough of a pg client for the paths that survive the mocks above. */
const db = { query: async () => ({ rows: [] }) };
const liveCall = {
  call_id: CALL,
  caller_id: CALLER,
  callee_id: CALLEE,
  status: "IN_CALL",
  connected_at: new Date(Date.now() - 60_000).toISOString(),
};

const MEDIA = (uid) => `presence:media:${SLUG}:live:${uid}`;
const liveness = () => service.checkLiveness(db, { callId: CALL, tenantMeta, env: "live" });

describe("a call nobody is on ends, whoever is online", () => {
  let endSpy;
  let now;
  const { enqueue } = require("../../src/jobs/queue-producer");
  /** Let `ms` pass, for the code and for Redis's own expiry alike. */
  const pass = (ms) => { now += ms; };
  const nextCheckIn = () => {
    const jobs = enqueue.mock.calls.filter((c) => c[0] === "comms-call-clock" && c[1] === "liveness");
    return jobs.length ? jobs[jobs.length - 1][3].delay : null;
  };

  beforeEach(async () => {
    now = Date.now();
    jest.spyOn(Date, "now").mockImplementation(() => now);
    redis._reset();
    enqueue.mockClear();
    // A server has been there all along to hear a beat.
    await redis.set("presence:serving", String(now - 3_600_000));
    // Answered five minutes ago.
    jest.spyOn(repo, "findCall").mockImplementation(async () => ({
      ...liveCall, connected_at: new Date(start - 300_000).toISOString(),
    }));
    // The transition is the thing under test: did the verdict decide to end it?
    endSpy = jest.spyOn(repo, "transition").mockResolvedValue({ ...liveCall, status: "ENDED" });
    start = now;
  });
  let start;
  afterEach(() => jest.restoreAllMocks());

  it("ends it after 75 s of silence and a second look 30 s later, though one of them has Praxis open", async () => {
    await redis.zadd(`presence:${SLUG}:live:${CALLER}`, now + 1_900_000, "an-open-tab");
    expect(await liveness()).toMatchObject({ moved: false });
    expect(endSpy).not.toHaveBeenCalled();
    expect(nextCheckIn()).toBeGreaterThanOrEqual(30_000);
    expect(nextCheckIn()).toBeLessThan(31_000);

    pass(30_500);
    expect(await liveness()).toEqual({ moved: true });
    expect(endSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: "ENDED", fields: expect.objectContaining({ end_reason: "disconnected" }) }),
    );
  });

  it("a second look that comes at once is not a second look", async () => {
    await liveness();
    pass(5_000);
    expect(await liveness()).toMatchObject({ moved: false });
    expect(endSpy).not.toHaveBeenCalled();
  });

  it("keeps the call while either side's sound is up, and looks again when that beat has run out", async () => {
    await redis.set(MEDIA(CALLEE), CALL, "EX", 75);
    pass(10_000);
    expect(await liveness()).toMatchObject({ moved: false });
    expect(nextCheckIn()).toBeGreaterThanOrEqual(65_000);
    expect(nextCheckIn()).toBeLessThan(66_000);
  });

  it("a beat between the two looks starts the count again: a server that was away ended nothing", async () => {
    await liveness();
    pass(20_000);
    await redis.set(MEDIA(CALLER), CALL, "EX", 75);
    pass(10_500);
    expect(await liveness()).toMatchObject({ moved: false });
    // The sound then really stops: it takes the full 75 s and two looks again.
    pass(75_500);
    expect(await liveness()).toMatchObject({ moved: false });
    expect(endSpy).not.toHaveBeenCalled();
    pass(30_500);
    expect(await liveness()).toEqual({ moved: true });
  });

  it("a first look from long ago does not count: the worker was away in between", async () => {
    await liveness();
    pass(10 * 60_000);
    expect(await liveness()).toMatchObject({ moved: false });
    expect(endSpy).not.toHaveBeenCalled();
  });

  it("silence counts only while a server was there to hear a beat", async () => {
    // Every API process was down, and one has been back for 20 s.
    await redis.set("presence:serving", String(now - 20_000));
    expect(await liveness()).toMatchObject({ moved: false });
    expect(nextCheckIn()).toBeGreaterThanOrEqual(55_000);
    pass(30_500);
    expect(await liveness()).toMatchObject({ moved: false });
    expect(endSpy).not.toHaveBeenCalled();
    // None at all is there now.
    await redis.del("presence:serving");
    pass(10 * 60_000);
    await liveness();
    pass(30_500);
    expect(await liveness()).toMatchObject({ moved: false });
    expect(endSpy).not.toHaveBeenCalled();
  });

  it("counts from the answer when there was never a beat", async () => {
    repo.findCall.mockResolvedValue({ ...liveCall, connected_at: new Date(now - 60_000).toISOString() });
    expect(await liveness()).toMatchObject({ moved: false });
    expect(nextCheckIn()).toBeGreaterThanOrEqual(15_000);
    expect(nextCheckIn()).toBeLessThan(16_000);
  });

  it("ignores a beat left over from a different call", async () => {
    await redis.set(MEDIA(CALLER), "99999999-9999-9999-9999-999999999999");
    await liveness();
    pass(30_500);
    expect(await liveness()).toEqual({ moved: true });
  });

  it("ends nothing it cannot read Redis for", async () => {
    await liveness();
    pass(30_500);
    redis._state.fail = true;
    try {
      expect(await liveness()).toMatchObject({ moved: false });
      expect(endSpy).not.toHaveBeenCalled();
    } finally {
      redis._state.fail = false;
    }
  });
});

describe("the media beat itself", () => {
  afterEach(() => jest.restoreAllMocks());

  it("is refused for somebody who is not in the call", async () => {
    jest.spyOn(repo, "findCall").mockResolvedValue(liveCall);
    await expect(service.recordMediaBeat(db, {
      id: CALL, actor: { user_id: "cccccccc-0000-0000-0000-000000000003" }, tenantMeta, env: "live",
    })).rejects.toMatchObject({ status: 404 });
  });

  it("records nothing for a call that is no longer in progress", async () => {
    jest.spyOn(repo, "findCall").mockResolvedValue({ ...liveCall, status: "ENDED" });
    const out = await service.recordMediaBeat(db, {
      id: CALL, actor: { user_id: CALLER }, tenantMeta, env: "live",
    });
    expect(out.recorded).toBe(false);
    expect(await redis.get(`presence:media:${SLUG}:live:${CALLER}`)).toBeFalsy();
  });

  it("records a participant's beat against the call they are in", async () => {
    jest.spyOn(repo, "findCall").mockResolvedValue(liveCall);
    const out = await service.recordMediaBeat(db, {
      id: CALL, actor: { user_id: CALLER }, tenantMeta, env: "live",
    });
    expect(out.recorded).toBe(true);
    expect(await redis.get(`presence:media:${SLUG}:live:${CALLER}`)).toBe(CALL);
  });
});
