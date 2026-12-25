/**
 * Client and supplier bulk import: FILE I/O ONLY.
 *
 * Builds the template a company fills (Rules sheet first, the Clients or
 * Suppliers sheet second, the Reference sheet last, exactly as the employees'
 * template is laid out) and reads a filled one back into raw rows keyed by
 * column key. Every judgement about a row lives in party.import.rules.js,
 * which is unit-tested without a spreadsheet.
 *
 * The template is worded in the language of whoever downloads it (`lang`). A
 * filled one is read whatever its language: a header is matched in English or
 * in French, with or without its trailing " *", in any case and with or without
 * accents.
 */
"use strict";

const { buildWorkbook, parseWorkbook, parseUpload, looksLikeXlsx, foldHeader, headerKeys, pickLang } = require("../../../services/spreadsheet");
const { KIND, MAX_ROWS, TEMPLATE_VERSION, kindIn, columnsFor, templateColumnsFor, rulesFor, sectionTitle } = require("./party.import.columns");

/** The Reference sheet's block titles, one per kind of reference. */
const REF_TITLES = {
  en: { entity: "Corporate entity", category: "Category", country: "Country", doctype: "Document type" },
  fr: { entity: "Entité juridique", category: "Catégorie", country: "Pays", doctype: "Type de document" },
};

const headerOf = (c) => (c.required ? `${c.header} *` : c.header);
const TEXT_TYPES = new Set(["text", "upper"]);
const NUM_TYPES = new Set(["int", "money", "number"]);

function dmyToIso(v) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || ""));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : v;
}

function sheetColumns(kind, withLists, lang) {
  const example = pickLang("Exemple :", "Example:", lang);
  return templateColumnsFor(kind, lang).map((c) => {
    const refColumn = c.type === "ref" ? REF_TITLES[lang][c.ref] : undefined;
    return {
      header: headerOf(c),
      key: c.key,
      width: c.width || 18,
      note: [c.help, c.example ? `${example} ${c.example}` : ""].filter(Boolean).join("\n") || undefined,
      format: c.type === "date" ? "date" : NUM_TYPES.has(c.type) ? "num" : "text",
      asText: TEXT_TYPES.has(c.type),
      list: c.type === "enum" || c.type === "bool" ? c.list : undefined,
      refColumn: refColumn && withLists.has(refColumn) ? refColumn : undefined,
    };
  });
}

function sampleRow(kind, lang = "en") {
  const out = {};
  for (const c of templateColumnsFor(kind, lang)) {
    if (!c.example) continue;
    if (c.type === "date") out[c.key] = dmyToIso(c.example);
    else if (NUM_TYPES.has(c.type)) out[c.key] = Number(c.example);
    else out[c.key] = c.example;
  }
  return out;
}

function guide(kind, { tenantName = null, lang }) {
  const k = kindIn(kind, lang);
  const say = (fr, en) => pickLang(fr, en, lang);
  const company = tenantName ? `${tenantName}. ` : "";
  return {
    title: say(`Modèle d'importation des ${k.plural}`, `${k.Title} Import Template`),
    subtitle: company + say(
      `Version du modèle : ${TEMPLATE_VERSION}. Remplissez la feuille ${k.sheet}, puis envoyez ce fichier dans Praxis, sous Données de base, ${k.Titles}, Importer.`,
      `Template version ${TEMPLATE_VERSION}. Fill the ${k.sheet} sheet, then upload this file in Praxis under Master Data, ${k.Titles}, Import.`,
    ),
    sections: rulesFor(kind, lang),
    table: {
      title: say("Les colonnes", "The columns"),
      columns: [
        { header: say("Rubrique", "Section"), width: 18 },
        { header: say("Colonne", "Column"), width: 30 },
        { header: say("Nécessaire pour créer", "Needed to create"), width: 12 },
        { header: say("À saisir", "What to enter"), width: 70 },
        { header: say("Exemple", "Example"), width: 26 },
      ],
      rows: templateColumnsFor(kind, lang).map((c) => [sectionTitle(c.section, lang), c.header, c.required ? say("Oui", "Yes") : "", c.help || "", c.example || ""]),
    },
  };
}

/**
 * Build the template (binary) for `kind`. The reference lists are the
 * company's own corporate entities, categories, countries and document types,
 * so the person filling it picks a value that resolves instead of guessing one.
 * An empty list is left out rather than drawn: a dropdown over an empty range
 * warns on every value typed. `name_fr` is the French of a name Praxis ships
 * (party.import.service.js `loadLookups`); a name the company typed has none.
 */
async function buildTemplate(kind, { context = null, entities = [], categories = [], countries = [], docTypes = [], lang = "en" } = {}) {
  if (!KIND[kind]) throw new Error(`unknown party kind "${kind}"`);
  const k = kindIn(kind, lang);
  const titles = REF_TITLES[lang];
  const named = (x) => [x.code || "", (lang === "fr" && x.name_fr) || x.name || ""];
  const reference = [
    { title: titles.entity, values: entities.map((e) => [e.code || "", e.legal_name || e.name || ""]) },
    { title: titles.category, values: categories.map(named) },
    { title: titles.country, values: countries.map(named) },
    { title: titles.doctype, values: docTypes.map(named) },
  ].filter((b) => b.values.length);
  const withLists = new Set(reference.map((b) => b.title));
  return buildWorkbook({
    language: lang,
    guide: guide(kind, { tenantName: context && context.tenant ? context.tenant.name : null, lang }),
    sheets: [
      {
        name: k.sheet,
        title: k.Titles,
        columns: sheetColumns(kind, withLists, lang),
        sample: sampleRow(kind, lang),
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
  if (!headerMaps.has(kind)) headerMaps.set(kind, headerKeys(columnsFor(kind)));
  return headerMaps.get(kind);
}

/** The data rows: the register's sheet by its name in either language, else the first data sheet. */
async function readSheetRows(kind, buffer) {
  if (!looksLikeXlsx(buffer)) return parseUpload({ buffer });
  const sheets = await parseWorkbook(buffer);
  const names = Object.keys(sheets);
  const own = [KIND[kind].sheet, KIND[kind].fr.sheet].map((n) => n.toLowerCase());
  const found = names.find((n) => own.includes(n.trim().toLowerCase())) || names[0];
  return found ? sheets[found] : [];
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
