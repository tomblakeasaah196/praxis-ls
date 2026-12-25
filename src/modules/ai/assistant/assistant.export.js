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
const { readColumn } = require("@praxis/shared/text/number-text");
const {
  buildAnswerWorkbook,
  undash,
  EXPORT_ROW_CEILING,
} = require("./answer-workbook");
const { WORDS } = require("./answer-workbook.words");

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
 * THE COMMA IS THE DECIMAL MARK IN FRENCH. "1 250,50" was read as 125 050 and
 * "19,25 %" as 1 925 %, so a French answer's file carried wrong amounts that
 * looked right (24/12/2026). `comma` says which it is here; the column decides
 * (`inferColumn`), because "12,500" alone could be either. The reading itself is
 * `@praxis/shared/text/number-text`, which the panel sorts by too.
 *
 * Deliberately conservative. It coerces only when the cell is a number with
 * grouping and an optional currency-ish suffix or leading sign; anything with
 * other letters in it stays text. A document reference like "SBX-2026-0001" must
 * never become -20260001, and a date must not silently become a serial.
 */
function coerce(raw, reader) {
  const v = String(raw ?? "").trim();
  if (!v) return "";
  // Strip markdown emphasis the model uses on total rows.
  const bare = v.replace(/^\*\*(.*)\*\*$/, "$1").trim();
  const read = (reader || readColumn([bare]))(bare);
  if (!read) return bare;
  return read.unit === "%" ? read.value / 100 : read.value;
}

/**
 * Excel-safe sheet title: the ONE shared sanitizer (illegal characters
 * stripped, 31 characters at most) with this module's positional fallback.
 */
function sheetName(title, index, lang = "en") {
  return safeSheetName(title, { fallback: WORDS[lang].table(index + 1) });
}

/* ── Markdown tables to a typed answer ───────────────────────────────────── */

/** A cell the model wrote: emphasis off, and a lone dash (the model's "no
 *  value") read as empty. */
function cleanCell(raw) {
  const v = String(raw ?? "").trim().replace(/^\*\*(.*)\*\*$/, "$1").trim();
  return /^[-\u2012-\u2015]$/.test(v) ? "" : v;
}

/** A row the model already totals: its first cell is bold or says so. Adding a
 *  Total under « Montant total » or « Reste à payer » would count it twice. */
const TOTAL_ROW = /^(?:grand\s+)?(?:sub-?\s*)?totals?\b|^sous[-\s]total|^totaux\b|\btotal$|^net\b|^balance due\b|^solde\b|^reste\s+(?:[àa]\s+payer|d[ûu])|^(?:ensemble|cumul)$/i;

/** A column that holds codes, not quantities: an account number or a year
 *  summed is nonsense, and "411000" printed "411,000" is a corrupted code. */
const CODE_HEADER = /(?<![\p{L}\p{N}])(?:account|compte|code|r[ée]f(?:[ée]rence)?|no|number|num[ée]ro|n[°º]|id|phone|t[ée]l(?:[ée]phone)?|mobile|contact|matricule|rib|iban|niu|rccm|year|ann[ée]e|exercice|fy)(?![\p{L}\p{N}])/iu;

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

/** "19.25%", « 19,25 % » or "(5%)" in percentage POINTS, which is what the builder takes. */
function percentPoints(v, reader) {
  const read = reader(v);
  return read && read.unit === "%" ? read.value : null;
}

/** A currency named in a header ("Amount (XAF)", "Montant FCFA") or carried
 *  by the cells ("5,940,000 XAF"). FCFA names two currencies, so it means the
 *  tenant's base when that is one of them, and XAF (this corridor's) when the
 *  base is unknown. */
function currencyOf(header, cells, context) {
  const known = (code) =>
    !!((context && context.currencies && context.currencies[code]) || currencies.byCode(code));
  const cfa = () => {
    const base = context && context.baseCurrency;
    return base === "XAF" || base === "XOF" ? base : "XAF";
  };
  if (/\u20ac/.test(String(header))) return "EUR";
  for (const word of String(header).toUpperCase().split(/[^A-Z]+/)) {
    if (word.length === 3 && known(word)) return word;
    if (word === "FCFA" || word === "CFA") return cfa();
  }
  const suffixes = new Set(
    cells.map((c) => (readColumn([c])(c) || {}).unit).filter((u) => u && u !== "%"),
  );
  if (suffixes.size === 1) {
    const [code] = suffixes;
    if (code === "FCFA") return cfa();
    if (known(code)) return code;
  }
  return null;
}

/**
 * What one markdown column holds, from every non-empty cell in it. Each type
 * comes with its reader, which returns null for a cell that does not fit.
 *
 * The column says what its comma is: one "1 250,50" or "19,25 %" makes it the
 * decimal mark for all of them, one "1,250,000" makes it the grouping, and so
 * does an amount of money ("950,000 XAF"). Where nothing settles it, `lang` does.
 */
function inferColumn(header, cells, context, lang) {
  const filled = cells.filter(Boolean);
  if (!filled.length) return { type: "text" };
  const currency = currencyOf(header, filled, context);
  const reader = readColumn(filled, { header, french: lang === "fr", money: !!currency });
  const asPoints = (v) => percentPoints(v, reader);
  /** coerce() as a reader: the number, or null when the cell is not one. */
  const asNumber = (v) => {
    const n = coerce(v, reader);
    return typeof n === "number" ? n : null;
  };
  if (filled.every((c) => asPoints(c) !== null)) return { type: "percent", read: asPoints };
  if (filled.every((c) => isoDay(c) !== null)) return { type: "date", read: isoDay };
  const numbers = filled.map((c) => coerce(c, reader));
  if (numbers.every((n) => typeof n === "number")) {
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
function tableFromMarkdown(t, index, context, lang) {
  const w = WORDS[lang];
  const header = (t.header || []).slice(0, MAX_COLS).map((h, c) => cleanCell(h) || w.column(c + 1));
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
    const spec = inferColumn(label, cells.length ? cells : raw.map((r) => r[c]), context, lang);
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
    title: cleanCell(t.title) || w.table(index + 1),
    columns: columns.map(({ read: _read, ...c }) => c),
    rows,
    total: rows.length,
    complete: true,
    source: { label: w.tableInAnswer, filters: [] },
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
 * @param {{title?, question?, askedBy?, askedAt?, env?, lang?}} [meta]
 * @param {object} [context] WorkbookContext: base currency for FCFA, decimals
 */
function answerFromTables(tables, meta = {}, context = null) {
  const lang = meta.lang === "fr" ? "fr" : "en";
  const list = (tables || []).slice(0, MAX_SHEETS).map((t, i) => tableFromMarkdown(t, i, context, lang));
  return {
    lang,
    title: meta.title || (list.length === 1 ? list[0].title : WORDS[lang].answer),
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
