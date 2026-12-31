/**
 * i18n bootstrap (PRD §605/§617). react-i18next over i18next with two
 * built-in dictionaries (en / fr). Which language the app is in:
 *
 *   signed in     1. what this person picked (`praxis.lang.<user_id>`), which
 *                    lib/language-sync.ts keeps the same as on their account:
 *                    the account answers it with the sign-in itself;
 *                 2. where their account starts: the company's Default Language,
 *                    or English for whoever was here before 24/12/2026.
 *   signed out    1. EN or FR pressed on the sign-in page, in this tab;
 *                 2. the company's Default Language (Corporate Entities), which
 *                    comes with its colours and logo;
 *                 3. English, on a device that has never had that answer.
 *
 * The user id is part of the key so a French-speaking colleague signing out on
 * a shared workstation cannot silently switch the next fresh login to French.
 * `import "./i18n"` happens in main.tsx BEFORE the app renders so the first
 * paint is correct.
 */
import * as React from "react";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { en, fr } from "./i18n-dict";

export type Lang = "en" | "fr";
export const LANG_KEY = "praxis.lang";
let languageOwner: string | null = null;
const keyFor = (userId: string) => `${LANG_KEY}.${userId}`;
const startKeyFor = (userId: string) => `${LANG_KEY}.${userId}.start`;
/** The language on screen for whoever is signed in here. Gone when they sign out. */
const HERE_KEY = `${LANG_KEY}.here`;
/** The company's Default Language, kept through a sign-out (lib/device-keys.ts). */
export const COMPANY_LANG_KEY = `${LANG_KEY}.company`;
const SIGN_IN_KEY = `${LANG_KEY}.signin`;
/** When it was pressed. */
const SIGN_IN_AT_KEY = `${SIGN_IN_KEY}.at`;
/** After ten minutes on the sign-in page, a press is somebody else's: they left without signing in. */
const PRESS_LASTS = 10 * 60_000;

function read(where: "localStorage" | "sessionStorage", key: string): Lang | null {
  try {
    const saved = window[where].getItem(key);
    return saved === "en" || saved === "fr" ? saved : null;
  } catch {
    /* @silent:storage unavailable: nothing was kept */
    return null;
  }
}
function keep(where: "localStorage" | "sessionStorage", key: string, lang: Lang | null) {
  try {
    if (lang) window[where].setItem(key, lang);
    else window[where].removeItem(key);
  } catch {
    /* @silent:storage unavailable: it holds for this page only */
  }
}

/** What this account explicitly chose on this browser, or null when it never did. */
export const chosenLang = (userId: string): Lang | null => read("localStorage", keyFor(userId));

/** Before identity is known, never inherit the previous person's language. */
const signedOutLang = (): Lang => read("sessionStorage", SIGN_IN_KEY) ?? read("localStorage", COMPANY_LANG_KEY) ?? "en";

/** The language a page opens in. While somebody is signed in here, the loading screen is in theirs. */
export const detectLang = (): Lang => read("localStorage", HERE_KEY) ?? signedOutLang();

/** The language of whoever is signed in, as this browser knows it. */
const langOf = (userId: string): Lang => chosenLang(userId) ?? read("localStorage", startKeyFor(userId)) ?? "en";

/** The language of a page that has its own while it is open (holdLang). */
let held: Lang | null = null;

function show(lang: Lang) {
  keep("localStorage", HERE_KEY, languageOwner ? lang : null);
  if (!held && i18n.language !== lang) void i18n.changeLanguage(lang);
}

/** Who the language on screen belongs to, or null when nobody is signed in. */
export const boundLanguageOwner = (): string | null => languageOwner;

/**
 * Bind browser persistence to the authenticated account, not the device. Null: nobody is signed in.
 * Somebody this browser knows nothing about has been signed in here since before the app followed the
 * company's language: it was in English for them, and stays so until their account answers.
 */
export function bindLanguageOwner(userId: string | null | undefined) {
  languageOwner = userId || null;
  show(languageOwner ? langOf(languageOwner) : signedOutLang());
}

/** The company's Default Language arrived with its branding: whoever is not signed in reads it. */
export function setCompanyLang(lang: unknown) {
  if (lang !== "en" && lang !== "fr") return;
  keep("localStorage", COMPANY_LANG_KEY, lang);
  if (!languageOwner && !held) void i18n.changeLanguage(detectLang());
}

/**
 * A page in a language of its own, whatever the app is in: the public signing
 * page is in its signer's. What answers while it is open (the company's look, an
 * account) is kept for afterwards. Returns what ends it, as an effect wants.
 */
export function holdLang(lang: Lang): () => void {
  held = lang;
  void i18n.changeLanguage(lang);
  return () => {
    held = null;
    void i18n.changeLanguage(languageOwner ? langOf(languageOwner) : detectLang());
  };
}

/**
 * What the account of whoever is signing in said (lib/language-sync.ts decides it):
 * `chosen`, the language they picked, and `start`, the one the app is in for somebody
 * who never did. A start is not a choice, and is not kept as one.
 */
export function openInLanguageOf(userId: string, { chosen, start }: { chosen?: Lang | null; start?: Lang | null }) {
  if (chosen) keep("localStorage", keyFor(userId), chosen);
  if (start) keep("localStorage", startKeyFor(userId), start);
  bindLanguageOwner(userId);
}

/** EN or FR on the sign-in page: this tab's, until somebody signs in. */
export function pickSignInLang(lang: Lang) {
  keep("sessionStorage", SIGN_IN_KEY, lang);
  try {
    window.sessionStorage.setItem(SIGN_IN_AT_KEY, String(Date.now()));
  } catch {
    /* @silent:storage unavailable: the page is in it, and nobody inherits it */
  }
  void i18n.changeLanguage(lang);
}

/** The same, taken away from the page by whoever signs in, so it never waits for the next person. Null when it was pressed long before. */
export function takeSignInLang(): Lang | null {
  const lang = read("sessionStorage", SIGN_IN_KEY);
  if (!lang) return null;
  const at = Number(window.sessionStorage.getItem(SIGN_IN_AT_KEY));
  window.sessionStorage.removeItem(SIGN_IN_AT_KEY);
  keep("sessionStorage", SIGN_IN_KEY, null);
  return Date.now() - at < PRESS_LASTS ? lang : null;
}

/**
 * French puts a space before : ; ! ? % and », and after «. As an ordinary space
 * it can end a line, and the sign then starts the next one alone. The dictionary
 * is typed with ordinary spaces, which is what a keyboard gives, and every one of
 * them becomes a narrow no-break space here (BRAND_GLOSSARY_FR_EN.md §5).
 */
export function frenchSpaces(text: string): string {
  return text.replace(/ (?=[:;!?»%])/g, "\u202f").replace(/« /g, "«\u202f");
}

/** « la paie d'octobre 2026 », and never « de octobre »: the dictionary writes "de {{month}}" for the other nine. */
const monthElided = (text: string) => text.replace(/\bde (?=(?:avril|août|octobre) \d)/g, "d'");

i18n.use({
  type: "postProcessor",
  name: "frenchSpaces",
  process(value: string, _key: string[], options: { lng?: string }, translator: { language?: string }) {
    const lang = options?.lng || translator?.language || i18n.language;
    return typeof value === "string" && lang?.startsWith("fr") ? monthElided(frenchSpaces(value)) : value;
  },
});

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
  postProcess: ["frenchSpaces"],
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

export function setLang(lang: Lang) {
  if (languageOwner) keep("localStorage", keyFor(languageOwner), lang);
  show(lang);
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
 * A section's name in the row under its area. The "Costing" area is « Coûts »
 * and its first section, the list of costings, is « Chiffrages »: English has
 * one word for both. A section with no name of its own reads as the menu does.
 */
export const sectionT = (t: (k: string, o?: { defaultValue?: string }) => string, label: string): string =>
  t(`nav.${label}_section`, { defaultValue: navT(t, label) });

/**
 * A page's heading when the menu's name for it is not what the word means
 * elsewhere: "Statements" is « États financiers » in the menu and « Relevés »
 * beside a bank account. The heading then says what the menu does.
 */
export const menuName = (label: string): string => navT((k, o) => String(i18n.t(k, o)), label);

/**
 * Where a text's French is: with the texts, or with the menu's names when it is
 * only there. The title of "Expense Rates" is then French the day its name in
 * the menu is, and is the same name.
 */
const keysOf = (label: string, lang: string = i18n.language): string | string[] =>
  lang === "fr" ? [`strings.${label}`, `nav.${label}`] : `strings.${label}`;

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
  const out = i18n.t(keysOf(label), { defaultValue: label });
  return typeof out === "string" ? out : label;
}

/** French label -> the English texts it is the words of. Made once, the first time a French screen asks. */
let englishOf: Map<string, string[]> | null = null;
const LABEL_LENGTH = 60;

/**
 * The English a French label was written from, for what is chosen by the words
 * of a label and must not depend on how they were translated: a button's icon.
 * Several when they share their French (Edit and Change are both « Modifier »),
 * none for a label that is not in the dictionary as it stands (a name in it).
 */
export function englishFor(label: string): readonly string[] {
  return screenLang() === "fr" ? englishBehind(label) : [];
}

function englishBehind(label: string): readonly string[] {
  if (!englishOf) {
    englishOf = new Map();
    const [words, english] = [fr.strings, en.strings] as Record<string, string>[];
    for (const [key, text] of Object.entries(words)) {
      if (text.length > LABEL_LENGTH) continue;
      const said = frenchSpaces(text);
      englishOf.set(said, [...(englishOf.get(said) ?? []), english[key] ?? key]);
    }
  }
  return englishOf.get(label) ?? [];
}

/**
 * A label kept from earlier, in the language of the screen NOW: the back
 * arrow's list holds the words of a tab as they were pressed, and EN or FR may
 * have been pressed since. A label the dictionary does not know stays as it is.
 */
export function inReaderLanguage(label: string): string {
  if (screenLang() === "fr" || label in fr.strings) return tr(label);
  return englishBehind(label)[0] ?? label;
}

/**
 * tr() with interpolation: same exact-English-key lookup, but
 * {{placeholders}} are filled from `vars` inside the translation (i18next),
 * so a French "Vu le {{date}} à {{time}}" keeps its word order.
 */
export function tv(label: string, vars: Record<string, string | number>): string {
  const out = i18n.t(keysOf(label), { defaultValue: label, ...vars });
  return typeof out === "string" ? out : label;
}

/**
 * tv() for a sentence that counts: one text for one, another for several, and
 * the reader's language decides which. English is singular at 1 alone; French is
 * singular at 0 too ("0 dossier"), so `n === 1 ? tv(a) : tv(b)` is wrong for it.
 *
 *   tn(n, "{{n}} file", "{{n}} files")
 *   tn(n, "1 active", "{{n}} active", "driver")   a word with a meaning of its own (trc)
 *
 * A text that writes the 1 itself never says "1" for none: French takes it with a
 * 0 in its place, « 0 brouillon ».
 */
export function tn(n: number, one: string, many: string, more: string | Record<string, string | number> = {}): string {
  const writesOne = /\b1\b/.test(one);
  const less = currentLocale().startsWith("fr") && Math.abs(n) < 2;
  const vars = { n: n.toLocaleString(currentLocale()) };
  const say = (label: string) => (typeof more === "string" ? trc(label, more, vars) : tv(label, { ...vars, ...more }));
  if (n === 0 && less && writesOne) {
    const said = say(one);
    if (said.match(/\b1\b/g)?.length === 1) return said.replace(/\b1\b/, "0");
  }
  return say(n === 1 || (less && !writesOne) ? one : many);
}

/**
 * tv() for a sentence with a bold word, a link or an icon in it: the sentence
 * stays whole, and French puts the piece where it belongs.
 *
 *   trx("Ask about {{screen}}, or anything else.", { screen: <b>{name}</b> })
 */
export function trx(label: string, pieces: Record<string, React.ReactNode>): React.ReactNode {
  const marked = Object.fromEntries(Object.keys(pieces).map((name) => [name, `\u0001${name}\u0001`]));
  return tv(label, marked)
    .split("\u0001")
    .map((part, i) => React.createElement(React.Fragment, { key: i }, i % 2 ? pieces[part] : part));
}

/**
 * tr() and tv() in a GIVEN language, whatever the app is set to. For the rare
 * surface whose language is the reader's, picked for them by someone else: a
 * questionnaire Praxis asked a person in French reads in French, buttons
 * included, on an app set to English (Feature Feedback, owner 22/12/2026).
 * Everything else follows the app's language through tr() and tv().
 */
export function trIn(lang: "en" | "fr", label: string, vars: Record<string, string | number> = {}): string {
  const out = i18n.t(keysOf(label, lang), { defaultValue: label, ...vars, lng: lang });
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

/** Words English titles leave small, as check-prose.mjs has them. */
const SMALL = new Set("a an the and but or nor for so yet as at by in of off on per to up via with from into over vs".split(" "));

/**
 * Words made from a code or a column ("IN_PROGRESS", "legal_name"), in the
 * reader's language. The dictionary may hold them in their context ("Open_state",
 * never the button's verb), as they are ("In progress"), or as the label a
 * screen gives them ("Legal Name"); they are looked for in that order. Lost in
 * all three, they stay in English.
 */
export function trWords(words: string, context = "state"): string {
  const said = trc(words, context);
  if (said !== words || !currentLocale().startsWith("fr")) return said;
  const title = words
    .split(" ")
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
  const label = tr(title);
  return label === title ? words : label;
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
