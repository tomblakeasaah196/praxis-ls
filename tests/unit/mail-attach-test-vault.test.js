"use strict";

/**
 * Attaching a vaulted document to a draft, in LIVE and in TEST (tracker row
 * DOC-12, 10/12/2026).
 *
 * A payslip emailed in TEST was rendered and vaulted in the TEST schema, then
 * looked up in the LIVE vault (mail is identity data, pinned to LIVE), so the
 * composer said "document not found" and the email went with nothing attached.
 *
 *   LIVE   unchanged: the same vault_id is referenced, nothing is copied, and
 *          the TEST schema is never read.
 *   TEST   an id the LIVE vault holds (a file received by mail) takes the LIVE
 *          path; an id only TEST holds is read there, under the vault's own
 *          access rule, and staged on the draft as an upload would be.
 *   Never nested: the TEST read finishes before the identity call starts,
 *          because the two share one connection.
 *
 * The real-schema half is in
 * tests/integration/test-schema-requests-and-attachments.test.js.
 */

jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({
  get: jest.fn(),
  readerReach: jest.fn(async () => ({ ceo: false, modules: ["MOD-21"] })),
  assertDocumentReach: jest.fn(),
  assertDocumentAccess: jest.fn(),
  fetchBytes: jest.fn(),
  createDocument: jest.fn(async () => ({ doc_id: "copy-1" })),
}));
jest.mock("../../src/modules/mail/mail/outbox.repo", () => ({
  getDraft: jest.fn(async (_c, _u, id) => ({ email_draft_id: id })),
  addAttachment: jest.fn(async (_c, row) => ({ email_attachment_id: "att-1", ...row })),
}));
jest.mock("../../src/modules/mail/mail/outbox.service", () => ({
  assertRoomFor: jest.fn(async () => ({ total_bytes: 10, offer_secure_link: false })),
  ATTACH_MAX_BYTES: 25 * 1024 * 1024,
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => undefined),
  audit: jest.fn(async () => undefined),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));

const vault = require("../../src/modules/vault/document_vault/document_vault.service");
const outboxRepo = require("../../src/modules/mail/mail/outbox.repo");
const attachments = require("../../src/modules/mail/mail/attachment.service");

const PDF = Buffer.from("%PDF-1.4\n%%EOF\n", "latin1");
const actor = { user_id: "user-1", role_ids: ["role-1"] };
const body = { email_draft_id: "draft-1", vault_id: "doc-1", filename: "PS-2026-11.pdf" };

/** The two pinned callers, recording which schema each step ran on and refusing nesting. */
function harness(env) {
  const log = [];
  let depth = 0;
  const pinned = (name) => async (fn) => {
    if (depth) throw new Error(`nested ${name} call`);
    depth += 1;
    log.push(name);
    try { return await fn({ schema: name }); } finally { depth -= 1; }
  };
  return { log, req: { env, tenantDb: pinned("tenant"), identityDb: pinned("identity"), body, user: actor, tenant: { slug: "trial" } } };
}

async function attach(req) {
  const controller = require("../../src/modules/mail/mail/mail.controller");
  let out;
  let failed;
  const res = { status: () => res, json: (x) => { out = x; return res; } };
  await controller.attachFromVault(req, res, (err) => { failed = err; });
  if (failed) throw failed;
  return out && out.data;
}

beforeEach(() => {
  jest.clearAllMocks();
  vault.assertDocumentAccess.mockResolvedValue({ doc_id: "doc-1", size_bytes: PDF.length, content_type: "application/pdf" });
  vault.fetchBytes.mockResolvedValue({ buffer: PDF });
});

describe("LIVE: nothing changes", () => {
  test("the same vault_id is referenced, nothing copied, TEST never read", async () => {
    const { req, log } = harness("live");
    const row = await attach(req);
    expect(log).toEqual(["identity"]);
    expect(vault.assertDocumentAccess).toHaveBeenCalledWith({ schema: "identity" }, { schema: "identity" }, "doc-1", actor, "view");
    expect(row.vault_id).toBe("doc-1");
    expect(vault.createDocument).not.toHaveBeenCalled();
    expect(vault.fetchBytes).not.toHaveBeenCalled();
  });
});

describe("TEST", () => {
  test("an id the LIVE vault holds takes the LIVE path", async () => {
    vault.get.mockResolvedValueOnce({ doc_id: "doc-1" });
    const { req, log } = harness("sandbox");
    const row = await attach(req);
    expect(log).toEqual(["identity", "identity"]);
    expect(row.vault_id).toBe("doc-1");
    expect(vault.createDocument).not.toHaveBeenCalled();
  });

  test("an id only TEST holds is read there and staged on the draft as a copy", async () => {
    vault.get.mockResolvedValueOnce(null);
    vault.assertDocumentReach.mockResolvedValueOnce({ doc_id: "doc-1", storage_path: "documents/PAYSLIP/x.pdf" });
    const { req, log } = harness("sandbox");
    const row = await attach(req);

    // LIVE lookup and grants, then the TEST document, then the draft: one after the other.
    expect(log).toEqual(["identity", "tenant", "identity"]);
    expect(vault.readerReach).toHaveBeenCalledWith({ schema: "identity" }, actor, "view");
    expect(vault.assertDocumentReach).toHaveBeenCalledWith({ schema: "tenant" }, { ceo: false, modules: ["MOD-21"] }, "doc-1", actor);
    expect(vault.fetchBytes).toHaveBeenCalledWith({ schema: "tenant" }, "doc-1");
    expect(vault.createDocument).toHaveBeenCalledWith({ schema: "identity" }, expect.objectContaining({
      entityRef: "email_draft:draft-1", originalName: "PS-2026-11.pdf", slug: "trial",
      file: expect.objectContaining({ buffer: PDF, mimetype: "application/pdf" }),
    }));
    expect(outboxRepo.addAttachment).toHaveBeenCalledWith({ schema: "identity" }, expect.objectContaining({ vault_id: "copy-1", filename: "PS-2026-11.pdf" }));
    expect(row.vault_id).toBe("copy-1");
  });

  test("a TEST document the person may not read is refused, and nothing is staged", async () => {
    vault.get.mockResolvedValueOnce(null);
    vault.assertDocumentReach.mockRejectedValueOnce(Object.assign(new Error("No permission to read this document"), { code: "PERMISSION_DENIED", status: 403 }));
    const { req } = harness("sandbox");
    await expect(attach(req)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(vault.fetchBytes).not.toHaveBeenCalled();
    expect(outboxRepo.addAttachment).not.toHaveBeenCalled();
  });

  test("an id in neither vault is the honest 404", async () => {
    vault.get.mockResolvedValueOnce(null);
    vault.assertDocumentReach.mockResolvedValueOnce(null);
    vault.assertDocumentAccess.mockResolvedValueOnce(null);
    const { req } = harness("sandbox");
    await expect(attach(req)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(outboxRepo.addAttachment).not.toHaveBeenCalled();
  });
});

describe("the vault's access rule, in two steps", () => {
  test("readTestDocument does nothing outside TEST", async () => {
    const db = { env: "live", tenantDb: jest.fn(), identityDb: jest.fn() };
    expect(await attachments.readTestDocument(db, actor, "doc-1")).toBeNull();
    expect(db.tenantDb).not.toHaveBeenCalled();
    expect(db.identityDb).not.toHaveBeenCalled();
  });
});
