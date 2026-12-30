/**
 * The calls this device is on, kept where a refresh or a crash cannot reach them
 * (owner, 29/12/2026, points 15 and 16).
 *
 * A page that goes away no longer ends its call: a browser cannot tell a
 * refresh from somebody closing the tab. So the call is remembered here, with
 * its key and how far its recording had come, and the page that starts next
 * takes it up again. At most two: the one being spoken on, and one on hold.
 *
 * KEPT TWICE. localStorage answers at once, but the browser writes it down
 * seconds later: one that was killed in between has forgotten its call. So the
 * same is kept in IndexedDB (call-disk.ts), and a page that starts reads that
 * first (`memoryIsBack`).
 *
 * ONE TAB. Several tabs of one browser read the same memory. Whoever is on the
 * call holds a lock with its name, which the browser gives back by itself when
 * that page is gone, however it went.
 */
import type { CallRecordSide } from "@/lib/smartcomm-api";
import { diskNote, inTime } from "./call-disk";

/** Which of them this device is: one of two, or a seat in a group. */
export type HereSide = CallRecordSide | `p${number}`;

export type CallHere = {
  callId: string;
  side: HereSide;
  /** In a group: this coming in, which the server gave a number. */
  stay?: number;
  /** The call's own key: it works on a locked page. */
  key: string | null;
  peerName: string | null;
  /** The highest part of its recording that has something in it; 0 for none. */
  part: number;
  /** Muted by its person. Coming back, nobody is heard who had muted. */
  muted: boolean;
  /** Is it recorded, as its person last read it here (G0)? */
  recorded?: boolean;
  /** The page that is on it. */
  page: string;
  userId: string | null;
  /** When this was last brought up to date. */
  at: number;
};
type Calls = Record<string, CallHere>;
/** On the disk, a call that was let go: nothing of it but that. */
type LetGo = { callId: string; page: null; at: number };

const KEY = "praxis.calls.here";
const onDisk = diskNote<Record<string, CallHere | LetGo>>(KEY);
/** Longer than any call: the server's own limit has ended it by then. A group
 *  may ring for ten minutes and then lasts thirty, and its last word may wait. */
export const KEEP_MS = 40 * 60_000;
export const KEEP_GROUP_MS = 55 * 60_000;
const keptFor = (side: HereSide): number => (side.startsWith("p") ? KEEP_GROUP_MS : KEEP_MS);
/** How long to wait for a page that is just going away to give the call up. */
const LOCK_WAIT_MS = 1_500;

/** This page, for the others to know it by. New with every load. */
export const THIS_PAGE: string =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** This page's own, where the browser keeps nothing. */
let unkept: Calls = {};

function read(): Calls {
  try {
    return { ...(JSON.parse(localStorage.getItem(KEY) || "{}") as Calls), ...unkept };
  } catch {
    /* @silent:storage — unreadable or refused: this page's own is left. */
    return { ...unkept };
  }
}
function write(all: Calls, gone?: string): void {
  // That it was let go is kept as well: the other copy may still have it.
  void onDisk.write(gone ? { ...all, [gone]: { callId: gone, page: null, at: Date.now() } } : all);
  try {
    if (Object.keys(all).length) localStorage.setItem(KEY, JSON.stringify(all));
    else localStorage.removeItem(KEY);
    unkept = {};
  } catch {
    /* @silent:storage — a private window: the call goes on, it just cannot come
       back to this page after a refresh. */
    unkept = all;
  }
}

let start: Promise<void> | null = null;
/** What the page before this one knew, down to its last word. Once per page,
 *  before anything is asked of the memory. */
export const memoryIsBack = (): Promise<void> => (start ??= inTime(onDisk.read(), null).then((disk) => {
  const all = read();
  const newer = Object.values(disk ?? {}).filter((call) => call.at > (all[call.callId]?.at ?? 0));
  for (const call of newer) {
    if (call.page !== null) all[call.callId] = call;
    else delete all[call.callId];
  }
  if (newer.length) write(all);
}));

/** Remember it, or bring what is remembered up to date. */
export function rememberCall(call: Omit<CallHere, "at" | "page">): void {
  write({ ...read(), [call.callId]: { ...call, page: THIS_PAGE, at: Date.now() } });
}

function change(callId: string, what: Partial<CallHere>): void {
  const all = read();
  if (all[callId]?.page === THIS_PAGE) write({ ...all, [callId]: { ...all[callId], ...what, at: Date.now() } });
}
/** There is something in part `part` of its recording. */
export const rememberPart = (callId: string, part: number): void => change(callId, { part });
export const rememberMuted = (callId: string, muted: boolean): void => change(callId, { muted });
export const rememberRecorded = (callId: string, recorded: boolean): void => change(callId, { recorded });

/** What this browser remembers of a call, for the person signed in. */
export function recallCall(callId: string, userId: string | null): CallHere | null {
  const kept = read()[callId];
  if (!kept || Date.now() - kept.at > keptFor(kept.side) || (userId && kept.userId && kept.userId !== userId)) return null;
  return kept;
}

export const rememberedCalls = (): CallHere[] => Object.values(read());

/** It is over, or it moved away. Not if another page here has taken it up. */
export function forgetCall(callId: string, page: string = THIS_PAGE): void {
  const all = read();
  if (!all[callId] || all[callId].page !== page) return;
  delete all[callId];
  write(all, callId);
}

const lockName = (callId: string) => `praxis.call.${callId}`;
const given = new Map<string, () => void>();
/** Asked for and not given yet: a page may let go of a call before that. */
const asking = new Map<string, AbortController>();

/**
 * Be the page that is on this call. False when another page of this browser is,
 * and goes on being. True where the browser has no locks: then the memory's own
 * last writer is the only guide there is.
 */
export function takeCall(callId: string, waitMs = LOCK_WAIT_MS): Promise<boolean> {
  if (given.has(callId)) return Promise.resolve(true);
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return Promise.resolve(true);
  asking.get(callId)?.abort();
  const patience = new AbortController();
  asking.set(callId, patience);
  const done = () => void (asking.get(callId) === patience && asking.delete(callId));
  const timer = setTimeout(() => patience.abort(), waitMs);
  return new Promise((resolve) => {
    locks.request(lockName(callId), { signal: patience.signal }, () => {
      clearTimeout(timer);
      done();
      return new Promise<void>((release) => {
        given.set(callId, release);
        resolve(true);
      });
    }).catch(() => {
      /* @silent:teardown — not given within the wait: another page has it. */
      done();
      resolve(false);
    });
  });
}

export function releaseCall(callId: string): void {
  asking.get(callId)?.abort();
  given.get(callId)?.();
  given.delete(callId);
}

/** Is THIS page on it? */
export const isTaken = (callId: string): boolean => given.has(callId);

/** One page of this browser after the other. */
export async function oneTabAtATime(name: string, what: () => Promise<void>): Promise<void> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  await (locks ? locks.request(name, what) : what());
}

/** Is a page of this browser on this call right now? Null when it cannot be known. */
export async function callIsHeld(callId: string): Promise<boolean | null> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks?.query) return null;
  try {
    const { held = [] } = await locks.query();
    return held.some((lock) => lock.name === lockName(callId));
  } catch {
    /* @silent:parse — the browser would not say. */
    return null;
  }
}
