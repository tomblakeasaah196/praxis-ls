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
import { moduleNames } from "@shared";
import { enumLabel } from "./format";
import { fr } from "./i18n-dict";
import { currentLocale, tn, tr, trc, trWords, tv } from "./i18n";
import { accountCategoryName, documentTypeName, permissionName, roleName } from "./names";
import { containerWords } from "./record-label";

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
const SHORT = /^From \{\{who\}\}$|^Cost on \{\{ref\}\}$|^[^{:]+: |^“\{\{(typed|task)\}\}” |\{\{(record|event|field2)\}\}/;
/** Below this, only a name written with a capital goes in the gap: "Missing Taxpayer Card", and never "Missing attestation". */
const SURE = 8;

function allPatterns(): Pattern[] {
  if (patterns) return patterns;
  patterns = Object.keys(french)
    // The names of Praxis's own tasks are read by titleWords, which knows where a name ends.
    .filter((key) => key.includes("{{") && !OWN_TITLES.some(([title]) => title === key))
    .map((key) => ({
      key,
      names: [...key.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]),
      words: key.replace(/\{\{\w+\}\}/g, "").replace(/[^\p{L}]/gu, "").length,
      // Without its first letter, which may be a capital or not, and its full stop, which may not be there.
      piece: key.slice(key.startsWith("{{") ? 0 : 1).replace(/\.$/, "").split(/\{\{\w+\}\}/).reduce((a, b) => (b.length > a.length ? b : a)),
      // Its full stop is there or not, as for any text ("Client {{code}} is on hold", inDictionary), and is no part of
      // a name that ends it: "Missing {{name}}" is found in "Missing Taxpayer Card. Legal name not set."
      // Words between brackets are the last ones, whole: "Cimencam (Cameroun) SA (similar name (62%), same phone)".
      text: new RegExp(
        `^${key
          .replace(/[.*+?^$()|[\]\\]/g, "\\$&")
          .replace(/\{\{\w+\}\} \\\(\{\{\w+\}\}\\\)/g, "([^]+) \\(((?:[^()]|\\([^()]*\\))+)\\)")
          .replace(/\{\{\w+\}\}/g, "([^]+?)")
          .replace(/(\\\.|(?<=[^)?]))$/, "\\.?")}${key.endsWith("}}") ? "(?:(?<!\\.)\\.)?" : ""}$`,
      ),
    }))
    .filter((p) => p.words >= MIN_LETTERS || SHORT.test(p.key))
    // Of two that say as much, the one that cuts the sentence finer: "back with {{person}}: {{typed}}" before "back with {{person}}".
    .sort((a, b) => b.words - a.words || b.names.length - a.names.length);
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

/** They end with a full stop and no sentence does: "Ets. Kamga", "Mrs. Ngo", "Paul N. Atangana", "Kamga S.A. Douala". */
const SHORTENED = "(?<![\\p{L}\\d])(?:\\p{Lu}|Ets|Éts|Sté|Ste|St|Soc|Cie|Co|Mr|Mrs|Ms|Mme|Mlle|Dr|Pr|Prof|Capt|No)";
/** Two sentences where one name or one date is looked for: "Paul Ndi. Open it", "4 January 2027. In charge", and never "J. Mbarga". */
const TWO = new RegExp(`(?:\\p{Ll}{2}|\\d{2})(?<!${SHORTENED})[.!?] \\p{Lu}`, "u");
/** Between two sentences. */
const NEXT = new RegExp(`(?<=[.!?])(?<!${SHORTENED}\\.) (?=[\\p{Lu}\\d"“])`, "u");

/** Gaps the screens fill with a number: "{{n}} rejected" is a count, and never "Submission rejected".
 *  The same list as in scripts/french/server.js, which looks for the French of what the server says. */
const COUNTED = /^(n|count|total|days|hours|minutes|pct|percent)\d*$/;
const NUMBER = /^[+-]?\d[\d\s.,]*%?$/;
/** An amount has a figure in it: "{{amount}} requested" is money, and never "Passport requested". Also in scripts/french/server.js. */
const AMOUNT = /^amount\d*$/;

/**
 * Whether `text` is a name, a number or something a person typed. Otherwise it is
 * part of an English sentence, and the pattern swallowed words it does not
 * translate: "{{name}} is required" would answer "An override reason est requis".
 */
function isValue(text: string, gap: string, first: boolean): boolean {
  if (COUNTED.test(gap)) return NUMBER.test(text);
  if (AMOUNT.test(gap) && /\p{L}/u.test(text) && !/\d/.test(text)) return false;
  if (TWO.test(text)) return false;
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

// @french:keep the server's own abbreviations, looked for and never shown
const DAYS = "Mon Tue Wed Thu Fri Sat Sun".split(" ");
// @french:keep the server's own abbreviations, looked for and never shown
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const WHEN = `(?:(${DAYS.join("|")})[a-z]*,? )?(\\d{1,2}) (${MONTHS.join("|")})([a-z]*)(?: (\\d{4}))?(,? \\d{2}:\\d{2})?`;
const MOMENT = new RegExp(`^${WHEN}$`);
/** A day that stands by itself in a line of facts: "Fire safety, Tue 5 Jan, 09:00, Meeting room." */
const A_MOMENT = new RegExp(`(?<=, )${WHEN}(?=, |\\.?$)`, "g");

/** "Tue 1 Dec, 14:00" → « mar. 1 déc., 14:00 », as the server writes a day in a sentence, or null. */
function moment(text: string): string | null {
  const [, weekday, day, month, rest = "", year, time = ""] = MOMENT.exec(text) ?? [];
  if (!day) return null;
  // The first of January 2024 was a Monday, and 2024 has a 29 February.
  const said = (at: Date, how: Intl.DateTimeFormatOptions) => at.toLocaleDateString(currentLocale(), { ...how, timeZone: "UTC" });
  const name = weekday ? `${said(new Date(Date.UTC(2024, 0, 1 + DAYS.indexOf(weekday))), { weekday: "short" })} ` : "";
  const date = new Date(Date.UTC(Number(year ?? 2024), MONTHS.indexOf(month), Number(day)));
  // « 1er décembre », and never « 1 décembre ».
  const first = (words: string) => (day === "1" && currentLocale().startsWith("fr") ? words.replace(/^1 /, "1er ") : words);
  return name + first(said(date, { day: "numeric", month: rest.length > 1 ? "long" : "short", ...(year ? { year: "numeric" } : {}) })) + time;
}

/** "2.5 days" → « 2,5 jours ». */
function wholeDays(text: string): string | null {
  const [, days] = /^(\d+(?:\.\d+)?) days?$/.exec(text) ?? [];
  return days ? `${Number(days).toLocaleString(currentLocale())} ${Number(days) < 2 ? "jour" : "jours"}` : null;
}

const DATE = "\\d{2}/\\d{2}/\\d{4}";
/** "08/12/2026 to 10/12/2026" → « du 08/12/2026 au 10/12/2026 », "on 08/12/2026" → « le 08/12/2026 ». */
function dates(text: string): string | null {
  const [, on, from, to] = new RegExp(`^(?:on (${DATE})|(${DATE}) to (${DATE}))$`).exec(text) ?? [];
  if (on) return tv("on {{day}}", { day: on });
  return from ? tv("{{from}} to {{to}}", { from, to }) : null;
}

/** "3 days", "2d 3h", "45m": how long something lasted → « 3 jours », « 2 j 3 h ». */
const elapsed = (text: string): string | null =>
  wholeDays(text) ?? (/^\d+[dhm]( \d+[hm])*$/.test(text) ? text.replace(/(\d+)([dhm])/g, (_, n, unit) => `${n} ${{ d: "j", h: "h", m: "min" }[unit as "d" | "h" | "m"]}`) : null);

/** The names Praxis gives a task or an event by itself (src/modules/dashboard/workspace/own-titles.js). */
const OWN_TITLES: [string, RegExp][] = [
  ["Answer the message from {{party}}", /^Answer the message from (?<party>.+)$/su],
  ["Complete the new file {{file}} for {{party}}", /^Complete the new file (?<file>\S*\d\S*) for (?<party>.+)$/su],
  ["Confirm the payment from {{party}}", /^Confirm the payment from (?<party>.+)$/su],
  ["Check the answer from {{party}}", /^Check the answer from (?<party>.+)$/su],
  ["Check the document from {{party}}", /^Check the document from (?<party>.+)$/su],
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
    // What stands there when the record has no name: "a request", "a client".
    if (groups) return tv(key, Object.fromEntries(Object.entries(groups).map(([gap, said]) => [gap, /^a (request|client)$/.test(said) ? tr(said) : said])));
  }
  return text;
}

/** "January 2027", or a payroll's "2027-01" → « janvier 2027 ». */
function monthWords(text: string): string | null {
  const [, y, m] = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(text) ?? [];
  if (m) return monthWords(`${MONTHS[Number(m) - 1]} ${y}`);
  const [, name, year] = /^(\p{Lu}\p{Ll}{2})\p{Ll}* (\d{4})$/u.exec(text) ?? [];
  if (!name || !MONTHS.includes(name)) return null;
  return new Date(Date.UTC(Number(year), MONTHS.indexOf(name), 1)).toLocaleDateString(currentLocale(), { month: "long", year: "numeric", timeZone: "UTC" });
}

/** The server keeps an amount on one line with no-break spaces ("1,250,000 XAF"), and the dictionary is typed with ordinary ones. */
const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, " ");

/** "1,234,567.50 XAF" → "1 234 567,50 XAF", "0.87" → "0,87", "500 EUR", a day, "ending 5521" → « se terminant par 5521 », or null when it is none of them. */
function figure(text: string): string | null {
  const day = moment(text) ?? monthWords(text) ?? wholeDays(text) ?? dates(text);
  if (day) return day;
  const [, hidden] = /^ending (\w{1,4})$/.exec(text) ?? [];
  if (hidden) return tv("ending {{digits}}", { digits: hidden });
  const [, digits, currency = ""] = /^(-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+|(?= [A-Z]{3}$)))( [A-Z]{3})?$/.exec(text) ?? [];
  if (!digits) return null;
  const decimals = digits.split(".")[1]?.length ?? 0;
  return Number(digits.replace(/,/g, "")).toLocaleString(currentLocale(), { minimumFractionDigits: decimals }) + currency.replace(" ", "\u00a0");
}

/** What keeps the parts of one line of an alert apart. */
const PARTS = " · ";

/** As inside a sentence: « Rôle modifié » → « rôle modifié », and « IBAN » as it is. */
const small = (text: string): string => text.replace(/^\p{Lu}(?!\p{Lu})/u, (letter) => letter.toLowerCase());

/**
 * One of the names in a list, with what a person typed for it: "Pick-up Address (Douala)". A name can hold a bracket of
 * its own ("Volume (CBM)"), so it is looked for whole first. Null when it has no French.
 */
function oneOf(part: string): string | null {
  const whole = asWritten(part);
  if (whole !== null) return whole;
  const [, words = part, typed = ""] = /^([^(]+)( \([^]*\))$/.exec(part) ?? [];
  const [, count, rest] = /^(\d+) (more|others?)$/.exec(words) ?? [];
  const more = rest === "more" ? tv("{{n}} more", { n: count }) : tn(Number(count), "{{n}} other", "{{n}} others");
  // "at least 8 characters" is a sentence with a gap, and no name.
  const name = count ? more : asWritten(words) ?? (/\d/.test(words) ? inDictionary(words) : null);
  return name === null ? null : name + typed;
}

/** "identical name" in the middle of a sentence: « nom identique », from "Identical name" or from the title "Identical Name". */
function asWritten(words: string): string | null {
  if (!/^\p{Ll}/u.test(words)) return nameInFrench(words);
  const said = nameInFrench(words) ?? nameInFrench(words.charAt(0).toUpperCase() + words.slice(1));
  return said && small(said);
}

const JOINTS: Record<string, string> = { ", ": ", ", " and ": " et ", " or ": " ou " };
const COMMAS = /(, )(?![^(]*\))/;
const AND_OR = /( and | or )(?![^(]*\))/;

/**
 * "Draft, Active or Archived": the app's own words, one after the other, or null when one of them has no French.
 * A name can hold an "or" of its own ("leads or meetings (2)"), so each is looked for whole before it is cut there.
 * A number or an acronym is the same in both languages: "NIU", "SLS-2027-0012".
 */
function listWords(text: string, joint: RegExp = COMMAS): string | null {
  const cut = (part: string) => (joint === COMMAS && AND_OR.test(part) ? listWords(part, AND_OR) : null);
  const same = (part: string) => (/\p{Ll}/u.test(part.replace(/ \([^]*\)$/, "")) ? null : part);
  const said = text.split(joint).map((part, i) => (i % 2 ? JOINTS[part] : oneOf(part) ?? cut(part) ?? same(part)));
  return said.every((s) => s !== null) ? said.join("") : null;
}

/** "Missing Taxpayer Card, NIU awaiting digital scan": what is still wrong, each a sentence of its own. Null when one has no French. */
function faultWords(text: string, between: RegExp | string = /, (?![^(]*\))/, joint = ", "): string | null {
  const said = text.split(between).map(problemWords);
  return said.every((s) => s !== null) ? said.join(joint) : null;
}

/** "BANK, MOBILE_MONEY, CASH": what a cell of an Excel template takes, in the words of the French template ("BANK_cell"). */
const cellWords = (text: string): string => text.split(", ").map((code) => french[`${code}_cell`] ?? code).join(", ");

/** The "and" the server writes in a list of names: the one before the count of the rest, or before the last name. */
const BEFORE_REST = / and (?=\d+ (?:more|others?)$)/;
const BEFORE_LAST = / and (?![^(]*\))/;

/**
 * "Commodity, Our Own Field and 2 more": names Praxis ships or the company chose, which stay as it wrote them. One can
 * hold an "and" of its own ("Crane and Lifting"): where two could be the server's, those names are left as they came.
 */
function namesOf(text: string, joint: RegExp, french: (name: string) => string | null = oneOf): string {
  const names = text.split(/, (?![^(]*\))/);
  const last = names.pop() ?? "";
  // "Tax and Legal Registrations" is one name, and not two.
  const ends = oneOf(last) === null ? last.split(joint) : [last];
  const say = (name: string) => french(name) ?? oneOf(name) ?? name;
  return [...names.map(say), ends.length === 2 ? ends.map(say).join(JOINTS[" and "]) : say(last)].join(", ");
}

/** "Awa Ngono, Paul Atiock (a KPI has no weight) and 2 others": who, what is said of them, and how many more. */
const people = (text: string): string | null =>
  TWO.test(text)
    ? null
    : text
        .replace(/ and (\d+) (?:others?|more)$/, (_, n: string) => ` ${tn(Number(n), "and {{n}} other", "and {{n}} others")}`)
        .replace(/ and /g, JOINTS[" and "])
        .replace(/\((\p{Ll}[^)]*)\)/gu, (_, said: string) => `(${small(inDictionary(said) ?? said)})`);

/** What a refusal of the server says inside a sentence of its own, in French when it has some. */
const why = (text: string): string | null => {
  const said = inDictionary(text) ?? sentenceBySentence(text, false);
  if (said) return small(said);
  // Its next sentence may be one of ours: "Pick an entity. Press Open File when this is settled."
  return text.split(NEXT).slice(1).some((s) => inDictionary(s) !== null) ? null : text;
};

/**
 * What a record goes by, after its kind: "FA-2026-0012, Acme". A draft has no number yet and goes by who it is
 * for ("for Acme"), a purchase request by who asked and what for ("by Estelle Manga, paper"); leave or a contract
 * ends with its state ("Estelle Manga, Annual leave, approved").
 */
function named(text: string): string {
  if (text.startsWith("by ")) return tv("by {{name}}", { name: text.slice(3) });
  const [, name = text, state] = /^([^]+), ([a-z][a-z_]+)$/.exec(text) ?? [];
  // A payment request says how much it is for as well: "for SLAS-OPS-2026-0001, 250,000 XAF".
  const [, who = name.slice(4), sum] = /^for ([^]+), (-?[\d,.]+[ \u00a0][A-Z]{3})$/.exec(name) ?? [];
  const known = name.startsWith("for ")
    ? tv("for {{name}}", { name: [tr(containerWords(who)), sum && (figure(sum.replace("\u00a0", " ")) ?? sum)].filter(Boolean).join(", ") }) : name;
  return state ? `${known}, ${small(enumLabel(state.toUpperCase()))}` : known;
}

/**
 * A leave request goes by its person, the kind of leave and its state: "Estelle Manga, Annual leave, requested".
 * The kind is one Praxis ships, said as the Leave screens say it, or one the company named.
 */
const leave = (text: string): string => text.replace(/(^|, )([^,]+)(?=, [a-z_]+$)/, (_, before: string, kind: string) => before + tr(kind));

/** « de Nadège », « d'Estelle », « d'Yves » and « de Yann ». */
const ofWhom = (name: string): string => (/^([aeiouh]|y(?![aeiou]))/i.test(name.normalize("NFD")) ? "d'" : "de ") + name;

/**
 * The same request inside a sentence, after « demande de congé »: "Estelle Manga, Annual leave, requested" →
 * « d'Estelle Manga, congé annuel ». It says neither "Leave", which is what it is a request for, nor "requested".
 */
function whoseLeave(text: string): string | null {
  const [, who, kind, state] = /^([^,]+)(?:, ([^,]+))?, ([a-z_]+)$/.exec(text) ?? [];
  if (!who || who === "Mission") return null;
  const type = !kind || kind === "Leave" || kind === "Mission" ? "" : tr(kind);
  const parts = [ofWhom(who), type === kind ? type : small(type)];
  if (state !== "requested") parts.push(small(enumLabel(state.toUpperCase(), "request")));
  return parts.filter(Boolean).join(", ");
}

/** "Driving licence 1234 · Paul Ndongo": the type of document is one Praxis ships, or one the company named. Its number and whose it is stay as they are. */
function paperWords(text: string): string {
  const [what, ...whose] = text.split(PARTS);
  if (!whose.length) return text;
  const words = what.split(" ");
  const types = words.map((_, i) => words.slice(0, words.length - i).join(" "));
  const type = types.find((name) => documentTypeName(name) !== name);
  return type ? [documentTypeName(type) + what.slice(type.length), ...whose].join(PARTS) : text;
}

/** A mission, « demande de mission » and never « de congé »: "Estelle Manga, Mission, requested" → « Estelle Manga, demandée ». */
function mission(text: string): string | null {
  const [, who = "Mission", state] = /^(?:([^]+), )?Mission, ([a-z]+)$/.exec(text) ?? [];
  return state ? `${who}, ${small(trc(state.charAt(0).toUpperCase() + state.slice(1), "request"))}` : null;
}

/** "Bank Name: Ecobank to UBA; IBAN: None to ending 0142": each part of what a change asks for, or null when one has no French.
 *  It says what the record becomes, then what it was, as the French the server keeps does (change-request.service.js, describeFr). */
function changeParts(change: string): string[] | null {
  const said = change.split(/; (?=\p{Lu})/u).map((part) => inDictionary(part));
  return said.every((s): s is string => s !== null) ? said : null;
}

/** "Client · Cimencam · Credit limit: 0 to 5,000,000": a change waiting for its approval (change-request.service.js). */
function changeWords(kind: string, name: string, change: string): string | null {
  const whose = french[`${kind}_change`];
  const said = changeParts(change);
  return whose && said ? `${whose} ${name}, ${said.map(small).join(" ; ")}` : null;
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
  // What is decided may hold a colon of its own: "Payment request, step 1: check: Payment request CSH-2027-0001".
  for (let at = text.indexOf(": "); at > 0; at = text.indexOf(": ", at + 2)) {
    const [label, record] = [recordWords(text.slice(0, at)), recordWords(text.slice(at + 2))];
    if (label && record) return record.startsWith(label) ? record : `${label} (${record})`;
  }
  const [, spent, amount] = /^([^]+) \((-?[\d,.]+)\)$/.exec(text) ?? [];
  const costly = amount ? recordWords(spent) : null;
  if (costly) return `${costly} (${figure(amount) ?? amount})`;
  const words = text.split(" ");
  for (let n = Math.min(words.length, 5); n > 0; n -= 1) {
    const kind = words.slice(0, n).join(" ");
    const said = french[`${kind.charAt(0).toUpperCase()}${kind.slice(1)}_record`];
    const name = words.slice(n).join(" ");
    const away = kind === "Leave request" ? mission(name) : null;
    const whose = kind === "Leave request" ? whoseLeave(name) : null;
    if (away) return `${french["Mission request_record"]} ${whose ?? away}`;
    if (whose) return `${said} ${whose}`;
    const month = kind === "Payroll run" ? monthWords(name) : null;
    if (month) return `${said} ${ofWhom(month)}`;
    if (said) return name ? `${said} ${named(name)}` : said;
  }
  return null;
}

/** In an alert, whoever did it and whoever it is about. "Sunday answered a query" is a colleague, not a day. */
const PEOPLE = /^(name|who|company|client|party|person|moved)\d*$/;

/** What stands there when the server has no name to give. */
const NOBODY = /^(an? (employee|client|colleague|invitee)|someone)$/i;
/** What a person wrote, in the words they wrote it: "Reason: Not now" is never the « Plus tard » of a button. */
const WRITTEN = /^(reason|note|text)\d*$/;

/** A reason, a name: the words of whoever typed them, in the language they typed them in, on as many lines as they took. */
const TYPED_IN = /^typed\d*$/;

/** A code of the server's, or several: "PARTIALLY_SIGNED". Said by its name, as the screens say it. */
const CODED = /^(status|docType|doc_type|presetCode|VALID_STATUS|why)$/;
const CODES = /^[A-Z][A-Z0-9_]{2,}(, [A-Z][A-Z0-9_]{2,})*$/;

/** What a record was and what it becomes. A credit limit is in francs, which its English does not say. */
const MOVES = /^(was|now|francs2?)$/;

/** What goes in a gap of the French sentence, or null when the words found there are not what the gap stands for. */
function filling(text: string, gap: string, first: boolean, alert: boolean): string | null {
  // At the start of a sentence, a line above or an open quotation mark says that it began before these words.
  if (TYPED_IN.test(gap)) return first && /[\n«“]/.test(text) ? null : text;
  if (text.includes("\n")) return null;
  if (gap === "record") return recordWords(text);
  if (MOVES.test(gap) && text === "None") return small(tr("None"));
  if (gap.startsWith("francs")) return figure(`${text} XAF`);
  if (gap === "list" || gap === "missing" || gap === "k") return listWords(text);
  if (CODED.test(gap) && CODES.test(text)) return text.split(", ").map((code) => enumLabel(code)).join(", ");
  // What a department still has, each part a count of its own: "3 people, 1 department under it".
  if (gap === "held") {
    const parts = text.split(", ").map((part) => {
      const [, people] = /^(\d+) (?:person|people)$/.exec(part) ?? [];
      return people ? tn(Number(people), "{{n}} person", "{{n}} people") : inDictionary(part);
    });
    return parts.every((part) => part !== null) ? parts.join(", ") : null;
  }
  // The modules of the access page, by the names it gives them: "Control: Users & Roles, Operations: Files".
  if (gap === "listed") return text.split(/, (?=\p{Lu}[^,:]*: )/u).map(permissionName).join(", ");
  if (gap === "cells") return cellWords(text);
  // What went wrong, in a sentence of its own: "The contact could not be added: Email is already used."
  if (gap === "problem") return problemWords(text);
  if (gap === "problems") return faultWords(text);
  // The lines of an invoice that are not what the client accepted, one after the other.
  if (gap === "differences") return faultWords(text, "; ", " ; ");
  if (gap === "fields") return NEXT.test(text) ? null : namesOf(text, BEFORE_REST);
  if (gap === "kpis") return NEXT.test(text) ? null : namesOf(text, BEFORE_REST, (name) => french[`${name}_kpi`] ?? null);
  if (gap === "charges") return NEXT.test(text) ? null : namesOf(text, BEFORE_LAST);
  if (gap === "people") return people(text);
  if (gap === "why") return why(text);
  if (/^field\d*$/.test(gap)) return nameInFrench(text);
  // A name Praxis ships or the company chose: a type of document, a charge. Never two sentences.
  if (gap === "named") {
    // In a sentence the server writes it small: "annual leave".
    const known = /^\p{Ll}/u.test(text) ? nameInFrench(text.charAt(0).toUpperCase() + text.slice(1)) : null;
    return known ? small(known) : nameInFrench(text) ?? (TWO.test(text) ? null : text);
  }
  if (gap === "paper") return paperWords(text);
  // "Petty Cash", and never the « Espèces » a payment is made in.
  if (gap === "category") return accountCategoryName(text);
  if (gap === "module") return permissionName(text);
  if (gap === "task") return titleWords(text);
  if (gap === "elapsed") return elapsed(text);
  // A day and nothing else: "Tue 1 Dec, 14:00", never "Tue 1 Dec, 14:00 · Douala office".
  if (gap === "onday") return moment(text);
  if (alert && WRITTEN.test(gap)) return text.includes(PARTS) ? null : text;
  if (alert && PEOPLE.test(gap) && !NOBODY.test(text)) return isValue(text, gap, first) ? text : null;
  // Who has it now: a person, or whoever holds a role ("the CEO / Executive").
  if (gap === "holder") return text.startsWith("the ") ? roleName(text.slice(4)) : text;
  // What happened to a record: "Role changed".
  if (gap === "event") {
    const said = nameInFrench(text);
    return said && !first ? small(said) : said;
  }
  return figure(text) ?? (isValue(text, gap, first) ? trWords(text) : null);
}

/**
 * Whether what was taken for typed runs into the server's next sentence: "SM-1, Acme. Vessel arrived is late on file
 * SM-2". Only one with a gap in it counts: a person types "Please try again" too. A sentence that ends with what they
 * typed takes it whole ("Note: {{typed}}"), and so does one that puts it between quotation marks.
 */
const goesOn = (key: string, gap: string, text: string, alert: boolean): boolean => {
  const [before, after] = key.split(`{{${gap}}}`);
  return TYPED_IN.test(gap) && !!after && !/["“«]$/.test(before) && text.split(NEXT).slice(1).some((next) => withGaps(next, alert) !== null);
};

/** Few sentences are ever shown, and each is asked for again on every render. */
const known = new Map<string, string>();

/** The sentence in French, or null when the dictionary does not have it. */
function inDictionary(text: string, alert = false): string | null {
  const capital = text.charAt(0).toUpperCase() + text.slice(1);
  for (const form of [text, `${text}.`, text.replace(/\.$/, ""), capital, `${capital}.`]) {
    if (Object.prototype.hasOwnProperty.call(french, form)) return tr(form);
  }
  return withGaps(text, alert);
}

/** No sentence of the server is as long. In a longer one, made to be, looking for its gaps could hold the screen for seconds. */
const LONGEST = 1200;

/** The same, through the sentences that have a gap. */
function withGaps(text: string, alert: boolean): string | null {
  if (text.length > LONGEST) return null;
  const capital = text.charAt(0).toUpperCase() + text.slice(1);
  for (const pattern of allPatterns()) {
    const { key, names, words, piece } = pattern;
    if (!text.includes(piece)) continue;
    const found = pattern.text.exec(text) ?? pattern.text.exec(capital);
    if (!found || (words < SURE && !SHORT.test(key) && !found.slice(1).every((v) => /^[\p{Lu}\d]/u.test(v)))) continue;
    // "From Douala to Yaounde" is a journey, and nobody's name.
    if (key === "From {{who}}" && / to |·/.test(found[1])) continue;
    if (names.some((gap, i) => goesOn(key, gap, found[i + 1], alert))) continue;
    const said = names.map((gap, i) => (french[key].includes(`{{${gap}}}`) ? filling(found[i + 1], gap, i === 0 && key.startsWith("{{"), alert) : ""));
    if (said.some((v) => v === null)) continue;
    // « 24 déc. » ends with a full stop of its own.
    const sentence = tv(key, Object.fromEntries(names.map((name, i) => [name, said[i] ?? ""]))).replace(/(?<!\.)\.\.(?!\.)/g, ".");
    return key.endsWith("}}") && text.endsWith(".") && !found[names.length].endsWith(".") ? stopped(sentence) : sentence;
  }
  return null;
}

/**
 * Several sentences, each found by itself. One that is not leaves them all in English. What somebody typed may
 * be several sentences too, so a piece takes in as many as it needs: "Note: Plans changed. See you Monday."
 */
function sentenceBySentence(text: string, alert: boolean): string | null {
  const parts = text.split(NEXT);
  const found = new Map<string, string | null>();
  const pieceOf = (i: number, end: number): string | null => {
    const at = `${i}-${end}`;
    if (!found.has(at)) found.set(at, inDictionary(parts.slice(i, end).join(" "), alert));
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

/** What is wrong, after the name of what it is about: « adresse e-mail non valide ». Null when it has no French. */
function problemWords(text: string): string | null {
  const said = inDictionary(text) ?? sentenceBySentence(text, false);
  // A document the company named itself keeps its capital: « Kribi Port Permit : scan attendu ».
  const [word] = /^\p{L}+/u.exec(said ?? "") ?? [];
  return said && word && text.includes(word) && nameInFrench(word) === null ? said : said && small(said);
}

/** "Email: Invalid email address", as a file's row says it: a box, then what is wrong with it. Both have French, or the line stays as it came. */
function boxAndProblem(text: string): string | null {
  const [, box, problem] = /^([^:.]{2,40}): ([^]+)$/.exec(text) ?? [];
  const [field, said] = box ? [nameInFrench(box), problemWords(problem)] : [null, null];
  return field && said ? tv("{{field}}: {{problem}}", { field, problem: said }) : null;
}

/** A sentence the server or a rule wrote. One nobody has translated is shown as it came. */
export function serverWords(message: string): string;
export function serverWords(message: string | null | undefined): string | undefined;
export function serverWords(message: string | null | undefined): string | undefined {
  return message?.trim() ? refusedWords(message) ?? inWords(message, false) : message ?? undefined;
}

/** "No permission for MOD-29.view" names the right in Praxis's own code. The reader is told where it is, as the menu calls it. */
function refusedWords(message: string): string | null {
  const [, key] = /^No permission for (MOD-\d+)\.\w+/.exec(message.trim()) ?? [];
  const area = key && moduleNames.MODULE_NAMES[key]?.name[0];
  return area ? tv("You do not have the right to do this in {{area}}. Ask an administrator.", { area: permissionName(area) }) : null;
}

function inWords(message: string, alert: boolean): string {
  if (!inFrench()) return message;
  const asked = alert ? `alert ${message}` : message;
  let words = known.get(asked);
  if (words === undefined) {
    if (known.size > 500) known.clear();
    const text = plain(message.trim());
    words = inDictionary(text, alert) ?? sentenceBySentence(text, alert) ?? (alert ? null : boxAndProblem(text)) ?? message;
    known.set(asked, words);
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
  const what = record ? tv("{{label}}: {{value}}", { label: heading, value: unread ?? monthWords(record) ?? named(record) }) : heading;
  const all = stopped(amount ? `${what} (${figure(amount) ?? amount})` : what);
  return who ? `${all} ${stopped(tv("From {{who}}", { who }))}` : all;
}

/** Their line is the kind of leave or the contract's number, then its state: "Annual leave, approved." */
const STATED = /^(Leave request|Mission request|Contract): /;

/** A line of names and days, with no sentence in it: "“Weekly meeting”, Tue 1 Dec, 14:00, Douala office." */
function factsLine(line: string): string {
  const [, name] = new RegExp(`^([^]+?), ${WHEN}(?=, |\\.?$)`).exec(line) ?? [];
  if (!name) return line;
  const [, quoted] = /^“([^”]+)”$/.exec(name) ?? [];
  const said = quoted ? `« ${titleWords(quoted)} »` : titleWords(name);
  return said + line.slice(name.length).replace(A_MOMENT, (day) => moment(day) ?? day).replace(/(?<=, )online(?=\.?$)/, small(tr("Online")));
}

/** A message: its title is whoever wrote it, and its line what they wrote. */
const MESSAGE = /^(comms\.message_posted|client_message\.received|email\.thread\.(created|replied))$/;
/** Its line is only what somebody typed: the name of a task, a reason, a comment. */
const TYPED = /^(comms\.mentioned|mention\.created|candidate\.mentioned|support\.replied|task\.(assigned|pinged|updated|moved|overdue|offered|waiting)|hr_query\.created|hr_sanction\.(created|approval_requested|approved|rejected)|payroll\.advance_request_declined)$/;
/** A task that moved: its name as somebody typed it, then two columns of the board. */
const MOVED = /^([^]+): (To Do|In Progress|In Review|Done|Cancelled) → (To Do|In Progress|In Review|Done|Cancelled)$/;
/** It starts with the reason somebody gave, in their own language, and goes on with who it is from. */
const REASONED = /^quotation\.declined_by_client$/;
/** What such an alert says by itself, when there was nothing to read or too much to list. */
const BY_ITSELF = /^([^:]+: )?(New message\b.*|(Sent|Shared) (an?|\d+) [a-z ]+)$|^\d+ more new |^Open the |^(We have started on it|Open it to (see the fix|read why))\b/;

/** A word or two with no full stop is somebody's name, or what they typed: "Kribi Foods", and never « Aucun » for a company called "None". */
const isSomebodys = (text: string): boolean => !/[.!?]$|^From \S/.test(text) && text.split(/\s+/).length < 3;

/** The reasons to decline a quotation that Praxis ships (migrations/tenant/16740), after those of any paper, which one declined before January 2027 still carries (10784). One the company added is said as it wrote it. */
const DECLINED = new Set([
  "The price is too high",
  "We chose another provider",
  "The dates do not suit us",
  "The shipment is postponed or cancelled",
  "Something is missing or wrong",
  "The figures are not what we agreed",
  "I am not authorised to sign this",
  "This is not the document I expected",
  "I do not accept the terms",
  "Another reason",
]);
/** "Another reason: we agreed 30 days": the reason picked from the list, then what was typed beside it. */
function reasonWords(text: string): string {
  const [, picked = text, typed] = /^([^:]+): ([^]+)$/.exec(text) ?? [];
  if (!DECLINED.has(picked)) return text;
  return typed ? tv("{{label}}: {{value}}", { label: tr(picked), value: typed }) : tr(picked);
}

/** The reason somebody gave, on as many lines as it took, then who it is from: "Another reason: 30 days · From Paul Ndongo". */
function reasonLine(line: string): string {
  const [, reason, who] = /^(?:([^]*) · )?(From [^]+)$/.exec(line) ?? [null, line];
  return [reason && reasonWords(reason), who && inWords(who, true)].filter(Boolean).join(PARTS);
}

/** The lines the server writes under a note (salesNext and salesAgain, costing_request.notices.js). A note can end with any other text of the app. */
const UNDER_A_NOTE = new Set([
  "Create the quotation from the request.",
  "The costing changed and was approved again. Check the quotation made from it.",
]);

/** The lines of an alert. A note takes as many as somebody typed. */
function linesOf(text: string): string[] {
  const lines = text.split("\n");
  const from = lines.findIndex((line) => line.startsWith("Note: "));
  if (from < 0) return lines;
  const to = UNDER_A_NOTE.has(lines[lines.length - 1]) ? lines.length - 1 : lines.length;
  return [...lines.slice(0, from), lines.slice(from, to).join("\n"), ...lines.slice(to)];
}

/** The parts of a line, each said by itself. One that is a sentence nobody translated leaves them all in English, unless a person wrote it. */
function partByPart(line: string): string {
  const by = line.includes("\n") ? "\n" : PARTS;
  const parts = by === PARTS ? line.split(by) : linesOf(line);
  const said = parts.map((part) => (part.startsWith("Note: ") ? tv("Note: {{typed}}", { typed: part.slice(6) }) : figure(part) ?? (isSomebodys(part) ? part : inWords(part, true))));
  return said.some((s, i) => s === parts[i] && !isSomebodys(s) && !isValue(s, "part", true)) ? line : said.join(by);
}

/**
 * The line under an event's title since January 2027, which no longer says the title again (composeBody): the record,
 * what it is worth and who it came from, "SLS-QT-0001, Acme (1,250,000 XAF). From Awa Ndiaye.", or "For Acme." while
 * it has no number. Null for any other line: a sentence is not a record's name.
 */
function eventLine(line: string): string | null {
  const [, said = line, who] = /^([^]*?[.!?]) From ([^]+)\.$/.exec(line) ?? [];
  const [, record = "", amount] = /^([^]+?)(?: \(([\d,.]+ [A-Z]{3})\))?\.?$/.exec(said) ?? [];
  const [, whose] = /^(?:\p{Lu}[\p{Ll} ]* for|For) (\S[^]*)$/u.exec(record) ?? [];
  if (!(who || amount || whose) || !isValue(whose ?? record, "record", false)) return null;
  const name = record.startsWith("For ") ? named(`for ${whose}`) : (recordWords(record) ?? monthWords(record) ?? (whose ? null : record));
  if (!name) return null;
  const what = stopped(`${name.charAt(0).toUpperCase()}${name.slice(1)}${amount ? ` (${figure(amount) ?? amount})` : ""}`);
  return who ? `${what} ${stopped(tv("From {{who}}", { who }))}` : what;
}

/**
 * An alert of the bell. The server puts its line together in English (src/shared/notifications/notify-events.js):
 * a sentence, its title again with the record it is about, or parts kept apart by " · " or on lines of their own.
 * A part nobody translated is a name, or what a client typed. So is a line of a word or two, and every line of an
 * `event` that passes on what a person wrote: "Please try again" is said in French by a form, and never by a colleague.
 */
export function alertWords(title: string, body?: string | null, event?: string | null): { title: string; body: string | undefined } {
  const message = MESSAGE.test(event ?? "");
  const heading = message && !BY_ITSELF.test(title) ? title : inWords(title, true);
  if (!body?.trim() || !inFrench()) return { title: heading, body: body?.trim() };
  const line = plain(body.trim());
  if ((message || TYPED.test(event ?? "")) && !BY_ITSELF.test(line)) return { title: heading, body: message ? line : titleWords(line) };
  const [, task, from, to] = event === "task.status_changed" ? (MOVED.exec(line) ?? []) : [];
  if (task && from && to) return { title: heading, body: tv("{{label}}: {{value}}", { label: titleWords(task), value: `${tr(from)} → ${tr(to)}` }) };
  if (REASONED.test(event ?? "")) return { title: heading, body: reasonLine(line) };
  const [, stated] = STATED.exec(title) ?? [];
  if (stated) {
    const record = line.replace(/\.$/, "");
    return { title: heading, body: stopped(mission(record) ?? named(stated === "Leave request" ? leave(record) : record)) };
  }
  if (!line.includes(PARTS) && isSomebodys(line)) return { title: heading, body: line };
  const under = heading === title || line.includes(PARTS) ? null : eventLine(line);
  if (under) return { title: heading, body: under };
  const said = inWords(line, true);
  if (said !== line) return { title: heading, body: said };
  const parts = partByPart(line);
  return { title: heading, body: standardLine(title, heading, line) ?? (parts === line ? factsLine(line) : parts) };
}

/** An alert as the API sends it. */
export type SentAlert = { title?: string | null; body?: string | null; title_fr?: string | null; body_fr?: string | null; event_type_key?: string | null };

/** A line may have two (a task's title, then when it is due). They stay two, with no empty one between them. */
const linesApart = (body?: string | null): string => (body ?? "").trim().replace(/\s*\n\s*/g, "\n");

/**
 * What an alert says on screen (WSP-03). The server keeps its French beside the English when it writes it (migration
 * 15795), so the bell, the pop-up and the phone say the same. One that has none, because it is older or nobody wrote
 * its French there, is said from the dictionary (`alertWords`). Title and line together, never one of each.
 */
export function alertOf(n: SentAlert): { title: string; body: string } {
  const french = inFrench() && n.title_fr;
  const said = french ? { title: n.title_fr as string, body: n.body_fr } : alertWords(n.title ?? "", n.body, n.event_type_key);
  const body = linesApart(said.body);
  return { title: said.title, body: MESSAGE.test(n.event_type_key ?? "") ? body : saidOnce(said.title, body) };
}

/** An alert written before January 2027 says its title again in its line: "Costing approved", "Costing approved: SLS-CST-2027-0019." */
function saidOnce(title: string, body: string): string {
  if (!title || !body.startsWith(title)) return body;
  const rest = body.slice(title.length);
  return /^[.!]?$/.test(rest) ? "" : (/^\s?: ?(\S[^]*)$/.exec(rest)?.[1] ?? body);
}

/** What an approval is about, as the server puts it: "Client · Kribi Imports · Credit limit: 50,000,000 to 75,000,000".
 *  Its French is kept beside it too, but for one asked for before 15795. */
export const subjectOf = (r: { subject?: string | null; subject_fr?: string | null }): string =>
  (inFrench() && r.subject_fr) || alertWords("", r.subject).body || r.subject || "";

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
export const FRAGMENT =
  /^(required|invalid|expected|string must|number must|array must|too (small|big|long|short)|not a valid)\b/i;

/** A field's name in French, or null when the dictionary does not have it. "Date" is the same word in both. */
function nameInFrench(name: string): string | null {
  const said = trWords(name);
  const title = name.replace(/(?<=^| )\p{Ll}/gu, (letter) => letter.toUpperCase());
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
    return asSentence(needsName ? tv("{{field}}: {{problem}}", { field, problem: small(words) }) : words);
  const lower = text.charAt(0).toLowerCase() + text.slice(1);
  // @french:keep the English reader, and a sentence with no French: the French was made above
  if (name && /^required\.?$/i.test(text)) return `${name} is required.`;
  if (!needsName) return asSentence(text);
  return asSentence(PREDICATE.test(text) ? `${name} ${lower}` : `${name}: ${lower}`);
}
