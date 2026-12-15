"use strict";
/**
 * Writes `clients-import.xlsx`: the file the Master Data video imports (doc/manual/master-data-parties.md,
 * Import Clients or Suppliers). It is the product's own template, downloaded from the TEST side of the filming
 * copy exactly as **Download Template** gives it, then filled the way a person would fill it: three new
 * companies, one already on file (it only fills what the record leaves empty), and one row with a mistake, so
 * **What Happens** shows each outcome.
 *
 * Every company and person in it is invented. Run it on the filming copy only (it reads the TEST lists through
 * the ground, which refuses anything else): `node scripts/guide/samples/make-clients-import.js`.
 */
const path = require("node:path");
const ExcelJS = require("exceljs");
const ground = require("../../video/ground");
const importer = require("../../../src/modules/master/_shared/party.import.service");

const ROWS = [
  { "Legal name": "Kribi Agro Export SARL", "Trading name": "Kribi Agro", "Corporate entity": "SBX", Country: "CM", RCCM: "RC/KRI/2016/B/0045", Industry: "Cocoa and coffee export",
    NIU: "M0524KAE0011", Phone: "+237 233 46 11 20", Email: "export@kribi-agro.example", City: "Kribi",
    "Contact name": "Estelle Bilong", "Contact job title": "Directrice export", "Contact email": "e.bilong@kribi-agro.example",
    Currency: "XAF", "Payment terms (days)": 30 },
  { "Legal name": "Edéa Matériaux de Construction SA", "Trading name": "EMC", "Corporate entity": "SBX", Country: "CM", RCCM: "RC/EDE/2009/B/0118", Industry: "Building materials",
    NIU: "M0318EMC0042", Phone: "+237 233 46 52 10", Email: "achats@emc-edea.example", City: "Edéa",
    "Contact name": "Rodrigue Mvondo", "Contact job title": "Acheteur", Currency: "XAF", "Payment terms (days)": 45 },
  { "Legal name": "Garoua Textiles SARL", "Corporate entity": "SBX", Country: "CM", RCCM: "RC/GAR/2012/B/0230", Industry: "Textiles", NIU: "M0921GTX0007",
    Phone: "+237 222 27 30 15", Email: "contact@garoua-textiles.example", City: "Garoua", Currency: "XAF", "Payment terms (days)": 30 },
  // Already on file: the import only fills what the record leaves empty, and changes nothing recorded.
  { "Legal name": "Société Anonyme des Brasseries du Cameroun", Country: "CM", NIU: "M0100CL0001", Website: "www.brasseries-cm.example" },
  // A mistake: a phone number where the email goes. The row is not loaded.
  { "Legal name": "Bafoussam Café Torréfaction SARL", "Corporate entity": "SBX", Country: "CM", NIU: "M0622BCT0019", Phone: "+237 233 44 18 02",
    Email: "+237 233 44 18 02", City: "Bafoussam" },
];

(async () => {
  ground.guard();
  const client = await ground.tenantClient(ground.SLUG, "sandbox");
  let buffer;
  try {
    buffer = await importer.template(client, "client");
  } finally {
    await client.end();
  }
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  const sheet = book.getWorksheet("Clients");
  // The header row is the one that names "Legal name"; the template's muted sample row follows it.
  // A required column is headed "Legal name *".
  const bare = (v) => String((v && v.richText) ? v.richText.map((t) => t.text).join("") : v || "").replace(/\s*\*$/, "").trim();
  let headerRow = null;
  sheet.eachRow((row, n) => { if (!headerRow && row.values.some((v) => bare(v) === "Legal name")) headerRow = n; });
  if (!headerRow) throw new Error("The template has no 'Legal name' header.");
  const col = {};
  sheet.getRow(headerRow).eachCell((cell, n) => { col[bare(cell.value)] = n; });
  ROWS.forEach((data, i) => {
    const row = sheet.getRow(headerRow + 1 + i);
    // The sample row is overwritten, as a person deletes it: every cell of the line is cleared first.
    for (const n of Object.values(col)) { row.getCell(n).value = null; row.getCell(n).fill = undefined; row.getCell(n).font = undefined; }
    for (const [header, value] of Object.entries(data)) {
      if (!col[header]) throw new Error(`The template has no column '${header}'.`);
      row.getCell(col[header]).value = value;
    }
    row.commit();
  });
  const out = path.join(__dirname, "clients-import.xlsx");
  await book.xlsx.writeFile(out);
  process.stdout.write(`wrote ${out}\n`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
