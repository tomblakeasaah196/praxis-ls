/**
 * Where a pop-up stands while a window is open (APP-57, 01/01/2027).
 *
 * A message, a warning or an offer pops up at an edge of the screen, over
 * whatever is there. On a phone a window fills the screen and its Save button
 * is at that edge: for the six seconds the message stayed, Save was under it.
 *
 * So a pop-up that would stand on an open window stands, in this order:
 *
 *   beside it   on a computer, beside a panel or a small window;
 *   above it    over a small window at the foot of a phone;
 *   in it       where neither has room, the window makes some: between what it
 *               shows and the row of its buttons (a `<footer>` of the window),
 *               or at its foot when it has no such row. The buttons do not go
 *               under it, and what was there can still be scrolled to.
 *
 * It goes back to its own edge with the next message, or when the window closes.
 * Several at once stand one above the other. `usePopupPlace()` on the fixed box
 * of each: `popup-place.test.tsx` finds one without it.
 *
 * A call has its own place for them (index.css): where its screen covers the
 * window, nothing is moved into what nobody sees.
 */
import * as React from "react";
import { isLifted } from "@/components/ui/on-top";

/** Between two pop-ups, and between one and the buttons. */
const GAP = 8;
/** From the edge of the screen or of the window. */
const EDGE = 16;
/** As wide as a message is on a computer, and the least it can be read at. */
const WIDE = 384;
const NARROW = 280;
/** Clear of the rail at the left of the screen. */
const RAIL = 72;
const STYLES = ["left", "right", "top", "bottom", "width", "maxWidth", "margin"] as const;
const WINDOW = '[role="dialog"], [role="alertdialog"]';

/** Those on the page with something to show. */
const shown = new Set<HTMLElement>();
/** Those that are not at their own edge. */
const moved = new Set<HTMLElement>();
let over: HTMLElement | null = null;
/** The part of the window that made room, and the style it did it with. */
let room: { part: HTMLElement; side: "marginTop" | "paddingBottom"; own: number } | null = null;

const levelOf = (el: HTMLElement): number => {
  for (let at: HTMLElement | null = el; at; at = at.parentElement) {
    const z = Number.parseInt(getComputedStyle(at).zIndex, 10);
    if (!Number.isNaN(z)) return z;
  }
  return 0;
};
/** What is seen of it: a pop-up's box may be a strip as wide as the screen, a window's may leave room for one. */
const seen = (el: HTMLElement) => [...el.children].map((part) => part.getBoundingClientRect());
const meet = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const scrolls = (el: Element) => /auto|scroll/.test(getComputedStyle(el).overflowY);
/** Not `innerHeight`, which an iPhone takes the keyboard from: a fixed box stands on the whole page. */
const tallOf = () => document.documentElement.clientHeight || window.innerHeight;

/** The window in front of the others. Not a menu, a call, or a pop-up that is a dialog itself. */
function front(): HTMLElement | null {
  let found: HTMLElement | null = null;
  let level = -Infinity;
  for (const el of document.querySelectorAll<HTMLElement>(WINDOW)) {
    if (el.dataset.state === "closed" || el.closest("[data-call-surface]")) continue;
    if (el.parentElement?.closest(`${WINDOW}, [data-radix-popper-content-wrapper]`)) continue;
    if ([...shown].some((popup) => popup.contains(el)) || !el.getBoundingClientRect().height) continue;
    const z = levelOf(el);
    if (z >= level) [found, level] = [el, z];
  }
  return found;
}

function giveRoom(win: HTMLElement, tall: number): { part: HTMLElement; side: string; own: number } {
  const foot = win.querySelector<HTMLElement>(":scope > footer");
  const part = foot ?? win;
  const side = foot ? "marginTop" : "paddingBottom";
  const first = room?.part !== part;
  if (first) takeRoom();
  room ??= { part, side, own: Number.parseFloat(getComputedStyle(part)[side]) || 0 };
  // Without a foot the buttons are the end of what it shows: read to its end, it stays there.
  const ended = foot || !first ? [] : [...win.children].filter((el) => scrolls(el) && el.scrollHeight - el.clientHeight - el.scrollTop < 2);
  part.style[side] = `${room.own + tall}px`;
  for (const el of ended) el.scrollTop = el.scrollHeight;
  // What is being typed stays in sight.
  const at = document.activeElement;
  if (first && at instanceof HTMLElement && at !== win && win.contains(at) && !foot?.contains(at)) at.scrollIntoView?.({ block: "nearest" });
  return room;
}
function takeRoom(): void {
  if (room) room.part.style[room.side] = "";
  room = null;
}
function putBack(el: HTMLElement): void {
  for (const key of STYLES) el.style[key] = "";
  moved.delete(el);
}

/** Those that moved, one above the other from `bottom` up. How tall they are together. */
function stand(left: number, bottom: number, width: number): number {
  let at = bottom;
  for (const el of moved) {
    Object.assign(el.style, { left: `${left}px`, right: "auto", top: "auto", bottom: `${tallOf() - at}px`, width: `${width}px`, maxWidth: "none", margin: "0" });
    at -= el.offsetHeight + GAP;
  }
  return bottom - at;
}

function arrange(): void {
  const win = shown.size ? front() : null;
  if (win !== over) {
    takeRoom();
    [...moved].forEach(putBack);
    grown?.disconnect();
    if (win) grown?.observe(win);
    over = win;
  }
  for (const el of [...moved]) if (!shown.has(el)) putBack(el);
  if (!win) return;

  const box = win.getBoundingClientRect();
  const call = document.querySelector('[data-call-surface="screen"]')?.getBoundingClientRect();
  const end = call && call.left > box.left ? call.left : window.innerWidth;
  // Under the screen of a call nobody would read it.
  if (call && call.left <= box.left && call.right >= box.right) [...moved].forEach(putBack);
  else {
    const inside = seen(win);
    for (const el of shown) {
      if (moved.has(el) || (!isLifted() && levelOf(el) < levelOf(win))) continue;
      if (seen(el).some((part) => inside.some((it) => meet(part, it)))) moved.add(el);
    }
  }
  if (!moved.size) return takeRoom();

  const right = end - box.right - 2 * EDGE;
  const left = box.left - EDGE - RAIL;
  if (Math.max(left, right) >= NARROW) {
    takeRoom();
    const width = Math.min(WIDE, right >= NARROW ? right : left);
    const from = right >= NARROW ? box.right + EDGE : box.left - EDGE - width;
    // Above one that is there already, and above a card that waits for an answer (`lib/toast-floor.ts`).
    const floor = Number.parseFloat(document.documentElement.style.getPropertyValue("--toast-floor")) || EDGE;
    const others = [...shown].filter((el) => !moved.has(el)).flatMap(seen);
    const tops = others.filter((r) => r.left < from + width && r.right > from && r.top > tallOf() / 2).map((r) => r.top - GAP);
    stand(from, Math.min(tallOf() - floor, ...tops), width);
    return;
  }

  const width = Math.min(WIDE, Math.min(end, box.right) - box.left - 2 * EDGE);
  const from = Math.min(end, box.right) - EDGE - width;
  const tall = stand(from, box.top - GAP, width);
  // Above it, and not under the app's own title bar.
  if (!room && box.top - GAP - tall >= titlebar()) return;
  const { part, side, own } = giveRoom(win, tall + GAP);
  const at = part.getBoundingClientRect();
  stand(from, (side === "marginTop" ? at.top : at.bottom - own) - GAP, width);
}

/** How low the app's own title bar comes, whatever it is written in. */
function titlebar(): number {
  const probe = document.createElement("i");
  probe.style.cssText = "position:fixed;visibility:hidden;height:var(--titlebar-h,0px)";
  // Not in the body, which is watched.
  document.documentElement.append(probe);
  const tall = probe.offsetHeight;
  probe.remove();
  return tall;
}

let watching: (() => void) | null = null;
/** A window whose content comes after it, or that the keyboard makes smaller. */
let grown: ResizeObserver | null = null;

/** A window opens, closes or has come to rest: looked at only while a pop-up is there. */
function watch(): () => void {
  let asked = 0;
  const soon = () => {
    asked ||= requestAnimationFrame(() => {
      asked = 0;
      arrange();
    });
  };
  grown = new ResizeObserver(soon);
  // Most windows are put at the end of the page; opening any of them moves the focus.
  const page = new MutationObserver(soon);
  page.observe(document.body, { childList: true });
  const on = ["focusin", "animationend"] as const;
  on.forEach((what) => document.addEventListener(what, soon));
  window.addEventListener("resize", soon);
  return () => {
    grown?.disconnect();
    grown = null;
    page.disconnect();
    on.forEach((what) => document.removeEventListener(what, soon));
    window.removeEventListener("resize", soon);
    cancelAnimationFrame(asked);
  };
}

function say(el: HTMLElement, something: boolean): void {
  if (something) shown.add(el);
  else shown.delete(el);
  if (shown.size) watching ??= watch();
  arrange();
  if (shown.size) return;
  watching?.();
  watching = null;
}

/** For the fixed box of a pop-up: `<div ref={usePopupPlace()} className="fixed …">`. */
export function usePopupPlace(): React.RefCallback<HTMLElement> {
  const leave = React.useRef<(() => void) | null>(null);
  return React.useCallback((el) => {
    leave.current?.();
    leave.current = null;
    if (!el) return;
    // The region of the messages is always there, and as tall as what it holds.
    const look = () => say(el, el.offsetHeight > 0);
    look();
    const size = new ResizeObserver(look);
    size.observe(el);
    leave.current = () => {
      size.disconnect();
      say(el, false);
    };
  }, []);
}
