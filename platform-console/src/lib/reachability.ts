/**
 * Is the main server answering? One answer for the whole console.
 *
 * Every API call reports here (lib/api.ts): an answer of any kind is "yes", no
 * answer at all is "no". The frame reads it to show one line across every
 * screen while the main server is down, instead of each screen failing on its
 * own with a message about fetching.
 */
import { useSyncExternalStore } from "react";

let reachable = true;
const listeners = new Set<() => void>();

export function reportReachable(ok: boolean) {
  if (ok === reachable) return;
  reachable = ok;
  listeners.forEach((l) => l());
}

export function mainReachable(): boolean {
  return reachable;
}

export function useMainReachable(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => reachable,
  );
}
