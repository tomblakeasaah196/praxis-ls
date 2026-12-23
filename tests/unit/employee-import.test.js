/**
 * Employee bulk import: the template contract and the matching/diff engine.
 *
 * What these pin, in the words of the request that started it: the file has
 * the rules on sheet one and the columns on sheet two; a row for somebody
 * already on file changes ONLY the details that differ ("a CNPS number only");
 * and nothing is written before a preview has shown it.
 *
 * No DB. buildPlan is pure, and the template is built and parsed in memory.
 */
"use strict";

const ExcelJS = require("exceljs");
const importer = require("../../src/modules/master/employees/employees.import");
const {
  buildPlan, applyDecisions, normaliseCell, parseDateCell, parseNumberCell, foldName, COLUMN,
} = require("../../src/modules/master/employees/employees.import.rules");
const { IMPORT_COLUMNS, RULES } = require("../../src/modules/master/employees/employees.import.columns");
const { neutralContext, parseUpload } = require("../../src/services/spreadsheet");
const { normaliseBankBlock } = require("../../src/modules/master/employees/employees.rules");

const ENTITY = { entity_id: "11111111-1111-4111-8111-111111111111", code: "SLAS", legal_name: "SMART LOGISTICS AND SERVICES LTD" };
const OPS = { scope_id: "22222222-2222-4222-8222-222222222222", code: "OPS", name: "Operations" };
const LOOKUPS = { entities: [ENTITY], departments: [OPS] };

const luc = {
  employee_id: "aaaaaaaa-0000-4000-8000-000000000002",
  staff_no: "SLAS-002",
  full_name: "TCHEUGOUE NANA Luc Marcel",
  job_title: "Finance Controller",
  entity_id: ENTITY.entity_id,
  cnps_number: "111",
  base_salary: "450000",
  date_of_birth: new Date(Date.UTC(1985, 6, 3)),
  bank_block: { bank_name: "Afriland First Bank", account_number: "10005 1" },
  licence: null,
  annual_leave_balance: 4,
};
const joel = { employee_id: "aaaaaaaa-0000-4000-8000-000000000003", staff_no: "SLAS-003", full_name: "Joel Efala", entity_id: ENTITY.entity_id, bank_block: {}, annual_leave_balance: 0 };
const EXISTING = [luc, joel];

const plan = (rows, existing = EXISTING) => buildPlan({ rows: rows.map((r, i) => ({ __row: i + 2, ...r })), existing, lookups: LOOKUPS });

describe("template", () => {
  it("opens on the Rules sheet, then the Employees sheet", async () => {
    const buf = await importer.buildTemplate({ context: neutralContext(), entities: [ENTITY], departments: [OPS] });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Rules", "Employees", "Reference"]);
  });

  it("lists every column in the Rules dictionary, so the two cannot drift", async () => {
    const buf = await importer.buildTemplate({});
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const text = [];
    wb.getWorksheet("Rules").eachRow((row) => row.eachCell((c) => text.push(String(c.value))));
    for (const c of IMPORT_COLUMNS) expect(text).toContain(c.header);
  });

  it("round-trips: its sample row parses back by column key with typed values", async () => {
    const buf = await importer.buildTemplate({});
    const { rows, unknownHeaders } = await importer.parseUploaded(buf);
    expect(unknownHeaders).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0].__row).toBe(2);
    expect(rows[0].full_name).toBe(COLUMN.get("full_name").example);
    expect(rows[0].base_salary).toBe(250000);
    expect(String(rows[0].date_of_birth).slice(0, 10)).toBe("1988-03-14");
  });

  it("the sample row is recognised and never loaded", async () => {
    const buf = await importer.buildTemplate({});
    const { rows } = await importer.parseUploaded(buf);
    const p = buildPlan({ rows, existing: [], lookups: LOOKUPS });
    expect(p.rows[0].action).toBe("skip");
  });

  it("does not let the generic parser read the Rules sheet as data", async () => {
    const buf = await importer.buildTemplate({});
    const rows = await parseUpload({ buffer: buf });
    expect(rows[0]).toHaveProperty(`${COLUMN.get("full_name").header} *`);
  });

  it("carries no em dash in what HR reads", () => {
    const copy = JSON.stringify([RULES, IMPORT_COLUMNS.map((c) => [c.header, c.help, c.example])]);
    expect(copy).not.toMatch(/—|--/);
  });
});

describe("cells", () => {
  it("reads dates day first, and refuses what it cannot read for certain", () => {
    expect(parseDateCell("03/07/1990")).toBe("1990-07-03");
    expect(parseDateCell("3.7.1990")).toBe("1990-07-03");
    expect(parseDateCell("1990-07-03T00:00:00.000Z")).toBe("1990-07-03");
    expect(parseDateCell("31/02/1990")).toBeNull();
    expect(parseDateCell("03/07/90")).toBeNull();
  });

  it("reads amounts the way people type them", () => {
    expect(parseNumberCell("250 000")).toBe(250000);
    expect(parseNumberCell("250,000")).toBe(250000);
    expect(parseNumberCell("250000 FCFA")).toBe(250000);
    expect(parseNumberCell("12,5")).toBe(12.5);
    expect(parseNumberCell("abc")).toBeNull();
  });

  it("accepts French spellings for a list value", () => {
    expect(normaliseCell(COLUMN.get("civility"), "Madame").value).toBe("MRS");
    expect(normaliseCell(COLUMN.get("payment_method"), "Virement").value).toBe("BANK_TRANSFER");
    expect(normaliseCell(COLUMN.get("is_driver"), "Oui").value).toBe(true);
    expect(normaliseCell(COLUMN.get("gender"), "X").error).toMatch(/not one of/);
  });

  it("drops Excel's text apostrophe", () => {
    expect(normaliseCell(COLUMN.get("cnps_number"), "'0012345").value).toBe("0012345");
  });
});

describe("the first day decides whether a new person is Active", () => {
  const warnings = (over) => plan([{ full_name: "NEW Person", entity_id: "SLAS", ...over }]).rows[0].warnings.join(" | ");
  it("says a start date to come, or none at all, loads the person as Pending", () => {
    expect(warnings({ hired_on: "04/01/2099" })).toMatch(/Pending until the start date, 04\/01\/2099/);
    expect(warnings({})).toMatch(/Pending, with no pay, leave or attendance, until a Start date/);
    expect(warnings({ hired_on: "04/01/2024" })).not.toMatch(/Pending/);
  });
});

describe("who is who", () => {
  it("folds names so word order, case and accents do not split one person in two", () => {
    expect(foldName("TCHEUGOUE NANA Luc Marcel")).toBe(foldName("Luc Marcel Tchéugoué Nana"));
  });

  it("matches by Matricule first", () => {
    const p = plan([{ staff_no: "slas-002", cnps_number: "999" }]);
    expect(p.rows[0]).toMatchObject({ action: "update", employee_id: luc.employee_id });
  });

  it("falls back to the folded name when there is no Matricule", () => {
    const p = plan([{ full_name: "Luc Marcel Tcheugoue Nana", cnps_number: "999" }]);
    expect(p.rows[0]).toMatchObject({ action: "update", employee_id: luc.employee_id });
  });

  it("never guesses between two people with the same name", () => {
    const twin = { ...joel, employee_id: "aaaaaaaa-0000-4000-8000-000000000009", staff_no: "SLAS-009" };
    const p = plan([{ full_name: "Joel Efala", cnps_number: "1" }], [luc, joel, twin]);
    expect(p.rows[0].action).toBe("review");
    expect(p.rows[0].candidates).toHaveLength(2);
  });

  it("holds a Matricule nobody has on a name somebody does, rather than duplicating them", () => {
    const p = plan([{ staff_no: "SLAS-020", full_name: "Joel Efala" }]);
    expect(p.rows[0].action).toBe("review");
  });

  it("creates a row that matches nobody", () => {
    const p = plan([{ full_name: "Nouvelle Personne", job_title: "Clerk" }]);
    expect(p.rows[0].action).toBe("create");
    expect(p.rows[0].warnings.join(" ")).toMatch(/not contract-ready/);
  });

  it("flags the same person twice in one file", () => {
    const p = plan([{ staff_no: "SLAS-002", cnps_number: "1" }, { full_name: "Luc Marcel TCHEUGOUE NANA", cnps_number: "2" }]);
    expect(p.rows.map((r) => r.action)).toEqual(["blocked", "blocked"]);
  });

  it("applies a reviewer's pick", () => {
    const twin = { ...joel, employee_id: "aaaaaaaa-0000-4000-8000-000000000009", staff_no: "SLAS-009" };
    const rows = [{ __row: 2, full_name: "Joel Efala", cnps_number: "77" }];
    const picked = applyDecisions({ rows, existing: [luc, joel, twin], lookups: LOOKUPS }, { 2: twin.employee_id });
    expect(picked.rows[0]).toMatchObject({ action: "update", employee_id: twin.employee_id });
    const fresh = applyDecisions({ rows, existing: [luc, joel, twin], lookups: LOOKUPS }, { 2: "new" });
    expect(fresh.rows[0].action).toBe("create");
  });
});

describe("the same person under another name, or on two rows", () => {
  const ada = { ...joel, employee_id: "aaaaaaaa-0000-4000-8000-000000000004", staff_no: "SLAS-004", full_name: "ATANGANA Ada Rose", id_document_number: "112 233 445", cnps_number: "555" };

  it("asks who it is when the ID card or CNPS number is already on file (PEO-17)", () => {
    const p = plan([{ full_name: "ATANGANA Ada", id_document_number: "112233445", cnps_number: "5-5-5" }], [luc, ada]);
    expect(p.rows[0]).toMatchObject({ action: "review", candidates: [expect.objectContaining({ employee_id: ada.employee_id })] });
    expect(p.rows[0].warnings.join(" ")).toMatch(/Same ID card number and CNPS number as ATANGANA Ada Rose, already on file/);
    // Never the number itself: the preview is read by people who may not see it.
    expect(p.rows[0].warnings.join(" ")).not.toMatch(/112233445/);
    // The reviewer may still say it is somebody else.
    const rows = [{ __row: 2, full_name: "ATANGANA Ada", id_document_number: "112233445" }];
    expect(applyDecisions({ rows, existing: [luc, ada], lookups: LOOKUPS }, { 2: "new" }).rows[0].action).toBe("create");
  });

  it("stops one new person on two rows, one with a Matricule and one without (PEO-20)", () => {
    const p = plan([{ staff_no: "SLAS-050", full_name: "NEW Person" }, { full_name: "Person New" }]);
    expect(p.rows.map((r) => r.action)).toEqual(["blocked", "blocked"]);
    expect(p.rows[0].errors.join(" ")).toMatch(/rows 2, 3/);
    // Two people who share a name, each with a Matricule, are two people.
    expect(plan([{ staff_no: "SLAS-050", full_name: "NEW Person" }, { staff_no: "SLAS-051", full_name: "NEW Person" }]).rows.map((r) => r.action)).toEqual(["create", "create"]);
  });

  it("warns when two rows carry the same card, without stopping them", () => {
    const p = plan([{ full_name: "ONE Person", id_document_number: "9" }, { full_name: "TWO People", id_document_number: "9" }]);
    expect(p.rows.map((r) => r.action)).toEqual(["create", "create"]);
    expect(p.rows[1].warnings.join(" ")).toMatch(/Rows 2, 3 carry the same ID card number/);
  });

  it("says when the row is about somebody who has left (PEO-22)", () => {
    const p = plan([{ staff_no: "SLAS-004", cnps_number: "556" }], [luc, { ...ada, status: "TERMINATED", terminated_on: "2026-11-30" }]);
    expect(p.rows[0].action).toBe("update");
    expect(p.rows[0].warnings.join(" ")).toMatch(/left on 30\/11\/2026.*does not bring them back/);
  });
});

describe("what an update changes", () => {
  it("changes only the field that differs: a CNPS number only", () => {
    const p = plan([{ staff_no: "SLAS-002", full_name: "TCHEUGOUE NANA Luc Marcel", cnps_number: "222", base_salary: 450000, job_title: "Finance Controller" }]);
    expect(p.rows[0].changes).toEqual([{ key: "cnps_number", column: "CNPS number", before: "111", after: "222" }]);
  });

  it("treats a blank cell as no change, never as erase", () => {
    const p = plan([{ staff_no: "SLAS-002", cnps_number: "" }]);
    expect(p.rows[0].action).toBe("unchanged");
  });

  it("erases only on #CLEAR", () => {
    const p = plan([{ staff_no: "SLAS-002", cnps_number: "#CLEAR" }]);
    expect(p.rows[0].changes).toEqual([{ key: "cnps_number", column: "CNPS number", before: "111", after: null }]);
  });

  it("compares a recorded date with a typed one, not their spellings", () => {
    const p = plan([{ staff_no: "SLAS-002", date_of_birth: "03/07/1985" }]);
    expect(p.rows[0].action).toBe("unchanged");
  });

  it("updates one bank detail and shows it day first and plainly", () => {
    const p = plan([{ staff_no: "SLAS-002", bank_name: "Afriland First Bank", account_number: "10005 2" }]);
    expect(p.rows[0].changes.map((c) => c.key)).toEqual(["account_number"]);
  });

  it("refuses a driver without a licence", () => {
    const p = plan([{ staff_no: "SLAS-003", is_driver: "YES" }]);
    expect(p.rows[0].action).toBe("blocked");
    expect(p.rows[0].errors.join(" ")).toMatch(/A driver needs/);
  });

  it("resolves a department, and keeps an unknown one as text with a warning", () => {
    expect(plan([{ staff_no: "SLAS-003", scope_id: "operations" }]).rows[0].changes[0].after).toBe("Operations");
    const p = plan([{ staff_no: "SLAS-003", scope_id: "Yard" }]);
    expect(p.rows[0].warnings.join(" ")).toMatch(/not set up in Praxis/);
  });

  it("links a manager who is a new row of the same file", () => {
    const p = plan([{ full_name: "Boss New", job_title: "Head" }, { full_name: "Report New", reports_to: "Boss New" }]);
    expect(p.rows[1].refs.reports_to).toEqual({ row: 2, label: "Boss New" });
  });
});

describe("bank block", () => {
  it("keeps the mobile money keys the import writes", () => {
    expect(normaliseBankBlock({ mobile_money_operator: "MTN", mobile_money_number: "677", other: "x" }))
      .toEqual({ mobile_money_operator: "MTN", mobile_money_number: "677" });
  });
});
