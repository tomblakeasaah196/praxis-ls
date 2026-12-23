"use strict";

/**
 * Mail attachments in the Library (Configure review 09/12/2026):
 *   DOC-01  a signature logo is stored once and never becomes a document;
 *   DOC-03  a real file is named by its file name;
 *   DOC-04  a real file is filed under its sender's client or supplier, by
 *           address then company domain, never a webmail domain.
 *
 * persistAttachments runs against a recording client, so the test sees every
 * statement and every vault write the sync would make.
 */

jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({
  createDocument: jest.fn(),
}));
jest.mock("../../src/modules/mail/mail/mail.repo", () => ({
  addAttachment: jest.fn(async () => ({})),
}));

const documentVault = require("../../src/modules/vault/document_vault/document_vault.service");
const mailRepo = require("../../src/modules/mail/mail/mail.repo");
const decorative = require("../../src/modules/mail/mail/decorative");
const senderParty = require("../../src/modules/mail/binding/sender-party");
const { _internals } = require("../../src/modules/mail/mail/mail.service");

const png = (bytes) => Buffer.alloc(bytes, 7);
const LOGO = { filename: "image001.png", content_type: "image/png", disposition: "inline", content_id: "logo@x", content: png(4 * 1024) };
const PDF = { filename: "Invoice 42.pdf", content_type: "application/pdf", disposition: "attachment", content: Buffer.from("%PDF-1.4 hello") };

/**
 * A pg-shaped client answering the two questions persistAttachments asks: is
 * a copy of these bytes already stored (per kind: picture or file), and which
 * party sent them.
 */
function fakeClient({ storedLogo = null, storedFile = null, party = [] } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (/FROM email_attachment ea/.test(sql) && /checksum_sha256 = \$1/.test(sql)) {
        const hit = params[1] === true ? storedLogo : storedFile;
        return { rows: hit ? [{ vault_id: hit }] : [] };
      }
      if (/WITH hits AS/.test(sql)) return { rows: party };
      return { rows: [] };
    },
  };
}

beforeEach(() => {
  documentVault.createDocument.mockReset();
  mailRepo.addAttachment.mockClear();
  let n = 0;
  documentVault.createDocument.mockImplementation(async () => ({ doc_id: `doc-${(n += 1)}` }));
});

describe("which parts are pictures in the email (DOC-01)", () => {
  it("is a small inline image with a Content-ID", () => {
    expect(decorative.isDecorative({ content_type: "image/png", disposition: "inline", content_id: "a@b", size_bytes: 3000 })).toBe(true);
  });

  it("is never a document, a sent photo, or a large pasted photo", () => {
    expect(decorative.isDecorative({ content_type: "application/pdf", disposition: "inline", content_id: "a@b", size_bytes: 3000 })).toBe(false);
    expect(decorative.isDecorative({ content_type: "image/jpeg", disposition: "attachment", content_id: null, size_bytes: 3000 })).toBe(false);
    expect(decorative.isDecorative({ content_type: "image/jpeg", disposition: "inline", content_id: "a@b", size_bytes: 900 * 1024 })).toBe(false);
    expect(decorative.isDecorative({ content_type: "image/png", disposition: "inline", content_id: null, size_bytes: 3000 })).toBe(false);
  });

  it("says the same thing in SQL", () => {
    expect(decorative.decorativeSql("a")).toBe(
      `(a.disposition = 'inline' AND a.content_id IS NOT NULL AND a.content_type ILIKE 'image/%' AND a.size_bytes <= ${256 * 1024})`,
    );
  });
});

describe("a mail with a signature logo and a PDF", () => {
  it("stores the PDF as a named document and the logo once, out of the Library", async () => {
    const client = fakeClient();
    const out = await _internals.persistAttachments(client, "msg-1", [LOGO, PDF], { slug: "acme" }, { from: "ada@gmail.com", direction: "IN" });

    expect(out.saved).toBe(2);
    expect(documentVault.createDocument).toHaveBeenCalledTimes(2);
    const [logoCall, pdfCall] = documentVault.createDocument.mock.calls.map((c) => c[1]);
    expect(logoCall).toMatchObject({ docType: "MAIL_INLINE_IMAGE", originalName: "image001.png" });
    expect(logoCall.entityRef).toMatch(/^mail_inline:[0-9a-f]{64}$/);
    expect(pdfCall).toMatchObject({ entityRef: "email_message:msg-1", docType: null, originalName: "Invoice 42.pdf", clientId: null, supplierId: null });

    // Both still belong to the email, so the reader draws the logo and lists the PDF.
    const rows = mailRepo.addAttachment.mock.calls.map((c) => c[1]);
    expect(rows.map((r) => r.disposition)).toEqual(["inline", "attachment"]);
    expect(rows.map((r) => r.vault_id)).toEqual(["doc-1", "doc-2"]);
  });

  it("points a second copy of a real file at the one already stored, and never at a picture", async () => {
    const client = fakeClient({ storedLogo: "doc-logo", storedFile: "doc-pdf" });
    await _internals.persistAttachments(client, "msg-7", [PDF], { slug: "acme" }, { from: "ops@acme.cm", direction: "IN" });
    expect(documentVault.createDocument).not.toHaveBeenCalled();
    expect(mailRepo.addAttachment.mock.calls[0][1]).toMatchObject({ vault_id: "doc-pdf", filename: "Invoice 42.pdf", disposition: "attachment" });
    const ask = client.calls.find((c) => /FROM email_attachment ea/.test(c.sql));
    expect(ask.params[1]).toBe(false);
    expect(ask.sql).toMatch(/ORDER BY dv\.created_at/);
  });

  it("points the second email's logo at the copy already stored", async () => {
    const client = fakeClient({ storedLogo: "doc-logo" });
    await _internals.persistAttachments(client, "msg-2", [LOGO], { slug: "acme" }, { from: "ada@acme.cm", direction: "IN" });

    expect(documentVault.createDocument).not.toHaveBeenCalled();
    expect(mailRepo.addAttachment.mock.calls[0][1]).toMatchObject({ vault_id: "doc-logo", disposition: "inline", content_id: "logo@x" });
  });

  it("files the PDF under the client the sender's company domain belongs to", async () => {
    const client = fakeClient({ party: [{ kind: "client", id: "c-1", rank: 2, label: "Acme Shipping" }] });
    await _internals.persistAttachments(client, "msg-3", [PDF], { slug: "acme" }, { from: "ops@acme.cm", direction: "IN" });

    expect(documentVault.createDocument.mock.calls[0][1]).toMatchObject({ clientId: "c-1", supplierId: null });
    const ask = client.calls.find((c) => /WITH hits AS/.test(c.sql));
    expect(ask.params).toEqual(["ops@acme.cm", "acme.cm"]);
  });

  it("files it under a supplier too", async () => {
    const client = fakeClient({ party: [{ kind: "supplier", id: "s-1", rank: 1, label: "Port Agent" }] });
    await _internals.persistAttachments(client, "msg-4", [PDF], { slug: "acme" }, { from: "Port Agent <billing@agent.example>", direction: "IN" });
    expect(documentVault.createDocument.mock.calls[0][1]).toMatchObject({ clientId: null, supplierId: "s-1" });
  });

  it("does not ask who sent a message we sent, or a message that only carried a logo", async () => {
    const out = fakeClient({ party: [{ kind: "client", id: "c-1", rank: 1 }] });
    await _internals.persistAttachments(out, "msg-5", [PDF], { slug: "acme" }, { from: "me@ours.example", direction: "OUT" });
    expect(out.calls.some((c) => /WITH hits AS/.test(c.sql))).toBe(false);

    const logoOnly = fakeClient();
    await _internals.persistAttachments(logoOnly, "msg-6", [LOGO], { slug: "acme" }, { from: "ada@acme.cm", direction: "IN" });
    expect(logoOnly.calls.some((c) => /WITH hits AS/.test(c.sql))).toBe(false);
  });
});

describe("which party a sender belongs to (DOC-04)", () => {
  it("asks with the company domain, and with no domain for webmail", async () => {
    const client = fakeClient();
    await senderParty.partyForSender(client, "Someone <Someone@Gmail.com>");
    await senderParty.partyForSender(client, "ops@acme.cm");
    expect(client.calls.map((c) => c.params)).toEqual([["someone@gmail.com", null], ["ops@acme.cm", "acme.cm"]]);
  });

  it("reads the whole client and supplier tables, contacts and websites included", () => {
    for (const table of ["client_contact", "client_master", "supplier_contact", "supplier_master"]) {
      expect(senderParty.MATCH_SQL).toContain(table);
    }
    expect(senderParty.MATCH_SQL).toContain("website");
    expect(senderParty.MATCH_SQL).not.toMatch(/LIMIT 200/);
  });

  it("answers with a party still being opened, and never with a closed one", () => {
    // 23/12/2026: the first tenant's three real clients were all DRAFT, and none of their mail was found.
    expect(senderParty.MATCH_SQL).toContain("cm.registration_status IN ('DRAFT', 'PENDING_REVIEW')");
    expect(senderParty.MATCH_SQL).toContain("sm.avl_status IN ('PROSPECT', 'PENDING_KYC')");
    for (const closed of ["SUSPENDED", "DEACTIVATED", "ARCHIVED", "BLOCKED"]) expect(senderParty.MATCH_SQL).not.toContain(closed);
  });

  it("prefers an exact address, and gives no answer when two parties share the best match", () => {
    expect(senderParty.pick([
      { kind: "client", id: "c-1", rank: 2 },
      { kind: "supplier", id: "s-1", rank: 1, label: "Agent" },
    ])).toEqual({ kind: "supplier", id: "s-1", label: "Agent", matched_on: "SENDER_ADDRESS" });
    expect(senderParty.pick([{ kind: "client", id: "c-1", rank: 2 }, { kind: "client", id: "c-2", rank: 2 }])).toBeNull();
    expect(senderParty.pick([{ kind: "client", id: "c-1", rank: 2 }, { kind: "supplier", id: "s-1", rank: 2 }])).toBeNull();
    expect(senderParty.pick([])).toBeNull();
  });

  it("reads a bare address out of a display form, and nothing out of junk", () => {
    expect(senderParty.bareAddress("\"Ada\" <Ada@Acme.CM>")).toBe("ada@acme.cm");
    expect(senderParty.bareAddress("not an address")).toBeNull();
    expect(senderParty.bareAddress(null)).toBeNull();
  });
});
