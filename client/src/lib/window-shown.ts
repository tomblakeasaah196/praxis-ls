/**
 * A window is being shown in a call, from this tab or another one of this
 * browser. The messages that pop up are held back meanwhile (use-notification-
 * popups.ts): the window may have Praxis in it, and a colleague's message is not
 * for the people on the call. They wait in the bell.
 *
 * Told by a lock and not by a word alone: a tab that crashes lets go of its lock,
 * so no tab stays silent for ever.
 */
const NAME = "praxis.window-shown";

let shown = false;
let line: BroadcastChannel | null = null;

const locks = () => (typeof navigator === "undefined" ? undefined : navigator.locks);
const open = () => (line ??= typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(NAME));

function untilItEnds(): void {
  if (shown || !locks()) return;
  shown = true;
  const over = () => {
    shown = false;
  };
  void locks()!.request(NAME, { mode: "shared" }, over).catch(over);
}

/** Hold them back from now on, everywhere. Call what it returns to let go. */
export function showingAWindow(): () => void {
  let end = () => {};
  const until = new Promise<void>((done) => {
    end = done;
  });
  if (!locks()) return end;
  void locks()!.request(NAME, () => {
    open()?.postMessage("shown");
    untilItEnds();
    return until;
  }).catch(() => {
    /* @silent:teardown — the page is going, and its showing with it. */
  });
  return () => end();
}

export const aWindowIsShown = (): boolean => shown;

/** Listen, from the first page of the app on. */
export function listenForShownWindows(): void {
  const channel = open();
  if (!channel) return;
  channel.onmessage = untilItEnds;
  void locks()?.query().then((now) => now.held?.some((l) => l.name === NAME) && untilItEnds(), () => {
    /* @silent:parse — not told now: the next one that starts says so. */
  });
}
