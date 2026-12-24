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
import { enumLabel } from "./format";
import { fr } from "./i18n-dict";
import { currentLocale, tr, trWords, tv } from "./i18n";

const inFrench = () => currentLocale().startsWith("fr");
const french = fr.strings as Record<string, string>;

/**
 * `names` are its gaps in order; one the French does not repeat ("Expected number, received {{what}}") is not looked at.
 * `piece` is its longest words between two gaps: a text without them is not this sentence, which is quicker to see than to match.
 */
type Pattern = { key: string; names: string[]; words: number; piece: string; text: RegExp };

/**
 * The dictionary's sentences with a gap in them, those that say most first. The
 * server fills the gap before it sends the sentence, so "Client CL-001 is on
 * hold" is found through "Client {{code}} is on hold". One with only a word or
 * two around its gaps ("{{name}} at {{time}}") would fit anything, so it is left out.
 */
let patterns: Pattern[] | null = null;
const MIN_LETTERS = 7;
/** The short ones that are looked for all the same: who sent it, one that starts with its label or with a name in quotes, and one whose gap takes only what the dictionary has. */
const SHORT = /^From \{\{who\}\}$|^[^{:]+: |^“\{\{task\}\}” |\{\{(record|event|field2)\}\}/;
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
      // Without its first letter, which may be a capital or not, and its full stop, which may not be there.
      piece: key.slice(key.startsWith("{{") ? 0 : 1).replace(/\.$/, "").split(/\{\{\w+\}\}/).reduce((a, b) => (b.length > a.length ? b : a)),
      // Its full stop is there or not, as for any text ("Client {{code}} is on hold", inDictionary).
      text: new RegExp(`^${key.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\{\w+\}\}/g, "([^]+?)").replace(/(\\\.|(?<=[^)?]))$/, "\\.?")}$`),
    }))
    .filter((p) => p.words >= MIN_LETTERS || SHORT.test(p.key))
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

/** "4 January 2027. In charge": where one sentence ends and the next begins, and never "S.A. Douala". */
const TWO_SENTENCES = /[\p{Ll}\d]{2}[.!?] \p{Lu}/u;

/**
 * Whether `text` is a name, a number or something a person typed. Otherwise it is
 * part of an English sentence, and the pattern swallowed words it does not
 * translate: "{{name}} is required" would answer "An override reason est requis".
 */
function isValue(text: string, gap: string, first: boolean): boolean {
  if (COUNTED.test(gap)) return NUMBER.test(text);
  if (TWO_SENTENCES.test(text)) return false;
  if (trWords(text) !== text) return true;
  if (/^(An?|The|Your|This|Its|Their) \p{Ll}/u.test(text)) return false;
  const words = text.split(/\s+/).map((w) => w.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, ""));
  const isName = (w?: string) => !!w && /^[\p{Lu}\d]/u.test(w);
  // A sentence starts with a capital, so its only word says nothing by having one: "Submission rejected".
  if (first && words.length === 1) return !englishWords().has(words[0].toLowerCase());
  return words.every((w, i) => {
    if (LINKS.has(w)) return isName(words[i - 1]) && isName(words[i + 1]);
    return !/^\p{Ll}/u.test(w) || (!VERBS.has(w) && !englishWords().has(w));
  });
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const WEEKDAYS = "Sun Mon Tue Wed Thu Fri Sat".split(" ");
/** "Tue, 1 Dec, 14:00", "25 November 2026": how the server writes a day in the line of an alert. */
const DAY = `(?:(${WEEKDAYS.join("|")})[a-z]*,? )?(\\d{1,2}) (${MONTHS.join("|")})[a-z]*(?: (\\d{4}))?(?:,? (\\d{2}:\\d{2}))?`;
const ONE_DAY = new RegExp(`^${DAY}$`);
/** A day that stands by itself in a line of facts: "Fire safety, Tue 5 Jan, 09:00, Meeting room." */
const A_DAY = new RegExp(`(?<=, )${DAY}(?=, |\\.?$)`, "g");

/** "2.5 days" → « 2,5 jours ». */
function wholeDays(text: string): string | null {
  const [, days] = /^(\d+(?:\.\d+)?) days?$/.exec(text) ?? [];
  return days ? `${Number(days).toLocaleString(currentLocale())} ${Number(days) < 2 ? "jour" : "jours"}` : null;
}

const DATE = "\\d{2}/\\d{2}/\\d{4}";
/** "08/12/2026 to 10/12/2026" → « du 08/12/2026 au 10/12/2026 », "on 08/12/2026" → « le 08/12/2026 ». */
function dates(text: string): string | null {
  const [, on, from, to] = new RegExp(`^(?:on (${DATE})|(${DATE}) to (${DATE}))$`).exec(text) ?? [];
  if (on) return tv("on {{date}}", { date: on });
  return from ? tv("{{from}} to {{to}}", { from, to }) : null;
}

/** « mardi 1er décembre à 14:00 » */
function dayInFrench(found: (string | undefined)[]): string {
  const [, weekday, day, month, year, time] = found;
  // 2023 started on a Sunday, so its first days are the week in order.
  const name = (options: Intl.DateTimeFormatOptions, m: number, d: number) => new Intl.DateTimeFormat("fr-FR", { ...options, timeZone: "UTC" }).format(Date.UTC(2023, m, d));
  return [
    weekday && name({ weekday: "long" }, 0, WEEKDAYS.indexOf(weekday) + 1),
    // @french:keep already French
    day === "1" || day === "01" ? "1er" : String(Number(day)),
    name({ month: "long" }, MONTHS.indexOf(month ?? ""), 1),
    year,
    time && `à ${time}`,
  ].filter(Boolean).join(" ");
}

/** "3 days", "2d 3h", "45m": how long something lasted → « 3 jours », « 2 j 3 h ». */
const elapsed = (text: string): string | null =>
  wholeDays(text) ?? (/^\d+[dhm]( \d+[hm])*$/.test(text) ? text.replace(/(\d+)([dhm])/g, (_, n, unit) => `${n} ${{ d: "j", h: "h", m: "min" }[unit as "d" | "h" | "m"]}`) : null);

/** The names Praxis gives a task or an event by itself (src/modules/dashboard/workspace/own-titles.js). */
const OWN_TITLES: [string, RegExp][] = [
  ["Price {{request}} for {{company}}", /^Price (?<request>\S*\d\S*|a request) for (?<company>\p{Lu}.*)$/su],
  ["Price {{request}}", /^Price (?<request>\S*\d\S*|a request)$/u],
  ["Follow up with {{person}}", /^Follow up with (?<person>\p{Lu}\S*(?: (?:\p{Lu}\S*|d[aeu]|van|von|la|le|el))*)$/u],
  ["Interview: {{person}} for {{post}}", /^Interview: (?<person>\p{Lu}.*?) for (?<post>.+)$/su],
  ["Interview: {{person}}", /^Interview: (?<person>\p{Lu}.*)$/su],
];

/** What a task or an event is called: a name of ours is said in French, one somebody typed stays as it is. */
function titleWords(text: string): string {
  for (const [key, title] of OWN_TITLES) {
    const { groups } = title.exec(text) ?? {};
    if (groups) return tv(key, { ...groups, request: groups.request === "a request" ? tr("a request") : groups.request });
  }
  return text;
}

/** "1,234,567.50 XAF" → "1 234 567,50 XAF", "ending 5521" → « se terminant par 5521 », a day or a number of days, or null when it is none. */
function figure(text: string): string | null {
  const day = ONE_DAY.exec(text);
  if (day) return dayInFrench(day);
  const said = wholeDays(text) ?? dates(text);
  if (said) return said;
  const [, hidden] = /^ending (\w{1,4})$/.exec(text) ?? [];
  if (hidden) return tv("ending {{digits}}", { digits: hidden });
  const [, digits, currency = ""] = /^(-?\d{1,3}(?:,\d{3})+(?:\.\d+)?)( [A-Z]{3})?$/.exec(text) ?? [];
  if (!digits) return null;
  const decimals = digits.split(".")[1]?.length ?? 0;
  return Number(digits.replace(/,/g, "")).toLocaleString(currentLocale(), { minimumFractionDigits: decimals }) + currency;
}

/** As inside a sentence: « Rôle modifié » → « rôle modifié », and « IBAN » as it is. */
const small = (text: string): string => text.replace(/^\p{Lu}(?!\p{Lu})/u, (letter) => letter.toLowerCase());

const JOINTS: Record<string, string> = { ", ": ", ", " and ": " et ", " or ": " ou " };

/**
 * "Draft, Active or Archived", "Pick-up Address (Douala) and 2 more": the app's own words, one after the other, each
 * with what a person typed for it. A number or an acronym is the same in both languages: "NIU", "SLS-2027-0012".
 * Null when one of them has no French.
 */
function listWords(text: string): string | null {
  const said = text.split(/(, | and | or )(?![^(]*\))/).map((part, i) => {
    if (i % 2) return JOINTS[part];
    const [, words = part, typed = ""] = /^([^(]+)( \([^]*\))$/.exec(part) ?? [];
    const [, more] = /^(\d+) more$/.exec(words) ?? [];
    const name = more ? tv("{{n}} more", { n: more }) : nameInFrench(words) ?? (/\p{Ll}/u.test(words) ? null : words);
    return name === null ? null : name + typed;
  });
  return said.every((s) => s !== null) ? said.join("") : null;
}

/**
 * What a record goes by, after its kind: "FA-2026-0012, Acme". A draft has no number yet and goes by who it is
 * for ("for Acme"); leave or a contract ends with its state ("Estelle Manga, Annual leave, approved").
 */
function named(text: string): string {
  const [, name = text, state] = /^([^]+), ([a-z][a-z_]+)$/.exec(text) ?? [];
  const known = name.startsWith("for ") ? tv("for {{name}}", { name: name.slice(4) }) : trWords(name);
  return state ? `${known}, ${small(enumLabel(state.toUpperCase()))}` : known;
}

/** "Client · Cimencam · Credit limit: 0 to 5,000,000": a change waiting for its approval (change-request.service.js). */
function changeWords(kind: string, name: string, change: string): string | null {
  const whose = french[`${kind}_change`];
  const said = change.split(/; (?=\p{Lu})/u).map(inDictionary);
  return whose && said.every((s) => s !== null) ? `${whose} ${name} (${said.map((s) => small(s ?? "")).join(" ; ")})` : null;
}

/**
 * A record as an alert names it, its kind and then what a person knows it by: "Quotation QT-2026-0042, Acme"
 * → « devis QT-2026-0042, Acme ». The kinds are the nouns of src/shared/notifications/record-label.js, in the
 * dictionary as "Quotation_record". What is being decided can come first: "Cash count: Treasury account 1a2b3c4d".
 * Null for anything else.
 */
function recordWords(text: string): string | null {
  const [, party, who, change] = /^change ([^·]+) · ([^]+?) · ([^]+)$/i.exec(text) ?? [];
  if (change) return changeWords(party, who, change);
  const [, decision, about] = /^([^:]+): ([^]+)$/.exec(text) ?? [];
  const [label, record] = about ? [recordWords(decision), recordWords(about)] : [null, null];
  if (label && record) return record.startsWith(label) ? record : `${label} (${record})`;
  const words = text.split(" ");
  for (let n = Math.min(words.length, 5); n > 0; n -= 1) {
    const kind = words.slice(0, n).join(" ");
    const said = french[`${kind.charAt(0).toUpperCase()}${kind.slice(1)}_record`];
    if (said) return n === words.length ? said : `${said} ${named(words.slice(n).join(" "))}`;
  }
  return null;
}

/** What goes in a gap of the French sentence, or null when the words found there are not what the gap stands for. */
function filling(text: string, gap: string, first: boolean): string | null {
  if (gap === "record") return recordWords(text);
  if (gap === "list") return listWords(text);
  if (/^field\d*$/.test(gap)) return nameInFrench(text);
  // A name Praxis ships or one the company typed: "Annual leave", "First half review 2026".
  if (gap === "called") return TWO_SENTENCES.test(text) ? null : trWords(text);
  if (gap === "task") return titleWords(text);
  if (gap === "elapsed") return elapsed(text);
  // A day and nothing else: "Tue 1 Dec, 14:00", never "Tue 1 Dec, 14:00 · Douala office".
  if (gap === "onday") return ONE_DAY.test(text) ? figure(text) : null;
  // A name as somebody typed it, before a colon, so never two sentences in one: "SLS-2026-0042, Kribi Wood Exports: …"
  if (gap === "named") return text.includes(": ") ? null : text;
  // A reason, a name: the words of whoever typed them, in the language they typed them in.
  if (/^typed\d*$/.test(gap)) return text;
  // Who has it now: a person, or whoever holds a role ("the CEO / Executive").
  if (gap === "holder" && text.startsWith("the ")) return tr(text.slice(4));
  // What happened to a record: "Role changed".
  if (gap === "event") {
    const said = nameInFrench(text);
    return said && !first ? small(said) : said;
  }
  return figure(text) ?? (isValue(text, gap, first) ? trWords(text) : null);
}

/** What keeps the parts of one line of an alert apart. */
const PARTS = " · ";

/** Few sentences are ever shown, and each is asked for again on every render. */
const known = new Map<string, string>();

/** The sentence in French, or null when the dictionary does not have it. */
function inDictionary(text: string): string | null {
  const capital = text.charAt(0).toUpperCase() + text.slice(1);
  for (const form of [text, `${text}.`, text.replace(/\.$/, ""), capital, `${capital}.`]) {
    if (Object.prototype.hasOwnProperty.call(french, form)) return tr(form);
  }
  for (const pattern of allPatterns()) {
    const { key, names, words, piece } = pattern;
    if (!text.includes(piece)) continue;
    const found = pattern.text.exec(text) ?? pattern.text.exec(capital);
    if (!found || (words < SURE && !SHORT.test(key) && !found.slice(1).every((v) => /^[\p{Lu}\d]/u.test(v)))) continue;
    const said = names.map((gap, i) => (french[key].includes(`{{${gap}}}`) ? filling(found[i + 1], gap, i === 0 && key.startsWith("{{")) : ""));
    if (said.every((v) => v !== null)) return tv(key, Object.fromEntries(names.map((name, i) => [name, said[i] ?? ""])));
  }
  return null;
}

/**
 * Several sentences, each found by itself. One that is not leaves them all in English. What somebody typed may
 * be several sentences too, so a piece takes in as many as it needs: "Note: Plans changed. See you Monday."
 */
function sentenceBySentence(text: string): string | null {
  const parts = text.split(/(?<=[.!?]) (?=[\p{Lu}\d"“«])/u);
  const found = new Map<string, string | null>();
  const pieceOf = (i: number, end: number): string | null => {
    const at = `${i}-${end}`;
    if (!found.has(at)) found.set(at, inDictionary(parts.slice(i, end).join(" ")));
    return found.get(at) ?? null;
  };
  const from = (i: number): string | null => {
    if (i === parts.length) return "";
    for (let end = i + 1; end <= parts.length; end += 1) {
      const said = pieceOf(i, end);
      const rest = said === null ? null : from(end);
      if (rest !== null) return `${stopped(said)} ${rest}`.trim();
    }
    return null;
  };
  // A line this long is a message somebody wrote.
  return parts.length < 2 || parts.length > 20 ? null : from(0);
}
const stopped = (text: string | null): string => (/[.!?…]$/.test(text ?? "") ? text ?? "" : `${text}.`);

/** A sentence the server or a rule wrote. One nobody has translated is shown as it came. */
export function serverWords(message: string): string;
export function serverWords(message: string | null | undefined): string | undefined;
export function serverWords(message: string | null | undefined): string | undefined {
  if (!message?.trim()) return message ?? undefined;
  if (!inFrench()) return message;
  let words = known.get(message);
  if (words === undefined) {
    if (known.size > 500) known.clear();
    words = inDictionary(message.trim()) ?? sentenceBySentence(message.trim()) ?? message;
    known.set(message, words);
  }
  return words;
}

/** "Invoice posted: FA-2026-0012, Acme (1,250,000 XAF). From Paul Atiock (paul@goum.cm).": the title again, then the record. */
function standardLine(title: string, heading: string, body: string): string | null {
  if (heading === title || !body.startsWith(title)) return null;
  const [, line = body, who] = /^([^]*?[.!?]) From ([^]+)\.$/.exec(body) ?? [];
  const found = /^(?:: ([^]*?))?(?: \(([\d,.]+ [A-Z]{3})\))?\.?$/.exec(line.slice(title.length));
  if (!found) return null;
  const [, record, amount] = found;
  // One nobody could read goes by its kind and the start of its id: "Contact enquiry 87817c1a".
  const unread = record && /^[^,:]+ [\da-f]{8}$/.test(record) ? recordWords(record) : null;
  const what = record ? tv("{{label}}: {{value}}", { label: heading, value: unread ?? named(record) }) : heading;
  const all = stopped(amount ? `${what} (${figure(amount) ?? amount})` : what);
  return who ? `${all} ${stopped(tv("From {{who}}", { who }))}` : all;
}

/** The alerts whose line is what somebody wrote, a message or the name of a task, and what the app says there when a message has no words. */
const TYPED = /^(comms\.(message_posted|mentioned)|client_message\.received|task\.assigned)$/;
const OURS = /^(?:[^:]+: )?(?:Sent|Shared) (?:a|an|\d+) [a-z ]+$/;

/** A line of names and days, with no sentence in it: "“Weekly meeting”, Tue 1 Dec, 14:00, Douala office." */
function factsLine(line: string): string {
  const [, name] = new RegExp(`^([^]+?), ${DAY}(?=, |\\.?$)`).exec(line) ?? [];
  if (!name) return line;
  const [, quoted] = /^“([^”]+)”$/.exec(name) ?? [];
  const said = quoted ? `« ${titleWords(quoted)} »` : titleWords(name);
  return said + line.slice(name.length).replace(A_DAY, (...found) => dayInFrench(found));
}

/** Their line is the kind of leave or the contract's number, then its state: "Annual leave, approved." */
const STATED = /^(Leave request|Contract): /;

/**
 * An alert of the bell. The server puts its line together in English (src/shared/notifications/notify-events.js):
 * a sentence, its title again with the record it is about, or parts kept apart by " · ". A part nobody
 * translated is a name, or what a client typed. So is a line of a word or two: a message, the name of a task.
 */
export function alertWords(title: string, body?: string | null, event?: string | null): { title: string; body: string | undefined } {
  const heading = serverWords(title);
  const line = body?.trim();
  if (!line || !inFrench()) return { title: heading, body: line };
  if (TYPED.test(event ?? "")) return { title: heading, body: OURS.test(line) ? serverWords(line) : titleWords(line) };
  if (STATED.test(title)) return { title: heading, body: stopped(named(line.replace(/\.$/, ""))) };
  if (!/[.!?]$/.test(line) && !line.includes(PARTS) && line.split(/\s+/).length < 3) return { title: heading, body: line };
  const said = serverWords(line);
  if (said !== line) return { title: heading, body: said };
  const parts = line.split(PARTS).map((part) => figure(part) ?? serverWords(part)).join(PARTS);
  return { title: heading, body: standardLine(title, heading, line) ?? (parts === line ? factsLine(line) : parts) };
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
  const capital = name.charAt(0).toUpperCase() + name.slice(1);
  return said !== name || [name, title, capital].some((form) => Object.prototype.hasOwnProperty.call(french, form)) ? said : null;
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
    return asSentence(needsName ? tv("{{field}}: {{problem}}", { field, problem: small(words) }) : words);
  const lower = text.charAt(0).toLowerCase() + text.slice(1);
  // @french:keep the English reader, and a sentence with no French: the French was made above
  if (name && /^required\.?$/i.test(text)) return `${name} is required.`;
  if (!needsName) return asSentence(text);
  return asSentence(PREDICATE.test(text) ? `${name} ${lower}` : `${name}: ${lower}`);
}
