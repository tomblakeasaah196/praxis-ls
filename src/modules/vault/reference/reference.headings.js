/**
 * The chapters of a text whose PDF lists none, from the headings printed in it:
 * Livre, Titre, Chapitre, Section, in French and in English, as they are written
 * and in their order (doc/DOCUMENT_LIBRARY.md §12).
 *
 *   contentsOf({ outline, pages, scan })
 *                                    what to list beside a text: [] when the PDF's
 *                                    own list serves, or when what is printed
 *                                    makes no list that can be trusted
 *   keepList(db, repo, fileId)       the same, of a file whose pages are kept
 *   listWaiting(withDb, repo, tx)    and of every file read before this release
 *
 * A HEADING STANDS ON ITS LINE, with a capital and a number: "au titre du chapitre
 * 3" is a sentence. Its name is what follows it, or the next line.
 *
 * LEFT OUT: the text's own table of contents, and what the head and the foot of
 * each page repeat. In an English law "Section 12" is an article: sections that
 * count past any chapter's are not headings.
 *
 * A DOUBTFUL LIST IS NONE. Headings follow one another (I, II, III); when too many
 * do not, some were missed or invented, and the reader says there is no list.
 */
"use strict";
const { ARTICLE } = require("./reference.passages");

/** Moves when the rules change: every text is then looked at again by the worker (reference.engine.js, tidy). */
const VERSION = 2;
const MOST = 2000;
const LONGEST = 300;
/** Under this many there is no list, only a few words that look like one. */
const FEWEST = 3;
/** A PDF's own list with less than one entry for this many pages says nothing of the text. */
const PAGES_AN_ENTRY = 25;
/** How many of the headings must follow the one before. */
const IN_ORDER = 0.7;
/** And of one kind of them: titles that start at 3 were missed before it. */
const A_KIND_IN_ORDER = 0.5;
/** No chapter has more sections than this: past it they are the articles of an English law. */
const MOST_SECTIONS = 25;

const KINDS = [
  ["part", String.raw`partie|part`],
  ["book", String.raw`livre|book`],
  ["annex", String.raw`annexe(?:\s+sp[ée]cifique)?|(?:specific\s+)?annex`],
  ["subpart", String.raw`(?:sous|sub)[\s-]?part(?:ie)?`],
  ["title", String.raw`titre|title`],
  ["subtitle", String.raw`(?:sous|sub)[\s-]?tit(?:re|le)`],
  ["chapter", String.raw`chapitre|chapter`],
  ["division", String.raw`division`],
  ["subdivision", String.raw`(?:sous|sub)[\s-]?division`],
  ["section", String.raw`section`],
  ["subsection", String.raw`(?:sous|sub)[\s-]?section`],
  // Of a text or of one of its annexes: under whatever is open.
  ["appendix", String.raw`appendi(?:x|ce)`],
];
const ORDINALS = ["premier|première|premiere|unique|one|first", "deuxi[èe]me|second|seconde|two", "troisi[èe]me|three|third", "quatri[èe]me|four|fourth", "cinqui[èe]me|five|fifth", "sixi[èe]me|six|sixth", "septi[èe]me|seven|seventh", "huiti[èe]me|eight|eighth", "neuvi[èe]me|nine|ninth", "dixi[èe]me|ten|tenth"];
const NUMBER = String.raw`(?:pr[ée]liminaire|preliminary|${ORDINALS.join("|")}|[ivxl]{1,7}|\d{1,3}|[a-k])(?:\s?(?:bis|ter|quater))?`;
/** An annex may be the whole of a line, with no number: there is one. */
const ALONE = /^(?:annexe g[ée]n[ée]rale|general annex)$/i;
const HEADING = KINDS.map(([kind, name]) => [kind, new RegExp(String.raw`^(${name})\s+(${NUMBER})(?![\p{L}\p{N}])\s*(.*)$`, "iu")]);
/** What stands between the number and the name. */
const BETWEEN = /^(?:er|ère|ere)?\s*(?:[.:)]\s*)?[-–—:.]*\s*/iu;
/** "Section 12 of this law", "Annexe D de l'Accord", "Section I, each donor": named in a sentence. */
const IN_A_SENTENCE = /^(?:[,;)/]|\p{Ll}|\d)/u;
/** The line before ends in the middle of a sentence: "visées au", "in". */
const GOES_ON = /(?:^|\s)(?:au|aux|du|des|de|la|le|les|et|ou|à|un|une|en|dans|par|sur|the|of|in|and|or|to|under|with|by|see|voir)$|,$/;
/** A page with this many headings, on this share of its lines, is a table of contents with no dots. */
const CROWDED = 4;
const CROWD = 0.35;
/** And so is one before the first article or after the last, when this share of its headings stand on another page too: a scan loses the dots. */
const ANNOUNCED = 0.6;
/** Lines a name may run over. */
const RUNS_OVER = 5;
/** The dots that lead to a page number, or a page number after a wide space. */
const LEADS = /(?:[.…_]\s?){4,}|…{2,}|\s{3,}\d{1,4}$/;
const PAGE_NUMBER = /\s+\d{1,4}$/;

const ROMAN = { i: 1, v: 5, x: 10, l: 50 };
function valueOf(number) {
  const n = number.toLowerCase().replace(/\s?(?:bis|ter|quater)$/, "");
  if (/^\d+$/.test(n)) return Number(n);
  if (/^pr[ée]lim/.test(n)) return 0;
  const word = ORDINALS.findIndex((o) => new RegExp(`^(?:${o})$`, "i").test(n));
  if (word >= 0) return word + 1;
  if (/^[ivxl]+$/.test(n)) return [...n].reduce((sum, c, i, all) => sum + (ROMAN[c] < (ROMAN[all[i + 1]] || 0) ? -ROMAN[c] : ROMAN[c]), 0);
  return n.charCodeAt(0) - 96;
}

const isCapitals = (s) => /\p{Lu}/u.test(s) && !/\p{Ll}{2}/u.test(s);
const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** On a scan a Roman I is read as a bar, a small l or a small i: "CHAPTER ||", "PART il", "CHAPITRE IlI". */
const WORN = new RegExp(String.raw`^(${KINDS.map(([, name]) => name).join("|")})\s+([|ilvx1]{1,6})(?:\s\|)*(?=$|[\s.:–—-])`, "iu");
/** The numbers a lost bar turns into the one before: II read for III. */
const LOSES_A_BAR = { 2: "II", 3: "III", 7: "VII", 8: "VIII" };
const ROMAN_NUMBER = /^X{0,3}(?:IX|IV|V?I{0,3})$/;
/** Stamped over a heading: what is read after it is of the stamp, so the heading is given without its name. */
const STAMP = /\s*\b(?:certified\s+tr\p{L}+\s+copy|copie\s+certifi\p{L}+)\b.*$/iu;

/** "CHAPTERI", printed in one word: all capitals, a Roman number and nothing after it. PARTI is a word. */
const GLUED = new RegExp(String.raw`^(?!PARTI\b)(${KINDS.map(([, name]) => name).join("|").toUpperCase().replace(/\\S/g, String.raw`\s`)})([IVXL]+)(?![\p{L}\p{N}])`, "u");
const unglued = (line) => line.replace(GLUED, (all, kind, number) => (ROMAN_NUMBER.test(number) ? `${kind} ${number}` : all));

/** Read through a stamp or a signature: signs no heading has, a digit inside a word. */
const NOISE = /[|=~_<>\\{}‘]|\p{L}\d|\d\p{L}{2}/u;
/** On a scan a name is given when it reads as one: no such sign, and some of its words are the text's elsewhere too. */
function readsWell(name, isWord) {
  const said = fold(name).split(" ").filter((w) => w.length > 2);
  return !NOISE.test(name) && said.filter((w) => isWord(w, 2)).length >= said.length / 3;
}

function restored(line) {
  const m = WORN.exec(line);
  if (!m || /^(?:[IVXL]+|\d+)$/.test(m[2])) return line;
  if (!m[2].includes("|") && !/[IVX]/.test(m[2]) && !isCapitals(m[1])) return line; // "Titre il", small letters all
  const number = m[2].toUpperCase().replace(/[|L1]/g, "I");
  return ROMAN_NUMBER.test(number) ? `${m[1]} ${number}${line.slice(m[0].length)}` : line;
}

/** A line as a heading: `{ kind, label, number, rest }`, or null. */
function headingOf(printedLine, before = "") {
  const apart = unglued(printedLine);
  const line = restored(apart.replace(STAMP, ""));
  if (!/^\p{Lu}/u.test(line) || GOES_ON.test(before)) return null;
  if (ALONE.test(line)) return { kind: "annex", label: line, number: 0, rest: "", between: "", whole: true };
  for (const [kind, re] of HEADING) {
    const m = re.exec(line);
    if (!m) continue;
    // "Annexe a": a letter that is a word. As a number it is a capital, and so is a Roman one.
    if (/^[a-z]+$/.test(m[2]) && m[2].length < 4) return null;
    if (/^[a-hjk]$/i.test(m[2]) && kind !== "annex") return null;
    if (IN_A_SENTENCE.test(m[3]) && !/^(?:er|ère|ere)\b/.test(m[3])) return null;
    return { kind, word: m[1], worn: line !== apart, label: `${m[1]} ${m[2]}`, number: valueOf(m[2]), arabic: /^\d/.test(m[2]), rest: m[3].replace(BETWEEN, "").trim(), between: m[3].slice(0, m[3].length - m[3].replace(BETWEEN, "").length) };
  }
  return null;
}

/** The lines of a page that say something, and where on it each begins. */
function linesOf(page) {
  const lines = [];
  const starts = [];
  let at = 0;
  for (const l of page.split("\n")) {
    if (l.trim()) {
      lines.push(l.trim());
      starts.push(at);
    }
    at += l.length + 1;
  }
  return { lines, starts };
}

/** A paragraph, a line of a list, "A. Assessment", the head of a table, the only chapter of a title. */
const STOPS = /^(?:\(?\d|[-–•]|[A-Z]\s?[.)-]\s|[IVX|]+\s?[-.)]\s)|(?:^|\s)N(?:°|os?\b)|^(?:single|sole|article|section) /i;

/** The name of a heading: the rest of its line, else the next one, and the lines it runs over. `isWord(w)`: the text has it elsewhere. */
function nameAfter(h, lines, i, isWord) {
  if (h.whole || STAMP.test(lines[i])) return "";
  let name = h.rest.replace(PAGE_NUMBER, "");
  let at = i + 1;
  const stops = (l) => !l || headingOf(l) || ARTICLE.test(l) || STOPS.test(l) || LEADS.test(l);
  const own = Boolean(name);
  if (!name && !stops(lines[at]) && lines[at].length <= 120 && /^["“«(]?\s?\p{Lu}/u.test(lines[at])) name = lines[at++];
  if (!name) return "";
  for (let more = 0; more < RUNS_OVER && !stops(lines[at]) && !/[.;:!?]$/.test(name); more += 1) {
    const next = lines[at];
    const goesOn = isCapitals(name) ? isCapitals(next) : /^\p{Ll}/u.test(next) && (!own || lines[at - 1].length >= 35 || GOES_ON.test(name));
    if (!goesOn) break;
    // Cut at the end of the line, or a word with a hyphen of its own: "ENREGISTRE-MENT", "WAGONS-CITERNES".
    const cut = /(\p{L}+)-$/u.exec(name);
    const whole = cut && (/^\p{Ll}/u.test(next) || isWord(cut[1] + /^\p{L}*/u.exec(next)[0]));
    name = cut ? (whole ? name.slice(0, -1) : name) + next : `${name} ${next}`;
    at += 1;
  }
  // A heading with no name: what follows it is a sentence, and not what it is called.
  if (!own && !isCapitals(name) && (/[.;,]$/.test(name) || /^\p{Ll}/u.test(lines[at] || ""))) return "";
  return name.replace(/\s*[:;,]$/, "").trim();
}

/** What looks like a heading on each page, before a table of contents is told from the text. */
function seen(pages, scan) {
  let words = null;
  /** Whether the text has this word, `times` over. */
  const isWord = (w, times = 1) => {
    if (!words) {
      words = new Map();
      for (const x of fold(pages.join("\n")).split(" ")) words.set(x, (words.get(x) || 0) + 1);
    }
    return (words.get(fold(w)) || 0) >= times;
  };
  return pages.map((text, p) => {
    const { lines, starts } = linesOf(text);
    const found = [];
    lines.forEach((line, i) => {
      const h = headingOf(line, lines[i - 1]);
      // In a table of contents the name may run over a second line before its dots.
      if (!h || LEADS.test(line) || (LEADS.test(lines[i + 1] || "") && !headingOf(lines[i + 1]))) return;
      const name = nameAfter(h, lines, i, isWord);
      found.push({ ...h, name: scan && !readsWell(name, isWord) ? "" : name, page: p + 1, line: i, at: starts[i] });
    });
    return { lines, found };
  });
}

/** Every heading printed in the text, its table of contents and the articles of an English law left out. */
function printed(pages, scan) {
  const all = seen(pages, scan);
  const sections = all.flatMap((p) => p.found).filter((h) => h.kind === "section" && h.arabic);
  const articles = sections.some((h) => h.number > MOST_SECTIONS) || sections.filter((h) => h.rest.startsWith("(")).length > 2;
  return all.flatMap(({ lines, found }) => {
    const mine = articles ? found.filter((h) => !(h.kind === "section" && h.arabic)) : found;
    const led = lines.flatMap((l, i) => (LEADS.test(l) ? [i] : []));
    if (led.length >= Math.max(4, lines.length * 0.2)) {
      // The text may begin on the page its contents end on.
      const last = led[led.length - 1];
      return lines.slice(last + 1).some((l) => ARTICLE.test(l)) ? mine.filter((h) => h.line > last) : [];
    }
    return mine.length >= CROWDED && mine.length / lines.length >= CROWD ? [] : mine;
  });
}

/** Whether two names are of one heading: a page that opens a chapter may shorten it. */
function alike(a, b) {
  if (!a || !b || a.startsWith(b) || b.startsWith(a)) return true;
  const [few, many] = [a.split(" "), b.split(" ")].sort((x, y) => x.length - y.length);
  return few.length > 3 && few.filter((w) => many.includes(w)).length / few.length >= 0.75;
}

/** Books hold parts in one law, parts hold books in another: the fewer hold the more. */
function ranks(all) {
  const many = (kind) => new Set(all.filter((h) => h.kind === kind).map((h) => `${h.number} ${h.said}`)).size;
  const order = many("part") < many("book") ? ["part", "book"] : ["book", "part"];
  const rank = Object.fromEntries([...order, "subpart", "title", "subtitle", "chapter", "division", "subdivision", "section", "subsection", "appendix"].map((k, i) => [k, i]));
  return { ...rank, annex: 0 };
}

/** The headings one under the other, and of each kind how many there are and how many follow the one before; `gap` when one of the widest was missed. */
function nested(all, rank) {
  const list = [];
  const last = new Map();
  const kinds = {};
  let open = [];
  let gap = false;
  for (const [i, found] of all.entries()) {
    let h = found;
    // What a page repeats at its head or its foot is what is open already.
    if (open.some((o) => o.kind === h.kind && o.number === h.number && alike(o.said, h.said))) continue;
    open = open.filter((o) => rank[o.kind] < rank[h.kind]);
    const place = `${open.map((o) => o.id).join("/")}|${h.kind}`;
    const before = last.get(place);
    // Unless the next one has that number: this one is then the second of a title that was not read.
    const next = all.slice(i + 1).find((o) => o.kind === h.kind);
    if (h.worn && h.number === before && LOSES_A_BAR[before + 1] && next?.number !== before + 1) h = { ...h, number: before + 1, label: `${h.word} ${LOSES_A_BAR[before + 1]}` };
    const count = (kinds[h.kind] ||= { all: 0, follow: 0 });
    count.all += 1;
    if (before === undefined ? h.number <= 1 : h.number === before + 1 || h.number === before) count.follow += 1;
    if (!open.length && h.number > (before ?? 0) + 1) gap = true;
    last.set(place, h.number);
    open.push({ ...h, id: list.length });
    list.push({ title: titleOf(h), page: h.page, depth: open.length - 1, at: h.at });
  }
  return { list, kinds, gap };
}

/** As printed, on one line. */
function titleOf(h) {
  const mark = /[-–—]/.test(h.between) ? " - " : h.between.includes(":") ? ": " : ". ";
  return (h.name ? h.label + mark + h.name : h.label).replace(/\s+/g, " ").slice(0, LONGEST);
}

/** The headings without those of a page that only announces them. */
function announced(all, pages) {
  const again = (h) => h.said && all.some((o) => o.page !== h.page && o.kind === h.kind && o.number === h.number && o.said && alike(o.said, h.said));
  const law = pages.flatMap((text, i) => (linesOf(text).lines.some((l) => ARTICLE.test(l)) ? [i + 1] : []));
  const lists = new Set([...new Set(all.map((h) => h.page))].filter((page) => {
    const mine = all.filter((h) => h.page === page);
    if (mine.length < FEWEST || (page >= law[0] && page <= law[law.length - 1])) return false;
    return mine.filter(again).length / mine.length >= ANNOUNCED;
  }));
  return all.filter((h) => !lists.has(h.page));
}

function headings(pages, scan) {
  let all = announced(printed(pages, scan).map((h) => ({ ...h, said: fold(h.name) })), pages);
  const rank = ranks(all);
  // A law read badly keeps its books and loses its chapters: a kind that does not count is left out, the lowest first.
  for (;;) {
    const { list, kinds, gap } = nested(all, rank);
    if (list.length < FEWEST || list.length > MOST) return [];
    // A title hidden by a stamp leaves its chapters under the one before it: a wrong list.
    if (scan && gap) return [];
    const lost = Object.keys(kinds).filter((k) => kinds[k].follow / kinds[k].all < A_KIND_IN_ORDER).sort((a, b) => rank[b] - rank[a])[0];
    if (!lost) {
      const follow = Object.values(kinds).reduce((sum, k) => sum + k.follow, 0);
      return follow / list.length >= IN_ORDER ? list : [];
    }
    all = all.filter((h) => h.kind !== lost);
  }
}

/** A PDF's own list serves when it says something of the text's length. */
const serves = (outline, pages) => outline.length >= Math.max(FEWEST, pages / PAGES_AN_ENTRY);

function contentsOf({ outline = [], pages, scan = false }) {
  if (serves(outline, pages.length)) return [];
  const list = headings(pages, scan);
  return list.length > outline.length ? list : [];
}

/** Keep the list of a file whose pages are read. Its PDF's own list is never touched: a later release looks again at both. */
async function keepList(db, repo, fileId) {
  const { outline, scan } = await repo.outline(db, fileId);
  const pages = [];
  for (const p of await repo.pages(db, fileId)) pages[p.page - 1] = p.words;
  await repo.saveHeadings(db, fileId, contentsOf({ outline, scan, pages: Array.from(pages, (words) => words || "") }), VERSION);
}

/** Texts read before this release, or by other rules. A scan still being read has its list at the end. */
async function listWaiting(withDb, repo, tx) {
  const ids = await withDb((db) => repo.unlisted(db, VERSION));
  for (const id of ids) await withDb((db) => tx(db, (c) => keepList(c, repo, id)));
  return ids.length;
}

module.exports = { VERSION, contentsOf, keepList, listWaiting };
