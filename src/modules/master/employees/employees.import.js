/**
 * Employee bulk import: FILE I/O ONLY.
 *
 * Builds the template HR fills (Rules sheet first, Employees sheet second,
 * Reference sheet last) and reads a filled one back into raw rows keyed by
 * column key. Every judgement about a row (is it valid, who is it, what
 * changed) lives in employees.import.rules.js, which is unit-tested without a
 * spreadsheet.
 *
 * Both halves read IMPORT_COLUMNS, so the header HR sees, the header the
 * parser keys on and the Rules sheet's column dictionary are the same list.
 */
"use strict";

const { buildWorkbook, parseWorkbook, parseUpload, looksLikeXlsx } = require("../../../services/spreadsheet");
const {
  IMPORT_COLUMNS, RULES, SHEET_DATA, MAX_ROWS, TEMPLATE_VERSION, sectionTitle,
} = require("./employees.import.columns");

/** "dd/mm/yyyy" → "yyyy-mm-dd", for the sample row's typed date cells. */
function dmyToIso(v) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || ""));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : v;
}

/** Row 1 text for a column: required columns carry a trailing " *". */
const headerOf = (c) => (c.required ? `${c.header} *` : c.header);

/** Columns whose cells must stay text in Excel (leading zeros, long digits). */
const TEXT_TYPES = new Set(["text", "upper", "phone"]);

function sheetColumns() {
  return IMPORT_COLUMNS.map((c) => ({
    header: headerOf(c),
    key: c.key,
    width: c.width || 18,
    note: [c.help, c.example ? `Example: ${c.example}` : ""].filter(Boolean).join("\n") || undefined,
    format: c.type === "date" ? "date" : c.type === "money" || c.type === "int" || c.type === "number" ? "num" : "text",
    asText: TEXT_TYPES.has(c.type),
    list: c.type === "enum" ? c.list : undefined,
    refColumn: c.type === "ref" && c.ref !== "manager" ? REF_TITLES[c.ref] : undefined,
  }));
}

const REF_TITLES = { entity: "Employer entity", department: "Department" };

/** The worked example, from each column's `example`. */
function sampleRow() {
  const out = {};
  for (const c of IMPORT_COLUMNS) {
    if (!c.example) continue;
    if (c.type === "date") out[c.key] = dmyToIso(c.example);
    else if (c.type === "money" || c.type === "int" || c.type === "number") out[c.key] = Number(c.example);
    else out[c.key] = c.example;
  }
  return out;
}

/** The Rules sheet: the rule paragraphs plus a column dictionary built from IMPORT_COLUMNS. */
function guide({ tenantName = null } = {}) {
  return {
    title: "Employee Import Template",
    subtitle: `${tenantName ? tenantName + ". " : ""}Template version ${TEMPLATE_VERSION}. Fill the Employees sheet, then upload this file in Praxis under Employees, Import.`,
    sections: RULES,
    table: {
      title: "The columns",
      columns: [
        { header: "Section", width: 16 },
        { header: "Column", width: 30 },
        { header: "Needed for a contract", width: 13 },
        { header: "What to enter", width: 70 },
        { header: "Example", width: 28 },
      ],
      rows: IMPORT_COLUMNS.map((c) => [
        sectionTitle(c.section),
        c.header,
        c.required ? "Yes" : "",
        c.help || "",
        c.example || "",
      ]),
    },
  };
}

/**
 * Build the template (binary). `context` is the tenant WorkbookContext; the
 * reference lists are the tenant's real entities and departments so HR copies
 * a valid value instead of guessing one. Without them (a template produced
 * outside a tenant, as the first copy handed to HR was) the blocks are empty
 * and the columns still accept a code or a name.
 */
async function buildTemplate({ context = null, entities = [], departments = [] } = {}) {
  const reference = [
    { title: REF_TITLES.entity, values: entities.map((e) => [e.code || "", e.legal_name || e.name || ""]) },
    { title: REF_TITLES.department, values: departments.map((d) => [d.code || "", d.name || ""]) },
  ].filter((b) => b.values.length);
  const withLists = new Set(reference.map((b) => b.title));
  return buildWorkbook({
    guide: guide({ tenantName: context && context.tenant ? context.tenant.name : null }),
    sheets: [
      {
        name: SHEET_DATA,
        title: "Employees",
        columns: sheetColumns().map((c) => (c.refColumn && !withLists.has(c.refColumn) ? { ...c, refColumn: undefined } : c)),
        sample: sampleRow(),
        validateRows: MAX_ROWS,
        freeze: { x: 2, y: 1 },
      },
    ],
    // An empty block is left out rather than drawn: a dropdown over an empty
    // range warns on every value typed, which teaches people to click through
    // the warning.
    reference,

    context,
  });
}

/* ── Reading a filled file back ─────────────────────────────────────────── */

/** Fold a header for matching: lowercase, no accents, no trailing "*", single spaces. */
function foldHeader(h) {
  return String(h || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/\*+\s*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** header (as typed, starred or not, any case) → column key. The bare key also works. */
const HEADER_TO_KEY = new Map();
for (const c of IMPORT_COLUMNS) {
  HEADER_TO_KEY.set(foldHeader(c.header), c.key);
  HEADER_TO_KEY.set(foldHeader(c.key), c.key);
  for (const a of c.aliases || []) HEADER_TO_KEY.set(foldHeader(a), c.key);
}

/** Pick the data rows: the "Employees" sheet by name, else the first data sheet. */
async function readSheetRows(buffer) {
  if (!looksLikeXlsx(buffer)) return parseUpload({ buffer });
  const sheets = await parseWorkbook(buffer);
  const byName = Object.keys(sheets).find((n) => n.trim().toLowerCase() === SHEET_DATA.toLowerCase());
  if (byName) return sheets[byName];
  const first = Object.keys(sheets)[0];
  return first ? sheets[first] : [];
}

/**
 * Parse an upload → { rows, unknownHeaders }. Each row is { __row, ...cells }
 * keyed by column key, with `__row` the spreadsheet row number so the preview
 * can say "row 14" and HR can find it. A fully blank line is not a row.
 */
async function parseUploaded(buffer) {
  const raw = await readSheetRows(buffer);
  const unknown = new Set();
  const rows = [];
  raw.forEach((cells, i) => {
    const sheetRow = cells.__row || i + 2;
    const row = {};
    for (const [header, v] of Object.entries(cells)) {
      const key = HEADER_TO_KEY.get(foldHeader(header));
      if (!key) { if (String(header).trim()) unknown.add(String(header).trim()); continue; }
      if (v === undefined || v === null || String(v).trim() === "") continue;
      row[key] = v;
    }
    if (Object.keys(row).length) rows.push({ __row: sheetRow, ...row });
  });
  return { rows, unknownHeaders: [...unknown] };
}

module.exports = { buildTemplate, parseUploaded, foldHeader, headerOf, REF_TITLES };
