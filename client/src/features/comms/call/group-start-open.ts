/** Which conversation the start panel (group-start.tsx) is open for, if any. */
import * as React from "react";

export type Asked = { groupId: string; name: string | null };
let asked: Asked | null = null;
const subs = new Set<() => void>();
const set = (next: Asked | null) => {
  asked = next;
  subs.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => void subs.delete(fn);
};
const read = () => asked;

/** Open the panel for this conversation. */
export const openGroupStart = (groupId: string, name: string | null = null): void => set({ groupId, name });
export const closeGroupStart = (): void => set(null);
export const useGroupStart = (): Asked | null => React.useSyncExternalStore(subscribe, read, read);
