"use strict";

/**
 * SIG-01: a signed paper is locked, whatever its type. Every service that edits
 * one asks before it writes, so a type added tomorrow without the question
 * fails here (`every signable type` below).
 *
 * On LIVE a transit order was changed five minutes after both sides had signed
 * it, and nothing refused.
 */

const rules = require("../../src/services/signatures/paper-rules");
const signed = require("../../src/modules/vault/document_signature/signed_paper.service");

const ID = "00000000-0000-4000-8000-000000000001";

/** The door each type is edited through, and one change to what it prints. */
const DOORS = [
  ["QUOTATION", "commercial/quotation/quotation.service", "updateDraft", { id: ID, patch: { notes: "x" } }],
  ["FINAL_INVOICE", "finance/final_invoice/final_invoice.service", "updateDraft", { invoiceId: ID, patch: { due_on: "2026-12-31" } }],
  ["CREDIT_NOTE", "finance/credit_note/credit_note.service", "updateDraft", { creditNoteId: ID, patch: { client_id: ID } }],
  ["PURCHASE_ORDER", "procurement/purchase_order/purchase_order.service", "updateDraft", { poId: ID, patch: { remarks: "x" } }],
  ["COSTING", "costing/costing/costing.service", "updateDraft", { id: ID, patch: { notes: "x" } }],
  ["CASH_REQUEST", "costing/cash_request/cash_request.service", "updateDraft", { id: ID, patch: { remarks: "x" } }],
  ["CASH_REQUEST", "costing/cash_request/cash_request.service", "importCostingLines", { id: ID }],
  ["DELIVERY_NOTE", "operations/delivery_note/delivery_note.service", "update", { id: ID, patch: { address: "x" } }],
  ["EMPLOYMENT_CONTRACT", "hr/hr_contract/hr_contract.service", "update", { id: ID, patch: { job_title: "x" } }],
  ["SOP_DOCUMENT", "hr/sop_onboarding/sop_onboarding.service", "update", { id: ID, patch: { body_md: "x" } }],
  ["SOP_DOCUMENT", "hr/sop_onboarding/sop_onboarding.service", "draft", { id: ID }],
  // What has already happened, closed once its paper is approved (fact-papers.js).
  ["GRN", "wms/inbound/inbound.service", "update", { id: ID, patch: { qa_status: "REJECTED" } }],
  ["GRN", "wms/inbound/inbound.service", "archive", { id: ID }],
  ["CYCLE_COUNT_SHEET", "wms/cycle_count/cycle_count.service", "update", { id: ID, patch: {} }],
  ["TRIP_SHEET", "fleet/fleet_dispatch/fleet_dispatch.service", "update", { id: ID, patch: { odometer_in: 1 } }],
  ["WORK_ORDER", "fleet/work_order/work_order.service", "update", { id: ID, patch: { cost: 1 } }],
];

/**
 * A transit order asks its own rule, which knows the approval too: once our side
 * has approved it, it is unlocked with a reason, and once the client has signed
 * it, it is corrected (owner decision, 26/12/2026).
 */
const OWN_RULE = ["TRANSIT_ORDER"];

/**
 * No edit of its own reaches what these print: a paid advance and a receipt are
 * records of money that moved, a payslip belongs to its validated run, an
 * agreed advance and a sent application leave the states they are edited in. A
 * purchase request has no edit at all: a wrong one is refused and made again. An
 * approved reconciliation and an approved count are closed for good, and a file
 * opened again starts a new round, whose statement is another paper. Money
 * received and goods received have no edit either.
 */
const NEVER_EDITED = [
  "BANK_RECONCILIATION", "CASH_COUNT_SHEET", "RECONCILIATION_STATEMENT",
  "PAYMENT_RECEIPT", "GOODS_RECEIVED",
  // One that is wrong is rejected, and a new one is written (company-letter.js).
  "BANK_AUTHORISATION", "DUNNING_LETTER",
  // Asked for and given as they are: a wrong deposit invoice is cancelled.
  "DEPOSIT_INVOICE", "REGIE_ADVANCE",
  "PURCHASE_REQUEST", "PROFORMA_ADVANCE", "CASH_PAYMENT_RECEIPT", "PAYSLIP", "SALARY_ADVANCE_AGREEMENT", "ACCOUNT_OPENING"];

/** A company whose every record is a draft somebody has signed, or been asked to. */
function company({ signed: isSigned, asked, status = "DRAFT" }) {
  const written = [];
  return {
    written,
    query: async (sql) => {
      const text = String(sql);
      if (/^\s*(INSERT|UPDATE|DELETE)\b/i.test(text)) written.push(text.slice(0, 80));
      if (/SAVEPOINT/.test(text)) throw new Error("no transaction");
      return { rows: [{ status, type: "CREDIT_NOTE", signed: isSigned, asked, lines: [], signature_vault_id: null }], rowCount: 1 };
    },
  };
}

test("every signable type is either edited through a door that asks, or never edited", () => {
  const named = new Set([...DOORS.map(([type]) => type), ...OWN_RULE, ...NEVER_EDITED]);
  expect([...named].sort()).toEqual([...rules.RULES.keys()].sort());
});

describe.each(DOORS)("%s: %s %s", (type, file, method, args) => {
  const service = require(`../../src/modules/${file}`);

  test("signed, it is not changed, and the refusal says what to do instead", async () => {
    const db = company({ signed: true, asked: false });
    await expect(service[method](db, { ...args, actor: {} })).rejects.toMatchObject({
      code: "PAPER_SIGNED", status: 409, message: expect.stringContaining(rules.WAYS[rules.doorOf(type)]),
    });
    expect(db.written).toEqual([]);
  });

  test("out for signature, it is not changed either", async () => {
    const db = company({ signed: false, asked: true });
    await expect(service[method](db, { ...args, actor: {} })).rejects.toMatchObject({ code: "PAPER_OUT_FOR_SIGNATURE", status: 409 });
    expect(db.written).toEqual([]);
  });
});

test.each(["ISSUED", "SIGNED"])("a transit order that is %s is not changed, whatever the field", async (status) => {
  const service = require("../../src/modules/operations/transit_order/transit_order.service");
  for (const patch of [{ instructions: "x" }, { departure_date: "2027-01-10" }, { submitted_docs: [] }]) {
    const db = company({ signed: true, asked: false, status });
    await expect(service.update(db, { id: ID, patch, actor: {} })).rejects.toMatchObject({ code: "LOCKED" });
    expect(db.written).toEqual([]);
  }
});

test("a paper signed by hand, whose record keeps the scan, is as locked as one signed online", async () => {
  const db = company({ signed: false, asked: false });
  await expect(signed.assertEditable(db, "DELIVERY_NOTE", ID, { signedOnPaper: "scan" })).rejects.toMatchObject({ code: "PAPER_SIGNED" });
  await expect(signed.assertEditable(db, "DELIVERY_NOTE", ID, { signedOnPaper: null })).resolves.toBeUndefined();
});

/*
 * An approved paper unlocked while its link was out: the next print took the
 * place of the file the link shows, so the client's old link opened the draft.
 */
test("the file a signing link shows is never printed over, signed or not", async () => {
  const signedPaper = require("../../src/modules/vault/document_signature/signed_paper.service");
  const held = require("../../src/modules/vault/document_signature/signed_paper.repo");
  const sigs = require("../../src/modules/vault/document_signature/document_signature.repo");
  const spies = [
    jest.spyOn(held, "lock").mockResolvedValue(), jest.spyOn(held, "fileOf").mockResolvedValue({ doc_id: "doc-1", sealed_at: null }),
    jest.spyOn(sigs, "supersedeLive").mockResolvedValue([]),
  ];
  const sent = jest.spyOn(held, "wasSent").mockResolvedValue(true);
  const retire = jest.spyOn(held, "retire").mockResolvedValue();
  const client = { query: jest.fn(async () => ({ rows: [] })) };
  await signedPaper.withdraw(client, { entityRef: "delivery_note:1", reason: "x", actor: {} });
  expect(retire).toHaveBeenCalledWith(client, "doc-1");

  retire.mockClear();
  sent.mockResolvedValue(false);
  await signedPaper.withdraw(client, { entityRef: "delivery_note:1", reason: "x", actor: {} });
  expect(retire).not.toHaveBeenCalled();
  for (const s of [...spies, sent, retire]) s.mockRestore();
});

describe("where a signed paper stands", () => {
  const sig = (party, over = {}) => ({ party, assurance_level: "AES_OTP", artifact_hash: null, whole: true, ...over });
  const at = (docType, signatures, over = {}) =>
    rules.standing(docType, { signatures, asked: false, reached: true, file: null, whole: (s) => s.whole, ...over });

  test("a paper that binds two sides waits for the second", () => {
    expect(at("TRANSIT_ORDER", [sig("INTERNAL")])).toBe("WAITING");
    expect(at("TRANSIT_ORDER", [sig("INTERNAL"), sig("EXTERNAL")])).toBe("READY");
    // Ours alone is all an invoice needs.
    expect(at("FINAL_INVOICE", [sig("INTERNAL")])).toBe("READY");
  });

  test("somebody still asked, or a budget still being approved: not yet", () => {
    expect(at("FINAL_INVOICE", [sig("INTERNAL")], { asked: true })).toBe("WAITING");
    expect(at("COSTING", [sig("INTERNAL")], { reached: false })).toBe("WAITING");
  });

  test("signed before this rule: only the script files it", () => {
    expect(at("FINAL_INVOICE", [sig("INTERNAL", { whole: false, artifact_hash: "h" })])).toBe("OLD");
  });

  test("filed once the file carries every signature, and not when one more person signs", () => {
    const file = { doc_id: "d", content_hash: "h", sealed_at: "2026-12-26T10:00:00Z" };
    const on = { document_vault_id: "d", artifact_hash: "h" };
    expect(at("FINAL_INVOICE", [sig("INTERNAL", on)], { file })).toBe("FILED");
    expect(at("FINAL_INVOICE", [sig("INTERNAL", on), sig("INTERNAL")], { file })).toBe("READY");
  });
});

describe("a draft is not signed, except a quotation its approval has fixed (QUO-7)", () => {
  const issued = (docType, row) => signed.assertIssued({
    query: async (sql) => {
      const column = /SELECT "?(\w+)"? AS value/.exec(String(sql));
      return { rows: [{ value: column ? row[column[1]] : null }] };
    },
  }, docType, ID, { number: row.doc_number });
  const APPROVED = { status: "DRAFT", approval_state: "APPROVED", doc_number: "QTE-2026-0042" };

  test("approved and numbered, it is signed before it is sent", async () => {
    await expect(issued("QUOTATION", APPROVED)).resolves.toBeUndefined();
  });

  test.each([
    ["one that still waits for its approval", "QUOTATION", { ...APPROVED, approval_state: "PENDING" }],
    ["one changed since, with the number it keeps", "QUOTATION", { ...APPROVED, approval_state: null }],
    ["one approved before approving numbered it", "QUOTATION", { ...APPROVED, doc_number: null }],
    ["a delivery note, approved and not issued", "DELIVERY_NOTE", APPROVED],
  ])("%s is not", async (_what, docType, row) => {
    await expect(issued(docType, row)).rejects.toMatchObject({ code: "PAPER_IS_DRAFT" });
  });
});
