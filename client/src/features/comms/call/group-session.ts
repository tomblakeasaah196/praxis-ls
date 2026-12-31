/**
 * The group call this page is on (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md
 * §3.5 to §3.12), as call-session.ts is the call of two.
 *
 * THREE SOURCES, EACH FOR ITS OWN
 *   Praxis says who is on the call, who leads it and whether it is over. A state
 *   is always the whole call with a counter, and the highest counter wins, so
 *   events, answers and reads may arrive in any order.
 *   The room (room-engine.ts) says what is heard of whom, and lets go of us.
 *   This person decides about their own microphone, and nobody else opens it.
 *
 * A PAGE IS NEVER SURE THAT IT IS STILL ON THE CALL, so it asks every twenty
 * seconds and after every return, with the number of its own coming in (`stay`).
 * "Not here" can mean three things: taken out by the host, which is final; on
 * another device; or found silent by the server's clock, and then it comes back
 * by itself.
 *
 * A CALL OF TWO THAT GROWS (§3.7) stays the call on the screen until this device
 * is in the room, and is heard and sent on both ways until it has ended there
 * (hand-over.ts). If the room cannot be entered, nothing has happened to it.
 */
import * as React from "react";
import { ApiError } from "@/lib/api-client";
import { activity } from "@/lib/activity";
import { reportFailure } from "@/lib/fault-capture";
import {
  addToGroupCall, endAndJoinGroupCall, endGroupCall, groupCallAlive, joinGroupCall, leaveGroupCall, lockGroupCall, muteAllOnGroupCall, muteOnGroupCall,
  removeFromGroupCall, setGroupCallHost, showGroupCall, startGroupCall,
  type GroupCallAnswer, type GroupCallState, type GroupCallView, type GroupEnded, type GroupEntry, type GroupNotice, type GroupPerson,
  type GroupProgress, type GroupRing, type GroupStanding,
} from "@/lib/group-call-api";
import { closeCallLine, getCommsSocket, onCommsSocketClosed, openCallLine } from "@/lib/comms-socket";
import { tr } from "@/lib/i18n";
import { unlockAudio } from "@/lib/notif-sound";
import { getCall, getRingingCalls, type CallRecordingState, type RingingGroup } from "@/lib/smartcomm-api";
import { tokenStore } from "@/lib/token-store";
import type { AudioState, PhoneRoute } from "./audio-route";
import { callAudioContext, isHandheld } from "./call-awake";
import { anyEnding, endOnServer, flushCallEnds, isEnding } from "./call-end-outbox";
import {
  MEDIA_BEAT_MS, openMic, primeNoiseContext, RING_TIMEOUT_S, type CallEngine, type NoiseFilterReason, type NoiseFilterStatus,
  type QualitySample,
} from "./call-engine";
import {
  callIsHeld, forgetCall, memoryIsBack, recallCall, releaseCall, rememberCall, rememberMuted, rememberRecorded, takeCall, THIS_PAGE,
  type CallHere,
} from "./call-memory";
import { MicWatch } from "./call-mic-watch";
import { holdRecording, muteRecording, recordingOn, recordingQueued, resumeCallUploads } from "./call-recording";
import { clearCalledMeanwhile, directCall, myUserId, RING_EXPIRY_GRACE_MS, type Phase } from "./call-session";
import { codeOf, errText, micErrText, notConnectedText, undecided } from "./call-trouble";
import { GroupRecording, NO_RECORDING, recordingKept, recordingSent, type GroupRecordingState } from "./group-recording";
import {
  changeWords, groupRingWords, isOnStage, nobodyAnswered, notRungWords, noticeWords, onItWith, placesLeft, type RoomFact,
} from "./group-view";
import { GroupShow, tellGroup } from "./group-show";
import { HandOver } from "./hand-over";
import { askNoiseWish, companyNoiseIs, noiseWanted, wishNoise } from "./noise-wish";
import { directIsOn, endDirect, phaseIs, registerGroup } from "./one-call";
import { playPeopleNote } from "./people-sound";
import { dismissRingNotification, presentRing } from "./ring-surface";
import { loadRoomLibrary, RoomEngine, type RoomOut, type RoomPass } from "./room-engine";
import { SoundControl } from "./sound-control";

/** `growing`: a call of two is becoming a group, and is still what is on the
 *  screen. `starting` and `joining` are the time between a tap and the room. */
export type GroupPhase = "idle" | "starting" | "incoming" | "joining" | "growing" | "in_call" | "ended";

export type GroupSessionState = {
  phase: GroupPhase;
  call: GroupCallState | null;
  /** What calls me, and the seconds it still does; `also`: the one other person on
   *  a call of two that grows; `answerError`: why Answer did not take, while it
   *  goes on calling. */
  ring: (GroupRing & { also?: string | null }) | null;
  ringSecondsLeft: number;
  answerError: string | null;
  /** The call being gone into, before there is anything known of it, and the
   *  conversation it was joined from. */
  target: string | null;
  targetGroup: string | null;
  /** What the room says of the others. */
  room: Record<string, RoomFact>;
  /** This device has been in the room. */
  arrived: boolean;
  muted: boolean;
  /** The host holds the microphones. */
  held: boolean;
  /** This device's microphone was taken by something else. */
  away: boolean;
  micNeedsTap: boolean;
  recovering: boolean;
  quality: QualitySample;
  noise: { enabled: boolean; status: NoiseFilterStatus; reason: NoiseFilterReason | null };
  audio: AudioState;
  audioBlocked: boolean;
  /** Since the second person came; null before. */
  elapsedS: number | null;
  minutesLeft: 5 | 1 | null;
  /** What `call.recording_enabled` does not say: the choice, and how it goes. */
  recording: GroupRecordingState;
  /** The last thing that happened on the call, for a few seconds. */
  notice: string | null;
  /** Why the last thing this person asked for did not take. */
  problem: string | null;
  /** People are being added. */
  busy: boolean;
  /** A group that calls me while I am on another call: End and Join. `full`: how
   *  many places it has, while none of them is free. */
  invite: { callId: string; from: string | null; chat: string | null; recorded: boolean; full: number | null } | null;
  /** A group I am on, on another device or an earlier page of this one. */
  elsewhere: { callId: string; groupId: string | null; name: string | null; people: number; problem: string | null } | null;
  /** The call was lost, or could not be come into, and there is a way back. */
  cut: { callId: string; groupId: string | null; text: string; action: "join" | "start" | null } | null;
  /** Why Start or Join did not take, where it was pressed. */
  refused: { callId: string | null; groupId: string | null; text: string; running: string | null } | null;
  /** The call that had no place for me, until something changes on it. */
  full: string | null;
  /** How the last one ended, for the toast. */
  ended: { callId: string; reason: string; rang: boolean; title: string | null } | null;
  /** The calls going on in conversations, as heard since the page opened. Null:
   *  one that is over. */
  progress: Record<string, GroupProgress | null>;
};

const INITIAL: GroupSessionState = {
  phase: "idle", call: null, ring: null, ringSecondsLeft: 0, answerError: null, target: null, targetGroup: null, room: {}, arrived: false,
  muted: false,
  held: false, away: false, micNeedsTap: false, recovering: false, quality: { state: "good", rttMs: null, jitterMs: null, lossPct: null },
  noise: { enabled: false, status: "off", reason: null }, audio: { kind: "none", busy: false, failed: false }, audioBlocked: false,
  elapsedS: null, minutesLeft: null, recording: NO_RECORDING, notice: null, problem: null, busy: false, invite: null, elsewhere: null, cut: null, refused: null,
  full: null, ended: null, progress: {},
};

/** How long a line about the call stays. */
export const NOTICE_MS = 6_000;
/** The server's clock takes a silent page out after 45 s, and one that said it
 *  was closing after 30. A page that was heard more recently than this and has
 *  lost its place was taken out by its own person, on another device. */
export const HEARD_LATELY_MS = 28_000;
/** The direct way is closed this long after the call of two has ended. */
export const CLOSE_DIRECT_MS = 3_000;
const ENDED_MS = 4_000;
/** A ring this young is kept when a read that may have raced it does not list it. */
const RING_GRACE_MS = 4_000;
/** Another page that had this call lets go of it as soon as it hears so. */
const LOCK_PATIENCE_MS = 15_000;

/** The call of two this group grew from, while it is still heard. */
type Beside = {
  callId: string;
  engine: CallEngine;
  over: HandOver | null;
  /** It has ended as a group: its engine is ours to close. */
  taken: boolean;
  closing: ReturnType<typeof setTimeout> | null;
};
type On = {
  callId: string;
  seat: number;
  stay: number;
  key: string | null;
  engine: RoomEngine;
  watch: MicWatch | null;
  beside: Beside | null;
  /** When the server last said that this page is on the call. */
  heardAt: number;
  /** The highest piece of this stay that was recorded before this page. */
  part: number;
  /** The recording was turned on while this page was away, and is news here. */
  unheard: boolean;
  /** The server's clock less this device's, as the fastest word of it had it: a
   *  slow one only ever says too little. The recording is laid by it. */
  ahead: number;
};

let state: GroupSessionState = INITIAL;
let on: On | null = null;
/** Which tap counts: a newer one, or leaving, makes the others let go. */
let tap = 0;
/** The server's clock less this device's. */
let offset = 0;
let ringingSince = 0;
/** End and Join was pressed for this call, and Praxis has not answered yet. */
let moving: { target: string; targetGroup: string | null } | null = null;
/** The rings this page answered, declined or saw the end of, and when. Somebody
 *  can be called to the same call again, so it is only for reads that raced it. */
const handled = new Map<string, number>();
const isHandled = (callId: string): boolean => isEnding(callId) || Date.now() - (handled.get(callId) ?? -Infinity) < RING_GRACE_MS;
/** A group that grows from a call of two this page is only just taking up. */
let later: GroupCallState | null = null;
/** The call that rings here, as it stood last. Its state comes before its ring. */
let ringsMe: GroupCallState | null = null;
let clock: ReturnType<typeof setInterval> | null = null;
let beats: ReturnType<typeof setInterval> | null = null;
let endedTimer: ReturnType<typeof setTimeout> | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let mutedTimer: ReturnType<typeof setTimeout> | null = null;
let hold: (() => void) | null = null;

const subs = new Set<() => void>();
const ALIVE = new Set<GroupPhase>(["starting", "incoming", "joining", "in_call"]);
const LIVE = new Set(["RINGING", "IN_CALL"]);

function set(patch: Partial<GroupSessionState>): void {
  state = { ...state, ...patch };
  // A person on a call is working, hands off the keyboard or not.
  if (ALIVE.has(state.phase) && !hold) hold = activity.hold("call");
  else if (!ALIVE.has(state.phase) && hold) {
    // Once the last piece of the recording is in the queue, which is kept.
    void recordingKept().finally(hold);
    hold = null;
  }
  const ticking = state.phase === "in_call" || state.phase === "growing" || state.phase === "incoming";
  if (ticking && !clock) clock = setInterval(tick, 1_000);
  else if (!ticking && clock) {
    clearInterval(clock);
    clock = null;
  }
  phaseIs("group", asPhase());
  for (const fn of subs) fn();
}
const phaseNow = (): GroupPhase => state.phase;

/** For what the device has once (one-call.ts): alone while others are being
 *  called sounds like any call that is being placed. */
function asPhase(): Phase {
  switch (state.phase) {
    case "starting": return "dialing";
    case "joining": return "connecting";
    case "growing": return "idle";
    case "in_call": {
      const people = state.call?.people ?? [];
      const alone = people.filter((p) => p.state === "JOINED").length < 2;
      return alone && state.arrived && people.some((p) => p.state === "RINGING") ? "outgoing" : "in_call";
    }
    default: return state.phase;
  }
}

/** What is not about one call stays. */
const fresh = (): GroupSessionState => ({
  ...INITIAL, ...moving, elsewhere: state.elsewhere, progress: state.progress, invite: state.invite, full: state.full,
});
const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => void subs.delete(fn);
};
export const useGroupCall = (): GroupSessionState => React.useSyncExternalStore(subscribe, () => state, () => state);
/** One part of it, for a screen that must not be drawn again every second. */
export function useGroupPart<T>(part: (s: GroupSessionState) => T): T {
  const read = () => part(state);
  return React.useSyncExternalStore(subscribe, read, read);
}
export const groupCallNow = (): GroupSessionState => state;

/* ── Lines ───────────────────────────────────────────────────────────────── */

function say(text: string | null, ms = NOTICE_MS): void {
  if (!text) return;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => set({ notice: null }), ms);
  set({ notice: text });
}

/* ── What Praxis says ────────────────────────────────────────────────────── */

const mineIn = (s: Pick<GroupCallState, "people">): GroupPerson | undefined => {
  const me = myUserId();
  return s.people.find((p) => p.user_id === me);
};

/** The call I am on, or that my call of two is becoming, as it now stands. */
function heard(s: GroupCallState): void {
  const before = state.call;
  if (!before || before.call_id !== s.call_id || s.rev < before.rev) return;
  offset = Date.parse(s.server_now) - Date.now();
  if (on?.callId === s.call_id) on.ahead = Math.max(on.ahead, offset);
  // A locked page is told no names: those it knew are still true.
  const known = new Map(before.people.map((p) => [p.user_id, p]));
  const people = s.people.map((p) => ({
    ...p, name: p.name ?? known.get(p.user_id)?.name, avatar_ref: p.avatar_ref ?? known.get(p.user_id)?.avatar_ref,
  }));
  set({ call: { ...s, ...recordingIn(before, s), channel_name: s.channel_name ?? before.channel_name, people } });
  if (!LIVE.has(s.status)) return void finish(s.call_id, s.end_reason ?? "ended");
  recordingIs(before.recording_enabled);
  groupShow.heard(before, state.call!);

  const me = myUserId();
  for (const p of people) {
    if (p.user_id === me) continue;
    const was = known.get(p.user_id)?.state;
    if (was === p.state) continue;
    // A locked screen names nobody.
    if (!tokenStore.isLocked()) say(changeWords(was ? { state: was } : undefined, p, { grew: !!s.from_call_id }));
    if (p.state !== "JOINED" && was === "JOINED") {
      on?.engine.forget(p.user_id);
      if (state.arrived) playPeopleNote("went");
    } else if (p.state === "JOINED" && state.arrived && !(was === "WAITING" && s.from_call_id)) playPeopleNote("came");
  }
  tick();
  if (state.phase === "growing") return moveIn();
  if (on && state.arrived) whereAmI(mineIn(s)?.state);
}

/** Once a call under way is recorded it stays so: a word that says otherwise is
 *  older than the one that said it. */
function recordingIn(before: GroupCallState, now: CallRecordingState): Pick<GroupCallState, "recording_enabled" | "recording_on_at"> {
  const stays = before.recording_enabled && before.status === "IN_CALL" && !now.recording_enabled;
  const { recording_enabled, recording_on_at } = stays ? before : now;
  return { recording_enabled: recording_enabled === true, recording_on_at: recording_on_at ?? null };
}

/** Whether the call is recorded may have changed; `was`: before that. */
function recordingIs(was: boolean): void {
  const { call } = state;
  if (!call) return;
  if (was !== call.recording_enabled) {
    rememberRecorded(call.call_id, call.recording_enabled);
    // While a call of two is still on the screen, it says so itself.
    if (!was && call.recording_on_at && state.arrived && !isBeside()) recording.sayStarted();
  }
  record();
}

/** The call of two is still the one that is heard and recorded. */
const isBeside = (): boolean => !!on?.beside && !on.beside.taken;

/**
 * Record my own voice: once I am in the room, the second person has come and the
 * call is recorded. Asked as often as one of them may have changed.
 */
function record(): void {
  const { call } = state;
  const it = on;
  if (!it?.stay || !call?.recording_enabled || !call.connected_at || !state.arrived || state.recovering || isBeside()) return;
  // For the seconds after a move the microphone is still the first call's.
  const stream = it.engine.mic.stream ?? it.beside?.engine.stream;
  const since = Date.parse(call.connected_at);
  if (stream) recording.record(it, { stream, muted: state.muted, away: state.away, callMs: () => Date.now() + it.ahead - since });
}

/** My own place, from a state or a standing. */
function whereAmI(mine: GroupPerson["state"] | undefined): void {
  if (!on || !mine || mine === "JOINED" || mine === "WAITING") return;
  if (mine === "REMOVED") return finish(on.callId, "removed");
  // Out, and it was not the host: this person on another of their devices, or
  // the server, which had not heard this page for a while.
  if (Date.now() - on.heardAt < HEARD_LATELY_MS) return finish(on.callId, "left");
  if (!state.recovering) on.engine.comeBack();
}

/** An event or a read about any group of mine. `growing`: read as the group that
 *  the call of two on this device is becoming. */
function onState(s: GroupCallState, growing = false): void {
  const mine = mineIn(s)?.state;
  const id = s.call_id;
  if (state.phase === "incoming" && state.ring?.call_id === id && mine !== "RINGING") {
    ringOver(id, mine === "JOINED" ? "answered_elsewhere" : mine === "DECLINED" ? "declined" : "no_answer");
  }
  if (state.call?.call_id === id && state.phase !== "ended") heard(s);
  else if (s.from_call_id && (mine === "WAITING" || (growing && mine === "JOINED"))) return grow(s);

  if (mine === "RINGING") {
    ringsMe = s;
    if (state.phase === "incoming" && state.ring?.call_id === id) set({ ring: withPeople(state.ring) });
  }
  if (mine === "BUSY") {
    const by = s.people.find((p) => p.user_id === s.people.find((x) => x.user_id === myUserId())?.invited_by);
    set({ invite: { callId: id, from: by?.name ?? null, chat: s.channel_name ?? null, recorded: s.recording_enabled, full: placesLeft(s) ? null : s.max_people } });
  } else if (state.invite?.callId === id) set({ invite: null });

  // The one being started is told of here before its own answer is.
  const goingIn = moving?.target === id || (state.phase === "joining" && state.target === id) || (state.phase === "starting" && s.caller_id === myUserId());
  if (mine === "JOINED" && on?.callId !== id && !goingIn && !isEnding(id) && LIVE.has(s.status)) isElsewhere(s);
  else if (state.elsewhere?.callId === id && mine !== "JOINED") set({ elsewhere: null });
}

function isElsewhere(s: GroupCallState): void {
  set({
    elsewhere: {
      callId: s.call_id, groupId: s.group_id, name: s.channel_name ?? null, people: s.people.filter((p) => p.state === "JOINED").length,
      problem: state.elsewhere?.callId === s.call_id ? state.elsewhere.problem : null,
    },
  });
}

function onEnded(p: GroupEnded): void {
  if (later?.call_id === p.call_id) later = null;
  if (state.invite?.callId === p.call_id) set({ invite: null });
  if (state.elsewhere?.callId === p.call_id) set({ elsewhere: null });
  // This device was cut off from it, and now there is nothing left to join again.
  if (state.phase === "idle" && state.cut?.callId === p.call_id) set({ cut: cutWords(p.call_id, state.cut.groupId) });
  // Its conversation offers no Join from here on; the word for its members may come later.
  const known = p.group_id ? state.progress[p.group_id] : null;
  if (p.group_id && (!known || known.call_id === p.call_id)) set({ progress: { ...state.progress, [p.group_id]: null } });
  if (state.phase === "incoming" && state.ring?.call_id === p.call_id) return ringOver(p.call_id, p.reason ?? "ended");
  if (state.call?.call_id === p.call_id && state.phase !== "ended") finish(p.call_id, p.reason ?? "ended");
}

function onNotice(n: GroupNotice): void {
  // On a locked screen the room says that the host muted this person, not who.
  if (state.call?.call_id !== n.call_id || tokenStore.isLocked()) return;
  groupShow.noticed(n);
  const me = myUserId();
  if ((n.what === "muted" && n.who?.user_id === me) || n.what === "muted_all") {
    if (mutedTimer) clearTimeout(mutedTimer);
    mutedTimer = null;
  }
  say(noticeWords(n, me));
}

/** The call's clock and its last minutes, by the server's time. */
function tick(): void {
  if (state.phase === "incoming") return ringTick();
  const { call } = state;
  if (!call) return;
  const now = Date.now() + offset;
  const elapsedS = call.connected_at ? Math.max(0, Math.floor((now - Date.parse(call.connected_at)) / 1000)) : null;
  const left = call.ends_at ? Date.parse(call.ends_at) - now : Infinity;
  const minutesLeft = left <= 60_000 ? 1 : left <= 5 * 60_000 ? 5 : null;
  if (elapsedS !== state.elapsedS || minutesLeft !== state.minutesLeft) set({ elapsedS, minutesLeft });
}

/** What was said while this page could not hear. A locked one is told by its line. */
async function reread(callId: string): Promise<void> {
  if (tokenStore.isLocked()) return;
  try {
    const now = await getCall(callId);
    if (now.kind === "GROUP") onState(now);
  } catch {
    /* @silent:parse — the next beat asks again. */
  }
}

/* ── "I am on it", every twenty seconds ──────────────────────────────────── */

async function beat(): Promise<void> {
  if (!on || state.recovering) return;
  const { callId, stay, key } = on;
  const still = () => on?.callId === callId && on.stay === stay;
  let said: GroupStanding;
  try {
    said = await groupCallAlive(callId, stay, key);
  } catch (err) {
    // The call's own key is refused only once the call is over.
    const over = err instanceof ApiError && (err.status === 404 || (err.status === 401 && key !== null));
    if (over && still()) finish(callId, "ended");
    /* @silent:parse — no answer decides nothing: the next beat asks again. */
    return;
  }
  if (!still()) return;
  if (!LIVE.has(said.status)) return finish(callId, said.end_reason ?? "ended");
  if (said.here !== false) on!.heardAt = Date.now();
  else if (said.my_state === "JOINED") return onOtherDevice();
  else return whereAmI(said.my_state);
  if (said.rev > (state.call?.rev ?? 0)) void reread(callId);
}

/** I went on with it on another device: this page lets go, and nothing ends. */
function onOtherDevice(): void {
  const { call } = state;
  if (!on || !call) return;
  letGo();
  set({ ...fresh(), phase: "idle" });
  isElsewhere(call);
}

/* ── In ──────────────────────────────────────────────────────────────────── */

type Ready = { mic: MediaStream; context: AudioContext | null };
const release = ({ mic, context }: { mic: MediaStream | null; context: AudioContext | null }) => {
  mic?.getTracks().forEach((t) => t.stop());
  if (context && context.state !== "closed") {
    void context.close().catch(() => {
      /* @silent:teardown — a context that never started. */
    });
  }
};

/**
 * What a tap has to do before its first await: sound may play from here on, and
 * the library is on its way. Then the microphone, and only then is anybody told.
 * `inHand`: one that is open already.
 */
async function openHere(mine: () => boolean, inHand: MediaStream | null = null): Promise<Ready> {
  unlockAudio();
  askNoiseWish();
  void loadRoomLibrary().catch(() => {
    /* @silent:teardown — asked for again when the room is entered. */
  });
  const context = noiseWanted() ? primeNoiseContext() : null;
  let mic = inHand;
  try {
    mic ??= await openMic();
    // The last call's end may still be on its way: the server would refuse this
    // one as "already on a call".
    if (anyEnding()) await flushCallEnds();
    if (!mine()) throw new Error("not wanted any more");
    return { mic, context };
  } catch (err) {
    release({ mic, context });
    throw err;
  }
}
const isFree = (): boolean => !on && (state.phase === "idle" || state.phase === "ended" || state.phase === "incoming");

/** Start a call in a conversation and ring these people; `recorded`: what its
 *  starter chose. Called from the tap. */
export async function startGroup(groupId: string, ring: string[], recorded?: boolean): Promise<void> {
  if (!isFree()) return;
  const refuse = (text: string, running: string | null = null) =>
    set({ phase: "idle", refused: { callId: null, groupId, text, running } });
  if (directIsOn()) return refuse(tr("You are already on a call"));
  const mine = newTap("starting");
  set({ ...fresh(), phase: "starting", refused: null });
  let ready: Ready;
  try {
    ready = await openHere(mine);
  } catch (err) {
    if (mine()) refuse(micErrText(err));
    return;
  }
  try {
    const entry = await startGroupCall(groupId, ring, recorded);
    if (!mine()) return changedTheirMind(entry, ready);
    goOn({ entry, ready });
    if (entry.not_rung?.length) say(entry.not_rung.map(notRungWords).join(". "), 2 * NOTICE_MS);
  } catch (err) {
    release(ready);
    if (!mine()) return;
    const running = codeOf(err) === "GROUP_CALL_RUNNING" ? ((err as ApiError).details as { call_id?: string } | null)?.call_id : null;
    refuse(whyNot(err), running ?? null);
  }
}

/** Answer the group that rings. Called from the tap. */
export async function answerGroup(): Promise<void> {
  const { ring } = state;
  if (state.phase !== "incoming" || !ring) return;
  void dismissRingNotification(ring.call_id);
  await comeInto(ring.call_id, { ring });
}

/** Join by the line in the conversation, a link, the card after a cut, or
 *  Continue Here. Called from the tap. */
export async function joinGroup(callId: string, groupId: string | null = null): Promise<void> {
  // The move into it had failed, and the call of two goes on.
  if (state.phase === "growing" && state.call?.call_id === callId) {
    set({ cut: null });
    return moveIn();
  }
  if (state.phase === "incoming" && state.ring?.call_id === callId) return answerGroup();
  if (!isFree()) return;
  if (directIsOn()) return set({ refused: { callId, groupId, text: tr("You are already on a call"), running: null } });
  await comeInto(callId, { groupId, muted: recallCall(callId, myUserId())?.muted });
}

/**
 * End the call I am on, and go into this one.
 *
 * NOBODY IS EVER ON NEITHER. Praxis does both in one step or none of it, and this
 * page lets go of nothing before the answer: until then the call I am on is heard
 * as before. What could still go wrong here goes wrong first, so the microphone
 * for the new call is in hand before anything is asked.
 */
export async function endAndJoin(callId: string, groupId: string | null = null): Promise<void> {
  if (moving) return;
  moving = { target: callId, targetGroup: groupId };
  const before = tap;
  set({ ...moving, refused: null });
  /** Everything is as it was, and this is why. */
  const stay = (text: string, full = false) => {
    moving = null;
    // The line that asks me over says by itself that it is full.
    const said = full && state.invite?.callId === callId && state.invite.full !== null;
    set({
      target: null, targetGroup: null, full: full ? callId : state.full,
      refused: said ? null : { callId, groupId, text, running: null },
    });
  };
  let ready: Ready;
  try {
    ready = await openHere(() => true, sameMicrophone());
  } catch (err) {
    return stay(micErrText(err));
  }
  let entry: GroupEntry;
  try {
    entry = await moveTo(callId);
  } catch (err) {
    release(ready);
    const full = codeOf(err) === "CALL_FULL";
    // How it stands now: how many places it has, or, when only the answer was
    // lost, that I am on it.
    if (full) await reread(callId);
    stay(whyNot(err), full);
    if (!full) void reread(callId);
    return;
  }
  moving = null;
  // Another tap took over while Praxis answered: that one counts.
  if (tap !== before) {
    if (on?.callId === callId || state.target === callId) release(ready);
    else changedTheirMind(entry, ready);
    return;
  }
  // Praxis has ended the other one: this page only lets go of it. The rest of its
  // recording goes up by itself.
  void endDirect();
  if (on) finish(on.callId, "left");
  newTap("joining");
  goOn({ entry, ready, muted: recallCall(callId, myUserId())?.muted });
}

/** When only the answer was lost, asking again is the same question. */
async function moveTo(callId: string): Promise<GroupEntry> {
  try {
    return await endAndJoinGroupCall(callId);
  } catch (err) {
    if (!undecided(err)) throw err;
    return endAndJoinGroupCall(callId);
  }
}

/** A copy of the microphone of the call I am on, which goes on when that call
 *  lets go of its own. None, when it gives nothing now. */
function sameMicrophone(): MediaStream | null {
  const mic = on?.engine.mic.stream ?? directCall()?.engine.stream ?? null;
  const track = mic?.getAudioTracks()[0];
  return track?.readyState === "live" && !track.muted ? mic!.clone() : null;
}

/** What stands in front of Praxis answers in its own words ("Bad Gateway"), and
 *  those say nothing to a person. What Praxis itself says always has a code. */
const whyNot = (err: unknown): string =>
  codeOf(err) === "ERROR" && undecided(err) ? notConnectedText() : errText(err);

function newTap(phase: GroupPhase): () => boolean {
  if (endedTimer) clearTimeout(endedTimer);
  const mine = ++tap;
  return () => mine === tap && state.phase === phase;
}

async function comeInto(callId: string, { ring = null, muted = false, groupId = ring?.group_id ?? null }: {
  ring?: GroupRing | null; muted?: boolean; groupId?: string | null;
} = {}): Promise<void> {
  const mine = newTap("joining");
  const seconds = state.ringSecondsLeft;
  handled.delete(callId);
  set({ ...fresh(), phase: "joining", target: callId, targetGroup: groupId, ring, ringSecondsLeft: seconds, muted, refused: null, cut: null });
  /** It still rings: Answer can be pressed again. */
  const again = (text: string, full = false) => {
    if (!mine()) return;
    if (ring && !handled.has(callId)) set({ phase: "incoming", target: null, answerError: text });
    else {
      set({
        phase: "idle", target: null, targetGroup: null, ring: null, full: full ? callId : state.full,
        refused: { callId, groupId, text, running: null },
      });
    }
  };
  let ready: Ready;
  try {
    ready = await openHere(mine);
  } catch (err) {
    return again(micErrText(err));
  }
  try {
    const left = await neverEnded(callId);
    const entry = await joinGroupCall(callId);
    if (left?.stay && left.stay < entry.stay) void GroupRecording.leftOpen(left);
    if (!mine()) return changedTheirMind(entry, ready);
    goOn({ entry, ready, muted: state.muted });
  } catch (err) {
    release(ready);
    if (!undecided(err)) handled.set(callId, Date.now());
    again(whyNot(err), codeOf(err) === "CALL_FULL");
  }
}

/** A recording of mine on this call that a page of this browser did not live to
 *  end: nobody else would ever say how much it was. */
async function neverEnded(callId: string): Promise<CallHere | null> {
  const kept = recallCall(callId, myUserId());
  return kept?.recorded && kept.page !== THIS_PAGE && (await callIsHeld(callId)) === false ? kept : null;
}

/** Pressed Leave while the server was still answering. */
function changedTheirMind(entry: GroupEntry, ready: Ready): void {
  release(ready);
  void endOnServer({ callId: entry.call_id, what: "leave", stay: entry.stay, key: entry.call_key ?? null });
}

/**
 * On the call from here on: remembered for the page that comes after this one,
 * and the room is entered. Without an `entry` the room asks for one itself, for
 * as long as it takes to come back.
 */
function goOn({ entry = null, kept, call, ready = null, muted = false, beside = null, audio }: {
  entry?: GroupEntry | null;
  kept?: Pick<On, "seat" | "stay" | "key" | "part" | "unheard">;
  call?: GroupCallState;
  ready?: Ready | null;
  muted?: boolean;
  beside?: Beside | null;
  audio?: AudioState;
}): void {
  const now = entry ?? call!;
  const { call_id: callId } = now;
  const place = kept ?? { seat: entry?.seat ?? 0, stay: entry?.stay ?? 0, key: entry?.call_key ?? null, part: 0, unheard: false };
  handled.set(callId, Date.now());
  if (entry) companyNoiseIs(entry.noise_suppression);
  const engine = new RoomEngine(myUserId() ?? "", eventsOf(callId));
  on = { callId, ...place, engine, watch: null, beside, heardAt: Date.now(), ahead: Date.parse(now.server_now) - Date.now() };
  engine.mic.noiseWanted = noiseWanted();
  if (beside?.engine.outgoing) engine.mic.borrow(beside.engine.outgoing);
  if (ready) void engine.mic.take(ready.mic, { context: ready.context });
  engine.setMuted(muted);
  remember(muted, now.recording_enabled);
  void takeCall(callId, LOCK_PATIENCE_MS);
  void dismissRingNotification(callId);
  set({
    ...fresh(),
    phase: beside ? "growing" : "in_call",
    call: state.call?.call_id === callId ? state.call : now,
    muted,
    notice: state.notice,
    recording: { ...NO_RECORDING, choice: entry?.recording_available === true },
    noise: { enabled: noiseWanted(), status: "off", reason: null },
    // Its key keeps its place, and waits until the sound is this call's to move.
    ...(audio ? { audio: { ...audio, busy: true, failed: false } } : {}),
    elsewhere: state.elsewhere?.callId === callId ? null : state.elsewhere,
    invite: state.invite?.callId === callId ? null : state.invite,
  });
  heard(now);
  if (tokenStore.isLocked()) openLockedLine();
  if (entry) engine.enter(entry);
  else engine.comeBack();
  // Its key is there from the start, and moves nothing when the room answers.
  void sound.refresh();
}
function remember(muted: boolean, recorded: boolean): void {
  if (!on) return;
  const { callId, seat, stay, key, part } = on;
  const known = recallCall(callId, null);
  rememberCall({
    callId, side: `p${seat}`, stay, key, peerName: null, muted, recorded, userId: myUserId(),
    // This page may have recorded more of the same stay since.
    part: known?.stay === stay ? Math.max(known.part, part) : part,
  });
}

/* ── What the room says ──────────────────────────────────────────────────── */

function eventsOf(callId: string): ConstructorParameters<typeof RoomEngine>[1] {
  const here = (): On | null => (on?.callId === callId ? on : null);
  return {
    pass: () => newPass(callId),
    onIn: () => {
      const it = here();
      if (!it) return;
      const first = !state.arrived;
      set({ phase: "in_call", arrived: true });
      it.heardAt = Date.now();
      void beat();
      if (!first) return;
      beats = setInterval(() => void beat(), MEDIA_BEAT_MS);
      if (it.beside) it.beside.over ??= new HandOver(it.beside.engine, it.engine, theOther());
      else watchMicrophone(it);
      if (it.unheard) recording.sayStarted();
      record();
      void sound.refresh();
    },
    onPeople: (room) => here() && set({ room }),
    onRecovering: (recovering) => {
      if (!here()) return;
      set({ recovering });
      record();
      if (!recovering) groupShow.back();
    },
    onStream: (stream) => {
      if (!here()) return;
      recording.follow(callId, stream);
      record();
    },
    picture: groupShow.events,
    onOut: (why) => letGoBy(callId, why),
    onCut: (err) => here() && cutOff(callId, err),
    onAudioBlocked: (audioBlocked) => here() && set({ audioBlocked }),
    onQuality: (quality) => here() && set({ quality }),
    onNoise: (status, reason) => {
      const it = here();
      if (it) set({ noise: { enabled: it.engine.noiseWanted, status, reason } });
    },
    onMutedByHost: () => {
      if (!here()) return;
      isMuted(true);
      // Who it was comes with the notice, most often first.
      mutedTimer = setTimeout(() => say(tr("The host muted you")), 1_000);
    },
    onHeldBack: (held) => {
      if (!here()) return;
      if (held) isMuted(true);
      set({ held });
    },
  };
}

/** The way back in, asked for as often as it takes. Null: there is none. */
async function newPass(callId: string): Promise<RoomPass | null> {
  if (on?.callId !== callId) return null;
  try {
    const entry = await joinGroupCall(callId, on.stay || null, on.key, ...(groupShow.holds ? [true] : []));
    if (on?.callId !== callId) return null;
    // An answer that took its time may be older than the last one.
    if (entry.stay >= on.stay) {
      const recorded = state.call?.recording_enabled === true;
      // The server had taken me out meanwhile: that time is over, and a new one begins.
      if (entry.stay !== on.stay) {
        recording.stop(on, recorded);
        on.part = 0;
      }
      Object.assign(on, { seat: entry.seat, stay: entry.stay, key: entry.call_key ?? on.key });
      remember(state.muted, recorded);
      set({ recording: { ...state.recording, choice: entry.recording_available === true } });
    }
    companyNoiseIs(entry.noise_suppression);
    heard(entry);
    return entry;
  } catch (err) {
    // One of the two of a growing call may be ahead of the server for a moment.
    if (undecided(err) && !(err instanceof ApiError && err.status === 401 && on?.key)) throw err;
    if (codeOf(err) === "CALL_STILL_RINGING") throw err;
    if (on?.callId !== callId) return null;
    if (codeOf(err) === "CALL_REMOVED") finish(callId, "removed");
    else if (["CALL_MOVED_ON", "NOT_FOUND"].includes(codeOf(err) ?? "") || (err instanceof ApiError && err.status === 401)) await itIsOver(callId);
    else noWayIn(callId, whyNot(err));
    return null;
  }
}

/** It ended while this page was away from it. Why, where that can still be asked. */
async function itIsOver(callId: string): Promise<void> {
  let reason = "ended";
  try {
    if (on) reason = (await groupCallAlive(callId, on.stay, on.key)).end_reason ?? reason;
  } catch {
    /* @silent:parse — that it is over is known; why is not. */
  }
  finish(callId, reason);
}

/** The room let go of this page for a reason. */
function letGoBy(callId: string, why: RoomOut): void {
  if (on?.callId !== callId) return;
  // Praxis knows why: taken out, over, on another device, or none of these.
  void groupCallAlive(callId, on.stay, on.key).then((said) => {
    if (on?.callId !== callId) return;
    if (!LIVE.has(said.status)) return finish(callId, said.end_reason ?? "ended");
    if (said.my_state !== "JOINED") return whereAmI(said.my_state);
    if (said.here === false) return onOtherDevice();
    on.engine.comeBack();
  }, () => {
    /* @silent:parse — nobody could be asked: coming back asks as well. Not from
       a device that was replaced: two of them would take turns. */
    if (on?.callId !== callId) return;
    if (why === "elsewhere") onOtherDevice();
    else on.engine.comeBack();
  });
}

/** Thirty seconds without a way in. The others are told, and there is a way back. */
function cutOff(callId: string, err: unknown): void {
  const { arrived } = state;
  if (err && !(err instanceof ApiError)) reportFailure(err, { where: arrived ? "group call return" : "group call start", kind: "call", severity: "warning" });
  noWayIn(callId, arrived ? tr("You lost the connection to the group call") : tr("You could not join the group call"));
}
function noWayIn(callId: string, text: string): void {
  if (!on) return;
  const { stay, key } = on;
  const { call, phase } = state;
  letGo();
  // Not in the room yet, and the call of two goes on: it was never touched, and
  // saying "leave" would end it.
  if (phase === "growing") {
    return set({ ...fresh(), phase: "growing", call, cut: { callId, groupId: null, text, action: "join" } });
  }
  set({ ...fresh(), phase: "idle", cut: { callId, groupId: call?.group_id ?? null, text, action: "join" } });
  void endOnServer({ callId, what: "leave", stay, key }).then(() => overMeanwhile(callId));
}
/** Is there still a call to join again? */
async function overMeanwhile(callId: string): Promise<void> {
  if (state.cut?.callId !== callId || tokenStore.isLocked()) return;
  try {
    const now = await getCall(callId);
    if (now.kind !== "GROUP" || LIVE.has(now.status) || state.cut?.callId !== callId) return;
    set({ cut: cutWords(callId, now.group_id) });
  } catch {
    /* @silent:parse — Join Again finds out. */
  }
}
const cutWords = (callId: string, groupId: string | null): GroupSessionState["cut"] => ({
  callId, groupId, text: groupId ? tr("The group call was cut. Start it again.") : tr("The group call was cut"), action: groupId ? "start" : null,
});

/* ── Out ─────────────────────────────────────────────────────────────────── */

/** Everything of the call on this device: the room, the microphone, the watch. */
function letGo(): void {
  const it = on;
  on = null;
  if (beats) clearInterval(beats);
  beats = null;
  if (mutedTimer) clearTimeout(mutedTimer);
  mutedTimer = null;
  closeLockedLine();
  groupShow.over();
  if (!it) return;
  recording.stop(it, state.call?.recording_enabled === true);
  it.watch?.stop();
  if (it.beside) {
    if (it.beside.closing) clearTimeout(it.beside.closing);
    it.beside.over?.undo();
    if (it.beside.taken) it.beside.engine.stop();
  }
  it.engine.leave();
  // What this browser keeps of it goes once its last piece is in the queue. By
  // then this person may be on the same call again.
  void recordingQueued().finally(() => {
    if (on?.callId === it.callId) return;
    forgetCall(it.callId);
    releaseCall(it.callId);
  });
}

/** The call is over for this person, whoever ended it. */
function finish(callId: string, reason: string): void {
  const { call, phase, cut } = state;
  if (call?.call_id !== callId || phase === "ended") return;
  const beside = on?.beside && !on.beside.taken;
  letGo();
  clearCalledMeanwhile();
  // It never came about, and the call of two goes on.
  if (phase === "growing" || beside) {
    const rang = call.people.filter((p) => p.state === "RINGING");
    set({ ...fresh(), phase: "idle", notice: state.notice });
    if (reason === "no_answer" && rang.length) say(nobodyAnswered(rang));
    return;
  }
  set({
    ...fresh(), phase: "ended", call, ended: { callId, reason, rang: false, title: call.channel_name ?? null },
    cut: reason === "call_server" ? cutWords(callId, call.group_id) : cut,
  });
  endedTimer = setTimeout(() => {
    if (state.phase === "ended") set({ phase: "idle", call: null });
  }, ENDED_MS);
}

/** Leave: over on this screen at once, whatever the network does. The others go
 *  on, and the server is told until it has heard (call-end-outbox.ts). */
export async function leaveGroup(): Promise<void> {
  if (state.phase === "starting" || state.phase === "joining") {
    tap += 1;
    return set({ ...fresh(), phase: "idle" });
  }
  if (!on) return;
  const { callId, stay, key, beside } = on;
  finish(callId, "left");
  const said = endOnServer({ callId, what: "leave", stay, key });
  // In the middle of a move, it is leaving both.
  if (beside && !beside.taken) await endDirect();
  await said;
}

/** Leave the group I am on on another device, or on a page that is gone. */
export async function leaveElsewhere(): Promise<void> {
  const { elsewhere } = state;
  if (!elsewhere) return;
  forgetCall(elsewhere.callId);
  set({ elsewhere: null });
  await endOnServer({ callId: elsewhere.callId, what: "leave", stay: null, key: null });
}

export async function endForEveryone(): Promise<void> {
  const id = state.call?.call_id;
  if (id) await asked("end", async () => {
    await endGroupCall(id);
    finish(id, "left");
  });
}

/* ── The ring ────────────────────────────────────────────────────────────── */

/** The ring, with what is known since of who is on that call. */
function withPeople(ring: NonNullable<GroupSessionState["ring"]>): NonNullable<GroupSessionState["ring"]> {
  if (ringsMe?.call_id !== ring.call_id) return ring;
  const me = myUserId();
  return {
    ...ring,
    people: ringsMe.people.filter((p) => isOnStage(p) && p.user_id !== me).length,
    // A locked screen names nobody.
    also: tokenStore.isLocked() ? null : onItWith(ringsMe, me, ring.from.user_id),
  };
}

/** `anew`: it has just begun to ring. A read may be older than what was done. */
function present(ring: GroupRing, anew = false): boolean {
  const left = ring.ring_seconds_left ?? ring.ring_timeout_s;
  if (state.phase === "incoming" && state.ring?.call_id === ring.call_id) {
    set({ ring: withPeople(ring) });
    return false;
  }
  if ((!anew && isHandled(ring.call_id)) || left <= 0 || on || !["idle", "ended"].includes(state.phase) || directIsOn()) return false;
  if (endedTimer) clearTimeout(endedTimer);
  ringingSince = Date.now();
  set({ ...fresh(), phase: "incoming", ring: withPeople(ring), ringSecondsLeft: Math.min(left, RING_TIMEOUT_S), invite: null });
  // So that Answer does not wait for it.
  void loadRoomLibrary().catch(() => {
    /* @silent:teardown — asked for again by the answer. */
  });
  // Found by a page that was opened by the ring: it says how many, and not who.
  if (!ring.group_id && ringsMe?.call_id !== ring.call_id) void reread(ring.call_id);
  return true;
}
function ringTick(): void {
  // At zero the server ends it, and its word may be lost: a ring never sticks.
  if (state.ringSecondsLeft > 0) return set({ ringSecondsLeft: state.ringSecondsLeft - 1 });
  if (Date.now() - ringingSince > RING_TIMEOUT_S * 1000 + RING_EXPIRY_GRACE_MS) ringOver(state.ring!.call_id, "no_answer");
}
function ringOver(callId: string, reason: string): void {
  const { ring } = state;
  if (ring?.call_id !== callId) return;
  handled.set(callId, Date.now());
  void dismissRingNotification(callId);
  set({ ...fresh(), phase: "ended", ended: { callId, reason, rang: true, title: ring.from.name } });
  endedTimer = setTimeout(() => {
    if (state.phase === "ended") set({ phase: "idle" });
  }, ENDED_MS);
}

/** "No" to the group that rings, or that calls while I am on another call. */
export async function declineGroup(callId = state.ring?.call_id): Promise<void> {
  if (!callId) return;
  handled.set(callId, Date.now());
  void dismissRingNotification(callId);
  if (state.invite?.callId === callId) set({ invite: null });
  if (state.ring?.call_id === callId && state.phase === "incoming") set({ ...fresh(), phase: "idle" });
  await endOnServer({ callId, what: "decline", key: null });
}

/* ── My microphone and my sound ──────────────────────────────────────────── */

function isMuted(muted: boolean): void {
  set({ muted });
  if (!on) return;
  rememberMuted(on.callId, muted);
  muteRecording(muted);
  // While the call of two is still sent, it sends the same.
  const direct = on.beside && !on.beside.taken ? on.beside.engine : null;
  if (direct && direct.localMuted !== muted) direct.setMuted(muted);
}
export function setGroupMuted(muted: boolean): void {
  // The key is there before the microphone is: it is how this page will go in.
  if (!on) return state.phase === "joining" ? set({ muted }) : undefined;
  if (!on.engine.setMuted(muted)) return say(tr("The host has locked the microphones."));
  isMuted(muted);
}

function watchMicrophone(it: On): void {
  if (it.watch) return;
  const away = (is: boolean) => {
    it.engine.setAway(is);
    it.watch?.setAway(is);
    if (on !== it) return;
    set({ away: is });
    // A microphone that another app has gives nothing: the piece ends here, and
    // the next one says when it began.
    if (recordingOn() === it.callId) holdRecording(is);
  };
  // Nobody holds a group: the others read "On another call" and go on.
  it.watch = new MicWatch({
    handheld: isHandheld(),
    track: () => it.engine.mic.track,
    context: callAudioContext,
    hold: async () => {
      away(true);
      return true;
    },
    resume: async () => away(false),
    view: () => {},
    reopen: () => it.engine.mic.reopen(),
    needsTap: (micNeedsTap) => on === it && set({ micNeedsTap }),
  });
}
/** Called from the tap a phone insists on. */
export const takeGroupMicrophoneBack = async (): Promise<void> => on?.watch?.tapped();
export async function resumeGroupAudio(): Promise<void> {
  if (await on?.engine.resumeAudio()) set({ audioBlocked: false });
}

const sound = new SoundControl({
  engine: () => (state.phase === "in_call" && on && !on.beside ? on.engine : null),
  get: () => state.audio,
  set: (audio) => set({ audio }),
});
export const setGroupRoute = (route: PhoneRoute): Promise<void> => sound.route(route);
export const setGroupOutput = (deviceId: string): Promise<void> => sound.output(deviceId);

export async function setGroupNoise(enabled: boolean): Promise<void> {
  const context = enabled && on ? primeNoiseContext() : null;
  set({ noise: { enabled, status: enabled ? state.noise.status : "off", reason: enabled ? state.noise.reason : null } });
  wishNoise(enabled);
  await on?.engine.mic.setNoise(enabled, context);
}

/* ── Is the call recorded? ───────────────────────────────────────────────── */

const recording = new GroupRecording({
  get: () => state,
  set: (now) => set({ recording: now }),
  heard: (callId, now) => {
    const before = state.call;
    if (before?.call_id !== callId) return;
    set({ call: { ...before, ...recordingIn(before, now) } });
    recordingIs(before.recording_enabled);
  },
  ask: (callId) => void reread(callId),
});
/** Whoever started the call decides: the tick until somebody has come, and the
 *  button during the call. */
export const chooseGroupRecording = (on: boolean): Promise<void> => recording.choose(on);

/** How loud everybody is right now, by person (call-voice.ts). */
export const readGroupVoices = async (): Promise<Record<string, number>> => (on ? on.engine.levels() : {});

/** A screen that is shown on this call: mine or theirs (group-show.ts). */
export const groupShow = new GroupShow({
  on: () => (state.phase === "in_call" ? on : null), call: () => state.call, recovering: () => state.recovering,
  tell: tellGroup, heard: (s) => heard(s), say: (text) => say(text),
});

/* ── The host, and adding people ─────────────────────────────────────────── */

/**
 * One thing asked of the server. The state it answers with is as good as an
 * event; what it refuses is said where it was asked. The same thing is not asked
 * twice at once, and nothing waits for another: an answer can take seconds (the
 * room is told first), and "End for Everyone" must not be lost meanwhile.
 */
const asking = new Set<string>();
const ADDING = "add";
async function asked(name: string, what: () => Promise<GroupCallAnswer | unknown>): Promise<boolean> {
  if (asking.has(name)) return false;
  asking.add(name);
  set({ busy: asking.has(ADDING), problem: null });
  try {
    const now = (await what()) as Partial<GroupCallAnswer> | undefined;
    if (now?.rev !== undefined) heard(now as GroupCallAnswer);
    return true;
  } catch (err) {
    set({ problem: whyNot(err) });
    if (state.call && !undecided(err)) void reread(state.call.call_id);
    return false;
  } finally {
    asking.delete(name);
    set({ busy: asking.has(ADDING) });
  }
}
const onCall = async (name: string, what: (id: string) => Promise<unknown>): Promise<void> => {
  const id = state.call?.call_id;
  if (id) await asked(name, () => what(id));
};
export const muteSomeone = (userId: string) => onCall(`mute ${userId}`, (id) => muteOnGroupCall(id, userId));
export const removeSomeone = (userId: string) => onCall(`remove ${userId}`, (id) => removeFromGroupCall(id, userId));
export const makeHost = (userId: string) => onCall(`host ${userId}`, (id) => setGroupCallHost(id, userId));
export const muteEveryone = () => onCall("mute-all", muteAllOnGroupCall);
export const lockMicrophones = (locked: boolean) => onCall(`lock ${locked}`, (id) => lockGroupCall(id, locked));
/** The host ends what somebody else shows. */
export const stopTheirScreen = () => onCall("stop-screen", (id) => showGroupCall(id, { on: false, user_id: state.call!.presenter_id! }));
export const clearGroupProblem = (): void => set({ problem: null });

/** Add people to the group, or make a group of the call of two. True when done:
 *  what the server would not do is in `problem`. */
export async function addPeople(userIds: string[]): Promise<boolean> {
  const id = state.call && state.phase !== "ended" ? state.call.call_id : directCall()?.callId;
  if (!id || !userIds.length) return false;
  return asked(ADDING, async () => {
    const now = await addToGroupCall(id, userIds);
    if (now.from_call_id && state.call?.call_id !== now.call_id) grow(now);
    else heard(now);
    if (now.not_rung?.length) say(now.not_rung.map(notRungWords).join(". "), 2 * NOTICE_MS);
  });
}

/* ── A call of two becomes a group (§3.7) ────────────────────────────────── */

/** Who I was talking to: the two have the first seats, before anybody added. */
const theOther = (): string => {
  const two = [...(state.call?.people ?? [])].sort((a, b) => a.seat - b.seat).slice(0, 2);
  return two.find((p) => p.user_id !== myUserId())?.user_id ?? "";
};

/** Somebody pressed Add Someone on the call of two this device is on. */
function grow(s: GroupCallState): void {
  if (!LIVE.has(s.status) || on) return;
  if (directCall()?.callId !== s.from_call_id) {
    // Refreshed a moment ago: this page is only just coming back to that call.
    later = s;
    return;
  }
  later = null;
  if (!["idle", "ended"].includes(state.phase)) return;
  void loadRoomLibrary().catch(() => {
    /* @silent:teardown — asked for again when the room is entered. */
  });
  set({ ...fresh(), phase: "growing", call: s, muted: directCall()!.muted, notice: state.notice });
  moveIn();
}

/** Somebody has answered: into the room, beside the call that goes on. */
function moveIn(): void {
  const { call, cut } = state;
  const direct = directCall();
  if (on || cut || !direct || state.phase !== "growing" || call?.status !== "IN_CALL" || direct.callId !== call.from_call_id) return;
  goOn({
    call, muted: direct.muted, beside: { callId: direct.callId, engine: direct.engine, over: null, taken: false, closing: null }, audio: direct.audio,
  });
}

/** The call of two is over. Is it this group now? */
function takes(callId: string, engine: CallEngine): boolean {
  const beside = on?.beside;
  if (on && beside?.callId === callId && beside.engine === engine) {
    beside.taken = true;
    if (state.phase === "growing") set({ phase: "in_call" });
    // Its own recording ends once this has returned, and mine here begins there.
    queueMicrotask(record);
    beside.closing = setTimeout(() => void closeDirect(), CLOSE_DIRECT_MS);
    return true;
  }
  if (state.phase === "growing" && state.call?.from_call_id === callId) {
    const { call } = state;
    // The other of the two is in it, and this device could not come.
    const goesOn = call.status === "IN_CALL";
    set({
      ...fresh(), phase: "idle",
      cut: goesOn ? { callId: call.call_id, groupId: null, text: tr("You could not join the group call"), action: "join" } : null,
    });
  }
  return false;
}

/** The direct way is not needed any more. Its microphone becomes the group's. */
async function closeDirect(): Promise<void> {
  const it = on;
  const beside = it?.beside;
  if (!it || !beside) return;
  beside.over?.switchNow();
  const handed = beside.engine.handOver();
  it.beside = null;
  try {
    // It was gone already: a new one, as on any call.
    const mic = handed?.mic ?? (await openMic());
    if (on !== it) return mic.getTracks().forEach((t) => t.stop());
    await it.engine.mic.take(mic, { device: handed?.micDevice ?? null, context: noiseWanted() ? primeNoiseContext() : null });
    if (handed?.sinkId) await it.engine.setOutputDevice(handed.sinkId);
  } catch (err) {
    if (on === it) set({ problem: micErrText(err) });
  }
  if (on !== it) return;
  watchMicrophone(it);
  set({ audio: { ...state.audio, busy: false } });
  void sound.refresh();
}

/* ── After a refresh, and at every return ────────────────────────────────── */

async function current(theirs: GroupCallView | null, { first, growing }: { first: boolean; growing: boolean }): Promise<void> {
  if (state.phase === "starting" || state.phase === "joining") return;
  if (theirs && growing) return onState(theirs, true);
  if (on) {
    void beat();
    if (theirs) onState(theirs);
    return;
  }
  if (!theirs || isEnding(theirs.call_id)) {
    if (state.elsewhere) set({ elsewhere: null });
    // Ended here, and the server has not heard it yet.
    if (theirs) void flushCallEnds();
    return;
  }
  if (first && theirs.my_state === "JOINED" && (await wasHere(theirs))) return;
  onState(theirs);
}

/** This page may be one that was on the call and was refreshed, or crashed. One
 *  tab of the browser takes it up again, muted if its person was. */
async function wasHere(theirs: GroupCallView): Promise<boolean> {
  const { call_id: id } = theirs;
  await memoryIsBack();
  const kept = recallCall(id, myUserId());
  if (!kept || !isFree() || !(await takeCall(id))) return false;
  if (!isFree()) {
    releaseCall(id);
    return false;
  }
  // What the page before this one was still recording: at the start of the app it
  // may have been left alone, as another page's.
  void resumeCallUploads();
  const mine = newTap("joining");
  set({ ...fresh(), phase: "joining", target: id, call: theirs, muted: kept.muted, recovering: true, elsewhere: null });
  try {
    const [ready, part] = await Promise.all([openHere(mine), GroupRecording.partOf(kept)]);
    goOn({
      kept: {
        seat: Number(kept.side.slice(1)) || 0, stay: kept.stay ?? 0, key: kept.key, part,
        unheard: kept.recorded === false && !!theirs.recording_on_at,
      },
      call: theirs, ready, muted: state.muted,
    });
    // The browser gave the picture up with the page.
    if (theirs.presenter_id === myUserId()) groupShow.refreshed();
  } catch (err) {
    if (!mine()) return true;
    // Not ended for that: one tap takes it up, here or on another device.
    releaseCall(id);
    set({ ...fresh(), phase: "idle" });
    isElsewhere(theirs);
    set({ elsewhere: state.elsewhere && { ...state.elsewhere, problem: micErrText(err) } });
  }
  return true;
}

/** The groups that ring for me, by the server: one that is not among them any
 *  more has been answered or has ended while this page could not hear. */
function ringing(rows: RingingGroup[]): void {
  const { ring } = state;
  if (state.phase === "incoming" && ring && !rows.some((r) => r.call_id === ring.call_id) && Date.now() - ringingSince > RING_GRACE_MS) {
    ringOver(ring.call_id, "no_answer");
  }
  for (const r of rows) if (present(r)) break;
}

/** A link, or a button of the phone's notification. */
async function intent(row: GroupCallView, action: "accept" | "decline" | null): Promise<void> {
  const id = row.call_id;
  const rings = LIVE.has(row.status) && (row.my_state === "RINGING" || row.my_state === "BUSY");
  if (action === "decline") return void (rings && (await declineGroup(id)));
  if (rings) {
    try {
      ringing((await getRingingCalls()).filter((r): r is RingingGroup => r.kind === "GROUP"));
    } catch {
      /* @silent:parse — offline: the ring shows itself when the line is back. */
    }
    if (action === "accept" && phaseNow() === "incoming" && state.ring?.call_id === id) return answerGroup();
    return;
  }
  void dismissRingNotification(id);
  // It stopped ringing, and the call goes on: there is still a way in.
  if (row.may_join && on?.callId !== id) {
    return set({ cut: { callId: id, groupId: row.group_id, text: tr("The group call is still going on"), action: "join" } });
  }
  if (!LIVE.has(row.status)) set({ refused: { callId: id, groupId: null, text: tr("That call has already ended"), running: null } });
}

registerGroup({
  on: () => on !== null || state.phase === "starting" || state.phase === "joining",
  end: async () => {
    const was = on !== null;
    await leaveGroup();
    if (was) await recordingSent();
  },
  wire: wireGroupSocket,
  current,
  ringing,
  intent,
  ringIsOver: (callId, outcome) => {
    if (state.phase === "incoming") ringOver(callId, outcome === "answered" ? "answered_elsewhere" : outcome === "missed" ? "no_answer" : "ended");
  },
  takes,
  leavesWith: (callId) => {
    if (on?.beside?.callId !== callId || on.beside.taken) {
      if (state.phase === "growing" && state.call?.from_call_id === callId) finish(state.call.call_id, "left");
      return;
    }
    const { callId: id, stay, key } = on;
    finish(id, "left");
    if (stay) void endOnServer({ callId: id, what: "leave", stay, key });
  },
  directMoved: () => {
    if (later) queueMicrotask(() => later && grow(later));
  },
  directMuted: (muted) => {
    if (on?.beside && state.muted !== muted && on.engine.setMuted(muted)) isMuted(muted);
    else if (state.phase === "growing" && !on) set({ muted });
  },
});

/* ── Server → this page ──────────────────────────────────────────────────── */

type Line = ReturnType<typeof getCommsSocket>;
let wired: Line | null = null;
let pageWired = false;
/** The line opened with this call's key while Praxis is locked. */
let lockedLine: Line | null = null;

function openLockedLine(): void {
  // During a move the call of two has the line, and the group is heard on it.
  if (!on?.key || lockedLine || directIsOn()) return;
  lockedLine = openCallLine(on.key);
  wireCall(lockedLine);
  lockedLine.on("connect", () => void beat());
}
function closeLockedLine(): void {
  if (!lockedLine) return;
  lockedLine = null;
  closeCallLine();
}

/** What concerns a call this person is on, on either line. */
function wireCall(s: Line): void {
  s.on("call:group_state", (p: GroupCallState) => p?.call_id && onState(p));
  s.on("call:group_notice", (p: GroupNotice) => p?.call_id && onNotice(p));
  s.on("call:group_ended", (p: GroupEnded) => p?.call_id && onEnded(p));
}

/** Listen for group calls. Called by wireCallSocket(), at every sign-in and
 *  unlock, before its first question, which answers for groups as well. */
function wireGroupSocket(): void {
  const s = getCommsSocket();
  if (wired !== s) {
    wired = s;
    wireCall(s);
    s.on("call:group_ringing", (p: GroupRing) => {
      if (!p?.call_id || !present(p, true)) return;
      const inAChat = !!p.group_id;
      void presentRing({
        callId: p.call_id, peerName: p.from.name, recordingEnabled: p.recording_enabled === true,
        heading: inAChat ? `${p.channel_name || tr("Group Call")}: ${groupRingWords(p.from.name, true)}` : groupRingWords(p.from.name, false),
      });
    });
    // The state says the same, and may have come first or not at all.
    s.on("call:group_move", (p: { call_id: string; from_call_id: string }) => {
      if (p?.call_id && directCall()?.callId === p.from_call_id && !on) void reread(p.call_id);
    });
    s.on("call:group_progress", (p: GroupProgress) => {
      if (!p?.group_id) return;
      const freed = state.full === p.call_id && p.places_left > 0;
      set({
        progress: { ...state.progress, [p.group_id]: p.live ? p : null },
        ...(freed ? { full: null, refused: state.refused?.callId === p.call_id ? null : state.refused } : {}),
      });
    });
    s.on("connect", () => {
      closeLockedLine();
      // What was heard of the conversations may be old: their lists are read again.
      if (Object.keys(state.progress).length) set({ progress: {} });
      void beat();
    });
  }
  if (pageWired) return;
  pageWired = true;
  onCommsSocketClosed(() => {
    if (state.notice) set({ notice: null });
    if (tokenStore.isLocked()) groupShow.locked();
    openLockedLine();
  });
  navigator.mediaDevices?.addEventListener?.("devicechange", () => void sound.refresh());
}

/**
 * A page that goes away may be opening again (§3.10): the call is kept in this
 * browser's memory, and the server looks in half a minute whether it came back.
 */
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    if (!on) return;
    on.watch?.pageGone();
    void leaveGroupCall(on.callId, { stay: on.stay, closing: true }, on.key).catch(() => {
      /* @silent:teardown — the page is going: the server finds it silent. */
    });
  });
}

/* ── Said and seen ───────────────────────────────────────────────────────── */

export const clearGroupEnded = (): void => set({ ended: null });
export const clearGroupCut = (): void => set({ cut: null });
export const clearGroupRefused = (): void => set({ refused: null });
/** The question goes away on this screen; the way in stays in the conversation. */
export const dismissInvite = (): void => set({ invite: null });
