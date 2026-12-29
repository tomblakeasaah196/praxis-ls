"use strict";

/**
 * What a client is asked for once the money of a receipt moves, or a refund
 * comes back, against a REAL database (INV-53, INV-54, INV-55, INV-56).
 *
 * The same rule as a deposit's (deposits-follow-the-money): money that never
 * came is owed again, money we hold is not asked for, and money that came back
 * to us is the client's again. Each case ends on the two figures that must
 * agree: what the invoice asks for, and what the client's accounts say.
 *
 * The figures are the owner's example (helpers/owner-file.js). Everything
 * happens inside one transaction that is rolled back. Needs DATABASE_URL and
 * TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const { ownerFile } = require("./helpers/owner-file");
const { text } = require("../helpers/printed-paper");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the money of a receipt, and of a refund, once it moves (real Postgres)", () => {
  const bench = clientPapers();
  const owner = ownerFile(bench);
  const { ENTITY, actor, today, isolated, one, page, receive } = bench;
  const { TOTAL, DUTIES, acceptedFile, accepted, bill, credit, pay, owes, accounts } = owner;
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

  const got = (id) => svc.receipts.get(c, id);
  const entryOf = async (receiptId) => (await one("SELECT entry_id FROM payment_receipt WHERE receipt_id = $1", [receiptId])).entry_id;
  const reversalOf = async (entryId) => (await one("SELECT entry_id FROM journal_entry WHERE corrects_entry_id = $1", [entryId])).entry_id;
  /** The bank took the money back, said in Treasury or in Journals. */
  const inTreasury = (entryId) => treasury.reverseEntry(c, { accountId: bank.treasury_account_id, entryId, reason: "Returned unpaid", actor });
  const inJournals = (entryId) => journal.reverse(c, { entryId, reason: "Returned unpaid", actor });
  const paidByReceipt = async (file, amount) => {
    const id = await receive(file.clientId, amount);
    return { id, entryId: await entryOf(id) };
  };
  const ask = (sourceKind, sourceId, amount = null) => requests.requestPayment(c, { sourceKind, sourceId, amount, actor });
  /** Asked for, approved and paid out of the bank: the entry that took the money out. */
  async function refunded(sourceKind, sourceId, amount = null) {
    const cr = await ask(sourceKind, sourceId, amount);
    await c.query("UPDATE cash_request SET status = 'APPROVED' WHERE cash_request_id = $1", [cr.cash_request_id]);
    await requests.disburse(c, { id: cr.cash_request_id, treasuryAccountId: bank.treasury_account_id, entityId: ENTITY, entryDate: today, actor });
    const { entry_id: entryId } = await one("SELECT entry_id FROM cash_request_payment WHERE cash_request_id = $1", [cr.cash_request_id]);
    return { ...cr, amount: Number(cr.amount), entryId };
  }
  const reject = async (cr) => requests.transition(c, { id: cr.cash_request_id, to: "REJECTED", reason: "Not now", actor });
  const rowOf = async (file) => (await deposits.list(c, { dossier_id: file.dossierId }))[0];
  const refused = async (attempt, expected) => {
    await c.query("SAVEPOINT refused");
    await expect(attempt()).rejects.toMatchObject(expected);
    await c.query("ROLLBACK TO SAVEPOINT refused");
  };
  /** The file's own line: what was received on it, what is left to pay, what is paid ahead. */
  async function fileRow(file) {
    const { rows: [r] } = await byFile.listPaged(c, { dossier_id: file.dossierId });
    return { received: Number(r.received), left: Number(r.left_to_pay), ahead: Number(r.paid_ahead) };
  }
  const ageingOf = async (file) => (await svc.receipts.ageing(c, { clientId: file.clientId })).total;

  describe("a receipt reversed (INV-53)", () => {
    test("the invoice it paid asks for the money again, whichever screen reverses it", isolated(async () => {
      for (const undo of [inTreasury, inJournals]) {
        const file = await acceptedFile();
        const id = await bill(file);
        const paid = await paidByReceipt(file, TOTAL);
        expect(await owes(id)).toBe(0);
        await undo(paid.entryId);
        expect(await owes(id)).toBe(TOTAL);
        expect(await accounts(file.clientId)).toEqual({ owes: TOTAL, held: 0 });
        expect(await ageingOf(file)).toBe(TOTAL);
        expect(await fileRow(file)).toEqual({ received: 0, left: TOTAL, ahead: 0 });
      }
    }));

    test("the receipt says it was reversed, has nothing left, and pays nothing more", isolated(async () => {
      const file = await acceptedFile();
      const paid = await paidByReceipt(file, 12000000);
      const id = await bill(file);
      expect(await got(paid.id)).toMatchObject({ status: "POSTED_LOCKED", left_to_use: 12000000 });
      await inTreasury(paid.entryId);
      expect(await got(paid.id)).toMatchObject({ status: "REVERSED", left_to_use: 0, open_invoices: [] });
      expect((await svc.receipts.list(c, { client_id: file.clientId }))[0]).toMatchObject({ status: "REVERSED", left_to_use: 0 });
      await refused(() => svc.receipts.allocate(c, { receiptId: paid.id, invoiceId: id, actor }), { code: "RECEIPT_REVERSED", status: 409 });
      // It arrived after all: recorded again, never by reversing the reversal.
      await refused(async () => inJournals(await reversalOf(paid.entryId)), { code: "RECEIPT_REVERSED", status: 409 });
      await receive(file.clientId, TOTAL);
      expect(await owes(id)).toBe(0);
      expect(await accounts(file.clientId)).toEqual({ owes: 0, held: 0 });
    }));

    test("the Control Tower, the service's page and the client's page count it no more", isolated(async () => {
      const file = await acceptedFile();
      await bill(file);
      const money = at("dashboard/kpi_catalog/money");
      const commercial = at("operations/service_type/service_type_commercial.repo");
      const { clientDossier } = at("master/party-360.service");
      const { service_type_id: serviceTypeId } = await one("SELECT service_type_id FROM dossier WHERE dossier_id = $1", [file.dossierId]);
      const num = async (_c, sql, params) => Number(((await c.query(sql, params)).rows[0] || {}).n || 0);
      const seen = async () => ({
        month: (await money.values(c, { num, count: num, ratio: async () => null })).cash_collected,
        service: Number(((await commercial.summary(c, serviceTypeId)).collections.find((r) => r.currency === "XAF") || {}).collected || 0),
      });
      const before = await seen();
      const paid = await paidByReceipt(file, TOTAL);
      expect(await seen()).toEqual({ month: before.month + TOTAL, service: before.service + TOTAL });
      await inTreasury(paid.entryId);
      expect(await seen()).toEqual(before);
      const page360 = await clientDossier(c, { partyId: file.clientId, canSeeFinancials: true });
      expect(page360.receipts).toEqual([expect.objectContaining({ receipt_id: paid.id, status: "REVERSED" })]);
      expect(page360.gl_parity).toMatchObject({ flagged: false });
    }));

    test("a deposit nobody needed takes its place on the invoice", isolated(async () => {
      const file = await acceptedFile();
      const id = await bill(file);
      const paid = await paidByReceipt(file, TOTAL);
      await pay(file, 9000000, { treasuryCoa: bank.coa_code });
      expect(await accounts(file.clientId)).toEqual({ owes: 0, held: 9000000 });
      await inTreasury(paid.entryId);
      expect(await owes(id)).toBe(1385000);
      expect(await accounts(file.clientId)).toEqual({ owes: 1385000, held: 0 });
    }));

    test("money of it given back to the client did arrive, so it cannot be reversed", isolated(async () => {
      const file = await acceptedFile();
      const id = await bill(file);
      const paid = await paidByReceipt(file, TOTAL);
      const note = await credit(id, [owner.lines({ services: 0, disbursement: 1000000 })[0]]);
      const asked = await ask("CLIENT_REFUND", note);
      await refused(() => inTreasury(paid.entryId), { code: "RECEIPT_REFUND_ASKED", status: 409 });
      await reject(asked);
      await refunded("CLIENT_REFUND", note);
      await refused(() => inTreasury(paid.entryId), { code: "RECEIPT_REFUNDED", status: 409 });
    }));

    /** A receipt of a client merged into another since, used on an invoice of the one that stays: the money moved between their accounts. */
    async function mergedAndPaid() {
      const { merge } = at("master/party_merge/party_merge.service");
      const gone = await acceptedFile();
      const kept = await acceptedFile();
      const paid = await paidByReceipt(gone, TOTAL);
      const { own } = await one("SELECT coa_aux_account AS own FROM client_master WHERE client_id = $1", [gone.clientId]);
      await at("master/party-accounting.service").allocateAux(c, { kind: "client", partyId: kept.clientId });
      await merge(c, { kind: "client", survivorId: kept.clientId, loserId: gone.clientId, actor });
      const id = await bill(kept);
      await svc.receipts.allocate(c, { receiptId: paid.id, invoiceId: id, actor });
      expect(await owes(id)).toBe(0);
      const onOldAccount = async () => Number((await one(
        "SELECT COALESCE(SUM(l.debit - l.credit), 0) AS n FROM journal_line l JOIN journal_entry e ON e.entry_id = l.entry_id WHERE e.status = 'validated' AND l.account_code = $1", [own])).n);
      expect([(await accounts(kept.clientId)).owes, await onOldAccount()]).toEqual([0, 0]);
      return { kept, paid, id, onOldAccount };
    }

    test("a merged client's money that had moved to the invoice's account goes back with it", isolated(async () => {
      const { kept, paid, id, onOldAccount } = await mergedAndPaid();
      await inTreasury(paid.entryId);
      expect(await owes(id)).toBe(TOTAL);
      expect([(await accounts(kept.clientId)).owes, await onOldAccount()]).toEqual([TOTAL, 0]);
    }));

    test("and so it does when a credit note frees it, until the invoice made again takes it", isolated(async () => {
      const { kept, paid, id, onOldAccount } = await mergedAndPaid();
      await credit(id);
      expect([(await accounts(kept.clientId)).owes, await onOldAccount()]).toEqual([0, -TOTAL]);
      expect((await got(paid.id)).left_to_use).toBe(TOTAL);
      expect(await owes(await bill(kept))).toBe(0);
      expect([(await accounts(kept.clientId)).owes, await onOldAccount()]).toEqual([0, 0]);
    }));
  });

  describe("an invoice paid by a receipt, then credited (INV-54)", () => {
    test("credited in full and made again, the new one asks only for the rest, before and after it is posted", isolated(async () => {
      const file = await acceptedFile();
      const first = await bill(file);
      const paid = await paidByReceipt(file, 9000000);
      await credit(first);
      expect(await owes(first)).toBe(0);
      expect(await got(paid.id)).toMatchObject({ left_to_use: 9000000, allocations: [] });
      expect(await fileRow(file)).toEqual({ received: 9000000, left: 0, ahead: 9000000 });

      const { doc_number: number } = await got(paid.id);
      const draft = await owner.draft(file);
      const shown = await svc.invoices.previewTotals(c, { invoiceId: draft });
      expect(shown).toMatchObject({ net_due: 1385000, deposits: [{ kind: "RECEIPT", number, amount: 9000000, vat: 0 }] });
      const { explained } = require("./helpers/settled-file");
      await svc.invoices.submit(c, { invoiceId: await explained(c, draft), entryDate: today, actor });
      expect(await owes(draft)).toBe(1385000);
      expect(await accounts(file.clientId)).toEqual({ owes: 1385000, held: 0 });
      expect(await fileRow(file)).toEqual({ received: 9000000, left: 1385000, ahead: 0 });
      expect(await got(paid.id)).toMatchObject({ left_to_use: 0, allocations: [{ invoice_id: draft, amount: "9000000.00" }] });
      // And so does the paper the client is sent.
      const printed = text((await page("FINAL_INVOICE", draft)).html);
      expect(printed).toMatch(/1 385 000/);
      expect(printed).toContain(number);
      // The receipt's own says what it pays today, once.
      expect((await page("PAYMENT_RECEIPT", paid.id)).data.allocations).toEqual([expect.objectContaining({ amount: 9000000 })]);

      // The bank takes it back afterwards: the new one asks for it all, on the same paper.
      await inTreasury(paid.entryId);
      expect(await owes(draft)).toBe(TOTAL);
      expect(await accounts(file.clientId)).toEqual({ owes: TOTAL, held: 0 });
      expect(text((await page("FINAL_INVOICE", draft)).html)).toMatch(/1 385 000/);
    }));

    test("credited in part, only what the invoice no longer needs is free, the last money received first", isolated(async () => {
      const file = await acceptedFile();
      const id = await bill(file);
      const first = await paidByReceipt(file, 9000000);
      const last = await paidByReceipt(file, 1385000);
      await c.query("UPDATE payment_receipt SET received_on = received_on - 3 WHERE receipt_id = $1", [first.id]);
      const [duty] = owner.lines();
      await credit(id, [{ ...duty, unit_price: 2000000 }]);
      expect(await owes(id)).toBe(0);
      expect(await got(last.id)).toMatchObject({ left_to_use: 1385000, allocations: [] });
      expect(await got(first.id)).toMatchObject({ left_to_use: 615000, allocations: [{ invoice_id: id, amount: "8385000.00" }] });
      expect(await accounts(file.clientId)).toEqual({ owes: -2000000, held: 0 });
    }));

    test("it is used at once on what the same file still owes, and never on another file", isolated(async () => {
      const file = await acceptedFile();
      const first = await bill(file);
      const paid = await paidByReceipt(file, TOTAL);
      file.quotationId = await accepted(file, { disbursement: 0, services: 1000000 });
      const second = await bill(file, { disbursement: 0, services: 1000000 }); // 1,192,500
      const other = await bench.newFile("SEA_FREIGHT_IMPORT", {}, file.clientId);
      const elsewhere = await bill({ ...other, quotationId: await accepted(other, { disbursement: 500000, services: 0 }) }, { disbursement: 500000, services: 0 });
      expect(await owes(second)).toBe(1192500);
      await credit(first);
      expect(await owes(second)).toBe(0);
      expect((await got(paid.id)).left_to_use).toBe(TOTAL - 1192500);
      expect(await owes(elsewhere)).toBe(500000);
    }));

    test("a deposit gets its part back first, then the receipt, and the new invoice takes both", isolated(async () => {
      const file = await acceptedFile();
      await pay(file, 5000000, { treasuryCoa: bank.coa_code });
      const first = await bill(file);
      const paid = await paidByReceipt(file, 4000000);
      expect(await owes(first)).toBe(1385000);
      await credit(first);
      expect(await accounts(file.clientId)).toEqual({ owes: -4000000, held: 5000000 });
      expect((await got(paid.id)).left_to_use).toBe(4000000);
      const again = await bill(file);
      expect(await owes(again)).toBe(1385000);
      expect(await accounts(file.clientId)).toEqual({ owes: 1385000, held: 0 });
    }));

    test("money received before any invoice still waits for somebody to use it", isolated(async () => {
      const file = await acceptedFile();
      const paid = await paidByReceipt(file, 9000000);
      const id = await bill(file);
      expect(await owes(id)).toBe(TOTAL);
      expect((await got(paid.id)).left_to_use).toBe(9000000);
    }));

    /** 11,385,000 received: 10,385,000 pays the file's invoice, 1,000,000 was never on one. */
    const SMALL = { disbursement: 0, services: 1000000 }; // 1,192,500
    async function withMillionLeft() {
      const file = await acceptedFile();
      const first = await bill(file);
      const paid = await paidByReceipt(file, TOTAL + 1000000);
      expect((await got(paid.id)).left_to_use).toBe(1000000);
      const more = async () => {
        file.quotationId = await accepted(file, SMALL);
        return bill(file, SMALL);
      };
      return { file, first, paid, more };
    }

    test("what was never on one of the file's invoices still waits for somebody, once the freed part is used", isolated(async () => {
      const { file, first, paid, more } = await withMillionLeft();
      await credit(first);
      const again = await bill(file);
      expect(await owes(again)).toBe(0);
      expect((await got(paid.id)).left_to_use).toBe(1000000);
      expect(await fileRow(file)).toEqual({ received: TOTAL, left: 0, ahead: 0 });
      const second = await more();
      expect(await owes(second)).toBe(1192500);
      expect((await got(paid.id)).left_to_use).toBe(1000000);
      expect(await fileRow(file)).toEqual({ received: TOTAL, left: 1192500, ahead: 0 });
      // Credited again, it is freed again: used once more, and no more than that.
      await credit(again);
      expect(await owes(second)).toBe(0);
      expect((await got(paid.id)).left_to_use).toBe(TOTAL + 1000000 - 1192500);
      expect(await fileRow(file)).toEqual({ received: TOTAL, left: 0, ahead: TOTAL - 1192500 });
    }));

    test("nor is it used while the freed part is kept for a refund, or once it was given back", isolated(async () => {
      for (const give of [ask, refunded]) {
        const { first, paid, more } = await withMillionLeft();
        await give("CLIENT_REFUND", await credit(first), TOTAL);
        expect((await got(paid.id)).left_to_use).toBe(1000000);
        expect(await owes(await more())).toBe(1192500);
        expect((await got(paid.id)).left_to_use).toBe(1000000);
        // Placed by a person, then freed: the file's own from then on.
        const [open] = (await got(paid.id)).open_invoices;
        await svc.receipts.allocate(c, { receiptId: paid.id, invoiceId: open.invoice_id, actor });
        expect(await owes(open.invoice_id)).toBe(192500);
        await credit(open.invoice_id, owner.lines(SMALL));
        expect(await owes(await more())).toBe(192500);
      }
    }));

    test("put by a person on another file, it is that file's: the first one claims it no more", isolated(async () => {
      const { file, first, paid, more } = await withMillionLeft();
      await credit(first);
      const other = await bench.newFile("SEA_FREIGHT_IMPORT", {}, file.clientId);
      const there = await bill({ ...other, quotationId: await accepted(other) });
      await svc.receipts.allocate(c, { receiptId: paid.id, invoiceId: there, actor });
      expect(await owes(there)).toBe(0);
      expect((await got(paid.id)).left_to_use).toBe(1000000);
      // The 1,000,000 nobody had placed went first: that much is still the first file's.
      expect(await fileRow(file)).toEqual({ received: 1000000, left: 0, ahead: 1000000 });
      await credit(there);
      expect((await fileRow(other)).ahead).toBe(TOTAL);
      expect((await fileRow(file)).ahead).toBe(1000000);
      expect(await owes(await more())).toBe(192500);
    }));

    test("a refund on one file keeps that file's money, and the other file's next invoice still uses its own", isolated(async () => {
      const file = await acceptedFile();
      const first = await bill(file);
      const paid = await paidByReceipt(file, TOTAL);
      await c.query("UPDATE payment_receipt SET received_on = received_on - 3 WHERE receipt_id = $1", [paid.id]);
      const other = await bench.newFile("SEA_FREIGHT_IMPORT", {}, file.clientId);
      const there = await bill({ ...other, quotationId: await accepted(other) });
      const late = await paidByReceipt(file, TOTAL);
      expect(await owes(there)).toBe(0);
      await credit(first);
      await ask("CLIENT_REFUND", await credit(there), TOTAL);
      expect([(await got(paid.id)).left_to_use, (await got(late.id)).left_to_use]).toEqual([TOTAL, 0]);
      expect(await owes(await bill(file))).toBe(0);
    }));

    test("asked back by the client, it is kept for them; refused, the file's invoice uses it", isolated(async () => {
      const file = await acceptedFile();
      const first = await bill(file);
      const paid = await paidByReceipt(file, 9000000);
      const note = await credit(first);
      const cr = await ask("CLIENT_REFUND", note);
      expect(Number(cr.amount)).toBe(9000000);
      expect((await got(paid.id)).left_to_use).toBe(0);
      const again = await bill(file);
      expect(await owes(again)).toBe(TOTAL);
      await reject(cr);
      expect(await owes(again)).toBe(1385000);
      expect(await accounts(file.clientId)).toEqual({ owes: 1385000, held: 0 });
      expect((await svc.credits.get(c, note)).refundable).toBe(0);
    }));
  });

  describe("a refund whose payment is reversed (INV-55)", () => {
    test("a deposit is the client's again: held in the books, on the screen, and offered to be refunded", isolated(async () => {
      const file = await acceptedFile();
      const { advance } = await pay(file, 9000000, { treasuryCoa: bank.coa_code });
      const paid = await refunded("DEPOSIT_REFUND", advance.advance_id);
      expect(await rowOf(file)).toMatchObject({ refunded: 9000000, refundable: [] });
      await inTreasury(paid.entryId);
      expect(await accounts(file.clientId)).toEqual({ owes: 0, held: 9000000 });
      expect(await rowOf(file)).toMatchObject({ refunded: 0, refundable: [expect.objectContaining({ advance_id: advance.advance_id, left: 9000000 })] });
      // It left after all: asked for and paid again, never by reversing the reversal.
      await refused(async () => inJournals(await reversalOf(paid.entryId)), { code: "PAYMENT_REVERSED", status: 409 });
      expect((await refunded("DEPOSIT_REFUND", advance.advance_id)).amount).toBe(9000000);
      expect(await rowOf(file)).toMatchObject({ refunded: 9000000, refundable: [] });
      expect(await accounts(file.clientId)).toEqual({ owes: 0, held: 0 });
    }));

    test("the file's unpaid invoice uses it, and the deposit can be reversed like any other", isolated(async () => {
      const file = await acceptedFile();
      const { advance, entry } = await pay(file, 9000000, { treasuryCoa: bank.coa_code });
      const paid = await refunded("DEPOSIT_REFUND", advance.advance_id);
      const id = await bill(file);
      expect(await owes(id)).toBe(TOTAL);
      await inTreasury(paid.entryId);
      expect(await owes(id)).toBe(1385000);
      expect(await accounts(file.clientId)).toEqual({ owes: 1385000, held: 0 });
      await inTreasury(entry.entry_id);
      expect(await owes(id)).toBe(TOTAL);
      expect(await accounts(file.clientId)).toEqual({ owes: TOTAL, held: 0 });
    }));

    test("the VAT the refund took off the State's account is due again", isolated(async () => {
      await c.query("UPDATE corporate_entity SET deposit_vat = true WHERE entity_id = $1", [ENTITY]);
      const vatHeld = async () => 0 - Number((await one(
        `SELECT COALESCE(SUM(l.debit - l.credit), 0) AS n FROM journal_line l JOIN journal_entry e ON e.entry_id = l.entry_id
          WHERE e.status = 'validated' AND e.entity_id = $1 AND l.account_code = (
            SELECT tc.posts_credit_account FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
             WHERE j.country_code = 'CM' AND tc.code = 'TVA_STD' AND tc.effective_to IS NULL)`, [ENTITY])).n);
      const before = await vatHeld();
      const file = await acceptedFile();
      const { advance } = await pay(file, 9000000, { treasuryCoa: bank.coa_code }); // 1,000,000 pays services: 161,426 of VAT
      const some = await refunded("DEPOSIT_REFUND", advance.advance_id, 400000);
      const rest = await refunded("DEPOSIT_REFUND", advance.advance_id);
      expect(await vatHeld()).toBe(before);
      await inTreasury(rest.entryId);
      expect(await vatHeld() - before).toBe(Math.round(161426 * 0.6));
      await inTreasury(some.entryId);
      expect(await vatHeld() - before).toBe(161426);
      expect(await accounts(file.clientId)).toEqual({ owes: 0, held: 9000000 - 161426 });
      // Nothing of the services is lost to the invoice that comes after.
      expect(await owes(await bill(file))).toBe(1385000);
      expect(await vatHeld() - before).toBe(owner.VAT);
      expect(await accounts(file.clientId)).toEqual({ owes: 1385000, held: 0 });
    }));

    test("the same for the refund of a credit note", isolated(async () => {
      const file = await acceptedFile();
      const id = await bill(file);
      await paidByReceipt(file, TOTAL);
      const [duty] = owner.lines();
      const note = await credit(id, [{ ...duty, unit_price: 1000000 }]);
      const paid = await refunded("CLIENT_REFUND", note);
      expect(paid.amount).toBe(1000000);
      expect((await svc.credits.get(c, note)).refundable).toBe(0);
      expect(await fileRow(file)).toEqual({ received: TOTAL - 1000000, left: 0, ahead: 0 });
      await inTreasury(paid.entryId);
      expect(await fileRow(file)).toEqual({ received: TOTAL, left: 0, ahead: 1000000 });
      expect(await accounts(file.clientId)).toEqual({ owes: -1000000, held: 0 });
      expect((await svc.credits.get(c, note)).refundable).toBe(1000000);
      await refused(async () => inJournals(await reversalOf(paid.entryId)), { code: "PAYMENT_REVERSED", status: 409 });
      expect((await refunded("CLIENT_REFUND", note)).amount).toBe(1000000);
      expect(await accounts(file.clientId)).toEqual({ owes: 0, held: 0 });
    }));
  });

  describe("what is left to deduct while a refund waits (INV-56)", () => {
    test("the register takes off what is kept for the refund, and says how much that is", isolated(async () => {
      const file = await acceptedFile();
      const { advance } = await pay(file, 2000000, { treasuryCoa: bank.coa_code });
      const before = await deposits.totals(c);
      expect(await rowOf(file)).toMatchObject({ left_to_deduct: 2000000, kept_for_refund: 0 });
      const cr = await ask("DEPOSIT_REFUND", advance.advance_id, 1500000);
      expect(await rowOf(file)).toMatchObject({ received: 2000000, left_to_deduct: 500000, kept_for_refund: 1500000, refunded: 0 });
      const now = await deposits.totals(c);
      expect(now.held_amount - before.held_amount).toBe(-1500000);
      expect(now.kept_amount - before.kept_amount).toBe(1500000);
      const shown = await svc.invoices.previewTotals(c, { invoiceId: await owner.draft(file) });
      expect(shown.net_due).toBe(TOTAL - 500000);
      await c.query("UPDATE cash_request SET status = 'APPROVED' WHERE cash_request_id = $1", [cr.cash_request_id]);
      await requests.disburse(c, { id: cr.cash_request_id, treasuryAccountId: bank.treasury_account_id, entityId: ENTITY, entryDate: today, actor });
      expect(await rowOf(file)).toMatchObject({ left_to_deduct: 500000, kept_for_refund: 0, refunded: 1500000 });
    }));
  });

  test("DUTIES is what the offer says, so the figures above are the owner's", () => expect(DUTIES).toBe(8000000));
});
