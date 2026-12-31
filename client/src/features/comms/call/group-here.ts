/**
 * The group call as the screens outside its own ask about it: what goes on in a
 * conversation, and the one line that says how my own call stands. Shared by the
 * docked bar, the strip in the conversation, the list of chats and the lock.
 */
import * as React from "react";
import type { ChatGroupCall, GroupProgress } from "@/lib/group-call-api";
import type { ChannelKind } from "@/lib/smartcomm-api";
import { tr } from "@/lib/i18n";
import { fmtClock, showsRecordingNotice } from "./call-time";
import { useCallCapabilities } from "./call-capabilities";
import { useCall } from "./call-session";
import { endAndJoin, joinGroup, readGroupVoices, useGroupPart, type GroupSessionState } from "./group-session";
import { settle, voiceStep, type VoiceStep } from "./call-voice";
import { isOnStage } from "./group-view";

/** The call going on in one conversation, for a member of it. */
export type CallInChat = {
  callId: string;
  people: number;
  names: (string | null)[];
  recorded: boolean;
  /** Not for somebody whom the host took out. */
  mayJoin: boolean;
  /** No place is free for this reader. Whoever is being called keeps one. */
  full: boolean;
};

/**
 * What was told since the page opened wins over what a list was read with: null
 * says that it is over. Nobody on it is a call that is about to end.
 */
export function callInChat(told: GroupProgress | null | undefined, read: ChatGroupCall | null | undefined): CallInChat | null {
  const now = told === undefined ? read : told;
  if (!now || !now.people) return null;
  const mine = read?.call_id === now.call_id ? read : null;
  return {
    callId: now.call_id, people: now.people, names: now.names, recorded: now.recording_enabled,
    mayJoin: mine?.may_join !== false && mine?.my_state !== "REMOVED",
    full: now.places_left < 1 && !(mine?.my_state && isOnStage({ state: mine.my_state })),
  };
}

export const useCallInChat = (groupId: string | null | undefined, read: ChatGroupCall | null | undefined): CallInChat | null =>
  callInChat(useGroupPart((s) => (groupId ? s.progress[groupId] : undefined)), read);

/** A conversation of colleagues that is not one to one: where a group call can be
 *  started. Not with a client or an auditor. */
export const holdsGroupCalls = (c: { kind?: ChannelKind | null }): boolean =>
  !c.kind || c.kind === "DEPARTMENT" || c.kind === "PROJECT" || c.kind === "DOSSIER";

/** This device is on a group call, or on its way in. */
export const groupIsHere = (s: Pick<GroupSessionState, "phase">): boolean => ["starting", "joining", "in_call"].includes(s.phase);
/** The conversation of the call I am on, going into, or being called to. */
export const groupOf = (s: Pick<GroupSessionState, "call" | "ring" | "targetGroup">): string | null =>
  s.call?.group_id ?? s.ring?.group_id ?? s.targetGroup;

/**
 * The way into the call of a conversation, wherever it is offered: its line, the
 * list of chats, the phone at the top. On another call, joining ends that one.
 */
export function useWayIn(groupId: string, call: CallInChat | null) {
  const callId = call?.callId ?? null;
  const { phase } = useCall();
  const onGroup = useGroupPart(groupIsHere);
  /** This device is on this very call, or going in. */
  const here = useGroupPart((s) => !!callId && groupIsHere(s) && (s.call?.call_id ?? s.target) === callId);
  const elsewhere = useGroupPart((s) => !!callId && s.elsewhere?.callId === callId);
  const going = useGroupPart((s) => !!callId && s.target === callId);
  /** It rings here: Answer is on the screen already. */
  const rings = useGroupPart((s) => !!callId && s.phase === "incoming" && s.ring?.call_id === callId);
  /** The server has said so, and the line may be two seconds behind. */
  const saidFull = useGroupPart((s) => !!callId && s.full === callId);
  const places = useCallCapabilities()?.group?.max_people ?? null;
  /** How many places it has, while none of them is free for me. */
  const full = call && places && !here && !rings && (saidFull || call.full) ? places : null;
  const may = !!call?.mayJoin && !here && !elsewhere && !full;
  const onAnother = !here && (onGroup || phase === "dialing" || phase === "outgoing" || phase === "connecting" || phase === "in_call");
  return {
    here,
    // On it on another device: the line under the title bar has the way back.
    may,
    /** For a button that says no more than "Join", or is a picture of a phone.
     *  It ends no call: only "End and Join", in the conversation, does. */
    plainly: may && !rings && !onAnother,
    full: call?.mayJoin && !elsewhere ? full : null,
    onAnother,
    going,
    rings,
    join: () => {
      if (callId) void (onAnother ? endAndJoin(callId, groupId) : joinGroup(callId, groupId));
    },
  };
}

/** Going in: nobody is heard yet, whatever the call's clock says. */
export const isEntering = (s: Pick<GroupSessionState, "phase" | "arrived">): boolean => s.phase !== "in_call" || !s.arrived;

/** The clock, or what it is waiting for. */
export function statusOf(s: Pick<GroupSessionState, "phase" | "arrived" | "elapsedS" | "call">): string {
  if (isEntering(s)) return tr("Connecting…");
  if (s.elapsedS !== null) return fmtClock(s.elapsedS);
  return s.call?.people.some((p) => p.state === "RINGING") ? tr("Calling…") : tr("Waiting for others to join…");
}

/**
 * What the surfaces of my own call say and offer about its recording. `recorded`
 * is null while nobody knows yet, and the tick that was just moved before the
 * server has answered. `choosing` is what RecordingChoice reads: until somebody
 * has come it is a tick, and from then on a button.
 */
export function recordingOf(g: Pick<GroupSessionState, "call" | "ring" | "recording">) {
  const { choice, wish, started, busy, problem, lost } = g.recording;
  const recorded = wish ?? g.call?.recording_enabled ?? g.ring?.recording_enabled ?? null;
  const phase = g.call?.status === "RINGING" ? "outgoing" as const : "in_call" as const;
  return {
    recorded, started, lost,
    /** The words, unless the tick is there to say it. */
    said: recorded !== null && showsRecordingNotice(phase, choice) ? recorded : null,
    choosing: { phase, choice: choice && !!g.call, recorded: recorded === true, busy, problem },
  };
}

/** The one line under a surface that has room for one: what was just refused or
 *  has just happened, the last minutes, or what goes on for longer. */
export function noteOf(s: Pick<GroupSessionState, "problem" | "notice" | "minutesLeft" | "held">): string | null {
  if (s.problem ?? s.notice) return s.problem ?? s.notice;
  if (s.minutesLeft) return s.minutesLeft === 1 ? tr("1 minute left") : tr("5 minutes left");
  return s.held ? tr("The host has locked the microphones.") : null;
}

const EVERY_MS = 200;
const NOBODY: Record<string, VoiceStep | undefined> = {};

/** Who is speaking, for the movement around each photo (call-voice.ts). */
export function useGroupVoices(live: boolean): Record<string, VoiceStep | undefined> {
  const [voices, setVoices] = React.useState(NOBODY);
  React.useEffect(() => {
    if (!live) return;
    let on = true;
    let reading = false;
    const timer = setInterval(() => {
      if (reading || document.visibilityState === "hidden") return;
      reading = true;
      void readGroupVoices().then((levels) => {
        reading = false;
        if (on) setVoices((was) => nextVoices(was, levels));
      });
    }, EVERY_MS);
    return () => {
      on = false;
      clearInterval(timer);
      setVoices(NOBODY);
    };
  }, [live]);
  return live ? voices : NOBODY;
}

/** The same object while nobody's step changed, so nothing is drawn again. */
export function nextVoices(was: Record<string, VoiceStep | undefined>, levels: Record<string, number>): Record<string, VoiceStep | undefined> {
  const now: Record<string, VoiceStep> = {};
  let same = true;
  for (const id of new Set([...Object.keys(was), ...Object.keys(levels)])) {
    const before = was[id] ?? 0;
    const step = settle(before, voiceStep(levels[id] ?? 0));
    if (step) now[id] = step;
    if (step !== before) same = false;
  }
  return same ? was : now;
}
