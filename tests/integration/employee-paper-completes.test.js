"use strict";

/**
 * A scan an employee sends completes the paper HR had recorded without its file
 * (tenant test, 31/12/2026; PPL-31): one line, with the number and dates that
 * were there. Papers already listed twice become one line with Merge.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (search_path =
 * the tenant schema); self-skips otherwise, like every suite in this directory.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("one paper, one line", () => {
  let pool;
  let c;
  let employeeId;
  let typeId;
  const papers = require("../../src/modules/master/employees/employees.papers.service");
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const lines = async () => (await c.query(
    `SELECT document_number, issued_on::text AS issued_on, expires_on::text AS expires_on, physical_ref, vault_id, verification_status
       FROM employee_document WHERE employee_id = $1 AND is_active ORDER BY created_at`, [employeeId],
  )).rows;
  const file = async () => (await one(
    "INSERT INTO document_vault (doc_type, entity_ref, storage_path, status) VALUES ('EMPLOYEE_DOCUMENT', $1, 'x/scan.pdf', 'PENDING') RETURNING doc_id",
    [`employee:${employeeId}`],
  )).doc_id;
  const recorded = () => one(
    `INSERT INTO employee_document (employee_id, document_type_id, document_number, issued_on, expires_on, physical_ref, created_at)
     VALUES ($1, $2, 'CNI-118', '2021-05-02', '2031-05-01', 'Box A-12', '2026-12-01') RETURNING document_id`,
    [employeeId, typeId],
  );
  const scan = async (vaultId, status, expiresOn = null) => (await one(
    `INSERT INTO employee_document (employee_id, document_type_id, vault_id, source, scan_status, verification_status, expires_on)
     VALUES ($1, $2, $3, 'EMPLOYEE', 'SCANNED', $4, $5) RETURNING document_id`,
    [employeeId, typeId, vaultId, status, expiresOn],
  )).document_id;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    employeeId = (await one("INSERT INTO employee (full_name, status) VALUES ('Paper Trial', 'ACTIVE') RETURNING employee_id")).employee_id;
    typeId = (await one("SELECT document_type_id FROM party_document_type WHERE code = 'EMP_ID_CARD'")).document_type_id;
  });
  afterAll(async () => {
    if (!c) return;
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });
  beforeEach(() => c.query("UPDATE employee_document SET is_active = false WHERE employee_id = $1", [employeeId]));

  test("an accepted scan completes the paper that waited for its file", async () => {
    await recorded();
    const vaultId = await file();
    const sent = await scan(vaultId, "PENDING");
    const { to_check: [paper] } = await papers.papers(c, employeeId);
    expect(paper).toEqual(expect.objectContaining({ document_id: sent, completes: true, document_number: "CNI-118", expires_on: "2031-05-01" }));

    await papers.reviewDocument(c, { employeeId, documentId: sent, decision: "ACCEPT", fields: {} });
    expect(await lines()).toEqual([{
      document_number: "CNI-118", issued_on: "2021-05-02", expires_on: "2031-05-01", physical_ref: "Box A-12", vault_id: vaultId, verification_status: "VERIFIED",
    }]);
  });

  test("a paper already listed twice becomes one line", async () => {
    await recorded();
    const vaultId = await file();
    await scan(vaultId, "VERIFIED", "2031-05-01");
    expect((await papers.papers(c, employeeId)).doubles).toHaveLength(1);
    expect((await papers.mergeDoubles(c, { employeeId })).doubles).toEqual([]);
    expect(await lines()).toEqual([expect.objectContaining({ document_number: "CNI-118", vault_id: vaultId, verification_status: "VERIFIED" })]);
  });
});
