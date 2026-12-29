"use strict";

/**
 * What a client is asked for once their deposit moves, against a REAL database
 * (INV-29, INV-30, INV-31, INV-36).
 *
 * A deposit was read once, when its invoice was posted, and never again. One
 * reversed at the bank was still taken off, one whose invoice was credited was
 * lost to the next, one paid after the invoice was used on nothing, and one
 * nobody needed could not be given back. Each case ends on the two figures that
 * must agree: what the invoice asks for, and what the client's accounts say.
 *
 * The figures are the owner's example (helpers/owner-file.js). Everything
 * happens inside one transaction that is rolled back. Needs DATABASE_URL and
 * TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const { ownerFile } = require("./helpers/owner-file");
const { explained } = require("./helpers/settled-file");
const { text } = require("../helpers/printed-paper");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a client's deposit, once it moves (real Postgres)", () => {
  const bench = clientPapers();
  const owner = ownerFile(bench);
  const { ENTITY, actor, today, isolated, one, newFile, page } = bench;
  const { TOTAL, DUTIES, FEES, acceptedFile, accepted, bill, credit, pay, owes, accounts } = owner;
  const at = (p) => require(`../../src/modules/${p}`);
  const treasury = at("master/treasury_account/treasury_account.service");
  const journal = at("finance/journal_entry/journal_entry.service");
  const deposits = at("finance/deposit_invoice/deposit_invoice.service");
  const byFile = at("finance/final_invoice/final_invoice.by-file.repo");
  const requests = at("costing/cash_request/cash_request.service");
  let c;
  let svc;
  let bank;

  beforeAll(async () => {
    const on = await bench.open();
    ({ c, svc, bank } = on);
    await owner.open(on);
  }, 60000);
  afterAll(bench.close);

  const received = (file, amount, over = {}) => pay(file, amount, { treasuryCoa: bank.coa_code, ...over });
  /** The bank took the money back. */
  const bounced = ({ entry }) => treasury.reverseEntry(c, { accountId: bank.treasury_account_id, entryId: entry.entry_id, reason: "The cheque was returned unpaid", actor });
  const listed = async (file) => (await deposits.list(c, { dossier_id: file.dossierId }))[0];
  const fileRow = async (file) => (await byFile.listPaged(c, { dossier_id: file.dossierId })).rows[0];
  /** Asked for, approved and paid out of the bank. */
  async function refunded(advanceId, amount = null) {
    const cr = await requests.requestPayment(c, { sourceKind: "DEPOSIT_REFUND", sourceId: advanceId, amount, actor });
    await c.query("UPDATE cash_request SET status = 'APPROVED' WHERE cash_request_id = $1", [cr.cash_request_id]);
    await requests.disburse(c, { id: cr.cash_request_id, treasuryAccountId: bank.treasury_account_id, entityId: ENTITY, entryDate: today, actor });
    return cr;
  }

  describe("reversed in Treasury (INV-29)", () => {
    test("reversed before the invoice, it is taken off nothing", isolated(async () => {
      const file = await acceptedFile();
      await bounced(await received(file, 9000000));
      const id = await owner.draft(file);
      expect((await svc.invoices.previewTotals(c, { invoiceId: id })).net_due).toBe(TOTAL);
      await svc.invoices.submit(c, { invoiceId: await explained(c, id), entryDate: today, actor });
      expect(await owes(id)).toBe(TOTAL);
      expect(await accounts(file.clientId)).toEqual({ owes: TOTAL, held: 0 });
    }));

    test("reversed after the invoice took it off, the invoice asks for it again, whichever screen reverses it", isolated(async () => {
      for (const undo of [bounced, ({ entry }) => journal.reverse(c, { entryId: entry.entry_id, reason: "Returned unpaid", actor })]) {
        const file = await acceptedFile();
        const paid = await received(file, 9000000);
        const id = await bill(file);
        expect(await owes(id)).toBe(1385000);
        await undo(paid);
        expect(await owes(id)).toBe(TOTAL);
        expect(await accounts(file.clientId)).toEqual({ owes: TOTAL, held: 0 });
        // The paper stays what the client was sent.
        expect(text((await page("FINAL_INVOICE", id)).html)).toMatch(/1 385 000/);
      }
    }));

    test("its deposit invoice waits for the money again, and the file's page counts none", isolated(async () => {
      const file = await acceptedFile();
      const asked = await deposits.issue(c, { dossierId: file.dossierId, amount: 9000000, issuedOn: today, actor });
      const paid = await received(file, 9000000, { depositInvoiceId: asked.deposit_invoice_id });
      expect(await listed(file)).toMatchObject({ status: "PAID", received: 9000000 });
      expect(await fileRow(file)).toMatchObject({ received: "9000000.00" });
      await bounced(paid);
      expect(await listed(file)).toMatchObject({ status: "UNPAID", received: 0, applied: 0 });
      expect(Number((await fileRow(file)).received)).toBe(0);
      // Paid again, on the same one.
      await received(file, 9000000, { depositInvoiceId: asked.deposit_invoice_id });
      expect(await listed(file)).toMatchObject({ status: "PAID", received: 9000000 });
    }));

    test("another deposit of the file takes its place on the invoice", isolated(async () => {
      const file = await acceptedFile();
      const first = await received(file, 9000000);
      await received(file, 5000000);
      const id = await bill(file); // 9,000,000 of the first, 1,385,000 of the second
      expect(await owes(id)).toBe(0);
      await bounced(first);
      expect(await owes(id)).toBe(TOTAL - 5000000);
      expect(await accounts(file.clientId)).toEqual({ owes: TOTAL - 5000000, held: 0 });
    }));
  });

  describe("given back to the client (INV-29)", () => {
    test("an unused deposit is refunded by a payment request, and no invoice takes it off any more", isolated(async () => {
      const file = await acceptedFile();
      const { advance } = await received(file, 9000000);
      const cr = await refunded(advance.advance_id);
      expect(Number(cr.amount)).toBe(9000000);
      expect(await accounts(file.clientId)).toEqual({ owes: 0, held: 0 });
      expect(await listed(file)).toMatchObject({ received: 9000000, applied: 0, refunded: 9000000, refundable: [] });
      expect(await owes(await bill(file))).toBe(TOTAL);
    }));

    test("only what no invoice used is given back, and what is asked for is kept for it", isolated(async () => {
      const file = await acceptedFile();
      const { advance } = await received(file, 12000000);
      await bill(file);
      expect((await listed(file)).refundable).toEqual([{ advance_id: advance.advance_id, number: advance.doc_number, left: 12000000 - TOTAL }]);
      await expect(requests.requestPayment(c, { sourceKind: "DEPOSIT_REFUND", sourceId: advance.advance_id, amount: 2000000, actor })).rejects.toMatchObject({ code: "OVER_REQUESTED" });
      await requests.requestPayment(c, { sourceKind: "DEPOSIT_REFUND", sourceId: advance.advance_id, actor });
      // Asked for and not paid yet: a second invoice does not spend it.
      file.quotationId = await accepted(file, { disbursement: 0, services: 1000000 });
      const again = await bill(file, { disbursement: 0, services: 1000000 });
      expect(await owes(again)).toBe(1192500);
      expect((await listed(file)).refundable).toEqual([]);
      // Refused, it is free again, and pays what the file still owes.
      const { requests: [asked] } = await requests.stateForSource(c, { sourceKind: "DEPOSIT_REFUND", sourceId: advance.advance_id });
      await requests.transition(c, { id: asked.cash_request_id, to: "REJECTED", reason: "The client has another invoice", actor });
      expect(await owes(again)).toBe(0);
      expect((await listed(file)).refundable).toEqual([{ advance_id: advance.advance_id, number: advance.doc_number, left: 12000000 - TOTAL - 1192500 }]);
    }));

    test("a refunded deposit cannot be reversed, and a reversed one cannot be refunded", isolated(async () => {
      const file = await acceptedFile();
      const paid = await received(file, 9000000);
      await refunded(paid.advance.advance_id, 1000000);
      await expect(bounced(paid)).rejects.toMatchObject({ code: "DEPOSIT_REFUNDED", status: 409 });
      const other = await acceptedFile();
      const gone = await received(other, 9000000);
      await bounced(gone);
      await expect(requests.requestPayment(c, { sourceKind: "DEPOSIT_REFUND", sourceId: gone.advance.advance_id, actor })).rejects.toMatchObject({ code: "DEPOSIT_REVERSED" });
      // The money came after all: it is recorded as a deposit, not by reversing the reversal.
      const { entry_id: reversal } = await one("SELECT entry_id FROM journal_entry WHERE corrects_entry_id = $1", [gone.entry.entry_id]);
      await expect(journal.reverse(c, { entryId: reversal, reason: "It arrived", actor })).rejects.toMatchObject({ code: "DEPOSIT_REVERSED" });
    }));

    test("a refund asked for is refused while its deposit is reversed, and the money is checked again the day it leaves", isolated(async () => {
      const file = await acceptedFile();
      const paid = await received(file, 9000000);
      const cr = await requests.requestPayment(c, { sourceKind: "DEPOSIT_REFUND", sourceId: paid.advance.advance_id, actor });
      await expect(bounced(paid)).rejects.toMatchObject({ code: "DEPOSIT_REFUND_ASKED", status: 409 });
      // An invoice took it at the very moment it was asked for.
      await c.query("UPDATE advance SET applied_amount = 1000000 WHERE advance_id = $1", [paid.advance.advance_id]);
      await c.query("UPDATE cash_request SET status = 'APPROVED' WHERE cash_request_id = $1", [cr.cash_request_id]);
      await expect(requests.disburse(c, { id: cr.cash_request_id, treasuryAccountId: bank.treasury_account_id, entityId: ENTITY, entryDate: today, actor })).rejects.toMatchObject({ code: "DEPOSIT_USED" });
    }));
  });

  describe("its invoice credited (INV-30)", () => {
    test("credited in full and made again, the deposit is taken off the new one", isolated(async () => {
      const file = await acceptedFile();
      await received(file, 9000000);
      const first = await bill(file);
      await credit(first);
      expect(await owes(first)).toBe(0);
      expect(await accounts(file.clientId)).toEqual({ owes: 0, held: 9000000 });
      const second = await bill(file);
      expect(await owes(second)).toBe(1385000);
      expect(await accounts(file.clientId)).toEqual({ owes: 1385000, held: 0 });
    }));

    test("credited in part, only what the invoice no longer needs comes back", isolated(async () => {
      const file = await acceptedFile();
      const { advance } = await received(file, 9000000);
      const id = await bill(file); // 1,385,000 left
      const note = await credit(id, [{ ...owner.lines()[1], unit_price: 1500000 }]); // 1,788,750 with its VAT
      expect(await owes(id)).toBe(0);
      expect(await accounts(file.clientId)).toEqual({ owes: 0, held: 403750 });
      // It leaves once, from the deposit: the rest of the note only lowered what they owed.
      expect((await svc.credits.get(c, note)).refundable).toBe(0);
      expect((await requests.stateForSource(c, { sourceKind: "DEPOSIT_REFUND", sourceId: advance.advance_id })).left).toBe(403750);
    }));

    test("a credit that gave everything back to the deposit has nothing of its own to refund", isolated(async () => {
      const file = await acceptedFile();
      await received(file, TOTAL);
      const note = await credit(await bill(file));
      await expect(requests.requestPayment(c, { sourceKind: "CLIENT_REFUND", sourceId: note, actor })).rejects.toMatchObject({ code: "REFUND_THE_DEPOSIT" });
    }));
  });

  describe("received after the invoice (INV-31)", () => {
    test("it is used on the file's invoice the day it is recorded", isolated(async () => {
      const file = await acceptedFile();
      const id = await bill(file);
      expect(await owes(id)).toBe(TOTAL);
      const { used } = await received(file, 9000000);
      const { doc_number: number } = await one("SELECT doc_number FROM invoice WHERE invoice_id = $1", [id]);
      expect(used).toEqual([{ invoice_id: id, doc_number: number, amount: 9000000 }]);
      expect(await owes(id)).toBe(1385000);
      expect(await accounts(file.clientId)).toEqual({ owes: 1385000, held: 0 });
      expect(await listed(file)).toMatchObject({ applied: 9000000 });
    }));

    test("the oldest invoice first, then the next, and what is over is held", isolated(async () => {
      const file = await acceptedFile();
      const first = await bill(file, { services: 0 });
      const second = await bill(file, { disbursement: 0 });
      const { used } = await received(file, 12000000);
      expect(used.map((u) => [u.invoice_id, u.amount])).toEqual([[first, DUTIES], [second, 2385000]]);
      expect(await accounts(file.clientId)).toEqual({ owes: 0, held: 12000000 - TOTAL });
    }));

    test("never on another file's invoice, nor on another client's", isolated(async () => {
      const mine = await acceptedFile();
      const id = await bill(mine);
      const sameClient = await newFile("SEA_FREIGHT_IMPORT", {}, mine.clientId);
      await accepted(sameClient);
      expect((await received(sameClient, 9000000)).used).toEqual([]);
      expect(await owes(id)).toBe(TOTAL);
    }));

    test("the paper stays what was issued", isolated(async () => {
      const file = await acceptedFile();
      const id = await bill(file);
      const before = (await page("FINAL_INVOICE", id)).html;
      await received(file, 9000000);
      expect((await page("FINAL_INVOICE", id)).html).toBe(before);
    }));
  });

  describe("for a company that counts VAT on its deposits", () => {
    /** What we owe the State on deposits, over every client of the suite. */
    const vatHeld = async () => 0 - Number((await one(
      `SELECT COALESCE(SUM(l.debit - l.credit), 0) AS n FROM journal_line l JOIN journal_entry e ON e.entry_id = l.entry_id
        WHERE e.status = 'validated' AND e.entity_id = $1 AND l.account_code = $2`, [ENTITY, vatAccount])).n);
    let vatAccount;
    const counting = (run) => isolated(async () => {
      await c.query("UPDATE corporate_entity SET deposit_vat = true WHERE entity_id = $1", [ENTITY]);
      ({ account: vatAccount } = await one(
        `SELECT tc.posts_credit_account AS account FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
          WHERE j.country_code = 'CM' AND tc.code = 'TVA_STD' AND tc.effective_to IS NULL`));
      await run(await vatHeld());
    });
    const NINE = { of: 9000000, vat: 161426 }; // 1,000,000 of it pays services, 161,426 is their VAT

    test("reversed after its invoice, the VAT it had declared comes off the State's account and is due on the invoice", counting(async (before) => {
      const file = await acceptedFile();
      const paid = await received(file, NINE.of);
      expect(await vatHeld() - before).toBe(NINE.vat);
      const id = await bill(file);
      expect(await vatHeld() - before).toBe(owner.VAT);
      await bounced(paid);
      expect(await owes(id)).toBe(TOTAL);
      expect(await vatHeld() - before).toBe(owner.VAT);
      expect(await accounts(file.clientId)).toEqual({ owes: TOTAL, held: 0 });
    }));

    test("credited and billed again, the VAT is counted once", counting(async (before) => {
      const file = await acceptedFile();
      await received(file, NINE.of);
      await credit(await bill(file));
      expect(await vatHeld() - before).toBe(NINE.vat);
      expect(await owes(await bill(file))).toBe(1385000);
      expect(await vatHeld() - before).toBe(owner.VAT);
    }));

    test("given back, its VAT goes back with the services it paid for", counting(async (before) => {
      const file = await acceptedFile();
      const { advance } = await received(file, NINE.of);
      await refunded(advance.advance_id, 400000);
      expect(await vatHeld() - before).toBe(Math.round(NINE.vat * 0.6));
      await refunded(advance.advance_id);
      expect(await vatHeld() - before).toBe(0);
      expect(await accounts(file.clientId)).toEqual({ owes: 0, held: 0 });
    }));
  });

  describe("more than its deposit invoice asks (INV-36)", () => {
    const ASKED = 5192500;
    test("it says how much is over, and is recorded once somebody says yes", isolated(async () => {
      const file = await acceptedFile();
      const { deposit_invoice_id: id, doc_number: number } = await deposits.issue(c, { dossierId: file.dossierId, amount: ASKED, issuedOn: today, actor });
      const entries = async () => Number((await one("SELECT count(*) AS n FROM journal_entry")).n);
      const before = await entries();
      const refusal = await received(file, TOTAL, { depositInvoiceId: id }).catch((e) => e);
      expect(refusal).toMatchObject({ code: "DEPOSIT_ABOVE_ASKED", status: 409, details: { left: ASKED, over: TOTAL - ASKED, doc_number: number } });
      expect(refusal.message).toMatch(/5,192,500/);
      expect(await entries()).toBe(before);
      await received(file, TOTAL, { depositInvoiceId: id, acceptOver: true });
      expect(await listed(file)).toMatchObject({ status: "PAID", received: TOTAL });
    }));

    test("what is left on it is what counts, and the exact amount asks nothing", isolated(async () => {
      const file = await acceptedFile();
      const { deposit_invoice_id: id } = await deposits.issue(c, { dossierId: file.dossierId, amount: ASKED, issuedOn: today, actor });
      await received(file, 5000000, { depositInvoiceId: id });
      await expect(received(file, 192501, { depositInvoiceId: id })).rejects.toMatchObject({ details: { left: 192500, over: 1 } });
      await received(file, 192500, { depositInvoiceId: id });
      expect(await listed(file)).toMatchObject({ status: "PAID" });
    }));
  });

  test("FEES is what the offer says, so the figures above are the owner's", () => expect(DUTIES + FEES * 1.1925).toBe(TOTAL));
});
