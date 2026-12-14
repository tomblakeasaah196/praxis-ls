/**
 * Client and supplier bulk import: FILE I/O ONLY.
 *
 * Builds the template a company fills (Rules sheet first, the Clients or
 * Suppliers sheet second, the Reference sheet last, exactly as the employees'
 * template is laid out) and reads a filled one back into raw rows keyed by
 * column key. Every judgement about a row lives in party.import.rules.js,
 * which is unit-tested without a spreadsheet.
 *
 * The header reading is the employees' own (foldHeader): a header is matched
 * with or without its trailing " *", in any case and with or without accents.
 */
"use strict";

const { buildWorkbook, parseWorkbook, parseUpload, looksLikeXlsx } = require("../../../services/spreadsheet");
const { foldHeader } = require("../employees/employees.import");
const { KIND, MAX_ROWS, TEMPLATE_VERSION, columnsFor, rulesFor, sectionTitle } = require("./party.import.columns");

/** The Reference sheet's block titles, one per kind of reference. */
const REF_TITLES = {
  entity: "Corporate entity",
  category: "Category",
  country: "Country",
  doctype: "Document type",
};

const headerOf = (c) => (c.required ? `${c.header} *` : c.header);
const TEXT_TYPES = new Set(["text", "upper"]);
const NUM_TYPES = new Set(["int", "money", "number"]);

function dmyToIso(v) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || ""));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : v;
}

function sheetColumns(kind, withLists) {
  return columnsFor(kind).map((c) => {
    const refColumn = c.type === "ref" ? REF_TITLES[c.ref] : undefined;
    return {
      header: headerOf(c),
      key: c.key,
      width: c.width || 18,
      note: [c.help, c.example ? `Example: ${c.example}` : ""].filter(Boolean).join("\n") || undefined,
      format: c.type === "date" ? "date" : NUM_TYPES.has(c.type) ? "num" : "text",
      asText: TEXT_TYPES.has(c.type),
      list: c.type === "enum" || c.type === "bool" ? c.list : undefined,
      refColumn: refColumn && withLists.has(refColumn) ? refColumn : undefined,
    };
  });
}

function sampleRow(kind) {
  const out = {};
  for (const c of columnsFor(kind)) {
    if (!c.example) continue;
    if (c.type === "date") out[c.key] = dmyToIso(c.example);
    else if (NUM_TYPES.has(c.type)) out[c.key] = Number(c.example);
    else out[c.key] = c.example;
  }
  return out;
}

function guide(kind, { tenantName = null } = {}) {
  const k = KIND[kind];
  return {
    title: `${k.Title} Import Template`,
    subtitle: `${tenantName ? tenantName + ". " : ""}Template version ${TEMPLATE_VERSION}. Fill the ${k.sheet} sheet, then upload this file in Praxis under Master Data, ${k.Titles}, Import.`,
    sections: rulesFor(kind),
    table: {
      title: "The columns",
      columns: [
        { header: "Section", width: 18 },
        { header: "Column", width: 30 },
        { header: "Needed to create", width: 12 },
        { header: "What to enter", width: 70 },
        { header: "Example", width: 26 },
      ],
      rows: columnsFor(kind).map((c) => [sectionTitle(c.section), c.header, c.required ? "Yes" : "", c.help || "", c.example || ""]),
    },
  };
}

/**
 * Build the template (binary) for `kind`. The reference lists are the
 * company's own corporate entities, categories, countries and document types,
 * so the person filling it picks a value that resolves instead of guessing one.
 * An empty list is left out rather than drawn: a dropdown over an empty range
 * warns on every value typed.
 */
async function buildTemplate(kind, { context = null, entities = [], categories = [], countries = [], docTypes = [] } = {}) {
  const k = KIND[kind];
  if (!k) throw new Error(`unknown party kind "${kind}"`);
  const reference = [
    { title: REF_TITLES.entity, values: entities.map((e) => [e.code || "", e.legal_name || e.name || ""]) },
    { title: REF_TITLES.category, values: categories.map((t) => [t.code || "", t.name || ""]) },
    { title: REF_TITLES.country, values: countries.map((c) => [c.code || "", c.name || ""]) },
    { title: REF_TITLES.doctype, values: docTypes.map((d) => [d.code || "", d.name || ""]) },
  ].filter((b) => b.values.length);
  const withLists = new Set(reference.map((b) => b.title));
  return buildWorkbook({
    guide: guide(kind, { tenantName: context && context.tenant ? context.tenant.name : null }),
    sheets: [
      {
        name: k.sheet,
        title: k.Titles,
        columns: sheetColumns(kind, withLists),
        sample: sampleRow(kind),
        validateRows: MAX_ROWS,
        freeze: { x: 1, y: 1 },
      },
    ],
    reference,
    context,
  });
}

/* ── Reading a filled file back ─────────────────────────────────────────── */

const headerMaps = new Map();
function headerToKey(kind) {
  if (!headerMaps.has(kind)) {
    const m = new Map();
    for (const c of columnsFor(kind)) {
      m.set(foldHeader(c.header), c.key);
      m.set(foldHeader(c.key), c.key);
      for (const a of c.aliases || []) m.set(foldHeader(a), c.key);
    }
    headerMaps.set(kind, m);
  }
  return headerMaps.get(kind);
}

/** The data rows: the register's sheet by name, else the first data sheet. */
async function readSheetRows(kind, buffer) {
  if (!looksLikeXlsx(buffer)) return parseUpload({ buffer });
  const sheets = await parseWorkbook(buffer);
  const want = KIND[kind].sheet.toLowerCase();
  const byName = Object.keys(sheets).find((n) => n.trim().toLowerCase() === want);
  if (byName) return sheets[byName];
  const first = Object.keys(sheets).find((n) => !["rules", "reference"].includes(n.trim().toLowerCase()));
  return first ? sheets[first] : [];
}

/**
 * Parse an upload → { rows, unknownHeaders }. Each row is { __row, ...cells }
 * keyed by column key, `__row` being the spreadsheet row number the preview
 * names. A fully blank line is not a row.
 */
async function parseUploaded(kind, buffer) {
  const map = headerToKey(kind);
  const raw = await readSheetRows(kind, buffer);
  const unknown = new Set();
  const rows = [];
  raw.forEach((cells, i) => {
    const sheetRow = cells.__row || i + 2;
    const row = {};
    for (const [header, v] of Object.entries(cells)) {
      const key = map.get(foldHeader(header));
      if (!key) { if (String(header).trim()) unknown.add(String(header).trim()); continue; }
      if (v === undefined || v === null || String(v).trim() === "") continue;
      row[key] = v;
    }
    if (Object.keys(row).length) rows.push({ __row: sheetRow, ...row });
  });
  return { rows, unknownHeaders: [...unknown] };
}

module.exports = { buildTemplate, parseUploaded, headerOf, REF_TITLES, sampleRow };
