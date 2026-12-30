/**
 * 1:1 call session — the ONE call this tab is in.
 *
 * Module-level by necessity: a ring can arrive while the user is on any
 * screen, so the state cannot live in a chat component. `useCall()` reads a
 * small external store written by socket events, the service worker and the
 * user's actions (dial, answer, decline, hang-up); comms-live renders it.
 *
 * The server row is the truth (state machine and timers); this module routes
 * user intent to REST and server signals to the UI; the engine owns the
 * RTCPeerConnection and the mic. A transition the server refuses (409) is
 * re-synced from the row or the terminal socket event.
 *
 * A PERSON CAN BE ON TWO CALLS (owner, 29/12/2026): the one this tab holds an
 * engine for, which `state.call` is, and one on hold, which is `parked` and has
 * none. Going from one to the other is letting go of an engine and coming back
 * to a call, exactly as after a refresh.
 */
import * as React from "react";
import {
  CallEngine, GIVE_UP_MS, RING_TIMEOUT_S, MEDIA_BEAT_MS, openMic, primeRemoteAudio, primeNoiseContext,
  type Handed, type NoiseFilterReason, type NoiseFilterStatus, type QualitySample, type ResumedCall,
  type SessionDescription, type VoiceLevels,
} from "./call-engine";
import { presentRing, updateRingNotification, dismissRingNotification, parseCallLink, type RingChannel } from "./ring-surface";
import { takeCallIntent } from "./call-intent";
import { fetchCallPrefs, saveCallPrefs } from "@/lib/preferences";
import {
  dialCall, acceptCall, reportCallAlive, getCall, getCallState, getCallTurn, getCurrentCall,
  getRingingCalls, holdCall, rejoinCall, reportCallView, resumeCall, setCallRecording, switchCall,
  type Call, type CallHoldState, type CallRecordSide, type CallState, type CallStatus, type CurrentCall,
  type RejoinedCall, type RingingCall, type StartedCall,
} from "@/lib/smartcomm-api";
import { anyEnding, endOnServer, flushCallEnds, isEnding } from "./call-end-outbox";
import {
  callUploads, declareRecording, holdRecording, lastPartHere, muteRecording, recordFrom, recordingQueued, resumeCallUploads,
  startRecording, stopRecording,
} from "./call-recording";
import {
  forgetCall, memoryIsBack, recallCall, releaseCall, rememberCall, rememberMuted, rememberRecorded, takeCall, THIS_PAGE,
  type CallHere,
} from "./call-memory";
import { MicWatch } from "./call-mic-watch";
import { syncChords } from "./call-chords";
import {
  audioControl, canSetSinkId, listAudioDevices, type AudioState, type PhoneRoute,
} from "./audio-route";
import {
  getCommsSocket, commsSocketReady, closeCallLine, onCommsSocketClosed, openCallLine, renewCommsSocket,
} from "@/lib/comms-socket";
import { ApiError } from "@/lib/api-client";
import { reportFailure } from "@/lib/fault-capture";
import { reportClientError } from "@/lib/error-reporting";
import { tr } from "@/lib/i18n";
import { tokenStore } from "@/lib/token-store";
import { unlockAudio } from "@/lib/notif-sound";
import { syncRingback } from "./ringback";
import { playRecordingStarted } from "./recording-sound";
import { callAudioContext, isHandheld, syncCallAwake } from "./call-awake";
import { activity } from "@/lib/activity";
import { registerLiveCall } from "@/lib/live-call";

export { callUploads, resumeCallUploads };

/** `dialing` is the moment between the tap and the server's answer: set
 *  synchronously, so a double tap cannot dial twice (audit E7). */
export type Phase = "idle" | "dialing" | "outgoing" | "incoming" | "connecting" | "in_call" | "ended";

/** Why a call ended, as the toast says it. The server's reasons, plus
 *  `answered_elsewhere` for a ring picked up on another device (audit E8). */
export type EndedReason = string;

export type SessionState = {
  phase: Phase;
  call: Call | null;
  peerName: string | null;
  /** Their photo, where the screen that dialled already had it. */
  peerPhoto: string | null;
  /** Local ring countdown — UX only; the server sweep is the truth. */
  ringSecondsLeft: number;
  /** Seconds since media connected — the UI clock. */
  elapsedS: number;
  muted: boolean;
  /** The other side's microphone is muted, as they last told us (`call:mute`).
   *  False again the moment the call's engine stops. */
  peerMuted: boolean;
  /** True from 29:00 (the one-minute warning). */
  warning: boolean;
  /** Terminal reason for the toast; cleared when the session returns to idle. */
  endedReason: EndedReason | null;
  /** Transient error (dial failed, no microphone) for the caller's screen. */
  lastError: string | null;
  /** Why Answer did not take, shown on the ring, which is still on: the
   *  microphone was refused, or Praxis is not connected. */
  answerError: string | null;
  /** Somebody rang while this call was on and was told it is busy: the quiet
   *  line with their name, until the call ends. */
  calledMeanwhile: SomeCall | null;
  /** Somebody who is calling now, and waits for me: Hold and Answer. `recorded`:
   *  what they chose, read before the answer like any other ring (G0). */
  waitingCaller: (SomeCall & { recorded: boolean }) | null;
  /** The person I call is on another call, and I wait for them. */
  peerBusy: boolean;
  /** The call is on hold: who is away from it, and since when by this clock. */
  hold: { me: boolean; them: boolean; since: number } | null;
  /** The device took the microphone and only a tap will bring it back. */
  micNeedsTap: boolean;
  /** My other call, which is on hold: the switch goes there. */
  parked: SomeCall | null;
  /** Between two calls: the request to go to the other is on its way. */
  switching: boolean;
  /** One of my two calls ended while the other goes on, for the toast. */
  otherEnded: { call: Call; reason: EndedReason; name: string | null } | null;
  /** Something that did not work during a call, for the toast. */
  notice: string | null;
  /** Is this call recorded: the company's switch and the caller's choice (G0). */
  recordingEnabled: boolean;
  /** This person is the caller and the company records: the choice is theirs. */
  recordingChoice: boolean;
  /** Recording has just started during the call: the words say so for a moment. */
  recordingStarted: boolean;
  /** Turning it on during the call is on its way to the server. */
  recordingBusy: boolean;
  /** Why the caller's last choice did not take, beside the control. */
  recordingProblem: string | null;
  /** Parts of this side's audio that never uploaded. */
  recordingLost: number;
  /** A summary just became ready (or gained an update), for the shell's toast. */
  summaryNotice: { call_id: string; status: string } | null;
  /** Bumped on every `call:summary_ready`, so an open conversation re-reads
   *  its pinned draft (owner decision O3). */
  summaryTick: number;
  /** A transcription failure on a call, by reason code (rendered by PR-6). */
  transcriptionIssue: { call_id: string; reason: string } | null;
  /** The outbound noise filter: what the user asked for and what happened. */
  noise: { enabled: boolean; status: NoiseFilterStatus; reason: NoiseFilterReason | null };
  /** The quality dot's latest getStats() sample. */
  quality: QualitySample;
  /** Media dropped mid-call and is being recovered. */
  recovering: boolean;
  /** The browser refused to play the other side's voice (audit E4): the call
   *  screen shows "Tap to hear". */
  audioBlocked: boolean;
  /** Where the call's sound plays, and the one control this device can offer
   *  for it (audio-route.ts). `none` on an iPhone and most browsers. */
  audio: AudioState;
  /** An expired ring link opened a call that is already over: one-tap redial. */
  redial: { groupId: string; name: string | null } | null;
  /** A call the server says this user is on and this device does not hold:
   *  another device's, or one an earlier page here left behind. A line says so
   *  and offers End Call, whatever else this tab is doing, and Continue Here
   *  once it has been answered. `problem`: why that did not work. */
  elsewhere: Elsewhere | null;
  /** This person can take calls here (the ringing read answered); null until
   *  it has been asked, false when calls are off or not theirs to use. */
  callsAvailable: boolean | null;
};

type SomeCall = { callId: string; groupId: string; name: string | null };
type Elsewhere = {
  callId: string;
  peerName: string | null;
  status: "ringing" | "in_call";
  side: CallRecordSide;
  groupId: string;
  problem?: string | null;
};

const NO_AUDIO: AudioState = { kind: "none", busy: false, failed: false };

const INITIAL: SessionState = {
  phase: "idle", call: null, peerName: null, peerPhoto: null, ringSecondsLeft: 0,
  elapsedS: 0, muted: false, peerMuted: false, warning: false, endedReason: null, lastError: null,
  answerError: null, calledMeanwhile: null, waitingCaller: null, peerBusy: false, hold: null,
  micNeedsTap: false, parked: null, switching: false, otherEnded: null, notice: null,
  recordingEnabled: false, recordingChoice: false, recordingStarted: false, recordingBusy: false, recordingProblem: null,
  recordingLost: 0, summaryNotice: null, summaryTick: 0, transcriptionIssue: null,
  noise: { enabled: false, status: "off", reason: null },
  quality: { state: "good", rttMs: null, jitterMs: null, lossPct: null },
  recovering: false, audioBlocked: false, audio: NO_AUDIO, redial: null, elsewhere: null, callsAvailable: null,
};

/** After the local countdown reaches zero, how long a still-RINGING row is
 *  believed before this tab ends the ring itself (one sweep interval): a
 *  ring can never stick (audit A13). */
export const RING_EXPIRY_GRACE_MS = 15_000;
/** The ringing read is not repeated more often than this. */
const RECONCILE_MIN_MS = 2_000;
/** A local ring younger than this is kept even if the ringing read (which
 *  may have raced it) does not list it. */
const RECONCILE_GRACE_MS = 4_000;
/** How long a dial or an answer waits for the live connection to come back.
 *  Without it the two devices can never find each other. */
export const LIVE_WAIT_MS = 5_000;
/** While the sound is away, how often the call's own state is read: the other
 *  side may have hung up, and the event for that needs the same network. */
export const RECOVERING_CHECK_MS = 5_000;
/** Without sound for this long and not a word from the other side either: a live
 *  connection that is up may be a dead one that has not noticed. Opened again. */
const QUIET_LINE_MS = 6_000;
/** The server has this long to say that they are away and not lost. */
const THEY_ARE_AWAY_MS = 1_500;
/** Coming back to a call, the server is asked again this often. */
export const COME_BACK_EVERY_MS = 2_000;

let state: SessionState = INITIAL;
let engine: CallEngine | null = null;
let ringTimer: ReturnType<typeof setInterval> | null = null;
let ringExpiryTimer: ReturnType<typeof setTimeout> | null = null;
let endTimer: ReturnType<typeof setTimeout> | null = null;
/** When this tab started ringing for the current call (reconcile's grace). */
let ringStartedAt = 0;
/** What the caller said about the way between us while the phone was still
 *  ringing here, in its order: given to the engine the answer creates (E2). */
type PeerSignal = SessionDescription | { candidate: unknown | null };
let early: { callId: string; signals: PeerSignal[] } | null = null;
/** Rings this tab has answered, declined or seen end: never presented again,
 *  even while the row still says RINGING for a moment. */
const handledRings = new Set<string>();
/** Calls this tab has heard the end of, so a read that raced the event cannot
 *  bring one back. */
const overCalls = new Set<string>();
/** The keys to my calls (smartcomm.call.key.js on the server), from the dial,
 *  the answer or the return. They outlive a lock. */
const keys = new Map<string, string | null>();
const keyOf = (callId: string): string | null => keys.get(callId) ?? null;

/** The call this tab is on, for what its engine and its recording need. */
type OnCall = {
  callId: string;
  side: CallRecordSide;
  /** When it was answered, by this device's clock. */
  answeredAt: number | null;
  /** The recording: the first part number free here, and how many there were. */
  first: number;
  known: number;
};
let on: OnCall | null = null;
/** My other call, on hold: everything needed to come back to it. */
type Resting = {
  row: Call; side: CallRecordSide; peerName: string | null; peerPhoto: string | null; muted: boolean;
  /** Its recording was turned on while I was away from it (G0): said when I come back. */
  recordedSince?: boolean;
  /** The page before this one went away while it was not recorded, and it is now. */
  unheard?: boolean;
};
let parked: Resting | null = null;
/** The call this tab is coming back to, until it has an engine again. */
let returning: string | null = null;
/** Dialled here before a refresh and still ringing there: its microphone. */
let dialledMic: Promise<MediaStream> | null = null;
let micWatch: MicWatch | null = null;
/** The newest word about the hold of the call this tab is on (server's time). */
let holdAt = 0;
/** Their phone's page left the screen, and nobody said its microphone works. */
let peerOut = false;
/** No answer yet about which call I am on: this page may be a refreshed one. */
let starting = true;
let recoveryCheckTimer: ReturnType<typeof setInterval> | null = null;
let mediaBeatTimer: ReturnType<typeof setInterval> | null = null;
/** The caller's last choice about one call, while the server is being told. */
let recordingWish: { callId: string; on: boolean } | null = null;
let recordingStartedTimer: ReturnType<typeof setTimeout> | null = null;
/** undefined = not asked yet; null = follows the tenant default. */
let userNoisePref: boolean | null | undefined;
/** The tenant's default for the yard filter, from the call row. Off until a
 *  row says otherwise (audit E5: off until verified on devices). */
let tenantNoiseDefault = false;
/** A ring deep link or notification action, kept until the ring resolves. */
let pendingLink: { callId: string; action: "accept" | "decline" | null } | null = null;

const subs = new Set<() => void>();

/** The phase now. Read through a call after an await: TypeScript keeps a
 *  narrowing of `state.phase` across awaits that the world does not. */
function phaseNow(): Phase {
  return state.phase;
}

/** Released when the call is over. A person on a call is working, hands off
 *  the keyboard or not: the screen must not lock under them (lib/activity.ts). */
let callHold: (() => void) | null = null;

function set(patch: Partial<SessionState>) {
  state = { ...state, ...patch };
  const onCall = state.phase !== "idle" && state.phase !== "ended";
  if (onCall && !callHold) callHold = activity.hold("call");
  else if (!onCall && callHold) {
    // Once the last piece of the recording is in the queue, which is kept: a
    // reload that waited for the call must not lose it (lib/activity.ts).
    void Promise.race([recordingQueued(), new Promise((r) => setTimeout(r, SETTLE_MS))]).finally(callHold);
    callHold = null;
  }
  // CALL-04: the caller's ringback follows the phase, whatever moved it.
  syncRingback(state.phase);
  // A phone's screen is held on for the whole call, locked or not (FN-6).
  syncCallAwake(state.phase);
  for (const fn of subs) fn();
}
/** The state a call starts from: what is not about one call stays. */
const fresh = (): SessionState => ({
  ...INITIAL,
  summaryTick: state.summaryTick,
  elsewhere: state.elsewhere,
  callsAvailable: state.callsAvailable,
  otherEnded: state.otherEnded,
  notice: state.notice,
  waitingCaller: state.waitingCaller,
  parked: parked && { callId: parked.row.call_id, groupId: parked.row.group_id, name: parked.peerName },
});
function subscribe(fn: () => void) {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function useCall(): SessionState {
  return React.useSyncExternalStore(subscribe, () => state, () => state);
}

/** The logged-in user's id, read the same way auth-context persists it. */
export function myUserId(): string | null {
  try {
    const raw = localStorage.getItem("praxis.user");
    if (!raw) return null;
    const u = JSON.parse(raw) as { user_id?: string };
    return u.user_id ?? null;
  } catch {
    return null;
  }
}
const currentUserId = myUserId;

/** The server's error text, translated for the cases it can be. */
function errText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "CALLER_BUSY") return tr("You are already on a call");
    if (err.code === "CALLEE_BUSY") return tr("That person is on another call");
    if (err.message) return err.message;
  }
  return tr("Could not connect the call");
}

/** Why the microphone could not be opened, in words a person can act on. */
function micErrText(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return tr("Microphone blocked. Allow it for this site to make and take calls");
  }
  if (name === "NotFoundError" || (err instanceof Error && err.message === "no-media-device")) {
    return tr("No microphone found on this device");
  }
  return tr("The microphone could not be opened");
}

function clearRing() {
  if (ringTimer) clearInterval(ringTimer);
  ringTimer = null;
  if (ringExpiryTimer) clearTimeout(ringExpiryTimer);
  ringExpiryTimer = null;
}
function clearEndTimer() {
  if (endTimer) clearTimeout(endTimer);
  endTimer = null;
}
/** Why a call cannot start or be answered right now, when it is this device. */
const notConnectedText = () => tr("Praxis is not connected. Check your connection and try again.");

/** The server did not decide this: the network, a gateway, a fault, "not now". */
function undecided(err: unknown): boolean {
  const status = err instanceof ApiError ? err.status : 0;
  return status === 0 || status === 401 || status === 408 || status === 429 || status >= 500;
}

const codeOf = (err: unknown): string | undefined => (err instanceof ApiError ? err.code : undefined);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** "NotReadableError: Could not start audio source", for the call's record. */
function failureReason(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`.slice(0, 120);
  return String(err ?? "unknown").slice(0, 120);
}

/** Local ring countdown; at zero the row is re-read. */
function startRingCountdown(onZero: () => void) {
  clearRing();
  ringTimer = setInterval(() => {
    const left = state.ringSecondsLeft - 1;
    if (left <= 0) {
      if (ringTimer) clearInterval(ringTimer);
      ringTimer = null;
      set({ ringSecondsLeft: 0 });
      onZero();
    } else {
      set({ ringSecondsLeft: left });
    }
  }, 1000);
}

function applyRow(row: Call) {
  if (row.recording_enabled !== undefined) set({ recordingEnabled: row.recording_enabled });
  if (row.recording_available !== undefined) set({ recordingChoice: row.recording_available });
  if (row.noise_suppression !== undefined) tenantNoiseDefault = row.noise_suppression === true;
}

/** The effective filter setting: the person's override, else the tenant's. */
function resolveNoiseEnabled(): boolean {
  return userNoisePref === undefined || userNoisePref === null
    ? tenantNoiseDefault
    : userNoisePref;
}

/** Load the per-user override once per tab; a failure follows the tenant. */
function ensureNoisePref(): void {
  if (userNoisePref !== undefined) return;
  fetchCallPrefs()
    .then((p) => {
      userNoisePref = p.noiseSuppression;
    })
    .catch(() => {
      /* @silent:parse — the tenant default is the honest fallback. */
    });
}

function toIdleIfEnded(callId: string) {
  clearEndTimer();
  endTimer = setTimeout(() => {
    if (state.phase === "ended" && state.call?.call_id === callId) {
      set({ phase: "idle", endedReason: null });
    }
  }, 4000);
}

/**
 * Tell the server our media is up, every MEDIA_BEAT_MS, for as long as it is
 * (field note FN-2).
 *
 * The server's liveness sweep reads SOCKET presence, and a socket is not the
 * call: the audio is peer-to-peer and the server never sees it. A 4G handover
 * in the corridor drops the socket for tens of seconds with the conversation
 * still going, and the sweep used to end those calls. This beat is the only
 * thing that can tell it otherwise, so it goes over HTTP — the socket is the
 * transport that may be down.
 *
 * It stops while the engine is recovering, because then the media really is
 * not up and a beat would be a lie that keeps a dead call alive to the cap. On
 * hold it goes on: nobody is judged by sound then, and the answer says when the
 * hold is over to a page that did not hear it.
 *
 * Its answer says how the call stands, and it is listened to (FN-5): a tab that
 * missed the end showed a call that was over until somebody pressed End Call.
 */
function startMediaBeat(callId: string) {
  stopMediaBeat();
  const beat = async () => {
    if (state.call?.call_id !== callId || state.phase !== "in_call" || state.recovering) return;
    try {
      const said = await reportCallAlive(callId, keyOf(callId));
      recordingIs(callId, said?.recording_enabled, said?.recording_on_at);
      if (said?.status && said.status !== "IN_CALL") void checkCall(callId);
      else applyHold(callId, said);
    } catch (err) {
      /* @silent:parse — the beat did not land (offline, a rate limit). The
         defined fallback is the server's own liveness window, which tolerates
         three missed beats, and the 30-minute cap behind it. A refusal is an
         answer, and is looked into. */
      if (!undecided(err) || (err instanceof ApiError && err.status === 401)) void checkCall(callId);
    }
  };
  void beat();
  mediaBeatTimer = setInterval(() => void beat(), MEDIA_BEAT_MS);
}

function stopMediaBeat() {
  if (mediaBeatTimer) clearInterval(mediaBeatTimer);
  mediaBeatTimer = null;
}

/** Is this device on the call: does it hold its engine, or is it on its way
 *  back to it? Every phase but `idle` and `ended` shows a call surface
 *  (comms-live), and neither ever outlives them. */
const holding = (): boolean => engine !== null || returning !== null;

/** What this browser keeps of a call goes once its last part is in the queue. */
function doneWith(callId: string): void {
  void recordingQueued().finally(() => {
    forgetCall(callId);
    releaseCall(callId);
  });
}

/** A call of mine is over: stop here, whoever ended it. The recorder's tail
 *  goes up exactly as if End Call had been pressed. With another call of mine on
 *  hold, that one goes on where this one stopped (point 19). */
function endHere(callId: string, patch: { call?: Call | null; endedReason: EndedReason }): void {
  handledRings.add(callId);
  overCalls.add(callId);
  void dismissRingNotification(callId);
  if (parked?.row.call_id === callId) return parkedIsOver(patch);
  const next = parked;
  const ended = { call: patch.call ?? state.call, reason: patch.endedReason, name: state.peerName };
  // BEFORE the engine stops: the recorder's final chunk needs the open mic.
  stopRecording({ complete: true });
  const handed = next ? engine?.handOver() ?? null : null;
  stopEngine();
  doneWith(callId);
  if (!next) {
    set({ phase: "ended", waitingCaller: null, ...patch });
    toIdleIfEnded(callId);
    return;
  }
  parked = null;
  set({ otherEnded: ended.call && { ...ended, call: ended.call } });
  void comeBack(next, { handed, fromHold: true });
}

/** The call on hold ended: the one I am talking on goes on as it is. */
function parkedIsOver(patch: { call?: Call | null; endedReason: EndedReason }): void {
  const it = parked;
  if (!it) return;
  parked = null;
  const callId = it.row.call_id;
  const parts = recallCall(callId, null)?.part;
  if ((it.recordedSince || it.row.recording_enabled !== false) && parts !== undefined) {
    void declareRecording({ callId, side: it.side, key: keyOf(callId) }, parts).catch(() => {
      /* @silent:storage — the server's deadline finalises an undeclared side. */
    });
  }
  doneWith(callId);
  set({ parked: null, otherEnded: { call: patch.call ?? it.row, reason: patch.endedReason, name: it.peerName } });
}

/**
 * How does a call of mine stand? Over there means over here: the end is an
 * event, and an event sent while the live connection was away, or while this
 * page was locked, is simply gone (field note FN-5).
 */
async function checkCall(callId: string): Promise<void> {
  const known = () => (holding() && state.call?.call_id === callId ? state.call : parked?.row.call_id === callId ? parked.row : null);
  let now: CallState;
  try {
    now = await getCallState(callId, keyOf(callId));
  } catch (err) {
    // The call's key is refused only once the call is over.
    const over = err instanceof ApiError && (err.status === 404 || (err.status === 401 && keyOf(callId) !== null));
    if (over && known()) endHere(callId, { endedReason: "ended" });
    /* @silent:parse — no answer decides nothing; the next beat asks again. */
    return;
  }
  const row = known();
  if (!row) return;
  if (now.status !== "IN_CALL" && now.status !== "RINGING") {
    return endHere(callId, { call: { ...row, ...now }, endedReason: now.end_reason ?? "ended" });
  }
  // While the caller's own choice is on its way, it is newer than this.
  if (recordingWish?.callId !== callId) recordingIs(callId, now.recording_enabled, now.recording_on_at);
  if (now.status !== "IN_CALL" || state.call?.call_id !== callId) return;
  answered(now);
  applyHold(callId, now);
}

/** The other person has answered: the ring and its countdown are over, and
 *  sound has thirty seconds to come. */
function answered(said?: CallHoldState & { connected_at?: string | null }): void {
  clearRing();
  if (on && on.answeredAt === null) {
    // By the server's own clock where it gave both times: the recording is laid
    // out from here.
    const ago = said?.at && said.connected_at ? said.at - Date.parse(said.connected_at) : 0;
    on.answeredAt = Date.now() - Math.max(0, ago);
  }
  if (state.phase === "outgoing") set({ phase: "connecting", peerBusy: false });
  if (dialledMic && state.call && on) {
    // Dialled before this page was refreshed: taken up again now that there is
    // a call to take up.
    const mic = dialledMic;
    dialledMic = null;
    const { call, peerName, peerPhoto, muted } = state;
    void comeBack({ row: call, side: on.side, peerName, peerPhoto, muted }, { mic });
    return;
  }
  engine?.expectMedia();
}

function stopRecoveryCheck() {
  if (recoveryCheckTimer) clearInterval(recoveryCheckTimer);
  if (quietLineTimer) clearTimeout(quietLineTimer);
  recoveryCheckTimer = quietLineTimer = null;
}

/* ── What the two devices say to each other (point 14) ───────────────────── */

/** The line opened with the call's key while the page is locked. */
let lockedLine: { callId: string; socket: ReturnType<typeof getCommsSocket> } | null = null;
/** When the other side was last heard on this call's signals. */
let heardAt = 0;
let quietLineTimer: ReturnType<typeof setTimeout> | null = null;

/** The line this call's signals go over. */
const theLine = () => lockedLine?.socket ?? getCommsSocket();

/**
 * Send one of the call's signals, over a line that is up or not at all.
 *
 * socket.io keeps what is emitted while it is down and sends it all when it is
 * back. For a call that is a burst of offers and answers from attempts that are
 * over, and it undid the repair that was just being made (14d). What is lost
 * here is made up for: on every return of the line both sides say it anew.
 */
function say(event: string, payload: Record<string, unknown>): void {
  if (theLine().connected) theLine().emit(event, payload);
}

/** Praxis was locked during a call: its signals get a line of their own. */
function openLockedLine(): void {
  const callId = state.call?.call_id;
  const key = callId ? keyOf(callId) : null;
  if (!holding() || !callId || !key || lockedLine) return;
  const socket = openCallLine(key);
  lockedLine = { callId, socket };
  wireSignals(socket);
  socket.on("connect", lineIsBack);
}

function closeLockedLine(): void {
  if (!lockedLine) return;
  lockedLine = null;
  closeCallLine();
}

/** The line is up again during a call: what was said meanwhile is gone. */
function lineIsBack(): void {
  const callId = state.call?.call_id;
  if (!engine || !callId) return;
  engine.liveConnectionBack();
  if (state.phase === "in_call") announceMute(callId, true);
  void checkCall(callId);
}

function peerSaid(callId: string | undefined, signal: PeerSignal): void {
  if (!callId || state.call?.call_id !== callId) return;
  heardAt = Date.now();
  if (engine) return give(engine, signal);
  // Coming back here: what is on its way was meant for the page before this one.
  if (returning) return;
  // Still ringing here. A newer offer makes what came before it old.
  if (early?.callId !== callId || ("sdp" in signal && early.signals.some((s) => "sdp" in s))) {
    early = { callId, signals: [] };
  }
  early.signals.push(signal);
}

function give(e: CallEngine, signal: PeerSignal): void {
  if ("sdp" in signal) void e.applyRemoteDescription(signal);
  else void e.addRemoteIceCandidate(signal.candidate);
}

function stopEngine() {
  engine?.stop();
  engine = null;
  on = null;
  early = null;
  returning = null;
  peerOut = false;
  holdAt = 0;
  micWatch?.stop();
  micWatch = null;
  void dialledMic?.then((mic) => mic.getTracks().forEach((t) => t.stop())).catch(() => {
    /* @silent:teardown — it never opened. */
  });
  dialledMic = null;
  syncChords(false);
  closeLockedLine();
  stopMediaBeat();
  stopRecoveryCheck();
  clearRing();
  // What was only true of the live media goes with it: the other side's
  // microphone, this device's sound control, and a hold.
  if (state.peerMuted || state.audio !== NO_AUDIO || state.hold || state.micNeedsTap) {
    set({ peerMuted: false, audio: NO_AUDIO, hold: null, micNeedsTap: false });
  }
}

/* ── The caller decides if the call is recorded (G0) ─────────────────────── */

/** How long both read "Recording started" before the line goes back to
 *  "This call is recorded." */
export const RECORDING_STARTED_MS = 5_000;

/**
 * What the server says about this call's recording, however it was heard: the
 * event, the answer to a beat, or the call's own state. `at` is set only when it
 * was turned on during the call, and that is what two notes and "Recording
 * started" are for; while it rings only the words change.
 */
function recordingIs(callId: string, recorded: boolean | undefined, at: string | null = null): void {
  const call = state.call;
  if (recorded === undefined || call?.call_id !== callId) return;
  const was = state.recordingEnabled;
  if (was !== recorded || call.recording_enabled !== recorded) {
    // Once on it stays on, so an answer that says off is older than the call.
    if (!recorded && was && state.phase === "in_call") return;
    set({ call: { ...call, recording_enabled: recorded, recording_on_at: at }, recordingEnabled: recorded, recordingProblem: null });
    rememberRecorded(callId, recorded);
    if (recorded && !was && at) sayStarted();
  }
  if (recorded && state.phase === "in_call" && engine) recordHere(callId, engine);
}

/** Two notes, and "Recording started" for as long as it takes to read it. */
function sayStarted(): void {
  playRecordingStarted();
  set({ recordingStarted: true });
  if (recordingStartedTimer) clearTimeout(recordingStartedTimer);
  recordingStartedTimer = setTimeout(() => set({ recordingStarted: false }), RECORDING_STARTED_MS);
}

/** The answer to an accept or a return may have left the server before the
 *  recording was turned on, and arrive after the event that said so. */
function asHeard<R extends Call>(row: R): R {
  const at = state.call?.call_id === row.call_id ? state.call.recording_on_at : null;
  return at && row.recording_enabled === false ? { ...row, recording_enabled: true, recording_on_at: at } : row;
}

/**
 * The caller's tick while it rings, and their button during the call. The tick
 * moves at once and is put right by the answer; a second change of mind waits
 * for the first, and the last one wins. During the call nothing is said until
 * the server has said it: then both sides start together.
 */
export async function chooseRecording(recorded: boolean): Promise<void> {
  const id = state.call?.call_id;
  if (!id || !state.recordingChoice) return;
  const mine = () => state.call?.call_id === id;
  // This person can have two calls: a wish belongs to one of them.
  const wish = () => (recordingWish?.callId === id ? recordingWish.on : null);
  const before = state.recordingEnabled;
  const telling = wish() !== null;
  recordingWish = { callId: id, on: recorded };
  if (state.phase === "outgoing") recordingIs(id, recorded);
  if (telling) return;
  set({ recordingBusy: true, recordingProblem: null });
  for (let ask = wish(); ask !== null && mine(); ask = wish()) {
    try {
      const now = await setCallRecording(id, ask);
      if (wish() !== ask) continue;
      recordingWish = null;
      recordingIs(id, now.recording_enabled, now.recording_on_at);
    } catch (err) {
      if (wish() !== null) recordingWish = null;
      if (!mine()) break;
      if (phaseNow() === "outgoing") recordingIs(id, before);
      set({ recordingProblem: errText(err) });
      // Refused or unheard: what the call really is decides what is shown.
      void checkCall(id);
    }
  }
  if (wish() !== null) recordingWish = null;
  if (mine()) set({ recordingBusy: false });
}

/* ── On hold (points 17 and 18) ──────────────────────────────────────────── */

const heldAs = (hold: SessionState["hold"]) => (hold ? (hold.me ? "away" as const : "waiting" as const) : null);

/**
 * What the server says about the hold of the call this tab is on. It comes from
 * an event, a beat, a read and the answers to our own words, in no fixed order;
 * the newest counts. Neither side is heard and nothing is recorded, and whoever
 * waits hears the chords, from their own device.
 */
function applyHold(callId: string, said: CallHoldState | null | undefined): void {
  if (!said?.at || !on || on.callId !== callId || !holding() || said.at < holdAt) return;
  holdAt = said.at;
  const [me, them] = on.side === "caller"
    ? [said.caller_away_since, said.callee_away_since] : [said.callee_away_since, said.caller_away_since];
  // For the person who waits, it is the other one's time that counts.
  const since = them ?? me;
  if ((state.hold?.me ?? false) === !!me && (state.hold?.them ?? false) === !!them) return;
  const hold = since ? { me: !!me, them: !!them, since: Date.now() - Math.max(0, said.at - Date.parse(since)) } : null;
  // A call on hold is not one that is reconnecting, whatever it did before.
  set(hold ? { hold, recovering: false } : { hold });
  engine?.setHeld(heldAs(hold));
  holdRecording(!!hold);
  micWatch?.setAway(!!me);
  syncChords(!!them && !me, engine?.outputDeviceId);
}

/** Tell the server that one of us is away. False when it will not have it. */
async function putAway(callId: string, who: "me" | "them"): Promise<boolean> {
  try {
    applyHold(callId, await holdCall(callId, who, keyOf(callId)));
    return true;
  } catch (err) {
    if (undecided(err)) return true;
    if (codeOf(err) !== "CALL_CANNOT_HOLD") void checkCall(callId);
    return false;
  }
}

/** Notice when this device takes the microphone away, and when it is back. */
function watchMicrophone(callId: string, e: CallEngine): void {
  if (micWatch) return;
  micWatch = new MicWatch({
    handheld: isHandheld(),
    track: () => e.stream?.getAudioTracks()[0] ?? null,
    context: callAudioContext,
    hold: () => putAway(callId, "me"),
    resume: async () => {
      try {
        applyHold(callId, await resumeCall(callId, keyOf(callId)));
      } catch (err) {
        // Asked again as long as the microphone is there.
        if (!undecided(err)) void (codeOf(err) === "ON_ANOTHER_CALL" ? askCurrent(true) : checkCall(callId));
      }
    },
    view: (view) => void reportCallView(callId, view, keyOf(callId))
      .then((said) => applyHold(callId, said))
      .catch(() => {
        /* @silent:parse — the other side then sees Reconnecting until this one
           is back, as with any lost network. */
      }),
    reopen: async () => {
      const ok = await e.reopenMicrophone();
      if (ok && engine === e && e.stream) recordFrom(e.stream);
      return ok;
    },
    needsTap: (micNeedsTap) => set({ micNeedsTap }),
  });
  if (state.hold?.me) micWatch.setAway(true);
}

/** The button on a call whose microphone the phone will not give back without a
 *  tap. Called from the tap. */
export async function takeMicrophoneBack(): Promise<void> {
  await micWatch?.tapped();
}

/* ── The other side's microphone (call:mute) ─────────────────────────────── */

/**
 * Tell the other side whether this microphone is muted. Mute itself is local
 * (the track is disabled and they hear silence); this is only so their screen
 * can say why. Sent on every change, when media connects, and again after the
 * media path or the socket came back, because an event sent while either side
 * was away is simply gone. `sync` asks them to answer with their own state:
 * the side that was away is the one that missed something.
 */
function announceMute(callId: string, sync = false): void {
  if (!engine || state.call?.call_id !== callId) return;
  const payload = { callId, muted: state.muted };
  say("call:mute", sync ? { ...payload, sync: true } : payload);
}

/* ── Where the sound plays (audio-route.ts) ──────────────────────────────── */

/**
 * Read the device list and work out which sound control, if any, this device
 * can offer. Runs when media connects and whenever the list changes (a
 * headset plugged in or taken out). Never throws: no list is no control.
 */
async function refreshAudio(): Promise<void> {
  const e = engine;
  if (!e || state.phase !== "in_call") return;
  const devices = await listAudioDevices();
  if (engine !== e || phaseNow() !== "in_call") return;
  // The chosen output device was unplugged: back to the system default,
  // rather than a call that plays into a device that is gone. Only on a list
  // that came back with something in it: an empty one is a browser that would
  // not answer, and that is no reason to move the sound.
  const sink = e.outputDeviceId;
  if (sink && devices.length > 0 && !devices.some((d) => d.kind === "audiooutput" && d.deviceId === sink)) {
    await e.setOutputDevice("");
    if (engine !== e) return;
  }
  const control = audioControl(devices, {
    canSetSink: canSetSinkId(),
    micDeviceId: e.micDeviceId,
    sinkId: e.outputDeviceId,
  });
  set({ audio: { ...control, busy: state.audio.busy, failed: state.audio.failed } });
}

/**
 * Speaker, earpiece or headset on a phone (Android Chrome). Called from the
 * tap. The route follows the microphone device in use, so this moves the call
 * onto another microphone; the engine keeps the mute state and rebuilds the
 * noise filter, and the recorder starts its next part on the new microphone.
 * Any failure leaves the call and its sound exactly where they were.
 */
export async function setAudioRoute(route: PhoneRoute): Promise<void> {
  const e = engine;
  const audio = state.audio;
  if (!e || state.phase !== "in_call" || audio.kind !== "route" || audio.busy) return;
  const target = audio.routes.find((r) => r.route === route);
  if (!target || audio.current === route) return;
  // Inside the tap: a running context for the filter's rebuilt graph (E5).
  const noiseContext = e.noiseWanted && e.noiseFilter.status !== "unavailable" ? primeNoiseContext() : null;
  set({ audio: { ...audio, busy: true, failed: false } });
  const ok = await e.switchMicrophone(target.deviceId, { noiseContext });
  if (engine !== e) return;
  // The recorder follows the microphone: its next part is the new one.
  if (ok && e.stream) recordFrom(e.stream);
  // The device list may have changed under the swap (a headset plugged in):
  // `busy` is cleared whatever the control has become.
  const now = state.audio;
  if (now.kind === "route") {
    set({ audio: { ...now, busy: false, failed: !ok, current: ok ? route : now.current } });
  } else {
    set({ audio: { ...now, busy: false, failed: false } });
  }
}

/** The output device on a desktop (setSinkId). Called from the chooser. */
export async function setAudioOutput(deviceId: string): Promise<void> {
  const e = engine;
  const audio = state.audio;
  if (!e || audio.kind !== "output" || audio.busy || audio.current === deviceId) return;
  if (!audio.outputs.some((o) => o.deviceId === deviceId)) return;
  set({ audio: { ...audio, busy: true, failed: false } });
  const ok = await e.setOutputDevice(deviceId);
  if (engine !== e) return;
  const now = state.audio;
  if (now.kind === "output") {
    set({ audio: { ...now, busy: false, failed: !ok, current: ok ? deviceId : now.current } });
  } else {
    set({ audio: { ...now, busy: false, failed: false } });
  }
}

/** Things primed inside the tap that no engine took over: release them. */
function releasePrimed(audio: HTMLAudioElement | null, noise: AudioContext | null) {
  if (audio) audio.srcObject = null;
  if (noise) {
    void noise.close().catch(() => {
      /* @silent:teardown — a context that never started. */
    });
  }
}

/** A ring this tab is showing ended without this tab acting: say how. */
function endRingLocally(callId: string, reason: EndedReason) {
  if (state.call?.call_id !== callId || state.phase !== "incoming") return;
  handledRings.add(callId);
  stopEngine();
  void dismissRingNotification(callId);
  set({ phase: "ended", endedReason: reason });
  toIdleIfEnded(callId);
}

/**
 * Re-read the row after the local countdown reached zero. A row that still
 * says RINGING is believed for one sweep interval more, then the ring ends
 * here regardless (audit A13: a ring can never stick).
 *
 * A row that says IN_CALL is an ANSWERED call, and this must never end one.
 * It used to: anything that was not RINGING fell through to "the ring is
 * over, stop the engine", and the caller's countdown was never stopped when
 * the callee answered. So sixty seconds after pressing Call, on every call
 * that had been answered, the caller's own device read the row, saw IN_CALL,
 * and hung up its side of a live conversation without telling the server. The
 * other side then spent twenty seconds trying to reconnect and reported
 * "Connection failed". Every answered call in the field records ends that way.
 */
async function syncFromRow(callId: string) {
  let row: Call | null = null;
  try {
    row = await getCall(callId);
  } catch {
    /* @silent:parse — a 404/403 means the row is gone or never ours; the
       expiry below ends the ring. */
  }
  if (state.call?.call_id !== callId) return;
  // Media is up. Whatever this read was for, the ring it belonged to is long
  // over, and a call that is being spoken on is ended by the people on it, the
  // engine, or a terminal event. Never by a ring timer.
  if (phaseNow() === "in_call") return;
  if (row) recordingIs(callId, row.recording_enabled, row.recording_on_at);
  if (row) applyRow(row);
  if (row && row.status === "IN_CALL") {
    // Answered, and this tab did not hear `call:accepted` (a socket that was
    // away). The media path is still forming: say so, and look again shortly,
    // because a socket that missed the answer can miss the ending too.
    if (holding()) answered();
    if (!ringExpiryTimer) {
      ringExpiryTimer = setTimeout(() => {
        ringExpiryTimer = null;
        if (state.call?.call_id !== callId) return;
        const p = phaseNow();
        if (p === "outgoing" || p === "connecting") void syncFromRow(callId);
      }, RING_EXPIRY_GRACE_MS);
    }
    return;
  }
  if (row && row.status === "RINGING") {
    if (!ringExpiryTimer) {
      ringExpiryTimer = setTimeout(() => {
        ringExpiryTimer = null;
        if (state.call?.call_id !== callId) return;
        if (state.phase === "incoming") endRingLocally(callId, "no_answer");
        else if (state.phase === "outgoing") {
          stopEngine();
          set({ phase: "ended", endedReason: "no_answer" });
          toIdleIfEnded(callId);
        }
      }, RING_EXPIRY_GRACE_MS);
    }
    return;
  }
  endHere(callId, { call: row ?? state.call, endedReason: row?.end_reason ?? "no_answer" });
}

/** How much of the 60-second window is left on a row we are ringing from. */
function remainingRingSeconds(row: Call): number {
  const started = Date.parse(row.started_at || "");
  if (!Number.isFinite(started)) return RING_TIMEOUT_S;
  const used = Math.floor((Date.now() - started) / 1000);
  return Math.max(1, Math.min(RING_TIMEOUT_S, RING_TIMEOUT_S - used));
}

type IncomingRing = {
  call: Call;
  peerName: string | null;
  secondsLeft: number;
  noiseSuppression?: boolean;
};

/**
 * Show a ring on this tab: from the socket, from the ringing read, from a
 * push the service worker handed over, or from a deep link. Returns false
 * when this tab is busy or has already dealt with that call.
 */
function presentIncoming(ring: IncomingRing): boolean {
  const id = ring.call.call_id;
  if (handledRings.has(id)) return false;
  // Ringing here already: only what the caller may have changed since.
  if (state.call?.call_id === id && state.phase === "incoming") recordingIs(id, ring.call.recording_enabled);
  if (state.call?.call_id === id && state.phase !== "ended") return false;
  if (state.phase !== "idle" && state.phase !== "ended") return false;
  if (ring.secondsLeft <= 0) return false;
  if (ring.noiseSuppression !== undefined) tenantNoiseDefault = ring.noiseSuppression === true;
  clearEndTimer();
  ringStartedAt = Date.now();
  set({
    ...fresh(),
    waitingCaller: null,
    phase: "incoming",
    call: ring.call,
    peerName: ring.peerName,
    ringSecondsLeft: ring.secondsLeft,
    recordingEnabled: ring.call.recording_enabled === true,
    noise: { enabled: resolveNoiseEnabled(), status: "off", reason: null },
  });
  startRingCountdown(() => void syncFromRow(id));
  return true;
}

/** Tell the server which channel this ring landed on (the ring-channel
 *  metric only; it stops nothing on any other device — audit A12). */
function ackRing(callId: string, channel: RingChannel) {
  say("call:ring_ack", { callId, channel });
}

/* ── Actions ─────────────────────────────────────────────────────────────── */

/**
 * Dial. Runs from the tap: the audio element and the noise filter's context
 * are primed synchronously (autoplay rules, audit E4/E5), the phase moves to
 * `dialing` before the first await (a double tap is one call, E7), and the
 * mic is opened BEFORE the server rings anyone (E6). If the engine then
 * fails, the call is hung up rather than left ringing.
 */
export async function dial(groupId: string, peerName: string | null, peerPhoto: string | null = null): Promise<void> {
  if (state.phase !== "idle" && state.phase !== "ended") return;
  ensureNoisePref();
  const wantNoise = resolveNoiseEnabled();
  // Inside the tap: the ringback (CALL-04) needs a running context.
  unlockAudio();
  const audio = primeRemoteAudio();
  const noiseCtx = wantNoise ? primeNoiseContext() : null;
  clearEndTimer();
  set({
    ...fresh(),
    phase: "dialing",
    peerName,
    peerPhoto,
    noise: { enabled: wantNoise, status: "off", reason: null },
  });

  let mic: MediaStream;
  try {
    mic = await openMic();
  } catch (err) {
    releasePrimed(audio, noiseCtx);
    if (phaseNow() === "dialing") set({ phase: "idle", lastError: micErrText(err) });
    return;
  }
  const letGo = (lastError?: string) => {
    mic.getTracks().forEach((t) => t.stop());
    releasePrimed(audio, noiseCtx);
    if (phaseNow() === "dialing") set({ phase: "idle", ...(lastError ? { lastError } : {}) });
  };

  // The two devices find each other over the live connection. Down, it is
  // brought back first; a dial without it rang the other person and then said
  // "Connecting" to both, without end (FN-5).
  if (!(await commsSocketReady(LIVE_WAIT_MS))) return letGo(notConnectedText());
  // The last call's End Call may still be on its way: the server would refuse
  // this one as "already on a call".
  if (anyEnding()) await flushCallEnds();
  if (phaseNow() !== "dialing") return letGo();

  let call: StartedCall;
  try {
    call = await dialCall(groupId);
  } catch (err) {
    letGo(errText(err));
    // Refused because I am on a call I cannot see here, or no answer at all to
    // a dial that may have rung: the server knows which call I am on.
    if (undecided(err) || (err instanceof ApiError && err.code === "CALLER_BUSY")) void askCurrent(true);
    return;
  }
  keys.set(call.call_id, call.call_key ?? null);

  // Hung up while the server was creating the ring: cancel it.
  if (phaseNow() !== "dialing") {
    letGo();
    void endOnServer({ callId: call.call_id, what: "hangup", key: keyOf(call.call_id) });
    return;
  }

  applyRow(call);
  beOn(call, "caller");
  set({
    phase: "outgoing", call, ringSecondsLeft: RING_TIMEOUT_S, peerBusy: call.waiting === true,
    ...(state.elsewhere?.callId === call.call_id ? { elsewhere: null } : {}),
  });
  startRingCountdown(() => void syncFromRow(call.call_id));
  const e = makeEngine(true, call.call_id, { audio, noiseCtx });
  engine = e;
  try {
    await e.start(call.ice, mic);
  } catch (err) {
    stopEngine();
    doneWith(call.call_id);
    void endOnServer({ callId: call.call_id, what: "hangup", key: keyOf(call.call_id) });
    set({ phase: "idle", lastError: errText(err) });
  }
}

/** This tab is on this call from now on: in memory, for the page that comes
 *  after this one, and by a lock, for the browser's other tabs. */
function beOn(row: Call, side: CallRecordSide, more: Partial<OnCall> = {}): void {
  const callId = row.call_id;
  on = { callId, side, answeredAt: null, first: 1, known: 0, ...more };
  rememberCall({
    callId, side, key: keyOf(callId), peerName: state.peerName, part: on.known, muted: state.muted,
    recorded: state.recordingEnabled, userId: currentUserId(),
  });
  void takeCall(callId, LOCK_PATIENCE_MS);
}
/** Another tab that had this call lets go of it as soon as it hears so. */
const LOCK_PATIENCE_MS = 15_000;

/**
 * Answer. Same order as dial: prime in the tap, `connecting` at once, the mic
 * and the live connection before the server hears "accepted" (E6).
 *
 * What fails before the server has accepted has answered nothing: the phone is
 * still ringing, here too. The ring comes back with the reason, and Answer can
 * be pressed again for as long as it rings (owner, 29/12/2026: a refused
 * microphone used to lose the call on this device). An engine that fails after
 * the accept reports the failure, so nobody is left IN_CALL.
 */
export async function answer(): Promise<void> {
  const call = state.call;
  if (!call || state.phase !== "incoming") return;
  const id = call.call_id;
  ensureNoisePref();
  const wantNoise = resolveNoiseEnabled();
  const audio = primeRemoteAudio();
  const noiseCtx = wantNoise ? primeNoiseContext() : null;
  // The ring's countdown goes on: it is still ringing until the server says so.
  set({ phase: "connecting", answerError: null, noise: { enabled: wantNoise, status: "off", reason: null } });
  void dismissRingNotification(id);
  const stillMine = () => state.call?.call_id === id && phaseNow() === "connecting";

  let mic: MediaStream | null = null;
  const letGo = () => {
    mic?.getTracks().forEach((t) => t.stop());
    releasePrimed(audio, noiseCtx);
  };
  const ringAgain = (answerError: string) => {
    letGo();
    if (stillMine()) set({ phase: "incoming", answerError });
  };
  try {
    mic = await openMic();
  } catch (err) {
    return ringAgain(micErrText(err));
  }
  if (!(await commsSocketReady(LIVE_WAIT_MS))) return ringAgain(notConnectedText());
  // The caller gave up, or another device answered, while the browser asked.
  if (!stillMine()) return letGo();

  let row: StartedCall;
  try {
    row = await acceptCall(id);
  } catch (err) {
    if (undecided(err)) return ringAgain(errText(err));
    // The server refused: this ring is over, or it was answered elsewhere.
    letGo();
    if (stillMine()) {
      handledRings.add(id);
      stopEngine();
      set({ phase: "idle", lastError: errText(err) });
    }
    void askCurrent(true);
    return;
  }
  // Ended while the accept was in flight (a terminal event won).
  keys.set(id, row.call_key ?? null);
  handledRings.add(id);
  clearRing();
  if (!stillMine()) return letGo();
  await beginAnswered(row, mic, { audio, noiseCtx });
}

/** The server has the answer: the engine starts. `phase` is `connecting`. */
async function beginAnswered(accepted: StartedCall, mic: MediaStream, primed: Primed): Promise<void> {
  const row = asHeard(accepted);
  const id = row.call_id;
  applyRow(row);
  set({ call: row });
  beOn(row, "callee", { answeredAt: Date.now() });
  const e = makeEngine(false, id, primed);
  engine = e;
  e.expectMedia();
  // In their order; the engine keeps them until it has started.
  if (early?.callId === id) for (const signal of early.signals) give(e, signal);
  early = null;
  try {
    await e.start(row.ice, mic);
    // Listening now: the caller re-sends its offer if we never got it (E3).
    await e.askForOffer();
  } catch (startErr) {
    // A person refusing the microphone is their choice, not a fault.
    if ((startErr as { name?: string } | null)?.name !== "NotAllowedError") {
      reportFailure(startErr, { where: "call start", kind: "call", severity: "warning" });
    }
    endHere(id, { endedReason: "ice_failed" });
    const failed = await endOnServer({
      callId: id, what: "fail", failure: { reason: failureReason(startErr), stage: "start" }, key: keyOf(id),
    });
    if (failed) rowOfEnded(id, failed);
  }
}

/** The server's row for a call that has just ended here: its own reason wins. */
function rowOfEnded(callId: string, row: Call): void {
  if (state.call?.call_id !== callId || state.phase !== "ended") return;
  set({ call: { ...state.call, ...row }, endedReason: row.end_reason ?? state.endedReason });
}

/* ── Coming back to a call (points 15 and 19) ────────────────────────────── */

type Primed = { audio: HTMLAudioElement | null; noiseCtx: AudioContext | null; handed?: Handed | null };

/**
 * Take a call up on this tab: it was refreshed or crashed, the person pressed
 * Continue Here, or it was on hold for another call of theirs.
 *
 * The microphone is opened first. A page with an open microphone may play sound
 * without a tap, and without one there is no call. Then the server is told, over
 * and over for as long as the other side waits (thirty seconds): it gives this
 * page what dial and answer gave the first one, and tells my other devices to
 * let go. The new engine starts out reconnecting, and its first word tells the
 * other side to build a new one too.
 */
async function comeBack(to: Resting, how: {
  /** The microphone of the call before this one, already open. */
  handed?: Handed | null;
  mic?: Promise<MediaStream>;
  /** The last part of its recording that this browser knows; null for none. */
  part?: number | null;
  /** I was away from it, on another call. */
  fromHold?: boolean;
} = {}): Promise<void> {
  const id = to.row.call_id;
  const { handed = null, fromHold = false } = how;
  const remembered = how.part !== undefined ? how.part : recallCall(id, null)?.part ?? null;
  const written = remembered === null ? 0 : lastPartHere(id, to.side);
  clearRing();
  clearEndTimer();
  ensureNoisePref();
  handledRings.add(id);
  returning = id;
  applyRow(to.row);
  set({
    ...fresh(),
    phase: "in_call",
    recovering: true,
    call: to.row,
    peerName: to.peerName,
    peerPhoto: to.peerPhoto,
    muted: to.muted,
    recordingEnabled: to.row.recording_enabled === true,
    recordingChoice: to.row.recording_available === true,
    ...(state.elsewhere?.callId === id ? { elsewhere: null } : {}),
  });
  const still = () => returning === id;
  if (tokenStore.isLocked()) openLockedLine();

  let mic: MediaStream;
  try {
    mic = handed?.mic ?? (await (how.mic ?? openMic()));
  } catch (err) {
    // The call is not ended for that: it can be taken up with one tap, here or
    // on another device, for as long as the other side waits.
    if (still()) leaveElsewhere(to, micErrText(err));
    return;
  }
  const wantNoise = resolveNoiseEnabled();
  const primed: Primed = {
    audio: handed?.audio ?? primeRemoteAudio(), noiseCtx: wantNoise ? primeNoiseContext() : null, handed,
  };
  const part = remembered === null ? null : Math.max(remembered, await written);
  const taken = still() ? await takenUp(id, fromHold, still) : null;
  if (!taken || !still()) {
    mic.getTracks().forEach((t) => t.stop());
    releasePrimed(primed.audio, primed.noiseCtx);
    return;
  }

  const at = Date.now();
  const row = asHeard(taken);
  keys.set(id, row.call_key ?? keyOf(id));
  // Turned on while I was away from it: said now, as it would have been then. A
  // page that did not know how the call stood has nothing new to say.
  if (to.row.recording_enabled === false) recordingIs(id, row.recording_enabled, row.recording_on_at);
  else if (to.unheard) sayStarted();
  applyRow(row);
  // Another device may have recorded since: then the server knows better.
  const here = part !== null && part >= row.last_part;
  set({
    call: { ...to.row, ...row },
    peerName: (row.side === "caller" ? row.callee_name : row.caller_name) ?? to.peerName,
    elapsedS: Math.floor(row.elapsed_ms / 1000),
  });
  beOn(row, row.side, {
    answeredAt: at - row.elapsed_ms, first: here ? part + 1 : row.next_part, known: here ? part : row.last_part,
  });
  const e = makeEngine(row.side === "caller", id, primed, { sinceMs: row.elapsed_ms });
  engine = e;
  returning = null;
  applyHold(id, row);
  e.setHeld(heldAs(state.hold));
  e.setMuted(state.muted);
  // Its first word goes over the live connection. If that is not back yet, it is
  // said when it is (lineIsBack).
  if (!lockedLine) await commsSocketReady(LIVE_WAIT_MS);
  if (engine !== e) return;
  try {
    await e.start(row.ice, mic);
  } catch (err) {
    reportFailure(err, { where: "call return", kind: "call", severity: "warning" });
    void lostIt(id, failureReason(err), "start");
    return;
  }
  talking(id, e);
}

/** Tell the server, until it has answered. Null when the call is over, or when
 *  nobody could be told in the time the other side waits. */
async function takenUp(id: string, fromHold: boolean, still: () => boolean): Promise<RejoinedCall | null> {
  const until = Date.now() + GIVE_UP_MS;
  let away = fromHold;
  while (still()) {
    try {
      if (away) await resumeCall(id, keyOf(id));
      away = false;
      return await rejoinCall(id, THIS_PAGE, keyOf(id));
    } catch (err) {
      // My other call has ended here, and the server is just hearing it.
      const soon = codeOf(err) === "ON_ANOTHER_CALL";
      if (soon) void flushCallEnds();
      if (!soon && (!undecided(err) || (err instanceof ApiError && err.status === 401 && keyOf(id)))) {
        await checkCall(id);
        if (still()) endHere(id, { endedReason: "ended" });
        return null;
      }
      if (Date.now() > until) {
        void lostIt(id, "network", "media");
        return null;
      }
      await pause(soon ? 300 : COME_BACK_EVERY_MS);
    }
  }
  return null;
}

/** The connection was lost and did not come back: say so, here and there. */
async function lostIt(id: string, reason: string, stage: "start" | "media" | "connect", endedReason: EndedReason = "disconnected"): Promise<void> {
  endHere(id, { endedReason });
  const row = await endOnServer({ callId: id, what: "fail", failure: { reason, stage }, key: keyOf(id) });
  if (row) rowOfEnded(id, row);
}

/** This tab lets go of a call that goes on: a line about it is what is left. */
function leaveElsewhere(it: Pick<Resting, "row" | "side" | "peerName">, problem: string | null = null): void {
  const callId = it.row.call_id;
  stopRecording({ complete: false });
  stopEngine();
  releaseCall(callId);
  set({
    phase: "idle",
    elsewhere: { callId, peerName: it.peerName, status: "in_call", side: it.side, groupId: it.row.group_id, problem },
  });
}

/** The engine is up: record, tell the server that this side is on the call, and
 *  watch the microphone. Every part of it may be asked for twice. */
function talking(callId: string, e: CallEngine): void {
  const { call } = state;
  if (engine !== e || !on || !call) return;
  on.answeredAt ??= Date.now();
  recordHere(callId, e);
  startMediaBeat(callId);
  watchMicrophone(callId, e);
  // The other side learns this microphone's state from the start, and this
  // device finds out which sound control it can offer.
  announceMute(callId);
  void refreshAudio();
}

/** Record this side of the call, if it is a recorded one: from the answer, or
 *  from the moment the caller turns it on. Asked for twice, it starts once. */
function recordHere(callId: string, e: CallEngine): void {
  if (!on || on.callId !== callId || state.call?.recording_enabled === false) return;
  const { side, first, known } = on;
  const answeredAt = on.answeredAt ?? Date.now();
  startRecording({
    callId, side, key: keyOf(callId), stream: e.stream, muted: state.muted, held: !!state.hold, first, known,
    callMs: () => Date.now() - answeredAt,
    onLost: () => set({ recordingLost: state.recordingLost + 1 }),
  });
}

/** Was its recording turned on after its person last read here that there was none? */
const isNews = (row: Call, here: CallHere | null): boolean => here?.recorded === false && !!row.recording_on_at;

/**
 * This page may be one that was on a call and was refreshed, or crashed. The
 * browser remembers, and one tab of it takes the call up again.
 */
async function wasHere(theirs: CurrentCall): Promise<boolean> {
  const id = theirs.call_id;
  await memoryIsBack();
  const here = recallCall(id, currentUserId());
  const free = () => state.phase === "idle" || state.phase === "ended";
  if (!here || !free() || !(await takeCall(id))) return false;
  if (!free()) {
    releaseCall(id);
    return false;
  }
  // What the page before this one was still recording. At start it may have been
  // left alone, as another page's: nobody could tell yet that this one has it.
  void resumeCallUploads();
  keys.set(id, here.key);
  const peerName = (theirs.side === "caller" ? theirs.callee_name : theirs.caller_name) ?? here.peerName;
  const to: Resting = { row: theirs, side: theirs.side, peerName, peerPhoto: null, muted: here.muted, unheard: isNews(theirs, here) };
  if (theirs.status === "IN_CALL") {
    void comeBack(to, { part: here.part });
    return true;
  }
  // Still ringing there. The microphone is opened now, so that this page may
  // play the ringing tone; there is a call to take up once it is answered.
  clearEndTimer();
  returning = id;
  const mic = openMic();
  dialledMic = mic;
  set({
    ...fresh(), phase: "outgoing", call: theirs, peerName, muted: here.muted, peerBusy: theirs.waiting === true,
    ringSecondsLeft: theirs.ring_seconds_left ?? remainingRingSeconds(theirs), recordingEnabled: theirs.recording_enabled === true,
    recordingChoice: theirs.recording_available === true,
  });
  beOn(theirs, "caller", { first: here.part + 1, known: here.part });
  startRingCountdown(() => void syncFromRow(id));
  mic.catch((err) => {
    if (dialledMic !== mic) return;
    leaveElsewhere(to, micErrText(err));
    set({ elsewhere: state.elsewhere && { ...state.elsewhere, status: "ringing" } });
  });
  return true;
}

/** Take the call of my other device up here. Called from the tap. */
export async function continueHere(): Promise<void> {
  const there = state.elsewhere;
  if (!there || there.status !== "in_call" || returning || state.switching) return;
  if (state.phase !== "idle" && state.phase !== "ended" && state.phase !== "in_call") return;
  const { callId, side, peerName, groupId } = there;
  const here = recallCall(callId, currentUserId());
  if (here?.key) keys.set(callId, here.key);
  const me = currentUserId() ?? "";
  // The rest of the row comes with the server's answer.
  const row: Call = {
    call_id: callId, group_id: groupId, status: "IN_CALL", started_at: "", caller_id: side === "caller" ? me : "",
    callee_id: side === "callee" ? me : "",
  };
  const handed = park();
  if (parked?.row.call_id === callId) parked = null;
  await comeBack({ row, side, peerName, peerPhoto: null, muted: here?.muted ?? false }, { handed, part: here?.part ?? null });
}

/* ── Two calls (point 19) ────────────────────────────────────────────────── */

/** The call this tab is on goes to rest: its engine and its recorder stop, and
 *  its microphone is left open for the other call. */
function park(): Handed | null {
  const e = engine;
  const { call, peerName, peerPhoto, muted } = state;
  if (!e || !on || !call) return null;
  const { side } = on;
  stopRecording({ complete: false });
  const handed = e.handOver();
  stopEngine();
  parked = { row: call, side, peerName, peerPhoto, muted };
  return handed;
}

/** Put this call on hold and answer the one that waits. Called from the tap. */
export async function holdAndAnswer(): Promise<void> {
  const caller = state.waitingCaller;
  if (!caller || state.phase !== "in_call" || state.switching || parked) return;
  set({ switching: true });
  const audio = primeRemoteAudio();
  let row: StartedCall;
  try {
    row = await acceptCall(caller.callId, { hold: true });
  } catch (err) {
    releasePrimed(audio, null);
    set({ switching: false, notice: errText(err), ...(undecided(err) ? {} : { waitingCaller: null }) });
    void askCurrent(true);
    return;
  }
  keys.set(row.call_id, row.call_key ?? null);
  handledRings.add(row.call_id);
  const handed = park();
  clearEndTimer();
  const wantNoise = resolveNoiseEnabled();
  set({
    ...fresh(), waitingCaller: null, phase: "connecting", call: row, peerName: caller.name,
    noise: { enabled: wantNoise, status: "off", reason: null },
  });
  const noiseCtx = wantNoise ? primeNoiseContext() : null;
  if (handed?.audio) releasePrimed(audio, null);
  let mic = handed?.mic;
  try {
    // The first call ended in this very moment, and took its microphone along.
    mic ??= await openMic();
  } catch (err) {
    releasePrimed(handed ? null : audio, noiseCtx);
    set({ notice: micErrText(err) });
    return void lostIt(row.call_id, failureReason(err), "start", "ice_failed");
  }
  if (state.call?.call_id !== row.call_id || phaseNow() !== "connecting") {
    mic.getTracks().forEach((t) => t.stop());
    return;
  }
  await beginAnswered(row, mic, { audio: handed?.audio ?? audio, noiseCtx, handed });
}

/** Go to the call that is on hold; this one goes on hold instead. */
export async function switchCalls(): Promise<void> {
  const to = parked;
  const e = engine;
  if (!to || !e || state.phase !== "in_call" || state.switching) return;
  set({ switching: true });
  try {
    await switchCall(to.row.call_id);
  } catch (err) {
    if (state.switching) set({ switching: false, notice: errText(err) });
    void askCurrent(true);
    return;
  }
  // One of the two ended meanwhile, and the tab is where it should be already.
  if (engine !== e || parked !== to) return set({ switching: false });
  await comeBack(to, { handed: park() });
}

export async function decline(): Promise<void> {
  const call = state.call;
  if (!call) return;
  await endFromHere(call, "decline", "declined");
}

export async function hangup(): Promise<void> {
  // Before the server has answered the dial there is no call to end: going
  // idle is the cancel, and dial() hangs up the call when it arrives.
  if (state.phase === "dialing") {
    set({ phase: "idle" });
    return;
  }
  const call = state.call;
  if (!call) return;
  await endFromHere(call, "hangup", "hangup");
}

/**
 * This person ended it. Over ON THIS SCREEN at once, whatever the network does:
 * this device has let go, and a refused or unreachable request must not leave
 * the call up with a button that does nothing. The server is told until it has
 * heard (call-end-outbox.ts). If the row's own ending comes, it replaces this.
 */
async function endFromHere(call: Call, what: "hangup" | "decline", endedReason: EndedReason): Promise<void> {
  const id = call.call_id;
  endHere(id, { endedReason });
  const row = await endOnServer({ callId: id, what, key: what === "hangup" ? keyOf(id) : null });
  if (row) rowOfEnded(id, row);
  // Whoever waited for me rings now.
  if (what === "hangup") void reconcileRinging(true);
}

/** End the call this person is on and this device does not hold (the line). */
export async function endElsewhere(): Promise<void> {
  const there = state.elsewhere;
  if (!there) return;
  overCalls.add(there.callId);
  set({ elsewhere: null });
  await endOnServer({ callId: there.callId, what: "hangup", key: keyOf(there.callId) });
}

/** Is this device on a call, from the dial or the answer to its end? */
export function onCallHere(): boolean {
  return state.phase === "dialing" || holding() || state.phase === "connecting" || parked !== null;
}

/**
 * End the call for a sign-out, and let the last piece of its recording go up:
 * after the sign-out nothing here may speak for this person. Bounded, because
 * nobody waits for ever to sign out; what is left is sent by its key at the
 * next start of the app, for as long as the server takes it.
 */
export async function endCallAndSettle(waitMs = SETTLE_MS): Promise<void> {
  if (!onCallHere()) return;
  const settled = (async () => {
    // The one on hold first, or ending the other would go back to it.
    const other = parked?.row.call_id;
    if (other) {
      endHere(other, { endedReason: "hangup" });
      void endOnServer({ callId: other, what: "hangup", key: keyOf(other) });
    }
    await hangup();
    await recordingQueued();
    await callUploads().idle();
  })();
  await Promise.race([settled, new Promise((r) => setTimeout(r, waitMs))]);
}
/** The longest a sign-out waits for the recording's last piece. */
export const SETTLE_MS = 12_000;

registerLiveCall({ on: onCallHere, end: () => endCallAndSettle() });

/** "Tap to hear": play the other side's voice from a fresh gesture (E4). */
export async function resumeAudio(): Promise<void> {
  const ok = await engine?.resumeAudio();
  if (ok) set({ audioBlocked: false });
}

/**
 * A page that goes away does NOT end its call any more (field note FN-1; owner,
 * 29/12/2026, point 15): a browser cannot tell a refresh from a closed tab. The
 * other side sees "Reconnecting" for up to thirty seconds, and the page that
 * comes next takes the call up again. A phone's page that had said it was only
 * out of view takes that back, or the other side would wait on hold instead.
 */
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", (e) => {
    if (!e.persisted) micWatch?.pageGone();
  });
}

function setMuted(muted: boolean): void {
  if (engine) engine.setMuted(muted);
  // Coming back: it is how the engine will start.
  else if (returning) set({ muted });
}

/* ── Engine construction (both roles share the wiring) ──────────────────── */

function makeEngine(
  isCaller: boolean,
  callId: string,
  primed: Primed,
  resumed?: ResumedCall,
) {
  const e = new CallEngine(
    {
      onSignal: (sdp, kind, round) => say(`call:${kind}`, { callId, sdp, ...(round === undefined ? {} : { round }) }),
      onIce: (candidate) => say("call:ice", { callId, candidate }),
      onAskOffer: () => say("call:ready", { callId }),
      onRejoin: () => say("call:rejoin", { callId }),
      onConnected: () => {
        if (state.call?.call_id !== callId) return;
        // Media is up: no ring is in progress, whatever this tab was told.
        // Without this the caller's countdown ran on under a live call.
        clearRing();
        set({ phase: "in_call" });
        // Media is up: this is the moment the record starts (PR-2), and the
        // moment the server can be told so (FN-2).
        talking(callId, e);
      },
      onFailed: (reason?: string) => {
        if (state.call?.call_id !== callId) return;
        // Two different things, with two names: a call whose sound never came,
        // and one that took place and lost its connection.
        const lost = e.hadSound;
        const why = reason || "ice_failed";
        // Often the network between the two people rather than our code, so
        // recorded at notice: the count per day is what says whether TURN is
        // doing its job.
        reportClientError({
          kind: "call",
          name: lost ? "CallConnectionLost" : "CallMediaFailed",
          message: lost ? `Call lost its connection: ${why}` : `Call media never connected: ${why}`,
          severity: "notice",
          fatal: false,
          detail: { reason: why },
        });
        void lostIt(callId, why, lost ? "media" : "connect", lost ? "disconnected" : "ice_failed");
      },
      onTick: (s) => set({ elapsedS: s }),
      onQuality: (sample) => set({ quality: sample }),
      onNoiseFilter: (status, reason) =>
        set({ noise: { enabled: e.noiseWanted, status, reason } }),
      onRecovering: (recovering) => {
        stopRecoveryCheck();
        if (recovering && peerOut) {
          // Their phone froze the page before it could say more: they are away,
          // which is not the same as gone. "Reconnecting" only if they are not.
          void Promise.race([putAway(callId, "them"), pause(THEY_ARE_AWAY_MS)]).then(() => {
            if (engine === e && !state.hold && recoveryCheckTimer) set({ recovering: true });
          });
        } else set({ recovering });
        if (recovering) {
          void checkCall(callId);
          recoveryCheckTimer = setInterval(() => {
            // An attempt that went out into nothing, as the network came back,
            // is waited for for 20 s: longer than the call has.
            if (!theLine().connected) renewCommsSocket();
            void checkCall(callId);
          }, RECOVERING_CHECK_MS);
          const since = Date.now();
          quietLineTimer = setTimeout(() => {
            if (heardAt < since && theLine().connected) renewCommsSocket();
          }, QUIET_LINE_MS);
        }
        // Back after a drop: whatever was said about a microphone meanwhile
        // may not have arrived, in either direction.
        if (!recovering) announceMute(callId, true);
      },
      onAudioBlocked: (blocked) => set({ audioBlocked: blocked }),
      onWarnMaxDuration: () => set({ warning: true }),
      onMaxDuration: () => void hangup(),
      onLocalMuted: (m) => {
        set({ muted: m });
        rememberMuted(callId, m);
        muteRecording(m);
        announceMute(callId);
      },
    },
    isCaller,
    resumed,
  );
  e.noiseWanted = resolveNoiseEnabled();
  e.audioElement = primed.audio;
  if (primed.handed) e.takeOver({ ...primed.handed, audio: primed.audio });
  e.noiseContext = primed.noiseCtx;
  // A fresh TURN credential before an ICE restart (PR-3's GET /calls/:id/turn).
  e.refreshIce = () => getCallTurn(callId);
  set({ noise: { enabled: e.noiseWanted, status: "off", reason: null } });
  return e;
}

/* ── Rings the socket did not deliver (audit A13) ───────────────────────── */

let lastReconcile = 0;
let reconciling: Promise<void> | null = null;

function ringFromRow(r: RingingCall): IncomingRing {
  return {
    call: {
      call_id: r.call_id,
      group_id: r.group_id,
      caller_id: r.caller_id,
      callee_id: r.callee_id,
      status: "RINGING",
      started_at: r.started_at,
      caller_name: r.caller_name ?? null,
      recording_enabled: r.recording_enabled === true,
    },
    peerName: r.caller_name ?? null,
    secondsLeft: Math.max(0, Math.min(RING_TIMEOUT_S, Math.floor(r.ring_seconds_left))),
    noiseSuppression: r.noise_suppression,
  };
}

/**
 * Ask the server what is ringing for me, and merge it with what this tab
 * shows: a ring the socket never delivered (the app opened because the phone
 * buzzed) appears; a ring the server no longer lists ends. Runs on socket
 * connect and reconnect, on return to the foreground, and when the service
 * worker hands over a push.
 */
export function reconcileRinging(force = false): Promise<void> {
  if (reconciling) return reconciling;
  const now = Date.now();
  if (!force && now - lastReconcile < RECONCILE_MIN_MS) return Promise.resolve();
  lastReconcile = now;
  reconciling = (async () => {
    let rows: RingingCall[];
    try {
      rows = await getRingingCalls();
    } catch (err) {
      // 403: calls are off for this tenant, or not this person's to use.
      if (err instanceof ApiError && err.status === 403) set({ callsAvailable: false });
      /* @silent:parse — offline or signed out: the socket and the next
         foreground try again. */
      return;
    }
    if (state.callsAvailable !== true) set({ callsAvailable: true });
    const current = state.call?.call_id;
    if (state.phase === "incoming" && current && !rows.some((r) => r.call_id === current)
        && Date.now() - ringStartedAt > RECONCILE_GRACE_MS) {
      void syncFromRow(current);
    }
    for (const r of rows) {
      if (presentIncoming(ringFromRow(r))) {
        const viaPush = pendingLink?.callId === r.call_id;
        ackRing(r.call_id, viaPush ? "push" : "socket");
        break;
      }
    }
  })().finally(() => {
    reconciling = null;
  });
  return reconciling;
}

/* ── Which call am I on? (field note FN-5) ───────────────────────────────── */

let lastAsked = 0;
let asking: Promise<void> | null = null;
let askAgain = false;

/**
 * Ask the server which call I am on, and make this tab agree with it.
 *
 * A device only ever learned that from events. One that was missed left a call
 * on the server that no screen showed: nobody could end it, and every new call
 * was refused with "You are already on a call". Asked at the start, whenever the
 * live connection is back, on return to the page, after an unlock, and when a
 * dial is refused for that reason.
 *
 *   none, and this device is on one     read that call; over there, over here
 *   the one this device is on           how its hold stands, and who waits
 *   one this page was on before it was  taken up again (`starting`, once)
 *   refreshed
 *   ringing for me                      the ringing read shows it
 *   any other                           a line says so, with End Call and
 *                                       Continue Here
 */
export function askCurrent(force = false): Promise<void> {
  if (asking) {
    // The answer on its way may be older than what made us ask.
    askAgain ||= force;
    return asking;
  }
  const now = Date.now();
  if (!force && now - lastAsked < RECONCILE_MIN_MS) return Promise.resolve();
  lastAsked = now;
  asking = (async () => {
    let theirs: CurrentCall | null;
    try {
      const said = await getCurrentCall();
      // A call has a number; an answer without one is no call.
      theirs = said?.call_id ? said : null;
    } catch {
      /* @silent:parse — offline, signed out, or calls are off: nothing is known,
         so nothing is changed. The next connect or return asks again. */
      return;
    }
    const first = starting;
    starting = false;
    // A dial in flight: whatever the server lists may be that very call.
    if (phaseNow() === "dialing" || state.switching) return;
    const mine = holding() ? state.call?.call_id ?? null : null;
    if (mine && theirs?.call_id !== mine && theirs?.held_call?.call_id !== mine) void checkCall(mine);
    if (parked && ![theirs?.call_id, theirs?.held_call?.call_id].includes(parked.row.call_id)) void checkCall(parked.row.call_id);
    if (mine && theirs?.call_id === mine) besideIt(theirs);
    if (!theirs || theirs.call_id === mine || overCalls.has(theirs.call_id)) {
      if (theirs && theirs.call_id === mine && theirs.status === "IN_CALL") {
        answered(theirs);
        applyHold(mine, theirs);
      }
      if (state.elsewhere) set({ elsewhere: null });
      return;
    }
    // Ended here, and the server has not heard it yet: say it again now.
    if (isEnding(theirs.call_id)) return void flushCallEnds();
    if (theirs.status === "RINGING" && theirs.side === "callee") {
      if (state.elsewhere) set({ elsewhere: null });
      return;
    }
    // Being answered on this very tab.
    if (state.call?.call_id === theirs.call_id && phaseNow() === "connecting") return;
    if (first && (await wasHere(theirs))) return besideIt(theirs);
    set({
      elsewhere: {
        callId: theirs.call_id,
        peerName: (theirs.side === "caller" ? theirs.callee_name : theirs.caller_name) ?? null,
        status: theirs.status === "IN_CALL" ? "in_call" : "ringing",
        side: theirs.side,
        groupId: theirs.group_id,
        problem: state.elsewhere?.callId === theirs.call_id ? state.elsewhere.problem : null,
      },
    });
  })().finally(() => {
    asking = null;
    if (!askAgain) return;
    askAgain = false;
    return askCurrent(true);
  });
  return asking;
}

/** What the server lists beside the call this tab is on: my other call, on
 *  hold, whichever device had it, and somebody who waits for me. */
function besideIt(theirs: CurrentCall): void {
  const rest = theirs.held_call;
  if (rest && !parked && !overCalls.has(rest.call_id)) {
    const here = recallCall(rest.call_id, currentUserId());
    if (here) keys.set(rest.call_id, here.key);
    const peerName = (rest.side === "caller" ? rest.callee_name : rest.caller_name) ?? here?.peerName ?? null;
    parked = { row: rest, side: rest.side, peerName, peerPhoto: null, muted: here?.muted ?? false, unheard: isNews(rest, here) };
    set({ parked: { callId: rest.call_id, groupId: rest.group_id, name: peerName } });
  }
  const waits = theirs.waiting_call;
  if (waits || state.waitingCaller) {
    set({
      waitingCaller: waits
        ? { callId: waits.call_id, groupId: waits.group_id, name: waits.caller_name ?? null, recorded: waits.recording_enabled === true }
        : null,
    });
  }
}

/** Everything this tab may have missed while it was away. */
function catchUp(force: boolean): void {
  void flushCallEnds();
  void reconcileRinging(force);
  void askCurrent(force);
}

/* ── The service worker's half (audit A8, A14, PR-4 steps 5–7) ──────────── */

type WorkerMessage =
  | { type: "praxis:call-ring"; data?: { call_id?: string } }
  | { type: "praxis:call-cancel"; data?: { call_id?: string; outcome?: string } }
  | { type: "praxis:call-action"; call_id?: string; act?: string };

/** Why a ring ended, from a cancel push's outcome. */
function reasonForOutcome(outcome: string | undefined): EndedReason {
  if (outcome === "answered") return "answered_elsewhere";
  if (outcome === "declined") return "declined";
  if (outcome === "missed") return "no_answer";
  return "ended";
}

function onWorkerMessage(msg: WorkerMessage) {
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "praxis:call-ring") {
    // A push reached a visible app: ring in-app from the server's truth.
    void reconcileRinging(true);
  } else if (msg.type === "praxis:call-cancel") {
    const id = msg.data?.call_id;
    if (id) endRingLocally(id, reasonForOutcome(msg.data?.outcome));
  } else if (msg.type === "praxis:call-action") {
    const id = msg.call_id;
    const act = msg.act === "accept" || msg.act === "decline" ? msg.act : null;
    if (id) actOnCallIntent({ callId: id, action: act });
  }
}

/* ── Server → this tab ──────────────────────────────────────────────────── */

/** The socket this tab listens on. Per SOCKET, not per page (field note FN-5):
 *  listeners put on once per page stayed on the one a lock threw away, and the
 *  page never rang again. */
let wiredSocket: ReturnType<typeof getCommsSocket> | null = null;
let pageWired = false;

/** Listen for calls. Called at every sign-in and unlock. */
export function wireCallSocket(): void {
  const s = getCommsSocket();
  if (wiredSocket !== s) {
    wiredSocket = s;
    wireSocket(s);
    wireSignals(s);
  }
  if (!pageWired) {
    pageWired = true;
    wirePage();
    onCommsSocketClosed(openLockedLine);
  }
  void resumeCallUploads();
  catchUp(true);
}

/**
 * What concerns only the call this tab is on. Heard on the page's own line, and
 * on a locked page on the line opened with the call's key (14h).
 */
function wireSignals(s: ReturnType<typeof getCommsSocket>): void {
  s.on("call:offer", (p: { call_id: string; sdp: string; round?: number }) =>
    peerSaid(p?.call_id, { type: "offer", sdp: p.sdp, round: p.round }));
  s.on("call:answer", (p: { call_id: string; sdp: string; round?: number }) =>
    peerSaid(p?.call_id, { type: "answer", sdp: p.sdp, round: p.round }));
  s.on("call:ice", (p: { call_id: string; candidate: unknown | null }) =>
    peerSaid(p?.call_id, { candidate: p.candidate }));

  // The callee is listening, or has lost our sound: it needs an offer (E3).
  s.on("call:ready", (p: { call_id: string }) => {
    if (!p || state.call?.call_id !== p.call_id) return;
    heardAt = Date.now();
    engine?.peerReady();
  });
  // They were refreshed, or are on another device, and have a new connection.
  s.on("call:rejoin", (p: { call_id: string }) => {
    if (!p || state.call?.call_id !== p.call_id) return;
    heardAt = Date.now();
    engine?.peerRejoined();
  });

  // The other side muted or unmuted. Only for the call this tab is in, and
  // only while its engine is up: a late event cannot mark an ended call.
  s.on("call:mute", (p: { call_id: string; muted?: unknown; sync?: unknown }) => {
    if (!p || !engine || state.call?.call_id !== p.call_id || typeof p.muted !== "boolean") return;
    if (state.peerMuted !== p.muted) set({ peerMuted: p.muted });
    // They were away and ask where we stand. The answer never asks back.
    if (p.sync === true) announceMute(p.call_id);
  });

  // Who is away from it, and that they are back (points 17 and 18).
  s.on("call:hold", (p: CallHoldState & { call_id: string }) => {
    if (p?.call_id) applyHold(p.call_id, p);
  });
  // The other person's phone put this call out of view, or it is back.
  s.on("call:view", (p: { call_id: string; user_id: string; out: boolean; mic?: boolean }) => {
    if (!p || state.call?.call_id !== p.call_id || p.user_id === currentUserId()) return;
    peerOut = p.out && !p.mic;
  });
  // The caller chose again while it rang, or turned the recording on during the
  // call (G0). The caller's own tick is ahead of what comes back about it.
  s.on("call:recording", (p: { call_id: string; on?: boolean; at?: string | null }) => {
    if (!p || typeof p.on !== "boolean") return;
    // Somebody who waits for me, and my call on hold: read when I get to them.
    if (state.waitingCaller?.callId === p.call_id) set({ waitingCaller: { ...state.waitingCaller, recorded: p.on } });
    if (parked?.row.call_id === p.call_id) parked.recordedSince = p.on;
    if (state.call?.call_id !== p.call_id) return;
    if (state.phase === "outgoing" && recordingWish?.callId === p.call_id) return;
    const ringing = state.phase === "incoming";
    recordingIs(p.call_id, p.on, p.at ?? null);
    if (ringing) void updateRingNotification({ callId: p.call_id, peerName: state.peerName, recordingEnabled: p.on });
  });
  // I went on with it somewhere else: this page lets go, and nothing ends.
  s.on("call:moved", (p: { call_id: string; device?: string }) => {
    if (!p?.device || p.device === THIS_PAGE) return;
    if (parked?.row.call_id === p.call_id) {
      doneWith(p.call_id);
      parked = null;
      set({ parked: null });
    } else if (holding() && state.call?.call_id === p.call_id && on) {
      const { call, peerName } = state;
      const { side } = on;
      // My other call goes with it: whoever is on one has both.
      if (parked) doneWith(parked.row.call_id);
      parked = null;
      leaveElsewhere({ row: call, side, peerName });
      set({ parked: null, waitingCaller: null });
      doneWith(p.call_id);
    }
  });

  s.on("call:ended", onTerminal);
  s.on("call:cancelled", onTerminal);
  s.on("call:declined", onTerminal);
  s.on("call:no_answer", onTerminal);
}

function onTerminal(p: { call_id: string; status?: string; reason?: string; duration_seconds?: number | null; ended_at?: string | null }): void {
  overCalls.add(p.call_id);
  if (state.elsewhere?.callId === p.call_id) set({ elsewhere: null });
  if (state.waitingCaller?.callId === p.call_id) set({ waitingCaller: null });
  const was = parked?.row.call_id === p.call_id ? parked.row : state.call;
  if (was?.call_id !== p.call_id) return;
  const row: Call = {
    ...was,
    status: (p.status as CallStatus) || was.status,
    end_reason: (p.reason as Call["end_reason"]) ?? was.end_reason,
    duration_seconds: p.duration_seconds ?? was.duration_seconds ?? null,
    ended_at: p.ended_at ?? was.ended_at ?? null,
  };
  endHere(p.call_id, { call: row, endedReason: p.reason ?? "hangup" });
}

function wireSocket(s: ReturnType<typeof getCommsSocket>): void {
  s.on("call:ringing", (p: { call_id: string; group_id?: string; from: { user_id: string; name?: string | null }; ring_timeout_s?: number; recording_enabled?: boolean; noise_suppression?: boolean }) => {
    const shown = presentIncoming({
      call: {
        call_id: p.call_id,
        group_id: p.group_id || "",
        caller_id: p.from.user_id,
        callee_id: currentUserId() || "",
        status: "RINGING",
        started_at: new Date().toISOString(),
        recording_enabled: p.recording_enabled === true,
      },
      peerName: p.from.name || null,
      secondsLeft: p.ring_timeout_s ?? RING_TIMEOUT_S,
      noiseSuppression: p.noise_suppression,
    });
    if (!shown) return;
    // Which channel reached this device, for the ring-channel metric: a
    // visible tab is `socket`, a hidden one that showed a notification is
    // `notification`, an app opened from the push is `push`.
    const viaPush = pendingLink?.callId === p.call_id;
    void (async () => {
      const channel: RingChannel | null = viaPush
        ? "push"
        : await presentRing({
            callId: p.call_id,
            peerName: p.from.name || null,
            recordingEnabled: p.recording_enabled === true,
          });
      if (channel) ackRing(p.call_id, channel);
      if (viaPush) pendingLink = null;
    })();
  });

  // The caller's other tabs: this user is calling from another device.
  s.on("call:ringing_sent", (p: { call_id: string; group_id?: string; to?: { user_id: string; name?: string | null } }) => {
    if (!p || !p.call_id || state.call?.call_id === p.call_id) return;
    // This tab is dialling, and the event outran the answer to its own dial:
    // it marked its own call as another device's, and nothing took that back.
    if (phaseNow() === "dialing" || overCalls.has(p.call_id)) return;
    set({
      elsewhere: { callId: p.call_id, peerName: p.to?.name ?? null, status: "ringing", side: "caller", groupId: p.group_id ?? "" },
    });
  });

  // Somebody calls while I am on a call: they wait, and a quiet line offers to
  // hold this one and answer (point 19).
  s.on("call:waiting", (p: { call_id: string; group_id: string; from?: { user_id: string; name?: string | null }; recording_enabled?: boolean }) => {
    if (!p?.call_id || !p.from || !holding()) return;
    set({
      waitingCaller: { callId: p.call_id, groupId: p.group_id, name: p.from.name ?? null, recorded: p.recording_enabled === true },
    });
  });
  // The person I call was on another call and is free: their phone rings now.
  s.on("call:rings", (p: { call_id: string }) => {
    if (p && state.call?.call_id === p.call_id) set({ peerBusy: false });
  });

  // Somebody rang me while I was on a call and could not wait, or gave up. A
  // quiet line with their name; the call itself is kept as a missed one, with
  // Call Back.
  s.on("call:busy", (p: { call_id: string; group_id: string; from?: { user_id: string; name?: string | null } }) => {
    if (state.waitingCaller?.callId === p?.call_id) set({ waitingCaller: null });
    if (!p?.call_id || !p.from || p.from.user_id === currentUserId() || !holding()) return;
    set({ calledMeanwhile: { callId: p.call_id, groupId: p.group_id, name: p.from.name ?? null } });
  });

  s.on("call:accepted", (p: { call_id: string; recording_enabled?: boolean }) => {
    const id = p && p.call_id;
    if (!id) return;
    // The answer fixes it: what the call was at that moment is what it is.
    recordingIs(id, p.recording_enabled);
    if (state.waitingCaller?.callId === id && !state.switching) set({ waitingCaller: null });
    if (state.call?.call_id !== id) {
      if (state.switching || parked?.row.call_id === id) return;
      if (state.elsewhere?.callId === id) set({ elsewhere: { ...state.elsewhere, status: "in_call" } });
      else void askCurrent(true);
      return;
    }
    // This device was ringing and another device of mine answered (E8): from
    // now on I am on a call that this one does not hold.
    if (state.phase === "incoming") {
      const { peerName, call } = state;
      endRingLocally(id, "answered_elsewhere");
      set({ elsewhere: { callId: id, peerName, status: "in_call", side: "callee", groupId: call.group_id } });
      return;
    }
    // Answered: the ring is over, so its countdown stops here. Left running,
    // it reaches zero under the live call and re-reads the row (syncFromRow).
    if (holding()) answered();
  });

  s.on("call:summary_ready", (p: { call_id: string; status?: string; redraft?: boolean }) => {
    if (!p || !p.call_id) return;
    set({ summaryTick: state.summaryTick + 1 });
    if (!p.redraft) set({ summaryNotice: { call_id: p.call_id, status: p.status || "PENDING_REVIEW" } });
  });
  s.on("call:transcription_failed", (p: { call_id: string; reason?: string }) => {
    if (p && p.call_id) set({ transcriptionIssue: { call_id: p.call_id, reason: p.reason || "" } });
  });

  // A13: every moment this tab may have missed a `call:ringing` — now (the
  // socket may have connected before these handlers existed), each
  // (re)connect, the return to the foreground, and the network coming back.
  s.on("connect", () => catchUp(true));
  // Unlocked, or the network is back: the page's own line carries the call.
  s.on("connect", () => {
    closeLockedLine();
    lineIsBack();
  });
}

/** What the page itself tells us: once, for its life. */
function wirePage(): void {
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") catchUp(false);
    });
  }
  if (typeof window !== "undefined") {
    window.addEventListener("focus", () => catchUp(false));
    window.addEventListener("online", () => catchUp(true));
  }
  if (typeof navigator !== "undefined" && navigator.serviceWorker?.addEventListener) {
    navigator.serviceWorker.addEventListener("message", (ev: MessageEvent) => onWorkerMessage(ev.data as WorkerMessage));
  }
  // A headset plugged in or taken out changes which sound control is honest.
  if (typeof navigator !== "undefined" && typeof navigator.mediaDevices?.addEventListener === "function") {
    navigator.mediaDevices.addEventListener("devicechange", () => void refreshAudio());
  }
}

/** Who is speaking right now (call-voice.ts); silence when no call is up. */
export async function readCallVoice(): Promise<VoiceLevels> {
  return engine ? engine.voiceLevels() : { me: 0, peer: 0 };
}

/* ── The noise switch, the redial path ──────────────────────────────────── */

/**
 * The overlay's noise switch: live (replaceTrack, no renegotiation) and
 * persisted to `/me/preferences/calls`. Called from the tap, so turning it on
 * mid-call can start a fresh AudioContext in the gesture.
 */
export async function setNoise(enabled: boolean): Promise<void> {
  ensureNoisePref();
  userNoisePref = enabled;
  if (enabled && engine && (!engine.noiseContext || engine.noiseContext.state === "closed")) {
    engine.noiseContext = primeNoiseContext();
  }
  // `enabled` is what the person asked for; `status` is what the audio graph
  // is doing, which the engine reports once the worklet has loaded or failed.
  set({
    noise: {
      enabled,
      status: enabled ? state.noise.status : "off",
      reason: enabled ? state.noise.reason : null,
    },
  });
  void saveCallPrefs({ noiseSuppression: enabled }).catch(() => {
    /* @silent:storage — the switch took effect for this call either way. */
  });
  await engine?.setNoiseSuppression(enabled);
}

/** Dismiss the redial banner without dialing. */
export function dismissRedial(): void {
  set({ redial: null });
}

/** One-tap redial after an expired ring link opened a call that is over. */
export async function redial(): Promise<void> {
  const r = state.redial;
  if (!r) return;
  set({ redial: null });
  await dial(r.groupId, r.name);
}

/* ── Ring links and notification actions (audit A8, PR-4 step 7) ────────── */

/**
 * The app's boot, signed in: act on a ring link (`/comms?ring=<id>&act=…`)
 * in the URL, or on one kept across a login redirect (call-intent.ts). The
 * old `?call=` summary link never reaches here (audit A6). Never throws.
 */
export function initCallDeepLink(search: string): void {
  const link = parseCallLink(search) ?? takeCallIntent();
  if (!link) return;
  actOnCallIntent({ callId: link.callId, action: link.action });
}

/**
 * A ring link, or a notification's Answer/Decline handed over by the service
 * worker without a reload. The row decides: still ringing for me → ring
 * (and answer or decline if asked); over → the redial offer, never a ring.
 */
export function actOnCallIntent(link: { callId: string; action: "accept" | "decline" | null }): void {
  pendingLink = link;
  void hydrateFromLink(link);
}

async function hydrateFromLink(link: { callId: string; action: "accept" | "decline" | null }): Promise<void> {
  // The socket (or the ringing read) already has this ring.
  if (state.call?.call_id === link.callId && state.phase === "incoming") {
    if (link.action === "accept") await answer();
    if (link.action === "decline") await decline();
    pendingLink = null;
    return;
  }
  if (state.call?.call_id === link.callId && state.phase !== "ended") return;
  if (state.phase !== "idle" && state.phase !== "ended") return;

  let row: Call | null = null;
  try {
    row = await getCall(link.callId);
  } catch {
    /* @silent:parse — an unknown or forbidden id is the same as an expired
       one: nothing to answer. */
  }
  if (state.call?.call_id === link.callId && phaseNow() === "incoming") {
    if (link.action === "accept") await answer();
    if (link.action === "decline") await decline();
    pendingLink = null;
    return;
  }

  if (row && row.status === "RINGING" && row.callee_id === (currentUserId() || "")) {
    if (link.action === "decline") {
      // Decline from the notification: no ring screen on the way.
      pendingLink = null;
      handledRings.add(link.callId);
      void dismissRingNotification(link.callId);
      const declined = await endOnServer({ callId: link.callId, what: "decline", key: null });
      if (declined && (state.phase === "idle" || state.phase === "ended")) {
        set({ phase: "ended", call: declined, peerName: row.caller_name || null, endedReason: declined.end_reason ?? "declined" });
        toIdleIfEnded(link.callId);
      }
      return;
    }
    handledRings.delete(link.callId);
    const shown = presentIncoming({ call: row, peerName: row.caller_name || null, secondsLeft: remainingRingSeconds(row) });
    if (shown) ackRing(link.callId, "push");
    pendingLink = null;
    if (shown && link.action === "accept") await answer();
    return;
  }

  // Over (or never ours): the one-tap redial path, never a ring.
  pendingLink = null;
  void dismissRingNotification(link.callId);
  const groupId = row?.group_id || null;
  if (groupId) {
    set({ redial: { groupId, name: row?.caller_name || null } });
  } else {
    set({ lastError: tr("That call has already ended") });
  }
}

export { setMuted };

/** The end of my other call, or what did not work, has been said. */
export function clearOtherEnded(): void {
  set({ otherEnded: null });
}
export function clearNotice(): void {
  set({ notice: null });
}

/** The shell has shown the summary notice. */
/** The "transcription failed" line has been shown (audit N4). */
export function clearTranscriptionIssue(): void {
  set({ transcriptionIssue: null });
}

export function clearSummaryNotice(): void {
  set({ summaryNotice: null });
}

