"use strict";
/**
 * Writes `employees-import.xlsx`: the file the Your People video imports (doc/manual/hr-people.md, Import
 * Employees). It is the product's own template, built from the TEST side of the filming copy exactly as
 * **Download Template** gives it, then filled the way a person would fill it: two people to add, one already on
 * file whose telephone changed, and one row with a mistake, so the page shows each outcome.
 *
 * Every person in it is invented. Run it on the filming copy only (it reads the TEST lists through the ground,
 * which refuses anything else): `node scripts/guide/samples/make-employees-import.js`.
 */
const path = require("node:path");
const ExcelJS = require("exceljs");
const ground = require("../../video/ground");
const importer = require("../../../src/modules/master/employees/employees.import.service");

const day = (iso) => new Date(`${iso}T00:00:00Z`);
const COMMON = { Nationality: "CM", "ID document type": "CNI", "Contract type": "CDI", "Salary currency": "XAF", "Working hours": "Mon-Fri, 08:00-17:00" };

const ROWS = [
  { ...COMMON, "Full name": "Olivier Nana", Civility: "MR", Gender: "MALE", "Date of birth": day("1996-03-22"), "Place of birth": "Bafang", "Father's name": "Luc Nana", "Mother's name": "Odette Kouam",
    "ID document number": "113 204 8871", "ID issued on": day("2024-05-14"), "ID issued at": "Douala", Residence: "Ndogbong, Rue 3.204", City: "Douala", "Mobile phone": "+237 675 48 20 16",
    "Job title": "Forklift Operator", Department: "Warehouse", "Start date": day("2027-01-11"), "Base salary": 190000, "Place of work": "Douala depot", "Payment method": "MOBILE_MONEY",
    "Mobile money operator": "MTN", "Mobile money number": "+237 675 48 20 16", "Mobile money holder": "Olivier Nana" },
  { ...COMMON, "Full name": "Sylvie Mbock", Civility: "MS", Gender: "FEMALE", "Date of birth": day("1992-09-08"), "Place of birth": "Edéa", "Father's name": "Pierre Mbock", "Mother's name": "Rose Ngo",
    "ID document number": "108 551 3092", "ID issued on": day("2022-10-03"), "ID issued at": "Edéa", Residence: "Deïdo, Rue 1.118", City: "Douala", "Mobile phone": "+237 699 21 57 84",
    "Job title": "Billing Assistant", Department: "Finance", "Start date": day("2027-01-04"), "Base salary": 230000, "Place of work": "Bonanjo office", "Payment method": "CASH" },
  // Already on file: the number of her matricule finds her, and only the telephone changes.
  { Matricule: "SLS-003-T", "Full name": "Mireille Atangana", "Mobile phone": "+237 690 15 62 70" },
  // A mistake: the thirty-first of a month with thirty days. The row is not loaded.
  { ...COMMON, "Full name": "Achille Etame", Civility: "MR", Gender: "MALE", "Date of birth": "31/11/1998", "Place of birth": "Nkongsamba", "Father's name": "Jean Etame", "Mother's name": "Berthe Ebelle",
    "ID document number": "115 660 4218", "ID issued on": day("2025-02-19"), "ID issued at": "Douala", Residence: "New Bell", City: "Douala", "Job title": "Driver's Mate", Department: "Fleet",
    "Start date": day("2027-01-11"), "Base salary": 150000, "Place of work": "Douala Port", "Payment method": "CASH" },
];

(async () => {
  ground.guard();
  const client = await ground.tenantClient(ground.SLUG, "sandbox");
  let buffer;
  let company;
  try {
    buffer = await importer.template(client, { departments: (await client.query("SELECT code, name FROM scope ORDER BY name")).rows });
    company = (await client.query("SELECT e.legal_name FROM employee p JOIN corporate_entity e ON e.entity_id = p.entity_id WHERE p.full_name = 'Mireille Atangana'")).rows[0];
  } finally {
    await client.end();
  }
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer.buffer || buffer);
  const sheet = book.getWorksheet("Employees");
  const bare = (v) => String((v && v.richText) ? v.richText.map((t) => t.text).join("") : v || "").replace(/\s*\*$/, "").trim();
  let headerRow = null;
  sheet.eachRow((row, n) => { if (!headerRow && row.values.some((v) => bare(v) === "Full name")) headerRow = n; });
  if (!headerRow) throw new Error("The template has no 'Full name' header.");
  const col = {};
  sheet.getRow(headerRow).eachCell((cell, n) => { col[bare(cell.value)] = n; });
  ROWS.forEach((data, i) => {
    const row = sheet.getRow(headerRow + 1 + i);
    // The sample row is overwritten, as a person deletes it: every cell of the line is cleared first.
    for (const n of Object.values(col)) { row.getCell(n).value = null; row.getCell(n).fill = undefined; row.getCell(n).font = undefined; }
    const filled = data.Matricule ? data : { ...data, "Employer entity": company.legal_name };
    for (const [header, value] of Object.entries(filled)) {
      if (!col[header]) throw new Error(`The template has no column '${header}'.`);
      row.getCell(col[header]).value = value;
    }
    row.commit();
  });
  const out = path.join(__dirname, "employees-import.xlsx");
  await book.xlsx.writeFile(out);
  process.stdout.write(`wrote ${out}\n`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
