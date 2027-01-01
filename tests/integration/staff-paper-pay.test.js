"use strict";

/**
 * Who opens a staff paper that states a pay (PEO-07; review of #1300).
 *
 * HR opens a paper from the person's own record, with the right Accept asks
 * for and none on the Library. The Library's rule holds there too: a signed
 * contract does not open for a reader whose role hides salaries. Here the real
 * controller is asked, on the real tables; only the grant and the bytes of the
 * file are made up.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise.
 */

const mockHides = { keys: [] };
jest.mock("../../src/shared/cache/identity-cache", () => ({
  ...jest.requireActual("../../src/shared/cache/identity-cache"),
  getMaskedFieldKeys: async () => mockHides.keys,
}));

const controller = require("../../src/modules/master/employees/employees.controller");
const library = require("../../src/modules/vault/document_vault/document_vault.repo");
const vault = require("../../src/modules/vault/document_vault/document_vault.service");
const preview = require("../../src/modules/vault/document_vault/document_vault.preview");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("a staff paper that states a pay", () => {
  let pool;
  let c;
  let person;
  const papers = {};
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  const ask = async (handler, { employeeId = person, documentId, as } = {}) => {
    const res = { setHeader: jest.fn(), send: jest.fn(), json: jest.fn() };
    let refused = null;
    await handler({
      user: { user_id: "00000000-0000-4000-8000-000000000001", employee_id: as || null },
      params: { id: employeeId, documentId }, query: {},
      tenantDb: (fn) => fn(c), identityDb: (fn) => fn(c),
    }, res, (e) => { refused = e; });
    return { refused, opened: res.send.mock.calls.length === 1, rows: res.json.mock.calls[0] && res.json.mock.calls[0][0].data };
  };

  const file = async (typeCode, { docType = "EMPLOYEE_DOCUMENT" } = {}) => {
    const { doc_id: vaultId } = await one(
      "INSERT INTO document_vault (doc_type, entity_ref, storage_path, status, original_name) VALUES ($1, $2, 'x/scan.pdf', 'VERIFIED', 'scan.pdf') RETURNING doc_id",
      [docType, `employee:${person}`],
    );
    const { document_id: documentId } = await one(
      `INSERT INTO employee_document (employee_id, document_type_id, vault_id, source, scan_status, verification_status)
       VALUES ($1, (SELECT document_type_id FROM party_document_type WHERE code = $2), $3, 'EMPLOYEE', 'SCANNED', 'PENDING') RETURNING document_id`,
      [person, typeCode, vaultId],
    );
    return { vaultId, documentId };
  };

  beforeAll(async () => {
    pool = new (require("pg").Pool)({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    person = (await one("INSERT INTO employee (full_name, status) VALUES ('Paper Trial', 'ACTIVE') RETURNING employee_id")).employee_id;
    papers.contract = await file("EMP_SIGNED_CONTRACT");
    papers.diploma = await file("EMP_DIPLOMA");
    papers.printed = await file("EMP_DIPLOMA", { docType: "EMPLOYMENT_CONTRACT" });
    jest.spyOn(preview, "previewDocument").mockResolvedValue({ kind: "pdf", buffer: Buffer.from("%PDF") });
    jest.spyOn(vault, "fetchBytes").mockImplementation(async (_c, id) => ({ doc: { doc_id: id, original_name: "scan.pdf" }, buffer: Buffer.from("%PDF") }));
    jest.spyOn(vault, "recordAccess").mockResolvedValue(undefined);
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    if (!c) return;
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  const doors = [["the preview", "paperPreview"], ["the download", "paperDownload"]];

  test.each(doors)("%s: salaries hidden, the contract is refused and the diploma opens", async (_name, door) => {
    mockHides.keys = ["employee.salary"];
    for (const paper of [papers.contract, papers.printed]) {
      const { refused, opened } = await ask(controller[door], { documentId: paper.documentId });
      expect(refused).toMatchObject({ code: "CONTRACT_PAY_HIDDEN", status: 403 });
      expect(opened).toBe(false);
    }
    expect(await ask(controller[door], { documentId: papers.diploma.documentId })).toMatchObject({ refused: null, opened: true });
  });

  test.each(doors)("%s: salaries seen, both open", async (_name, door) => {
    mockHides.keys = [];
    for (const paper of [papers.contract, papers.printed, papers.diploma]) {
      expect(await ask(controller[door], { documentId: paper.documentId })).toMatchObject({ refused: null, opened: true });
    }
  });

  test("their own contract is still theirs, from the record and from My HR", async () => {
    mockHides.keys = ["employee.salary"];
    for (const door of ["paperPreview", "myPaperPreview", "myPaperDownload"]) {
      expect(await ask(controller[door], { documentId: papers.contract.documentId, as: person })).toMatchObject({ refused: null, opened: true });
    }
  });

  test("the list says which one does not open, to that reader alone", async () => {
    const marked = async (as) => (await ask(controller.documents, { as })).rows.filter((r) => r.pay_hidden).map((r) => r.document_id).sort();
    mockHides.keys = ["employee.salary"];
    expect(await marked()).toEqual([papers.contract.documentId, papers.printed.documentId].sort());
    expect(await marked(person)).toEqual([]);
    mockHides.keys = [];
    expect(await marked()).toEqual([]);
  });

  test("the Library says the same of the same files", async () => {
    const reach = (payHidden) => ({ ceo: false, userId: null, employeeId: null, modules: ["MOD-02", "MOD-12"], admin: false, allMail: false, payHidden });
    for (const [paper, hidden] of [[papers.contract, false], [papers.printed, false], [papers.diploma, true]]) {
      expect(await library.isReadable(c, reach(true), paper.vaultId)).toBe(hidden);
      expect(await library.isReadable(c, reach(false), paper.vaultId)).toBe(true);
    }
  });
});
