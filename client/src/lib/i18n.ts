/**
 * i18n bootstrap (PRD §605/§617). react-i18next over i18next with two
 * built-in dictionaries (en / fr). Language resolution:
 *   1. `localStorage["praxis.lang.<user_id>"]` — this account's explicit
 *      top-bar choice on this browser.
 *   2. fallback "en" before login and for every account with no saved choice.
 * The user id is part of the key so a French-speaking colleague signing out on
 * a shared workstation cannot silently switch the next fresh login to French.
 * The choice is also kept on the server (lib/language-sync.ts), because the
 * emails Praxis writes to this person are in it too. `import "./i18n"` happens
 * in main.tsx BEFORE the app renders so the first paint is correct.
 */
import * as React from "react";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { en, fr } from "./i18n-dict";

export const LANG_KEY = "praxis.lang";
let languageOwner: string | null = null;
const keyFor = (userId: string) => `${LANG_KEY}.${userId}`;

/** What this account explicitly chose on this browser, or null when it never did. */
export function chosenLang(userId: string): "en" | "fr" | null {
  try {
    const saved = window.localStorage.getItem(keyFor(userId));
    return saved === "en" || saved === "fr" ? saved : null;
  } catch {
    /* @silent:storage unavailable — no choice to speak of */
    return null;
  }
}

/** Before identity is known, never inherit the previous person's language. */
export function detectLang(): string {
  return "en";
}

/** Bind browser persistence to the authenticated account, not the device. */
export function bindLanguageOwner(userId: string | null | undefined) {
  languageOwner = userId || null;
  void i18n.changeLanguage((languageOwner && chosenLang(languageOwner)) || "en");
}

i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    fr: { translation: fr },
  },
  lng: typeof window !== "undefined" ? detectLang() : "en",
  fallbackLng: "en",
  interpolation: { escapeValue: false },
  returnNull: false,
  /*
   * There is ONE namespace here, and the keys of `strings` are whole English
   * sentences. i18next reads a colon in a key as "namespace:key" unless told
   * otherwise, so `tr("Nothing waiting: every client has an answer")` looked
   * for the key " every client has an answer" in a namespace called
   * "strings.Nothing waiting", found neither, and fell back to English with
   * nothing failing anywhere. Every sentence with a colon in it did that in
   * the French build, and the house rule for copy is to USE a colon where an
   * em dash used to be, so their number only grew. Found on the Client inbox,
   * 17 Nov 2026, whose own empty state was one of them.
   */
  nsSeparator: false,
});

/*
 * The page says which language it is in. index.html is written in English and
 * nothing ever corrected it, so a French session was read out by an English
 * screen-reader voice.
 */
function markPage(lang: string) {
  if (typeof document !== "undefined") document.documentElement.lang = lang === "fr" ? "fr" : "en";
}
markPage(i18n.language);
i18n.on("languageChanged", markPage);

export function setLang(lang: "en" | "fr") {
  try {
    if (languageOwner) window.localStorage.setItem(keyFor(languageOwner), lang);
  } catch {
    /* @silent:storage unavailable — session only */
  }
  void i18n.changeLanguage(lang);
}

/**
 * Translate a navigation label by its EXACT English text. The dict's `nav`
 * section is keyed by the label itself, so a surface that renders a label
 * (areas.ts, nav-model.ts, ribbon, rail, tabs) can translate without knowing
 * an id. A label with no entry of its own reads as the same words do on a
 * screen (`strings`): "Operations" and "Transit Orders" were French on the page
 * and English in the menu above it. Missing from both, it stays English.
 */
export function navT(t: (k: string, o?: { defaultValue?: string }) => string, label: string): string {
  return t(`nav.${label}`, { defaultValue: t(`strings.${label}`, { defaultValue: label }) });
}

/**
 * Translate a UI string by its exact English text (fallback: English).
 *
 * Bulk-conversion path for the remaining screens: the `strings` dictionary in
 * i18n-dict.ts is keyed by the English source text, so a screen converts
 * without id bookkeeping and anything not yet translated renders English
 * harmlessly. The app roots call useLang() so every tr() consumer re-renders
 * when the toggle flips.
 */
export function tr(label: string): string {
  const out = i18n.t(`strings.${label}`, { defaultValue: label });
  return typeof out === "string" ? out : label;
}

/**
 * tr() with interpolation: same exact-English-key lookup, but
 * {{placeholders}} are filled from `vars` inside the translation (i18next),
 * so a French "Vu le {{date}} à {{time}}" keeps its word order.
 */
export function tv(label: string, vars: Record<string, string | number>): string {
  const out = i18n.t(`strings.${label}`, { defaultValue: label, ...vars });
  return typeof out === "string" ? out : label;
}

/**
 * tr() and tv() in a GIVEN language, whatever the app is set to. For the rare
 * surface whose language is the reader's, picked for them by someone else: a
 * questionnaire Praxis asked a person in French reads in French, buttons
 * included, on an app set to English (Feature Feedback, owner 22/12/2026).
 * Everything else follows the app's language through tr() and tv().
 */
export function trIn(lang: "en" | "fr", label: string, vars: Record<string, string | number> = {}): string {
  const out = i18n.t(`strings.${label}`, { defaultValue: label, ...vars, lng: lang });
  return typeof out === "string" ? out : label;
}

/**
 * tr() for a word whose English is ambiguous and whose French is not.
 *
 * `tr()` keys on the exact English text. That is what makes it cheap, and it is
 * also its one blind spot: "Open" is a VERB on a button ("Ouvrir") and an
 * ADJECTIVE on a count ("Ouvert"), and one key cannot hold both. The tree has
 * had the wrong one for as long as both uses have existed — `strings."Open"` is
 * "Ouvrir", and `hr/discipline.tsx`, `support-page.tsx` and
 * `service-type-dossier.tsx` all render it as the label of a number, where the
 * French build says "Ouvrir" over a count of open items. `split-pane.tsx`
 * documents hitting the same wall and worked around it by not rendering the
 * word at all.
 *
 * `trc("Open", "state")` looks for `strings."Open_state"` and falls back to
 * `tr("Open")`, so a context nothing has translated yet costs nothing and a
 * screen that has never asked for one is unaffected. The lookup is explicit
 * rather than i18next's implicit context resolution, because a fallback you can
 * read in four lines is one nobody has to go and confirm.
 *
 * Use it ONLY where one English word genuinely carries two meanings. Everything
 * else stays on `tr()`, where the key is the copy and a reader of the source can
 * see what will render.
 */
export function trc(label: string, context: string, vars: Record<string, string | number> = {}): string {
  const out = i18n.t(`strings.${label}_${context}`, { defaultValue: "", ...vars });
  if (typeof out === "string" && out) return out;
  return tv(label, vars);
}

/**
 * A count in words: `tn(n, "1 open task", "{{n}} open tasks")`. Two phrases,
 * because French agrees with the number where English does not ("1 actif",
 * "3 actifs"), and a context for a word that also has a gender.
 */
export function tn(n: number, one: string, many: string, context?: string): string {
  const label = n === 1 ? one : many;
  return context ? trc(label, context, { n }) : tv(label, { n });
}

/**
 * Subscribe the calling component (usually an app root) to language changes.
 * tr() reads the global i18next instance, so without this a component would
 * keep its first language until remount.
 *
 * Returns the language, for a `useMemo` whose list holds words: without it in
 * the dependencies, the list stays in the language it was first made in.
 */
export function useLang(): string {
  const [, force] = React.useReducer((x: number) => x + 1, 0);
  React.useEffect(() => {
    const bump = () => force();
    i18n.on("languageChanged", bump);
    return () => {
      i18n.off("languageChanged", bump);
    };
  }, []);
  return i18n.language;
}

/** A name the server holds in both languages, in the reader's own; the other
 *  one when theirs is blank. */
export function localName(en?: string | null, fr?: string | null): string {
  const [mine, other] = i18n.language?.startsWith("fr") ? [fr, en] : [en, fr];
  return mine || other || "";
}

/** Locale for Intl formatting — French numbers/dates use fr-FR, everything
 *  else stays en. Kept here so format.ts and any component agree. */
export function currentLocale(): string {
  return i18n.language?.startsWith("fr") ? "fr-FR" : "en-US";
}

/** The `lang` of an endpoint that words its answer. Undefined in English, which
 *  is what each of them answers when nobody asks. */
export const langParam = (): "fr" | undefined => (currentLocale().startsWith("fr") ? "fr" : undefined);

/** The language of the screen, for an endpoint that answers in French when
 *  nobody asks: the signing choices and the signatures of a document. */
export const screenLang = (): "en" | "fr" => (currentLocale().startsWith("fr") ? "fr" : "en");

export default i18n;
