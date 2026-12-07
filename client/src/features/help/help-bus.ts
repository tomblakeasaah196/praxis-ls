/**
 * The doors into Help (doc/HELP_CENTER.md §3).
 *
 * The panel opens through a window event, `praxis:open-help`, the same way the
 * Praxis AI entry opens the copilot with `praxis:open-copilot`: the rail's Help,
 * the floating button's Help, the `?` key and the Back to Help chip all reach
 * it, and nothing imports the panel.
 *
 * One drawer at a time: opening Help closes Praxis AI and the other way round,
 * through `praxis:drawer-opened`, which each drawer announces and listens for.
 */
export const OPEN_HELP_EVENT = "praxis:open-help";
export const DRAWER_OPENED_EVENT = "praxis:drawer-opened";

export type OpenHelpDetail = {
  /** The route the panel answers for; the screen in view when absent. */
  route?: string;
  /** A section or task to open at, with the reader's step. */
  id?: string;
  step?: number | null;
};

export function openHelp(detail: OpenHelpDetail = {}): void {
  window.dispatchEvent(new CustomEvent<OpenHelpDetail>(OPEN_HELP_EVENT, { detail }));
}

export type DrawerName = "help" | "ai";

export function announceDrawer(name: DrawerName): void {
  window.dispatchEvent(new CustomEvent<{ name: DrawerName }>(DRAWER_OPENED_EVENT, { detail: { name } }));
}

/** Close `mine` when another drawer opens. Returns the unsubscribe. */
export function onOtherDrawer(mine: DrawerName, close: () => void): () => void {
  const listen = (e: Event) => {
    if ((e as CustomEvent<{ name: DrawerName }>).detail?.name !== mine) close();
  };
  window.addEventListener(DRAWER_OPENED_EVENT, listen);
  return () => window.removeEventListener(DRAWER_OPENED_EVENT, listen);
}

/* ── the way back ─────────────────────────────────────────────────────────
 *
 * A reader who follows a step's link to a screen gets a chip, Back to Help ·
 * Step 4, that returns them to the step they left (§3). Kept for the tab only
 * (sessionStorage): it is a way back, not a history. */

const WAY_BACK_KEY = "praxis.help.wayBack";
export const WAY_BACK_EVENT = "praxis:help-way-back";

export type WayBack = {
  /** Where they left from: the Help Center page, or the panel. */
  from: "page" | "panel";
  /** The section or task. */
  id: string;
  /** The reader's own step number, when the link was in a step. */
  step: number | null;
  /** The screen the link opened. */
  to: string;
};

export function rememberWayBack(w: WayBack): void {
  try {
    window.sessionStorage.setItem(WAY_BACK_KEY, JSON.stringify(w));
  } catch {
    /* @silent:storage — no storage (private window): no chip, the link still opened */
  }
  window.dispatchEvent(new CustomEvent(WAY_BACK_EVENT));
}

export function readWayBack(): WayBack | null {
  try {
    const raw = window.sessionStorage.getItem(WAY_BACK_KEY);
    if (!raw) return null;
    const w = JSON.parse(raw) as Partial<WayBack>;
    if ((w.from === "page" || w.from === "panel") && typeof w.id === "string" && typeof w.to === "string") {
      return { from: w.from, id: w.id, step: typeof w.step === "number" ? w.step : null, to: w.to };
    }
    return null;
  } catch {
    /* @silent:storage — unreadable or malformed: no chip */
    return null;
  }
}

export function clearWayBack(): void {
  try {
    window.sessionStorage.removeItem(WAY_BACK_KEY);
  } catch {
    /* @silent:storage — nothing to clear */
  }
  window.dispatchEvent(new CustomEvent(WAY_BACK_EVENT));
}
