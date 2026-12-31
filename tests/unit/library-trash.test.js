"use strict";
/**
 * The Library Trash (DOC-14, DOC-15): a removed client or supplier document
 * keeps its file 30 days, Restore puts the record back, Delete for good keeps
 * a file another record still uses (hidden for good, bytes kept), and the
 * purge counts what it kept.
 *
 * Remove from the Library (owner answers of 10/12/2026): any document, several
 * at once, each on its own; a client's or supplier's file takes its record.
 */
jest.mock("../../src/shared/events/emit", () => ({ audit: jest.fn(async () => {}) }));
jest.mock("../../src/services/storage.service", () => ({ delete: jest.fn(async () => {}) }));
jest.mock("../../src/modules/master/compliance/compliance.service", () => ({ sync: jest.fn(async () => {}) }));

const trash = require("../../src/modules/vault/document_vault/document_vault.trash");
const storage = require("../../src/services/storage.service");
const compliance = require("../../src/modules/master/compliance/compliance.service");
const { audit } = require("../../src/shared/events/emit");

/** A client that answers each query from the first matching [pattern, result] pair. */
function fakeClient(script) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params) => {
      calls.push({ sql, params });
      for (const [pattern, result] of script) {
        if (pattern.test(sql)) {
          if (result instanceof Error) throw result;
          return typeof result === "function" ? result(sql, params) : result;
        }
      }
      return { rows: [] };
    }),
  };
}

const ROW = { document_id: "d-1", client_id: "c-1", vault_id: "v-1", document_number: "RC-123" };
const IN_TRASH = {
  doc_id: "v-1",
  storage_path: "tenant/docs/v-1.pdf",
  entity_ref: "client_document:d-1",
  trashed_at: new Date("2026-12-01T10:00:00Z"),
  trash_payload: { kind: "client", table: "client_document", party_id: "c-1", row: ROW },
};

beforeEach(() => jest.clearAllMocks());

describe("moveToTrash", () => {
  test("stamps the vault row with who, when and a snapshot of the record", async () => {
    const c = fakeClient([
      [/FROM app_user/, { rows: [{ user_id: "u-1" }] }],
      [/UPDATE document_vault/, { rows: [{ doc_id: "v-1" }] }],
    ]);
    await trash.moveToTrash(c, { kind: "client", partyId: "c-1", row: ROW, actor: { user_id: "u-1" } });
    const upd = c.calls.find((x) => /UPDATE document_vault/.test(x.sql));
    expect(upd.sql).toContain("trashed_at = now()");
    expect(upd.sql).toContain("trashed_at IS NULL");
    expect(upd.params[0]).toBe("v-1");
    expect(upd.params[1]).toBe("u-1");
    expect(JSON.parse(upd.params[2])).toEqual({ kind: "client", table: "client_document", party_id: "c-1", row: ROW });
  });

  test("a paper-only record has no file and nothing goes to the Trash", async () => {
    const c = fakeClient([]);
    expect(await trash.moveToTrash(c, { kind: "client", partyId: "c-1", row: { ...ROW, vault_id: null } })).toBeNull();
    expect(c.query).not.toHaveBeenCalled();
  });

  test("a corporate entity's document goes to the Trash too (audit E-01)", async () => {
    const c = fakeClient([
      [/FROM app_user/, { rows: [] }],
      [/UPDATE document_vault/, { rows: [{ doc_id: "v-9" }] }],
    ]);
    const row = { document_id: "d-9", entity_id: "e-1", vault_id: "v-9" };
    expect(await trash.moveToTrash(c, { kind: "entity", partyId: "e-1", row })).toEqual({ doc_id: "v-9" });
    const upd = c.calls.find((x) => /UPDATE document_vault/.test(x.sql));
    expect(JSON.parse(upd.params[2])).toEqual({ kind: "entity", table: "entity_document", party_id: "e-1", row });
    expect(trash.removeModuleOf("entity")).toBe("MOD-01");
  });

  test("an entity has no compliance run, so nothing is re-read after one moves", async () => {
    await trash.recheckCompliance({}, "entity", "e-1");
    expect(compliance.sync).not.toHaveBeenCalled();
  });

  test("a kind the Trash does not know takes nothing", async () => {
    const c = fakeClient([]);
    expect(await trash.moveToTrash(c, { kind: "no_such_kind", partyId: "t-1", row: ROW })).toBeNull();
    expect(c.query).not.toHaveBeenCalled();
  });
});

describe("restore", () => {
  test("puts the record back as it was, clears the Trash and reads compliance again", async () => {
    const c = fakeClient([
      [/SELECT doc_id, storage_path/, { rows: [IN_TRASH] }],
      [/FROM client_master/, { rows: [{ "?column?": 1 }] }],
      [/INSERT INTO client_document/, { rows: [ROW] }],
    ]);
    const out = await trash.restore(c, { id: "v-1", actor: { user_id: "u-1" }, mayRemove: async (k) => k === "client" });
    expect(out).toMatchObject({ restored: true, kind: "client", party_id: "c-1", document_id: "d-1" });
    const ins = c.calls.find((x) => /INSERT INTO client_document/.test(x.sql));
    expect(ins.sql).toContain("jsonb_populate_record(NULL::client_document");
    expect(JSON.parse(ins.params[0])).toEqual(ROW);
    expect(c.calls.some((x) => /SET trashed_at = NULL/.test(x.sql))).toBe(true);
    expect(c.calls.map((x) => x.sql)).toContain("COMMIT");
    expect(audit).toHaveBeenCalledWith(c, expect.objectContaining({ action: "client_document.restored", moduleKey: "MOD-03" }));
    expect(compliance.sync).toHaveBeenCalledWith(c, { kind: "client", partyId: "c-1" });
  });

  test("refuses someone who may not remove that kind of document", async () => {
    const c = fakeClient([[/SELECT doc_id, storage_path/, { rows: [IN_TRASH] }]]);
    await expect(trash.restore(c, { id: "v-1", mayRemove: async () => false })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(c.calls.some((x) => /INSERT/.test(x.sql))).toBe(false);
  });

  test("says so when the client it came from has been deleted since", async () => {
    const c = fakeClient([
      [/SELECT doc_id, storage_path/, { rows: [IN_TRASH] }],
      [/FROM client_master/, { rows: [] }],
    ]);
    await expect(trash.restore(c, { id: "v-1", mayRemove: async () => true })).rejects.toMatchObject({ code: "PARTY_GONE" });
  });

  test("a document that is not in the Trash is refused", async () => {
    const c = fakeClient([[/SELECT doc_id, storage_path/, { rows: [{ ...IN_TRASH, trashed_at: null }] }]]);
    await expect(trash.restore(c, { id: "v-1", mayRemove: async () => true })).rejects.toMatchObject({ code: "NOT_IN_TRASH" });
  });

  test("a record already back rolls back and says so", async () => {
    const dup = Object.assign(new Error("dup"), { code: "23505" });
    const c = fakeClient([
      [/SELECT doc_id, storage_path/, { rows: [IN_TRASH] }],
      [/FROM client_master/, { rows: [{}] }],
      [/INSERT INTO client_document/, dup],
    ]);
    await expect(trash.restore(c, { id: "v-1", mayRemove: async () => true })).rejects.toMatchObject({ code: "ALREADY_RESTORED" });
    expect(c.calls.map((x) => x.sql)).toContain("ROLLBACK");
  });
});

describe("destroy (Delete for good)", () => {
  test("deletes the vault row, then the stored file", async () => {
    const c = fakeClient([[/SELECT doc_id, storage_path/, { rows: [IN_TRASH] }]]);
    expect(await trash.destroy(c, { id: "v-1", actor: { user_id: "u-1" } })).toEqual({ deleted: true, id: "v-1" });
    expect(c.calls.some((x) => /DELETE FROM document_vault/.test(x.sql))).toBe(true);
    expect(audit).toHaveBeenCalledWith(c, expect.objectContaining({ action: "document_vault.deleted_for_good", moduleKey: "MOD-64" }));
    expect(storage.delete).toHaveBeenCalledWith("tenant/docs/v-1.pdf");
  });

  test("a file an email still carries keeps its row and bytes, and leaves the Trash and the Library for good", async () => {
    const fk = Object.assign(new Error("fk"), { code: "23503" });
    const c = fakeClient([
      [/SELECT doc_id, storage_path/, { rows: [IN_TRASH] }],
      [/DELETE FROM document_vault/, fk],
    ]);
    await expect(trash.destroy(c, { id: "v-1" })).resolves.toEqual({ deleted: true, kept: true, id: "v-1" });
    expect(c.calls.map((x) => x.sql)).toContain("ROLLBACK");
    const mark = c.calls.find((x) => /deleted_for_good_at/.test(x.sql));
    expect(mark.sql).toMatch(/UPDATE document_vault/);
    expect(storage.delete).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(c, expect.objectContaining({ action: "document_vault.deleted_for_good", metadata: expect.any(Object) }));
  });

  test("a file already deleted for good and kept for its email is not found again", async () => {
    const kept = { ...IN_TRASH, trash_payload: { ...IN_TRASH.trash_payload, deleted_for_good_at: "2026-12-10T00:00:00Z" } };
    const c = fakeClient([[/SELECT doc_id, storage_path/, { rows: [kept] }]]);
    await expect(trash.destroy(c, { id: "v-1" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(trash.restore(c, { id: "v-1", mayRemove: async () => true })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("purgeExpired (the daily job)", () => {
  test("asks for files 30 days in the Trash and counts deleted, kept and failed", async () => {
    const fk = Object.assign(new Error("fk"), { code: "23503" });
    let deletes = 0;
    const c = fakeClient([
      [/WHERE trashed_at IS NOT NULL AND trashed_at </, { rows: [{ doc_id: "a" }, { doc_id: "b" }, { doc_id: "c" }] }],
      [/SELECT doc_id, storage_path/, (sql, [id]) => ({ rows: [{ ...IN_TRASH, doc_id: id }] })],
      [/DELETE FROM document_vault/, () => {
        deletes += 1;
        if (deletes === 2) throw fk;
        if (deletes === 3) throw new Error("disk");
        return { rows: [] };
      }],
    ]);
    const out = await trash.purgeExpired(c, { now: new Date("2026-12-31T00:00:00Z") });
    expect(out).toEqual({ deleted: 1, kept: 1, failed: 1 });
    const pick = c.calls[0];
    expect(pick.params.slice(0, 2)).toEqual(["2026-12-31T00:00:00.000Z", 30]);
    // A file already kept for its email is never picked again.
    expect(pick.sql).toContain("(trash_payload->>'deleted_for_good_at') IS NULL");
  });
});

describe("the Library list", () => {
  const repo = require("../../src/modules/vault/document_vault/document_vault.repo");

  /** The query that pages the list, after the transaction and jit setup. */
  const pageQuery = (c) => c.query.mock.calls.find((x) => /trashed_at IS (NOT )?NULL/.test(x[0])) || ["", []];

  test("the ordinary list never shows what is in the Trash", async () => {
    const c = { query: jest.fn(async () => ({ rows: [] })) };
    await repo.libraryPage(c, { ceo: true, modules: [] }, { tab: "documents" }).catch(() => {});
    expect(pageQuery(c)[0]).toContain("dv.trashed_at IS NULL");
  });

  test("the Trash shows only what the reader may remove, newest first", async () => {
    const c = { query: jest.fn(async () => ({ rows: [] })) };
    const reach = { ceo: false, modules: ["MOD-03"], removable: { all: false, modules: ["MOD-03"] } };
    await repo.libraryPage(c, reach, { tab: "documents", trash: "1" }).catch(() => {});
    const [sql, params] = pageQuery(c);
    expect(sql).toContain("dv.trashed_at IS NOT NULL");
    expect(sql).toMatch(/ORDER BY[\s\S]*dv\.trashed_at DESC/);
    // By the kind it was removed as: Clients delete puts back client papers (Library audit D6).
    expect(sql).toContain("(dv.trash_payload->>'kind') = ANY(");
    expect(params).toEqual(expect.arrayContaining([["client"]]));
    // What was deleted for good but kept for an email is not in the Trash either.
    expect(sql).toContain("(dv.trash_payload->>'deleted_for_good_at') IS NULL");
  });

  test("archived files are found with the Archived status, and the Trash shows archived files that were removed", async () => {
    const plain = { query: jest.fn(async () => ({ rows: [] })) };
    await repo.libraryPage(plain, { ceo: true, modules: [] }, { tab: "documents" }).catch(() => {});
    expect(pageQuery(plain)[0]).toContain("dv.status <> 'ARCHIVED'");

    const asked = { query: jest.fn(async () => ({ rows: [] })) };
    await repo.libraryPage(asked, { ceo: true, modules: [] }, { tab: "documents", status: "archived" }).catch(() => {});
    expect(pageQuery(asked)[0]).not.toContain("dv.status <> 'ARCHIVED'");
    expect(pageQuery(asked)[1]).toEqual(expect.arrayContaining(["ARCHIVED"]));

    const bin = { query: jest.fn(async () => ({ rows: [] })) };
    await repo.libraryPage(bin, { ceo: true, modules: [], removable: { all: true, modules: [] } }, { tab: "documents", trash: "1" }).catch(() => {});
    expect(pageQuery(bin)[0]).not.toContain("dv.status <> 'ARCHIVED'");
  });
});

describe("removeFromLibrary (Remove, several at once)", () => {
  const vaultRow = (id, status = "VERIFIED") => ({ rows: [{ doc_id: id, status, trashed_at: null }] });

  test("a file of no client or supplier leaves the Library alone, its status kept for Restore", async () => {
    const c = fakeClient([
      [/SELECT doc_id, status, trashed_at, entity_ref, .* FROM document_vault/, vaultRow("v-9", "ARCHIVED")],
      [/FROM app_user/, { rows: [{ user_id: "u-1" }] }],
    ]);
    const allowed = jest.fn(async () => true);
    const out = await trash.removeFromLibrary(c, { ids: ["v-9"], actor: { user_id: "u-1" }, allowed });
    expect(out).toEqual({ removed: [{ id: "v-9", kind: "library" }], refused: [] });
    expect(allowed).toHaveBeenCalledWith("library", "v-9");
    const upd = c.calls.find((x) => /UPDATE document_vault/.test(x.sql));
    expect(JSON.parse(upd.params[2])).toEqual({ kind: "library", status: "ARCHIVED" });
    expect(c.calls.some((x) => /DELETE FROM/.test(x.sql))).toBe(false);
    expect(audit).toHaveBeenCalledWith(c, expect.objectContaining({ action: "document_vault.trashed" }));
  });

  test("a client's file takes its record with it, as on the 360, and compliance is read again", async () => {
    const c = fakeClient([
      [/SELECT doc_id, status, trashed_at, entity_ref, .* FROM document_vault/, vaultRow("v-1")],
      [/FROM client_document WHERE vault_id/, { rows: [ROW] }],
      [/UPDATE document_vault/, { rows: [{ doc_id: "v-1" }] }],
    ]);
    const out = await trash.removeFromLibrary(c, { ids: ["v-1"], allowed: async (kind) => kind === "client" });
    expect(out.removed).toEqual([{ id: "v-1", kind: "client" }]);
    const del = c.calls.find((x) => /DELETE FROM client_document/.test(x.sql));
    expect(del.params).toEqual(["d-1"]);
    expect(audit).toHaveBeenCalledWith(c, expect.objectContaining({ action: "client_document.trashed" }));
    expect(compliance.sync).toHaveBeenCalledWith(c, { kind: "client", partyId: "c-1" });
  });

  test("each document goes on its own: a refusal or a document already in the Trash does not stop the rest", async () => {
    const c = fakeClient([
      [/SELECT doc_id, status, trashed_at, entity_ref, .* FROM document_vault/, (sql, [id]) =>
        id === "gone" ? { rows: [] } : id === "binned" ? { rows: [{ doc_id: id, status: "VERIFIED", trashed_at: new Date() }] } : vaultRow(id)],
    ]);
    const allowed = async (_kind, id) => id !== "theirs";
    const out = await trash.removeFromLibrary(c, { ids: ["mine", "theirs", "gone", "binned", "mine"], allowed });
    expect(out.removed).toEqual([{ id: "mine", kind: "library" }]);
    expect(out.refused.map((r) => [r.id, r.code])).toEqual([
      ["theirs", "FORBIDDEN"],
      ["gone", "NOT_FOUND"],
      ["binned", "ALREADY_IN_TRASH"],
    ]);
    // One transaction per document that went, none for those refused.
    expect(c.calls.filter((x) => x.sql === "BEGIN")).toHaveLength(1);
  });

  test("a certified conversation is never removed: it is what a reprint and the public check compare with", async () => {
    const c = fakeClient([
      [/SELECT doc_id, status, trashed_at, entity_ref, .* FROM document_vault/, { rows: [{ doc_id: "v-7", status: "VERIFIED", trashed_at: null, entity_ref: "comms_certificate:k-1" }] }],
    ]);
    const allowed = jest.fn(async () => true);
    const out = await trash.removeFromLibrary(c, { ids: ["v-7"], actor: { user_id: "u-1" }, allowed });
    expect(out.removed).toEqual([]);
    expect(out.refused).toEqual([expect.objectContaining({ id: "v-7", code: "KEPT_AS_EVIDENCE" })]);
    expect(allowed).not.toHaveBeenCalled();
    expect(c.calls.some((x) => /UPDATE document_vault/.test(x.sql))).toBe(false);
  });

  test("at most 100 documents at once", async () => {
    const c = fakeClient([[/SELECT doc_id, status, trashed_at, entity_ref, .* FROM document_vault/, (sql, [id]) => vaultRow(id)]]);
    const ids = Array.from({ length: 130 }, (_, i) => `v-${i}`);
    const out = await trash.removeFromLibrary(c, { ids, allowed: async () => true });
    expect(out.removed).toHaveLength(trash.REMOVE_MAX);
  });
});

describe("restore, for a file removed from the Library alone", () => {
  const inBin = { ...IN_TRASH, trash_payload: { kind: "library", status: "VERIFIED" } };

  test("comes back to the Library without touching any record", async () => {
    const c = fakeClient([[/SELECT doc_id, storage_path/, { rows: [inBin] }]]);
    const mayRemove = jest.fn(async () => true);
    await expect(trash.restore(c, { id: "v-1", mayRemove })).resolves.toEqual({ restored: true, id: "v-1", kind: "library" });
    expect(mayRemove).toHaveBeenCalledWith("library", "v-1");
    expect(c.calls.some((x) => /SET trashed_at = NULL/.test(x.sql))).toBe(true);
    expect(c.calls.some((x) => /INSERT/.test(x.sql))).toBe(false);
  });

  test("refuses someone who may not remove it", async () => {
    const c = fakeClient([[/SELECT doc_id, storage_path/, { rows: [inBin] }]]);
    await expect(trash.restore(c, { id: "v-1", mayRemove: async () => false })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("legal records, for the Remove confirm", () => {
  const { legalRecord } = require("../../src/modules/vault/document_vault/document_vault.library");

  test("reads the record a file belongs to and its type", () => {
    expect(legalRecord({ ref_prefix: "final_invoice" })).toBe("accounting");
    expect(legalRecord({ doc_type: "SUPPLIER_INVOICE" })).toBe("accounting");
    expect(legalRecord({ doc_type: "PAYSLIP" })).toBe("payroll");
    expect(legalRecord({ ref_prefix: "hr_contract" })).toBe("employment");
    expect(legalRecord({ doc_type: "QUOTATION", signed: true })).toBe("signed");
    expect(legalRecord({ doc_type: "QUOTATION", signed: false })).toBeNull();
    expect(legalRecord({ doc_type: "CLIENT_DOCUMENT" })).toBeNull();
  });
});

describe("the retired Archive route (DELETE /documents/:id), kept until its sunset", () => {
  const controller = require("../../src/modules/vault/document_vault/document_vault.controller");
  const routes = require("../../src/modules/vault/document_vault/document_vault.routes");

  /** A CEO's request: grants short-circuit, so only the Trash code runs. */
  const reqFor = (c, id) => ({
    params: { id },
    user: { user_id: "u-1", is_ceo: true },
    identityDb: async (fn) => fn({ query: jest.fn() }),
    tenantDb: async (fn) => fn(c),
  });
  const run = (handler, req) =>
    new Promise((resolve, reject) => {
      const res = { json: (body) => resolve(body) };
      handler(req, res, (err) => (err ? reject(err) : resolve(undefined)));
    });

  test("is still served, deprecated, with Remove as its replacement", () => {
    const layer = routes.router.stack.find((l) => l.route && l.route.path === "/:id" && l.route.methods.delete);
    expect(layer).toBeTruthy();
    expect(layer.route.stack.map((s) => s.name)).toContain("deprecationHeaders");
  });

  test("does what Remove does for that one document: it goes to the Trash", async () => {
    const c = fakeClient([[/SELECT doc_id, status, trashed_at, entity_ref, .* FROM document_vault/, { rows: [{ doc_id: "v-5", status: "VERIFIED", trashed_at: null }] }]]);
    const body = await run(controller.removeOne, reqFor(c, "v-5"));
    expect(body).toEqual({ data: { removed: true, id: "v-5", kind: "library" } });
    expect(c.calls.some((x) => /SET trashed_at = now\(\)/.test(x.sql))).toBe(true);
    expect(c.calls.some((x) => /status = 'ARCHIVED'/.test(x.sql))).toBe(false);
  });

  test("a refusal answers as an error, as Archive did", async () => {
    const c = fakeClient([[/SELECT doc_id, status, trashed_at, entity_ref, .* FROM document_vault/, { rows: [] }]]);
    await expect(run(controller.removeOne, reqFor(c, "nope"))).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });
});
