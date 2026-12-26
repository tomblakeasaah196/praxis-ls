/**
 * Financial dictionary — bulk Excel I/O (MOD-05 PR2).
 *
 * Three artefacts, one column contract. The template a user downloads, the sheet
 * they upload, and the error file they get back are all driven by
 * `rules.IMPORT_COLUMNS`, so a column can never exist in one and not the others
 * — which is the failure mode of every hand-rolled importer: a template that
 * has drifted from the parser and rejects the file it just produced.
 *
 * WHY A TEMPLATE AT ALL, rather than "upload any sheet with these headers".
 * Because the expensive part of a bulk import is not the upload, it is the
 * round trips: 400 rows uploaded, 380 rejected for a mistyped category, fixed,
 * re-uploaded, 200 rejected for an account code that is not postable. Excel data
 * validation moves that whole class of error to the moment of typing — the
 * dropdown will not let a user write "Expence" — and the Reference sheet puts
 * the tenant's REAL account codes, tax codes and service keys in front of them
 * instead of making them guess. What is left for the server to reject is the
 * genuinely ambiguous: an incomplete OHADA mapping, a duplicate name.
 *
 * RENDERING goes through the ONE shared builder (services/spreadsheet) with the
 * tenant's WorkbookContext — brand colours on header rows, protected Reference
 * sheet, injection-locked text — so this file declares WHAT each artefact
 * contains and owns nothing about HOW it is drawn. The private Maroon palette
 * it used to carry is gone on purpose.
 *
 * FILE I/O ONLY. Every judgement — what a valid row is, what the OHADA-mapping
 * completeness rule means, how a duplicate is spotted — lives in
 * financial_dictionary.rules.js and is unit-tested without a spreadsheet.
 */
"use strict";

const ExcelJS = require("exceljs");
const { buildWorkbook, wordedColumn, foldHeader, headerKeys } = require("../../../services/spreadsheet");
const { IMPORT_COLUMNS } = require("./financial_dictionary.rules");
const { AppError } = require("../../../utils/errors");

const SHEET_ITEMS = "Items";
const SHEET_REJECTED = "Rejected";
const MAX_ROWS = 2000;
/** The sample row's description: a row carrying it is the sample, never data. */
const SAMPLE_DESCRIPTION = "Example row: delete before importing.";

/** What the two files say around their columns, in each language. */
const WORDS = {
  en: {
    items: SHEET_ITEMS, rejected: SHEET_REJECTED, title: "Financial Dictionary Import Template", rejectedTitle: "Financial Dictionary Rejected Rows",
    row: "Sheet row", why: "Why rejected", yesNo: ["Y", "N"], sample: SAMPLE_DESCRIPTION, letter: (l) => `code letter ${l}`,
    category: "Category", direction: "Direction", applicability: "Applicability", receipt: "Receipt requirement", service: "Service type key",
    account: "Postable account", tax: "Tax code", subcategory: "Sub-category", unit: "Unit", proof: "Proof source", provider: "Provider kind",
  },
  fr: {
    items: "Lignes", rejected: "Lignes rejetées", title: "Modèle d'importation du catalogue des frais", rejectedTitle: "Lignes rejetées du catalogue des frais",
    row: "Ligne de la feuille", why: "Motif du rejet", yesNo: ["O", "N"], sample: "Ligne d'exemple : à supprimer avant l'importation.", letter: (l) => `lettre du code : ${l}`,
    category: "Catégorie", direction: "Nature", applicability: "Applicabilité", receipt: "Reçu à fournir", service: "Clé de service",
    account: "Compte imputable", tax: "Code de taxe", subcategory: "Sous-catégorie", unit: "Unité", proof: "Source du justificatif", provider: "Type de prestataire",
  },
};
const SAMPLES = new Set(Object.values(WORDS).map((w) => w.sample));

/** A fixed list's code as `lang` writes it in a cell: the code itself in English, the screen's word in French. */
const wordFor = (column, code, lang) => (lang === "fr" && column.fr.words && column.fr.words[code]) || code;

/** A cell of a fixed list back to its code; anything that is not one of its words stays as it was typed. */
function codeFor(column, typed) {
  if (!column.fr.words) return typed;
  const said = foldHeader(typed);
  const hit = Object.entries(column.fr.words).find(([code, word]) =>
    [word, ...((column.fr.were && column.fr.were[code]) || [])].some((w) => foldHeader(w) === said));
  return hit ? hit[0] : typed;
}

/** The template's column list: the IMPORT_COLUMNS contract, plus the enum
 *  dropdowns the rules define (a `bool` column is a Y/N list). Column keys,
 *  header text and the sheet names are frozen — parsers and docs key on them. */
function templateColumns(lang) {
  return IMPORT_COLUMNS.map((c) => {
    const { header, width } = wordedColumn(c, lang);
    return {
      header,
      key: c.key,
      width: width || 18,
      ...(c.enum ? { list: c.enum.map((code) => wordFor(c, code, lang)) } : {}),
      ...(c.bool ? { list: WORDS[lang].yesNo } : {}),
    };
  });
}

/** The worked example, in the words `lang` writes its lists with. */
function sampleRow(lang) {
  const w = WORDS[lang];
  const [yes, no] = w.yesNo;
  const row = {
    label_fr: "Frais portuaires (THC)",
    label_en: "Port charges (THC)",
    category: "disbursement",
    direction: "DISBURSEMENT",
    subcategory: "THC",
    applicability_mode: "ANY_OPERATIONS",
    unit_of_measure: "CONTAINER_20",
    default_price: 85000,
    currency: "XAF",
    is_billable: yes,
    provider_kind: "PORT_TERMINAL",
    proof_source: "PORT_TERMINAL",
    receipt_requirement: "ALWAYS_REQUIRED",
    requires_justification: no,
    disbursement_vat_transparent: yes,
    description: w.sample,
    purchase_debit: "4731",
    purchase_credit: "4011",
    sale_debit: "4111",
    sale_credit: "4731",
  };
  for (const c of IMPORT_COLUMNS) if (c.enum && row[c.key]) row[c.key] = wordFor(c, row[c.key], lang);
  return row;
}

/**
 * Build the import template.
 *
 * Data validations are applied to a deep row range (not just the rows we wrote)
 * because the user WILL paste 300 rows in, and a dropdown that stops at row 2 is
 * a dropdown that does nothing.
 *
 * No cover sheet: row 1 of the Items sheet IS the header contract, and the
 * parser (here) plus the error file key on it staying put. `lang` is the
 * language of the person who downloads it.
 */
async function buildTemplate({ context = null, accounts = [], taxCodes = [], serviceTypes = [], refs = {}, lang = "en" } = {}) {
  const w = WORDS[lang];
  const said = (r) => (lang === "fr" ? r.name_fr || r.name_en : r.name_en || r.name_fr) || "";
  const codes = (list) => (list || []).map((r) => [r.code, said(r)]);
  const column = (key) => IMPORT_COLUMNS.find((c) => c.key === key);
  const words = (key, about = () => "") => column(key).enum.map((code) => [wordFor(column(key), code, lang), about(code)]);
  return buildWorkbook({
    language: lang,
    sheets: [
      {
        name: w.items,
        title: w.title,
        columns: templateColumns(lang),
        validateRows: MAX_ROWS,
        // One worked example, in the muted fill so it reads as a sample and not
        // data. Deleting it is a one-row delete; guessing the shape of 27
        // columns is not. It must be a row the import ACCEPTS (services audit
        // FD-01): a billable débours with its purchase and its Sale rule. One
        // left in by mistake is skipped by its description (SAMPLES).
        sample: sampleRow(lang),
      },
    ],
    reference: [
      { title: w.category, values: words("category") },
      { title: w.direction, values: words("direction", (code) => w.letter(code[0])) },
      { title: w.applicability, values: words("applicability_mode") },
      { title: w.receipt, values: words("receipt_requirement") },
      { title: w.service, values: serviceTypes.map((s) => [s.key, said(s)]) },
      { title: w.account, values: accounts.map((a) => [a.code, a.label_fr || ""]) },
      { title: w.tax, values: taxCodes.map((t) => [t.code, t.rate_percent === null || t.rate_percent === undefined ? "" : `${t.rate_percent}%`]) },
      { title: w.subcategory, values: codes(refs.SUBCATEGORY) },
      { title: w.unit, values: codes(refs.UNIT) },
      { title: w.proof, values: codes(refs.PROOF_SOURCE) },
      { title: w.provider, values: codes(refs.PROVIDER_KIND) },
    ],
    context,
  });
}

// Either language's header, with or without its "*" required marker, and the
// bare key, so a sheet exported from the error file (or built by hand from the
// docs) still parses.
const HEADER_TO_KEY = headerKeys(IMPORT_COLUMNS);
const COLUMN = new Map(IMPORT_COLUMNS.map((c) => [c.key, c]));

/** ExcelJS hands back rich text / formula objects for some cells; flatten them. */
function cellText(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (Array.isArray(v.richText)) return v.richText.map((t) => t.text).join("");
    if (v.text !== undefined) return String(v.text);
    if (v.result !== undefined) return String(v.result);
    if (v.hyperlink !== undefined) return String(v.hyperlink);
    return "";
  }
  return v;
}

/**
 * Parse an uploaded workbook into header-keyed rows.
 *
 * Reads the sheet named "Items" (« Lignes ») if present, else the first sheet —
 * a user who copies the rows into a new workbook should not be told their file
 * is unreadable. Rows keep `__row`, the real spreadsheet row number, so every
 * rejection points at the line they can see on screen. A French word of a fixed
 * list is read as its code here, so nothing after this knows two languages.
 *
 * UNCHANGED BY THE TEMPLATE FOLD: header aliases (the "*" required marker, the
 * bare key) and every rule about what a row is stay exactly here.
 */
async function parseUpload(buffer) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw new AppError("BAD_FILE", "That file could not be read as an .xlsx workbook", 422);
  }
  const ws = wb.getWorksheet(WORDS.en.items) || wb.getWorksheet(WORDS.fr.items) || wb.worksheets[0];
  if (!ws) throw new AppError("BAD_FILE", "The workbook has no sheets", 422);

  const headerRow = ws.getRow(1);
  const colKey = new Map();
  headerRow.eachCell((cell, col) => {
    const key = HEADER_TO_KEY.get(foldHeader(cellText(cell.value)));
    if (key) colKey.set(col, key);
  });
  if (colKey.size === 0) {
    throw new AppError("BAD_HEADERS", "No recognised column headers on the first row. Download the template and keep its header row", 422);
  }

  const rows = [];
  // Rows past MAX_ROWS are counted, not dropped silently (services audit
  // FD-12): the preview says how many were left for a second file.
  let truncated = 0;
  let sampleSkipped = 0;
  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const obj = { __row: rowNumber };
    let any = false;
    for (const [col, key] of colKey) {
      const v = codeFor(COLUMN.get(key), cellText(row.getCell(col).value));
      obj[key] = v;
      if (String(v).trim() !== "") any = true;
    }
    if (!any) return;
    if (SAMPLES.has(String(obj.description || "").trim())) { sampleSkipped += 1; return; }
    if (rows.length >= MAX_ROWS) { truncated += 1; return; }
    rows.push(obj);
  });
  return { rows, sheet: ws.name, columns: [...colKey.values()], truncated, sample_skipped: sampleSkipped };
}

/**
 * The error file: the rejected rows exactly as uploaded, with a "Why rejected"
 * column in front of them.
 *
 * Original values preserved, deliberately — the point of the file is that the
 * user fixes it and re-uploads it, so a normalised or blanked-out cell would
 * destroy the very thing they need to correct. Rendered by the shared builder
 * (brand header, injection lock on the raw text) with the reason column
 * emphasised and wrapped; no cover, because this file exists to be re-uploaded.
 * The reasons arrive in the words the reader saw on the screen.
 */
async function buildErrorFile(rejected = [], context = null, { lang = "en" } = {}) {
  const w = WORDS[lang];
  const columns = IMPORT_COLUMNS.map((c) => ({ ...wordedColumn(c, lang), key: c.key }));
  return buildWorkbook({
    language: lang,
    sheets: [
      {
        name: w.rejected,
        title: w.rejectedTitle,
        columns: [
          { header: w.row, key: "__row", width: lang === "fr" ? 18 : 10 },
          { header: w.why, key: "__why", width: 60, wrap: true, emphasis: true },
          ...columns.map((c) => ({ header: c.header, key: c.key, width: c.width || 18 })),
        ],
        freeze: { x: 2, y: 1 },
        rows: rejected.map((r) => {
          const values = { __row: r.row, __why: (r.reasons || []).join(" · ") };
          for (const c of IMPORT_COLUMNS) values[c.key] = (r.raw && r.raw[c.key]) !== undefined ? wordFor(c, r.raw[c.key], lang) : "";
          return values;
        }),
      },
    ],
    context,
  });
}

module.exports = { buildTemplate, parseUpload, buildErrorFile, MAX_ROWS, WORDS };
