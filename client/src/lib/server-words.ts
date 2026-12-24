/**
 * What the server wrote, in the reader's language.
 *
 * The API, the shared rules (packages/shared) and the forms' library all write
 * English: "Client not found", "Expected number, received string". Their French
 * is in the dictionary like any other text. What differs is WHERE it is looked
 * up: nobody on a screen wrote the sentence, so nobody there can wrap it. It is
 * looked up once, where it arrives (every ApiError) and where it is shown
 * (`<Field error>`, `<ErrorState>`), and a screen passes it on as it is.
 * See doc/TRANSLATION_GUIDE.md, "What the server says".
 */
import { fr } from "./i18n-dict";
import { currentLocale, tr, trWords, tv } from "./i18n";

const inFrench = () => currentLocale().startsWith("fr");
const french = fr.strings as Record<string, string>;

/** `names` are its gaps in order; one the French does not repeat ("Expected number, received {{what}}") is not looked at. */
type Pattern = { key: string; names: string[]; words: number; text: RegExp };

/**
 * The dictionary's sentences with a gap in them, those that say most first. The
 * server fills the gap before it sends the sentence, so "Client CL-001 is on
 * hold" is found through "Client {{code}} is on hold". One with only a word or
 * two around its gaps ("{{name}} at {{time}}") would fit anything, so it is left out.
 */
let patterns: Pattern[] | null = null;
const MIN_LETTERS = 7;
/** Below this, only a name written with a capital goes in the gap: "Missing Taxpayer Card", and never "Missing attestation". */
const SURE = 8;

function allPatterns(): Pattern[] {
  if (patterns) return patterns;
  patterns = Object.keys(french)
    .filter((key) => key.includes("{{"))
    .map((key) => ({
      key,
      names: [...key.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]),
      words: key.replace(/\{\{\w+\}\}/g, "").replace(/[^\p{L}]/gu, "").length,
      text: new RegExp(`^${key.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\{\w+\}\}/g, "([^]+?)")}$`),
    }))
    .filter((p) => p.words >= MIN_LETTERS)
    .sort((a, b) => b.words - a.words);
  return patterns;
}

/**
 * The words of the English sentences that the French ones never write: "reason", "request", and not "transport".
 * The sentences are the French half's keys: a build leaves out what the English half repeats of them (config/dictionary-size.ts).
 */
let onlyEnglish: Set<string> | null = null;
function englishWords(): Set<string> {
  if (onlyEnglish) return onlyEnglish;
  const wordsIn = (texts: string[]) => new Set(texts.flatMap((t) => t.replace(/\{\{\w+\}\}/g, " ").toLowerCase().match(/\p{L}+/gu) ?? []));
  const inFrenchToo = wordsIn(Object.values(french));
  onlyEnglish = new Set([...wordsIn(Object.keys(french))].filter((w) => !inFrenchToo.has(w)));
  return onlyEnglish;
}
/** Words that hold an English sentence together. The ones that also stand inside a name: "Bank of Africa". */
const VERBS = new Set("a an this that these those is are was were be been has have had can cannot could must should will would may not no if than then when your you it its only still already".split(" "));
const LINKS = new Set("and or of the for to in on at by with from".split(" "));

/** Gaps the screens fill with a number: "{{n}} rejected" is a count, and never "Submission rejected".
 *  The same list as in scripts/french/server.js, which looks for the French of what the server says. */
const COUNTED = /^(n|count|total|days|hours|minutes|pct|percent)\d*$/;
const NUMBER = /^[+-]?\d[\d\s.,]*%?$/;

/**
 * Whether `text` is a name, a number or something a person typed. Otherwise it is
 * part of an English sentence, and the pattern swallowed words it does not
 * translate: "{{name}} is required" would answer "An override reason est requis".
 */
function isValue(text: string, gap: string, first: boolean): boolean {
  if (COUNTED.test(gap)) return NUMBER.test(text);
  if (/\p{Ll}{2}[.!?] \p{Lu}/u.test(text)) return false;
  if (trWords(text) !== text) return true;
  const words = text.split(/\s+/).map((w) => w.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, ""));
  const isName = (w?: string) => !!w && /^[\p{Lu}\d]/u.test(w);
  // A sentence starts with a capital, so its only word says nothing by having one: "Submission rejected".
  if (first && words.length === 1) return !englishWords().has(words[0].toLowerCase());
  return words.every((w, i) => {
    if (LINKS.has(w)) return isName(words[i - 1]) && isName(words[i + 1]);
    return !/^\p{Ll}/u.test(w) || (!VERBS.has(w) && !englishWords().has(w));
  });
}

/** "1,234,567.50" → "1 234 567,50". Anything else is a name, a code or a date, and is read as it is. */
function value(text: string): string {
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) {
    const decimals = text.split(".")[1]?.length ?? 0;
    return Number(text.replace(/,/g, "")).toLocaleString(currentLocale(), { minimumFractionDigits: decimals });
  }
  return trWords(text);
}

/** Few sentences are ever shown, and each is asked for again on every render. */
const known = new Map<string, string>();

/** The sentence in French, or null when the dictionary does not have it. */
function inDictionary(text: string): string | null {
  const capital = text.charAt(0).toUpperCase() + text.slice(1);
  for (const form of [text, `${text}.`, text.replace(/\.$/, ""), capital, `${capital}.`]) {
    if (Object.prototype.hasOwnProperty.call(french, form)) return tr(form);
  }
  for (const pattern of allPatterns()) {
    const { key, names, words } = pattern;
    const found = pattern.text.exec(text) ?? pattern.text.exec(capital);
    if (words < SURE && !found?.slice(1).every((v) => /^[\p{Lu}\d]/u.test(v))) continue;
    if (found && names.every((gap, i) => !french[key].includes(`{{${gap}}}`) || isValue(found[i + 1], gap, i === 0 && key.startsWith("{{"))))
      return tv(key, Object.fromEntries(names.map((name, i) => [name, value(found[i + 1])])));
  }
  return null;
}

/** A sentence the server or a rule wrote. One nobody has translated is shown as it came. */
export function serverWords(message: string): string;
export function serverWords(message: string | null | undefined): string | undefined;
export function serverWords(message: string | null | undefined): string | undefined {
  if (!message?.trim()) return message ?? undefined;
  if (!inFrench()) return message;
  let words = known.get(message);
  if (words === undefined) {
    if (known.size > 500) known.clear();
    words = inDictionary(message.trim()) ?? message;
    known.set(message, words);
  }
  return words;
}

/** "must be positive" → "Must be positive." */
function asSentence(message: string): string {
  const text = message.trim();
  if (!text) return text;
  const first = text.charAt(0).toUpperCase() + text.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
}

/** `lines.0.unit_price` → "Unit price"; `client_id` → "Client". */
function fieldName(key: string): string {
  const segment =
    key
      .split(".")
      .filter((s) => s && !/^\d+$/.test(s))
      .pop() ?? key;
  const words = segment
    .replace(/_id$/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
}

/** Predicates that need their subject in front: "Amount must be positive." */
const PREDICATE = /^(must|should|cannot|can't|is|are|has|have)\b/i;
/** Validator fragments that name no subject: "Base salary: expected number." */
const FRAGMENT =
  /^(required|invalid|expected|string must|number must|array must|too (small|big|long|short)|not a valid)\b/i;

/** A field's name in French, or null when the dictionary does not have it. "Date" is the same word in both. */
function nameInFrench(name: string): string | null {
  const said = trWords(name);
  const title = name.replace(/(?<= )\p{Ll}/gu, (letter) => letter.toUpperCase());
  return said !== name || [name, title].some((form) => Object.prototype.hasOwnProperty.call(french, form)) ? said : null;
}

/**
 * One field message, read as a sentence without its API key. English builds
 * the sentence around the field's name; French names the field, then says what
 * is wrong with it: « Prix unitaire : un nombre est attendu. » When the French
 * of either half is missing the whole sentence is said in English, never half of it.
 */
export function fieldSentence(key: string, message: string): string {
  const text = message.trim();
  if (!text) return "";
  const name = fieldName(key);
  const needsName = !!name && (PREDICATE.test(text) || FRAGMENT.test(text));
  const words = serverWords(text);
  const field = needsName ? nameInFrench(name) : "";
  if (inFrench() && words !== text && field !== null)
    return asSentence(needsName ? tv("{{field}}: {{problem}}", { field, problem: words.charAt(0).toLowerCase() + words.slice(1) }) : words);
  const lower = text.charAt(0).toLowerCase() + text.slice(1);
  // @french:keep the English reader, and a sentence with no French: the French was made above
  if (name && /^required\.?$/i.test(text)) return `${name} is required.`;
  if (!needsName) return asSentence(text);
  return asSentence(PREDICATE.test(text) ? `${name} ${lower}` : `${name}: ${lower}`);
}
