"use strict";
/**
 * Group calls G1: the only file that speaks to the call server.
 *
 * What these hold is what testing against a real LiveKit 1.14.1 found
 * (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.3, §3.6 and §6):
 * an empty list of rights means "everything", an empty list of people does not
 * mean "nobody", and a server that hangs must not hold us.
 */
jest.mock("../../src/config/env", () => {
  const real = jest.requireActual("../../src/config/env");
  return { ...real, config: { ...real.config } };
});
const mockApi = {
  listRooms: jest.fn(), createRoom: jest.fn(), deleteRoom: jest.fn(), listParticipants: jest.fn(),
  updateParticipant: jest.fn(), mutePublishedTrack: jest.fn(), removeParticipant: jest.fn(),
};
const mockMade = [];
jest.mock("livekit-server-sdk", () => {
  const real = jest.requireActual("livekit-server-sdk");
  return {
    ...real,
    RoomServiceClient: function RoomServiceClient(...args) {
      mockMade.push(args);
      return mockApi;
    },
  };
});
const mockRedis = { exists: jest.fn(async () => 0), set: jest.fn(), del: jest.fn() };
jest.mock("../../src/config/redis", () => ({ getClient: () => mockRedis }));

const { TokenVerifier, TrackSource } = require("livekit-server-sdk");
const { config } = require("../../src/config/env");
const room = require("../../src/modules/smartcomm/smartcomm.room.service");

const CALL = "11111111-1111-4111-8111-111111111111";
const ANA = "22222222-2222-4222-8222-222222222222";
const BEN = "33333333-3333-4333-8333-333333333333";
const SECRET = "a-secret-of-thirty-two-characters-or-more";
const missing = () => Object.assign(new Error("participant does not exist"), { status: 404, code: "not_found" });

beforeEach(() => {
  Object.assign(config, { SFU_INTERNAL_URL: "http://sfu:7880", SFU_PUBLIC_URL: "", SFU_API_KEY: "praxis1", SFU_API_SECRET: SECRET });
  for (const f of Object.values(mockApi)) f.mockReset().mockResolvedValue([]);
  mockRedis.exists.mockReset().mockResolvedValue(0);
  room.forgetHealth();
});

describe("is there a call server", () => {
  test.each([["SFU_API_KEY"], ["SFU_API_SECRET"], ["SFU_INTERNAL_URL"]])("without %s there is none, and nobody is asked", async (key) => {
    config[key] = "";
    expect(room.configured()).toBe(false);
    expect(await room.healthy()).toBe(false);
    expect(await room.answering()).toBe(false);
    expect(mockApi.listRooms).not.toHaveBeenCalled();
    await expect(room.makeRoom({ callId: CALL })).rejects.toMatchObject({ code: "GROUP_CALLS_UNAVAILABLE", status: 503 });
  });

  test("a placeholder secret counts as none", () => {
    config.SFU_API_SECRET = "__set_me__";
    expect(room.configured()).toBe(false);
  });

  test("it is asked once for many people, and again after 15 seconds", async () => {
    expect(await Promise.all([room.healthy(), room.healthy(), room.healthy()])).toEqual([true, true, true]);
    expect(await room.healthy()).toBe(true);
    expect(mockApi.listRooms).toHaveBeenCalledTimes(1);
    expect(await room.healthy({ now: Date.now() + 15_001 })).toBe(true);
    expect(mockApi.listRooms).toHaveBeenCalledTimes(2);
  });

  test("an update holds new calls back; the watch still sees the server answering", async () => {
    mockRedis.exists.mockResolvedValue(1);
    expect(await room.healthy()).toBe(false);
    expect(await room.answering()).toBe(true);
  });

  test("the pause ends by itself after an hour", async () => {
    await room.pause(true, mockRedis);
    expect(mockRedis.set).toHaveBeenCalledWith(room.PAUSE_KEY, "1", "EX", 3600);
    await room.pause(false, mockRedis);
    expect(mockRedis.del).toHaveBeenCalledWith(room.PAUSE_KEY);
  });

  test("Redis in doubt does not switch group calls off", async () => {
    mockRedis.exists.mockRejectedValue(new Error("redis is away"));
    expect(await room.healthy()).toBe(true);
  });

  test("every request gives up after 3 seconds, and never tries another region", async () => {
    config.SFU_INTERNAL_URL = "http://moved:7880"; // a new address is a new client
    await room.rooms();
    expect(mockMade[mockMade.length - 1]).toEqual(["http://moved:7880", "praxis1", SECRET, { requestTimeout: 3, failover: false }]);
  });

  test("a failure says one plain thing, without the server's own words", async () => {
    mockApi.createRoom.mockRejectedValue(new Error("connect ECONNREFUSED 172.18.0.9:7880"));
    const err = await room.makeRoom({ callId: CALL }).catch((e) => e);
    expect(err).toMatchObject({ code: "GROUP_CALLS_UNAVAILABLE", status: 503 });
    expect(err.message).not.toMatch(/ECONN|172\./);
  });

  test("a 404 from something that is not the call server is a failure, never 'already closed'", async () => {
    const wrongAddress = Object.assign(new Error(""), { name: "Not Found", status: 404 });
    for (const [method, order] of [
      ["deleteRoom", () => room.closeRoom(CALL)],
      ["createRoom", () => room.makeRoom({ callId: CALL })],
      ["removeParticipant", () => room.remove({ callId: CALL, userId: "u" })],
      ["updateParticipant", () => room.setRights({ callId: CALL, userId: "u", rights: { canPublish: false } })],
    ]) {
      mockApi[method].mockRejectedValueOnce(wrongAddress);
      await expect(order()).rejects.toMatchObject({ code: "GROUP_CALLS_UNAVAILABLE", status: 503 });
    }
  });

  test("the address given to browsers: none by default, or the one of a server of its own", () => {
    expect(room.publicUrl()).toBeNull();
    config.SFU_PUBLIC_URL = "wss://calls.example.com/";
    expect(room.publicUrl()).toBe("wss://calls.example.com");
  });
});

describe("rights: an empty list means everything to LiveKit, so it is never sent open", () => {
  const cases = [
    ["a colleague", {}, ANA, true, [TrackSource.MICROPHONE]],
    ["the one showing a screen", { presenter_id: ANA }, ANA, true, [TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE]],
    ["someone else while Ana shows", { presenter_id: ANA }, BEN, true, [TrackSource.MICROPHONE]],
    ["a colleague, microphones locked", { mics_locked: true, host_id: BEN }, ANA, false, []],
    ["the host, microphones locked", { mics_locked: true, host_id: BEN }, BEN, true, [TrackSource.MICROPHONE]],
    ["a presenter, microphones locked", { mics_locked: true, host_id: BEN, presenter_id: ANA }, ANA, true, [TrackSource.SCREEN_SHARE]],
  ];
  test.each(cases)("%s", (_who, call, user_id, canPublish, canPublishSources) => {
    expect(room.rightsOf(call, { user_id })).toEqual({ canPublish, canPublishSources, canSubscribe: true, canPublishData: true });
  });

  test("nobody at all is presenter when the call has none", () => {
    expect(room.rightsOf({ presenter_id: undefined }, { user_id: undefined }).canPublishSources).toEqual([TrackSource.MICROPHONE]);
  });

  test("a pass with an open, empty list is refused before it is made", async () => {
    await expect(room.passFor({ callId: CALL, userId: ANA, rights: { canPublish: true, canPublishSources: [] } })).rejects.toThrow(/rightsOf/);
    await expect(room.passFor({ callId: CALL, userId: ANA })).rejects.toThrow(/rightsOf/);
  });
});

describe("a pass", () => {
  test("opens this call's room only, for this person, ten minutes, and carries ids alone", async () => {
    const jwt = await room.passFor({ callId: CALL, userId: ANA, rights: room.rightsOf({}, { user_id: ANA }) });
    const seen = await new TokenVerifier("praxis1", SECRET).verify(jwt);
    expect(seen.sub).toBe(ANA);
    expect(seen.video).toEqual({
      roomJoin: true, room: CALL, canPublish: true, canPublishSources: ["microphone"], canSubscribe: true, canPublishData: true,
    });
    expect(seen.exp - seen.nbf).toBe(600);
    expect(Object.keys(seen).sort()).toEqual(["exp", "iss", "nbf", "sub", "video"]);
  });

  test("with everything closed, it says so in words LiveKit understands", async () => {
    const jwt = await room.passFor({ callId: CALL, userId: ANA, rights: room.rightsOf({ mics_locked: true, host_id: BEN }, { user_id: ANA }) });
    expect((await new TokenVerifier("praxis1", SECRET).verify(jwt)).video.canPublish).toBe(false);
  });
});

describe("rooms and the people in them", () => {
  test("a room is made for this call, closes by itself, and takes no more people than allowed", async () => {
    await room.makeRoom({ callId: CALL });
    expect(mockApi.createRoom).toHaveBeenCalledWith({ name: CALL, emptyTimeout: 120, departureTimeout: 60, maxParticipants: config.GROUP_CALL_MAX_PEOPLE });
  });

  test("no such room is null, and is not the same as nobody in it", async () => {
    expect(await room.people(CALL)).toBeNull();
    expect(mockApi.listParticipants).not.toHaveBeenCalled();
    mockApi.listRooms.mockResolvedValue([{ name: CALL, numParticipants: 0, creationTime: 1n }]);
    expect(await room.people(CALL)).toEqual([]);
  });

  test("rights, removal and closing say false for someone or something that is not there", async () => {
    for (const f of [mockApi.updateParticipant, mockApi.removeParticipant, mockApi.deleteRoom]) f.mockRejectedValue(missing());
    expect(await room.setRights({ callId: CALL, userId: ANA, rights: room.rightsOf({}, { user_id: ANA }) })).toBe(false);
    expect(await room.remove({ callId: CALL, userId: ANA })).toBe(false);
    expect(await room.closeRoom(CALL)).toBe(false);
  });

  test("taking someone out also cancels the pass already in their hands", async () => {
    await room.remove({ callId: CALL, userId: ANA, now: 1_700_000_000_400 });
    expect(mockApi.removeParticipant).toHaveBeenCalledWith(CALL, ANA, { revokeTokenTs: 1_700_000_001n });
  });

  // Measured against LiveKit 1.14.1: a removal that crosses the page's own leaving
  // gets no answer for three seconds, and the pass opens the room afterwards. The
  // second request answers in 5 ms, and the pass is refused.
  const noAnswer = [
    ["LiveKit gives up", () => Object.assign(new Error("request timed out"), { status: 408, code: "deadline_exceeded" })],
    ["LiveKit finds nobody", () => Object.assign(new Error("no response from servers"), { status: 503, code: "unavailable" })],
    ["our own limit is first", () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError", code: 23 })],
  ];
  test.each(noAnswer)("taking out somebody who is just leaving is asked again, so that their pass dies: %s", async (_when, error) => {
    mockApi.removeParticipant.mockRejectedValueOnce(error());
    expect(await room.remove({ callId: CALL, userId: ANA, now: 1_700_000_000_400 })).toBe(true);
    expect(mockApi.removeParticipant.mock.calls).toEqual(Array(2).fill([CALL, ANA, { revokeTokenTs: 1_700_000_001n }]));
  });

  test("a call server that never answers is asked twice and no more, and it is said", async () => {
    mockApi.removeParticipant.mockRejectedValue(noAnswer[0][1]());
    await expect(room.remove({ callId: CALL, userId: ANA })).rejects.toMatchObject({ code: "GROUP_CALLS_UNAVAILABLE" });
    expect(mockApi.removeParticipant).toHaveBeenCalledTimes(2);
  });

  test("muting closes this person's open microphones and nothing else", async () => {
    mockApi.listRooms.mockResolvedValue([{ name: CALL, numParticipants: 2, creationTime: 1n }]);
    mockApi.listParticipants.mockResolvedValue([
      { identity: ANA, joinedAt: 1n, tracks: [
        { sid: "mic", source: TrackSource.MICROPHONE, muted: false },
        { sid: "old", source: TrackSource.MICROPHONE, muted: true },
        { sid: "screen", source: TrackSource.SCREEN_SHARE, muted: false },
      ] },
      { identity: BEN, joinedAt: 1n, tracks: [{ sid: "ben", source: TrackSource.MICROPHONE, muted: false }] },
    ]);
    expect(await room.mute({ callId: CALL, userId: ANA })).toBe(true);
    expect(mockApi.mutePublishedTrack.mock.calls).toEqual([[CALL, ANA, "mic", true]]);
    expect(await room.mute({ callId: CALL, userId: "nobody" })).toBe(false);
  });
});
