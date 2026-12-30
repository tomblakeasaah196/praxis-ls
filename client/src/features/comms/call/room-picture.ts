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
import { MOST_PICTURES } from "./screen-capture";

type Library = typeof import("livekit-client");

/** Praxis has said that I may; the call server's word follows. */
const MAY_MS = 5_000;
const MOST = { maxBitrate: 800_000, maxFramerate: MOST_PICTURES };
/** Beside the sharp picture a small one is sent, for a weak line and for the first
 *  moment: a new page of the sharp one is four seconds of a 500 kbit/s line, of
 *  this one less than one. This wide, words can still be read. Limited where it is
 *  made, or somebody who scrolls would fill a weak line with it. */
const SMALL = { width: 960, maxBitrate: 150_000, maxFramerate: 2 };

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
    const { room, sent } = this;
    this.sent = null;
    if (room && sent) void room.localParticipant.unpublishTrack(sent, true).catch(leftToPraxis);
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
    const { width, height } = await track.waitForDimensions();
    const small = new VideoPreset(SMALL.width, Math.round((height * SMALL.width) / (width || 1)), SMALL.maxBitrate, SMALL.maxFramerate);
    this.sent = track;
    await room.localParticipant.publishTrack(track, {
      source: Track.Source.ScreenShare, videoCodec: "vp9", scalabilityMode: "L1T3",
      simulcast: width > SMALL.width, screenShareSimulcastLayers: [small],
      backupCodec: { codec: "vp8", encoding: MOST }, screenShareEncoding: MOST, degradationPreference: "maintain-resolution",
    });
    if (this.sent !== track && this.room === room) void room.localParticipant.unpublishTrack(track, true).catch(leftToPraxis);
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

  /**
   * With what was heard of everybody. A voice that is broken at its own end does
   * not count, or one bad line would take the picture from all; that of whoever
   * shows does: there, the picture is what fills the line.
   */
  hear(theirs: Map<string, Report>, who: (id: string) => Voice, now: number): void {
    if (!this.theirs || !this.d.looking()) return;
    const voices = new Map<string, Heard>();
    for (const [id, report] of theirs) {
      const p = who(id);
      if (!p || p.muted || (p.quality === "poor" && id !== this.theirs.from)) continue;
      const row = rowsOf(report).find((r) => r.type === "inbound-rtp");
      const all = Number(row?.totalSamplesReceived);
      if (all > 0) voices.set(id, { all, made: Math.max(0, Number(row!.concealedSamples ?? 0) - Number(row!.silentConcealedSamples ?? 0)) });
    }
    this.pace.hear(this.voices.worst(voices, now), this.speed.now(), now);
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
