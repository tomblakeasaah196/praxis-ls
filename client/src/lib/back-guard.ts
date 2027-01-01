/**
 * The Back arrow asks before it drops what was typed.
 *
 * The browser's arrow, the app's, Alt+←, the side button of a mouse and a
 * phone's Back gesture all do the same thing: the browser moves first and says
 * so after (`popstate`). `useLeaveGuard` held links only and `<Dialog>` its own
 * ways out, so a leg typed on a file's Itinerary, or a form filled in a window,
 * went without a word (click tests, 01/01/2027).
 *
 * A step cannot be refused, so it is undone before the router has seen it, the
 * question is asked over the page that never left the screen, and the step is
 * taken again on a yes. One listener for the whole app: two forms open at once
 * are one question.
 */
import { flushSync } from "react-dom";
import { goToStep, historyStep, isSameStep, type HistoryStep } from "@/lib/history-index";

type Guard = {
  /** Would leaving now lose something? */
  unsaved: () => boolean;
  /** Ask, and say whether to leave. */
  ask: () => Promise<boolean>;
};

/** The pages and windows on screen that can hold something unsaved, the last opened last. */
const guards: Guard[] = [];
/** The step of the history the page on screen is. */
let at: HistoryStep | null = null;
let asking = false;
/** They were asked and said yes: the step that follows is not asked about again.
 *  For a moment only, since what was agreed to may turn out not to be a step. */
let agreedUntil = 0;
/** Set while our own step back to the page is on its way. */
let returned: (() => void) | null = null;

/** The page on screen is this step. `<KeepPlace>` says so for every one: a tab
 *  pressed on a page that stays unsaved is a step too. */
export function standHere(): void {
  at = historyStep();
}

/** The app takes a step back itself, to close a record: its ✕ has asked already, or it was saved. */
export function agreeToLeave(): void {
  agreedUntil = Date.now() + 1000;
}

/** Some boxes say what was typed when the cursor leaves them (a price, a title),
 *  and the browser's arrow, unlike a click on the page, leaves it there. */
function finishTyping(): void {
  const box = document.activeElement;
  if (!(box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement)) return;
  flushSync(() => box.blur());
  box.focus({ preventScroll: true });
}

function onPopState(e: PopStateEvent): void {
  const to = historyStep();
  if (returned) {
    e.stopImmediatePropagation();
    // Pressed again while we were on the way back: go the rest of it.
    if (to && at && !isSameStep(to, at)) return goToStep(at);
    returned();
    returned = null;
    return;
  }
  if (Date.now() < agreedUntil || !to || !at || isSameStep(to, at)) return;
  finishTyping();
  const guard = [...guards].reverse().find((g) => g.unsaved());
  if (!guard) return;
  e.stopImmediatePropagation();
  const backHere = new Promise<void>((done) => (returned = done));
  goToStep(at);
  if (asking) return;
  asking = true;
  void Promise.all([guard.ask(), backHere]).then(([leave]) => {
    asking = false;
    if (!leave) return;
    agreeToLeave();
    goToStep(to);
  });
}

/** Ask on every way back from now on, until what it returns is called. */
export function guardBack(guard: Guard): () => void {
  guards.push(guard);
  return () => void guards.splice(guards.indexOf(guard), 1);
}

// Here, as the app loads, and not when the first page is drawn: Chrome runs the
// listeners of the window itself in the order they were added, captured or not,
// and the router adds its own as it starts. Added after it, this one undid a step
// the router had already taken, so the page went as soon as the next one was
// quick to draw. It does nothing where nothing is unsaved.
window.addEventListener("popstate", onPopState, true);
