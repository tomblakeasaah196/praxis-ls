/**
 * The picture in the room: mine is sent as a copy and goes on in the next room,
 * theirs is asked for while it is looked at and gives way to the voices.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evenScale, RoomPicture, smallScale, type PictureEvents } from "./room-picture";

const handheld = vi.hoisted(() => ({ is: false }));
vi.mock("./call-awake", () => ({ isHandheld: () => handheld.is }));
const stirred = vi.hoisted(() => ({ tracks: [] as unknown[], stops: 0 }));
vi.mock("./screen-capture", () => ({
  MOST_PICTURES: 5,
  stir: (track: unknown) => {
    stirred.tracks.push(track);
    return () => void (stirred.stops += 1);
  },
}));

type Fn = (...args: unknown[]) => void;
class Room {
  handlers: Record<string, Fn[]> = {};
  localParticipant = {
    permissions: { canPublish: true, canPublishSources: [2, 3] },
    published: [] as { track: Local; opts: Record<string, unknown> }[],
    gone: [] as Local[],
    publishTrack: async (track: Local, opts: Record<string, unknown>) => {
      const [small] = opts.screenShareSimulcastLayers as { height: number }[];
      if (opts.simulcast) track.sent = [{ scaleResolutionDownBy: Math.min(size.width, size.height) / small.height }, { scaleResolutionDownBy: 1 }];
      this.localParticipant.published.push({ track, opts });
    },
    unpublishTrack: async (track: Local) => void this.localParticipant.gone.push(track),
  };
  on(name: string, fn: Fn) { (this.handlers[name] ||= []).push(fn); return this; }
  off(name: string, fn: Fn) { this.handlers[name] = (this.handlers[name] ?? []).filter((x) => x !== fn); return this; }
  say(name: string, ...args: unknown[]) { for (const fn of [...(this.handlers[name] ?? [])]) fn(...args); }
  /** What Praxis lets me send, as the call server has it. */
  lets(sources: number[]) {
    this.localParticipant.permissions = { canPublish: true, canPublishSources: sources };
    this.say("ParticipantPermissionsChanged", undefined, this.localParticipant);
  }
}
class Local {
  constructor(readonly mediaStreamTrack: { copyOf?: unknown; contentHint?: string }) {}
  source = "unknown";
  /** Chrome says the size asked for until the library, which must know that it is a screen, waits for a picture. */
  waitForDimensions = async () => (this.source === "screen_share" ? size : { width: 1920, height: 1200 });
  /** What the browser was told to send, as the library leaves it. */
  sent: { scaleResolutionDownBy?: number }[] = [{}];
  changes = 0;
  sender = {
    getParameters: () => ({ encodings: this.sent.map((e) => ({ ...e })) }),
    setParameters: async ({ encodings }: { encodings: { scaleResolutionDownBy?: number }[] }) => {
      this.sent = encodings;
      this.changes += 1;
    },
  };
  getRTCStatsReport = async () => [{ type: "media-source", ...size }];
}
let size = { width: 1920, height: 1080 };
const library = {
  RoomEvent: { TrackSubscribed: "TrackSubscribed", TrackUnsubscribed: "TrackUnsubscribed", ParticipantPermissionsChanged: "ParticipantPermissionsChanged", ParticipantConnected: "ParticipantConnected" },
  Track: { Source: { ScreenShare: "screen_share", Microphone: "microphone" }, sourceToProto: (s: string) => (s === "microphone" ? 2 : 3) },
  LocalVideoTrack: Local,
  VideoPreset: class { constructor(readonly width: number, readonly height: number, readonly maxBitrate: number, readonly maxFramerate: number) {} },
  VideoQuality: { LOW: 0, MEDIUM: 1, HIGH: 2 },
} as unknown as typeof import("livekit-client");

const screenTrack = () => {
  const track = { clone: () => ({ copyOf: track }) };
  return track as unknown as MediaStreamTrack & { clone: () => unknown };
};
let log: unknown[];
let looking: boolean;
let picture: RoomPicture;
const events: PictureEvents = {
  onPicture: (p) => log.push(p ? `picture of ${p.from}` : "no picture"),
  onPace: (pace, forVoices) => log.push(`${pace}${forVoices ? " for the voices" : ""}`),
  onTakenBack: () => log.push("taken back"),
  looking: () => looking,
};
const wait = async (ms: number) => void (await vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  handheld.is = false;
  looking = true;
  size = { width: 1920, height: 1080 };
  log = [];
  picture = new RoomPicture(() => library, events);
  stirred.tracks = [];
});
afterEach(() => vi.useRealTimers());

function enter(room = new Room()): Room {
  picture.listen(room as never, () => true);
  picture.arrived(room as never);
  return room;
}

describe("the picture I send", () => {
  it("is a copy, sharp and small beside each other, and stopping it leaves mine to the page", async () => {
    const room = enter();
    const mine = screenTrack();
    await picture.show(mine);
    const [{ track, opts }] = room.localParticipant.published;
    expect(track.mediaStreamTrack.copyOf).toBe(mine);
    expect(opts).toMatchObject({
      source: "screen_share", videoCodec: "vp9", simulcast: true, degradationPreference: "maintain-resolution",
      screenShareEncoding: { maxBitrate: 800_000, maxFramerate: 5 }, backupCodec: { codec: "vp8" },
      screenShareSimulcastLayers: [{ width: 960, height: 540, maxBitrate: 150_000, maxFramerate: 2 }],
    });
    picture.hide();
    expect(room.localParticipant.gone).toEqual([track]);
  });

  it("whoever joins sees a page that stands still at once: it is taken again for them", async () => {
    const room = enter();
    room.say("ParticipantConnected");
    expect(stirred.tracks).toEqual([]);
    const mine = screenTrack();
    await picture.show(mine);
    expect(stirred.tracks).toEqual([mine]);
    room.say("ParticipantConnected");
    expect(stirred.tracks).toEqual([mine, mine]);
    const { stops } = stirred;
    picture.hide();
    expect(stirred.stops).toBe(stops + 1);
    room.say("ParticipantConnected");
    expect(stirred.tracks).toHaveLength(2);
  });

  it("a small window is sent once", async () => {
    size = { width: 900, height: 600 };
    const room = enter();
    await picture.show(screenTrack());
    expect(room.localParticipant.published[0].opts.simulcast).toBe(false);
  });

  // A graphics card takes no picture with an odd side, and does not say so.
  it.each([[924, 593], [923, 592], [923, 593], [700, 1199], [960, 515]])("a window of %i by %i goes out with even sides", async (width, height) => {
    size = { width, height };
    const room = enter();
    await picture.show(screenTrack());
    const [{ scaleResolutionDownBy: by = 1 }] = room.localParticipant.published[0].track.sent;
    const [w, h] = [Math.round(width / by), Math.round(height / by)];
    expect([w % 2, h % 2]).toEqual([0, 0]);
    expect(Math.max(width - w, height - h)).toBeLessThan(4);
  });

  it("and with even sides again when the window changes its size, once", async () => {
    size = { width: 1892, height: 1016 };
    const room = enter();
    await picture.show(screenTrack());
    const { track } = room.localParticipant.published[0];
    const look = () => { picture.hear(new Map(), () => undefined, Date.now()); return wait(0); };
    await look();
    expect(track.changes).toBe(0);
    size = { width: 1501, height: 903 };
    await look();
    await look();
    expect(track.changes).toBe(1);
    const [small, sharp] = track.sent.map((e) => e.scaleResolutionDownBy!);
    // Of two, the browser makes the sharp one even by itself: 1500 by 902.
    expect(sharp).toBe(1);
    expect([Math.round(1500 / small) % 2, Math.round(902 / small) % 2]).toEqual([0, 0]);
    expect(1500 / small).toBeGreaterThan(940);
  });

  it("waits for the call server's word, which follows that of Praxis", async () => {
    const room = enter();
    room.lets([2]);
    const done = picture.show(screenTrack());
    await wait(1_000);
    expect(room.localParticipant.published).toEqual([]);
    room.lets([2, 3]);
    await done;
    expect(room.localParticipant.published).toHaveLength(1);
  });

  it("says that it could not be sent when that word never comes", async () => {
    enter().lets([2]);
    const done = expect(picture.show(screenTrack())).rejects.toThrow("not allowed");
    await wait(5_000);
    await done;
  });

  it("is not sent any more when it was stopped meanwhile", async () => {
    const room = enter();
    room.lets([2]);
    const done = picture.show(screenTrack());
    picture.hide();
    room.lets([2, 3]);
    await done;
    expect(room.localParticipant.published).toEqual([]);
  });

  it("goes on in the next room after a line that was cut, and nobody is asked again", async () => {
    enter();
    const mine = screenTrack();
    await picture.show(mine);
    picture.letGo();
    const next = enter();
    await wait(0);
    expect(next.localParticipant.published[0].track.mediaStreamTrack.copyOf).toBe(mine);
  });

  it("the right was taken back: it says so once, and only for the screen", async () => {
    const room = enter();
    await picture.show(screenTrack());
    room.lets([3]);
    expect(log).toEqual([]);
    room.lets([2]);
    room.lets([2]);
    expect(log).toEqual(["taken back"]);
  });
});

describe("the picture somebody else sends", () => {
  const asked: string[] = [];
  /** What the browser counts of the picture. */
  let came = { bytesReceived: 60_000, packetsReceived: 50, framesReceived: 1, totalAssemblyTime: 0.1 as number | undefined };
  const pub = {
    source: "screen_share",
    setEnabled: (on: boolean) => asked.push(on ? "on" : "off"),
    setVideoQuality: (q: number) => asked.push(q ? "sharp" : "small"),
    setVideoFPS: (n: number) => asked.push(`${n} a second`),
  };
  const track = { mediaStreamTrack: {}, getRTCStatsReport: async () => new Map([["v", { type: "inbound-rtp", ...came }]]) };
  const comes = (room: Room) => room.say("TrackSubscribed", track, pub, { identity: "ben" });
  const last = () => asked.splice(0).slice(-3);
  /** A second of the call: `made` of 100 parts of the voice were made up. */
  let all = 0;
  let made = 0;
  const voice = async (percent: number, seconds = 1, of = "ben", quality = "good") => {
    for (let s = 0; s < seconds; s += 1) {
      all += 48_000;
      made += 480 * percent;
      await wait(1_000);
      const row = { type: "inbound-rtp", totalSamplesReceived: all, concealedSamples: made + 500, silentConcealedSamples: 500 };
      picture.hear(new Map([[of, new Map([["a", row]])]]), () => ({ muted: false, quality }), Date.now());
    }
  };
  beforeEach(() => {
    asked.length = 0;
    came = { ...came, totalAssemblyTime: 0.1 };
    all = made = 0;
  });

  it("is small until the line has shown that it is fast, then sharp", async () => {
    comes(enter());
    expect(log).toEqual(["slow", "picture of ben"]);
    expect(last()).toEqual(["on", "small", "1 a second"]);
    await voice(0, 4);
    expect(last()).toEqual(["on", "sharp", "5 a second"]);
    expect(log.at(-1)).toBe("full");
  });

  it("stays small on a line that was seen to be too slow", async () => {
    came = { ...came, totalAssemblyTime: 1 };
    comes(enter());
    await voice(0, 30);
    expect(last()).toEqual(["on", "small", "1 a second"]);
    expect(log.at(-1)).toBe("slow for the voices");
  });

  it("a browser that does not count the time is tried", async () => {
    came = { ...came, totalAssemblyTime: undefined };
    comes(enter());
    await voice(0, 3);
    expect(log.at(-1)).toBe("full");
  });

  it("gives way to the voices, is said to, and Show Anyway brings it back", async () => {
    comes(enter());
    await voice(0, 4);
    await voice(30, 2);
    expect(log.at(-1)).toBe("slow for the voices");
    await voice(8, 8);
    expect(log.at(-1)).toBe("paused for the voices");
    expect(last().at(-1)).toBe("off");
    picture.showAnyway();
    expect(last()).toEqual(["on", "small", "1 a second"]);
  });

  it("somebody else's bad line does not take it from me; that of whoever shows does", async () => {
    comes(enter());
    await voice(30, 6, "carine", "poor");
    expect(log.at(-1)).toBe("full");
    await voice(30, 3, "ben", "poor");
    expect(log.at(-1)).toBe("slow for the voices");
  });

  it("is not received while nobody looks at it", async () => {
    looking = false;
    comes(enter());
    expect(asked.splice(0)).toEqual(["off"]);
    looking = true;
    picture.look();
    expect(last()).toEqual(["on", "small", "1 a second"]);
  });

  it("is gone when they stop, and when I am out of the room", () => {
    const room = enter();
    comes(room);
    room.say("TrackUnsubscribed", track);
    expect(log.at(-1)).toBe("no picture");
    comes(room);
    picture.letGo();
    expect(log.at(-1)).toBe("no picture");
  });

  it("a microphone is none of its business", () => {
    enter().say("TrackSubscribed", track, { source: "microphone" }, { identity: "ben" });
    expect(log).toEqual([]);
  });
});

describe("both sides even", () => {
  const rounded = (w: number, h: number, by: number) => [Math.round(w / by), Math.round(h / by)];
  const each = (fn: (w: number, h: number) => void) => {
    for (let w = 320; w <= 1920; w += 7) for (let h = 240; h <= 1200; h += 11) fn(w, h);
  };

  it("for one picture, nearly always with three points off the edge at the most", () => {
    let all = 0;
    let odd = 0;
    let more = 0;
    each((w, h) => {
      const by = evenScale(w, h);
      const [x, y] = rounded(w, h, by);
      if (by < 1 || by > 1.02) throw new Error(`${w} by ${h}: ${by}`);
      all += 1;
      if (x % 2 || y % 2) odd += 1;
      else if (Math.max(w - x, h - y) > 3) more += 1;
    });
    // Only what is almost square.
    expect(odd / all).toBeLessThan(0.005);
    expect(more / all).toBeLessThan(0.1);
    expect(evenScale(1892, 1016)).toBe(1);
  });

  it("for the small one of two, still wide enough to be read", () => {
    let all = 0;
    let narrow = 0;
    each((w, h) => {
      if (w <= 960 || w % 2 || h % 2) return;
      const [x, y] = rounded(w, h, smallScale(w, h));
      if (x % 2 || y % 2) throw new Error(`${w} by ${h}: ${x} by ${y}`);
      all += 1;
      if (x < 800) narrow += 1;
    });
    // Words can be read in it.
    expect(narrow / all).toBeLessThan(0.01);
    expect(smallScale(1920, 1080)).toBe(2);
  });
});
