/**
 * Ending a call, said until the server has heard it (field note FN-5).
 *
 * End Call, a decline and a lost connection were each reported once. A request
 * that failed (the network that lost the call is the network it was sent on)
 * left the server believing the call was on: the other person saw it, and the
 * next call was refused with "You are already on a call".
 *
 * What was not heard is kept, across a reload, and said again until the server
 * answers. Any answer will do: a 404 or a 409 says the call is already over. A
 * closing page leaves its word here too, in case its last request is lost.
 *
 * A GROUP GOES ON without the person who leaves it, so its word is `leave`, with
 * the number of the coming in it is about: said late, after they came back, it
 * must not take them out again.
 */
import {
  declineCall, hangupCall, reportCallFailure, type Call, type CallFailure,
} from "@/lib/smartcomm-api";
import { leaveGroupCall, type GroupStanding } from "@/lib/group-call-api";
import { reportFailure } from "@/lib/fault-capture";
import { KEEP_GROUP_MS, KEEP_MS } from "./call-memory";

export type CallEnd = {
  callId: string;
  what: "hangup" | "decline" | "fail" | "leave";
  failure?: CallFailure;
  /** Leaving a group: which coming in it is about. */
  stay?: number | null;
  /** The call's own key: it works on a locked page. Null before the answer. */
  key: string | null;
};
type Kept = CallEnd & { at: number; userId: string | null; told?: boolean };

const KEY = "praxis.calls.ending";
const RETRY_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000];

const me = (): string | null => {
  try {
    return (JSON.parse(localStorage.getItem("praxis.user") || "null") as { user_id?: string } | null)?.user_id ?? null;
  } catch {
    /* @silent:storage — nobody remembered on this device. */
    return null;
  }
};

function stored(): Record<string, Kept> {
  try {
    return (JSON.parse(localStorage.getItem(KEY) || "{}") as Record<string, Kept>) || {};
  } catch {
    /* @silent:storage — unreadable or refused: this page's own list is left. */
    return {};
  }
}
function store(change: (all: Record<string, Kept>) => void): void {
  const all = stored();
  change(all);
  try {
    if (Object.keys(all).length) localStorage.setItem(KEY, JSON.stringify(all));
    else localStorage.removeItem(KEY);
  } catch {
    /* @silent:storage — kept in memory; it is said from this page, it just
       cannot survive a reload. */
  }
}

/** What this page still has to say, by call. Starts with what an earlier page left. */
let waiting: Map<string, Kept> | null = null;
const list = (): Map<string, Kept> => (waiting ??= new Map(Object.entries(stored())));

const drop = (callId: string) => {
  list().delete(callId);
  store((all) => delete all[callId]);
};

/** Has the server answered? A refusal is an answer; silence, a fault on its
 *  side and "not now" are not, and nor is a sign-in that has lapsed. */
function answered(err: unknown, end: CallEnd): boolean {
  const status = Number((err as { status?: unknown } | null)?.status ?? 0);
  if (status === 401) return end.key !== null;
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

/** A "no" is the same for a call of two and for a group. */
const say = (end: CallEnd): Promise<Call | GroupStanding> => {
  if (end.what === "leave") return leaveGroupCall(end.callId, { stay: end.stay }, end.key);
  if (end.what === "decline") return declineCall(end.callId);
  if (end.what === "fail") return reportCallFailure(end.callId, end.failure, end.key);
  return hangupCall(end.callId, end.key);
};

/** One attempt. The row when the server gave one; null when it did not. */
async function attempt(end: Kept): Promise<Call | GroupStanding | null> {
  if (Date.now() - end.at > (end.what === "leave" ? KEEP_GROUP_MS : KEEP_MS)) {
    drop(end.callId);
    return null;
  }
  // Without the call's key it goes as the person signed in, who must be the
  // one who was on that call.
  if (!end.key && end.userId !== me()) return null;
  try {
    const row = await say(end);
    drop(end.callId);
    return row;
  } catch (err) {
    // A refusal is left out by the reporter; a fault of ours is told once.
    if (!end.told) reportFailure(err, { where: "call end", kind: "call" });
    end.told = true;
    if (answered(err, end)) drop(end.callId);
    return null;
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
let tries = 0;
function again(): void {
  clearTimeout(timer);
  timer = undefined;
  if (!list().size) {
    tries = 0;
    return;
  }
  const wait = RETRY_MS[Math.min(tries, RETRY_MS.length - 1)];
  tries += 1;
  timer = setTimeout(() => void flushCallEnds(), wait);
}

/** Say everything that is still waiting, now. */
export async function flushCallEnds(): Promise<void> {
  if (!list().size) return;
  await Promise.all([...list().values()].map(attempt));
  again();
}

/** Keep the word without sending it: a page that is closing. */
export function keepCallEnd(end: CallEnd): void {
  const kept: Kept = { ...end, at: Date.now(), userId: me() };
  list().set(end.callId, kept);
  store((all) => {
    all[end.callId] = kept;
  });
}

/**
 * End it: kept first, then said at once. Resolves with the call's row when the
 * server answered with one, and with null otherwise; it goes on being said.
 */
export async function endOnServer(end: CallEnd): Promise<Call | null> {
  keepCallEnd(end);
  const row = await attempt(list().get(end.callId)!);
  again();
  // How a group stands is no row of a call of two, and nobody asks for it here.
  return end.what === "leave" ? null : (row as Call | null);
}

/** Is this call's end still on its way? The server may still call it live. */
export const isEnding = (callId: string): boolean => list().has(callId);
/** Is any? A new call would be refused as "already on a call" until it lands. */
export const anyEnding = (): boolean => list().size > 0;

if (typeof window !== "undefined") {
  window.addEventListener("online", () => void flushCallEnds());
}
