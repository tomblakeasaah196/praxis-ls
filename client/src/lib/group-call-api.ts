/**
 * Group calls: what the server says about one, and what this page asks of it
 * (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.8, §3.9).
 *
 * The sound of a group goes through the call server and never through here. A
 * state is always the whole call, with a counter (`rev`): the newest one wins,
 * whether an event or an answer brought it.
 *
 * `key`: Praxis may be locked, which ends the session while the call goes on.
 * The calls that keep a person on theirs, or let them go, work by the key of
 * that one call (`/held-call`), as with two people.
 */
import { tenant } from "./api-client";
import type { AddToGroupCall, GroupCallHost, JoinGroupCall, LeaveGroupCall, LockGroupCall, ShowOnGroupCall, StartGroupCall } from "./group-call-contract";
import {
  CALL_APP, HELD, byKey, type CallStatus, type CallSummaryStatus, type CallTranscriptState, type IceConfig,
} from "./smartcomm-api";

/** What became of one person on a call (guide §3.5). */
export type GroupPersonState =
  | "WAITING" | "RINGING" | "BUSY" | "DND" | "JOINED" | "LEFT" | "DECLINED" | "MISSED" | "REMOVED";

export type GroupPerson = {
  user_id: string;
  /** Left out while Praxis is locked: a locked screen names nobody. */
  name?: string | null;
  avatar_ref?: string | null;
  /** Their number on this call, never given to somebody else. */
  seat: number;
  state: GroupPersonState;
  /** Their page has said from inside the room that it is there. */
  in_room: boolean;
  /** False: their page is too old to draw a screen that is shown. */
  sees_screen?: boolean;
  invited_by?: string | null;
  ring_ends_at?: string | null;
};

export type GroupEndReason =
  | "cancelled" | "no_answer" | "max_duration" | "ended_by_host" | "everyone_left" | "call_server";

/** The whole of a group call, as everybody on it reads it. */
export type GroupCallState = {
  call_id: string;
  kind: "GROUP";
  /** The highest one is the newest: an older state changes nothing. */
  rev: number;
  status: CallStatus;
  end_reason?: string | null;
  /** The conversation it was started from; null for one that grew from a call of two. */
  group_id: string | null;
  channel_name?: string | null;
  from_call_id?: string | null;
  caller_id: string;
  host_id: string | null;
  next_host_id?: string | null;
  presenter_id?: string | null;
  mics_locked: boolean;
  started_at: string;
  connected_at?: string | null;
  /** 30 minutes after the second person came in. */
  ends_at?: string | null;
  ended_at?: string | null;
  duration_seconds?: number | null;
  recording_enabled: boolean;
  recording_on_at?: string | null;
  max_people: number;
  people: GroupPerson[];
  /** The server's clock when it said so. */
  server_now: string;
};

/** The same, as a read gives it: with this reader's own place in it. */
export type GroupCallView = GroupCallState & {
  my_state?: GroupPersonState | null;
  may_join?: boolean;
  /** Its transcript and summary: not for who never came in, or was taken out. */
  may_read?: boolean;
  transcription_state?: CallTranscriptState | null;
  draft_status?: CallSummaryStatus | null;
  summary_update_available?: boolean;
};

/** Somebody who was asked for and is not being rung, and why. */
export type NotRung = { user_id: string; name: string | null; why: "dnd" | "busy" | "too_many" | "inactive" };
export type GroupCallAnswer = GroupCallState & { not_rung?: NotRung[] };

/** What a page needs to be on the call. A page that was refreshed needs nothing else. */
export type GroupEntry = GroupCallAnswer & {
  seat: number;
  /** This coming in. Whatever is said for an older one is late. */
  stay: number;
  pass: string;
  url: string;
  relay: IceConfig;
  call_key?: string | null;
  noise_suppression?: boolean;
  /** Whether it is recorded is this person's to choose: they started it, and the
   *  company records. */
  recording_available?: boolean;
};

/** How the call and my place on it stand: numbers and states, no names. */
export type GroupStanding = {
  call_id: string;
  kind: "GROUP";
  status: CallStatus;
  end_reason?: string | null;
  rev: number;
  my_state: GroupPersonState;
  stay: number | null;
  connected_at?: string | null;
  ends_at?: string | null;
  ended_at?: string | null;
  duration_seconds?: number | null;
  recording_enabled?: boolean;
  recording_on_at?: string | null;
  server_now: string;
  /** From `/alive`: is this page's own place still the one that counts? */
  here?: boolean;
};

/** A group that rings me: the event, and a row of `/calls/ringing`. */
export type GroupRing = {
  call_id: string;
  group_id: string | null;
  channel_name?: string | null;
  from: { user_id: string; name: string | null };
  /** The others: on it, or being called. */
  people: number;
  recording_enabled?: boolean;
  ring_timeout_s: number;
  ring_seconds_left?: number;
};

/** One line for the people on a call. */
export type GroupNoticeWhat = "added" | "removed" | "muted" | "muted_all" | "locked" | "unlocked" | "host" | "show_stopped";
export type GroupNotice = {
  call_id: string;
  what: GroupNoticeWhat;
  by?: { user_id: string; name: string | null } | null;
  who?: { user_id: string; name: string | null } | null;
  at: number;
};

/** The call going on in a conversation, for those who are not on it. */
export type GroupProgress = {
  call_id: string;
  group_id: string;
  live: boolean;
  status: CallStatus;
  recording_enabled: boolean;
  started_at: string;
  people: number;
  /** Whoever is being called keeps a place, and is not among `people`. */
  places_left: number;
  names: (string | null)[];
};

/** The same in the list of conversations, with this reader's own place in it. */
export type ChatGroupCall = Omit<GroupProgress, "group_id" | "live"> & {
  my_state?: GroupPersonState | null;
  may_join?: boolean;
};

export type GroupEnded = {
  call_id: string;
  rev: number;
  group_id: string | null;
  from_call_id?: string | null;
  status: CallStatus;
  reason: string | null;
  duration_seconds?: number | null;
  ended_at?: string | null;
};

const CALLS = "/smartcomm/calls";
const say = <T,>(path: string, body: unknown = {}) => tenant<T>(path, { method: "POST", body });
/** One of the five things a locked page can still say, by the call's own key. */
const byEither = <T,>(id: string, what: string, body: unknown, key?: string | null, more: { keepalive?: boolean } = {}) =>
  tenant<T>(key ? `${HELD}/${what}` : `${CALLS}/${id}/${what}`, {
    method: "POST", body, ...more, ...(key ? byKey(key) : {}),
  });

/** `record`: what whoever starts it chose; the server's own rule when not said. */
export const startGroupCall = (groupId: string, ring: string[], record?: boolean) =>
  say<GroupEntry>(`${CALLS}/group`, {
    app: CALL_APP, group_id: groupId, ring, ...(record === undefined ? {} : { record }),
  } satisfies StartGroupCall);
/** Answer, join by the line, or come back: with `stay` when it is the same page. */
/** `showing`: this page still has the picture it was showing. */
export const joinGroupCall = (id: string, stay?: number | null, key?: string | null, showing = false) =>
  byEither<GroupEntry>(id, "join", {
    app: CALL_APP, ...(stay ? { stay } : {}), ...(showing ? { showing } : {}),
  } satisfies JoinGroupCall, key);
/** End and Join: the call this person is on ends with the coming in. Refused, it
 *  goes on as if nothing had been asked. */
export const endAndJoinGroupCall = (id: string) =>
  say<GroupEntry>(`${CALLS}/${id}/join`, { app: CALL_APP, leave_current: true } satisfies JoinGroupCall);
/** `closing`: only the page closes, and it may be opening again. */
export const leaveGroupCall = (id: string, opts: { stay?: number | null; closing?: boolean } = {}, key?: string | null) =>
  byEither<GroupStanding>(id, "leave", {
    ...(opts.stay ? { stay: opts.stay } : {}), ...(opts.closing ? { closing: true } : {}),
  } satisfies LeaveGroupCall, key, { keepalive: true });
export const groupCallAlive = (id: string, stay: number | null, key?: string | null) =>
  byEither<GroupStanding>(id, "alive", { app: CALL_APP, ...(stay ? { stay } : {}) }, key);
/* No to a ring is the same word as for a call of two (call-end-outbox.ts). */

/** On a call of two people this makes a group of it (§3.7). */
export const addToGroupCall = (id: string, userIds: string[]) =>
  say<GroupCallAnswer>(`${CALLS}/${id}/people`, { app: CALL_APP, user_ids: userIds } satisfies AddToGroupCall);
export const removeFromGroupCall = (id: string, userId: string) =>
  tenant<GroupCallAnswer>(`${CALLS}/${id}/people/${userId}`, { method: "DELETE" });
export const muteOnGroupCall = (id: string, userId: string) =>
  say<{ call_id: string; muted: string[] }>(`${CALLS}/${id}/people/${userId}/mute`);
export const muteAllOnGroupCall = (id: string) => say<{ call_id: string; muted: string[] }>(`${CALLS}/${id}/mute-all`);
export const lockGroupCall = (id: string, locked: boolean) => say<GroupCallAnswer>(`${CALLS}/${id}/lock`, { locked } satisfies LockGroupCall);
export const setGroupCallHost = (id: string, userId: string) => say<GroupCallAnswer>(`${CALLS}/${id}/host`, { user_id: userId } satisfies GroupCallHost);
export const endGroupCall = (id: string) => say<GroupCallAnswer>(`${CALLS}/${id}/end`);
/** Show a screen, stop, or stop somebody else's as the host. */
export const showGroupCall = (id: string, body: ShowOnGroupCall, key?: string | null) => byEither<GroupCallAnswer>(id, "show", body, key);

/** Who shares a screen in a call of two; the highest `people_rev` is the newest. */
export type ScreenState = { call_id: string; presenter_id: string | null; people_rev: number };
/** With it the way in to the room of the picture, which is there only while one is
 *  shared: their voices have their own way (`screen-room.ts`). */
export type ScreenEntry = ScreenState & Pick<GroupEntry, "url" | "pass" | "relay">;
export const showOnCall = (id: string, on: boolean, key?: string | null) =>
  byEither<ScreenState & Partial<ScreenEntry>>(id, "show", { on } satisfies ShowOnGroupCall, key);
export const screenOfCall = (id: string, key?: string | null) => byEither<ScreenEntry>(id, "screen", {}, key);
