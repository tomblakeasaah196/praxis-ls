/**
 * The recording of a group call on this device (chapter G4 of
 * doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md): this person's own voice, and
 * the choice of whoever started the call. group-session.ts says when.
 *
 * EVERYBODY RECORDS THEMSELVES. Each page records its own microphone and nothing
 * of the others, so that every sentence stands under the right name. The raw
 * microphone, as with two people: muted is silent here too, whoever did it.
 *
 * EACH TIME A PERSON COMES IN IS A RECORDING OF ITS OWN (`stay`), with its own
 * numbers and its own word at the end: what lies between two of them is not
 * missing, they were not there. A refresh is not a new one.
 */
import { setCallRecording, type CallRecordingState } from "@/lib/smartcomm-api";
import type { GroupCallState } from "@/lib/group-call-api";
import type { CallHere } from "./call-memory";
import {
  callUploads, declareRecording, lastPartHere, recordFrom, recordingOn, recordingQueued, startRecording, stopRecording,
} from "./call-recording";
import { errText } from "./call-trouble";
import { playRecordingStarted } from "./recording-sound";

export type GroupRecordingState = {
  /** It is theirs to choose: they started the call, and the company records. */
  choice: boolean;
  /** What they have just ticked, until the server has answered. */
  wish: boolean | null;
  /** Turned on a moment ago, during the call: the words say so. */
  started: boolean;
  busy: boolean;
  /** Why the last choice did not take. */
  problem: string | null;
  /** Pieces of my own recording that could not be kept or sent. */
  lost: number;
};
export const NO_RECORDING: GroupRecordingState = { choice: false, wish: null, started: false, busy: false, problem: null, lost: 0 };

/** One coming in of this person. `part`: the highest number it had before this page. */
type Stay = { callId: string; seat: number; stay: number; key: string | null; part: number };
const mine = ({ callId, seat, stay, key }: Stay) => ({ callId, side: `p${seat}` as const, stay, key });

/** How long everybody reads "Recording started", as with two people. */
export const STARTED_MS = 5_000;
/** The longest a sign-out, or a reload that waited for the call, waits for the
 *  recording's last piece. */
const SETTLE_MS = 12_000;
const atMost = (what: Promise<unknown>, ms = SETTLE_MS): Promise<unknown> => Promise.race([what, new Promise((r) => setTimeout(r, ms))]);

/** The last piece is in the queue, which is kept. */
export const recordingKept = (): Promise<unknown> => atMost(recordingQueued());
/** And it is up: after a sign-out nothing here may speak for this person. */
export const recordingSent = (): Promise<unknown> => atMost(recordingQueued().then(() => callUploads().idle()));

type Deps = {
  get: () => { call: GroupCallState | null; recording: GroupRecordingState };
  set: (recording: GroupRecordingState) => void;
  /** The server's word about this call's recording. */
  heard: (callId: string, now: CallRecordingState) => void;
  /** It said no, or nothing: how does the call really stand? */
  ask: (callId: string) => void;
};

export class GroupRecording {
  private stream: MediaStream | null = null;
  /** The last choice, while the server has not answered it. */
  private wish: { callId: string; on: boolean } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly d: Deps) {}

  /* ── My own voice ────────────────────────────────────────────────────────── */

  /** From here on. Asked as often as anything changes; it starts once. */
  record(of: Stay, how: { stream: MediaStream; muted: boolean; away: boolean; callMs: () => number }): void {
    if (recordingOn()) return;
    this.stream = how.stream;
    startRecording({
      ...mine(of), stream: how.stream, muted: how.muted, held: how.away, first: of.part + 1, known: of.part, callMs: how.callMs,
      onLost: () => this.show({ lost: this.d.get().recording.lost + 1 }),
    });
  }

  /** The call has this microphone now: the next piece is on it. */
  follow(callId: string, stream: MediaStream): void {
    if (recordingOn() !== callId || this.stream === stream) return;
    this.stream = stream;
    recordFrom(stream);
  }

  /**
   * This coming in is over. BEFORE the microphone is let go: the last piece needs
   * it. Said also when nothing was recorded of it, or the summary would wait ten
   * minutes for a piece that never comes.
   */
  stop(of: Stay, recorded: boolean): void {
    if (recordingOn() === of.callId) stopRecording({ complete: true });
    else if (recorded && of.stay) void declareRecording(mine(of), of.part).catch(notKept);
  }

  /** The highest piece of this coming in that this browser has anything of. */
  static async partOf(kept: CallHere): Promise<number> {
    return Math.max(kept.part, await lastPartHere(kept.callId, kept.side, kept.stay));
  }
  /** One that a page of this browser never lived to end, and that this person
   *  has come in again after. */
  static async leftOpen(kept: CallHere): Promise<void> {
    await declareRecording(kept, await GroupRecording.partOf(kept)).catch(notKept);
  }

  /* ── The choice ──────────────────────────────────────────────────────────── */

  /** Two short notes, and "Recording started" for as long as it takes to read. */
  sayStarted(): void {
    playRecordingStarted();
    if (this.timer) clearTimeout(this.timer);
    this.show({ started: true });
    this.timer = setTimeout(() => this.show({ started: false }), STARTED_MS);
  }

  /**
   * The tick while nobody else has come yet, both ways, and the button during the
   * call. The tick moves at once and is put right by the answer; a second change
   * of mind waits for the first, and the last one wins. During the call nothing
   * is said until the server has said it: then everybody starts together.
   */
  async choose(on: boolean): Promise<void> {
    const { call, recording } = this.d.get();
    if (!call || !recording.choice) return;
    const id = call.call_id;
    const here = () => this.d.get().call?.call_id === id;
    const wish = () => (this.wish?.callId === id ? this.wish.on : null);
    const telling = wish() !== null;
    this.wish = { callId: id, on };
    if (call.status === "RINGING") this.show({ wish: on });
    if (telling) return;
    this.show({ busy: true, problem: null });
    for (let ask = wish(); ask !== null && here(); ask = wish()) {
      try {
        const now = await setCallRecording(id, ask);
        if (wish() !== ask) continue;
        this.wish = null;
        this.d.heard(id, now);
      } catch (err) {
        if (wish() !== null) this.wish = null;
        if (!here()) break;
        this.show({ problem: errText(err) });
        this.d.ask(id);
      }
    }
    if (wish() !== null) this.wish = null;
    if (here()) this.show({ busy: false, wish: null });
  }

  private show(what: Partial<GroupRecordingState>): void {
    this.d.set({ ...this.d.get().recording, ...what });
  }
}

/* @silent:storage — the queue keeps what it could not write down, and the
   server's deadline ends a recording that nobody ended. */
const notKept = () => {};
