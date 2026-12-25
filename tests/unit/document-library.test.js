"use strict";

/**
 * The Documents library's names and the reader rule's shape, without a
 * database (the integration test, document-library-access.test.js, runs the
 * rule against the real schema).
 */

jest.mock("../../src/shared/cache/identity-cache", () => ({ getGrants: jest.fn(), getMaskedFieldKeys: jest.fn(async () => []) }));

const identityCache = require("../../src/shared/cache/identity-cache");
const library = require("../../src/modules/vault/document_vault/document_vault.library");
const { shapeLibraryRow } = require("../../src/modules/vault/document_vault/document_vault.service");
const { disposition } = require("../../src/modules/vault/document_vault/document_vault.controller");

describe("a library row's name", () => {
  const base = { doc_id: "d1", storage_path: "vault/x/file.pdf", content_hash: "h", category: "business" };

  it("is the record's type, number and party when it has them", () => {
    const row = shapeLibraryRow({ ...base, type_label: "Final Invoice", number: "FAC-2026-0142", party: "Dangote Cement", area: "finance" });
    expect(row.name).toBe("Final Invoice FAC-2026-0142 · Dangote Cement");
    expect(row.belongs_to).toBe("Dangote Cement");
    expect(row.area_label).toBe("Finance");
    expect(row.download_name).toBe("Final Invoice FAC-2026-0142 · Dangote Cement.pdf");
    expect(row).not.toHaveProperty("storage_path");
    expect(row).not.toHaveProperty("content_hash");
  });

  it("is the typed title for an upload with no record, and the stored extension, not .pdf", () => {
    const row = shapeLibraryRow({ ...base, storage_path: "vault/x/scan.png", type_label: "Document", file_name: "Insurance certificate 2026" });
    expect(row.name).toBe("Insurance certificate 2026");
    expect(row.extension).toBe("png");
    expect(row.download_name).toBe("Insurance certificate 2026.png");
  });

  it("is the attachment's file name on the Mail tab, and belongs to the mail's subject", () => {
    const row = shapeLibraryRow({ ...base, category: "mail", type_label: "Mail Attachment", file_name: "BL-42", mail_subject: "BL for shipment 42" });
    expect(row.name).toBe("BL-42");
    expect(row.belongs_to).toBe("BL for shipment 42");
  });

  it("never carries a quote, slash or newline into the file name", () => {
    const row = shapeLibraryRow({ ...base, type_label: "Quotation", number: "DEV/0042", party: 'Acme "Ltd"\r\nX' });
    expect(row.download_name).not.toMatch(/["/\r\n]/);
  });
});

describe("the download header", () => {
  it("gives an ASCII name and the real one", () => {
    expect(disposition("Payslip Nov 2026 · Gaëlle Ndi.pdf")).toBe(
      "inline; filename=\"Payslip Nov 2026 Gaelle Ndi.pdf\"; filename*=UTF-8''Payslip%20Nov%202026%20%C2%B7%20Ga%C3%ABlle%20Ndi.pdf",
    );
  });
});

describe("what a reader reaches", () => {
  beforeEach(() => identityCache.getGrants.mockReset());

  it("is everything for the CEO but a certified conversation somebody else asked for, without asking grants", async () => {
    expect(await library.reachFor({}, { user_id: "u", is_ceo: true })).toMatchObject({ ceo: true });
    expect(identityCache.getGrants).not.toHaveBeenCalled();
    const params = [];
    const sql = library.readable({ ceo: true, userId: "ceo-1" }, params);
    expect(sql).toBe("(NOT (r.p = ANY(ARRAY['comms_certificate']::text[])) OR dv.uploaded_by = $1::uuid)");
    expect(params).toEqual(["ceo-1"]);
  });

  it("is the modules read, and vault administration only with MOD-64 edit", async () => {
    identityCache.getGrants.mockImplementation(async (_c, { module }) =>
      module === "MOD-51" ? [{ can_read: true }] : module === "MOD-64" ? [{ can_read: true, can_update: false }] : [],
    );
    const reach = await library.reachFor({}, { user_id: "u", employee_id: "e", role_ids: ["r"] });
    expect(reach).toMatchObject({ ceo: false, userId: "u", employeeId: "e", admin: false });
    expect(reach.modules).toContain("MOD-51");
  });

  // DOC-06 (Configure review 09/12/2026): every role held MOD-64 edit, so edit
  // made everyone a vault administrator. Edit uploads; approve administers;
  // full (the level holding delete) also reads every mail attachment.
  it("makes a vault administrator of MOD-64 approve, never of edit", async () => {
    identityCache.getGrants.mockImplementation(async (_c, { module }) =>
      module === "MOD-64" ? [{ can_read: true, can_create: true, can_update: true, can_approve: false, can_delete: false }] : [],
    );
    expect(await library.reachFor({}, { user_id: "u", role_ids: ["r"] })).toMatchObject({ admin: false, allMail: false });
    identityCache.getGrants.mockImplementation(async (_c, { module }) =>
      module === "MOD-64" ? [{ can_read: true, can_update: true, can_approve: true, can_delete: false }] : [],
    );
    expect(await library.reachFor({}, { user_id: "u", role_ids: ["r"] })).toMatchObject({ admin: true, allMail: false });
  });

  it("reads every mail attachment only with MOD-64 full", async () => {
    identityCache.getGrants.mockImplementation(async (_c, { module }) =>
      module === "MOD-64" ? [{ can_read: true, can_update: true, can_approve: true, can_delete: true }] : [],
    );
    expect(await library.reachFor({}, { user_id: "u", role_ids: ["r"] })).toMatchObject({ admin: true, allMail: true });
    const params = [];
    const sql = library.readable({ ceo: false, userId: "u", employeeId: null, modules: [], admin: true, allMail: true }, params);
    expect(params).toContain(true);
    expect(sql).toMatch(/= 'mail' THEN \(\$\d+::boolean OR /);
  });

  it("never lists a picture from inside an email", () => {
    const { category } = library.columns();
    expect(category).toContain("MAIL_INLINE_IMAGE");
    expect(category).toMatch(/ea\.disposition = 'inline'.*THEN 'other'/s);
  });

  it("is nobody's for no user, and only one's own without grants", () => {
    expect(library.ownOnly(null)).toEqual({ ceo: false, userId: null, employeeId: null, modules: [], admin: false, allMail: false });
    expect(library.ownOnly({ user_id: "u", employee_id: "e" })).toMatchObject({ userId: "u", employeeId: "e", modules: [], admin: false });
  });

  it("binds the reader's values as parameters, never into the SQL", () => {
    const params = [];
    const sql = library.readable({ ceo: false, userId: "u'1", employeeId: "e1", modules: ["MOD-51"], admin: true }, params);
    expect(sql).not.toContain("u'1");
    expect(params).toEqual(expect.arrayContaining(["u'1", "e1", ["MOD-51"], true]));
  });

  it("puts every document in one of the fixed areas", () => {
    expect(library.AREAS.map((a) => a.key)).toEqual(expect.arrayContaining(["finance", "sales", "operations", "procurement", "hr", "company"]));
  });
});
