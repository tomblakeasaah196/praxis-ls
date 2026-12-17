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
 */
import * as React from "react";

export type DrawerMode = "closed" | "open" | "minimised";
export type DrawerTab = "chat" | "mail";

export type DrawerState = {
  mode: DrawerMode;
  tab: DrawerTab;
  /** Each tab's own address inside the drawer, e.g. `/comms?channel=…`. */
  entries: Record<DrawerTab, string>;
};

/** Where each tab starts: the same addresses as the full pages. */
export const TAB_BASE: Record<DrawerTab, string> = { chat: "/comms", mail: "/comms/mail" };

const KEY = "praxis.comms.drawer";
const INITIAL: DrawerState = { mode: "closed", tab: "chat", entries: { ...TAB_BASE } };

function load(): DrawerState {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return INITIAL;
    const v = JSON.parse(raw) as Partial<DrawerState>;
    const mode: DrawerMode = v.mode === "open" || v.mode === "minimised" ? v.mode : "closed";
    const tab: DrawerTab = v.tab === "mail" ? "mail" : "chat";
    const entry = (t: DrawerTab) => {
      const e = v.entries && typeof v.entries[t] === "string" ? v.entries[t] : TAB_BASE[t];
      return tabOfEntry(e) === t ? e : TAB_BASE[t];
    };
    return { mode, tab, entries: { chat: entry("chat"), mail: entry("mail") } };
  } catch {
    /* @silent:parse — a damaged or blocked session store: start closed. */
    return INITIAL;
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
  } catch {
    /* @silent:storage — nothing to clear. */
  }
  state = { ...INITIAL, entries: { ...TAB_BASE } };
  for (const fn of subs) fn();
}
