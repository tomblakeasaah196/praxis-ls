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
 */
import * as React from "react";
import {
  CallEngine, RING_TIMEOUT_S, MEDIA_BEAT_MS, openMic, primeRemoteAudio, primeNoiseContext,
  type NoiseFilterReason, type NoiseFilterStatus, type QualitySample, type VoiceLevels,
} from "./call-engine";
import { presentRing, updateRingNotification, dismissRingNotification, parseCallLink, type RingChannel } from "./ring-surface";
import { takeCallIntent } from "./call-intent";
import { fetchCallPrefs, saveCallPrefs } from "@/lib/preferences";
import {
  dialCall, acceptCall, reportCallAlive, getCall, getCallState, getCallTurn, getCurrentCall,
  getRingingCalls, setCallRecording, uploadCallPart, completeCallRecording, callHangupUrl,
  type Call, type CallState, type CallStatus, type CurrentCall, type RingingCall, type StartedCall,
} from "@/lib/smartcomm-api";
import { anyEnding, endOnServer, flushCallEnds, isEnding, keepCallEnd } from "./call-end-outbox";
import { CallRecorder } from "./call-recorder";
import {
  audioControl, canSetSinkId, listAudioDevices, type AudioState, type PhoneRoute,
} from "./audio-route";
import { UploadOutbox, indexedDbStore, itemId, type OutboxItem } from "./call-upload-outbox";
import i18n from "@/lib/i18n";
import { getCommsSocket, commsSocketReady } from "@/lib/comms-socket";
import { ApiError } from "@/lib/api-client";
import { reportFailure } from "@/lib/fault-capture";
import { reportClientError } from "@/lib/error-reporting";
import { tr } from "@/lib/i18n";
import { tokenStore } from "@/lib/token-store";
import { unlockAudio } from "@/lib/notif-sound";
import { syncRingback } from "./ringback";
import { playRecordingStarted } from "./recording-sound";
import { syncCallAwake } from "./call-awake";
import { activity } from "@/lib/activity";
import { registerLiveCall } from "@/lib/live-call";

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
  calledMeanwhile: { callId: string; groupId: string; name: string | null } | null;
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
   *  and offers End Call, whatever else this tab is doing. */
  elsewhere: { callId: string; peerName: string | null; status: "ringing" | "in_call" } | null;
  /** This person can take calls here (the ringing read answered); null until
   *  it has been asked, false when calls are off or not theirs to use. */
  callsAvailable: boolean | null;
};

const NO_AUDIO: AudioState = { kind: "none", busy: false, failed: false };

const INITIAL: SessionState = {
  phase: "idle", call: null, peerName: null, peerPhoto: null, ringSecondsLeft: 0,
  elapsedS: 0, muted: false, peerMuted: false, warning: false, endedReason: null, lastError: null,
  answerError: null, calledMeanwhile: null,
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

let state: SessionState = INITIAL;
let engine: CallEngine | null = null;
let engineReady = false;
let ringTimer: ReturnType<typeof setInterval> | null = null;
let ringExpiryTimer: ReturnType<typeof setTimeout> | null = null;
let endTimer: ReturnType<typeof setTimeout> | null = null;
/** When this tab started ringing for the current call (reconcile's grace). */
let ringStartedAt = 0;
/** The caller's offer, received before we have an engine to give it to. */
let pendingOffer: { callId: string; sdp: string } | null = null;
/** The caller's candidates, received while the phone was still ringing. */
let pendingIce: { callId: string; candidates: Array<unknown | null> } | null = null;
/** Rings this tab has answered, declined or seen end: never presented again,
 *  even while the row still says RINGING for a moment. */
const handledRings = new Set<string>();
/** Calls this tab has heard the end of, so a read that raced the event cannot
 *  bring one back. */
const overCalls = new Set<string>();
/** The key to the call this tab is on (smartcomm.call.key.js on the server),
 *  from the dial or the answer. It outlives a lock; it is in memory only. */
let held: { callId: string; key: string | null } | null = null;
const keyOf = (callId: string): string | null => (held?.callId === callId ? held.key : null);
let recoveryCheckTimer: ReturnType<typeof setInterval> | null = null;
/** The recorder for the call this tab is in. */
let mediaBeatTimer: ReturnType<typeof setInterval> | null = null;
let recorder: CallRecorder | null = null;
/** The call and side this tab is recording, set when media connects. */
let recording: { callId: string; side: "caller" | "callee"; key: string | null } | null = null;
/** Which side of the call this device's engine is. Not read from who is signed
 *  in: a locked page is nobody's, and its call goes on. */
let mySide: "caller" | "callee" = "caller";
/** The caller's last choice, while the server is being told. */
let recordingWish: boolean | null = null;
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
    void Promise.race([lastPiece, new Promise((r) => setTimeout(r, SETTLE_MS))]).finally(callHold);
    callHold = null;
  }
  // CALL-04: the caller's ringback follows the phase, whatever moved it.
  syncRingback(state.phase);
  // A phone's screen is held on for the whole call, locked or not (FN-6).
  syncCallAwake(state.phase);
  for (const fn of subs) fn();
}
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
 * not up and a beat would be a lie that keeps a dead call alive to the cap.
 *
 * Its answer says how the call stands, and it is listened to (FN-5): a tab that
 * missed the end showed a call that was over until somebody pressed End Call.
 */
function startMediaBeat(callId: string) {
  stopMediaBeat();
  const beat = async () => {
    if (state.call?.call_id !== callId || state.phase !== "in_call" || state.recovering) return;
    try {
      const { status, recording_enabled, recording_on_at } = await reportCallAlive(callId, keyOf(callId));
      recordingIs(callId, recording_enabled, recording_on_at);
      if (status && status !== "IN_CALL") void checkCall(callId);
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

/** Is this device on the call: does it hold its engine? Every phase but these
 *  shows a call surface (comms-live), and the engine never outlives them. */
const holding = (): boolean => engine !== null;

/** The call is over: stop here, whoever ended it. The recorder's tail goes up
 *  exactly as if End Call had been pressed. */
function endHere(callId: string, patch: { call?: Call | null; endedReason: EndedReason }): void {
  handledRings.add(callId);
  overCalls.add(callId);
  // BEFORE stopEngine: the recorder's final chunk needs the open mic.
  finishRecording();
  stopEngine();
  void dismissRingNotification(callId);
  set({ phase: "ended", ...patch });
  toIdleIfEnded(callId);
}

/**
 * How does the call this device is on stand? Over there means over here: the
 * end is an event, and an event sent while the live connection was away, or
 * while this page was locked, is simply gone (field note FN-5).
 */
async function checkCall(callId: string): Promise<void> {
  let now: CallState;
  try {
    now = await getCallState(callId, keyOf(callId));
  } catch (err) {
    // The call's key is refused only once the call is over.
    const over = err instanceof ApiError && (err.status === 404 || (err.status === 401 && keyOf(callId) !== null));
    if (over && holding() && state.call?.call_id === callId) endHere(callId, { endedReason: "ended" });
    /* @silent:parse — no answer decides nothing; the next beat asks again. */
    return;
  }
  if (!holding() || state.call?.call_id !== callId) return;
  recordingIs(callId, now.recording_enabled, now.recording_on_at);
  if (now.status === "IN_CALL") answered();
  if (now.status === "IN_CALL" || now.status === "RINGING") return;
  endHere(callId, { call: { ...state.call, ...now }, endedReason: now.end_reason ?? "ended" });
}

/** The other person has answered: the ring and its countdown are over, and
 *  sound has thirty seconds to come. */
function answered(): void {
  clearRing();
  if (state.phase === "outgoing") set({ phase: "connecting" });
  engine?.expectMedia();
}

function stopRecoveryCheck() {
  if (recoveryCheckTimer) clearInterval(recoveryCheckTimer);
  recoveryCheckTimer = null;
}

function stopEngine() {
  engine?.stop();
  engine = null;
  engineReady = false;
  pendingOffer = null;
  pendingIce = null;
  stopMediaBeat();
  stopRecoveryCheck();
  clearRing();
  // What was only true of the live media goes with it: the other side's
  // microphone, and this device's sound control.
  if (state.peerMuted || state.audio !== NO_AUDIO) set({ peerMuted: false, audio: NO_AUDIO });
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
  getCommsSocket().emit("call:mute", sync ? { ...payload, sync: true } : payload);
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
  if (ok && e.stream) void recorder?.retarget(e.stream);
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

/** The caller's app language, which is also the draft language. */
function appLanguage(): "en" | "fr" {
  return String(i18n.language || "en").startsWith("fr") ? "fr" : "en";
}

/* ── The record half ─────────────────────────────────────────────────────── */

/** Where a queued part or declaration goes. */
async function sendRecordingItem(item: OutboxItem): Promise<void> {
  if (!item.key) return sendRecordingBy(item, null);
  try {
    await sendRecordingBy(item, item.key);
  } catch (err) {
    // The key's ten minutes are over; whoever is signed in has a little longer.
    if (!(err instanceof ApiError) || err.status !== 401 || !tokenStore.getAccess()) throw err;
    await sendRecordingBy(item, null);
  }
}

async function sendRecordingBy(item: OutboxItem, key: string | null): Promise<void> {
  if (item.kind === "complete") {
    await completeCallRecording(item.callId, { side: item.side, parts: item.parts }, key);
    return;
  }
  const ext = item.mimeType.includes("mp4") ? "mp4" : item.mimeType.includes("ogg") ? "ogg" : "webm";
  const file = new File([item.blob], `${item.side}-${item.index}.${ext}`, {
    type: item.mimeType || "audio/webm",
  });
  await uploadCallPart(item.callId, file, {
    side: item.side,
    part_index: item.index,
    part_count: item.index,
    duration_ms: Math.min(125_000, Math.round(item.durationMs)),
    language: item.language,
  }, key);
}

let outbox: UploadOutbox | null = null;
/** The upload queue, created on first use (IndexedDB is opened lazily). */
export function callUploads(): UploadOutbox {
  if (!outbox) {
    outbox = new UploadOutbox({
      store: indexedDbStore(),
      send: sendRecordingItem,
      onLost: (item) => {
        if (item.kind === "part" && state.call?.call_id === item.callId) {
          set({ recordingLost: state.recordingLost + 1 });
        }
      },
    });
  }
  return outbox;
}

/** On app load: upload what a closed tab left behind (audit E11). */
export function resumeCallUploads(): void {
  void callUploads().resume().catch(() => {
    /* @silent:storage — nothing stored, or storage refused: nothing to resume. */
  });
}

/**
 * Arm the recorder once media is up, so a call that never connects stores
 * nothing. Each part is a complete file (audit A3) and goes to the outbox as
 * soon as it closes, so it is transcribed during the call.
 */
function armRecording(call: Call, side: "caller" | "callee"): void {
  if (call.recording_enabled === false) return;
  if (recorder || recording) return;
  const key = keyOf(call.call_id);
  recording = { callId: call.call_id, side, key };
  const language = appLanguage();
  const stream = engine?.stream || null;
  if (!stream) return;
  const rec = new CallRecorder({
    callId: call.call_id,
    side,
    language,
    deps: {
      onPart: (part) => callUploads().add({
        id: itemId({ kind: "part", callId: call.call_id, side, index: part.index }),
        kind: "part",
        callId: call.call_id,
        side,
        index: part.index,
        blob: part.blob,
        durationMs: part.durationMs,
        mimeType: part.mimeType,
        language,
        key,
        createdAt: Date.now(),
        attempts: 0,
      }),
      onLost: () => set({ recordingLost: state.recordingLost + 1 }),
    },
  });
  recorder = rec;
  // Muted while the call was still connecting: the recording starts silent too.
  rec.setMuted(state.muted);
  rec.arm(stream).catch(() => {
    /* @silent:teardown — this browser will not record (no MediaRecorder, or a
       device that refuses a second consumer of the track). The call is
       unaffected; the side declares zero parts when it ends. */
    if (recorder === rec) recorder = null;
  });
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
function recordingIs(callId: string, on: boolean | undefined, at: string | null = null): void {
  const call = state.call;
  if (on === undefined || call?.call_id !== callId) return;
  const was = state.recordingEnabled;
  if (was !== on || call.recording_enabled !== on) {
    // Once on it stays on, so an answer that says off is older than the call.
    if (!on && was && state.phase === "in_call") return;
    set({ call: { ...call, recording_enabled: on, recording_on_at: at }, recordingEnabled: on, recordingProblem: null });
    if (on && !was && at) {
      playRecordingStarted();
      set({ recordingStarted: true });
      if (recordingStartedTimer) clearTimeout(recordingStartedTimer);
      recordingStartedTimer = setTimeout(() => set({ recordingStarted: false }), RECORDING_STARTED_MS);
    }
  }
  if (on && state.phase === "in_call" && state.call) armRecording(state.call, mySide);
}

/**
 * The caller's tick while it rings, and their button during the call. The tick
 * moves at once and is put right by the answer; a second change of mind waits
 * for the first, and the last one wins. During the call nothing is said until
 * the server has said it: then both sides start together.
 */
export async function chooseRecording(on: boolean): Promise<void> {
  const id = state.call?.call_id;
  if (!id || !state.recordingChoice) return;
  const mine = () => state.call?.call_id === id;
  const before = state.recordingEnabled;
  const telling = recordingWish !== null;
  recordingWish = on;
  if (state.phase === "outgoing") recordingIs(id, on);
  if (telling) return;
  set({ recordingBusy: true, recordingProblem: null });
  while (recordingWish !== null && mine()) {
    const ask: boolean = recordingWish;
    try {
      const now = await setCallRecording(id, ask);
      if (recordingWish !== ask) continue;
      recordingWish = null;
      recordingIs(id, now.recording_enabled, now.recording_on_at);
    } catch (err) {
      recordingWish = null;
      if (!mine()) break;
      if (phaseNow() === "outgoing") recordingIs(id, before);
      set({ recordingProblem: errText(err) });
      // Refused or unheard: what the call really is decides what is shown.
      void checkCall(id);
    }
  }
  recordingWish = null;
  if (mine()) set({ recordingBusy: false });
}

/** Settles once the last recording has been handed to the upload queue. */
let lastPiece: Promise<void> = Promise.resolve();

/**
 * Stop recording and declare the side, fire and forget. It must run while the
 * mic is still open (`stopEngine` is about to close the tracks); the last part
 * and the declaration then go through the outbox on their own.
 */
function finishRecording(): void {
  const rec = recorder;
  const target = recording;
  recorder = null;
  recording = null;
  if (!target) return;
  const declare = (parts: number) => callUploads().add({
    id: itemId({ kind: "complete", callId: target.callId, side: target.side }),
    kind: "complete",
    callId: target.callId,
    side: target.side,
    parts,
    key: target.key,
    createdAt: Date.now(),
    attempts: 0,
  });
  lastPiece = (rec ? rec.finish() : Promise.resolve({ parts: 0, lost: 0 }))
    .then((out) => declare(out.parts))
    .catch(() => {
      /* @silent:storage — the outbox keeps what it could not send, and the
         server's deadline finalises a side that never declared. */
    });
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
    if (engine) answered();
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
  // Candidates for an earlier ring are not this call's.
  if (pendingIce && pendingIce.callId !== id) pendingIce = null;
  set({
    ...INITIAL,
    summaryTick: state.summaryTick,
    elsewhere: state.elsewhere,
    callsAvailable: state.callsAvailable,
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
  getCommsSocket().emit("call:ring_ack", { callId, channel });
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
    ...INITIAL,
    summaryTick: state.summaryTick,
    elsewhere: state.elsewhere,
    callsAvailable: state.callsAvailable,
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
  held = { callId: call.call_id, key: call.call_key ?? null };

  // Hung up while the server was creating the ring: cancel it.
  if (phaseNow() !== "dialing") {
    letGo();
    void endOnServer({ callId: call.call_id, what: "hangup", key: held.key });
    return;
  }

  applyRow(call);
  set({
    phase: "outgoing", call, ringSecondsLeft: RING_TIMEOUT_S,
    ...(state.elsewhere?.callId === call.call_id ? { elsewhere: null } : {}),
  });
  startRingCountdown(() => void syncFromRow(call.call_id));
  const e = makeEngine(true, call.call_id, { audio, noiseCtx });
  engine = e;
  try {
    await e.start(call.ice, mic);
    engineReady = true;
  } catch (err) {
    stopEngine();
    void endOnServer({ callId: call.call_id, what: "hangup", key: keyOf(call.call_id) });
    set({ phase: "idle", lastError: errText(err) });
  }
}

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
  held = { callId: id, key: row.call_key ?? null };
  handledRings.add(id);
  clearRing();
  // Ended while the accept was in flight (a terminal event won).
  if (!stillMine()) return letGo();
  applyRow(row);
  set({ call: row });
  const e = makeEngine(false, id, { audio, noiseCtx });
  engine = e;
  e.expectMedia();
  try {
    await e.start(row.ice, mic);
    engineReady = true;
    const buffered = pendingIce && pendingIce.callId === id ? pendingIce.candidates : [];
    pendingIce = null;
    for (const c of buffered) void e.addRemoteIceCandidate(c);
    if (pendingOffer && pendingOffer.callId === id) {
      const sdp = pendingOffer.sdp;
      pendingOffer = null;
      await e.applyRemoteDescription({ type: "offer", sdp });
    }
    // Listening now: the caller re-sends its offer if we never got it (E3).
    getCommsSocket().emit("call:ready", { callId: id });
  } catch (startErr) {
    stopEngine();
    // A person refusing the microphone is their choice, not a fault.
    if ((startErr as { name?: string } | null)?.name !== "NotAllowedError") {
      reportFailure(startErr, { where: "call start", kind: "call", severity: "warning" });
    }
    overCalls.add(id);
    const failed = await endOnServer({
      callId: id, what: "fail", failure: { reason: failureReason(startErr), stage: "start" }, key: keyOf(id),
    });
    set({ phase: "ended", ...(failed ? { call: { ...call, ...failed } } : {}), endedReason: failed?.end_reason ?? "ice_failed" });
    toIdleIfEnded(id);
  }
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
  if (row && state.call?.call_id === id && state.phase === "ended") {
    set({ call: { ...call, ...row }, endedReason: row.end_reason ?? endedReason });
  }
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
  return state.phase === "dialing" || holding() || state.phase === "connecting";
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
    await hangup();
    await lastPiece;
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
 * Tell the server when THIS tab goes away mid-call (field note FN-1).
 *
 * The server row ends by a client report, by the 60 s ring deadline, by the
 * 30-minute cap, or by the liveness sweep (both devices gone). The report is
 * the only one that ends a call at once — and a page that is closing or
 * reloading is a page that still gets a chance to make it. So it does:
 * `pagehide` (it fires on close, on reload and on mobile bfcache, where
 * `beforeunload` cannot be trusted) sends a `keepalive: true` hang-up, the
 * one network call the browser owes a dying page.
 *
 * Best-effort by construction: if the network refuses, the row is still owned
 * — the liveness sweep (both devices gone) or the cap ends it — and the other
 * side gets a plain sentence instead of a frozen call and a busy trap.
 */
function keepaliveHangup(): void {
  const call = state.call;
  const { phase } = state;
  if (!call) return;
  // Not a ring this tab is only showing: the server reads a callee's
  // hang-up while ringing as a decline, and the person's other devices are
  // still ringing (audit A12).
  if (phase !== "in_call" && phase !== "connecting" && phase !== "outgoing") return;
  if (!holding()) return;
  const key = keyOf(call.call_id);
  // Kept as well: if this last request is lost, the next page says it.
  keepCallEnd({ callId: call.call_id, what: "hangup", key });
  try {
    const h = new Headers();
    h.set("Content-Type", "application/json");
    h.set("X-Praxis-Env", tokenStore.getEnv());
    // The call's key where there is one: it works on a locked page too.
    const t = key ?? tokenStore.getAccess();
    if (t) h.set("Authorization", `Bearer ${t}`);
    void fetch(callHangupUrl(call.call_id, key), {
      method: "POST",
      headers: h,
      // No reason: the server decides how a call ended (audit B9).
      body: "{}",
      keepalive: true,
    }).catch(() => {
      /* @silent:teardown — a dying page owes the network nothing; the sweep owns the row. */
    });
  } catch {
    /* @silent:teardown — see above. */
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", keepaliveHangup);
}

function setMuted(muted: boolean): void {
  engine?.setMuted(muted);
}

/* ── Engine construction (both roles share the wiring) ──────────────────── */

function makeEngine(
  isCaller: boolean,
  callId: string,
  primed: { audio: HTMLAudioElement | null; noiseCtx: AudioContext | null },
) {
  const socket = getCommsSocket();
  mySide = isCaller ? "caller" : "callee";
  const e = new CallEngine(
    {
      onSignal: (sdp, kind) => {
        if (kind === "offer") socket.emit("call:offer", { callId, sdp });
        else socket.emit("call:answer", { callId, sdp });
      },
      onIce: (candidate) => socket.emit("call:ice", { callId, candidate }),
      onConnected: () => {
        if (state.call?.call_id !== callId) return;
        // Media is up: no ring is in progress, whatever this tab was told.
        // Without this the caller's countdown ran on under a live call.
        clearRing();
        set({ phase: "in_call" });
        // Media is up: this is the moment the record starts (PR-2)...
        if (state.call) armRecording(state.call, mySide);
        // ...and the moment the server can be told so (FN-2).
        startMediaBeat(callId);
        // The other side learns this microphone's state from the start, and
        // this device finds out which sound control it can offer.
        announceMute(callId);
        void refreshAudio();
      },
      onFailed: (reason?: string) => {
        void (async () => {
          const call = state.call;
          if (call?.call_id !== callId) return;
          // Two different things, with two names: a call whose sound never
          // came, and one that took place and lost its connection.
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
          endHere(callId, { endedReason: lost ? "disconnected" : "ice_failed" });
          const row = await endOnServer({
            callId, what: "fail", failure: { reason: why, stage: lost ? "media" : "connect" }, key: keyOf(callId),
          });
          if (row && state.call?.call_id === callId && state.phase === "ended") {
            set({ call: { ...call, ...row }, endedReason: row.end_reason ?? state.endedReason });
          }
        })();
      },
      onTick: (s) => set({ elapsedS: s }),
      onQuality: (sample) => set({ quality: sample }),
      onNoiseFilter: (status, reason) =>
        set({ noise: { enabled: e.noiseWanted, status, reason } }),
      onRecovering: (recovering) => {
        set({ recovering });
        stopRecoveryCheck();
        if (recovering) {
          void checkCall(callId);
          recoveryCheckTimer = setInterval(() => void checkCall(callId), RECOVERING_CHECK_MS);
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
        recorder?.setMuted(m);
        announceMute(callId);
      },
    },
    isCaller,
  );
  e.noiseWanted = resolveNoiseEnabled();
  e.audioElement = primed.audio;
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
 *   the one this device is on           nothing to say
 *   ringing for me                      the ringing read shows it
 *   any other                           a line says so, with End Call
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
    // A dial in flight: whatever the server lists may be that very call.
    if (phaseNow() === "dialing") return;
    const mine = holding() ? state.call?.call_id ?? null : null;
    if (mine && theirs?.call_id !== mine) void checkCall(mine);
    if (!theirs || theirs.call_id === mine || overCalls.has(theirs.call_id)) {
      if (theirs && theirs.call_id === mine && theirs.status === "IN_CALL") answered();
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
    set({
      elsewhere: {
        callId: theirs.call_id,
        peerName: (theirs.side === "caller" ? theirs.callee_name : theirs.caller_name) ?? null,
        status: theirs.status === "IN_CALL" ? "in_call" : "ringing",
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
  }
  if (!pageWired) {
    pageWired = true;
    wirePage();
  }
  resumeCallUploads();
  catchUp(true);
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
  s.on("call:ringing_sent", (p: { call_id: string; to?: { user_id: string; name?: string | null } }) => {
    if (!p || !p.call_id || state.call?.call_id === p.call_id) return;
    // This tab is dialling, and the event outran the answer to its own dial:
    // it marked its own call as another device's, and nothing took that back.
    if (phaseNow() === "dialing" || overCalls.has(p.call_id)) return;
    set({ elsewhere: { callId: p.call_id, peerName: p.to?.name ?? null, status: "ringing" } });
  });

  // Somebody rang me while I was on a call, and was told so. A quiet line with
  // their name; the call itself is kept as a missed one, with Call Back.
  s.on("call:busy", (p: { call_id: string; group_id: string; from?: { user_id: string; name?: string | null } }) => {
    if (!p?.call_id || !p.from || p.from.user_id === currentUserId() || !holding()) return;
    set({ calledMeanwhile: { callId: p.call_id, groupId: p.group_id, name: p.from.name ?? null } });
  });

  s.on("call:offer", (p: { call_id: string; sdp: string }) => {
    if (state.call?.call_id !== p.call_id) return;
    if (engineReady && engine) {
      engine.applyRemoteDescription({ type: "offer", sdp: p.sdp }).catch(() => {
        /* @silent:parse — a description that does not apply (the call closed,
           a stale glare); the ICE timers report a real failure. */
      });
    } else {
      pendingOffer = { callId: p.call_id, sdp: p.sdp };
    }
  });

  s.on("call:answer", (p: { call_id: string; sdp: string }) => {
    if (!engineReady || !engine || state.call?.call_id !== p.call_id) return;
    engine.applyRemoteDescription({ type: "answer", sdp: p.sdp }).catch(() => {
      /* @silent:parse — a late or duplicated answer is a no-op. */
    });
  });

  s.on("call:ice", (p: { call_id: string; candidate: unknown | null }) => {
    if (state.call?.call_id !== p.call_id) return;
    if (engine) {
      void engine.addRemoteIceCandidate(p.candidate);
      return;
    }
    // Still ringing here: keep them for the engine the answer creates (E2).
    if (!pendingIce || pendingIce.callId !== p.call_id) pendingIce = { callId: p.call_id, candidates: [] };
    pendingIce.candidates.push(p.candidate);
  });

  // The caller chose again while it rang, or turned the recording on during the
  // call (G0). The caller's own tick is ahead of what comes back about it.
  s.on("call:recording", (p: { call_id: string; on?: boolean; at?: string | null }) => {
    if (!p || typeof p.on !== "boolean" || state.call?.call_id !== p.call_id) return;
    if (state.phase === "outgoing" && recordingWish !== null) return;
    const ringing = state.phase === "incoming";
    recordingIs(p.call_id, p.on, p.at ?? null);
    if (ringing) void updateRingNotification({ callId: p.call_id, peerName: state.peerName, recordingEnabled: p.on });
  });

  // The callee's engine is listening (E3).
  s.on("call:ready", (p: { call_id: string }) => {
    if (!p || state.call?.call_id !== p.call_id) return;
    engine?.peerReady();
  });

  // The other side muted or unmuted. Only for the call this tab is in, and
  // only while its engine is up: a late event cannot mark an ended call.
  s.on("call:mute", (p: { call_id: string; muted?: unknown; sync?: unknown }) => {
    if (!p || !engine || state.call?.call_id !== p.call_id || typeof p.muted !== "boolean") return;
    if (state.peerMuted !== p.muted) set({ peerMuted: p.muted });
    // They were away and ask where we stand. The answer never asks back.
    if (p.sync === true) announceMute(p.call_id);
  });

  s.on("call:accepted", (p: { call_id: string; recording_enabled?: boolean }) => {
    const id = p && p.call_id;
    if (!id) return;
    // The answer fixes it: what the call was at that moment is what it is.
    recordingIs(id, p.recording_enabled);
    if (state.call?.call_id !== id) {
      if (state.elsewhere?.callId === id) set({ elsewhere: { ...state.elsewhere, status: "in_call" } });
      else void askCurrent(true);
      return;
    }
    // This device was ringing and another device of mine answered (E8): from
    // now on I am on a call that this one does not hold.
    if (state.phase === "incoming") {
      const peerName = state.peerName;
      endRingLocally(id, "answered_elsewhere");
      set({ elsewhere: { callId: id, peerName, status: "in_call" } });
      return;
    }
    // Answered: the ring is over, so its countdown stops here. Left running,
    // it reaches zero under the live call and re-reads the row (syncFromRow).
    if (engine) answered();
  });

  const onTerminal = (p: { call_id: string; status?: string; reason?: string; duration_seconds?: number | null; ended_at?: string | null }) => {
    overCalls.add(p.call_id);
    if (state.elsewhere?.callId === p.call_id) set({ elsewhere: null });
    if (state.call?.call_id !== p.call_id) return;
    const row: Call | null = state.call
      ? {
          ...state.call,
          status: (p.status as CallStatus) || state.call.status,
          end_reason: (p.reason as Call["end_reason"]) ?? state.call.end_reason,
          duration_seconds: p.duration_seconds ?? state.call.duration_seconds ?? null,
          ended_at: p.ended_at ?? state.call.ended_at ?? null,
        }
      : null;
    endHere(p.call_id, { call: row, endedReason: p.reason ?? "hangup" });
  };
  s.on("call:summary_ready", (p: { call_id: string; status?: string; redraft?: boolean }) => {
    if (!p || !p.call_id) return;
    set({ summaryTick: state.summaryTick + 1 });
    if (!p.redraft) set({ summaryNotice: { call_id: p.call_id, status: p.status || "PENDING_REVIEW" } });
  });
  s.on("call:transcription_failed", (p: { call_id: string; reason?: string }) => {
    if (p && p.call_id) set({ transcriptionIssue: { call_id: p.call_id, reason: p.reason || "" } });
  });
  s.on("call:ended", onTerminal);
  s.on("call:cancelled", onTerminal);
  s.on("call:declined", onTerminal);
  s.on("call:no_answer", onTerminal);

  // A13: every moment this tab may have missed a `call:ringing` — now (the
  // socket may have connected before these handlers existed), each
  // (re)connect, the return to the foreground, and the network coming back.
  s.on("connect", () => catchUp(true));
  // The socket came back mid-call: what the other side sent meanwhile is
  // gone, so say where this microphone stands and ask for theirs.
  s.on("connect", () => {
    if (engine && state.call && state.phase === "in_call") announceMute(state.call.call_id, true);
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

/** The shell has shown the summary notice. */
/** The "transcription failed" line has been shown (audit N4). */
export function clearTranscriptionIssue(): void {
  set({ transcriptionIssue: null });
}

export function clearSummaryNotice(): void {
  set({ summaryNotice: null });
}

