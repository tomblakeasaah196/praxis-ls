/**
 * Excel export for the assistant's answers: one workbook, one sheet per table.
 *
 * TWO WAYS IN, ONE DESIGN. The workbook itself is `buildAnswerWorkbook`
 * (answer-workbook.js): typed cells, a branded frozen header, live totals, a
 * Summary of the headline figures and an About This File sheet. It takes an
 * answer whose tables are already TYPED (money, dates, percentages), which is
 * what the answer engine hands it when it replays a table with the person's
 * current rights.
 *
 * This file is the other way in: the Table pane's tables as they reach
 * `POST /ai/export/tables` today, lifted out of an answer's markdown, so every
 * cell is a string. `answerFromTables` reads them into the typed shape, so the
 * download a person makes today already gets the designed workbook.
 *
 * NOTHING IS READ FROM THE DATABASE FOR THE ANSWER, and that is the security
 * property worth stating: the rows arrive in the request because they were
 * already on the caller's screen, in an answer produced under their own
 * permissions. This endpoint formats what they can already see. The ONE read
 * it makes is the tenant's own branding/currency context (resolveContext,
 * driven by the controller inside req.tenantDb) so the file is branded like
 * every other export. That touches tenant configuration, never user data, so
 * it still has no way to widen what the caller can see, which is why it needs
 * no RBAC check beyond the auth and AI-feature gate the router applies.
 *
 * The bound on the payload is therefore about resource use rather than access:
 * a request cannot ask the server to build an arbitrarily large workbook.
 */
"use strict";

const { sheetName: safeSheetName } = require("../../../services/spreadsheet");
const { currencies } = require("@praxis/shared");
const {
  buildAnswerWorkbook,
  undash,
  EXPORT_ROW_CEILING,
} = require("./answer-workbook");

/** Payload ceilings. Generous for an answer, far below a denial-of-service. */
const MAX_SHEETS = 25;
const MAX_ROWS = 5000;
const MAX_COLS = 60;

/**
 * Is this cell a number written for people?
 *
 * The rows come from markdown, so every cell is a string, including
 * "18,000,000", "1 250 000" and "5,940,000 XAF". Writing those to Excel as text
 * gives a spreadsheet that cannot sum its own totals, which defeats the point of
 * exporting to a spreadsheet at all.
 *
 * The separator class covers U+00A0 and U+202F as well as ASCII space: OHADA
 * and French formatting group thousands with a (narrow) no-break space, so
 * "1\u00A0250\u00A0000" is the normal way an amount reaches this function, not an
 * edge case. They are written as escapes because a literal no-break space in a
 * regex is invisible to the next reader and to `no-irregular-whitespace`.
 *
 * Deliberately conservative. It coerces only when the cell is a number with
 * grouping and an optional currency-ish suffix or leading sign; anything with
 * other letters in it stays text. A document reference like "SBX-2026-0001" must
 * never become -20260001, and a date must not silently become a serial.
 */
function coerce(raw) {
  const v = String(raw ?? "").trim();
  if (!v) return "";
  // Strip markdown emphasis the model uses on total rows.
  const bare = v.replace(/^\*\*(.*)\*\*$/, "$1").trim();
  // Optional sign / parenthesised negative, digits with , . or space grouping,
  // optional trailing % or a short currency code.
  const m = bare.match(/^\(?\s*([-+]?)\s*([\d][\d.,\s\u00A0\u202F]*)\s*\)?\s*(%|[A-Z]{3})?$/);
  if (!m) return bare;
  const negative = /^\(.*\)$/.test(bare) || m[1] === "-";
  const digits = m[2].replace(/[\s\u00A0\u202F,]/g, "");
  // A second decimal point means it was never a number (a version, an id).
  if ((digits.match(/\./g) || []).length > 1) return bare;
  const n = Number(digits);
  if (!Number.isFinite(n)) return bare;
  if (m[3] === "%") return (negative ? -n : n) / 100;
  return negative ? -n : n;
}

/**
 * Excel-safe sheet title: the ONE shared sanitizer (illegal characters
 * stripped, 31 characters at most) with this module's positional fallback.
 */
function sheetName(title, index) {
  return safeSheetName(title, { fallback: `Table ${index + 1}` });
}

/* ── Markdown tables to a typed answer ───────────────────────────────────── */

/** A cell the model wrote: emphasis off, and a lone dash (the model's "no
 *  value") read as empty. */
function cleanCell(raw) {
  const v = String(raw ?? "").trim().replace(/^\*\*(.*)\*\*$/, "$1").trim();
  return /^[-\u2012-\u2015]$/.test(v) ? "" : v;
}

/** A row the model already totals: its first cell is bold or says so. */
const TOTAL_ROW = /^(?:grand\s+)?(?:sub-?\s*)?totals?\b|^sous-total|^net\b/i;

/** A column that holds codes, not quantities: an account number or a year
 *  summed is nonsense, and "411000" printed "411,000" is a corrupted code. */
const CODE_HEADER = /\b(?:account|compte|code|ref|reference|r[ée]f[ée]rence|no|number|num[ée]ro|n°|id|phone|t[ée]l[ée]phone|rib|iban|niu|rccm|year|ann[ée]e|exercice|fy)\b/i;

/** dd/mm/yyyy (the way this product writes a date) or ISO, to ISO. */
function isoDay(v) {
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = Number(m[3]);
    const at = new Date(Date.UTC(y, mo - 1, d));
    if (at.getUTCFullYear() !== y || at.getUTCMonth() !== mo - 1 || at.getUTCDate() !== d) return null;
    return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? v : null;
}

/** "19.25%" or "(5%)" in percentage POINTS, which is what the builder takes. */
function percentPoints(v) {
  const m = /^\(?\s*([-+]?)\s*(\d[\d.,\s\u00A0\u202F]*)\s*%\s*\)?$/.exec(v);
  if (!m) return null;
  const n = Number(m[2].replace(/[\s\u00A0\u202F,]/g, ""));
  if (!Number.isFinite(n)) return null;
  return /^\(.*\)$/.test(v) || m[1] === "-" ? -n : n;
}

/** A currency named in a header ("Amount (XAF)", "Montant FCFA") or carried
 *  by the cells ("5,940,000 XAF"). FCFA names two currencies, so it means the
 *  tenant's base when that is one of them, and XAF (this corridor's) when the
 *  base is unknown. */
function currencyOf(header, cells, context) {
  const known = (code) =>
    !!((context && context.currencies && context.currencies[code]) || currencies.byCode(code));
  for (const word of String(header).toUpperCase().split(/[^A-Z]+/)) {
    if (word.length === 3 && known(word)) return word;
    if (word === "FCFA" || word === "CFA") {
      const base = context && context.baseCurrency;
      return base === "XAF" || base === "XOF" ? base : "XAF";
    }
  }
  const suffixes = new Set(
    cells.map((c) => (/\s([A-Z]{3})$/.exec(c) || [])[1]).filter(Boolean),
  );
  if (suffixes.size === 1) {
    const [code] = suffixes;
    if (known(code)) return code;
  }
  return null;
}

/** coerce() as a reader: the number, or null when the cell is not one. */
const asNumber = (v) => {
  const n = coerce(v);
  return typeof n === "number" ? n : null;
};

/** What one markdown column holds, from every non-empty cell in it. Each type
 *  comes with its reader, which returns null for a cell that does not fit. */
function inferColumn(header, cells, context) {
  const filled = cells.filter(Boolean);
  if (!filled.length) return { type: "text" };
  if (filled.every((c) => percentPoints(c) !== null)) return { type: "percent", read: percentPoints };
  if (filled.every((c) => isoDay(c) !== null)) return { type: "date", read: isoDay };
  const numbers = filled.map(coerce);
  if (numbers.every((n) => typeof n === "number")) {
    const currency = currencyOf(header, filled, context);
    if (currency) return { type: "money", currency, read: asNumber };
    // A code column is text however numeric it looks; so is anything with a
    // leading zero, which a number would drop.
    if (CODE_HEADER.test(header) || filled.some((c) => /^0\d/.test(c))) return { type: "text" };
    if (numbers.every(Number.isInteger)) return { type: "integer", read: asNumber };
    return { type: "number", read: asNumber };
  }
  return { type: "text" };
}

/** One markdown table, as a typed table of the answer shape. */
function tableFromMarkdown(t, index, context) {
  const header = (t.header || []).slice(0, MAX_COLS).map((h, c) => cleanCell(h) || `Column ${c + 1}`);
  const raw = (t.rows || []).slice(0, MAX_ROWS).map((r) => header.map((_, c) => cleanCell(r[c])));
  const emphasis = [];
  let carriesTotal = false;
  (t.rows || []).slice(0, MAX_ROWS).forEach((r, i) => {
    const first = String(r[0] ?? "").trim();
    const label = cleanCell(first);
    if (TOTAL_ROW.test(label)) carriesTotal = true;
    if (/^\*\*.*\*\*$/.test(first) || TOTAL_ROW.test(label)) emphasis.push(i);
  });

  const columns = header.map((label, c) => {
    // A row the model already totals is a label, not data: read the column's
    // type from the rows around it, so "Total revenue" does not make an amount
    // column look like text.
    const cells = raw.filter((_, i) => !emphasis.includes(i)).map((r) => r[c]);
    const spec = inferColumn(label, cells.length ? cells : raw.map((r) => r[c]), context);
    return { key: `c${c}`, label, ...spec };
  });

  const rows = raw.map((r) => {
    const o = {};
    columns.forEach((col, c) => {
      const v = r[c];
      if (!v) return;
      const typed = col.read ? col.read(v) : null;
      // A cell the column's reading does not fit (the label in a total row)
      // stays the words the model wrote, with its dashes taken out.
      o[col.key] = typed === null || typed === undefined ? undash(v) : typed;
    });
    return o;
  });

  return {
    title: cleanCell(t.title) || `Table ${index + 1}`,
    columns: columns.map(({ read: _read, ...c }) => c),
    rows,
    total: rows.length,
    complete: true,
    source: { label: "Table in the answer", filters: [] },
    masked: [],
    // The model's own Total row stays, in bold; a second, computed one under
    // it would show the same figure twice, or a different one.
    totals: !carriesTotal,
    emphasis,
  };
}

/**
 * The Table pane's markdown tables as an answer `buildAnswerWorkbook` takes.
 * @param {{title?: string, header: string[], rows: string[][]}[]} tables
 * @param {{title?, question?, askedBy?, askedAt?, env?}} [meta]
 * @param {object} [context] WorkbookContext: base currency for FCFA, decimals
 */
function answerFromTables(tables, meta = {}, context = null) {
  const list = (tables || []).slice(0, MAX_SHEETS).map((t, i) => tableFromMarkdown(t, i, context));
  return {
    title: meta.title || (list.length === 1 ? list[0].title : "Praxis AI Answer"),
    question: meta.question || "",
    askedBy: meta.askedBy || "",
    askedAt: meta.askedAt || null,
    env: meta.env || (context && context.env) || "live",
    figures: [],
    tables: list,
  };
}

/**
 * The Table pane's download: markdown tables in, the designed workbook out.
 *
 * `context` is the tenant WorkbookContext (the controller resolves it inside
 * req.tenantDb). With it the workbook is branded with the tenant's colours,
 * name and logo; without it (unit tests) the neutral default renders.
 */
async function buildTablesWorkbook(tables, context = null, meta = {}) {
  return buildAnswerWorkbook(answerFromTables(tables, meta, context), context);
}

module.exports = {
  buildAnswerWorkbook,
  buildTablesWorkbook,
  answerFromTables,
  coerce,
  sheetName,
  MAX_SHEETS,
  MAX_ROWS,
  MAX_COLS,
  EXPORT_ROW_CEILING,
};
