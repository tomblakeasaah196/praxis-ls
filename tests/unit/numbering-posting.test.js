"use strict";
/**
 * Legal numbers never repeat or skip (Settings & Admin audit, 15/12/2026).
 *
 *   DN-04  a receipt and a proforma advance keep the number they take;
 *   DN-05  a second post of the same draft cannot take a second number;
 *   DN-12  a cash count sheet takes its number once, however often rendered.
 *
 * The client below answers the row lock (FOR UPDATE) with the row as the
 * winning post left it, which is what Postgres hands the losing post once the
 * winner commits.
 */

const { lockForPost, lockDocument } = require("../../src/services/documents/lock-document");
const numbering = require("../../src/services/documents/numbering.service");

function fakeClient(answer = () => null) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params) => {
      calls.push(String(sql));
      const a = answer(String(sql), params);
      return a || { rows: [] };
    }),
  };
}

afterEach(() => jest.restoreAllMocks());

describe("lock-document", () => {
  test("locks the row FOR UPDATE and returns what it reads", async () => {
    const c = fakeClient((sql) => (/FOR UPDATE/.test(sql) ? { rows: [{ invoice_id: "i1", status: "DRAFT" }] } : null));
    const row = await lockForPost(c, "invoice", "i1", ["DRAFT"]);
    expect(row.status).toBe("DRAFT");
    expect(c.calls[0]).toMatch(/SELECT \* FROM invoice WHERE invoice_id = \$1 FOR UPDATE/);
  });

  test("refuses a row another post already moved on", async () => {
    const c = fakeClient(() => ({ rows: [{ status: "POSTED_LOCKED" }] }));
    await expect(lockForPost(c, "payment_receipt", "r1", ["DRAFT"])).rejects.toMatchObject({ code: "ALREADY_POSTED", status: 409 });
  });

  test("names only known tables", async () => {
    await expect(lockDocument(fakeClient(), "invoice; DROP TABLE x", "1")).rejects.toThrow(/unknown table/);
  });
});

describe("DN-05: a second post of the same draft takes no number", () => {
  test("credit note", async () => {
    const service = require("../../src/modules/finance/credit_note/credit_note.service");
    const repo = require("../../src/modules/finance/credit_note/credit_note.repo");
    jest.spyOn(repo, "getInvoice").mockResolvedValue({ invoice_id: "cn1", type: "CREDIT_NOTE", status: "DRAFT", entity_id: "e1" });
    jest.spyOn(repo, "listLines").mockResolvedValue([{ label: "x", qty: 1, unit_price: 100 }]);
    const allocate = jest.spyOn(numbering, "allocate");
    const c = fakeClient((sql) => {
      // As Postgres answers outside a transaction, which is how `atomically` knows it must open one.
      if (/^SAVEPOINT/.test(sql)) throw new Error("SAVEPOINT can only be used in transaction blocks");
      return /FOR UPDATE/.test(sql) ? { rows: [{ status: "POSTED_LOCKED" }] } : null;
    });
    await expect(service.post(c, { creditNoteId: "cn1", entryDate: "2026-12-15" })).rejects.toMatchObject({ code: "ALREADY_POSTED" });
    expect(allocate).not.toHaveBeenCalled();
    expect(c.calls).toContain("ROLLBACK");
    // The lock is inside the transaction, or it locks nothing.
    expect(c.calls.indexOf("BEGIN")).toBeLessThan(c.calls.findIndex((s) => /FOR UPDATE/.test(s)));
  });

  test("payment receipt", async () => {
    const service = require("../../src/modules/finance/smart_receivables/smart_receivables.service");
    const repo = require("../../src/modules/finance/smart_receivables/smart_receivables.repo");
    jest.spyOn(repo, "getReceipt").mockResolvedValue({ receipt_id: "r1", status: "DRAFT", amount: 100, method: "CASH" });
    const allocate = jest.spyOn(numbering, "allocate");
    const c = fakeClient((sql) => (/FOR UPDATE/.test(sql) && /payment_receipt/.test(sql) ? { rows: [{ status: "POSTED_LOCKED" }] } : null));
    await expect(service.post(c, { receiptId: "r1", entityId: "e1", entryDate: "2026-12-15" })).rejects.toMatchObject({ code: "ALREADY_POSTED" });
    expect(allocate).not.toHaveBeenCalled();
    expect(c.calls).toContain("ROLLBACK");
  });

  test("final invoice: an approval that arrives second posts nothing", async () => {
    const service = require("../../src/modules/finance/final_invoice/final_invoice.service");
    const repo = require("../../src/modules/finance/final_invoice/final_invoice.repo");
    jest.spyOn(repo, "getInvoice").mockResolvedValue({ invoice_id: "i1", status: "SUBMITTED_FOR_APPROVAL", entity_id: "e1" });
    const allocate = jest.spyOn(numbering, "allocate");
    const c = fakeClient((sql) => (/FOR UPDATE/.test(sql) ? { rows: [{ invoice_id: "i1", status: "POSTED_LOCKED", doc_number: "SLAS-INV-2026-0044" }] } : null));
    await expect(service.postApproved(c, { id: "i1" })).resolves.toBeNull();
    expect(allocate).not.toHaveBeenCalled();
  });

  test("final invoice: a second submit of the same draft is refused", async () => {
    const service = require("../../src/modules/finance/final_invoice/final_invoice.service");
    const repo = require("../../src/modules/finance/final_invoice/final_invoice.repo");
    jest.spyOn(repo, "getInvoice").mockResolvedValue({ invoice_id: "i1", status: "DRAFT", entity_id: "e1" });
    jest.spyOn(repo, "listLines").mockResolvedValue([{ label: "x", qty: 1, unit_price: 100 }]);
    const update = jest.spyOn(repo, "updateInvoice");
    // Its bills are read before it is locked: proven in tests/integration/invoice-package.test.js.
    jest.spyOn(require("../../src/modules/finance/invoice_package/invoice_package.service"), "assertReady").mockResolvedValue();
    const c = fakeClient((sql) => {
      if (/FOR UPDATE/.test(sql)) return { rows: [{ invoice_id: "i1", status: "SUBMITTED_FOR_APPROVAL" }] };
      return /FROM accounting_period/.test(sql) ? { rows: [{ period_id: "p1", status: "OPEN" }] } : null;
    });
    await expect(service.submit(c, { invoiceId: "i1", entryDate: "2026-12-15" })).rejects.toMatchObject({ code: "ALREADY_POSTED" });
    expect(update).not.toHaveBeenCalled();
  });
});

describe("DN-04: receipts and advances keep their number", () => {
  test("a proforma advance is inserted with the number it took", async () => {
    const service = require("../../src/modules/finance/proforma/proforma.service");
    const repo = require("../../src/modules/finance/proforma/proforma.repo");
    const journalEntry = require("../../src/modules/finance/journal_entry/journal_entry.service");
    const documents = require("../../src/services/documents/document.service");
    const partyAccounting = require("../../src/modules/master/party-accounting.service");
    jest.spyOn(partyAccounting, "advanceAccount").mockResolvedValue("41910007");
    const book = jest.spyOn(journalEntry, "buildAndInsert").mockResolvedValue({ entry: { entry_id: "je1" } });
    jest.spyOn(numbering, "allocate").mockResolvedValue({ number: "SLAS-PRO-2026-00012", seq: 12, year: 2026 });
    jest.spyOn(documents, "capture").mockResolvedValue({});
    const insert = jest.spyOn(repo, "insertAdvance").mockImplementation(async (_c, data) => ({ advance_id: "a1", ...data }));
    jest.spyOn(repo, "fileFor").mockResolvedValue({ dossier_id: "f1", ref: "F-1", client_id: "c1", entity_id: "e1" });
    // The deposit invoice it is paid on has its own suite (tests/integration/deposit-invoices.test.js).
    const made = jest.spyOn(require("../../src/modules/finance/deposit_invoice/deposit_invoice.service"), "forMoney").mockResolvedValue({ deposit_invoice_id: "d1", doc_number: "SLAS-DI-2026-001" });
    const c = fakeClient();
    const out = await service.recordPayment(c, { entityId: "e1", clientId: "c1", dossierId: "f1", amount: 500, treasuryCoa: "5211", entryDate: "2026-12-15", sourceDocRef: "x" });
    expect(made).toHaveBeenCalledWith(c, expect.objectContaining({ entityId: "e1", clientId: "c1", dossierId: "f1", amount: 500 }));
    expect(insert.mock.calls[0][1]).toMatchObject({ doc_number: "SLAS-PRO-2026-00012", deposit_invoice_id: "d1" });
    expect(out.advance.doc_number).toBe("SLAS-PRO-2026-00012");
    // On the client's own advance account, dated the day it was received (E2E-77).
    expect(book.mock.calls[0][1].lines).toContainEqual(expect.objectContaining({ account_code: "41910007", debit: 0, credit: 500 }));
    expect(insert.mock.calls[0][1]).toMatchObject({ client_id: "c1", dossier_id: "f1", received_on: "2026-12-15" });
  });

  test("an advance with no file is refused in the owner's words, by the form's checks, Praxis AI and the service alike (E2E-79)", async () => {
    const { schemas } = require("../../src/modules/finance/proforma/proforma.validator");
    const ai = require("../../src/modules/finance/proforma/proforma.ai");
    const words = "Choose the client's file. If there is none yet, open it first.";
    const body = { entity_id: "11111111-1111-4111-8111-111111111111", client_id: "22222222-2222-4222-8222-222222222222", amount: 500, entry_date: "2026-12-15", source_doc_ref: "x" };
    for (const schema of [schemas.pay, ai.writes[0].schema]) {
      for (const dossier_id of [undefined, null, ""]) {
        expect(schema.safeParse({ ...body, dossier_id }).error.flatten().fieldErrors).toEqual({ dossier_id: [words] });
      }
    }
    const advances = require("../../src/modules/finance/proforma/proforma.service");
    const c = fakeClient();
    await expect(advances.recordPayment(c, { entityId: "e1", clientId: "c1", amount: 500, treasuryCoa: "5211", entryDate: "2026-12-15", sourceDocRef: "x" }))
      .rejects.toMatchObject({ code: "DOSSIER_REQUIRED", status: 422, message: words });
    expect(c.calls).toEqual([]);
  });

  test("an advance or a receipt that names no client is refused before anything is written (E2E-77)", async () => {
    const advances = require("../../src/modules/finance/proforma/proforma.service");
    const receipts = require("../../src/modules/finance/smart_receivables/smart_receivables.service");
    const c = fakeClient();
    await expect(advances.recordPayment(c, { entityId: "e1", amount: 500, treasuryCoa: "5211", entryDate: "2026-12-15", sourceDocRef: "x" })).rejects.toMatchObject({ code: "CLIENT_REQUIRED", status: 422 });
    await expect(receipts.createDraft(c, { amount: 500 })).rejects.toMatchObject({ code: "CLIENT_REQUIRED", status: 422 });
    expect(c.calls).toEqual([]);
  });

  test("the receipt's posting update carries its number", () => {
    const src = require("fs").readFileSync(require.resolve("../../src/modules/finance/smart_receivables/smart_receivables.service.js"), "utf8");
    expect(src).toMatch(/updateReceipt\(client, receiptId, \{ status: "POSTED_LOCKED", entry_id: entry\.entry_id, doc_number: number \}\)/);
  });

  test("the migration adds the columns with unique indexes", () => {
    const sql = require("fs").readFileSync(require.resolve("../../migrations/tenant/15310_numbering_stored_numbers.sql"), "utf8");
    for (const t of ["payment_receipt", "advance", "cash_count"]) {
      expect(sql).toMatch(new RegExp(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS doc_number text`));
      expect(sql).toMatch(new RegExp(`CREATE UNIQUE INDEX IF NOT EXISTS uq_${t}_doc_number\\s+ON ${t} \\(doc_number\\) WHERE doc_number IS NOT NULL`));
    }
    expect(sql).toMatch(/ALTER TABLE doc_sequence ADD COLUMN IF NOT EXISTS start_seq integer/);
  });
});

describe("DN-12: a cash count sheet takes one number", () => {
  function setup(stored) {
    const service = require("../../src/modules/master/reconciliation/reconciliation.service");
    const repo = require("../../src/modules/master/reconciliation/reconciliation.repo");
    const templates = require("../../src/modules/documents/template/template.service");
    const row = { cash_count_id: "cc1", status: "ATTESTED", entity_id: "e1", treasury_account_id: "t1", counted_on: "2026-12-15", denominations: [] };
    jest.spyOn(repo, "getCashCount").mockResolvedValue(row);
    jest.spyOn(repo, "accountContext").mockResolvedValue({ treasury_account_id: "t1", label: "Petty cash" });
    const update = jest.spyOn(repo, "updateCashCount").mockImplementation(async (_c, _id, patch) => {
      stored.doc_number = patch.doc_number;
      return { ...row, ...patch };
    });
    jest.spyOn(templates, "generate").mockResolvedValue({ doc_id: "d1", content_hash: "h" });
    const allocate = jest.spyOn(numbering, "allocate").mockResolvedValue({ number: "SLAS-BR-2026-0007", seq: 7, year: 2026 });
    const c = fakeClient((sql) => (/FROM cash_count WHERE cash_count_id = \$1 FOR UPDATE/.test(sql) ? { rows: [{ ...row, doc_number: stored.doc_number || null }] } : null));
    return { service, c, allocate, update };
  }

  test("the first render numbers and stores it; the next reuses it", async () => {
    const stored = {};
    const { service, c, allocate, update } = setup(stored);
    const first = await service.renderCashCountDocument(c, { cashCountId: "cc1", actor: { user_id: "u1" } });
    const second = await service.renderCashCountDocument(c, { cashCountId: "cc1", actor: { user_id: "u2" } });
    expect(first.doc_number).toBe("SLAS-BR-2026-0007");
    expect(second.doc_number).toBe("SLAS-BR-2026-0007");
    expect(allocate).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });
});
