/**
 * Per-user preferences — backend `/me/preferences/*` (src/modules/preference).
 * Authenticated and always scoped to the caller; there is no user id in the
 * path, so this cannot read or write anyone else's.
 */
import { tenant } from "./api-client";
import type { Lang } from "./i18n";

/**
 * A user's personal typography. Only the three type tokens are overridable —
 * colour, logo and favicon stay the company's (see preference.service.js).
 * `null` on a field means "inherit whatever the tenant set".
 */
export type TextSize = "sm" | "md" | "lg" | "xl";

export type UserAppearance = {
  fontDisplay: string | null;
  fontBody: string | null;
  fontMono: string | null;
  /** Personal interface scale (meeting 5); null = the designed size. */
  textSize?: TextSize | null;
};

export const EMPTY_USER_APPEARANCE: UserAppearance = {
  fontDisplay: null,
  fontBody: null,
  fontMono: null,
  textSize: null,
};

/**
 * The root font size per choice. Every Tailwind size and spacing is in rem, so
 * scaling the root scales the whole interface together — text, rows, buttons —
 * the way browser zoom does, without the reader having to find browser zoom.
 */
export const TEXT_SIZE_ROOT: Record<TextSize, string> = {
  sm: "93.75%",
  md: "100%",
  lg: "112.5%",
  xl: "125%",
};

/** Apply a text size to the document root; null restores the default. */
export function applyTextSize(size: TextSize | null | undefined) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (!size || size === "md") root.style.removeProperty("font-size");
  else root.style.fontSize = TEXT_SIZE_ROOT[size];
}

export const fetchUserAppearance = () =>
  tenant<UserAppearance>("/me/preferences/appearance");

/** Partial — omit a key to leave it, send null to clear it back to the tenant's. */
export const saveUserAppearance = (patch: Partial<UserAppearance>) =>
  tenant<UserAppearance>("/me/preferences/appearance", {
    method: "PUT",
    body: patch,
  });

/** Clear all three overrides at once. */
export const resetUserAppearance = () =>
  tenant<UserAppearance>("/me/preferences/appearance", { method: "DELETE" });

/** A quotation's worksheet: one row a family, or every line. */
export type WorksheetView = "FAMILY" | "LINE";

/**
 * How this user has arranged the application chrome.
 *
 * NULL MEANS "NEVER CHOSEN", NOT "OFF". `railPins: null` is a first login, and
 * the rail answers it with `DEFAULT_RAIL_PINS`; `railPins: []` is someone who
 * deliberately cleared it. Collapsing the two would either make the rail
 * impossible to empty or make it arrive empty for everybody — the state that
 * teaches nobody it can be customised at all.
 *
 * `towerPins` is the same rule for the Control Tower's Applications grid: null
 * shows the default eleven, [] is deliberately empty (nothing but the "More"
 * card). The two lists are independent — a rail arrangement and a home-screen
 * arrangement are not the same choice — and the client caps each one at its
 * own visible limit (rail: MAX_RAIL_PINS, tower: MAX_TOWER_PINS).
 */
export type ShellPrefs = {
  /** Is the ribbon's second row held open? Default (null) is pinned. */
  ribbonPinned: boolean | null;
  /** Area keys pinned to the icon rail, in the order they appear. */
  railPins: string[] | null;
  /** Area keys pinned to the Control Tower's 11+1 shortcut grid, in order. */
  towerPins: string[] | null;
  /**
   * The four KPI-band tiles this user picked, in left-to-right order
   * (doc/KPI_BAND_ENGINEERING_GUIDE.md). Same null/[] rule as the pin lists:
   * null is "no choice made — follow my role's default", [] is "band cleared,
   * on purpose". Validity of the ids and their eligibility resolve
   * server-side on every read; the client stores no second truth.
   */
  kpiPins: string[] | null;
  /** Has this user already been shown the "you can customise this" nudge? */
  railHintSeen: boolean | null;
  /** How this user reads a quotation's worksheet: one row a family, or every line. */
  quotationView: WorksheetView | null;
  /** Keys of the banners this person closed, so they stay closed. */
  dismissedNotices?: string[] | null;
};

export const EMPTY_SHELL_PREFS: ShellPrefs = {
  ribbonPinned: null,
  railPins: null,
  towerPins: null,
  kpiPins: null,
  railHintSeen: null,
  quotationView: null,
};

/** Coerced at the boundary for the same reason `nav-access` is: the rail maps
 *  over `railPins` while rendering the chrome, so a body that is not the shape
 *  this expects would crash the app rather than lose a preference. `null` is a
 *  real value here — "never chosen" — so only the wrong TYPE is corrected. */
export const fetchShellPrefs = async (): Promise<ShellPrefs> => {
  const p = ((await tenant<unknown>("/me/preferences/shell")) ??
    {}) as Partial<ShellPrefs>;
  return {
    ribbonPinned: typeof p.ribbonPinned === "boolean" ? p.ribbonPinned : null,
    railPins: Array.isArray(p.railPins)
      ? p.railPins.filter((k): k is string => typeof k === "string")
      : null,
    towerPins: Array.isArray(p.towerPins)
      ? p.towerPins.filter((k): k is string => typeof k === "string")
      : null,
    kpiPins: Array.isArray(p.kpiPins)
      ? p.kpiPins.filter((k): k is string => typeof k === "string").slice(0, 4)
      : null,
    railHintSeen: typeof p.railHintSeen === "boolean" ? p.railHintSeen : null,
    quotationView: p.quotationView === "FAMILY" || p.quotationView === "LINE" ? p.quotationView : null,
    dismissedNotices: Array.isArray(p.dismissedNotices)
      ? p.dismissedNotices.filter((k): k is string => typeof k === "string")
      : null,
  };
};

/** Partial — omit a key to leave it, send null to clear it back to unchosen. */
export const saveShellPrefs = (patch: Partial<ShellPrefs>) =>
  tenant<ShellPrefs>("/me/preferences/shell", { method: "PUT", body: patch });

/**
 * The call preferences (Smart Comms PR-3, guide §4.4).
 *
 * ONE KEY, and its nullability is the whole design: the tenant sets the default
 * for the yard (`comms.call_noise_suppression`), and this is the individual's
 * override of it. `null` means "no opinion — follow the tenant", which is why
 * the type is `boolean | null` and not `boolean`: a person who has never
 * opened the screen must keep following the tenant if the tenant changes its
 * mind, while a person who deliberately switched the filter off must not.
 *
 * The server clamps and coerces on write (preference.service.js); the client
 * sends what the user chose and reads back the stored value.
 */
export type QuietHours = { from: string; to: string };
export type CallPrefs = {
  /** true = filter on, false = filter off, null = follow the tenant default. */
  noiseSuppression: boolean | null;
  /** Calls never ring me (PR-6, audit C6). */
  doNotDisturb: boolean | null;
  /** Call notifications in-app only inside this window (PR-6, audit A11). */
  quietHours: QuietHours | null;
  /** Colleagues see no "last seen" for me (PR-6, audit G4). */
  hideLastSeen: boolean | null;
};

export const EMPTY_CALL_PREFS: CallPrefs = { noiseSuppression: null, doNotDisturb: null, quietHours: null, hideLastSeen: null };

const boolOrNull = (v: unknown) => (typeof v === "boolean" ? v : null);

function parseCallPrefs(raw: unknown): CallPrefs {
  const p = (raw ?? {}) as Partial<CallPrefs>;
  const q = p.quietHours as QuietHours | null | undefined;
  return {
    noiseSuppression: boolOrNull(p.noiseSuppression),
    doNotDisturb: boolOrNull(p.doNotDisturb),
    quietHours: q && typeof q.from === "string" && typeof q.to === "string" ? { from: q.from, to: q.to } : null,
    hideLastSeen: boolOrNull(p.hideLastSeen),
  };
}

export const fetchCallPrefs = async (): Promise<CallPrefs> =>
  parseCallPrefs(await tenant<unknown>("/me/preferences/calls"));

/** Partial — omit to leave the preference alone, send null to follow the
 *  tenant default again. */
/** How this person arranges the mail list, folder by folder (MAI-03). */
export type MailArrange = { sort: "date" | "from" | "to" | "subject" | "attachment"; dir: "asc" | "desc" };
export type MailPrefs = {
  arrange: Partial<Record<string, MailArrange>> | null;
  /** Which mailboxes this person folded (true) or opened (false) in the left column (MLB-03). */
  folded?: Record<string, boolean> | null;
};

export const fetchMailPrefs = () => tenant<MailPrefs>("/me/preferences/mail");
/** One folder's choice; the others are kept. */
export const saveMailArrange = (folder: string, arrange: MailArrange) =>
  tenant<MailPrefs>("/me/preferences/mail", { method: "PUT", body: { arrange: { [folder]: arrange } } });

/** One mailbox folded or opened; the others are kept. */
export const saveMailFolds = (folded: Record<string, boolean>) =>
  tenant<MailPrefs>("/me/preferences/mail", { method: "PUT", body: { folded } });

export const saveCallPrefs = async (patch: Partial<CallPrefs>): Promise<CallPrefs> =>
  parseCallPrefs(await tenant<unknown>("/me/preferences/calls", { method: "PUT", body: patch }));

/**
 * The language this person picked in the app, kept on the server because the
 * emails Praxis writes to them are in it too. It comes back with the sign-in
 * and with /auth/me (lib/language-sync.ts).
 */
export const saveLanguagePref = (language: Lang) =>
  tenant<unknown>("/me/preferences/language", { method: "PUT", body: { language } });
