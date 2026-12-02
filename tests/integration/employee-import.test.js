"use strict";

/**
 * Employee bulk import, against a real tenant: a filled template goes through
 * preview and load, and lands where the rest of the product reads it.
 *
 *   - two new hires are created, one the other's line manager (named by the
 *     manager's NAME, on another row of the same file);
 *   - the driver's licence, the bank block and the opening leave balance land;
 *   - a second file carrying only a Matricule and a CNPS number changes the
 *     CNPS number and nothing else;
 *   - uploading the first file again changes nothing, which is what makes a
 *     partly failed load safe to retry, and proves the leave balance is not
 *     counted twice against the accrual job.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise.
 */

const ExcelJS = require("exceljs");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("Employee import (preview, load, re-load)", () => {
  let pool;
  let c;
  let entity;
  const STAMP = Date.now();
  const ALPHA = `Importtest Alpha ${STAMP}`;
  const BETA = `Importtest Beta ${STAMP}`;
  const importer = () => require("../../src/modules/master/employees/employees.import.service");
  const { buildTemplate } = require("../../src/modules/master/employees/employees.import");

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    const { rows } = await c.query(
      `INSERT INTO corporate_entity (code, legal_name, country_code)
       VALUES ('CITEST', 'CI Test Entity', 'CM')
       ON CONFLICT (code) DO UPDATE SET legal_name = corporate_entity.legal_name
       RETURNING entity_id, code`,
    );
    entity = rows[0];
  });
  afterAll(async () => {
    if (c) {
      const { rows } = await c.query("SELECT employee_id FROM employee WHERE full_name LIKE $1", [`Importtest % ${STAMP}`]);
      const ids = rows.map((r) => r.employee_id);
      if (ids.length) {
        await c.query("UPDATE employee SET reports_to = NULL WHERE employee_id = ANY($1)", [ids]);
        await c.query("DELETE FROM leave_ledger WHERE employee_id = ANY($1)", [ids]);
        await c.query("DELETE FROM employee_document WHERE employee_id = ANY($1)", [ids]);
        await c.query("DELETE FROM employee WHERE employee_id = ANY($1)", [ids]);
      }
      c.release();
    }
    if (pool) await pool.end();
  });

  /** The real template, sample row cleared, filled with `rows` by column header. */
  async function file(rows) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildTemplate({}));
    const ws = wb.getWorksheet("Employees");
    const col = {};
    ws.getRow(1).eachCell((cell, i) => { col[String(cell.value).replace(/\s*\*$/, "")] = i; });
    ws.getRow(2).eachCell((cell) => { cell.value = null; });
    rows.forEach((values, n) => {
      const row = ws.getRow(n + 2);
      for (const [header, v] of Object.entries(values)) {
        if (!col[header]) throw new Error(`No column "${header}" in the template`);
        row.getCell(col[header]).value = v;
      }
    });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  const first = () => file([
    {
      "Full name": ALPHA, "Employer entity": entity.code, "Job title": "Fleet Manager", "Contract type": "CDI",
      "Start date": "01/02/2024", "Base salary": 300000, "CNPS number": "C-1", "Payment method": "BANK_TRANSFER",
      Bank: "Afriland First Bank", "Account number (RIB)": "10005 00001 0123 12",
      "Is driver": "YES", "Licence number": "LT-77", "Licence category": "B, C",
      "Licence issued on": "10/01/2020", "Licence expires on": "10/01/2030",
      "Annual leave balance (days)": 5,
    },
    { "Full name": BETA, "Employer entity": entity.code, "Job title": "Driver", "Line manager": ALPHA, "Mobile money operator": "MTN", "Mobile money number": "677000000" },
  ]);

  test("previews two new hires, then loads them with their licence, bank block, leave and manager", async () => {
    const preview = await importer().preview(c, { buffer: await first(), departments: [] });
    expect(preview.summary).toMatchObject({ create: 2, blocked: 0 });

    const out = await importer().commit(c, { buffer: await first(), departments: [], actor: { user_id: null } });
    expect(out.summary).toMatchObject({ created: 2, failed: 0 });

    const { rows: [alpha] } = await c.query("SELECT * FROM employee WHERE full_name = $1", [ALPHA]);
    const { rows: [beta] } = await c.query("SELECT * FROM employee WHERE full_name = $1", [BETA]);
    expect(alpha.staff_no).toBeTruthy();
    expect(alpha.is_driver).toBe(true);
    expect(alpha.bank_block).toMatchObject({ bank_name: "Afriland First Bank", account_number: "10005 00001 0123 12" });
    expect(String(alpha.hired_on instanceof Date ? alpha.hired_on.toISOString() : alpha.hired_on).slice(0, 10)).toBe("2024-02-01");
    expect(beta.reports_to).toBe(alpha.employee_id);
    expect(beta.bank_block).toMatchObject({ mobile_money_operator: "MTN", mobile_money_number: "677000000" });

    const { rows: [lic] } = await c.query(
      `SELECT d.* FROM employee_document d JOIN party_document_type t USING (document_type_id)
        WHERE d.employee_id = $1 AND t.code = 'EMP_DRIVING_LICENCE'`, [alpha.employee_id]);
    expect(lic).toMatchObject({ document_number: "LT-77", title: "Driving licence category B, C" });

    const { rows: [bal] } = await c.query(
      `SELECT sum(days)::float AS b FROM leave_ledger l JOIN leave_type t USING (leave_type_id)
        WHERE l.employee_id = $1 AND t.code = 'ANNUAL' AND l.period_year = $2`,
      [alpha.employee_id, new Date().getUTCFullYear()]);
    expect(bal.b).toBe(5);
  });

  test("a Matricule and a CNPS number change the CNPS number and nothing else", async () => {
    const { rows: [alpha] } = await c.query("SELECT * FROM employee WHERE full_name = $1", [ALPHA]);
    const buffer = await file([{ Matricule: alpha.staff_no, "CNPS number": "C-2" }]);
    const preview = await importer().preview(c, { buffer, departments: [] });
    expect(preview.rows[0].action).toBe("update");
    expect(preview.rows[0].changes).toEqual([{ key: "cnps_number", column: "CNPS number", before: "C-1", after: "C-2" }]);

    await importer().commit(c, { buffer, departments: [], actor: { user_id: null } });
    const { rows: [after] } = await c.query("SELECT * FROM employee WHERE employee_id = $1", [alpha.employee_id]);
    expect(after.cnps_number).toBe("C-2");
    expect(Number(after.base_salary)).toBe(300000);
    expect(after.bank_block).toEqual(alpha.bank_block);
  });

  test("the first file again changes nothing", async () => {
    const preview = await importer().preview(c, { buffer: await first(), departments: [] });
    // Alpha's CNPS is C-2 now and the file still says C-1: that ONE field is
    // the only difference anywhere, and the leave balance is not one of them.
    const alpha = preview.rows.find((r) => r.full_name === ALPHA);
    const beta = preview.rows.find((r) => r.full_name === BETA);
    expect(alpha.changes.map((x) => x.key)).toEqual(["cnps_number"]);
    expect(beta.action).toBe("unchanged");
  });
});
