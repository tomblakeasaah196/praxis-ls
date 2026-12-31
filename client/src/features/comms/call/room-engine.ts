/**
 * One person in the room of a group call (guide §7.1, §7.6, §3.11): the way in,
 * the microphone they send, the voices they hear, whose line is weak, and the way
 * back after a cut. It knows nothing of Praxis: who is on the call, who leads it
 * and what is shown is the store's (group-session.ts).
 *
 * The library of the call server is fetched when a group rings or is about to be
 * started, and never before: most pages never need its 168 KB.
 *
 * WHAT THE LIBRARY DOES THAT WE DO NOT WANT
 *   It asks Twilio's and Google's servers for this person's address unless it is
 *   given a list of its own: `roomRtcConfig`, always.
 *   It stops the track it was given whenever it leaves a room or loses the right
 *   to speak: so it gets a copy of the microphone.
 *   It waits up to 14 s before it tries again after the call server restarted,
 *   and gives up without a reason: after three seconds the return is ours.
 *   It leaves by itself when a phone freezes the page: that is a cut like others.
 *
 * COMING BACK is a new pass and a new room every time, for thirty seconds. The
 * microphone stays open through it, and muted stays muted.
 */
import type { LocalAudioTrack, Participant, RemoteTrack, Room } from "livekit-client";
import type { GroupEntry } from "@/lib/group-call-api";
import type { NoiseFilterReason, NoiseFilterStatus, QualitySample } from "./call-engine";
import { GIVE_UP_MS, packetsReceived, SOUND_CHECK_MS } from "./call-sound";
import type { RoomFact } from "./group-view";
import { callServerUrl, roomRtcConfig } from "./room-connect";
import { bytesIn, levelOf, MyLine, readWord, sayWord, WORD_TOPIC, type Report, type Word } from "./room-line";
import { RoomMic } from "./room-mic";
import { RoomPicture, type PictureEvents } from "./room-picture";
import type { VoiceBeside } from "./voice-beside";

type Library = typeof import("livekit-client");
let library: Library | null = null;
let fetching: Promise<Library> | null = null;

/** Fetch the call server's library. Asked for early, so that a tap on Answer
 *  does not wait for it; a failure is forgotten, and the next one tries again. */
export function loadRoomLibrary(): Promise<Library> {
  fetching ??= import("livekit-client").then((it) => {
    it.setLogLevel("warn");
    library = it;
    return it;
  }, (err) => {
    fetching = null;
    throw err;
  });
  return fetching;
}

/** The library was trying by itself for this long: from here on it is us. */
export const TAKE_OVER_MS = 3_000;
/** Nothing at all came over my line for this long, and nobody said why. */
export const LINE_DEAD_MS = 12_000;
/** The waits between two tries at coming back. */
const WAITS_MS = [500, 1_000, 2_000];
/** Praxis has this long to give a new pass. */
const PASS_MS = 3_000;
const SIGNAL_MS = 4_000;
const MEDIA_MS = 6_000;
/** No packet for this long from somebody who is not muted: they are cut off.
 *  Silence still sends one every 0.4 s. */
export const NO_VOICE_MS = 1_500;
/** Not a word for this long from somebody muted. */
export const NO_WORD_MS = 8_000;
/** Nothing on my own line, while somebody speaks or could. */
export const NO_LINE_MS = 1_500;
/** The same while everybody is muted: their words come every two seconds. */
export const NO_LINE_QUIET_MS = 5_000;
const SAY_MS = 2_000;
/** A look this late means the page was asleep: nothing is known of that time. */
const ASLEEP_MS = 2_000;

/** What `join` gives a page that comes in or back. */
export type RoomPass = Pick<GroupEntry, "url" | "pass" | "relay">;
export type RoomOut = "elsewhere" | "removed" | "closed";

export type RoomEvents = {
  /** A new pass for coming back. Null: there is no coming back, and whoever was
   *  asked says why. Rejects when nobody could be asked. */
  pass: () => Promise<RoomPass | null>;
  /** In the room, and heard: the first time, and after every return. */
  onIn: () => void;
  onPeople: (facts: Record<string, RoomFact>) => void;
  onRecovering: (on: boolean) => void;
  /** The room has let go of us, for a reason that coming back would not mend. */
  onOut: (why: RoomOut) => void;
  /** Thirty seconds without a way in. `last` is what went wrong at the end. */
  onCut: (last: unknown) => void;
  onAudioBlocked: (blocked: boolean) => void;
  onQuality: (sample: QualitySample) => void;
  onNoise: (status: NoiseFilterStatus, reason: NoiseFilterReason | null) => void;
  /** The raw microphone of this call is another one now. */
  onStream: (stream: MediaStream) => void;
  /** Somebody else muted this microphone. */
  onMutedByHost: () => void;
  /** The right to speak was taken, or is back; the microphone stays muted. */
  onHeldBack: (held: boolean) => void;
  /** A screen that is shown: theirs, and mine. */
  picture: PictureEvents;
  /** A call of two shares a screen in here and is heard somewhere else: the picture
   *  gives way to that voice. */
  heardBeside?: () => Promise<{ from: string; report: Report; muted: boolean; voice: VoiceBeside } | null>;
};

type Person = {
  muted: boolean;
  track: RemoteTrack | null;
  player: HTMLMediaElement | null;
  packets: number | null;
  /** When their sound, and their last word, arrived. */
  soundAt: number;
  wordAt: number;
  /** Since when they are out of the room. */
  goneAt: number | null;
  lost: boolean;
  quality: Word["quality"] | null;
  away: boolean;
};

const pause = (ms: number) => new Promise<void>((done) => {
  const timer = setTimeout(end, ms);
  // The network is back: worth a try at once.
  window.addEventListener("online", end);
  function end() {
    clearTimeout(timer);
    window.removeEventListener("online", end);
    done();
  }
});
const within = <T,>(what: Promise<T>, ms: number): Promise<T> => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("no answer in time")), ms);
  what.then(resolve, reject).finally(() => clearTimeout(timer));
});
/** A copy of its own for the library. Some devices give one that is dead. */
function copyOf(track: MediaStreamTrack): MediaStreamTrack {
  const copy = track.clone();
  return copy.readyState === "live" ? copy : track;
}

export class RoomEngine {
  readonly mic: RoomMic;
  readonly picture: RoomPicture;
  /** The room we are in; null while there is none or another is being entered. */
  private room: Room | null = null;
  private entering: Room | null = null;
  private sent: LocalAudioTrack | null = null;
  private publishing: Promise<void> | null = null;
  private readonly people = new Map<string, Person>();
  /** Which going in counts. A newer one, or leaving, makes the others stop. */
  private run = 0;
  private over = false;
  private throughRelay = false;
  private muted = false;
  private heldBack = false;
  private away = false;
  private sinkId = "";
  /** Whose player says nothing yet: they are still heard on another call. */
  private readonly quiet = new Set<string>();

  private recovering = false;
  /** How much longer we try, counted while the page is awake. */
  private patience = GIVE_UP_MS;
  private lastTrouble: unknown = null;
  private takeOver: ReturnType<typeof setTimeout> | null = null;
  private readonly beat: ReturnType<typeof setInterval>;
  private lookedAt = Date.now();
  private looking = false;
  private bytes = -1;
  private lineAt = Date.now();
  private libraryTries = false;
  private line = new MyLine();
  private quality: QualitySample = { state: "good", rttMs: null, jitterMs: null, lossPct: null };
  private saidAt = 0;
  private shown = "";

  constructor(private readonly me: string, private readonly d: RoomEvents) {
    this.mic = new RoomMic({ send: (track) => this.send(track), onNoise: d.onNoise, onStream: d.onStream });
    this.picture = new RoomPicture(() => library!, d.picture);
    this.beat = setInterval(() => void this.look(), SOUND_CHECK_MS);
  }

  /* ── In, and back in ─────────────────────────────────────────────────────── */

  /** Go in with this pass. How it went is told by onIn, onOut and onCut. */
  enter(pass: RoomPass): void {
    this.lookedAt = Date.now();
    this.patience = GIVE_UP_MS;
    void this.goIn(pass);
  }

  /** What we were in is no good any more: a new pass, a new room. */
  comeBack(): void {
    if (this.over) return;
    this.setRecovering(true);
    void this.goIn(null);
  }

  private async goIn(first: RoomPass | null): Promise<void> {
    const run = ++this.run;
    const mine = () => run === this.run && !this.over;
    this.letGo();
    let pass = first;
    for (let i = 0; mine(); i += 1) {
      if (i > 0) await pause(WAITS_MS[Math.min(i, WAITS_MS.length) - 1]);
      if (!mine()) return;
      try {
        pass ??= await within(this.d.pass(), PASS_MS);
        if (!mine()) return;
        // Nobody will let us in, and whoever was asked has said why.
        if (!pass) return this.leave();
        if (await this.through(pass, mine)) return this.arrived();
      } catch (err) {
        this.lastTrouble = err;
      }
      // A pass is good for one try: the next asks how things stand by then.
      pass = null;
    }
  }

  /**
   * Straight to the call server; when that was reached and no sound could pass,
   * once more through our own relay, which some networks insist on. The way that
   * worked is the first one tried the next time.
   */
  private async through(pass: RoomPass, mine: () => boolean): Promise<boolean> {
    const relay = pass.relay?.turnConfigured ? (pass.relay.iceServers as RTCIceServer[]) : null;
    const ways = !relay ? [null] : this.throughRelay ? [relay, null] : [null, relay];
    for (const way of ways) {
      const { Room, RoomEvent } = await loadRoomLibrary();
      if (!mine()) return false;
      const room = new Room({ adaptiveStream: true, dynacast: true, disconnectOnPageLeave: false });
      let reached = false;
      room.on(RoomEvent.SignalConnected, () => { reached = true; });
      this.entering = room;
      this.listen(room);
      try {
        await room.connect(callServerUrl(pass.url), pass.pass, {
          rtcConfig: roomRtcConfig(way), maxRetries: 0, websocketTimeout: SIGNAL_MS, peerConnectionTimeout: MEDIA_MS,
        });
        if (mine()) await this.publish(room);
        if (!mine()) {
          void room.disconnect();
          return false;
        }
        this.entering = null;
        this.room = room;
        this.throughRelay = way !== null;
        return true;
      } catch (err) {
        this.lastTrouble = err;
        if (this.entering === room) this.entering = null;
        this.sent = null;
        void room.disconnect();
        if (!mine() || !reached) return false;
      }
    }
    return false;
  }

  private arrived(): void {
    const room = this.room!;
    this.line = new MyLine();
    this.bytes = -1;
    this.libraryTries = false;
    this.fresh();
    // Whoever was on it and is not in this room yet: on their way back, or gone.
    for (const [id, p] of this.people) if (!room.remoteParticipants.has(id)) p.goneAt ??= Date.now();
    this.setRecovering(false);
    this.d.onAudioBlocked(!room.canPlaybackAudio);
    this.d.onIn();
    this.picture.arrived(room);
    this.show();
    this.tell();
  }

  /** Time in which nothing could be heard says nothing about anybody. */
  private fresh(): void {
    const now = Date.now();
    this.lineAt = now;
    for (const p of this.people.values()) p.soundAt = p.wordAt = now;
  }

  /** Out of the room we are in, or were entering. Its sound stops. */
  private letGo(): void {
    if (this.takeOver) clearTimeout(this.takeOver);
    this.takeOver = null;
    const rooms = [this.room, this.entering];
    this.room = this.entering = this.sent = null;
    this.picture.letGo();
    for (const p of this.people.values()) this.unhear(p);
    for (const room of rooms) if (room) void room.disconnect();
  }

  /** Leave for good. The microphone goes with it. */
  leave(): void {
    if (this.over) return;
    this.over = true;
    this.run += 1;
    clearInterval(this.beat);
    this.letGo();
    this.mic.stop();
  }

  private setRecovering(on: boolean): void {
    if (this.recovering === on) return;
    this.recovering = on;
    // Thirty seconds count from the moment the line went, once per cut.
    this.patience = GIVE_UP_MS;
    if (!on) this.fresh();
    this.d.onRecovering(on);
  }

  /* ── What the room says ──────────────────────────────────────────────────── */

  private listen(room: Room): void {
    const { RoomEvent, DisconnectReason, Track } = library!;
    const ours = () => !this.over && (this.room === room || this.entering === room);
    const isMe = (p: Participant) => p === room.localParticipant;
    this.picture.listen(room, ours);
    room
      .on(RoomEvent.TrackSubscribed, (track, _pub, who) => {
        if (ours() && track.kind === Track.Kind.Audio) this.hear(who.identity, track);
      })
      .on(RoomEvent.TrackUnsubscribed, (track, _pub, who) => {
        const p = this.people.get(who.identity);
        if (ours() && p?.track === track) this.unhear(p);
      })
      .on(RoomEvent.ParticipantConnected, (who) => {
        if (ours()) this.meet(who.identity);
      })
      .on(RoomEvent.ParticipantDisconnected, (who) => {
        const p = this.people.get(who.identity);
        if (ours() && p) p.goneAt = Date.now();
      })
      .on(RoomEvent.TrackPublished, (_pub, who) => ours() && this.read(who))
      .on(RoomEvent.TrackUnpublished, (_pub, who) => ours() && this.read(who))
      .on(RoomEvent.TrackMuted, (pub, who) => {
        if (!ours()) return;
        if (!isMe(who)) return this.read(who);
        // The library mutes a track that ended, too: that is the device's doing.
        const ended = pub.track?.mediaStreamTrack.readyState === "ended";
        if (this.muted || ended) return;
        this.silence();
        this.d.onMutedByHost();
      })
      .on(RoomEvent.TrackUnmuted, (_pub, who) => ours() && !isMe(who) && this.read(who))
      .on(RoomEvent.DataReceived, (bytes, who, _kind, topic) => {
        const word = ours() && who && topic === WORD_TOPIC ? readWord(bytes) : null;
        if (!word) return;
        const p = this.meet(who!.identity);
        p.wordAt = Date.now();
        p.quality = word.quality;
        p.away = word.away;
        this.show();
      })
      .on(RoomEvent.ParticipantPermissionsChanged, (_before, who) => {
        if (this.room === room && isMe(who)) void this.rightsChanged(room);
      })
      .on(RoomEvent.AudioPlaybackStatusChanged, () => {
        if (this.room === room) this.d.onAudioBlocked(!room.canPlaybackAudio);
      });

    const itTries = () => {
      if (this.room !== room) return;
      this.libraryTries = true;
      this.setRecovering(true);
      this.takeOver ??= setTimeout(() => this.comeBack(), TAKE_OVER_MS);
    };
    room
      .on(RoomEvent.SignalReconnecting, itTries)
      .on(RoomEvent.Reconnecting, itTries)
      .on(RoomEvent.Reconnected, () => {
        if (this.room !== room) return;
        if (this.takeOver) clearTimeout(this.takeOver);
        this.takeOver = null;
        this.libraryTries = false;
        this.setRecovering(false);
        void this.sayMuted().catch(goingAway);
      })
      .on(RoomEvent.Disconnected, (reason) => {
        if (this.room !== room) return;
        const out: RoomOut | null = reason === DisconnectReason.DUPLICATE_IDENTITY ? "elsewhere"
          : reason === DisconnectReason.PARTICIPANT_REMOVED ? "removed"
            : reason === DisconnectReason.ROOM_DELETED ? "closed" : null;
        if (!out) return this.comeBack();
        this.letGo();
        this.d.onOut(out);
      });
  }

  private meet(id: string): Person {
    let p = this.people.get(id);
    if (!p) {
      p = {
        muted: true, track: null, player: null, packets: null, soundAt: Date.now(), wordAt: Date.now(), goneAt: null, lost: false,
        quality: null, away: false,
      };
      this.people.set(id, p);
    } else if (p.goneAt !== null) {
      p.soundAt = p.wordAt = Date.now();
    }
    p.goneAt = null;
    return p;
  }

  /** Their microphone, as the room has it. Without one they are muted: it is
   *  locked, or not in yet. */
  private read(who: Participant): void {
    const p = this.meet(who.identity);
    const pub = who.getTrackPublication(library!.Track.Source.Microphone);
    const muted = !pub || pub.isMuted;
    if (p.muted && !muted) p.soundAt = Date.now();
    p.muted = muted;
    this.show();
  }

  private hear(id: string, track: RemoteTrack): void {
    const p = this.meet(id);
    this.unhear(p);
    p.track = track;
    p.packets = null;
    p.soundAt = Date.now();
    p.player = track.attach();
    p.player.muted = this.quiet.has(id);
    if (this.sinkId) void this.sendTo(p.player, this.sinkId);
    const who = (this.room ?? this.entering)?.remoteParticipants.get(id);
    if (who) this.read(who);
  }
  private unhear(p: Person): void {
    if (p.track) p.track.detach();
    p.track = null;
    p.player = null;
  }

  /** Forget somebody who has left the call: nobody waits for their sound. */
  forget(id: string): void {
    const p = this.people.get(id);
    if (!p) return;
    this.unhear(p);
    this.people.delete(id);
    this.show();
  }

  /* ── What I send ─────────────────────────────────────────────────────────── */

  private maySpeak(room: Room): boolean {
    const may = room.localParticipant.permissions;
    const { Track } = library!;
    return !may || (may.canPublish
      && (!may.canPublishSources.length || may.canPublishSources.includes(Track.sourceToProto(Track.Source.Microphone))));
  }

  private async publish(room: Room): Promise<void> {
    const { LocalAudioTrack, Track } = library!;
    if (!this.maySpeak(room)) return this.holdBack(true);
    this.holdBack(false);
    // The original was given on a device whose copies are dead, and the room
    // before this one stopped it.
    if (this.mic.out?.readyState === "ended") await this.mic.reopen();
    const out = this.mic.out;
    if (!out) throw new Error("no microphone");
    const copy = copyOf(out);
    copy.enabled = !this.muted;
    const track = new LocalAudioTrack(copy, undefined, true);
    if (this.muted) await track.mute();
    this.sent = track;
    const going = room.localParticipant.publishTrack(track, {
      source: Track.Source.Microphone, dtx: true, red: true, audioPreset: { maxBitrate: 32_000 },
    });
    this.publishing = going.then(goingAway, goingAway);
    await going;
    await this.sayMuted();
  }

  /**
   * Muted or not, on the way to the others. What we send is silent from the press
   * on; the call server is told as soon as the library can pass it on.
   *
   * It cannot while the track is on its way into the room: it has no `sid` yet, the
   * library throws the word away and does not say it again. The call server drops
   * the sound of a track it thinks is muted, so the button said "open" and nobody
   * heard it. So until then the library goes on believing what it has told the call
   * server, and here the two are made equal. The same while it makes its line anew:
   * it throws words away then, too, and has made up for it whenever it was tried.
   */
  private async sayMuted(): Promise<void> {
    const { sent } = this;
    if (!sent) return;
    sent.mediaStreamTrack.enabled = !this.muted;
    const room = this.room ?? this.entering;
    const canSay = () => this.sent === sent && !!sent.sid && room?.state === library!.ConnectionState.Connected;
    // Again when it was pressed once more meanwhile.
    while (canSay() && sent.isMuted !== this.muted) await (this.muted ? sent.mute() : sent.unmute());
  }

  /** Another track is to be sent: the filter came or went, or the microphone. */
  private async send(out: MediaStreamTrack): Promise<void> {
    // A track on its way into the room cannot be replaced yet.
    await this.publishing;
    const { sent } = this;
    if (!sent) return;
    const before = sent.mediaStreamTrack;
    const copy = copyOf(out);
    copy.enabled = !this.muted;
    await sent.replaceTrack(copy, true);
    if (before !== copy) before.stop();
    // The library had muted it because the one before had ended, and it goes by its
    // own idea of muted.
    await this.sayMuted();
  }

  /** The host locked the microphones, or opened them again. */
  private async rightsChanged(room: Room): Promise<void> {
    const may = this.maySpeak(room);
    if (may !== this.heldBack) return;
    if (!may) {
      // The library has stopped our copy, or is about to.
      this.sent = null;
      this.holdBack(true);
      return;
    }
    try {
      // Muted: nobody is heard because somebody else pressed something.
      await this.publish(room);
    } catch (err) {
      this.lastTrouble = err;
      if (this.room === room) this.comeBack();
    }
  }
  private holdBack(held: boolean): void {
    if (this.heldBack === held) return;
    this.heldBack = held;
    if (held) this.silence();
    this.d.onHeldBack(held);
  }
  private silence(): void {
    this.muted = true;
    this.mic.setMuted(true);
  }

  /** False while the host holds the microphones: only they can open them. */
  setMuted(muted: boolean): boolean {
    if (!muted && this.heldBack) return false;
    this.muted = muted;
    this.mic.setMuted(muted);
    void this.sayMuted().catch(goingAway);
    return true;
  }

  /** The device took my microphone for another call: the others read it. */
  setAway(away: boolean): void {
    if (this.away === away) return;
    this.away = away;
    this.tell();
  }

  /* ── What I hear ─────────────────────────────────────────────────────────── */

  /** Keep somebody's player silent, or let it be heard (hand-over.ts). */
  hush(id: string, on: boolean): void {
    if (on) this.quiet.add(id);
    else this.quiet.delete(id);
    const player = this.people.get(id)?.player;
    if (player) player.muted = on;
  }
  /** What arrives from somebody, to listen for their first sound. */
  voiceOf(id: string): MediaStreamTrack | null {
    return this.people.get(id)?.track?.mediaStreamTrack ?? null;
  }

  /** From a tap: the browser had refused to play. */
  async resumeAudio(): Promise<boolean> {
    const { room } = this;
    if (!room) return false;
    try {
      await room.startAudio();
    } catch {
      /* @silent:teardown — still refused; the button that asks for a tap stays. */
    }
    // It turns every player up, the ones that should wait as well.
    for (const id of this.quiet) this.hush(id, true);
    this.d.onAudioBlocked(!room.canPlaybackAudio);
    return room.canPlaybackAudio;
  }

  /** How loud each of them is right now, and I. Never throws. */
  async levels(): Promise<Record<string, number>> {
    const out: Record<string, number> = { [this.me]: this.muted ? 0 : levelOf(await reportOf(this.sent)) };
    await Promise.all([...this.people].map(async ([id, p]) => {
      out[id] = p.muted ? 0 : levelOf(await reportOf(p.track));
    }));
    return out;
  }

  /* ── The sound's way in and out of this device (sound-control.ts) ────────── */

  get stream(): MediaStream | null {
    return this.mic.stream;
  }
  get micDeviceId(): string | null {
    return this.mic.deviceId;
  }
  get outputDeviceId(): string {
    return this.sinkId;
  }
  get noiseWanted(): boolean {
    return this.mic.noiseWanted;
  }
  get noiseFilter(): RoomMic["noise"] {
    return this.mic.noise;
  }
  switchMicrophone(deviceId: string, { noiseContext = null }: { noiseContext?: AudioContext | null } = {}): Promise<boolean> {
    return this.mic.swap(deviceId, noiseContext);
  }
  /** False, and the sound stays where it was, when one player refuses. */
  async setOutputDevice(deviceId: string): Promise<boolean> {
    const players = [...this.people.values()].map((p) => p.player).filter((el): el is HTMLMediaElement => !!el);
    const all = await Promise.all(players.map((el) => this.sendTo(el, deviceId)));
    if (all.includes(false)) {
      await Promise.all(players.map((el) => this.sendTo(el, this.sinkId)));
      return false;
    }
    this.sinkId = deviceId;
    return true;
  }
  private async sendTo(player: HTMLMediaElement, deviceId: string): Promise<boolean> {
    const el = player as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
    try {
      if (!el.setSinkId) return false;
      await el.setSinkId(deviceId);
      return true;
    } catch {
      /* @silent:parse — unplugged or refused: it plays where it did. */
      return false;
    }
  }

  /* ── Whose line is weak, twice a second ──────────────────────────────────── */

  private async look(): Promise<void> {
    const now = Date.now();
    const gap = now - this.lookedAt;
    this.lookedAt = now;
    if (gap > ASLEEP_MS) this.fresh();
    if (!this.room || this.recovering) {
      // A page that was frozen has not been trying: only waking time counts.
      this.patience -= Math.min(gap, 2 * SOUND_CHECK_MS);
      if (this.patience <= 0) {
        this.leave();
        return this.d.onCut(this.lastTrouble);
      }
    }
    const { room } = this;
    if (!room || this.looking) return;
    this.looking = true;
    try {
      const mine = await reportOf(this.sent);
      const theirs = new Map<string, Report>();
      await Promise.all([...this.people].map(async ([id, p]) => void theirs.set(id, await reportOf(p.track))));
      if (this.room !== room) return;
      this.listenFor(theirs, now);
      // Without a voice in here, the picture tells whether the line is there.
      this.lookAtLine([mine, ...theirs.values(), this.d.heardBeside ? await this.picture.report() : null], now);
      if (this.recovering) return;
      this.judge(now);
      if (!this.d.heardBeside) this.picture.hear(theirs, (id) => this.people.get(id), now);
      else await this.hearBeside(now);
      if (now - this.saidAt >= SAY_MS) this.measure(mine, theirs, now);
    } finally {
      this.looking = false;
    }
  }

  private async hearBeside(now: number): Promise<void> {
    const it = await this.d.heardBeside!();
    if (it) this.picture.hear(new Map([[it.from, it.report]]), () => ({ muted: it.muted, quality: null }), now, it.voice);
  }

  private listenFor(theirs: Map<string, Report>, now: number): void {
    for (const [id, report] of theirs) {
      const p = this.people.get(id);
      const packets = report ? packetsReceived(report) : null;
      if (!p || packets === null || packets === p.packets) continue;
      p.packets = packets;
      p.soundAt = now;
    }
  }

  /** Is it my own line? Then nothing at all comes over it, from anybody. */
  private lookAtLine(reports: Report[], now: number): void {
    const bytes = reports.reduce<number>((all, r) => all + (bytesIn(r) ?? 0), 0);
    if (bytes !== this.bytes) {
      this.bytes = bytes;
      this.lineAt = now;
    }
    const others = [...this.people.values()].filter((p) => p.goneAt === null);
    // Alone in the room, there is nothing to hear: the library's word is left.
    if (!others.length || !reports.some(Boolean)) return;
    const quiet = now - this.lineAt;
    const dead = quiet >= (others.some((p) => !p.muted && !p.lost) ? NO_LINE_MS : NO_LINE_QUIET_MS);
    if (quiet >= LINE_DEAD_MS) return this.comeBack();
    if (dead) this.setRecovering(true);
    else if (this.recovering && !this.libraryTries) this.setRecovering(false);
  }

  private judge(now: number): void {
    for (const p of this.people.values()) {
      const silent = p.muted || !p.track ? now - p.wordAt >= NO_WORD_MS : now - p.soundAt >= NO_VOICE_MS;
      p.lost = silent || (p.goneAt !== null && now - p.goneAt >= NO_VOICE_MS);
    }
    this.show();
  }

  private measure(mine: Report, theirs: Map<string, Report>, now: number): void {
    const voices = new Map([...theirs].filter(([id, r]) => r && !this.people.get(id)?.muted && !this.people.get(id)?.lost));
    const sample = this.line.read(mine, voices, { muted: this.muted, now });
    if (sample) {
      this.quality = sample;
      this.d.onQuality(sample);
    }
    this.tell();
  }

  /** My line and my absence, for the others. Lossy: the next one is soon. */
  private tell(): void {
    this.saidAt = Date.now();
    const word = sayWord({ quality: this.quality.state, away: this.away });
    void this.room?.localParticipant.publishData(word, { reliable: false, topic: WORD_TOPIC }).catch(goingAway);
  }

  private show(): void {
    const facts: Record<string, RoomFact> = {};
    for (const [id, p] of this.people) facts[id] = { muted: p.muted, quality: p.quality, lost: p.lost, away: p.away };
    const shown = JSON.stringify(facts);
    if (shown === this.shown || this.over) return;
    this.shown = shown;
    this.d.onPeople(facts);
  }
}

/* @silent:teardown — the room is closing under us; the next one is told anew. */
const goingAway = () => {};

async function reportOf(track: LocalAudioTrack | RemoteTrack | null): Promise<Report> {
  try {
    return (await track?.getRTCStatsReport()) as Report;
  } catch {
    /* @silent:parse — no reading: the next one is half a second away. */
    return null;
  }
}
