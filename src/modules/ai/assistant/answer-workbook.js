/**
 * A Praxis AI answer as a designed Excel workbook.
 *
 *   const buffer = await buildAnswerWorkbook(answer, context);
 *
 * WHAT THE FILE IS FOR. An answer with data in it is an Overview (headline
 * figures, charts) and a Table (every row). The download has to survive being
 * forwarded: it is opened weeks later by somebody who never saw the question,
 * on a machine that never ran the app. So the workbook carries its own
 * provenance, the way MyCity's read export does, and goes further on the
 * design, because the owner asked for a file that looks made, not dumped:
 *
 *   Summary          only when the answer has headline figures: the figures as
 *                    tiles (typed numbers, not text), the question, and a
 *                    linked contents list of the sheets
 *   one sheet per    a title block (title, row count, source and filters, a
 *   table            notice line for Test or for a file that stopped at the
 *                    ceiling), a frozen branded header with an autofilter,
 *                    typed cells, subtle banding in a tint of the tenant's
 *                    primary, and a Total row of live SUBTOTAL formulas
 *   About This File  who asked, when, the environment, each table's source,
 *                    filters, rows in the file against rows in the answer, a
 *                    plain sentence when a table stopped at the ceiling, and
 *                    which fields were hidden for this person's role
 *
 * WHY A SECOND LAYOUT BESIDE services/spreadsheet.buildWorkbook. That builder
 * puts the header in row 1 because import templates are parsed by it, and its
 * cover is the generic export cover. An answer is never imported back; it is
 * read. The primitives are the shared ones (sheet naming, the formula-injection
 * lock, timezone-correct date serials, currency decimals, the tenant context),
 * so the rules that make an export correct live in one place and only the
 * arrangement differs.
 *
 * INPUT (the contract the answer engine calls with; keep it stable):
 *
 *   {
 *     title, question, askedBy, askedAt, env,            // env "sandbox"|"test" stamps TEST
 *     figures: [{ label, value, unit }],                 // unit: an ISO currency code,
 *                                                        // "percent" (value in points, 18.5
 *                                                        // means 18.5%), "count", or a word
 *                                                        // such as "days" shown under it
 *     tables: [{
 *       title,
 *       columns: [{ key, label, type, currency }],       // type: text|number|integer|money|
 *                                                        // percent|date|datetime|boolean
 *       rows: [{ [key]: value }],
 *       total,          // rows the answer has; more than rows.length means the file is short
 *       complete,       // false when rows are not every row
 *       source: { label, filters: [{ label, value }] },
 *       masked: [label],                                 // fields hidden for this person
 *     }],
 *   }
 *
 *   Value conventions: money and number are numbers or numeric strings
 *   (Postgres NUMERIC arrives as a string); percent is in POINTS and is stored
 *   as the fraction Excel expects (18.5 becomes 0.185 shown 18.5%); date is
 *   YYYY-MM-DD; datetime is an ISO instant, shown on the entity's wall clock.
 *   Optional per column: `total: true|false` overrides the default (money and
 *   number columns are totalled). Optional per table: `totals: false` drops the
 *   Total row, `emphasis: [rowIndex]` sets rows in bold (a total row the table
 *   already carries).
 *
 * `context` is the tenant WorkbookContext (services/spreadsheet resolveContext,
 * run inside the caller's tenant connection): branding, currency decimals,
 * timezone. Without one the neutral default renders, which is for unit tests.
 *
 * COPY RULES this file keeps, because a tenant reads every string in it:
 * chrome (sheet names, column headers, labels) is Title Case, messages
 * (notes, notices) are sentence case, French is never retitled, dates are
 * day-first, and there is no em dash anywhere (chrome that arrives with one is
 * rewritten; the test suite reads every cell to hold that).
 */
"use strict";

const ExcelJS = require("exceljs");
const { currencies } = require("@praxis/shared");
const { neutralContext } = require("../../../services/spreadsheet/context");
const { textOut } = require("../../../services/spreadsheet/build");
const {
  sheetName,
  hexToArgb,
  moneyNumFmt,
  serialDate,
  safeTimezone,
} = require("../../../services/spreadsheet/helpers");

/** The most rows one table puts in the file. Decision 15 in MyCity, kept: more
 *  than a year of daily records, and still a file Excel opens in seconds. */
const EXPORT_ROW_CEILING = 25000;
/** The most tables one answer turns into sheets. */
const MAX_TABLES = 25;

const ABOUT_SHEET = "About This File";
const SUMMARY_SHEET = "Summary";
const POWERED_BY_URL = "https://praxisls.com";

/** Where a table sheet's parts sit. Every table sheet has the same shape, so
 *  a person who learnt one has learnt them all. */
const ROW = Object.freeze({ title: 1, meta: 2, notice: 3, header: 4, data: 5 });

/* Neutral inks. Not brand colours on purpose: body text stays readable
   whatever primary a tenant picked. */
const INK = "FF111827";
const MUTED = "FF6B7280";
const RULE = "FFE5E7EB";
const GREY_TAB = "FF9CA3AF";
/* Test is red whatever the brand is: a tenant whose primary is red still needs
   a Test file to look like a Test file (services/spreadsheet SANDBOX_STAMP). */
const TEST_RED = "FFB91C1C";
const TEST_FILL = "FFFDECEC";
const NOTICE_INK = "FF92400E";
const NOTICE_FILL = "FFFFF7ED";

const TYPES = new Set(["text", "number", "integer", "money", "percent", "date", "datetime", "boolean"]);
const NUMERIC = new Set(["number", "integer", "money", "percent"]);

/* ── Copy ────────────────────────────────────────────────────────────────── */

/* The minor words English title case leaves lowercase: the same list as the
   prose gate (client/scripts/check-prose.mjs), so a header this file writes
   is one that gate would pass. */
const MINOR = new Set([
  "a", "an", "the", "and", "but", "or", "nor", "for", "so", "yet",
  "as", "at", "by", "in", "of", "off", "on", "per", "to", "up", "via", "with",
  "from", "into", "over", "vs",
]);
/* Units stay as written: "Weight (kg)" must not become "Weight (Kg)". */
const UNITS = new Set(["kg", "km", "m", "t", "l", "h", "min", "mm", "cm", "g", "ml", "pcs", "ht", "ttc"]);
/* Enough to recognise a French label, which is never retitled ("Factures
   impayées", not "Factures Impayées"). A false positive costs a lowercase
   word; a false negative costs French typography, which is the worse error. */
const FRENCH_MARKS = /[àâäçéèêëîïôöùûüÿœæ]/i;
const FRENCH_WORDS = new Set([
  "de", "des", "du", "la", "le", "les", "et", "en", "au", "aux", "par", "pour",
  "sur", "dans", "avec", "sans", "un", "une", "selon", "entre", "chez",
]);

function looksFrench(s) {
  const text = String(s || "");
  if (FRENCH_MARKS.test(text)) return true;
  return text
    .toLowerCase()
    .split(/[^a-z']+/)
    .some((w) => FRENCH_WORDS.has(w) || /^[dl]'[a-z]/.test(w));
}

/** The prose gate's titleCase, with units left alone. */
function titleCase(s) {
  const parts = s.split(/(\s+|\/)/);
  const words = parts.filter((x) => /\S/.test(x) && x !== "/");
  let seen = 0;
  return parts
    .map((part) => {
      if (!/\S/.test(part) || part === "/") return part;
      seen += 1;
      const lead = part.match(/^[^A-Za-z]*/)[0];
      const core = part.slice(lead.length);
      const body = core.replace(/[^A-Za-z]*$/, "");
      const tail = core.slice(body.length);
      if (!body) return part;
      if (body !== body.toLowerCase()) return part; // an acronym or already cased
      if (UNITS.has(body)) return part;
      const edge = seen === 1 || seen === words.length;
      const out = MINOR.has(body) && !edge ? body : body[0].toUpperCase() + body.slice(1);
      return lead + out + tail;
    })
    .join("");
}

/**
 * No em dash in anything a tenant reads ("It screams AI"). A range between two
 * numbers becomes a hyphen ("31-60"), a spaced dash between two thoughts
 * becomes a colon, which is what it almost always meant ("7064: Services
 * rendered"), and anything left becomes a hyphen. Escapes, so this file holds
 * no literal dash for the gate to argue with.
 */
function undash(s) {
  return String(s ?? "")
    .replace(/(\d)\s*[\u2012-\u2015]\s*(\d)/g, "$1-$2")
    .replace(/\s+[\u2012-\u2015]\s+/g, ": ")
    .replace(/\s--\s/g, ": ")
    .replace(/[\u2012-\u2015]/g, "-");
}

/** Markdown a model puts around a label: bold, italics, code. */
function stripMarkdown(s) {
  return String(s ?? "").replace(/\*\*|__|`/g, "").trim();
}

/** A string a tenant reads as chrome: Title Case in English, untouched in French. */
function chrome(s) {
  const text = undash(stripMarkdown(s)).replace(/\s+/g, " ").trim();
  if (!text) return "";
  return looksFrench(text) ? text : titleCase(text);
}

/* ── Numbers and dates ───────────────────────────────────────────────────── */

const pad = (n) => String(n).padStart(2, "0");
const COUNT = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
const fmtCount = (n) => COUNT.format(n);
const plural = (n, one, many) => `${fmtCount(n)} ${n === 1 ? one : many}`;

/** A number from a typed value or a numeric string; null when it is not one. */
function toNumber(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s) return null;
  const direct = Number(s);
  if (Number.isFinite(direct)) return direct;
  const ungrouped = Number(s.replace(/[\s\u00A0\u202F,]/g, ""));
  return Number.isFinite(ungrouped) ? ungrouped : null;
}

/** "dd/mm/yyyy hh:mm" on the entity's wall clock, or "" for no instant. */
function dayFirstInstant(value, timezone) {
  if (value === null || value === undefined || value === "") return "";
  const d = serialDate(value, { timezone, hasTime: true });
  if (!d || Number.isNaN(d.getTime())) return "";
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** ISO days inside free text (a filter value) rewritten day-first. */
function dayFirstText(s) {
  return String(s ?? "")
    .replace(/\b(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})[\d:.]*Z?)?/g, (_m, y, mo, d, hh, mm) =>
      `${d}/${mo}/${y}${hh ? ` ${hh}:${mm}` : ""}`)
    .replace(/(\d{2}\/\d{2}\/\d{4})\s*\.\.\s*(\d{2}\/\d{2}\/\d{4})/g, "$1 to $2");
}

/** Minor units for a currency: the tenant's row, then the ISO catalogue. */
function decimalsFor(ctx, code) {
  const known = ctx.currencies && ctx.currencies[code];
  if (known && Number.isInteger(known.decimals)) return known.decimals;
  return currencies.decimalsFor(code);
}

const isCurrency = (ctx, code) =>
  /^[A-Z]{3}$/.test(code) && !!((ctx.currencies && ctx.currencies[code]) || currencies.byCode(code));

/** "#,##0" or "#,##0.00", negatives in red: an amount below zero is the one a
 *  reader of a ledger must not miss. */
function moneyFmt(decimals) {
  const base = moneyNumFmt(decimals);
  return `${base};[Red]-${base}`;
}

function fixedFmt(decimals) {
  return decimals > 0 ? `#,##0.${"0".repeat(decimals)}` : "#,##0";
}

/** How many decimals a column actually uses, up to `max`. A weight column of
 *  whole kilograms should not print ".00" on every row. */
function usedDecimals(values, max) {
  let most = 0;
  for (let i = 0; i < values.length && i < 2000; i++) {
    const n = values[i];
    if (typeof n !== "number" || Number.isInteger(n)) continue;
    const s = String(n);
    if (s.includes("e")) return max;
    most = Math.max(most, (s.split(".")[1] || "").length);
    if (most >= max) return max;
  }
  return most;
}

/* ── Colour ──────────────────────────────────────────────────────────────── */

/** `argb` mixed with white: amount 0 is white, 1 is the colour itself. */
function tint(argb, amount) {
  const hex = argb.slice(2);
  const out = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16);
    return Math.round(255 - (255 - c) * amount).toString(16).padStart(2, "0");
  });
  return `FF${out.join("").toUpperCase()}`;
}

/** WCAG contrast of a colour against white. */
function contrastOnWhite(argb) {
  const [r, g, b] = [2, 4, 6].map((i) => {
    const c = parseInt(argb.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (lum + 0.05);
}

function palette(ctx) {
  const primary = hexToArgb(ctx.tenant.primary) || "FFF5821F";
  const foreground = hexToArgb(ctx.tenant.primaryForeground) || "FFFFFFFF";
  return {
    primary,
    foreground,
    // Headings are written IN the brand colour only when it reads on white
    // (3:1, large text); a pale yellow primary falls back to ink.
    heading: contrastOnWhite(primary) >= 3 ? primary : INK,
    band: tint(primary, 0.06),
    tile: tint(primary, 0.08),
  };
}

/** First family of a CSS font stack. Loops rather than an anchored quote
 *  regex, for the reason services/spreadsheet/build.js firstFamily gives. */
function firstFamily(stack) {
  if (!stack) return null;
  const QUOTES = "\"'";
  const family = String(stack).split(",")[0];
  let from = 0;
  let to = family.length;
  while (from < to && QUOTES.includes(family[from])) from += 1;
  while (to > from && QUOTES.includes(family[to - 1])) to -= 1;
  return family.slice(from, to).trim() || null;
}

/* ── Planning: what goes in each sheet ───────────────────────────────────── */

function planColumn(col, index, ctx) {
  const c = col && typeof col === "object" ? col : { key: col };
  const type = TYPES.has(c.type) ? c.type : "text";
  const key = c.key !== undefined && c.key !== null ? String(c.key) : `c${index}`;
  const label = chrome(c.label ?? c.key) || `Column ${index + 1}`;
  let code = null;
  let header = label;
  if (type === "money") {
    const wanted = String(c.currency || ctx.baseCurrency || "").trim().toUpperCase();
    code = /^[A-Z]{3}$/.test(wanted) ? wanted : null;
    // The code rides in the header, never in the cell: the cell stays a raw
    // number that sums. Skipped when the label already names it.
    if (code && !label.toUpperCase().split(/[^A-Z]+/).includes(code)) header = `${label} (${code})`;
  }
  const totalled = type === "money" || type === "number";
  return {
    key,
    type,
    header,
    code,
    index,
    total: typeof c.total === "boolean" ? c.total && NUMERIC.has(type) && type !== "percent" : totalled,
    fmt: null,
    sum: 0,
    width: 10,
  };
}

/** One value as the cell Excel should hold. Never text for a number or a date
 *  that parses; text (formula-locked) for anything that does not, so a stray
 *  "n/a" is visible rather than silently blank. */
function cellValue(v, col, ctx) {
  if (v === null || v === undefined || v === "") return null;
  switch (col.type) {
    case "money":
    case "number":
    case "integer": {
      const n = toNumber(v);
      return n === null ? textOut(v) : n;
    }
    case "percent": {
      const n = toNumber(v);
      // Rounded so 8.2 points is 0.082 in the cell, not 0.08199999999999999.
      return n === null ? textOut(v) : Math.round((n / 100) * 1e10) / 1e10;
    }
    case "date":
      return serialDate(v, { timezone: ctx.timezone, hasTime: false }) ?? textOut(v);
    case "datetime":
      return serialDate(v, { timezone: ctx.timezone, hasTime: true }) ?? textOut(v);
    case "boolean":
      if (v === true || v === "true" || v === 1) return "Yes";
      if (v === false || v === "false" || v === 0) return "No";
      return textOut(v);
    default:
      return textOut(v);
  }
}

/** Characters a value takes on screen, for the column width. */
function displayLength(v, col) {
  if (v === null || v === undefined) return 0;
  if (typeof v === "number") {
    if (col.type === "percent") return 7;
    const digits = String(Math.trunc(Math.abs(v))).length;
    const decimals = col.decimals || 0;
    return digits + Math.floor((digits - 1) / 3) + (decimals ? decimals + 1 : 0) + (v < 0 ? 1 : 0);
  }
  if (v instanceof Date) return col.type === "datetime" ? 16 : 10;
  return String(v).split("\n")[0].length;
}

function widthFor(col, matrix) {
  const words = col.header.split(/\s+/);
  const longestWord = Math.max(...words.map((w) => w.length));
  // A short header sits on one line; a long one may wrap to two, so it needs
  // only half its length. The +4 is the one-character indent on each side.
  let w = col.header.length <= 20 ? col.header.length + 4 : Math.max(longestWord + 4, Math.ceil(col.header.length / 2) + 4);
  let longest = 0;
  for (let r = 0; r < matrix.length && r < 500; r++) {
    longest = Math.max(longest, displayLength(matrix[r][col.index], col));
  }
  if (col.total) longest = Math.max(longest, displayLength(col.sum, col));
  w = Math.max(w, longest + 4);
  const max = col.type === "text" ? 50 : 26;
  const min = col.type === "boolean" ? 8 : 10;
  return Math.min(Math.max(w, min), max);
}

function planTable(t, i, ctx, taken) {
  const table = t && typeof t === "object" ? t : {};
  const all = Array.isArray(table.rows) ? table.rows : [];
  const rows = all.slice(0, EXPORT_ROW_CEILING);
  const declared = toNumber(table.total);
  const total = Math.max(declared === null ? all.length : declared, rows.length);
  const complete = table.complete !== false && total <= rows.length;
  const capped = !complete && rows.length >= EXPORT_ROW_CEILING;
  // An answer can say it is not complete without saying how many rows it
  // has; the file then says "more" rather than "40 of 40".
  const totalKnown = total > rows.length;

  const title = chrome(table.title) || `Table ${i + 1}`;
  const sheet = sheetName(title, { fallback: `Table ${i + 1}`, taken });

  // Columns as declared; a table that arrives without them still exports,
  // keyed by its first row, as text.
  let declaredCols = Array.isArray(table.columns) ? table.columns : [];
  if (!declaredCols.length && rows[0] && typeof rows[0] === "object") {
    declaredCols = Object.keys(rows[0]).map((key) => ({ key, label: key, type: "text" }));
  }
  const columns = declaredCols.map((c, j) => planColumn(c, j, ctx));

  const matrix = rows.map((row) =>
    columns.map((c) => {
      const raw = Array.isArray(row) ? row[c.index] : row && typeof row === "object" ? row[c.key] : null;
      return cellValue(raw, c, ctx);
    }),
  );

  for (const c of columns) {
    const nums = [];
    let sum = 0;
    for (const values of matrix) {
      const v = values[c.index];
      if (typeof v === "number") {
        nums.push(v);
        sum += v;
      }
    }
    c.sum = Math.round(sum * 1e6) / 1e6;
    switch (c.type) {
      case "money":
        c.decimals = c.code ? decimalsFor(ctx, c.code) : 2;
        c.fmt = moneyFmt(c.decimals);
        break;
      case "number":
        c.decimals = usedDecimals(nums, 3);
        c.fmt = fixedFmt(c.decimals);
        break;
      case "integer":
        c.fmt = "#,##0";
        break;
      case "percent": {
        // Decimals of the POINTS a person typed: 18.5 shows 18.5%.
        const points = usedDecimals(nums.map((n) => Math.round(n * 1e8) / 1e6), 2);
        c.fmt = points ? `0.${"0".repeat(points)}%` : "0%";
        break;
      }
      case "date":
        c.fmt = "dd/mm/yyyy";
        break;
      case "datetime":
        c.fmt = "dd/mm/yyyy hh:mm";
        break;
      default:
        break;
    }
    c.width = widthFor(c, matrix);
  }

  const src = table.source && typeof table.source === "object" ? table.source : {};
  const filters = (Array.isArray(src.filters) ? src.filters : [])
    .map((f) => {
      const value = Array.isArray(f && f.value) ? f.value.join(", ") : f && f.value;
      return {
        label: chrome(f && f.label),
        value: dayFirstText(undash(value === true ? "Yes" : value === false ? "No" : value ?? "")).trim(),
      };
    })
    .filter((f) => f.label || f.value);
  const masked = (Array.isArray(table.masked) ? table.masked : []).map((m) => chrome(m)).filter(Boolean);
  const emphasis = new Set((Array.isArray(table.emphasis) ? table.emphasis : []).filter(Number.isInteger));

  return {
    title,
    sheet,
    columns,
    matrix,
    exported: rows.length,
    total,
    complete,
    capped,
    totalKnown,
    count: complete
      ? plural(rows.length, "row", "rows")
      : totalKnown
        ? `${fmtCount(rows.length)} of ${plural(total, "row", "rows")}`
        : `First ${plural(rows.length, "row", "rows")}`,
    source: { label: chrome(src.label), filters },
    masked,
    emphasis,
    totals: table.totals !== false && rows.length > 0 && columns.some((c) => c.total),
  };
}

/* ── Shared sheet pieces ─────────────────────────────────────────────────── */

const hfEscape = (s) => String(s ?? "").replace(/&/g, "&&");
/** Cut to `n` characters with an ellipsis. Excel refuses (and offers to
 *  "repair") a print header over 255 characters or a formula string over
 *  255, and an answer's title has no such bound. */
const clip = (s, n) => {
  const text = String(s ?? "");
  return text.length > n ? `${text.slice(0, n - 1)}\u2026` : text;
};
const solid = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });

/** A link to another sheet of this workbook, as a HYPERLINK formula: the one
 *  in-file link Excel, LibreOffice and Numbers all follow. */
function sheetLink(name, text) {
  const q = (s) => String(s).replace(/"/g, '""');
  const ref = `'${String(name).replace(/'/g, "''")}'!A1`;
  const label = clip(text, 120);
  return { formula: `HYPERLINK("#${q(ref)}","${q(label)}")`, result: label };
}

/** Rows a wrapped block of text needs at a merged width, for its row height:
 *  merged cells never grow to fit, so an unestimated question is one line. */
function wrappedHeight(text, width, lineHeight = 15) {
  const perLine = Math.max(10, Math.floor(width * 1.1));
  const lines = String(text || "")
    .split("\n")
    .reduce((sum, para) => sum + Math.max(1, Math.ceil(para.length / perLine)), 0);
  return Math.max(18, lines * lineHeight + 4);
}

/**
 * The tenant's logo in the top-right corner, its right edge on the right edge
 * of column `lastCol`. ExcelJS anchors an image by fractional column, so the
 * columns' pixel widths (about 7 px a character plus 5) are walked back from
 * the right until the logo fits. The bytes were resolved by resolveContext
 * (PNG/JPEG, 56 px high); this only places them.
 */
const LOGO_IDS = new WeakMap();

function placeLogo(wb, ws, ctx, lastCol) {
  const logo = ctx.tenant && ctx.tenant.logo;
  if (!logo) return;
  try {
    const px = (c) => Math.round((ws.getColumn(c).width || 9) * 7 + 5);
    let left = logo.width;
    let col = lastCol;
    while (col > 1 && left > px(col)) {
      left -= px(col);
      col -= 1;
    }
    // One embedded copy for the whole workbook, however many sheets show it.
    let id = LOGO_IDS.get(wb);
    if (id === undefined) {
      id = wb.addImage({ base64: logo.base64, extension: logo.extension });
      LOGO_IDS.set(wb, id);
    }
    ws.addImage(id, {
      ext: { width: logo.width, height: logo.height },
      // 0-based: column `col` starts at col - 1; the logo starts `left` px
      // before its right edge.
      tl: { col: col - left / px(col), row: 0.15 },
    });
  } catch {
    /* @silent:storage: a logo ExcelJS refuses must not fail the export; the
       tenant name on the sheet is the designed fallback. */
  }
}

function printSetup(ws, { landscape, titleRow, who, title, stamp, test }) {
  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: landscape ? "landscape" : "portrait",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.5, right: 0.5, top: 0.7, bottom: 0.7, header: 0.3, footer: 0.3 },
  };
  if (titleRow) ws.pageSetup.printTitlesRow = `${titleRow}:${titleRow}`;
  ws.headerFooter = {
    oddHeader: `&L${hfEscape(clip(test ? `TEST  ${who}` : who, 60))}&R${hfEscape(clip(title, 80))}`,
    oddFooter: `&L${hfEscape(`Generated ${stamp}`)}&RPage &P of &N`,
  };
}

/* ── Table sheets ────────────────────────────────────────────────────────── */

/** Numbers and dates right, booleans centred, words left: a header sits over
 *  its values the way they sit in the column. */
function alignFor(col) {
  if (col.type === "boolean") return { horizontal: "center" };
  if (NUMERIC.has(col.type) || col.type === "date" || col.type === "datetime") return { horizontal: "right", indent: 1 };
  return { horizontal: "left", indent: 1 };
}

function addTableSheet(wb, plan, look) {
  const { colors, face, test } = look;
  const ws = wb.addWorksheet(plan.sheet, {
    properties: { tabColor: { argb: test ? TEST_RED : colors.primary } },
  });
  const cols = plan.columns;
  const span = Math.max(cols.length, 1);
  const n = plan.exported;

  // Every cell is padded one character from its edge, through the COLUMN
  // style (not per cell, so 25,000 rows cost nothing): without it a
  // right-aligned date runs straight into the text of the column after it.
  ws.columns = cols.length
    ? cols.map((c) => ({
        key: c.key,
        width: c.width,
        style: {
          ...(c.fmt ? { numFmt: c.fmt } : {}),
          alignment: alignFor(c),
        },
      }))
    : [{ width: 40 }];

  // Title block. Left-aligned explicitly: the cells sit in typed columns whose
  // style (a centred boolean, say) must not move the title.
  const left = { horizontal: "left", vertical: "middle" };
  const title = ws.getCell(ROW.title, 1);
  title.value = textOut(plan.title);
  title.font = { size: 16, bold: true, color: { argb: INK }, ...(face ? { name: face } : {}) };
  title.alignment = left;
  ws.getRow(ROW.title).height = 28;

  const meta = [];
  meta.push(plan.count);
  if (plan.source.label) meta.push(plan.source.label);
  for (const f of plan.source.filters) meta.push(f.label && f.value ? `${f.label}: ${f.value}` : f.label || f.value);
  if (plan.masked.length) meta.push(`${plural(plan.masked.length, "field", "fields")} hidden for your role`);
  const metaCell = ws.getCell(ROW.meta, 1);
  metaCell.value = textOut(meta.join("   \u00B7   "));
  metaCell.font = { size: 10, color: { argb: MUTED } };
  metaCell.alignment = left;
  ws.getRow(ROW.meta).height = 18;

  const notices = [];
  if (test) notices.push("TEST: sample data, not your live records.");
  if (plan.capped) {
    const of = plan.totalKnown ? ` of ${fmtCount(plan.total)}` : "";
    notices.push(`Stopped at ${fmtCount(n)}${of} rows, the most one file holds. About This File says how to get the rest.`);
  } else if (!plan.complete) {
    notices.push(plan.totalKnown ? `Holds ${fmtCount(n)} of ${fmtCount(plan.total)} rows.` : `Holds the first ${fmtCount(n)} rows. The answer has more.`);
  }
  if (notices.length) {
    const ink = test ? TEST_RED : NOTICE_INK;
    const fill = test ? TEST_FILL : NOTICE_FILL;
    for (let c = 1; c <= span; c++) ws.getCell(ROW.notice, c).fill = solid(fill);
    const cell = ws.getCell(ROW.notice, 1);
    cell.value = notices.join("  ");
    cell.font = { size: 10, bold: true, color: { argb: ink } };
    cell.alignment = left;
    ws.getRow(ROW.notice).height = 20;
  } else {
    ws.getRow(ROW.notice).height = 8;
  }

  // Header: the tenant's primary, frozen, filterable.
  const header = ws.getRow(ROW.header);
  let wraps = false;
  cols.forEach((c, j) => {
    const cell = header.getCell(j + 1);
    cell.value = textOut(c.header);
    cell.font = { bold: true, color: { argb: colors.foreground } };
    cell.fill = solid(colors.primary);
    cell.alignment = { ...alignFor(c), vertical: "middle", wrapText: true };
    if (c.header.length > c.width - 2) wraps = true;
  });
  header.height = wraps ? 32 : 22;

  // Data. Cell by cell rather than row.values = [...]: an array whose first
  // value is undefined is read by ExcelJS as SPARSE and shifts every value
  // one column left.
  plan.matrix.forEach((values, i) => {
    const row = ws.getRow(ROW.data + i);
    values.forEach((v, j) => {
      if (v !== null && v !== undefined) row.getCell(j + 1).value = v;
    });
    if (plan.emphasis.has(i)) row.font = { bold: true };
  });
  const lastData = ROW.data + n - 1;
  const lastLetter = ws.getColumn(span).letter;

  if (!n) {
    const empty = ws.getCell(ROW.data, 1);
    empty.value = "No rows matched this question.";
    empty.font = { italic: true, color: { argb: MUTED } };
    empty.alignment = left;
  }

  // Banding as ONE conditional format, not a fill per cell: 25,000 rows stay
  // light, and the stripes survive a sort.
  if (n > 1) {
    ws.addConditionalFormatting({
      ref: `A${ROW.data}:${lastLetter}${lastData}`,
      rules: [
        {
          type: "expression",
          priority: 1,
          formulae: [`MOD(ROW(),2)=${ROW.data % 2 === 0 ? 1 : 0}`],
          style: { fill: { type: "pattern", pattern: "solid", bgColor: { argb: colors.band } } },
        },
      ],
    });
  }

  // Total row: SUBTOTAL(109), not SUM, so a filtered sheet adds up the rows
  // the reader can see. Live formulas with the sum cached, so a previewer
  // that does not calculate still shows the figure.
  if (plan.totals) {
    const r = lastData + 1;
    const row = ws.getRow(r);
    const labelAt = cols.findIndex((c) => !c.total);
    const label = plan.complete ? "Total" : `Total of These ${fmtCount(n)} Rows`;
    cols.forEach((c, j) => {
      const cell = row.getCell(j + 1);
      if (c.total) {
        const L = ws.getColumn(j + 1).letter;
        cell.value = { formula: `SUBTOTAL(109,${L}${ROW.data}:${L}${lastData})`, result: c.sum };
      } else if (j === labelAt) {
        cell.value = label;
        cell.alignment = { horizontal: "left", indent: 1 };
      }
      cell.font = { bold: true, color: { argb: INK } };
      cell.border = {
        top: { style: "thin", color: { argb: colors.primary } },
        bottom: { style: "double", color: { argb: colors.primary } },
      };
    });
    row.height = 20;
  }

  ws.autoFilter = {
    from: { row: ROW.header, column: 1 },
    to: { row: Math.max(lastData, ROW.header), column: span },
  };
  // Freeze the title block and header; on a wide table, the first column too
  // when it names the row.
  const xSplit = cols.length > 6 && cols[0] && cols[0].type === "text" ? 1 : 0;
  ws.views = [
    {
      state: "frozen",
      xSplit,
      ySplit: ROW.header,
      topLeftCell: `${xSplit ? "B" : "A"}${ROW.data}`,
      activeCell: `A${ROW.data}`,
      showGridLines: false,
    },
  ];
  printSetup(ws, {
    landscape: cols.length > 6,
    titleRow: ROW.header,
    who: look.who,
    title: plan.title,
    stamp: look.stamp,
    test,
  });
  return ws;
}

/* ── Summary sheet ───────────────────────────────────────────────────────── */

/** What a figure's unit does to its tile: the number format, the scale the
 *  value is stored at, and the caption under it. */
function figureFormat(unit, ctx) {
  const raw = String(unit ?? "").trim();
  const lower = raw.toLowerCase();
  const code = raw.toUpperCase();
  if (isCurrency(ctx, code)) return { fmt: moneyFmt(decimalsFor(ctx, code)), scale: 1, caption: code };
  if (lower === "percent" || lower === "%" || lower === "pct") return { fmt: null, scale: 0.01, caption: "", percent: true };
  if (lower === "count" || lower === "") return { fmt: null, scale: 1, caption: "" };
  return { fmt: null, scale: 1, caption: undash(raw) };
}

function addSummarySheet(wb, model, look) {
  const { colors, face, test, ctx } = look;
  const ws = wb.addWorksheet(SUMMARY_SHEET, {
    properties: { tabColor: { argb: test ? TEST_RED : colors.primary } },
    views: [{ showGridLines: false }],
  });
  // A gutter, then tiles two columns wide with a narrow gap between them.
  const TILE = 15;
  const GAP = 2.5;
  const PER_ROW = 4;
  ws.getColumn(1).width = GAP;
  for (let k = 0; k < PER_ROW; k++) {
    const start = 2 + k * 3;
    ws.getColumn(start).width = TILE;
    ws.getColumn(start + 1).width = TILE;
    if (k < PER_ROW - 1) ws.getColumn(start + 2).width = GAP;
  }
  const lastCol = 1 + PER_ROW * 3 - 1; // L
  const fullWidth = PER_ROW * TILE * 2 + (PER_ROW - 1) * GAP;

  // With a logo, the title and the question stop short of the last tile's
  // columns, which are the logo's; a long title wraps instead of running
  // under it.
  placeLogo(wb, ws, ctx, lastCol);
  const textEnd = ctx.tenant && ctx.tenant.logo ? lastCol - 3 : lastCol;
  const textWidth = textEnd === lastCol ? fullWidth : fullWidth - (TILE * 2 + GAP);

  let r = 1;
  ws.mergeCells(r, 2, r, textEnd);
  const title = ws.getCell(r, 2);
  title.value = textOut(model.title);
  title.font = { size: 20, bold: true, color: { argb: INK }, ...(face ? { name: face } : {}) };
  title.alignment = { wrapText: true, vertical: "middle" };
  // 20pt characters are about 1.8 times an 11pt one.
  ws.getRow(r).height = Math.max(34, wrappedHeight(model.title, textWidth / 1.8, 26));
  r += 1;

  if (model.question) {
    ws.mergeCells(r, 2, r, textEnd);
    const q = ws.getCell(r, 2);
    q.value = textOut(model.question);
    q.font = { size: 12, italic: true, color: { argb: INK } };
    q.alignment = { wrapText: true, vertical: "top" };
    ws.getRow(r).height = wrappedHeight(model.question, textWidth * 0.9, 17);
    r += 1;
  }
  const asked = [];
  if (model.askedBy) asked.push(`Asked by ${model.askedBy}`);
  if (model.askedOn) asked.push(`${model.askedBy ? "on" : "Asked on"} ${model.askedOn}`);
  if (asked.length) {
    const meta = ws.getCell(r, 2);
    meta.value = textOut(asked.join(" "));
    meta.font = { size: 10, color: { argb: MUTED } };
    r += 1;
  }
  if (test) {
    r += 1;
    ws.mergeCells(r, 2, r, lastCol);
    const band = ws.getCell(r, 2);
    band.value = "TEST: made in Test with sample data, not your live records.";
    band.font = { bold: true, color: { argb: "FFFFFFFF" } };
    band.fill = solid(TEST_RED);
    band.alignment = { vertical: "middle", indent: 1 };
    ws.getRow(r).height = 24;
  }
  r += 2;

  // Tiles: the label, the figure as a typed number, its unit.
  model.figures.forEach((f, i) => {
    const k = i % PER_ROW;
    if (k === 0 && i > 0) r += 4;
    const start = 2 + k * 3;
    const fig = figureFormat(f.unit, ctx);
    const n = toNumber(f.value);
    const rows = [r, r + 1, r + 2];
    rows.forEach((rr) => {
      ws.mergeCells(rr, start, rr, start + 1);
      const cell = ws.getCell(rr, start);
      cell.fill = solid(colors.tile);
      cell.border = { left: { style: "thick", color: { argb: colors.primary } } };
    });
    const label = ws.getCell(r, start);
    label.value = textOut(chrome(f.label) || `Figure ${i + 1}`);
    label.font = { size: 10, bold: true, color: { argb: MUTED } };
    label.alignment = { vertical: "bottom", indent: 1, wrapText: true };

    const value = ws.getCell(r + 1, start);
    if (n === null) {
      value.value = textOut(undash(f.value ?? ""));
    } else {
      const stored = n * fig.scale;
      value.value = fig.percent ? Math.round(stored * 1e8) / 1e8 : stored;
      if (fig.fmt) value.numFmt = fig.fmt;
      else if (fig.percent) value.numFmt = Number.isInteger(n) ? "0%" : "0.0%";
      else value.numFmt = Number.isInteger(n) ? "#,##0" : "#,##0.0#";
    }
    value.font = { size: 20, bold: true, color: { argb: INK }, ...(face ? { name: face } : {}) };
    value.alignment = { vertical: "middle", horizontal: "left", indent: 1 };

    const caption = ws.getCell(r + 2, start);
    caption.value = fig.caption ? textOut(fig.caption) : null;
    caption.font = { size: 9, color: { argb: MUTED } };
    caption.alignment = { vertical: "top", indent: 1 };

    ws.getRow(r).height = 20;
    ws.getRow(r + 1).height = 32;
    ws.getRow(r + 2).height = 16;
  });
  r += model.figures.length ? 5 : 0;

  // Contents: every sheet, linked.
  const heading = ws.getCell(r, 2);
  heading.value = "In This File";
  heading.font = { size: 12, bold: true, color: { argb: colors.heading } };
  for (let c = 2; c <= lastCol; c++) {
    ws.getCell(r, c).border = { bottom: { style: "thin", color: { argb: colors.primary } } };
  }
  ws.getRow(r).height = 22;
  r += 1;
  const linkFont = { color: { argb: colors.heading }, underline: true };
  for (const p of model.plans) {
    ws.mergeCells(r, 2, r, 4);
    const link = ws.getCell(r, 2);
    link.value = sheetLink(p.sheet, p.title);
    link.font = linkFont;
    const count = ws.getCell(r, 5);
    count.value = p.count;
    count.font = { color: { argb: INK } };
    ws.mergeCells(r, 8, r, lastCol);
    const src = ws.getCell(r, 8);
    src.value = textOut(p.source.label || "");
    src.font = { color: { argb: MUTED } };
    ws.getRow(r).height = 18;
    r += 1;
  }
  ws.mergeCells(r, 2, r, 4);
  const about = ws.getCell(r, 2);
  about.value = sheetLink(ABOUT_SHEET, ABOUT_SHEET);
  about.font = linkFont;
  const aboutNote = ws.getCell(r, 5);
  aboutNote.value = "Who asked, when, and where each table comes from";
  aboutNote.font = { color: { argb: MUTED } };

  printSetup(ws, { landscape: true, titleRow: null, who: look.who, title: model.title, stamp: look.stamp, test });
  return ws;
}

/* ── About This File ─────────────────────────────────────────────────────── */

function addAboutSheet(wb, model, look) {
  const { colors, face, test, ctx } = look;
  const ws = wb.addWorksheet(ABOUT_SHEET, {
    properties: { tabColor: { argb: test ? TEST_RED : GREY_TAB } },
    views: [{ showGridLines: false }],
  });
  // A gutter, then six columns: the "Tables in This File" grid uses all six;
  // a label/value line uses B for the label and C:G for the value.
  const W = [2.5, 31, 26, 34, 14, 16, 28];
  W.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });
  const FIRST = 2;
  const LAST = W.length;
  const valueWidth = W.slice(2).reduce((a, b) => a + b, 0);
  const fullWidth = W.slice(1).reduce((a, b) => a + b, 0);
  let r = 1;

  const title = ws.getCell(r, FIRST);
  title.value = ABOUT_SHEET;
  title.font = { size: 20, bold: true, color: { argb: INK }, ...(face ? { name: face } : {}) };
  ws.getRow(r).height = 34;
  r += 1;

  placeLogo(wb, ws, ctx, LAST);

  const org = ctx.tenant.name || null;
  const legal = ctx.entity && ctx.entity.legal_name ? ctx.entity.legal_name : null;
  if (org || legal) {
    const who = ws.getCell(r, FIRST);
    who.value = textOut(org || legal);
    who.font = { size: 12, bold: true, color: { argb: colors.heading } };
    r += 1;
    if (org && legal && legal !== org) {
      const l = ws.getCell(r, FIRST);
      l.value = textOut(legal);
      l.font = { size: 10, color: { argb: MUTED } };
      r += 1;
    }
  }
  r += 1;

  if (test) {
    ws.mergeCells(r, FIRST, r, LAST);
    const band = ws.getCell(r, FIRST);
    band.value = "TEST: this file was made in Test with sample data. Nothing in it comes from your live records.";
    band.font = { bold: true, color: { argb: "FFFFFFFF" } };
    band.fill = solid(TEST_RED);
    band.alignment = { vertical: "middle", indent: 1, wrapText: true };
    ws.getRow(r).height = 26;
    r += 2;
  }

  const section = (text) => {
    const cell = ws.getCell(r, FIRST);
    cell.value = text;
    cell.font = { size: 12, bold: true, color: { argb: colors.heading } };
    cell.alignment = { vertical: "bottom" };
    for (let c = FIRST; c <= LAST; c++) {
      ws.getCell(r, c).border = { bottom: { style: "thin", color: { argb: colors.primary } } };
    }
    ws.getRow(r).height = 24;
    r += 1;
  };
  const line = (label, value) => {
    if (value === null || value === undefined || value === "") return;
    const l = ws.getCell(r, FIRST);
    l.value = label;
    l.font = { bold: true, color: { argb: INK } };
    l.alignment = { vertical: "top" };
    ws.mergeCells(r, FIRST + 1, r, LAST);
    const v = ws.getCell(r, FIRST + 1);
    v.value = textOut(value);
    v.font = { color: { argb: INK } };
    v.alignment = { vertical: "top", wrapText: true };
    ws.getRow(r).height = wrappedHeight(value, valueWidth);
    r += 1;
  };
  const paragraph = (text, font = {}) => {
    ws.mergeCells(r, FIRST, r, LAST);
    const cell = ws.getCell(r, FIRST);
    cell.value = textOut(text);
    cell.font = { color: { argb: INK }, ...font };
    cell.alignment = { vertical: "top", wrapText: true };
    ws.getRow(r).height = wrappedHeight(text, fullWidth, font.size ? 17 : 15);
    r += 1;
  };

  if (model.question) {
    section("The Question");
    paragraph(model.question, { italic: true, size: 12 });
    r += 1;
  }

  section("This File");
  line("Answer", model.title);
  line("Asked By", model.askedBy);
  line("Asked On", model.askedOn ? `${model.askedOn} (${look.tz})` : "");
  line("Exported On", `${look.stamp}`);
  if (model.exportedBy && model.exportedBy !== model.askedBy) line("Exported By", model.exportedBy);
  line("Environment", test ? "Test: sample data, not your live records" : "Live");
  line("Organisation", org && legal && legal !== org ? `${org} (${legal})` : org || legal);
  r += 1;

  if (model.plans.length) {
    section("Tables in This File");
    const heads = ["Sheet", "Source", "Filters", "Rows in File", "Rows in Answer", "Hidden for You"];
    heads.forEach((h, j) => {
      const cell = ws.getCell(r, FIRST + j);
      cell.value = h;
      cell.font = { bold: true, color: { argb: colors.foreground } };
      cell.fill = solid(colors.primary);
      cell.alignment = { vertical: "middle", horizontal: j === 3 || j === 4 ? "right" : "left", indent: 1, wrapText: true };
    });
    ws.getRow(r).height = 22;
    r += 1;
    model.plans.forEach((p, i) => {
      const filters = p.source.filters.map((f) => (f.label && f.value ? `${f.label}: ${f.value}` : f.label || f.value)).join("\n") || "None";
      const hidden = p.masked.length ? p.masked.join(", ") : "None";
      const cells = [
        sheetLink(p.sheet, p.sheet),
        textOut(p.source.label || "Not recorded"),
        textOut(filters),
        p.exported,
        p.complete || p.totalKnown ? p.total : `More than ${fmtCount(p.exported)}`,
        textOut(hidden),
      ];
      cells.forEach((v, j) => {
        const cell = ws.getCell(r, FIRST + j);
        cell.value = v;
        cell.alignment = { vertical: "top", wrapText: j !== 0, horizontal: j === 3 || j === 4 ? "right" : "left", indent: 1 };
        cell.font = j === 0 ? { color: { argb: colors.heading }, underline: true } : { color: { argb: INK } };
        if (j === 3 || j === 4) cell.numFmt = "#,##0";
        if (i % 2 === 1) cell.fill = solid(colors.band);
        cell.border = { bottom: { style: "hair", color: { argb: RULE } } };
      });
      const tall = Math.max(
        wrappedHeight(filters, W[3]),
        wrappedHeight(hidden, W[6]),
        wrappedHeight(p.source.label, W[2]),
      );
      ws.getRow(r).height = tall;
      r += 1;
    });
    r += 1;
  }

  const notes = [];
  for (const p of model.plans) {
    if (p.capped) {
      notes.push(
        `${p.sheet} stopped at ${fmtCount(p.exported)} rows, the most one file holds. The answer has ${p.totalKnown ? `${fmtCount(p.total)} rows` : "more"}: ask a narrower question, such as a shorter period or one customer, to get the rest.`,
      );
    } else if (!p.complete) {
      notes.push(
        p.totalKnown
          ? `${p.sheet} holds ${fmtCount(p.exported)} of the answer's ${fmtCount(p.total)} rows.`
          : `${p.sheet} holds the first ${fmtCount(p.exported)} rows of the answer, which has more.`,
      );
    }
    if (p.masked.length) {
      const list = p.masked.length === 1 ? p.masked[0] : `${p.masked.slice(0, -1).join(", ")} and ${p.masked[p.masked.length - 1]}`;
      notes.push(`Your role does not see ${list}, so ${p.masked.length === 1 ? "it is" : "they are"} not in ${p.sheet}.`);
    }
  }
  if (model.plans.some((p) => p.totals)) {
    notes.push("Each Total row is a live formula: filter a sheet and it adds up only the rows you can see.");
  }
  if (notes.length) {
    section("Notes");
    for (const note of notes) paragraph(`\u2022  ${note}`);
    r += 1;
  }

  r += 1;
  const powered = ws.getCell(r, FIRST);
  powered.value = { text: "Powered by Praxis LS", hyperlink: POWERED_BY_URL };
  powered.font = { color: { argb: colors.heading }, underline: true };

  printSetup(ws, { landscape: false, titleRow: null, who: look.who, title: ABOUT_SHEET, stamp: look.stamp, test });
  return ws;
}

/* ── Builder ─────────────────────────────────────────────────────────────── */

/**
 * Build the workbook for one answer.
 * @param {object} answer   the shape in the header comment
 * @param {object} [context] WorkbookContext from resolveContext()
 * @returns {Promise<Buffer>}
 */
async function buildAnswerWorkbook(answer, context = null) {
  const ctx = context || neutralContext();
  const a = answer && typeof answer === "object" ? answer : {};
  const tz = safeTimezone(ctx.timezone);
  const env = String(a.env || ctx.env || "live").toLowerCase();
  const test = env === "sandbox" || env === "test";
  const colors = palette(ctx);
  const face = firstFamily(ctx.tenant.fontDisplay) || firstFamily(ctx.tenant.fontBody);
  const generatedAt = ctx.generatedAt ? new Date(ctx.generatedAt) : new Date();
  const when = Number.isNaN(generatedAt.getTime()) ? new Date() : generatedAt;

  const figures = (Array.isArray(a.figures) ? a.figures : []).filter(
    (f) => f && typeof f === "object" && (f.label || (f.value !== null && f.value !== undefined && f.value !== "")),
  );
  const taken = new Set([ABOUT_SHEET.toLowerCase()]);
  if (figures.length) taken.add(SUMMARY_SHEET.toLowerCase());
  const plans = (Array.isArray(a.tables) ? a.tables : []).slice(0, MAX_TABLES).map((t, i) => planTable(t, i, ctx, taken));

  const title =
    chrome(a.title) || (plans.length === 1 ? plans[0].title : "") || "Praxis AI Answer";
  const question = undash(String(a.question ?? "")).trim();
  const model = {
    title,
    question,
    askedBy: a.askedBy ? String(a.askedBy).trim() : "",
    askedOn: dayFirstInstant(a.askedAt, tz),
    exportedBy: ctx.actor && ctx.actor.name ? ctx.actor.name : "",
    figures,
    plans,
  };
  const look = {
    ctx,
    tz,
    test,
    colors,
    face,
    who: ctx.tenant.name || "Praxis LS",
    stamp: `${dayFirstInstant(when, tz)} (${tz})`,
  };

  const wb = new ExcelJS.Workbook();
  wb.creator = look.who;
  wb.lastModifiedBy = look.who;
  wb.company = look.who;
  wb.title = test ? `TEST ${title}` : title;
  if (question) wb.subject = question.slice(0, 250);
  wb.keywords = "Praxis AI";
  wb.created = when;
  wb.modified = when;
  // Excel recalculates the Total rows on open; the cached sums are for
  // previewers that never calculate.
  wb.calcProperties = { fullCalcOnLoad: true };

  if (figures.length) addSummarySheet(wb, model, look);
  for (const plan of plans) addTableSheet(wb, plan, look);
  addAboutSheet(wb, model, look);

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

module.exports = {
  buildAnswerWorkbook,
  EXPORT_ROW_CEILING,
  MAX_TABLES,
  ABOUT_SHEET,
  SUMMARY_SHEET,
  ROW,
  // Exposed for the markdown adapter and the tests.
  chrome,
  undash,
  looksFrench,
  titleCase,
  dayFirstText,
  toNumber,
};
