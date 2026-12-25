"use strict";

/**
 * A Praxis AI report: the Canvas download (AI-06, owner 10/12/2026).
 *
 * ONE LAYOUT, TWO RENDERERS. `reportLayout()` turns what the person asked for
 * (the canvas text, plus the records and figures the answer's tools really
 * read) into an ordered list of parts with a ROLE each: title, period, the
 * document block, the KPI row, headings, paragraphs, lists, tables. `toHtml()`
 * draws that list for the PDF on the template kit's shell and tokens;
 * `toDocx()` draws the same list in Word with the same tokens. Nothing about
 * the report's structure is decided twice, and the look comes only from the
 * kit (`cfg.accent`, `cfg.ink`, `cfg.muted`, `cfg.line`, `cfg.band`,
 * `cfg.font`) and the letterhead, so the document design chosen for every
 * document (DOC-13) restyles this one in the same place.
 *
 * WHAT THE OWNER'S REAL EXPORT GOT WRONG, and where each is fixed:
 *
 *   1. Title "the first sentence cut off": the client cut the first line at
 *      57 characters. `titleOf()` takes a heading, or the words before a colon,
 *      or a short first line, and never cuts a sentence.
 *   2. No document block: reference, date, period, prepared for and by, page X
 *      of Y, the letterhead's address and contact, and a TEST watermark.
 *   3. Records in prose: Praxis AI is told not to repeat a table's rows in its
 *      words (answer-visuals `addTable`), so the rows were never in the text.
 *      They come from the stored answer, read again with the reader's rights.
 *   4. Internal ids: a stored file reference (SLA4B7C2D9E3F5HT) prints the way
 *      screens group it (SL-A4B7C2D9E3F5-HT); a record with no number prints
 *      "Draft", never its database id.
 *   5. "13 of the 14 milestones overdue": the model added up three files'
 *      overdue milestones (11 + 1 + 1) and set them against ONE file's 14. Every
 *      figure the report itself prints (the KPI row, a table's totals) is
 *      computed here from the rows, never taken from the model's sentences.
 *   6. Date mismatch: the AI's "today" was computed in UTC (fixed in the
 *      orchestrator); everything printed here is day-first in the company's
 *      time zone.
 *   7. Default serif, black bullets: kit tokens and the Appearance fonts.
 *   8. Straight quotes and mixed number formats: one typographic and numeric
 *      convention per language, and the language is the AI's own.
 *
 * PURE apart from `toDocx`'s Packer and the watermark picture: everything
 * arrives in `input`, `cfg` and `entity`, so the layout is testable with no
 * database.
 */

const k = require("./kit");
const { fontFaceCss } = require("../../pdf.fonts");
const { classifyReference, displayOperationReference } = require("../operation-reference");

/* ── Words ──────────────────────────────────────────────────────────────── */

const WORDS = {
  en: {
    report: "Praxis AI Report",
    reference: "Reference",
    date: "Date",
    period: "Period",
    asAt: "As at",
    preparedFor: "Prepared for",
    preparedBy: "Prepared by",
    withAi: "with Praxis AI",
    confidential: "Confidential. For internal use",
    page: "Page",
    of: "of",
    figuresFrom: "Figures read from Praxis on",
    draft: "Draft",
    dropped: "A sentence whose figures did not match the records was left out of this report.",
    total: "Total",
    yes: "Yes",
    no: "No",
    test: "TEST",
  },
  fr: {
    report: "Rapport de l'IA Praxis",
    reference: "Référence",
    date: "Date",
    period: "Période",
    asAt: "Au",
    preparedFor: "Préparé pour",
    preparedBy: "Préparé par",
    withAi: "avec l'IA Praxis",
    confidential: "Confidentiel. Usage interne",
    page: "Page",
    of: "sur",
    figuresFrom: "Chiffres lus dans Praxis le",
    draft: "Brouillon",
    dropped: "Une phrase dont les chiffres ne correspondaient pas aux données a été retirée de ce rapport.",
    total: "Total",
    yes: "Oui",
    no: "Non",
    test: "TEST",
  },
};

/** The type scale both renderers use, in points. One place, so they cannot drift. */
const SCALE = Object.freeze({ title: 20, period: 10.5, h1: 14, h2: 12, h3: 10.5, body: 10, table: 8.5, block: 8.5, kpiValue: 15, kpiLabel: 7.5, foot: 7 });

/* ── Language ───────────────────────────────────────────────────────────── */

const FR_WORDS = /\b(le|la|les|de|des|du|et|est|sont|une|pour|dans|sur|avec|pas|aux|au|cette|qui|que|nous|vous|votre|vos|bonjour|merci|montant|dossiers?|jalons?|à)\b/giu;
const EN_WORDS = /\b(the|and|is|are|of|to|for|with|on|this|that|which|not|by|from|files?|milestones?)\b/gi;

/** "fr" when the text is French, "en" otherwise: the report speaks the AI's language. */
function languageOf(text) {
  const s = String(text || "");
  const fr = (s.match(FR_WORDS) || []).length;
  const en = (s.match(EN_WORDS) || []).length;
  // A few words only ("Échéance dépassée"): the accents say it.
  if (fr === en) return /[éèêëàâùûçôîïœ]/i.test(s) ? "fr" : "en";
  return fr > en ? "fr" : "en";
}

/* ── Text: one convention per language ─────────────────────────────────── */

const ENTITIES = { amp: "&", quot: '"', apos: "'", "#39": "'", lt: "<", gt: ">", nbsp: " " };

/** Stored text arrives HTML-escaped from the input sanitiser ("Pipes &amp; Fittings"). */
function decodeEntities(s) {
  return String(s).replace(/&(amp|quot|apos|#39|lt|gt|nbsp);/g, (_, e) => ENTITIES[e])
    .replace(/&#(\d{2,5});/g, (_, n) => String.fromCodePoint(Number(n)));
}

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const STORED_REF = /\b[A-Z0-9]{2}[0-9A-Z]{12}[A-Z0-9]{2}\b/g;

/** A stored operations reference as screens group it; anything else untouched. */
function humanRef(token) {
  if (!/\d/.test(token.slice(2, -2))) return token; // an all-letter word is a word
  return classifyReference(token) === "MODERN_OPAQUE" ? displayOperationReference(token) : token;
}

const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Groups and decimals in the report language: 1,234.5 (en), 1 234,5 (fr). */
function formatNumber(n, lang, decimals) {
  if (!Number.isFinite(n)) return "";
  const d = decimals === undefined ? (Number.isInteger(n) ? 0 : Math.min(2, String(n).split(".")[1].length)) : decimals;
  const out = new Intl.NumberFormat(lang === "fr" ? "fr-FR" : "en-GB", { minimumFractionDigits: d, maximumFractionDigits: d }).format(n);
  return lang === "fr" ? out.replace(/[\u00a0 ]/g, "\u202f") : out;
}

/**
 * A grouped number written in prose ("282 082", "1,234.50") in the report's
 * convention. Only GROUPED numbers are touched: "2026", "14" and "03/07/2026"
 * are left alone, and so is a comma or a point that could be either a decimal
 * or a thousands mark ("1,234" in a French report), because guessing wrong
 * there changes the value.
 */
function regroup(s, lang) {
  return s.replace(/(?<![\d.,+/])(\d{1,3})((?:([ \u00a0\u202f,.])\d{3})+)(?:([.,])(\d{1,3}))?(?![\d/])/g, (all, head, groups, sep, dec, frac) => {
    if (dec && dec === sep) return all;
    const count = groups.length / 4;
    const own = lang === "fr" ? /[ \u00a0\u202f]/ : /,/;
    if ((sep === "," || sep === ".") && count < 2 && !own.test(sep)) return all;
    const whole = Number(head + groups.replace(/[^\d]/g, ""));
    const value = frac ? Number(`${whole}.${frac}`) : whole;
    return formatNumber(value, lang, frac ? frac.length : 0);
  });
}

/** Day-first dates: ISO and "Month D, YYYY" become dd/mm/yyyy and "D Month YYYY". */
function dayFirstDates(s) {
  return s
    .replace(/\b(\d{4})-(\d{2})-(\d{2})(?:[T ][\d:.]+Z?)?\b/g, (_, y, m, d) => `${d}/${m}/${y}`)
    .replace(new RegExp(`\\b(${MONTHS_EN.join("|")}) (\\d{1,2}), (\\d{4})\\b`, "g"), (_, m, d, y) => `${d} ${m} ${y}`);
}

/** Typographic quotes: “…” and ’ in English, « … » and ’ in French. The letters
 *  on each side of an apostrophe may carry an accent: « l'échéance », « s'élève ». */
function quotes(s, lang) {
  let out = s.replace(/([\p{L}\p{N}])'(?=[\p{L}\p{N}])/gu, "$1’");
  out = lang === "fr"
    ? out.replace(/"([^"\n]+)"/g, "«\u00a0$1\u00a0»").replace(/'([^'\n]+)'/g, "«\u00a0$1\u00a0»")
    : out.replace(/"([^"\n]+)"/g, "“$1”").replace(/'([^'\n]+)'/g, "‘$1’");
  return out.replace(/'/g, "’");
}

/** Everything a sentence goes through before it is printed. */
function tidy(text, lang) {
  let s = decodeEntities(text);
  // An id the records did not resolve (reconcile() names the ones they do) is
  // removed: it is not a draft, it is just not a word a person can use.
  s = s.replace(UUID, "").replace(/\(\s*\)/g, "").replace(/ {2,}/g, " ");
  // French keeps a space before : ; ! and ?, one that never starts a line.
  s = lang === "fr" ? s.replace(/ ([,.])/g, "$1").replace(/ ([;:!?])/g, "\u00a0$1") : s.replace(/ ([,.;:])/g, "$1");
  s = s.replace(STORED_REF, humanRef);
  s = dayFirstDates(s);
  s = regroup(s, lang);
  return quotes(s, lang);
}

/* ── Markdown → parts ───────────────────────────────────────────────────── */

/** Inline markdown → spans. A link keeps its words: a document cannot follow an app route. */
function spans(text, lang) {
  const out = [];
  const re = /(\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_|`([^`]+)`|\[([^\]]+)\]\(([^)]*)\))/g;
  const src = String(text || "");
  let last = 0;
  let m;
  const plain = (t, extra = {}) => { if (t) out.push({ text: tidy(t, lang), ...extra }); };
  while ((m = re.exec(src))) {
    plain(src.slice(last, m.index));
    if (m[2] || m[3]) plain(m[2] || m[3], { bold: true });
    else if (m[4] || m[5]) plain(m[4] || m[5], { italic: true });
    else if (m[6]) out.push({ text: decodeEntities(m[6]), code: true });
    else if (m[7]) plain(m[7]);
    last = re.lastIndex;
  }
  plain(src.slice(last));
  return out;
}

const spanText = (list) => list.map((s) => s.text).join("");
const cellsOf = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const isDivider = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

/** The canvas markdown as parts. Rules and blank lines print nothing. */
function parse(markdown, lang) {
  const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
  const parts = [];
  let para = [];
  const flush = () => {
    if (para.length) parts.push({ role: "para", spans: spans(para.join(" "), lang) });
    para = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { flush(); continue; }

    const h = /^(#{1,6})\s+(.*?)\s*#*$/.exec(trimmed);
    if (h) {
      flush();
      parts.push({ role: `h${Math.min(h[1].length, 3)}`, spans: spans(h[2], lang) });
      continue;
    }
    if (trimmed.startsWith("|") && lines[i + 1] && isDivider(lines[i + 1])) {
      flush();
      const align = cellsOf(lines[i + 1]).map((c) => (/:$/.test(c) ? "right" : "left"));
      const columns = cellsOf(line).map((c, n) => ({ label: spanText(spans(c, lang)), align: align[n] || "left" }));
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(cellsOf(lines[i]).map((c) => spanText(spans(c, lang))));
        i += 1;
      }
      i -= 1;
      parts.push({ role: "table", columns, rows });
      continue;
    }
    const bullet = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (bullet) {
      flush();
      const ordered = bullet[2] !== undefined;
      const item = { level: Math.min(Math.floor(bullet[1].length / 2), 2), spans: spans(bullet[3], lang) };
      const prev = parts[parts.length - 1];
      if (prev && prev.role === "list" && prev.ordered === ordered) prev.items.push(item);
      else parts.push({ role: "list", ordered, items: [item] });
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(trimmed);
    if (quote) {
      flush();
      parts.push({ role: "quote", spans: spans(quote[1], lang) });
      continue;
    }
    // Each line is its own paragraph. Markdown would join two lines into one,
    // but the assistant writes one line per point ("Milestones: …", then
    // "Costings: …"), and joined they read as one run-on paragraph.
    para.push(trimmed);
    flush();
  }
  flush();
  return parts;
}

/* ── The title ──────────────────────────────────────────────────────────── */

/**
 * A title without its trailing date or punctuation. "Operations files report,
 * 9 December 2026" is the report's NAME plus the day the model thought it was;
 * the day is printed once, in the period line, from the company's own clock.
 */
const strip = (s) => String(s || "")
  .replace(/[\s.:;,]+$/, "")
  .replace(/[\s,]+(\d{1,2}(er)? \p{L}+ \d{4}|\d{2}\/\d{2}\/\d{4})$/u, "")
  .trim();

/** Spans with their first `n` characters removed, the new first letter a capital. */
function dropPrefix(list, n) {
  const out = [];
  let skip = n;
  for (const sp of list) {
    if (skip >= sp.text.length) { skip -= sp.text.length; continue; }
    out.push({ ...sp, text: sp.text.slice(skip) });
    skip = 0;
  }
  if (out[0]) out[0] = { ...out[0], text: out[0].text.replace(/^\s*(\p{Ll})/u, (_, c) => c.toUpperCase()) };
  return out;
}

/**
 * The report's title, and the parts left once it is taken.
 *
 * A heading wins. Without one, a first line shaped "Operations files report,
 * 9 December 2026: three files are in flight…" is a title and a sentence
 * joined by a colon: the title is the words before the colon, and the
 * sentence stays as the opening paragraph. A short first line with no full
 * stop is a title on its own. Otherwise the report is called what it is.
 */
function titleOf(parts, lang, hint) {
  const first = parts[0];
  if (first && (first.role === "h1" || first.role === "h2")) {
    return { title: strip(spanText(first.spans)), parts: parts.slice(1) };
  }
  if (first && first.role === "para") {
    const text = spanText(first.spans);
    const colon = text.indexOf(": ");
    if (colon > 0 && colon <= 90) {
      // The words before the colon become the title, so the paragraph starts
      // after it: the title (and the day the model thought it was) prints once.
      const rest = dropPrefix(first.spans, colon + 2);
      return { title: strip(text.slice(0, colon)), parts: rest.length ? [{ ...first, spans: rest }, ...parts.slice(1)] : parts.slice(1) };
    }
    if (text.length <= 90 && !/[.!?]\s/.test(text) && !/[.!?]$/.test(text)) return { title: strip(text), parts: parts.slice(1) };
  }
  const h = strip(tidy(hint || "", lang));
  if (h && h.length <= 90 && !h.endsWith("…")) return { title: h, parts };
  return { title: WORDS[lang].report, parts };
}

/* ── Records from the stored answer ─────────────────────────────────────── */

const REF_COLUMN = /(^|_)(ref|reference|number|no|code)$/;
// One rule with the totals the model is given (answer-visuals), so the report's
// Total row and the model's figures can never disagree about what is summed.
const { NOT_SUMMED } = require("../../ai/answer-visuals");
const TITLE_COLUMN = /(^|_)(title|name|label|subject|description)$/;

/** One cell of a stored table, as the report prints it. */
function cellText(value, column, row, columns, lang) {
  const w = WORDS[lang];
  if (value === null || value === undefined || value === "") {
    // A record with no number yet is a draft: say so, never print its id.
    // When its title is in another column of the row, "Draft" alone names it.
    // An operations file is numbered the moment it leaves draft, so a row whose
    // status says otherwise is NOT a draft: its number was not read, and the
    // cell stays empty rather than say something false.
    if (REF_COLUMN.test(column.key) && isDraftRow(row)) {
      const shown = columns.some((c) => TITLE_COLUMN.test(c.key));
      const t = !shown && Object.keys(row).map((key) => (TITLE_COLUMN.test(key) ? row[key] : null)).find(Boolean);
      return t ? `${w.draft} · ${tidy(String(t), lang)}` : w.draft;
    }
    return "";
  }
  if (typeof value === "boolean" || value === "true" || value === "false") return value === true || value === "true" ? w.yes : w.no;
  if (typeof value === "number") return formatNumber(value, lang);
  if (["number", "money", "integer", "decimal"].includes(column.type) && /^-?\d+(\.\d+)?$/.test(String(value))) return formatNumber(Number(value), lang);
  return tidy(String(value), lang);
}

const STATUS_KEY = /(^|_)status$/;
/** No status column, or a status that says draft. */
function isDraftRow(row) {
  const key = Object.keys(row || {}).find((x) => STATUS_KEY.test(x));
  return !key || !row[key] || /draft|brouillon/i.test(String(row[key]));
}

const numeric = (v) => (typeof v === "number" ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null);

/**
 * A stored table as a part, with a TOTAL row computed from its rows: the sum
 * of every column that is a quantity (not an id, a year, a rate or a number
 * that names something), and only when every row was read.
 */
/**
 * An id column prints nothing a person can use. The stored answer types it
 * "id", but the replay hands it back as "text" (so the Excel copy keeps it), so
 * it is also known by its name or by holding nothing but UUIDs.
 */
const ID_KEY = /(^|_)(id|uuid)$/i;
const ONE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isIdColumn(c, rows) {
  if (c.type === "id" || ID_KEY.test(c.key)) return true;
  const values = rows.map((r) => r[c.key]).filter((v) => v !== null && v !== undefined && v !== "");
  return values.length > 0 && values.every((v) => ONE_UUID.test(String(v)));
}

function recordTable(table, lang) {
  const rows = table.rows || [];
  const columns = (table.columns || []).filter((c) => !isIdColumn(c, rows));
  const out = {
    role: "table",
    title: table.title ? tidy(table.title, lang) : "",
    columns: columns.map((c) => {
      const isNum = rows.length > 0 && rows.every((r) => r[c.key] === null || r[c.key] === undefined || numeric(r[c.key]) !== null);
      return { key: c.key, label: tidy(c.label || c.key, lang), align: isNum ? "right" : "left", summed: isNum && !NOT_SUMMED.test(c.key) };
    }),
    rows: rows.map((r) => columns.map((c) => cellText(r[c.key], c, r, columns, lang))),
    count: Number.isFinite(table.total) ? table.total : rows.length,
  };
  const complete = !table.truncated && (table.total === undefined || table.total === rows.length);
  if (complete && rows.length > 1 && out.columns.some((c, i) => c.summed && i > 0)) {
    out.total = out.columns.map((c, i) => {
      if (i === 0) return WORDS[lang].total;
      if (!c.summed) return "";
      return formatNumber(rows.reduce((sum, r) => sum + (numeric(r[c.key]) || 0), 0), lang);
    });
  }
  return out;
}

/** The KPI row: the answer's own computed figures, then each table's row count. */
function kpis(figures, tables, lang) {
  const out = [];
  for (const f of figures || []) {
    const n = numeric(f.value);
    const value = n === null ? tidy(String(f.value === null || f.value === undefined ? "" : f.value), lang) : formatNumber(n, lang);
    out.push({ label: tidy(f.label || "", lang), value: f.unit ? `${value} ${f.unit}` : value });
  }
  for (const t of tables) {
    if (out.length >= 4) break;
    out.push({ label: t.title || "", value: formatNumber(t.count, lang) });
  }
  return out.slice(0, 4).filter((x) => x.label && x.value);
}

/* ── The prose against the records ──────────────────────────────────────── */

const compact = (v) => String(v || "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
const PROSE_REF = /\b[A-Z0-9]{2}-?[0-9A-Z]{12}-?[A-Z0-9]{2}\b/g;

/** Each stored row's reference, title and ids, read from the raw replayed tables. */
function recordsOf(tables) {
  const out = [];
  for (const t of tables || []) {
    const rows = t.rows || [];
    const cols = t.columns || [];
    const ref = cols.find((c) => REF_COLUMN.test(c.key) && !isIdColumn(c, rows));
    const title = cols.find((c) => TITLE_COLUMN.test(c.key));
    const ids = cols.filter((c) => isIdColumn(c, rows));
    for (const r of rows) {
      out.push({
        ref: ref && r[ref.key] ? String(r[ref.key]) : null,
        draft: !(ref && r[ref.key]) && isDraftRow(r),
        hasRefColumn: Boolean(ref),
        title: title && r[title.key] ? decodeEntities(String(r[title.key])).trim() : null,
        ids: ids.map((c) => String(r[c.key] || "").toLowerCase()).filter(Boolean),
      });
    }
  }
  return out;
}

/**
 * The prose names records the way the table does (AI-06, the lead's review).
 * The table said "Draft" for a file whose prose carried a reference: one of the
 * two was wrong, and a report must not print both. The RECORDS decide:
 *   - an id in the prose is that row's reference, or the draft word when the
 *     row has no number; an id no row owns is dropped later by tidy();
 *   - a reference written next to a record's title ("REF (Title)" or
 *     "Title (REF)") is replaced by that row's own reference, or the draft word.
 * Prose about a record the tables do not hold is left as written.
 */
function reconcile(markdown, records, lang) {
  if (!records.length) return markdown;
  const w = WORDS[lang];
  // The row's number, or the draft word for a real draft. A numbered record
  // whose number the table did not read decides nothing (null): the prose's
  // reference is left as written rather than overwritten with a guess.
  const shown = (r) => (r.ref ? humanRef(compact(r.ref)) : r.draft ? w.draft : null);
  let s = String(markdown || "").replace(UUID, (id) => {
    const r = records.find((x) => x.ids.includes(id.toLowerCase()));
    return (r && shown(r)) || id;
  });
  const byTitle = new Map();
  for (const r of records) {
    if (!r.title || !r.hasRefColumn) continue;
    const key = r.title.toLowerCase();
    byTitle.set(key, byTitle.has(key) ? null : r); // an ambiguous title decides nothing
  }
  const find = (title) => byTitle.get(decodeEntities(title).trim().toLowerCase()) || null;
  s = s.replace(new RegExp(`${PROSE_REF.source}(\\s*\\(([^()\\n]{1,80})\\))`, "g"), (all, tail, title) => {
    const r = find(title);
    return r && shown(r) ? `${shown(r)}${tail}` : all;
  });
  s = s.replace(new RegExp(`([^()\\n]{1,80}?)(\\s*\\()${PROSE_REF.source}(\\))`, "g"), (all, title, open, close) => {
    // The words before "(REF)" END with the record's title: "- Paint", "the
    // Paint", "client X, Paint". The longest title that ends them wins.
    const before = decodeEntities(title).trim().toLowerCase();
    let r = null;
    let best = 0;
    for (const [key, rec] of byTitle) {
      if (!rec || key.length <= best) continue;
      if (before === key || before.endsWith(` ${key}`)) { r = rec; best = key.length; }
    }
    return r && shown(r) ? `${title}${open}${shown(r)}${close}` : all;
  });
  return s;
}

/** A number as written in prose ("13", "282 082", "1,250,000"), or null. */
function proseNumber(text) {
  const digits = String(text).replace(/[\s\u00a0\u202f,.]/g, "");
  return /^\d+$/.test(digits) ? Number(digits) : null;
}

/**
 * Sentences whose figures contradict the records, dropped (AI-06, the lead's
 * review): "13 of the 14 milestones are overdue" printed right under a table
 * whose overdue column summed to 13 over three files and whose 14 belonged to
 * ONE file. The pattern is a total of several rows set against a figure that
 * is not a total ("N of [the] M", "N out of M", "N des M", "N sur [les] M"): N is a column
 * sum no single row carries, and M is no sum, count or headline figure.
 *
 * Only judged when every row was read: a partial read proves nothing. A
 * per-record claim ("1 of 14 milestones done") is never touched, since 1 is a
 * row's own value. Returns the markdown and how many sentences went.
 */
function dropContradictions(markdown, tables, figures) {
  const complete = (tables || []).filter((t) => !t.truncated && (t.total === undefined || t.total === (t.rows || []).length) && (t.rows || []).length > 1);
  if (!complete.length) return { markdown, dropped: 0 };
  const totals = new Set();
  const rowValues = new Set();
  for (const f of figures || []) { const n = numeric(f.value); if (n !== null) totals.add(n); }
  for (const t of complete) {
    const rows = t.rows;
    totals.add(rows.length);
    if (Number.isFinite(t.total)) totals.add(t.total);
    for (const c of t.columns || []) {
      const values = rows.map((r) => numeric(r[c.key]));
      for (const v of values) if (v !== null) rowValues.add(v);
      if (NOT_SUMMED.test(c.key) || isIdColumn(c, rows) || values.every((v) => v === null)) continue;
      totals.add(Math.round(values.reduce((a, v) => a + (v || 0), 0) * 1e6) / 1e6);
    }
  }
  const CLAIM = /(\d[\d\s\u00a0\u202f,.]*\d|\d)\s+(?:of|out of|sur|des|parmi)\s+(?:the\s+|les\s+)?(\d[\d\s\u00a0\u202f,.]*\d|\d)\b/gi;
  const wrong = (sentence) => {
    for (const m of sentence.matchAll(CLAIM)) {
      const n = proseNumber(m[1]);
      const of = proseNumber(m[2]);
      if (n === null || of === null) continue;
      if (totals.has(n) && !rowValues.has(n) && !totals.has(of)) return true;
    }
    return false;
  };
  let dropped = 0;
  const lines = String(markdown || "").split("\n").map((line) => {
    const lead = (line.match(/^\s*(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+|>\s*)?/) || [""])[0];
    const sentences = line.slice(lead.length).split(/(?<=[.!?])\s+/);
    const kept = sentences.filter((x) => { const bad = wrong(x); if (bad) dropped += 1; return !bad; });
    if (kept.length === sentences.length) return line;
    const rest = kept.join(" ").trim();
    return rest ? lead + rest.replace(/^\p{Ll}/u, (c) => c.toUpperCase()) : null;
  }).filter((line) => line !== null);
  return { markdown: lines.join("\n"), dropped };
}

/* ── The layout ─────────────────────────────────────────────────────────── */

/** dd/mm/yyyy in the company's time zone. */
function dayOf(date, timezone) {
  try {
    return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: timezone || "UTC" }).format(date);
  } catch {
    /* @silent:parse an unknown zone falls back to UTC, still day-first */
    return k.dateFmt(date);
  }
}

/**
 * The whole report as ordered parts.
 *
 * @param {object} input
 *   markdown       the canvas text
 *   title          the title the client proposed (used only when the text has none)
 *   tables         stored answer tables, replayed: { title, columns, rows, total, truncated }
 *   figures        the answer's computed figures: { label, value, unit }
 *   reference      e.g. RPT-20261210-7F3K
 *   generatedAt    Date
 *   timezone       the company's IANA zone
 *   preparedBy     the person's name
 *   preparedFor    who it is for (the company)
 *   test           a TEST copy: watermarked
 *   language       force "en" | "fr"; otherwise the AI's language
 */
function reportLayout(input = {}) {
  const lang = input.language === "fr" || input.language === "en" ? input.language : languageOf(input.markdown);
  const w = WORDS[lang];
  const when = input.generatedAt instanceof Date ? input.generatedAt : new Date();
  const today = dayOf(when, input.timezone);

  // The prose is checked against the records before it is laid out: names as
  // the table names them, and no sentence whose figures the table disproves.
  const checked = dropContradictions(reconcile(input.markdown, recordsOf(input.tables), lang), input.tables, input.figures);
  const body = parse(checked.markdown, lang);
  if (checked.dropped) body.push({ role: "para", spans: [{ text: w.dropped, italic: true }] });
  const { title, parts } = titleOf(body, lang, input.title);
  const tables = (input.tables || []).map((t) => recordTable(t, lang)).filter((t) => t.rows.length);

  // The records go after the opening paragraphs and before the first section,
  // which is where a reader expects "the files at a glance".
  const firstHeading = parts.findIndex((p) => /^h[1-3]$/.test(p.role));
  const at = firstHeading === -1 ? parts.length : firstHeading;
  const recordParts = tables.flatMap((t) => [...(t.title ? [{ role: "h2", spans: [{ text: t.title }] }] : []), t]);
  const flow = [...parts.slice(0, at), ...recordParts, ...parts.slice(at)];

  const block = [
    [w.reference, input.reference || ""],
    [w.date, today],
    [w.period, `${w.asAt} ${today}`],
    [w.preparedFor, input.preparedFor ? tidy(input.preparedFor, lang) : ""],
    [w.preparedBy, input.preparedBy ? `${tidy(input.preparedBy, lang)} ${w.withAi}` : w.withAi.replace(/^\w/, (c) => c.toUpperCase())],
  ].filter((r) => r[1]);

  return {
    lang,
    title,
    filename: title,
    watermark: input.test ? w.test : "",
    foot: { left: w.confidential, middle: `${w.figuresFrom} ${today}`, page: w.page, of: w.of },
    parts: [
      { role: "title", text: title },
      { role: "period", text: `${w.asAt} ${today}` },
      { role: "block", rows: block },
      ...(() => { const row = kpis(input.figures, tables, lang); return row.length ? [{ role: "kpis", items: row }] : []; })(),
      ...flow,
    ],
  };
}

/* ── PDF: the layout on the kit's shell ─────────────────────────────────── */

function spansHtml(list) {
  return (list || []).map((s) => {
    let t = k.esc(s.text);
    if (s.code) t = `<code>${t}</code>`;
    if (s.bold) t = `<strong>${t}</strong>`;
    if (s.italic) t = `<em>${t}</em>`;
    return t;
  }).join("");
}

function tableHtml(p) {
  const head = p.columns.map((c) => `<th${c.align === "right" ? ' class="r"' : ""}>${k.esc(c.label)}</th>`).join("");
  const row = (cells, cls = "") => `<tr${cls}>${cells.map((v, i) => `<td${(p.columns[i] || {}).align === "right" ? ' class="r"' : ""}>${k.esc(v)}</td>`).join("")}</tr>`;
  return `<table class="rp-t"><thead><tr>${head}</tr></thead><tbody>${p.rows.map((r) => row(r)).join("")}${p.total ? row(p.total, ' class="tot"') : ""}</tbody></table>`;
}

function partHtml(p) {
  switch (p.role) {
    case "title": return `<h1 class="rp-title">${k.esc(p.text)}</h1>`;
    case "period": return `<div class="rp-period">${k.esc(p.text)}</div>`;
    case "block": return `<dl class="rp-block">${p.rows.map(([a, b]) => `<div><dt>${k.esc(a)}</dt><dd>${k.esc(b)}</dd></div>`).join("")}</dl>`;
    case "kpis": return `<div class="rp-kpis">${p.items.map((x) => `<div class="kpi"><div class="v">${k.esc(x.value)}</div><div class="l">${k.esc(x.label)}</div></div>`).join("")}</div>`;
    case "h1": case "h2": case "h3": return `<${p.role} class="rp-${p.role}">${spansHtml(p.spans)}</${p.role}>`;
    case "para": return `<p>${spansHtml(p.spans)}</p>`;
    case "quote": return `<blockquote>${spansHtml(p.spans)}</blockquote>`;
    case "list": {
      const tag = p.ordered ? "ol" : "ul";
      return `<${tag}>${p.items.map((it) => `<li class="lv${it.level}">${spansHtml(it.spans)}</li>`).join("")}</${tag}>`;
    }
    case "table": return tableHtml(p);
    default: return "";
  }
}

/**
 * The @font-face rules of the body's family, for the footer. Chromium draws the
 * page footer in a context of its own that sees none of the page's fonts, so
 * without them the footer fell back to the system sans and printed in a
 * different face from the body above it (the lead's review of #854).
 */
function bodyFaces(cfg) {
  const c = { ...k.defaults(), ...cfg };
  const families = [cfg.fontBody, ...String(c.font || "").split(",")]
    .map((x) => String(x || "").replace(/['"]/g, "").trim())
    .filter((x) => x && !/^(sans-serif|serif|monospace|system-ui)$/i.test(x));
  const blocks = fontFaceCss().split("@font-face{").slice(1).map((b) => `@font-face{${b.slice(0, b.indexOf("}") + 1)}`);
  for (const family of families) {
    const own = blocks.filter((b) => b.includes(`font-family:'${family}'`) && b.includes("font-style:normal"));
    if (own.length) return { family, css: own.join("") };
  }
  return { family: null, css: "" };
}

/** Chromium's per-page footer: confidentiality, provenance, page X of Y, in the body's face. */
function pageFooter(layout, cfg) {
  const c = { ...k.defaults(), ...cfg };
  const f = layout.foot;
  const faces = bodyFaces(cfg);
  const family = faces.family ? `'${faces.family}', sans-serif` : "sans-serif";
  return (faces.css ? `<style>${faces.css}</style>` : "")
    + `<div style="width:100%;font-size:${SCALE.foot}pt;color:${c.muted};padding:0 ${c.margin_mm}mm;display:flex;justify-content:space-between;font-family:${family};">`
    + `<span>${k.esc(f.left)}</span><span>${k.esc(f.middle)}</span>`
    + `<span>${k.esc(f.page)} <span class="pageNumber"></span> ${k.esc(f.of)} <span class="totalPages"></span></span></div>`;
}

function style(cfg) {
  const c = { ...k.defaults(), ...cfg };
  const display = cfg.fontDisplay ? `'${String(cfg.fontDisplay).replace(/'/g, "")}', ${c.font}` : c.font;
  const body = cfg.fontBody ? `'${String(cfg.fontBody).replace(/'/g, "")}', ${c.font}` : c.font;
  return `<style>
    .rp { font-family: ${body}; font-size: ${SCALE.body}pt; color: ${c.ink}; }
    .rp-title { font-family: ${display}; font-size: ${SCALE.title}pt; margin: 6mm 0 1mm; color: ${c.ink}; }
    .rp-period { font-size: ${SCALE.period}pt; color: ${c.muted}; margin-bottom: 4mm; }
    .rp-block { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1.5mm 6mm; margin: 0 0 5mm; padding: 3mm 4mm; background: ${c.band}; border-top: 0.6mm solid ${c.accent}; font-size: ${SCALE.block}pt; }
    .rp-block dt { color: ${c.muted}; font-size: ${SCALE.kpiLabel}pt; text-transform: uppercase; letter-spacing: 0.08em; }
    .rp-block dd { margin: 0; font-weight: 600; }
    .rp-kpis { display: flex; gap: 4mm; margin: 0 0 6mm; }
    .rp-kpis .kpi { flex: 1; border: 0.3mm solid ${c.line}; border-radius: 1.5mm; padding: 3mm 4mm; }
    .rp-kpis .v { font-family: ${display}; font-size: ${SCALE.kpiValue}pt; font-weight: 700; color: ${c.ink}; }
    .rp-kpis .l { font-size: ${SCALE.kpiLabel}pt; color: ${c.muted}; text-transform: uppercase; letter-spacing: 0.08em; margin-top: 0.5mm; }
    .rp h1, .rp h2, .rp h3 { font-family: ${display}; color: ${c.ink}; break-after: avoid; }
    .rp-h1 { font-size: ${SCALE.h1}pt; margin: 6mm 0 2mm; padding-bottom: 1mm; border-bottom: 0.3mm solid ${c.line}; }
    .rp-h2 { font-size: ${SCALE.h2}pt; margin: 5mm 0 2mm; }
    .rp-h3 { font-size: ${SCALE.h3}pt; margin: 4mm 0 1.5mm; }
    .rp p { margin: 0 0 2.5mm; line-height: 1.5; }
    .rp ul, .rp ol { margin: 0 0 3mm; padding-left: 6mm; }
    .rp li { margin: 0 0 1mm; line-height: 1.45; }
    .rp li::marker { color: ${c.accent}; }
    .rp li.lv1 { margin-left: 5mm; } .rp li.lv2 { margin-left: 10mm; }
    .rp blockquote { margin: 0 0 3mm; padding-left: 3mm; border-left: 0.6mm solid ${c.accent}; color: ${c.muted}; }
    .rp code { font-family: ${c.monoFont}; font-size: 0.92em; }
    .rp-t { width: 100%; border-collapse: collapse; margin: 0 0 5mm; font-size: ${SCALE.table}pt; }
    .rp-t th { text-align: left; font-size: ${SCALE.kpiLabel}pt; text-transform: uppercase; letter-spacing: 0.06em; color: ${c.muted}; background: ${c.band}; padding: 1.8mm 2mm; border-bottom: 0.4mm solid ${c.accent}; }
    .rp-t td { padding: 1.6mm 2mm; border-bottom: 0.2mm solid ${c.line}; vertical-align: top; }
    .rp-t tr { break-inside: avoid; }
    .rp-t .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .rp-t tr.tot td { font-weight: 700; border-top: 0.4mm solid ${c.ink}; border-bottom: none; }
  </style>`;
}

/**
 * The letterhead both renderers print: the kit's composed blocks, so the
 * tenant's logo from Appearance sits where the payslip puts it, and the
 * company's name printed ONCE. A company with no logo gets its name as the
 * wordmark in the logo's place, and the company-name block beside it then said
 * it a second time (the lead's review of #854), so that block steps aside.
 */
function letterhead(entity, cfg, lang) {
  const lh = k.composed(entity, { ...cfg, language: lang });
  const wordmark = (lh.header || []).some((b) => b.visible && b.id === "logo" && b.kind === "wordmark");
  if (!wordmark) return lh;
  return { ...lh, header: lh.header.map((b) => (b.id === "company_name" ? { ...b, visible: false } : b)) };
}

/** The PDF's HTML: the kit's shell and letterhead, the layout in between. */
function toHtml(layout, cfg = {}, entity = {}) {
  const base = { ...cfg, language: layout.lang, watermark: layout.watermark };
  const sheet = { ...base, letterhead: letterhead(entity, base, layout.lang) };
  const body = [
    `<meta name="praxis-page-footer" content="${k.esc(pageFooter(layout, sheet))}">`,
    style(sheet),
    k.standardHead(entity, sheet),
    `<div class="rp" lang="${layout.lang}">${layout.parts.map(partHtml).join("")}</div>`,
  ].join("");
  return k.shell(layout.title, body, sheet);
}

/* ── Word: the same layout with the docx package ────────────────────────── */

/** "#1F6F43" → "1F6F43". */
const hex = (colour, fallback) => {
  const m = /^#?([0-9a-f]{6})/i.exec(String(colour || "").trim());
  return m ? m[1].toUpperCase() : fallback;
};
/** The first family of a CSS font stack, which is what Word asks for by name. */
const family = (stack, fallback) => String(stack || "").split(",")[0].trim().replace(/^["']|["']$/g, "") || fallback;

/** A data: URL as { type, data } for an ImageRun, or null. */
/**
 * A data-URL picture as Word can embed it. Word takes PNG, JPEG, GIF and BMP
 * only, and Appearance stores a tenant's logo as WebP (the image pipeline's
 * brand derivative), so anything else is redrawn as PNG first. Without that
 * the Word letterhead silently lost the logo the PDF printed.
 */
async function dataImage(url) {
  const m = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(String(url || ""));
  if (!m) return null;
  const kind = m[1].toLowerCase();
  const data = Buffer.from(m[2], "base64");
  if (/^(png|jpe?g|gif|bmp)$/.test(kind)) return { type: kind.startsWith("jp") ? "jpg" : kind, data };
  try {
    return { type: "png", data: await require("sharp")(data, { density: 300 }).png().toBuffer() };
  } catch {
    /* @silent:parse a picture sharp cannot read prints no logo, as before, and the name still does */
    return null;
  }
}

/** The TEST watermark as a picture: Word has no text watermark the docx package can write. */
async function watermarkPng(text, accent) {
  const sharp = require("sharp");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><text x="600" y="640" font-family="sans-serif" font-size="300" font-weight="800" fill="#${accent}" fill-opacity="0.05" text-anchor="middle" transform="rotate(-35 600 600)" letter-spacing="30">${k.esc(text)}</text></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/** The layout as a .docx Buffer. */
async function toDocx(layout, cfg = {}, entity = {}) {
  const d = require("docx");
  const c = { ...k.defaults(), ...cfg };
  const tone = { accent: hex(c.accent, "F5821F"), ink: hex(c.ink, "101E34"), muted: hex(c.muted, "6B7A90"), line: hex(c.line, "E4ECF6"), band: hex(c.band, "F2F6FB") };
  const bodyFont = cfg.fontBody || family(c.font, "Calibri");
  const displayFont = cfg.fontDisplay || bodyFont;
  const pt = (n) => Math.round(n * 2); // docx sizes are half-points

  const runs = (list, base = {}) => (list || []).map((s) => new d.TextRun({
    ...base, text: s.text, bold: s.bold || base.bold, italics: s.italic || base.italics, ...(s.code ? { font: family(c.monoFont, "Consolas") } : {}),
  }));
  const cellBorder = { style: d.BorderStyle.SINGLE, size: 2, color: tone.line };
  const none = { style: d.BorderStyle.NONE, size: 0, color: "FFFFFF" };

  const table = (p) => {
    const cell = (text, i, { header = false, total = false } = {}) => new d.TableCell({
      shading: header ? { type: d.ShadingType.CLEAR, fill: tone.band, color: "auto" } : undefined,
      borders: { top: total ? { style: d.BorderStyle.SINGLE, size: 6, color: tone.ink } : none, left: none, right: none, bottom: header ? { style: d.BorderStyle.SINGLE, size: 6, color: tone.accent } : cellBorder },
      margins: { top: 60, bottom: 60, left: 90, right: 90 },
      children: [new d.Paragraph({
        alignment: (p.columns[i] || {}).align === "right" ? d.AlignmentType.RIGHT : d.AlignmentType.LEFT,
        children: [new d.TextRun({ text: String(text), size: pt(header ? SCALE.kpiLabel : SCALE.table), bold: header || total, color: header ? tone.muted : tone.ink, allCaps: header })],
      })],
    });
    const rows = [
      new d.TableRow({ tableHeader: true, children: p.columns.map((col, i) => cell(col.label, i, { header: true })) }),
      ...p.rows.map((r) => new d.TableRow({ cantSplit: true, children: r.map((v, i) => cell(v, i)) })),
      ...(p.total ? [new d.TableRow({ children: p.total.map((v, i) => cell(v, i, { total: true })) })] : []),
    ];
    return [new d.Table({ width: { size: 100, type: d.WidthType.PERCENTAGE }, rows }), new d.Paragraph({ spacing: { after: 120 }, children: [] })];
  };

  const heading = (p) => {
    const size = { h1: SCALE.h1, h2: SCALE.h2, h3: SCALE.h3 }[p.role];
    return new d.Paragraph({
      heading: { h1: d.HeadingLevel.HEADING_1, h2: d.HeadingLevel.HEADING_2, h3: d.HeadingLevel.HEADING_3 }[p.role],
      keepNext: true,
      spacing: { before: 240, after: 100 },
      ...(p.role === "h1" ? { border: { bottom: { style: d.BorderStyle.SINGLE, size: 4, color: tone.line, space: 2 } } } : {}),
      children: runs(p.spans, { font: displayFont, size: pt(size), bold: true, color: tone.ink }),
    });
  };

  const children = [];
  for (const p of layout.parts) {
    switch (p.role) {
      case "title":
        children.push(new d.Paragraph({ spacing: { before: 120, after: 40 }, children: [new d.TextRun({ text: p.text, font: displayFont, size: pt(SCALE.title), bold: true, color: tone.ink })] }));
        break;
      case "period":
        children.push(new d.Paragraph({ spacing: { after: 160 }, children: [new d.TextRun({ text: p.text, size: pt(SCALE.period), color: tone.muted })] }));
        break;
      case "block": {
        const perRow = 3;
        const rows = [];
        for (let i = 0; i < p.rows.length; i += perRow) {
          const slice = p.rows.slice(i, i + perRow);
          while (slice.length < perRow) slice.push(["", ""]);
          rows.push(new d.TableRow({
            children: slice.map(([a, b]) => new d.TableCell({
              shading: { type: d.ShadingType.CLEAR, fill: tone.band, color: "auto" },
              borders: { top: i === 0 ? { style: d.BorderStyle.SINGLE, size: 12, color: tone.accent } : none, bottom: none, left: none, right: none },
              margins: { top: 70, bottom: 70, left: 110, right: 110 },
              children: [
                new d.Paragraph({ children: [new d.TextRun({ text: a, size: pt(SCALE.kpiLabel), color: tone.muted, allCaps: true })] }),
                new d.Paragraph({ children: [new d.TextRun({ text: b, size: pt(SCALE.block), bold: true, color: tone.ink })] }),
              ],
            })),
          }));
        }
        children.push(new d.Table({ width: { size: 100, type: d.WidthType.PERCENTAGE }, rows }), new d.Paragraph({ spacing: { after: 160 }, children: [] }));
        break;
      }
      case "kpis":
        children.push(new d.Table({
          width: { size: 100, type: d.WidthType.PERCENTAGE },
          rows: [new d.TableRow({
            children: p.items.map((x) => new d.TableCell({
              borders: { top: cellBorder, bottom: cellBorder, left: cellBorder, right: cellBorder },
              margins: { top: 90, bottom: 90, left: 120, right: 120 },
              children: [
                new d.Paragraph({ children: [new d.TextRun({ text: x.value, font: displayFont, size: pt(SCALE.kpiValue), bold: true, color: tone.ink })] }),
                new d.Paragraph({ children: [new d.TextRun({ text: x.label, size: pt(SCALE.kpiLabel), color: tone.muted, allCaps: true })] }),
              ],
            })),
          })],
        }), new d.Paragraph({ spacing: { after: 160 }, children: [] }));
        break;
      case "h1": case "h2": case "h3":
        children.push(heading(p));
        break;
      case "para":
        children.push(new d.Paragraph({ spacing: { after: 120, line: 300 }, children: runs(p.spans, { size: pt(SCALE.body), color: tone.ink }) }));
        break;
      case "quote":
        children.push(new d.Paragraph({
          indent: { left: 280 },
          border: { left: { style: d.BorderStyle.SINGLE, size: 12, color: tone.accent, space: 8 } },
          spacing: { after: 120 },
          children: runs(p.spans, { size: pt(SCALE.body), color: tone.muted }),
        }));
        break;
      case "list":
        for (const it of p.items) {
          children.push(new d.Paragraph({
            ...(p.ordered ? { numbering: { reference: "rp-numbered", level: it.level } } : { numbering: { reference: "rp-bullets", level: it.level } }),
            spacing: { after: 60 },
            children: runs(it.spans, { size: pt(SCALE.body), color: tone.ink }),
          }));
        }
        break;
      case "table":
        children.push(...table(p));
        break;
      default:
    }
  }

  // The letterhead: the SAME composed blocks the PDF prints (kit.standardHead),
  // on the same grid: each row of blocks is a borderless table row, each block
  // column a cell spanning its share of the 12 columns, aligned as the kit
  // aligns it. A picture line is the logo; the rest are its text lines.
  const linePara = async (b, l, align) => {
    if (l.type === "image") {
      const img = await dataImage(l.src);
      if (!img) return null;
      let width = 150;
      let height = 50;
      try {
        const meta = await require("sharp")(img.data).metadata();
        if (meta.width && meta.height) { height = 46; width = Math.round((meta.width / meta.height) * height); }
      } catch {
        /* @silent:parse an unreadable logo keeps the default box */
      }
      return new d.Paragraph({ alignment: align, children: [new d.ImageRun({ type: img.type, data: img.data, transformation: { width, height } })] });
    }
    if (!l.text) return null;
    const wordmark = l.type === "wordmark";
    const name = wordmark || b.id === "company_name";
    return new d.Paragraph({
      alignment: align,
      children: [new d.TextRun({ text: l.text, font: name ? displayFont : bodyFont, size: pt(wordmark ? 14 : name ? 11 : 7.5), bold: name, color: wordmark ? tone.accent : name ? tone.ink : tone.muted })],
    });
  };
  const head = [];
  const live = (letterhead(entity, cfg, layout.lang).header || []).filter((b) => b.visible && b.lines && b.lines.length);
  const grid = new Map();
  for (const b of live) {
    if (!grid.has(b.row)) grid.set(b.row, new Map());
    const cols = grid.get(b.row);
    if (!cols.has(b.col)) cols.set(b.col, []);
    cols.get(b.col).push(b);
  }
  const ALIGN = { left: d.AlignmentType.LEFT, center: d.AlignmentType.CENTER, right: d.AlignmentType.RIGHT };
  const noBorders = { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none };
  const TWIPS = 9600; // the text width of an A4 page at these margins
  for (const r of [...grid.keys()].sort((a, z) => a - z)) {
    const cols = grid.get(r);
    const cells = [];
    for (const col of [...cols.keys()].sort((a, z) => a - z)) {
      const cell = cols.get(col);
      const span = Math.min(12 - col, Math.max(...cell.map((b) => b.span || 12)));
      const align = ALIGN[cell[0].align] || d.AlignmentType.LEFT;
      const paras = [];
      for (const b of cell) for (const l of b.lines) { const para = await linePara(b, l, align); if (para) paras.push(para); }
      if (paras.length) cells.push(new d.TableCell({ width: { size: Math.round((TWIPS * span) / 12), type: d.WidthType.DXA }, borders: noBorders, children: paras }));
    }
    if (cells.length) head.push(new d.Table({ width: { size: TWIPS, type: d.WidthType.DXA }, borders: noBorders, rows: [new d.TableRow({ children: cells })] }));
  }
  head.push(new d.Paragraph({ border: { bottom: { style: d.BorderStyle.SINGLE, size: 8, color: tone.accent, space: 4 } }, children: [] }));
  if (layout.watermark) {
    head.push(new d.Paragraph({
      children: [new d.ImageRun({
        type: "png",
        data: await watermarkPng(layout.watermark, tone.accent),
        transformation: { width: 520, height: 520 },
        floating: {
          behindDocument: true,
          horizontalPosition: { relative: d.HorizontalPositionRelativeFrom.PAGE, align: d.HorizontalPositionAlign.CENTER },
          verticalPosition: { relative: d.VerticalPositionRelativeFrom.PAGE, align: d.VerticalPositionAlign.CENTER },
        },
      })],
    }));
  }

  const f = layout.foot;
  const footSize = pt(SCALE.foot);
  const footer = new d.Footer({
    children: [new d.Paragraph({
      tabStops: [{ type: d.TabStopType.CENTER, position: 4800 }, { type: d.TabStopType.RIGHT, position: 9600 }],
      children: [
        new d.TextRun({ text: f.left, size: footSize, color: tone.muted }),
        new d.TextRun({ text: `\t${f.middle}\t${f.page} `, size: footSize, color: tone.muted }),
        new d.TextRun({ children: [d.PageNumber.CURRENT], size: footSize, color: tone.muted }),
        new d.TextRun({ text: ` ${f.of} `, size: footSize, color: tone.muted }),
        new d.TextRun({ children: [d.PageNumber.TOTAL_PAGES], size: footSize, color: tone.muted }),
      ],
    })],
  });

  const level = (n, text, format) => ({
    level: n, format, text, alignment: d.AlignmentType.START,
    style: { paragraph: { indent: { left: 360 + n * 360, hanging: 260 } }, run: { color: tone.accent } },
  });
  const doc = new d.Document({
    creator: "Praxis AI",
    title: layout.title,
    styles: { default: { document: { run: { font: bodyFont, size: pt(SCALE.body), color: tone.ink } } } },
    numbering: {
      config: [
        { reference: "rp-bullets", levels: [0, 1, 2].map((n) => level(n, "•", d.LevelFormat.BULLET)) },
        { reference: "rp-numbered", levels: [0, 1, 2].map((n) => level(n, `%${n + 1}.`, d.LevelFormat.DECIMAL)) },
      ],
    },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1100, bottom: 1000, left: 1000, right: 1000 } } },
      headers: { default: new d.Header({ children: head }) },
      footers: { default: footer },
      children,
    }],
  });
  return Buffer.from(await d.Packer.toBuffer(doc));
}

module.exports = {
  reportLayout,
  languageOf,
  toHtml,
  toDocx,
  WORDS,
  SCALE,
  _internal: {
    reconcile, dropContradictions, recordsOf, letterhead, pageFooter, languageOf, tidy, regroup, quotes, dayFirstDates, decodeEntities, humanRef, titleOf, parse, recordTable, kpis, formatNumber },
};
