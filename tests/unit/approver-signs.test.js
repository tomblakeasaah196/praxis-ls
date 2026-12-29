/**
 * The papers their last approver signs (SIG-08), held to what signing needs.
 *
 * The signature goes on once the approval has been applied, so an approval that
 * is recorded first and applied afterwards would leave a signature on a paper
 * its record never approved: every one of these is decided and applied together.
 */
"use strict";
const fs = require("fs");
const path = require("path");

const onApproved = require("../../src/services/workflow/on-approved");
const canonical = require("../../src/services/signatures/canonical");
const { SIGNATURE_CEILING } = require("../../src/modules/vault/document_vault/document_vault.types");
require("../../src/modules/finance/final_invoice/final_invoice.service");
require("../../src/modules/finance/credit_note/credit_note.service");
require("../../src/modules/procurement/purchase_order/purchase_order.service");
require("../../src/modules/procurement/purchase_request/purchase_request.service");
require("../../src/services/documents/company-letter");
const { PAPERS, awaited } = require("../../src/modules/vault/document_signature/approver-signs");

const REASONS = fs.readdirSync(path.join(__dirname, "../../migrations/tenant")).filter((f) => f.endsWith(".sql"))
  .map((f) => fs.readFileSync(path.join(__dirname, "../../migrations/tenant", f), "utf8")).filter((sql) => /signature_reason/.test(sql)).join("\n");

/** Approved on their own screen, with no chain behind it: approver-signs-books.test.js proves each. */
const ON_THEIR_SCREEN = ["reconciliation", "cash_count", "dossier_reconciliation"];

describe.each([...PAPERS])("%s", (prefix, paper) => {
  test("is approved and signed in one go", () => {
    expect(onApproved.isAtomic(`${prefix}:x`)).toBe(!ON_THEIR_SCREEN.includes(prefix));
  });
  test("can carry a signature", () => {
    expect(canonical.isSignable(paper.docType)).toBe(true);
    expect(SIGNATURE_CEILING[paper.docType].signable).toBe(true);
    expect(REASONS).toContain("'REVIEWED_ACCEPTED'");
  });
});

describe("a paper approved with no signature of ours", () => {
  const signed = (rows) => ({ query: async () => ({ rows }) });
  test("waits for one once it is approved, not before, and not once it has it", async () => {
    const paper = { docType: "PURCHASE_ORDER", recordId: "00000000-0000-4000-8000-000000000001" };
    expect(await awaited(signed([]), { ...paper, status: "ISSUED_LOCKED" })).toBe(false);
    expect(await awaited(signed([]), { ...paper, status: "CANCELLED" })).toBe(false);
    expect(await awaited(signed([]), { ...paper, status: "APPROVED_LOCKED", draft: true })).toBe(false);
    expect(await awaited(signed([]), { docType: "TRIP_SHEET", recordId: "x", status: "APPROVED" })).toBe(false);
  });
});
