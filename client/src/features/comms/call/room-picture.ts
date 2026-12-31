/**
 * The picture in the room of a group call (guide §7.4, §7.5): the one I send, and
 * the one somebody else sends. room-engine.ts owns it and tells it which room it
 * is in; who may show, and what is said of it, is the store's (group-show.ts).
 *
 * MINE is sent as a copy. The library stops what it was given whenever it leaves
 * a room, and after a line that was cut there is another room: the picture goes
 * on there, and nobody is asked again to choose it. The call server lets me send
 * it from the moment Praxis said so, which may reach this page a little later.
 *
 * THEIRS is asked for only while it is looked at: not under a minimised call, in
 * a tab behind another, or on a phone that is locked. And it gives way to the
 * voices (picture-pace.ts).
 */
import type { LocalVideoTrack, RemoteTrack, RemoteTrackPublication, Room } from "livekit-client";
import { isHandheld } from "./call-awake";
import type { Pace } from "./group-show-stage";
import { BrokenVoices, LineSpeed, PicturePace, type Heard } from "./picture-pace";
import { rowsOf, type Report } from "./room-line";
import { MOST_PICTURES, stir } from "./screen-capture";
import type { HeardBeside, VoiceBeside } from "./voice-beside";

type Library = typeof import("livekit-client");

/** Praxis has said that I may; the call server's word follows. */
const MAY_MS = 5_000;
const MOST = { maxBitrate: 800_000, maxFramerate: MOST_PICTURES };
/** Beside the sharp picture a small one is sent, for a weak line and for the first
 *  moment: a new page of the sharp one is four seconds of a 500 kbit/s line, of
 *  this one less than one. This wide, words can still be read. Limited where it is
 *  made, or somebody who scrolls would fill a weak line with it. */
const SMALL = { width: 960, maxBitrate: 150_000, maxFramerate: 2 };

/**
 * BOTH SIDES OF WHAT IS SENT ARE EVEN. The graphics card of a Windows computer
 * takes no picture with an odd side and does not say so: of a page that stands
 * still, whoever joined saw nothing for up to four seconds (30/12/2026). Chrome
 * rounds what comes out of a division; clear of the half, where a hair decides.
 */
const even = (side: number) => Math.round(side) % 2 === 0 && Math.abs((side % 1) - 0.5) > 0.02;

/** One picture, a hair smaller: nearly always up to three points of an edge, which
 *  the browser cuts off without a blur. What is almost square goes as it is. */
export function evenScale(width: number, height: number): number {
  const step = 1 / (16 * Math.max(width, height));
  for (let by = 1; by < 1.02; by += step) if (even(width / by) && even(height / by)) return by;
  return 1;
}
/** The small one of two, about as wide as it should be: a simple fraction, which
 *  Chrome leaves alone. Any other it changes to one, and the sides with it. */
export function smallScale(width: number, height: number): number {
  const wish = width / SMALL.width;
  const off = (by: number) => Math.abs(Math.log(by / wish));
  let best = 0;
  for (let n = 2; n <= 16; n += 1) for (let d = 1; d < n; d += 1) {
    if (even((width * d) / n) && even((height * d) / n) && (!best || off(n / d) < off(best))) best = n / d;
  }
  return best || Math.max(1, wish);
}
/** For the small and the sharp one, or the only one. Of two, the browser makes the
 *  sharp one even by itself. */
const scalesOf = (width: number, height: number, sizes: number): number[] =>
  (sizes < 2 ? [evenScale(width, height)] : [smallScale(width - (width % 2), height - (height % 2)), 1]);

export type Picture = { from: string; track: MediaStreamTrack };
export type PictureEvents = {
  /** Somebody's picture is there to be drawn, or there is none. */
  onPicture: (picture: Picture | null) => void;
  /** `forVoices`: slow or still because of them. */
  onPace: (pace: Pace, forVoices: boolean) => void;
  /** The right to send mine was taken back. */
  onTakenBack: () => void;
  /** Is it being looked at? */
  looking: () => boolean;
};
/** What the engine knows of whoever is heard. */
type Voice = { muted: boolean; quality: string | null } | undefined;

export class RoomPicture {
  private room: Room | null = null;
  private mine: MediaStreamTrack | null = null;
  private stirred = () => {};
  private sent: LocalVideoTrack | null = null;
  private theirs: { from: string; pub: RemoteTrackPublication; track: RemoteTrack } | null = null;
  private pace = new PicturePace(isHandheld(), Date.now());
  private voices = new BrokenVoices();
  private speed = new LineSpeed();
  private told = "";

  constructor(private readonly library: () => Library, private readonly d: PictureEvents) {}

  /* ── The room ────────────────────────────────────────────────────────────── */

  listen(room: Room, ours: () => boolean): void {
    const { RoomEvent, Track } = this.library();
    const isScreen = (pub: { source: unknown }) => pub.source === Track.Source.ScreenShare;
    room
      .on(RoomEvent.TrackSubscribed, (track, pub, who) => {
        if (!ours() || !isScreen(pub)) return;
        this.theirs = { from: who.identity, pub, track };
        this.pace.again(Date.now());
        this.voices = new BrokenVoices();
        this.speed.again();
        this.look();
        this.d.onPicture({ from: who.identity, track: track.mediaStreamTrack });
      })
      .on(RoomEvent.TrackUnsubscribed, (track) => {
        if (ours() && this.theirs?.track === track) this.noneOfTheirs();
      })
      .on(RoomEvent.ParticipantConnected, () => {
        if (this.room === room && this.sent) this.stirMine();
      })
      .on(RoomEvent.ParticipantPermissionsChanged, (_before, who) => {
        if (this.room !== room || who !== room.localParticipant || !this.sent || this.may(room)) return;
        // The library has stopped our copy, or is about to.
        this.sent = null;
        this.d.onTakenBack();
      });
  }

  /** In a room: what I was showing goes on in it. */
  arrived(room: Room): void {
    this.room = room;
    if (this.mine) void this.send(room).catch(leftToPraxis);
  }

  /** Out of it. The room stops our copy, and theirs is gone. */
  letGo(): void {
    if (this.theirs) this.noneOfTheirs();
    this.room = null;
    this.sent = null;
  }

  private noneOfTheirs(): void {
    this.theirs = null;
    this.d.onPicture(null);
  }

  /* ── Mine ────────────────────────────────────────────────────────────────── */

  /** Rejects when it could not be sent into the room we are in. */
  async show(track: MediaStreamTrack): Promise<void> {
    this.mine = track;
    // On the way back into the call: it is sent on arrival.
    if (this.room) await this.send(this.room);
  }

  hide(): void {
    this.mine = null;
    this.stirred();
    const { room, sent } = this;
    this.sent = null;
    if (room && sent) void room.localParticipant.unpublishTrack(sent, true).catch(leftToPraxis);
  }

  /** Whoever joins sees it at once. */
  private stirMine(): void {
    this.stirred();
    if (this.mine) this.stirred = stir(this.mine);
  }

  private may(room: Room): boolean {
    const may = room.localParticipant.permissions;
    const { Track } = this.library();
    return !may || (may.canPublish
      && (!may.canPublishSources.length || may.canPublishSources.includes(Track.sourceToProto(Track.Source.ScreenShare))));
  }

  private untilIMay(room: Room): Promise<void> {
    if (this.may(room)) return Promise.resolve();
    const { RoomEvent } = this.library();
    return new Promise((resolve, reject) => {
      const done = (end: () => void) => {
        clearTimeout(timer);
        room.off(RoomEvent.ParticipantPermissionsChanged, look);
        end();
      };
      const look = () => this.may(room) && done(resolve);
      const timer = setTimeout(() => done(() => reject(new Error("not allowed to show"))), MAY_MS);
      room.on(RoomEvent.ParticipantPermissionsChanged, look);
    });
  }

  private async send(room: Room): Promise<void> {
    const { LocalVideoTrack, Track, VideoPreset } = this.library();
    const { mine } = this;
    await this.untilIMay(room);
    // Stopped, or in another room by now.
    if (!mine || this.mine !== mine || this.room !== room || this.sent) return;
    const copy = mine.clone();
    // Words and lines stay sharp, and pictures are left out instead.
    copy.contentHint = "detail";
    const track = new LocalVideoTrack(copy, undefined, true);
    // Known for a screen, the library waits for its true size; Chrome first says the one asked for.
    track.source = Track.Source.ScreenShare;
    const { width, height } = await track.waitForDimensions();
    const [by] = scalesOf(width, height, 2);
    const small = new VideoPreset(width / by, height / by, SMALL.maxBitrate, SMALL.maxFramerate);
    this.sent = track;
    this.stirMine();
    await room.localParticipant.publishTrack(track, {
      source: Track.Source.ScreenShare, videoCodec: "vp9", scalabilityMode: "L1T3",
      simulcast: width > SMALL.width, screenShareSimulcastLayers: [small],
      backupCodec: { codec: "vp8", encoding: MOST }, screenShareEncoding: MOST, degradationPreference: "maintain-resolution",
    });
    if (this.sent !== track && this.room === room) void room.localParticipant.unpublishTrack(track, true).catch(leftToPraxis);
    else await this.fit(track, width, height);
  }

  /** Both sides even, whatever size the window has now. */
  private async fit({ sender }: LocalVideoTrack, width: number, height: number): Promise<void> {
    const all = sender?.getParameters();
    if (!all?.encodings?.length) return;
    const wanted = scalesOf(width, height, all.encodings.length);
    if (all.encodings.every((e, i) => Math.abs((e.scaleResolutionDownBy ?? 1) - wanted[i]) < 1e-6)) return;
    all.encodings.forEach((e, i) => {
      e.scaleResolutionDownBy = wanted[i];
    });
    await sender!.setParameters(all).catch(notNow);
  }

  private async fitAgain(track: LocalVideoTrack): Promise<void> {
    const row = rowsOf(await track.getRTCStatsReport().catch(notNow)).find((r) => r.type === "media-source");
    const [width, height] = [Number(row?.width), Number(row?.height)];
    if (width > 0 && height > 0 && this.sent === track) await this.fit(track, width, height);
  }

  /* ── Theirs ──────────────────────────────────────────────────────────────── */

  /** Ask for as much of it as is wanted now. */
  look(): void {
    if (!this.theirs) return;
    const { pub } = this.theirs;
    const { now, forVoices } = this.pace;
    const on = this.d.looking() && now !== "paused";
    pub.setEnabled(on);
    if (on) {
      const { VideoQuality } = this.library();
      pub.setVideoQuality(now === "slow" ? VideoQuality.LOW : VideoQuality.HIGH);
      pub.setVideoFPS(now === "slow" ? 1 : MOST_PICTURES);
    }
    const told = `${now} ${forVoices}`;
    if (told === this.told) return;
    this.told = told;
    this.d.onPace(now, forVoices);
  }

  showAnyway(): void {
    this.pace.show(Date.now());
    this.look();
  }

  /** What its connection says of itself, whichever way the picture goes. */
  async report(): Promise<Report> {
    return (await (this.sent ?? this.theirs?.track)?.getRTCStatsReport().catch(notNow)) as Report;
  }

  /**
   * With what was heard of everybody. A voice that is broken at its own end does
   * not count, or one bad line would take the picture from all; that of whoever
   * shows does: there, the picture is what fills the line. `beside`: the one voice
   * of a call of two, which has a connection of its own.
   */
  hear(theirs: Map<string, Report>, who: (id: string) => Voice, now: number, beside?: VoiceBeside): void {
    if (this.sent) void this.fitAgain(this.sent);
    if (!this.theirs || !this.d.looking()) return;
    const voices = new Map<string, Heard>();
    let one: HeardBeside | null = null;
    for (const [id, report] of theirs) {
      const p = who(id);
      if (!p || p.muted || (p.quality === "poor" && id !== this.theirs.from)) continue;
      const row = rowsOf(report).find((r) => r.type === "inbound-rtp");
      const all = Number(row?.totalSamplesReceived);
      if (!(all > 0)) continue;
      one = { all, made: Math.max(0, Number(row!.concealedSamples ?? 0) - Number(row!.silentConcealedSamples ?? 0)), waited: Number(row!.jitterBufferDelay ?? 0), sounds: Number(row!.jitterBufferEmittedCount ?? 0) };
      voices.set(id, one);
    }
    const worst = this.voices.worst(voices, now);
    this.pace.hear(beside && one ? beside.harmed(one, worst, this.pace.now, now) : worst, this.speed.now(), now);
    this.look();
    void this.seeSpeed(this.theirs.track);
  }

  private async seeSpeed(track: RemoteTrack): Promise<void> {
    const row = rowsOf(await track.getRTCStatsReport().catch(notNow)).find((r) => r.type === "inbound-rtp");
    if (!row || this.theirs?.track !== track) return;
    const seconds = row.totalAssemblyTime;
    this.speed.untold = typeof seconds !== "number";
    if (typeof seconds !== "number") return;
    const { bytesReceived: bytes, packetsReceived: packets, framesReceived: frames } = row;
    this.speed.arrived({ bytes: Number(bytes ?? 0), packets: Number(packets ?? 0), frames: Number(frames ?? 0), seconds }, Date.now());
  }
}

/* @silent:teardown — the room is closing, or somebody else shows by now: Praxis
   says who does, and the store acts on that. */
const leftToPraxis = () => {};
/* @silent:teardown — the connection is closing: there is nothing to count. */
const notNow = () => undefined;
