"use strict";

/**
 * scripts/ops/dedupe-mail-attachments.js without a database: the dry run only
 * reads, the real run never deletes a copy something else still names, and
 * the columns it treats as "something else" are found, not listed by hand.
 * The statement itself runs against Postgres in
 * tests/integration/mail-attachment-dedupe.test.js.
 */

const script = require("../../scripts/ops/dedupe-mail-attachments");

const fakeClient = () => ({
  query: async (sql) => {
    if (/pg_constraint/.test(sql)) {
      return { rows: [
        { tbl: "email_attachment", col: "vault_id" },
        { tbl: "document_vault", col: "replaces_doc_id" },
        { tbl: "document_signature", col: "vault_id" },
      ] };
    }
    return { rows: [
      { tbl: "document_vault", col: "doc_id" },
      { tbl: "document_activity", col: "doc_id" },
      { tbl: "compliance_document", col: "filed_document_id" },
      { tbl: "document_signature", col: "vault_id" },
      { tbl: "shipment", col: "client_id" },
    ] };
  },
});

describe("dedupe-mail-attachments", () => {
  test("finds every column that may name a stored copy, foreign key or not, once each", async () => {
    const refs = await script.referencingColumns(fakeClient());
    expect(refs.map((r) => `${r.tbl}.${r.col}`).sort()).toEqual([
      "compliance_document.filed_document_id",
      "document_signature.vault_id",
      "document_vault.replaces_doc_id",
    ]);
  });

  test("the dry run is a read and the real run guards every reference", () => {
    const refs = [{ tbl: "document_signature", col: "vault_id" }];
    const dry = script.batchSql(refs, false);
    expect(dry).not.toMatch(/\b(UPDATE|DELETE|INSERT)\b/);
    const real = script.batchSql(refs, true);
    expect(real).toMatch(/UPDATE email_attachment/);
    expect(real).toMatch(/DELETE FROM document_vault/);
    expect(real).toMatch(/NOT EXISTS \(SELECT 1 FROM "document_signature" z WHERE z\."vault_id" = o\.old_id\)/);
    // Only mail-owned copies are ever candidates.
    expect(real).toMatch(/split_part\(COALESCE\(dv\.entity_ref, ''\), ':', 1\) = ANY \(\$4::text\[\]\)/);
    expect(script.MAIL_OWNED).toEqual(["email_message", "mail_inline"]);
  });
});
