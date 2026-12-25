/**
 * The client and supplier templates in French.
 *
 * A company downloads its template in the reader's language, fills it in and
 * sends it to a colleague who works in the other one. So each language must be
 * worded in full, and either file must read back as the same row. The preview
 * names the columns by their English header and the screen says it in French, so
 * the client's dictionary has to hold the very words of the template.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const ExcelJS = require("exceljs");
const { buildTemplate, parseUploaded, sampleRow } = require("../../src/modules/master/_shared/party.import");
const { KIND, columnsFor, templateColumnsFor, rulesFor } = require("../../src/modules/master/_shared/party.import.columns");
const { neutralContext } = require("../../src/services/spreadsheet");
const { readDictionary } = require("../../scripts/french/dictionary");

const KINDS = ["client", "supplier"];
const CONTEXT = neutralContext({ tenant: { name: "Praxis Logistics" }, baseCurrency: "XAF", language: "fr" });
const REFERENCES = {
  context: CONTEXT,
  lang: "fr",
  entities: [{ code: "SLAS", legal_name: "Praxis Logistics SARL" }],
  categories: [{ name: "Corporate", name_fr: "Entreprise" }],
  countries: [{ code: "CM", name: "Cameroon", name_fr: "Cameroun" }],
  docTypes: [{ code: "NIU_CERT", name: "Taxpayer card", name_fr: "Carte de contribuable" }],
};

const load = async (buf) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  return wb;
};

describe.each(KINDS)("the %s template in French", (kind) => {
  it("words every column, note and example", () => {
    for (const c of columnsFor(kind)) {
      expect({ key: c.key, header: Boolean(c.fr && c.fr.header) }).toEqual({ key: c.key, header: true });
      if (c.help) expect({ key: c.key, help: Boolean(c.fr.help) }).toEqual({ key: c.key, help: true });
      if (c.list) expect({ key: c.key, list: (c.fr.list || c.list).length }).toEqual({ key: c.key, list: c.list.length });
    }
    expect(rulesFor(kind, "fr")).toHaveLength(rulesFor(kind, "en").length);
  });

  it("never gives two columns one header", () => {
    const headers = templateColumnsFor(kind, "fr").map((c) => c.header);
    expect(new Set(headers).size).toBe(headers.length);
  });

  it("opens on its rules, then the data, then the reference, each named in French", async () => {
    const wb = await load(await buildTemplate(kind, REFERENCES));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Règles", KIND[kind].fr.sheet, "Référence"]);
  });

  it("reads back as the same row as the English one", async () => {
    const rows = {};
    for (const lang of ["en", "fr"]) {
      const wb = await load(await buildTemplate(kind, { ...REFERENCES, lang }));
      const ws = wb.getWorksheet(lang === "fr" ? KIND[kind].fr.sheet : KIND[kind].sheet);
      const sample = sampleRow(kind, lang);
      const cols = templateColumnsFor(kind, lang);
      cols.forEach((c, i) => { ws.getCell(3, i + 1).value = c.key === "legal_name" ? "Une Vraie Société SA" : sample[c.key] ?? null; });
      const { rows: read, unknownHeaders } = await parseUploaded(kind, Buffer.from(await wb.xlsx.writeBuffer()));
      expect(unknownHeaders).toEqual([]);
      rows[lang] = read[read.length - 1];
    }
    expect(Object.keys(rows.fr).sort()).toEqual(Object.keys(rows.en).sort());
  });

  it("carries no em dash or double dash", () => {
    const said = JSON.stringify([columnsFor(kind).map((c) => c.fr), rulesFor(kind, "fr"), KIND[kind].fr]);
    expect(said).not.toMatch(/\u2014|\u2013|--/);
  });
});

it("the screen names each column as its template does", () => {
  const { entries } = readDictionary(fs.readFileSync(path.join(__dirname, "../../client/src/lib/i18n-dict.ts"), "utf8")).fr.strings;
  const differ = KINDS.flatMap((kind) => columnsFor(kind))
    .map((c) => [c.header, c.fr.header, entries.get(c.header) && entries.get(c.header).value])
    .filter(([, template, screen]) => template !== screen);
  expect(differ).toEqual([]);
});
