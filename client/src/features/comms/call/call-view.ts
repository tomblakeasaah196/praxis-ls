/**
 * How the live call is shown (calls audit PR-6; O4, F4), shared by the app
 * shell (comms-live) and the call's own conversation (thread-call-strip).
 *
 *   auto  outside the call's conversation, the full call screen; inside it,
 *         the thread's live strip alone
 *   full  the full call screen, wherever the person is (they opened it)
 *   bar   minimised: the docked bar outside the conversation, the strip in it
 *
 * One small store rather than props, because the two surfaces live in
 * different trees and must agree: the strip steps aside while the full
 * screen is open, so there is never a second End call button on screen.
 *
 * And there is never NONE (owner, 29/12/2026): while this device holds a call,
 * one of them is on screen. So the strip says itself that it is there. The
 * shell used to conclude it from the address, and an address says which
 * conversation is asked for, not that it has been drawn: still loading, or
 * refused, it left a call on with nothing to end it by.
 */
import * as React from "react";

export type CallView = "auto" | "full" | "bar";

let view: CallView = "auto";
const subs = new Set<() => void>();

function subscribe(fn: () => void) {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function setCallView(next: CallView) {
  if (next === view) return;
  view = next;
  subs.forEach((fn) => fn());
}

/** Conversations whose strip is on screen, in the page or in the drawer. */
const strips = new Map<string, number>();

/** The strip of `groupId` is on screen, until the returned function is called. */
export function stripOnScreen(groupId: string): () => void {
  strips.set(groupId, (strips.get(groupId) ?? 0) + 1);
  subs.forEach((fn) => fn());
  return () => {
    const left = (strips.get(groupId) ?? 1) - 1;
    if (left > 0) strips.set(groupId, left);
    else strips.delete(groupId);
    subs.forEach((fn) => fn());
  };
}

export function useStripOnScreen(groupId: string | null | undefined): boolean {
  const read = () => !!groupId && strips.has(groupId);
  return React.useSyncExternalStore(subscribe, read, read);
}

export const viewNow = (): CallView => view;

export function useCallView(): CallView {
  return React.useSyncExternalStore(subscribe, () => view, () => view);
}
