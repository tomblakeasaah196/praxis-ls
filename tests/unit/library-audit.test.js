"use strict";
/**
 * The Library audit of 15/12/2026 (doc/LIBRARY_AUDIT_2026-12-15.md), the
 * server half. One test or more per finding fixed here; the screen half is in
 * client/src/features/vault/library-audit.test.tsx.
 */
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/services/storage.service", () => ({ delete: jest.fn(async () => {}) }));
jest.mock("../../src/modules/master/compliance/compliance.service", () => ({ sync: jest.fn(async () => {}) }));
jest.mock("../../src/modules/master/employees/employees.papers.service", () => ({ syncQuietly: jest.fn(async () => {}) }));

const fs = require("fs");
const path = require("path");
const library = require("../../src/modules/vault/document_vault/document_vault.library");
const trash = require("../../src/modules/vault/document_vault/document_vault.trash");
const repo = require("../../src/modules/vault/document_vault/document_vault.repo");
const service = require("../../src/modules/vault/document_vault/document_vault.service");
const papers = require("../../src/modules/master/employees/employees.papers.service");

const ROOT = path.join(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** A client that answers each query from the first matching [pattern, result] pair. */
function fakeClient(script) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params) => {
      calls.push({ sql, params });
      for (const [pattern, result] of script) {
        if (pattern.test(sql)) return typeof result === "function" ? result(sql, params) : result;
      }
      return { rows: [] };
    }),
  };
}

beforeEach(() => jest.clearAllMocks());

describe("X-02 / D1: Super Admin is a vault administrator", () => {
  test.each([
    ["migrations/tenant/15330_library_vault_administrator.sql"],
    ["migrations/seeds/909995_seed_vault_administrator.sql"],
  ])("%s gives Super Admin Library approve, and nothing else", (file) => {
    const sql = read(file).replace(/^\s*--.*$/gm, "");
    expect(sql).toMatch(/SET can_approve = true/);
    expect(sql).toMatch(/r\.code = 'SUPER_ADMIN'/);
    expect(sql).toMatch(/p\.module_key = 'MOD-64'/);
    expect(sql).not.toMatch(/can_(create|read|update|delete)\s*=/);
  });

  test("the papers' vault_id columns are indexed, since the Library now reads them per row", () => {
    const sql = read("migrations/tenant/15330_library_vault_administrator.sql");
    for (const t of ["client_document", "supplier_document", "entity_document", "employee_document"]) {
      expect(sql).toMatch(new RegExp(`CREATE INDEX IF NOT EXISTS \\w+ ON ${t}\\s*\\(vault_id\\)`));
    }
  });
});

describe("D-01 / D-02: a register's paper is named by its own type", () => {
  const type = library.columns().type_label;

  test.each([
    ["CLIENT_DOCUMENT", "client_document", "Client Kyc Scan"],
    ["SUPPLIER_DOCUMENT", "supplier_document", "Supplier Kyc Scan"],
    ["ENTITY_DOCUMENT", "entity_document", "Entity Document Scan"],
  ])("%s reads party_document_type through %s, the owner's label only as a fallback", (code, table) => {
    const arm = type.slice(type.indexOf(`WHEN dv.doc_type = '${code}'`));
    const body = arm.slice(0, arm.indexOf("WHEN dv.doc_type = '", 10));
    expect(body).toContain(`FROM ${table} x JOIN party_document_type pdt`);
    expect(body).toContain("x.vault_id = dv.doc_id");
    // In the Trash the paper's row is gone: the snapshot still names its type.
    expect(body).toContain("dv.trash_payload->'row'->>'document_type_id'");
  });

  test("a staff paper reads its type from employee_document, then the register's code, never 'Emp Cv'", () => {
    expect(type).toMatch(/WHEN dv\.doc_type LIKE 'EMP\\_%' OR dv\.doc_type = 'EMPLOYEE_DOCUMENT' THEN COALESCE\(/);
    expect(type).toContain("FROM employee_document x JOIN party_document_type pdt");
    expect(type).toContain("WHERE pdt.code = dv.doc_type");
    expect(type).toContain("regexp_replace(dv.doc_type, '^EMP_', '')");
  });
});

describe("a type of the company's own list has its French", () => {
  const fr = library.columns().type_label_fr;

  test("a file that stores the type's code as well, as every upload with a type does, still gets it", () => {
    expect(fr).toMatch(/ELSE \(SELECT dr\.name_fr FROM dictionary_ref dr WHERE dr\.ref_id = dv\.doc_type_ref_id\) END$/);
    expect(fr).not.toContain("'PAYMENT_PROOF'");
  });

  test("a type Praxis or a register names is left to the app", () => {
    for (const code of ["QUOTATION", "CLIENT_DOCUMENT", "EMPLOYEE_DOCUMENT", "CV"]) expect(fr.split(" THEN NULL ")[0]).toContain(`'${code}'`);
    expect(fr).toContain("dv.doc_type LIKE 'EMP\\_%'");
  });
});

describe("D-03 / D2: a staff paper is filed under HR", () => {
  test("the employee record's first owner is HR (MOD-12); Employees still reads it", () => {
    expect(library.recordOf("employee").owners).toEqual(["MOD-12", "MOD-02"]);
    const area = library.columns().area;
    expect(area).toContain("[1]");
    expect(library.areaOf("MOD-12")).toBe("hr");
  });
});

describe("T-01: an entity's or employee's paper in the Trash says where it came from", () => {
  test("the Trash's party reads the entity's legal name and the employee's name", async () => {
    const c = fakeClient([[/FROM document_vault dv/, { rows: [] }]]);
    await repo.libraryRows(c, ["v-1"]).catch(() => {});
    const sql = c.calls.map((x) => x.sql).find((s) => /FROM document_vault dv/.test(s));
    expect(sql).toContain("WHEN 'entity' THEN (SELECT x.legal_name FROM corporate_entity x");
    expect(sql).toContain("WHEN 'employee' THEN (SELECT x.full_name FROM staff_seen x");
    // A paper with no number keeps its title, as on its record.
    expect(sql).toContain("dv.trash_payload->'row'->>'title'");
  });
});

describe("X-03: each row says whether this reader may remove it", () => {
  const row = (remove_kind) => ({ doc_id: "v-1", remove_kind });

  test("the row's kind comes from the record that holds its file", async () => {
    const c = fakeClient([[/FROM document_vault dv/, { rows: [] }]]);
    await repo.libraryRows(c, ["v-1"]).catch(() => {});
    const sql = c.calls.map((x) => x.sql).find((s) => /FROM document_vault dv/.test(s));
    expect(sql).toMatch(/AS remove_kind/);
    expect(sql).toContain("FROM client_document x WHERE x.vault_id = dv.doc_id) THEN 'client'");
    expect(sql).toContain("FROM employee_document x WHERE x.vault_id = dv.doc_id AND x.is_active) THEN 'employee'");
  });

  test("Suppliers delete (the Accountant) removes supplier and entity papers, not a client's nor the Library's own", () => {
    const reach = { ceo: false, removable: { all: false, modules: ["MOD-04", "MOD-01"] } };
    expect(service.withRemovable(row("supplier"), reach).removable).toBe(true);
    expect(service.withRemovable(row("entity"), reach).removable).toBe(true);
    expect(service.withRemovable(row("client"), reach).removable).toBe(false);
    expect(service.withRemovable(row("library"), reach).removable).toBe(false);
  });

  test("Library delete removes anything; the CEO too", () => {
    expect(service.withRemovable(row("library"), { removable: { all: true, modules: [] } }).removable).toBe(true);
    expect(service.withRemovable(row("employee"), { ceo: true }).removable).toBe(true);
  });

  test("a reader with no delete anywhere is offered nothing", () => {
    expect(service.withRemovable(row("client"), { removable: { all: false, modules: [] } }).removable).toBe(false);
  });

  test("HR delete counts for staff papers (D6)", () => {
    expect(trash.kindsFor({ all: false, modules: ["MOD-12"] })).toEqual(["employee"]);
    expect(trash.REMOVE_MODULES).toEqual(["MOD-03", "MOD-04", "MOD-01", "MOD-09", "MOD-12"]);
  });
});

describe("S-01 / D6: a staff paper goes to the Trash and comes back", () => {
  const ROW = { document_id: "ed-1", employee_id: "e-1", vault_id: "v-9", is_active: true, title: "CV" };

  test("removed in the Library: its row is deactivated, never deleted, and HR readiness is read again", async () => {
    const c = fakeClient([
      [/FROM document_vault WHERE doc_id/, { rows: [{ doc_id: "v-9", status: "ACTIVE", trashed_at: null }] }],
      [/SELECT \* FROM employee_document WHERE vault_id = \$1 AND is_active/, { rows: [ROW] }],
      [/FROM app_user/, { rows: [{ user_id: "u-1" }] }],
      [/UPDATE document_vault/, { rows: [{ doc_id: "v-9" }] }],
    ]);
    const out = await trash.removeFromLibrary(c, { ids: ["v-9"], actor: { user_id: "u-1" }, allowed: async (kind) => kind === "employee" });
    expect(out.removed).toEqual([{ id: "v-9", kind: "employee" }]);
    expect(c.calls.some((x) => /UPDATE employee_document SET is_active = false/.test(x.sql))).toBe(true);
    expect(c.calls.some((x) => /DELETE FROM employee_document/.test(x.sql))).toBe(false);
    expect(papers.syncQuietly).toHaveBeenCalledWith(c, "e-1");
  });

  test("Restore reactivates the same row instead of inserting a copy", async () => {
    const c = fakeClient([
      [/FROM document_vault WHERE doc_id/, {
        rows: [{ doc_id: "v-9", trashed_at: new Date(), trash_payload: { kind: "employee", table: "employee_document", party_id: "e-1", row: ROW } }],
      }],
      [/SELECT 1 FROM employee WHERE/, { rows: [{ "?column?": 1 }] }],
      [/UPDATE employee_document SET is_active = true/, { rows: [ROW] }],
    ]);
    const out = await trash.restore(c, { id: "v-9", mayRemove: async (kind) => kind === "employee" });
    expect(out).toMatchObject({ restored: true, kind: "employee", party_id: "e-1", document_id: "ed-1" });
    expect(c.calls.some((x) => /INSERT INTO employee_document/.test(x.sql))).toBe(false);
  });

  test("Delete for good lets the evidence row keep its record, with no scan", async () => {
    const c = fakeClient([
      [/FROM document_vault WHERE doc_id/, {
        rows: [{ doc_id: "v-9", storage_path: "t/v-9.pdf", trashed_at: new Date(), trash_payload: { kind: "employee", row: ROW } }],
      }],
    ]);
    const out = await trash.destroy(c, { id: "v-9" });
    expect(out).toEqual({ deleted: true, id: "v-9" });
    const order = c.calls.map((x) => x.sql);
    const detach = order.findIndex((s) => /UPDATE employee_document SET vault_id = NULL WHERE vault_id = \$1 AND NOT is_active/.test(s));
    const del = order.findIndex((s) => /DELETE FROM document_vault/.test(s));
    expect(detach).toBeGreaterThan(-1);
    expect(detach).toBeLessThan(del);
  });

  test("removed on the employee's record: archived there, and its file goes to the Trash", async () => {
    jest.resetModules();
    jest.doMock("../../src/modules/master/employees/employees.repo", () => ({
      getDocument: jest.fn(async () => ROW),
      archiveDocument: jest.fn(async () => ({ ...ROW, is_active: false })),
    }));
    const moveToTrash = jest.fn(async () => ({ doc_id: "v-9" }));
    jest.doMock("../../src/modules/vault/document_vault/document_vault.trash", () => ({
      ...jest.requireActual("../../src/modules/vault/document_vault/document_vault.trash"), moveToTrash,
    }));
    const employees = require("../../src/modules/master/employees/employees.service");
    const c = { query: jest.fn(async () => ({ rows: [] })) };
    await employees.removeDocument(c, { id: "e-1", documentId: "ed-1", actor: { user_id: "u-1" } });
    expect(moveToTrash).toHaveBeenCalledWith(c, { kind: "employee", partyId: "e-1", row: ROW, actor: { user_id: "u-1" } });
  });

  test("a paper-only staff document has no file, so nothing goes to the Trash", async () => {
    jest.resetModules();
    jest.doMock("../../src/modules/master/employees/employees.repo", () => ({
      getDocument: jest.fn(async () => ({ ...ROW, vault_id: null })),
      archiveDocument: jest.fn(async () => ({ ...ROW, vault_id: null, is_active: false })),
    }));
    const moveToTrash = jest.fn();
    jest.doMock("../../src/modules/vault/document_vault/document_vault.trash", () => ({
      ...jest.requireActual("../../src/modules/vault/document_vault/document_vault.trash"), moveToTrash,
    }));
    const employees = require("../../src/modules/master/employees/employees.service");
    await employees.removeDocument({ query: jest.fn(async () => ({ rows: [] })) }, { id: "e-1", documentId: "ed-1" });
    expect(moveToTrash).not.toHaveBeenCalled();
  });
});

describe("D-08: a type opened out from its code reads in Title Case", () => {
  // initcap() capitalised every word, so an operations file's bill of lading read "Bill Of Lading".
  test("small words stay lower, the first word does not", () => {
    expect(library.titled("bill of lading")).toBe("Bill of Lading");
    expect(library.titled("proof of address and identity")).toBe("Proof of Address and Identity");
    expect(library.titled("a note")).toBe("A Note");
  });
  test("the SQL arm lowers the same words after initcap", () => {
    const sql = library.titledSql("x");
    expect(sql).toContain("initcap(x)");
    expect(sql).toContain("' Of ', ' of '");
    expect(sql).toContain("' And ', ' and '");
  });
});
