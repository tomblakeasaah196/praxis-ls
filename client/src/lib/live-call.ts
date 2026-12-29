/**
 * The call this browser is on, for the parts of the app that know nothing about
 * calls: signing out, switching account, whatever reloads the page.
 *
 * The call session registers itself here (features/comms/call/call-session.ts),
 * so none of them imports it.
 *
 * SIGNING OUT CONCERNS EVERY TAB. They share one session, so a sign-out in one
 * ends all of them, and the call may be in another. The tabs ask each other over
 * a BroadcastChannel: "is anybody on a call?", then "end it", and the tab that
 * holds it answers when the last piece of its recording has gone up. A browser
 * without the channel still ends its own call here, and another tab's when that
 * tab notices the sign-out (comms-live.tsx).
 */
type Here = {
  /** Is this tab on a call, from the dial or the answer to its end? */
  on: () => boolean;
  /** End it, and settle once its recording is up, within a limit of its own. */
  end: () => Promise<void>;
};
type Word = { ask: string } | { yes: string } | { end: string } | { ended: string };

/** Another tab answers at once, in view or not, or there is none. */
const ASK_MS = 250;
/** A little longer than the holder gives its recording (SETTLE_MS). */
const END_MS = 13_000;

let here: Here | null = null;
let line: BroadcastChannel | null = null;
const waiting = new Map<string, () => void>();

function open(): BroadcastChannel | null {
  if (line || typeof BroadcastChannel === "undefined") return line;
  line = new BroadcastChannel("praxis.live-call");
  line.onmessage = (e: MessageEvent<Word>) => {
    const word = e.data;
    if ("yes" in word) return waiting.get(`yes:${word.yes}`)?.();
    if ("ended" in word) return waiting.get(`ended:${word.ended}`)?.();
    if (!here?.on()) return;
    if ("ask" in word) line?.postMessage({ yes: word.ask });
    else void here.end().finally(() => line?.postMessage({ ended: word.end }));
  };
  return line;
}

/** Say `word` to the other tabs; true when one answers it within `ms`. */
function answered(word: "ask" | "end", ms: number): Promise<boolean> {
  const channel = open();
  if (!channel) return Promise.resolve(false);
  const id = `${Date.now()}-${Math.random()}`;
  const key = `${word === "ask" ? "yes" : "ended"}:${id}`;
  return new Promise((resolve) => {
    const done = (yes: boolean) => {
      clearTimeout(timer);
      waiting.delete(key);
      resolve(yes);
    };
    const timer = setTimeout(() => done(false), ms);
    waiting.set(key, () => done(true));
    channel.postMessage({ [word]: id });
  });
}

export function registerLiveCall(call: Here): void {
  here = call;
  open();
}

export const onCallHere = (): boolean => here?.on() ?? false;

export async function endCallHere(): Promise<void> {
  if (onCallHere()) await here?.end();
}

/** Is this person on a call in any tab of this browser? */
export async function onCallInAnyTab(): Promise<boolean> {
  return onCallHere() || answered("ask", ASK_MS);
}

/** End it, wherever it is, and wait for its recording. */
export async function endCallInAnyTab(): Promise<void> {
  if (onCallHere()) return endCallHere();
  if (await answered("ask", ASK_MS)) await answered("end", END_MS);
}
