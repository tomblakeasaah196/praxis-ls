/**
 * Import-template round-trips (financial dictionary + expense rates).
 *
 * THE CONTRACT THESE PIN. A template this product emits must parse with the
 * importer that asked for it — same headers, same keys, same sheet names —
 * because the template, the parser and the error file are ONE contract
 * (rules.IMPORT_COLUMNS), not three artefacts that happen to ship together.
 * The round trip is also the regression net for the fold onto the shared
 * branded builder: colours and covers may change, the column contract may
 * not, and the fastest way to prove that is to build, parse and compare.
 *
 * No DB: a fixture WorkbookContext, exactly what production passes.
 */
"use strict";

const ExcelJS = require("exceljs");
const dict = require("../../src/modules/master/financial_dictionary/financial_dictionary.import");
const { IMPORT_COLUMNS: DICT_COLUMNS, CATEGORIES } = require("../../src/modules/master/financial_dictionary/financial_dictionary.rules");
const rules = require("../../src/modules/master/financial_dictionary/financial_dictionary.rules");
const rates = require("../../src/modules/master/expense_rate/expense_rate.import");
const { IMPORT_COLUMNS: RATE_COLUMNS } = require("../../src/modules/master/expense_rate/expense_rate.rules");
const { neutralContext } = require("../../src/services/spreadsheet");

const CONTEXT = neutralContext({
  tenant: { name: "Smart Logistics", primary: "#1D4ED8", primaryForeground: "#FFFFFF", accent: "#F5821F", logoUrl: null, logo: null, fontDisplay: null, fontBody: null },
  baseCurrency: "XAF",
  language: "fr",
});

async function sheetNames(buf) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  return wb.worksheets.map((w) => w.name);
}

describe("financial dictionary template round-trip", () => {
  const accounts = [{ code: "6271", label_fr: "Services bancaires" }];
  const taxCodes = [{ code: "TVA19.25", rate_percent: 19.25 }];
  const serviceTypes = [{ key: "FREIGHT", service_type_id: "st-1", name_en: "Freight" }];
  const refs = { SUBCATEGORY: [{ code: "THC", name_en: "Terminal handling" }], UNIT: [], PROOF_SOURCE: [] };

  it("parses back with the same keys, headers and sheet names", async () => {
    const buf = await dict.buildTemplate({ context: CONTEXT, accounts, taxCodes, serviceTypes, refs });
    expect(await sheetNames(buf)).toEqual(["Items", "Reference"]);

    const parsed = await dict.parseUpload(buf);
    expect(parsed.sheet).toBe("Items");
    expect(parsed.columns.sort()).toEqual([...DICT_COLUMNS.map((c) => c.key)].sort());
    // The sample row left in by mistake is skipped, not imported (FD-12).
    expect(parsed.rows).toHaveLength(0);
    expect(parsed.sample_skipped).toBe(1);
    expect(parsed.truncated).toBe(0);
  });

  it("the sample row, once a person edits it, is a row the import accepts (FD-01)", async () => {
    const buf = await dict.buildTemplate({ context: CONTEXT, accounts, taxCodes, serviceTypes, refs });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.getWorksheet("Items");
    const descCol = DICT_COLUMNS.findIndex((c) => c.key === "description") + 1;
    ws.getCell(2, descCol).value = "Port charges for one container";
    const parsed = await dict.parseUpload(await wb.xlsx.writeBuffer());
    // It must arrive keyed by column KEY with its example values intact.
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].label_fr).toBe("Frais portuaires (THC)");
    expect(parsed.rows[0].currency).toBe("XAF");
    expect(parsed.rows[0].default_price).toBe(85000); // typed number, not "85000"
    // Billable, so it carries the Sale rule an invoice needs, and it validates.
    const res = rules.validateImportRow(parsed.rows[0], {
      accounts: new Set(["4011", "4111", "4731"]),
      refs: { SUBCATEGORY: new Set(["THC"]), UNIT: new Set(["CONTAINER_20"]), PROOF_SOURCE: new Set(["PORT_TERMINAL"]), PROVIDER_KIND: new Set(["PORT_TERMINAL"]) },
    });
    expect(res).toMatchObject({ valid: true, reasons: [] });
    expect(res.data.is_billable).toBe(true);
    expect(res.data.posting_rules.map((r) => r.applies_context).sort()).toEqual(["purchase", "sale"]);
  });

  it("counts the rows past the cap instead of dropping them silently (FD-12)", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Items");
    ws.addRow(["Name (FR) *"]);
    for (let i = 0; i < dict.MAX_ROWS + 3; i += 1) ws.addRow([`Ligne ${i}`]);
    const parsed = await dict.parseUpload(await wb.xlsx.writeBuffer());
    expect(parsed.rows).toHaveLength(dict.MAX_ROWS);
    expect(parsed.truncated).toBe(3);
  });

  it("keeps the enum dropdowns on the right columns (validation is part of the contract)", async () => {
    const buf = await dict.buildTemplate({ context: CONTEXT, accounts, taxCodes, serviceTypes, refs });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.getWorksheet("Items");
    const categoryCol = DICT_COLUMNS.findIndex((c) => c.key === "category") + 1;
    const dv = ws.getCell(2, categoryCol).dataValidation;
    expect(dv.type).toBe("list");
    expect(dv.formulae[0]).toBe(`"${CATEGORIES.join(",")}"`);
    // Headers carry the "*" required marker exactly as the alias map expects.
    const headers = [];
    ws.getRow(1).eachCell((c, col) => (headers[col] = c.value));
    expect(headers[1]).toBe(DICT_COLUMNS[0].header);
  });

  it("error file keeps the Rejected shape and re-parses through the same importer", async () => {
    const buf = await dict.buildErrorFile(
      [{ row: 4, reasons: ["unknown category", "duplicate name"], raw: { label_fr: "Fret", category: "nope" } }],
      CONTEXT,
    );
    expect(await sheetNames(buf)).toEqual(["Rejected"]);
    // The "Sheet row" column carries the ORIGINAL template row so the fix maps
    // back to the line the user saw; __row is this file's own row (importer
    // semantics, unchanged).
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    expect(wb.getWorksheet("Rejected").getCell("A2").value).toBe(4);
    expect(wb.getWorksheet("Rejected").getCell("B2").value).toBe("unknown category · duplicate name");

    const parsed = await dict.parseUpload(buf); // no "Items" sheet → first sheet
    expect(parsed.sheet).toBe("Rejected");
    expect(parsed.rows[0].label_fr).toBe("Fret");
    expect(parsed.rows[0].category).toBe("nope");
    expect(parsed.rows[0].__row).toBe(2);
  });
});

describe("expense-rate template round-trip", () => {
  const ctxData = {
    context: CONTEXT,
    dictionaryItems: [
      { dictionary_item_id: "d-1", code: "OCEAN_FREIGHT", label_en: "Ocean freight", label_fr: "Fret maritime" },
    ],
    rateProviders: [{ rate_provider_id: "p-1", code: "MAERSK", name: "Maersk" }],
    containerTypes: [{ ref_id: "c-1", code: "40HC", name_en: "40' High Cube", name_fr: "40' HC" }],
  };

  it("parses back with IMPORT_COLUMNS keys (headers are prose, keys are the contract)", async () => {
    const buf = await rates.buildTemplate(ctxData);
    expect(await sheetNames(buf)).toEqual(["Rates", "Reference"]);
    const { sheet, rows } = await rates.parseUploaded(buf);
    expect(sheet).toBe("Rates");
    expect(rows).toEqual([]); // the template ships empty: rows arrive on re-upload

    // Simulate the user's upload: write rows through the SAME headers.
    const { buildWorkbook } = require("../../src/services/spreadsheet");
    const upload = await buildWorkbook({
      sheets: [
        {
          name: "Rates",
          columns: RATE_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width || 18 })),
          rows: [
            { dictionary_item: "Ocean freight", rate_provider: "MAERSK", container_type: "40HC", rate: 1250.5, currency: "xaf", effective_from: "2026-09-01" },
          ],
        },
      ],
      context: CONTEXT,
    });
    const parsed = await rates.parseUploaded(upload);
    expect(parsed.rows).toEqual([
      {
        dictionary_item: "Ocean freight",
        rate_provider: "MAERSK",
        container_type: "40HC",
        rate: 1250.5,
        currency: "xaf",
        effective_from: "2026-09-01",
      },
    ]);
  });

  it("shows the tenant's real values on a protected, visible Reference sheet", async () => {
    const buf = await rates.buildTemplate(ctxData);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ref = wb.getWorksheet("Reference");
    expect(ref.state).toBe("visible");
    expect(ref.sheetProtection).toBeTruthy();
    expect(ref.getCell("A3").value).toBe("OCEAN_FREIGHT");
    expect(ref.getCell("B3").value).toBe("Ocean freight");
  });
});

describe("the templates in French", () => {
  const load = async (buf) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    return wb;
  };
  const DICT = {
    context: CONTEXT,
    lang: "fr",
    accounts: [{ code: "6271", label_fr: "Services bancaires" }],
    taxCodes: [],
    serviceTypes: [{ key: "FREIGHT", service_type_id: "st-1", name_en: "Freight", name_fr: "Fret" }],
    refs: { SUBCATEGORY: [{ code: "THC", name_en: "Terminal handling", name_fr: "Manutention" }], UNIT: [{ code: "CONTAINER_20", name_en: "20' container" }], PROOF_SOURCE: [], PROVIDER_KIND: [] },
  };

  it("words every column, in both", () => {
    for (const c of [...DICT_COLUMNS, ...RATE_COLUMNS]) expect(c.fr?.header).toBeTruthy();
    for (const c of DICT_COLUMNS.filter((x) => x.enum)) expect(Object.keys(c.fr.words).sort()).toEqual([...c.enum].sort());
  });

  it("writes a dropdown Excel accepts: no comma in a word, 255 characters at most", () => {
    for (const c of DICT_COLUMNS.filter((x) => x.enum)) {
      const words = Object.values(c.fr.words);
      expect(words.filter((w) => w.includes(","))).toEqual([]);
      expect(words.join(",").length).toBeLessThanOrEqual(255);
      expect(new Set(words).size).toBe(words.length);
    }
  });

  it("the dictionary's: headers, dropdowns, sample and reference, and reads back as codes", async () => {
    const buf = await dict.buildTemplate(DICT);
    const wb = await load(buf);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Lignes", "Référence"]);
    const ws = wb.getWorksheet("Lignes");
    const at = (key) => DICT_COLUMNS.findIndex((c) => c.key === key) + 1;
    expect(ws.getRow(1).getCell(at("direction")).value).toBe("Nature *");
    expect(ws.getCell(3, at("direction")).dataValidation.formulae[0]).toBe('"Prestation,Dépense,Débours,Actif"');
    expect(ws.getCell(3, at("is_billable")).dataValidation.formulae[0]).toBe('"O,N"');
    expect(ws.getCell(2, at("receipt_requirement")).value).toBe("Toujours exigé");

    // The sample is skipped, as in English; once its description is changed, it is a row like any other.
    expect((await dict.parseUpload(buf)).sample_skipped).toBe(1);
    ws.getCell(2, at("description")).value = "Notre ligne";
    const parsed = await dict.parseUpload(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(parsed.sheet).toBe("Lignes");
    expect(parsed.rows[0]).toMatchObject({ category: "disbursement", direction: "DISBURSEMENT", applicability_mode: "ANY_OPERATIONS", receipt_requirement: "ALWAYS_REQUIRED", is_billable: "O" });
    const lookups = {
      accounts: new Set(["4731", "4011", "4111"]),
      refs: { SUBCATEGORY: ["THC"], UNIT: ["CONTAINER_20"], PROOF_SOURCE: ["PORT_TERMINAL"], PROVIDER_KIND: ["PORT_TERMINAL"] },
    };
    expect(rules.validateImportRow(parsed.rows[0], lookups)).toMatchObject({ valid: true, reasons: [], data: { is_billable: true, requires_justification: false } });
  });

  it("a template downloaded before a French word changed still reads", async () => {
    const wb = await load(await dict.buildTemplate(DICT));
    const ws = wb.getWorksheet("Lignes");
    const at = (key) => DICT_COLUMNS.findIndex((c) => c.key === key) + 1;
    ws.getCell(2, at("description")).value = "Notre ligne";
    for (const key of ["category", "direction"]) ws.getCell(2, at(key)).value = "Immobilisation";
    const { rows } = await dict.parseUpload(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(rows[0]).toMatchObject({ category: "asset", direction: "ASSET" });
    ws.getCell(2, at("direction")).value = "Chiffre d'affaires";
    const revenue = await dict.parseUpload(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(revenue.rows[0]).toMatchObject({ direction: "REVENUE" });
    ws.getCell(1, at("default_price")).value = "Prix par défaut";
    ws.getCell(2, at("default_price")).value = 250000;
    expect(Number((await dict.parseUpload(Buffer.from(await wb.xlsx.writeBuffer()))).rows[0].default_price)).toBe(250000);
  });

  it("the rejected rows come back in French words, a wrong one as it was typed, and read back as codes", async () => {
    const buf = await dict.buildErrorFile(
      [{ row: 4, reasons: ["La catégorie est obligatoire"], raw: { label_fr: "Fret", category: "nimporte", direction: "REVENUE" } }],
      CONTEXT,
      { lang: "fr" },
    );
    const ws = (await load(buf)).getWorksheet("Lignes rejetées");
    expect(ws.getRow(1).getCell(2).value).toBe("Motif du rejet");
    expect(ws.getCell("B2").value).toBe("La catégorie est obligatoire");
    expect((await dict.parseUpload(buf)).rows[0]).toMatchObject({ label_fr: "Fret", category: "nimporte", direction: "REVENUE" });
  });

  it("the expense rates': its own words, and the same keys once filled in", async () => {
    const buf = await rates.buildTemplate({
      context: CONTEXT,
      lang: "fr",
      dictionaryItems: [{ dictionary_item_id: "d-1", code: "OCEAN_FREIGHT", label_en: "Ocean freight", label_fr: "Fret maritime" }],
      rateProviders: [{ rate_provider_id: "p-1", code: "MAERSK", name: "Maersk" }],
      containerTypes: [],
    });
    const wb = await load(buf);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Tarifs", "Référence"]);
    expect(wb.getWorksheet("Référence").getCell("B3").value).toBe("Fret maritime");
    const ws = wb.getWorksheet("Tarifs");
    const cells = { dictionary_item: "Fret maritime", rate_provider: "Maersk", rate: 1250.5, currency: "XAF", effective_from: "01/09/2026" };
    for (const [key, value] of Object.entries(cells)) ws.getCell(2, RATE_COLUMNS.findIndex((c) => c.key === key) + 1).value = value;
    const parsed = await rates.parseUploaded(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(parsed.rows).toEqual([cells]);
  });

  it("carry no em dash or double dash", () => {
    const said = JSON.stringify([DICT_COLUMNS.map((c) => c.fr), RATE_COLUMNS.map((c) => c.fr), dict.WORDS.fr]);
    expect(said).not.toMatch(/\u2014|\u2013|--/);
  });
});
