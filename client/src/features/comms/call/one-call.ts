/**
 * One call at a time on this device, whichever of the two stores holds it
 * (guide §3.10): a call of two (call-session.ts) or a group (group-session.ts).
 *
 * What exists once on the device belongs here and not to either of them: the
 * phone's screen that stays on, the caller's ringing tone, and the answer to
 * "is anybody on a call?". While a call of two becomes a group both have one,
 * and the end of the first must not let the screen go dark under the second.
 */
import { registerLiveCall } from "@/lib/live-call";
import type { GroupCallView } from "@/lib/group-call-api";
import type { RingingGroup } from "@/lib/smartcomm-api";
import { syncCallAwake } from "./call-awake";
import type { CallEngine } from "./call-engine";
import type { Phase } from "./call-session";
import { syncRingback } from "./ringback";

type Kind = "direct" | "group";
type Half = {
  /** Is this device on a call of this kind, from the tap to its end? */
  on: () => boolean;
  /** End it, and settle once nothing of it is left to be sent. */
  end: () => Promise<void>;
};
/** What the call of two asks of the group, which it does not import. */
export type GroupHalf = Half & {
  /** The live connection is there, at a sign-in or an unlock: listen on it. */
  wire: () => void;
  /** `/calls/current`: the group I am on, that calls me, or that my call of two
   *  is becoming. `first`: the first answer this page has had. */
  current: (theirs: GroupCallView | null, how: { first: boolean; growing: boolean }) => Promise<void>;
  /** The groups that ring for me right now. */
  ringing: (rows: RingingGroup[]) => void;
  /** A link or a notification about call `callId`. True when it was a group. */
  intent: (row: GroupCallView, action: "accept" | "decline" | null) => Promise<void>;
  /** The phone's notification about a ring was taken back. */
  ringIsOver: (callId: string, outcome?: string) => void;
  /** The call of two is over. True when this device is in the group that grew
   *  from it, or on its way in: then its engine is the group's to close. */
  takes: (callId: string, engine: CallEngine) => boolean;
  /** This person presses End Call on it: they leave that group as well. */
  leavesWith: (callId: string) => void;
  /** The call of two moved on: it may be ready to become a group now. */
  directMoved: () => void;
  /** Mute was pressed on the call of two, whose voice the group sends as well. */
  directMuted: (muted: boolean) => void;
};

const halves: { direct?: Half; group?: GroupHalf } = {};
const NONE: Phase = "idle";
const phases: Record<Kind, Phase> = { direct: NONE, group: NONE };
/** Which of two phases the device as a whole is in. */
const HIGHER: readonly Phase[] = ["idle", "ended", "incoming", "dialing", "outgoing", "connecting", "in_call"];

export function registerDirect(half: Half): void {
  halves.direct = half;
}
export function registerGroup(half: GroupHalf): void {
  halves.group = half;
}

/** The group's half, once the app has it. */
export const theGroup = (): GroupHalf | null => halves.group ?? null;
export const groupIsOn = (): boolean => halves.group?.on() ?? false;
export const directIsOn = (): boolean => halves.direct?.on() ?? false;
/** End the call of two, and the one on hold beside it (End and Join). */
export const endDirect = async (): Promise<void> => halves.direct?.end();

/** One of the two moved on. Idempotent. */
export function phaseIs(kind: Kind, phase: Phase): void {
  const moved = phases[kind] !== phase;
  phases[kind] = phase;
  if (moved && kind === "direct") halves.group?.directMoved();
  const one = HIGHER.indexOf(phases.direct) >= HIGHER.indexOf(phases.group) ? phases.direct : phases.group;
  // CALL-04: the caller's ringback follows the phase, whatever moved it.
  syncRingback(one);
  // A phone's screen is held on for the whole call, locked or not (FN-6).
  syncCallAwake(one);
}

registerLiveCall({
  on: () => directIsOn() || groupIsOn(),
  end: async () => {
    await Promise.all([halves.group?.end(), halves.direct?.end()]);
  },
});
