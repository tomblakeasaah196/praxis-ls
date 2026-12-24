/**
 * The Chat and Mail drawer's state (COMMS-02): open, minimised to a bar, or
 * closed; which tab; and where each tab was (the open conversation, the open
 * mail thread), so the drawer comes back as it was left.
 *
 * Module state, not React state: the drawer is opened from the icon rail, the
 * touch cluster and the minimised bar, which share no parent but the shell.
 * It is kept in sessionStorage too, so it survives a reload of the tab but not
 * the next day's sign-in. Page changes never touch it: the drawer lives in the
 * shell, above the routes.
 *
 * The pin is the exception: "keep it open while I work" is how somebody likes to
 * work, so it is kept in localStorage and is still set tomorrow.
 */
import * as React from "react";

export type DrawerMode = "closed" | "open" | "minimised";
export type DrawerTab = "chat" | "mail";

export type DrawerState = {
  mode: DrawerMode;
  tab: DrawerTab;
  /** Each tab's own address inside the drawer, e.g. `/comms?channel=…`. */
  entries: Record<DrawerTab, string>;
  /** Pinned open: a click on the page leaves it where it is. */
  pinned: boolean;
};

/** Where each tab starts: the same addresses as the full pages. */
export const TAB_BASE: Record<DrawerTab, string> = { chat: "/comms", mail: "/comms/mail" };

const KEY = "praxis.comms.drawer";
const PIN_KEY = "praxis.comms.drawer.pinned";
const INITIAL: DrawerState = { mode: "closed", tab: "chat", entries: { ...TAB_BASE }, pinned: false };

function loadPinned(): boolean {
  try {
    return localStorage.getItem(PIN_KEY) === "1";
  } catch {
    /* @silent:storage — not pinned is the default. */
    return false;
  }
}

function load(): DrawerState {
  const pinned = loadPinned();
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return { ...INITIAL, pinned };
    const v = JSON.parse(raw) as Partial<DrawerState>;
    const mode: DrawerMode = v.mode === "open" || v.mode === "minimised" ? v.mode : "closed";
    const tab: DrawerTab = v.tab === "mail" ? "mail" : "chat";
    const entry = (t: DrawerTab) => {
      const e = v.entries && typeof v.entries[t] === "string" ? v.entries[t] : TAB_BASE[t];
      return tabOfEntry(e) === t ? e : TAB_BASE[t];
    };
    return { mode, tab, entries: { chat: entry("chat"), mail: entry("mail") }, pinned };
  } catch {
    /* @silent:parse — a damaged or blocked session store: start closed. */
    return { ...INITIAL, pinned };
  }
}

let state: DrawerState = load();
const subs = new Set<() => void>();

function set(patch: Partial<DrawerState>): void {
  state = { ...state, ...patch };
  try {
    sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* @silent:storage — the drawer still works; it just forgets on reload. */
  }
  for (const fn of subs) fn();
}

/** Which tab an address inside the drawer belongs to, or null for any other page. */
export function tabOfEntry(path: string): DrawerTab | null {
  const bare = path.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  if (bare === TAB_BASE.mail) return "mail";
  if (bare === TAB_BASE.chat) return "chat";
  return null;
}

export function openCommsDrawer(tab?: DrawerTab): void {
  set({ mode: "open", ...(tab ? { tab } : {}) });
}
export function minimiseCommsDrawer(): void {
  if (state.mode === "open") set({ mode: "minimised" });
}
export function closeCommsDrawer(): void {
  set({ mode: "closed" });
}
export function setDrawerTab(tab: DrawerTab): void {
  if (state.tab !== tab) set({ tab });
}
export function setDrawerPinned(pinned: boolean): void {
  set({ pinned });
  try {
    if (pinned) localStorage.setItem(PIN_KEY, "1");
    else localStorage.removeItem(PIN_KEY);
  } catch {
    /* @silent:storage — pinned for this visit only. */
  }
}

/**
 * Work in the drawer that shrinking it would lose: a voice note being recorded,
 * a file waiting to be sent, an email being written. While anything holds it, a
 * click on the page leaves it open. Returns the release. Screens call it through
 * `useKeepDrawerOpen` (comms-surface.ts). Minimise, Esc and Close are asked for
 * by name, so they are never held.
 */
let holds = 0;
export function holdDrawerOpen(): () => void {
  holds += 1;
  let held = true;
  return () => {
    if (held) holds -= 1;
    held = false;
  };
}
export function drawerIsHeld(): boolean {
  return holds > 0;
}

export function rememberDrawerEntry(tab: DrawerTab, entry: string): void {
  if (tabOfEntry(entry) !== tab || state.entries[tab] === entry) return;
  set({ entries: { ...state.entries, [tab]: entry } });
}

export function getDrawerState(): DrawerState {
  return state;
}

export function useCommsDrawer(): DrawerState {
  return React.useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    () => state,
    () => state,
  );
}

/** Tests only. */
export function resetCommsDrawerForTest(): void {
  try {
    sessionStorage.removeItem(KEY);
    localStorage.removeItem(PIN_KEY);
  } catch {
    /* @silent:storage — nothing to clear. */
  }
  state = { ...INITIAL, entries: { ...TAB_BASE } };
  holds = 0;
  for (const fn of subs) fn();
}
