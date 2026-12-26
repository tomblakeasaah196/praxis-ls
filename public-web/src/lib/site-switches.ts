/**
 * The tenant's website switches (14600, website v2): the languages the site
 * offers and the optional sections it shows.
 *
 * ── WHY THEY RIDE THE THEME ───────────────────────────────────────────────
 *
 * Everything here is needed before the first paint: the header cannot draw its
 * top rail, its language control or its nav, and the page cannot choose light
 * or dark, until it knows them. `GET /public/site/theme` is already the one
 * read on that path, already cached for five minutes at the edge and in
 * `localStorage` for the next visit, so the switches travel inside it rather
 * than costing every visitor a second round trip.
 *
 * ── THE DEFAULT IS THE PRODUCT'S DEFAULT ──────────────────────────────────
 *
 * Before the first answer (a first visit, a private window) the switches read
 * as every tenant ships: English only, every optional section off. A tenant who
 * turned a section on sees it a beat later on a first visit and immediately on
 * every visit after; the reverse (a section drawn and then removed under the
 * reader) is the worse of the two flickers.
 *
 * No app imports, on purpose (React only): `lib/i18n.ts` reads this at module
 * load, before anything else in the app has run, and a dependency on the fetch
 * layer here would be a cycle through it.
 */
import * as React from "react";

export type SiteLanguage = "en" | "fr";

export type SiteSwitches = {
  languages: SiteLanguage[];
  /** The one language the admin console allows this company's website and
   *  portal, or null when it allows both (LAN-03): then `languages` is the
   *  company's own choice, as it always was. */
  only: SiteLanguage | null;
  top_rail: boolean;
  portfolio: boolean;
  corridors: boolean;
  case_notes: boolean;
  careers_in_header: boolean;
  visitor_theme_switch: boolean;
};

/** The theme cache `lib/site-theme.ts` writes. Read directly rather than
 *  imported, for the reason in the header. `site-switches.test.ts` pins the two
 *  spellings together. */
export const THEME_CACHE_KEY = "praxis.site-theme.v1";

const KEYS = [
  "top_rail",
  "portfolio",
  "corridors",
  "case_notes",
  "careers_in_header",
  "visitor_theme_switch",
] as const;

export const asLanguage = (v: unknown): SiteLanguage | null => (v === "en" || v === "fr" ? v : null);

/** Whatever arrived, as a complete and safe set. Unknown is OFF. `held` is the
 *  one language the page itself is held to, over what `v` allows. */
export function normaliseSwitches(v: unknown, held?: string): SiteSwitches {
  const src = Object(v) as Record<string, unknown>;
  const french = Array.isArray(src.languages) && src.languages.includes("fr");
  const allowed = src.languages_allowed as unknown[] | undefined;
  const only = asLanguage(held || (allowed?.length === 1 && allowed[0]));
  const out: SiteSwitches = {
    languages: only ? [only] : french ? ["en", "fr"] : ["en"],
    only,
  } as SiteSwitches;
  for (const k of KEYS) out[k] = src[k] === true;
  return out;
}

/** The product's own: English, and every switch off. */
export const DEFAULT_SWITCHES: SiteSwitches = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ normaliseSwitches(null));

/** The last answer kept, held to the one language the server wrote in the page's
 *  head (`onlyLanguageTag`, public-head.js): fresher than the cache, and there on
 *  a first visit, so a French site is never drawn in English first. */
function atStart(): SiteSwitches {
  let kept: object | undefined;
  let only: string | undefined;
  try {
    only = document.querySelector<HTMLMetaElement>('meta[name="site-language"]')?.content;
    kept = JSON.parse(localStorage.getItem(THEME_CACHE_KEY) || "{}").switches;
  } catch {
    /* no page, storage unavailable or a corrupt cache: the product's defaults stand */
  }
  return normaliseSwitches(kept, only);
}

let current: SiteSwitches = atStart();
const listeners = new Set<() => void>();

export const getSiteSwitches = (): SiteSwitches => current;

/** Replace the switches (the theme read landed). Listeners run only when
 *  something actually changed, so a repeat visit with the same answer costs
 *  no re-render. */
export function setSiteSwitches(next: unknown): void {
  const value = normaliseSwitches(next);
  if (JSON.stringify(value) === JSON.stringify(current)) return;
  current = value;
  for (const fn of listeners) fn();
}

export function subscribeSiteSwitches(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useSiteSwitches(): SiteSwitches {
  return React.useSyncExternalStore(subscribeSiteSwitches, getSiteSwitches, getSiteSwitches);
}

/** More than one language offered: the only case a language control exists. */
export const isMultilingual = (s: SiteSwitches = current): boolean =>
  s.languages.length > 1;

export const offersLanguage = (lang: string, s: SiteSwitches = current): boolean =>
  (s.languages as string[]).includes(lang);

/** Test hook: back to the product's defaults. */
export function __resetSiteSwitches(): void {
  current = DEFAULT_SWITCHES;
  for (const fn of listeners) fn();
}
