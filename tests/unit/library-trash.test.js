"use strict";
/**
 * The Library Trash (DOC-14, DOC-15): a removed client or supplier document
 * keeps its file 30 days, Restore puts the record back, Delete for good refuses
 * a file another record still uses, and the purge counts what it kept.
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

  test("an entity document is not a kind the Trash takes", async () => {
    const c = fakeClient([]);
    expect(await trash.moveToTrash(c, { kind: "entity", partyId: "e-1", row: ROW })).toBeNull();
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

  test("a file another record still uses stays in the Trash and nothing is deleted from storage", async () => {
    const fk = Object.assign(new Error("fk"), { code: "23503" });
    const c = fakeClient([
      [/SELECT doc_id, storage_path/, { rows: [IN_TRASH] }],
      [/DELETE FROM document_vault/, fk],
    ]);
    await expect(trash.destroy(c, { id: "v-1" })).rejects.toMatchObject({ code: "STILL_IN_USE", status: 409 });
    expect(c.calls.map((x) => x.sql)).toContain("ROLLBACK");
    expect(storage.delete).not.toHaveBeenCalled();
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
    expect(params).toEqual(expect.arrayContaining([["MOD-03"]]));
  });
});
