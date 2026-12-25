import type { CleanUpCheck } from "@/lib/smartcomm-api";

export type WaitingCleanUp = {
  /** What is in the box: the corrected message, and what is made of it since. */
  text: string;
  /** What the person had typed. */
  original: string;
  check: CleanUpCheck[];
};

/**
 * Per conversation (or per message being edited), outside the composer like the
 * writes above it: the drawer shrinks, a page is opened, and the note must be
 * there on return, because the message still has not gone.
 */
const waiting = new Map<string, WaitingCleanUp>();
export const waitingCleanUps = {
  get: (key: string) => waiting.get(key) ?? null,
  set: (key: string, value: WaitingCleanUp) => void waiting.set(key, value),
  drop: (key: string) => waiting.delete(key),
  /** Only if `text` is the message that was left here: a draft saved elsewhere
   *  since, or by somebody else on this computer, is not it. */
  keepIf(key: string, text: string) {
    if (waiting.get(key)?.text.trim() !== text.trim()) waiting.delete(key);
  },
};
