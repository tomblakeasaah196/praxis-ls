/**
 * The call server and its library, as far as room-engine.ts uses them: rooms that
 * let you in or do not, people with microphones, packets that come or stop, and
 * two habits of the library: it stops the track it was given, and it throws away
 * a mute or an unmute of a track the call server has not taken yet.
 *
 * `FakeRooms` is the server. A test says `rooms.meet("ama")`, `rooms.cut()`,
 * `rooms.last.drop(reason)`; a page's own room is `rooms.last`.
 */
type Fn = (...args: unknown[]) => void;

export const DisconnectReason = {
  UNKNOWN_REASON: 0, CLIENT_INITIATED: 1, DUPLICATE_IDENTITY: 2, SERVER_SHUTDOWN: 3, PARTICIPANT_REMOVED: 4, ROOM_DELETED: 5,
};
/** Each is its own name, as in the library. */
export const RoomEvent = Object.fromEntries(
  ("SignalConnected|TrackSubscribed|TrackUnsubscribed|ParticipantConnected|ParticipantDisconnected|TrackPublished|TrackUnpublished|TrackMuted|"
    + "TrackUnmuted|DataReceived|ParticipantPermissionsChanged|AudioPlaybackStatusChanged|SignalReconnecting|Reconnecting|Reconnected|Disconnected")
    .split("|").map((n) => [n, n]),
);
export const ConnectionState = {
  Disconnected: "disconnected", Connecting: "connecting", Connected: "connected", Reconnecting: "reconnecting", SignalReconnecting: "signalReconnecting",
};
/** As in the library's protocol: 2 is the microphone, 3 a shared screen. */
export const Track = {
  Kind: { Audio: "audio", Video: "video" },
  Source: { Microphone: "microphone", ScreenShare: "screen_share" },
  sourceToProto: (s: string) => (s === "microphone" ? 2 : 3),
};

export type FakeMic = {
  id: number; enabled: boolean; muted: boolean; readyState: "live" | "ended"; kind: "audio";
  stop: () => void; clone: () => FakeMic; getSettings: () => { deviceId: string };
};
let made = 0;
/** `copies: "dead"`: a device whose copy of a microphone gives nothing. */
export function fakeMic(copies: "live" | "dead" = "live", deviceId = "default-mic"): FakeMic {
  const t: FakeMic = {
    id: (made += 1), enabled: true, muted: false, readyState: "live", kind: "audio",
    stop: () => { t.readyState = "ended"; },
    clone: () => {
      const c = fakeMic(copies, deviceId);
      if (copies === "dead") c.readyState = "ended";
      return c;
    },
    getSettings: () => ({ deviceId }),
  };
  return t;
}
export const fakeStream = (track: FakeMic): MediaStream =>
  ({ getAudioTracks: () => [track], getTracks: () => [track] }) as unknown as MediaStream;

export class LocalAudioTrack {
  isMuted = false;
  published = false;
  /** Its name at the call server. In a room that is made anew it keeps the old one
   *  until it has been taken again. */
  sid?: string;
  /** Where the library says it when this is muted or opened. */
  tell: (sid: string, muted: boolean) => void = () => {};
  constructor(public mediaStreamTrack: FakeMic) {}
  mute() { return this.turn(true); }
  unmute() { return this.turn(false); }
  private async turn(muted: boolean) {
    // Behind a lock, so never at once.
    await null;
    if (this.isMuted === muted) return;
    this.isMuted = muted;
    this.mediaStreamTrack.enabled = !muted;
    // Without a name nothing is said, and it is not said later either.
    if (this.sid) this.tell(this.sid, muted);
  }
  async replaceTrack(track: FakeMic) {
    if (!this.published) throw new Error("unable to replace an unpublished track");
    this.mediaStreamTrack = track;
    track.enabled = !this.isMuted;
  }
  getRTCStatsReport = async () => (this.published ? FakeRooms.now!.report(null) : undefined);
}

class RemoteTrack {
  kind = "audio";
  player = { muted: false, sink: "", setSinkId: async (id: string) => { this.player.sink = id; } };
  detached = false;
  mediaStreamTrack = {};
  constructor(readonly who: string) {}
  attach() { return this.player; }
  detach() { this.detached = true; return []; }
  getRTCStatsReport = async () => FakeRooms.now!.report(this.who);
}

class FakeParticipant {
  mic: { isMuted: boolean; track: RemoteTrack } | null = null;
  constructor(readonly identity: string) {}
  getTrackPublication() { return this.mic ?? undefined; }
}

let sids = 0;
class LocalParticipant {
  permissions: { canPublish: boolean; canPublishSources: number[] } | undefined = { canPublish: true, canPublishSources: [2] };
  published: Array<{ track: LocalAudioTrack; opts: Record<string, unknown> }> = [];
  words: Array<{ quality: string; away: boolean }> = [];
  /** My microphone as the call server has it. It drops the sound of a muted one. */
  taken: { sid: string; muted: boolean } | null = null;
  constructor(private readonly room: Room) {}
  /** The last one it was given, also while that is still on its way. */
  given: LocalAudioTrack | null = null;
  get sent(): LocalAudioTrack | undefined { return this.published.at(-1)?.track; }
  /** Does my voice get to the others? And what do they read? */
  get heard(): boolean {
    const mic = this.sent?.mediaStreamTrack;
    return !!this.taken && !this.taken.muted && !!mic?.enabled && mic.readyState === "live";
  }
  async publishTrack(track: LocalAudioTrack, opts: Record<string, unknown>) {
    // What the request says is what the call server believes from then on.
    const { isMuted: muted } = track;
    this.given = track;
    track.tell = (sid, now) => { if (this.taken?.sid === sid) this.taken.muted = now; };
    await FakeRooms.now!.publishing();
    if (!this.permissions?.canPublish) throw new Error("insufficient permissions");
    if (this.room.state === ConnectionState.Disconnected) throw new Error("not connected");
    track.published = true;
    track.sid = `mic-${(sids += 1)}`;
    this.taken = { sid: track.sid, muted };
    this.published.push({ track, opts });
    return { track };
  }
  async publishData(bytes: Uint8Array) { this.words.push(JSON.parse(new TextDecoder().decode(bytes))); }
}

export class Room {
  state = ConnectionState.Disconnected;
  remoteParticipants = new Map<string, FakeParticipant>();
  localParticipant = new LocalParticipant(this);
  canPlaybackAudio = true;
  audioStarted = 0;
  connectedWith: { url: string; pass: string; opts: { rtcConfig?: RTCConfiguration } } | null = null;
  private handlers: Record<string, Fn[]> = {};
  constructor(readonly options: Record<string, unknown>) {
    FakeRooms.now!.all.push(this);
  }
  on(name: string, fn: Fn) { (this.handlers[name] ||= []).push(fn); return this; }
  say(name: string, ...args: unknown[]) { for (const fn of this.handlers[name] ?? []) fn(...args); }

  async connect(url: string, pass: string, opts: { rtcConfig?: RTCConfiguration }) {
    this.connectedWith = { url, pass, opts };
    const s = FakeRooms.now!;
    await s.answering();
    if (s.down) throw new Error("no signal");
    this.say("SignalConnected");
    if (s.blocked && opts.rtcConfig?.iceTransportPolicy !== "relay") throw new Error("no way for the sound");
    this.state = ConnectionState.Connected;
    this.localParticipant.permissions = { ...s.rights };
    for (const p of s.people.values()) this.enter(p);
  }
  /** Somebody is in this room, with their microphone. */
  enter(p: { id: string; muted: boolean; mic: boolean }) {
    const who = new FakeParticipant(p.id);
    this.remoteParticipants.set(p.id, who);
    this.say("ParticipantConnected", who);
    if (!p.mic) return;
    who.mic = { isMuted: p.muted, track: new RemoteTrack(p.id) };
    this.say("TrackPublished", who.mic, who);
    this.say("TrackSubscribed", who.mic.track, who.mic, who);
  }
  async startAudio() { this.audioStarted += 1; this.canPlaybackAudio = true; for (const p of this.remoteParticipants.values()) if (p.mic) p.mic.track.player.muted = false; }
  /** We left: the library stops what it was given. */
  async disconnect() { this.drop(DisconnectReason.CLIENT_INITIATED); }
  drop(reason?: number) {
    if (this.state === ConnectionState.Disconnected) return;
    this.state = ConnectionState.Disconnected;
    for (const { track } of this.localParticipant.published) track.mediaStreamTrack.stop();
    this.say("Disconnected", reason);
  }
  /** The line broke, and the library makes all of it anew by itself, with the
   *  track it had. */
  async makesAnew() {
    this.state = ConnectionState.Reconnecting;
    this.say(RoomEvent.Reconnecting);
    const me = this.localParticipant;
    const had = me.published.splice(0);
    me.taken = null;
    for (const { track, opts } of had) {
      track.published = false;
      await me.publishTrack(track, opts);
    }
    this.state = ConnectionState.Connected;
    this.say(RoomEvent.Reconnected);
  }
  /** The host locked the microphones, or opened them. */
  rights(canPublish: boolean) {
    this.localParticipant.permissions = { canPublish, canPublishSources: canPublish ? [2] : [] };
    if (!canPublish) {
      for (const { track } of this.localParticipant.published.splice(0)) track.mediaStreamTrack.stop();
      this.localParticipant.taken = null;
    }
    this.say("ParticipantPermissionsChanged", undefined, this.localParticipant);
  }
  /** The host muted me. */
  async muteMe() {
    const track = this.localParticipant.sent!;
    await track.mute();
    this.say("TrackMuted", { track }, this.localParticipant);
  }
}

export class FakeRooms {
  static now: FakeRooms | null = null;
  all: Room[] = [];
  people = new Map<string, { id: string; muted: boolean; mic: boolean; silent: boolean; packets: number }>();
  /** The call server does not answer; it answers and no sound gets through. */
  down = false;
  blocked = false;
  /** Nothing comes over my own line. */
  lineCut = false;
  rights = { canPublish: true, canPublishSources: [2] };
  /** Lets a test stand between a request and its answer. */
  answering: () => Promise<void> = async () => {};
  publishing: () => Promise<void> = async () => {};
  private bytes = 0;
  private lastAt = Date.now();

  constructor() { FakeRooms.now = this; }
  get last(): Room { return this.all.at(-1)!; }
  /** The room this page is in right now. */
  get mine(): Room | undefined { return this.all.find((r) => r.state !== ConnectionState.Disconnected); }

  comes(id: string, { muted = false, mic = true } = {}) {
    const p = { id, muted, mic, silent: false, packets: 0 };
    this.people.set(id, p);
    this.mine?.enter(p);
  }
  goes(id: string) {
    this.people.delete(id);
    const who = this.mine?.remoteParticipants.get(id);
    this.mine?.remoteParticipants.delete(id);
    if (who) this.mine?.say("ParticipantDisconnected", who);
  }
  mutes(id: string, muted: boolean) {
    this.people.get(id)!.muted = muted;
    const who = this.mine!.remoteParticipants.get(id)!;
    who.mic!.isMuted = muted;
    this.mine!.say(muted ? "TrackMuted" : "TrackUnmuted", who.mic, who);
  }
  /** Their sound stops arriving, or goes on. */
  silences(id: string, silent: boolean) { this.people.get(id)!.silent = silent; }
  says(id: string, word: unknown, topic = "praxis.line") {
    const who = this.mine!.remoteParticipants.get(id);
    this.mine!.say("DataReceived", new TextEncoder().encode(typeof word === "string" ? word : JSON.stringify(word)), who, 1, topic);
  }

  /** getStats(): packets and bytes grow with the clock, for whoever is heard. */
  report(who: string | null): Map<string, Record<string, unknown>> {
    const now = Date.now();
    if (now > this.lastAt && !this.lineCut) {
      this.bytes += now - this.lastAt;
      for (const p of this.people.values()) if (!p.silent && !p.muted) p.packets += Math.ceil((now - this.lastAt) / 20);
    }
    this.lastAt = now;
    const rows: Record<string, unknown>[] = [{ type: "transport", bytesReceived: this.bytes }];
    if (who === null) rows.push({ type: "media-source", audioLevel: 0.2 });
    else rows.push({ type: "inbound-rtp", kind: "audio", packetsReceived: this.people.get(who)?.packets ?? 0, packetsLost: 0, jitter: 0.01, audioLevel: 0.1 });
    return new Map(rows.map((r, i) => [String(i), r]));
  }
}

/** For `vi.mock("livekit-client", () => fakeLibrary)`. */
export const fakeLibrary = { Room, RoomEvent, ConnectionState, DisconnectReason, Track, LocalAudioTrack, setLogLevel: () => {} };
