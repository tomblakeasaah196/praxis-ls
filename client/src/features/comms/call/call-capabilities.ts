/**
 * What the calls UI may offer this person, and how the company's call screen
 * looks (calls audit PR-6: F10; owner, 26/12/2026).
 *
 * Read once per session and shared: the phone icon, the Comms hub's "Call
 * audio" tab and the call screens all ask the same question, and a small
 * external store keeps them from each fetching it. A failed first read answers
 * "not available", so nothing is offered into a 403.
 */
import * as React from "react";
import { fetchCallCapabilities, type CallCapabilities, type CallScreen } from "@/lib/smartcomm-api";
import { warmUpCalls } from "./call-warmup";

const NONE: CallCapabilities = { calls: false, can_dial: false, recording: false, settings_admin: false, group: null };
export const DEFAULT_CALL_SCREEN: CallScreen = "route";

let value: CallCapabilities | null = null;
let pending: Promise<void> | null = null;
/** Moves on at logout, so an answer for the last person is not kept for the next. */
let session = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((fn) => fn());
function subscribe(fn: () => void) {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

function read() {
  if (pending) return;
  const asked = session;
  pending = fetchCallCapabilities()
    .then((v) => {
      if (asked !== session) return;
      value = v;
      if (v.calls) void warmUpCalls();
    })
    .catch(() => {
      /* @silent:parse — "not available" is the safe answer to a first read; a
         later one that fails keeps what is already known. */
      if (asked === session) value = value ?? NONE;
    })
    .finally(() => {
      if (asked !== session) return;
      pending = null;
      emit();
    });
}

/** Null while loading; then what this person may do with calls. */
export function useCallCapabilities(): CallCapabilities | null {
  const now = React.useSyncExternalStore(subscribe, () => value, () => value);
  React.useEffect(() => {
    if (!value) read();
  }, []);
  return now;
}

/**
 * Ask again. The app is left open for days, so the shell does this each time
 * its socket connects: a design an administrator changed this morning is the
 * one the next call has.
 */
export function refreshCallCapabilities(): void {
  read();
}

/** The company's call screen. It asks nothing itself: the shell has. */
export function useCallScreen(): CallScreen {
  const now = React.useSyncExternalStore(subscribe, () => value, () => value);
  return now?.call_screen ?? DEFAULT_CALL_SCREEN;
}

/** The administrator who just changed it sees it on their own next call. */
export function noteCallScreen(design: CallScreen): void {
  if (!value) return;
  value = { ...value, call_screen: design };
  emit();
}

/** Logout, a tenant switch, and tests. */
export function resetCallCapabilities(): void {
  session += 1;
  value = null;
  pending = null;
  emit();
}
