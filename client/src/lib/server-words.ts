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

type Pattern = { key: string; names: string[]; words: number; text: RegExp };

/**
 * The dictionary's sentences with a gap in them, those that say most first. The
 * server fills the gap before it sends the sentence, so "Client CL-001 is on
 * hold" is found through "Client {{code}} is on hold". One with only a word or
 * two around its gaps ("{{name}} at {{time}}") would fit anything, so it is left out.
 */
let patterns: Pattern[] | null = null;
const MIN_LETTERS = 8;

function allPatterns(): Pattern[] {
  if (patterns) return patterns;
  patterns = Object.keys(fr.strings)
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

/** Part of an English sentence rather than a name or a number: the pattern swallowed words it does not translate. */
const ENGLISH = /\p{Ll}{2}[.!?] \p{Lu}|\b(the|this|that|these|is|are|was|were|has|have|your|you|it|cannot|must|not)\b|^(The|This|That|These|Your|You|It|No) /u;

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
    const words = tr(form);
    if (words !== form) return words;
  }
  for (const { key, names, text: pattern } of allPatterns()) {
    const found = pattern.exec(text) ?? pattern.exec(capital);
    if (found && !found.slice(1).some((v) => ENGLISH.test(v)))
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

/**
 * One field message, read as a sentence without its API key. English builds
 * the sentence around the field's name; French names the field, then says what
 * is wrong with it: « Prix unitaire : un nombre est attendu. »
 */
export function fieldSentence(key: string, message: string): string {
  const text = message.trim();
  if (!text) return "";
  const name = fieldName(key);
  const needsName = !!name && (PREDICATE.test(text) || FRAGMENT.test(text));
  if (inFrench()) {
    const words = serverWords(text);
    return asSentence(
      needsName ? tv("{{field}}: {{problem}}", { field: trWords(name), problem: words.charAt(0).toLowerCase() + words.slice(1) }) : words,
    );
  }
  const lower = text.charAt(0).toLowerCase() + text.slice(1);
  // @french:keep the English reader only: the French was made above
  if (name && /^required\.?$/i.test(text)) return `${name} is required.`;
  if (!needsName) return asSentence(text);
  return asSentence(PREDICATE.test(text) ? `${name} ${lower}` : `${name}: ${lower}`);
}
