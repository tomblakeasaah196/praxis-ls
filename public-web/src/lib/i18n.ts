/**
 * i18n bootstrap — the same mechanism as `client/src/lib/i18n.ts` (i18next over
 * two built-in dictionaries), with the resolution rules rewritten for a surface
 * a stranger lands on.
 *
 * ── WHAT CHANGED, AND WHY IT MATTERS MORE HERE ─────────────────────────────
 *
 * `client` resolves language from `localStorage["praxis.lang"]` and nothing
 * else. Inside the ERP that is right: the user is known, they chose once, and the
 * whole app follows. On a public page, one more thing is consulted ahead of it,
 * and the resolution order is:
 *
 *   1. `?lang=fr` — an explicit link. A forwarded job advert and a French-language
 *      email campaign must land in French even in a browser that has never seen
 *      this site. `client/src/features/sales/public-proposal.tsx` already reads
 *      `?lang` for the same reason, on the one page where the server renders a
 *      document in the requested language.
 *   2. `localStorage["praxis.lang"]` — the visitor's own choice, and THE SAME KEY
 *      the staff app writes. Not a coincidence: sign out of the ERP into the
 *      portal, or open a client's marketing page after using their workspace, and
 *      the language follows rather than resetting.
 *   3. English.
 *
 * ── WHY `navigator.language` IS NOT STEP 3 ─────────────────────────────────
 *
 * It used to be, on the argument that a client opening a tracking link on a
 * French-set phone should not have to find the switch. It is off deliberately:
 * English is now the default for everyone who has not asked for otherwise.
 *
 * The reason is that the browser signal is the one input in the cascade that is
 * NOT a statement about this site. The other two are — a `?lang=fr` link was
 * written by someone who chose it, and the stored key was written by a visitor
 * pressing FR — whereas `navigator.languages` is an OS setting, carries the
 * handset's region as often as its reader's preference, and on a shared or
 * factory-set phone in this corridor is routinely French for someone who works
 * in English. It made the site's language unpredictable from the tenant's side:
 * two people opening the same link saw two different sites, and neither had
 * asked for anything.
 *
 * Nothing about reaching French changes. `?lang=fr` still wins over everything,
 * the FR control in the header still writes the choice, and the choice still
 * persists under the same key the staff app uses — so signing out of the ERP in
 * French still lands here in French. What is gone is only the guess.
 *
 * To restore it: put `fromBrowser()` back into `detectLang()`'s chain. The
 * function is kept below for exactly that, and `i18n.test.ts` pins the current
 * behaviour so putting it back cannot happen silently.
 *
 * ── WHAT IS DELIBERATELY NOT DONE (doc/WEB_BUILD_BRIEF.md N7) ───────────────
 *
 * No `/en/`–`/fr/` URL prefixes, no `hreflang` alternates, no localised slugs.
 * The guide specifies those for praxisls.com — a static, single-brand site whose
 * whole purpose is search. This app is per-tenant and served under a tenant's own
 * subdomain, where `/public` is one tree; prefixing it would put a language code
 * in the URL that shared proposal and careers links have to survive being read
 * off a phone. `pickSlug` in `lib/services-api.ts` is the part that DOES port:
 * service profiles have per-language slugs, so the switcher maps to the equivalent
 * page rather than dumping the visitor on the homepage. `lang` on `<html>` is set
 * per route render (see `app/lang-attr.tsx`), which is the half that costs
 * nothing and is the half a screen reader actually uses.
 */
import * as React from "react";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { en, fr } from "./i18n-dict";
import { labelCasePostProcessor } from "./label-case";
import { asLanguage as asLang, getSiteSwitches, offersLanguage, subscribeSiteSwitches } from "./site-switches";

export type Lang = "en" | "fr";

export const LANG_KEY = "praxis.lang";

/** What a visitor who has asked for nothing gets: English, or French on a
 *  French-only site (`languages` always has English first where it is offered). */
const siteLang = (): Lang => getSiteSwitches().languages[0];

function fromQuery(): Lang | null {
  try {
    return asLang(new URLSearchParams(window.location.search).get("lang"));
  } catch {
    return null;
  }
}

function fromStorage(): Lang | null {
  try {
    return asLang(window.localStorage.getItem(LANG_KEY));
  } catch {
    /* storage unavailable (private mode, embedded webview) */
    return null;
  }
}

/**
 * The visitor's OS language. NOT in the cascade — see the header.
 *
 * Exported, and unused in this module by design: it is kept so that restoring
 * the browser guess is one term added back to `detectLang()`, and exporting it
 * is what lets `i18n.test.ts` hold it to its contract meanwhile. A dead private
 * function would have been deleted by the next person through here, and then
 * "put it back" would not be a one-line change.
 */
export function fromBrowser(): Lang | null {
  try {
    const tags = navigator.languages?.length
      ? navigator.languages
      : [navigator.language];
    for (const tag of tags) {
      if (asLang(String(tag || "").slice(0, 2)))
        return asLang(String(tag).slice(0, 2));
    }
    return null;
  } catch {
    return null;
  }
}

/** The whole cascade, in priority order. Exported for the test and for the
 *  mount path in main.tsx, which has to run it BEFORE the first render.
 *
 *  An explicit link, then an explicit choice, then English. `fromBrowser()` is
 *  deliberately absent from this chain — the header says why.
 *
 *  ── AND ONLY A LANGUAGE THE TENANT OFFERS (website v2) ──────────────────
 *
 *  A site that offers English only answers English whatever the link or the
 *  stored choice says: `?lang=fr` is ignored, and a visitor who pressed FR on
 *  another tenant's site (the key is shared) is not shown French here. A site
 *  in French only (LAN-03) answers French the same way. */
export function detectLang(): Lang {
  const asked = fromQuery() || fromStorage();
  return asked && offersLanguage(asked) ? asked : siteLang();
}

/* Copies, not the dictionary objects themselves. i18next MERGES a tenant's
   copy overlay into the resource it was given (`addResourceBundle` deep), so
   handing it `en` would rewrite the shipped dictionary in place, and anything
   that compares a string with what we ship (the hero's headline does) would be
   comparing the tenant's words with themselves. The dictionary is plain data,
   so a JSON round trip is a faithful copy. */
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

i18n.use(initReactI18next).use(labelCasePostProcessor).init({
  resources: {
    en: { translation: copy(en) },
    fr: { translation: copy(fr) },
  },
  lng: typeof window !== "undefined" ? detectLang() : "en",
  fallbackLng: "en",
  interpolation: { escapeValue: false },
  returnNull: false,
  /* The Title Case standard (owner decision D5): every LABEL key, ours or a
     tenant's override, is cased here and nowhere else — see label-case.ts.
     `postProcessPassResolved` hands it the template, so the values put into a
     `{{token}}` (an email, a brand name) are never cased with it. */
  postProcess: ["labelCase"],
  postProcessPassResolved: true,
});

export type LangChoice = Lang | "auto";

/**
 * `"auto"` clears the explicit choice rather than writing `"en"`.
 *
 * That distinction is the difference between "this visitor prefers English" and
 * "this visitor poked the toggle": the first is a preference to keep, the second
 * is a mistake to be able to undo. Undoing it hands the decision back to
 * `detectLang()` — today that means English unless the URL says otherwise.
 */
export function setLang(lang: LangChoice): void {
  // A language the tenant does not offer is not a choice anybody can make
  // here: no control renders for it, and a stray call is the site's own.
  if (lang !== "auto" && !offersLanguage(lang)) {
    void i18n.changeLanguage(siteLang());
    return;
  }
  try {
    if (lang === "auto") window.localStorage.removeItem(LANG_KEY);
    else window.localStorage.setItem(LANG_KEY, lang);
  } catch {
    /* session only */
  }
  void i18n.changeLanguage(lang === "auto" ? detectLang() : lang);
}

/* The switches can arrive after first paint (a first visit). The moment they
   say French is not offered, a page that started in French — from a stale
   `?lang=fr` link, say — turns English, and turns back if they say it is. */
if (typeof window !== "undefined") {
  subscribeSiteSwitches(() => {
    const want = detectLang();
    if (getLang() !== want) void i18n.changeLanguage(want);
  });
}

export const getLang = (): Lang =>
  i18n.language?.startsWith("fr") ? "fr" : "en";

/**
 * Translate a UI string by its exact English text (fallback: English).
 *
 * Ported from the client, and kept for the same reason: `strings` is keyed by the
 * source text, so a screen converts without id bookkeeping and an untranslated
 * string renders English harmlessly instead of blank. Bulk conversion of the
 * portal screens depends on it.
 */
/**
 * ⚠ SHORT LABELS ONLY — never a sentence.
 *
 * `tr` looks the label up as `strings.<label>`, and i18next's default
 * `keySeparator` is "." — which this app does not disable, because every other
 * key in the dictionary is dotted (`site.hero.title`). So a label containing a
 * full stop is parsed as a path with an empty final segment, can never resolve,
 * and silently returns the ENGLISH label to a French reader. It fails quietly,
 * which is the worst way for a translation to fail.
 *
 * That is why all 41 entries in `strings` are period-free column headings —
 * "Cash position", "Trial balance" — and why sentences belong in a dotted key of
 * their own, read with `t()` or `tStatic()`. Rule 6 of check:i18n fails the build
 * on a sentence anywhere in `src/`, including inside a `tr()` call, so this
 * cannot be reintroduced by accident.
 */
export function tr(label: string): string {
  const out = i18n.t(`strings.${label}`, { defaultValue: label });
  return typeof out === "string" ? out : label;
}

/**
 * Subscribe the calling component to language changes. `tr()` reads the global
 * instance, so without this a component keeps its first language until it
 * remounts — which is how a page ends up half in French.
 */
export function useLang(): void {
  const [, force] = React.useReducer((x: number) => x + 1, 0);
  React.useEffect(() => {
    const bump = () => force();
    i18n.on("languageChanged", bump);
    return () => {
      i18n.off("languageChanged", bump);
    };
  }, []);
}

/**
 * A dictionary section that is a LIST (the service cards, the how-it-works steps,
 * the preview stages). `returnObjects` is how i18next hands back structure, and
 * the array check is the guard: an uninitialised or mis-keyed dictionary returns
 * `[]` so a section renders nothing rather than throwing on the homepage.
 *
 * The machine tokens inside those objects — `state: "done" | "current" | "next"`,
 * for instance — are NOT translated, in either language. A dictionary that holds
 * French for a value a component switches on is a component that silently stops
 * matching in one language only.
 */
/**
 * A translated string read OUTSIDE the React tree — the same module-level
 * instance `tr` and `tList` above already use.
 *
 * It exists for the sentences a read's `catch` block needs. The hook's `t`
 * changes identity when the language changes, so calling it there makes
 * `react-hooks/exhaustive-deps` ask for `t` in the effect's dependency array —
 * and honouring that would re-run the read on every language switch. Mostly
 * that is only wasteful; on the tracking page it would spend one of the
 * visitor's thirty lookups per fifteen minutes (`tracking_public.routes.js`),
 * and on a rate-limited public surface a wasted request is a visitor who gets
 * told to come back later. Reading the instance directly costs no dependency
 * and still answers in the language in force when the error happened.
 */
export const tStatic = (key: string, vars?: Record<string, string | number>): string =>
  String(i18n.t(key, vars as never));

export function tList<T>(key: string): T[] {
  const v = i18n.t(key, { returnObjects: true });
  return Array.isArray(v) ? (v as T[]) : [];
}

/** Locale for `Intl` — French numbers and dates use fr-FR, everything else
 *  en-GB. Kept here so `lib/format.ts` and every component agree. */
export function currentLocale(): string {
  return getLang() === "fr" ? "fr-FR" : "en-GB";
}

export default i18n;
