"use strict";

/**
 * The VAT in a client's deposit, against a REAL database (BIL-03, KB §8.1).
 *
 * It was booked whole on the client's advance account, with no VAT, even when it
 * paid for our own services. For a company that turned it on, the deposit pays
 * the disbursements of its file first, then the services with their VAT, which
 * is declared the day the money arrives; the final invoice takes it off. Off,
 * which is how every company starts, not a figure moves.
 *
 * The figures are the owner's example: 8,000,000 of disbursements, 2,000,000 of
 * services and 385,000 of VAT. Everything happens inside one transaction that is
 * rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const { box, summary } = require("../helpers/printed-paper");
const { explained } = require("./helpers/settled-file");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const DUTIES = 8000000;
const FEES = 2000000;
const VAT = 385000;
const TOTAL = DUTIES + FEES + VAT;

d("the VAT in a client's deposit (real Postgres)", () => {
  const bench = clientPapers();
  const { ENTITY, actor, tag, today, templates, isolated, one, newFile, quote, send } = bench;
  let c;
  let svc;
  let fee;
  let duties;
  const month = { entity_id: ENTITY, from: today, to: today };
  const tax = require("../../src/modules/finance/tax_declaration/tax_declaration.service");

  beforeAll(async () => {
    ({ c, svc, fee } = await bench.open());
    ({ dictionary_item_id: duties } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, 'Customs Duties', 'Droits de douane', 'DISBURSEMENT', 'disbursement', 'CUSTOMS', 'UNIT', true, true, true, 'XAF') RETURNING dictionary_item_id`, [`#D${tag}`]));
    await c.query(
      "INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, is_disbursement) VALUES ($1, 'sale', '4111', '4731', true)", [duties]);
  }, 60000);
  afterAll(bench.close);

  const counting = (on) => c.query("UPDATE corporate_entity SET deposit_vat = $2 WHERE entity_id = $1", [ENTITY, on]);
  const stdVat = async () => (await one(
    `SELECT tc.tax_code_id AS id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
      WHERE j.country_code = 'CM' AND tc.code = 'TVA_STD' AND tc.effective_to IS NULL`)).id;
  const chargesOf = async ({ passedOn = DUTIES, fees = FEES } = {}) => [
    ...(passedOn ? [{ dictionary_item_id: duties, label: "Customs Duties", qty: 1, unit_price: passedOn, is_disbursement: true }] : []),
    ...(fees ? [{ dictionary_item_id: fee, label: "Clearance", qty: 1, unit_price: fees, tax_code_id: await stdVat() }] : []),
  ];

  /** A file whose client accepted the offer. */
  async function acceptedFile() {
    const file = await newFile("SEA_FREIGHT_IMPORT", {});
    const id = await quote({ client_id: file.clientId, dossier_id: file.dossierId, lines: (await chargesOf()).map((l) => ({ ...l, unit_cost: l.is_disbursement ? l.unit_price : 0 })) });
    await send(id);
    await svc.quotations.accept(c, { id, how: "TOLD", actor });
    return { ...file, quotationId: id };
  }
  const deposit = async (file, amount, on = null) =>
    (await svc.advances.recordPayment(c, { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, amount, entryDate: today, sourceDocRef: "slip", actor, depositInvoiceId: on && on.deposit_invoice_id })).advance;
  async function bill(file, lines) {
    const { invoice_id: id } = await svc.invoices.createDraft(c, {
      entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, quotationId: file.quotationId, lines: lines || (await chargesOf()), actor,
      override: { reason: "The amounts really paid for this file" },
    });
    await svc.invoices.submit(c, { invoiceId: await explained(c, id), entryDate: today, actor });
    return one("SELECT * FROM invoice WHERE invoice_id = $1", [id]);
  }

  const vatReturn = async () => (await tax.vatReturn(c, month)).output_vat;
  /** What the VAT return of the period gains while `work` runs. */
  async function declaredBy(work) {
    const before = await vatReturn();
    const result = await work();
    return { declared: Math.round((await vatReturn()) - before), result };
  }
  /** Every entry on the client's accounts, by account family, and whether each balances. */
  async function books(file) {
    const { rows } = await c.query(
      `SELECT LEFT(jl.account_code, 4) AS family, SUM(jl.credit - jl.debit)::float AS credit
         FROM journal_line jl JOIN client_master m ON jl.account_code IN (m.coa_aux_account, m.coa_advance_account)
        WHERE m.client_id = $1 GROUP BY 1 ORDER BY 1`, [file.clientId]);
    const { n } = await one(
      `SELECT count(*)::int AS n FROM (SELECT entry_id FROM journal_line GROUP BY entry_id HAVING SUM(debit) <> SUM(credit)) unbalanced`);
    expect(n).toBe(0);
    const of = Object.fromEntries(rows.map((r) => [r.family, r.credit]));
    return { advance: of["4191"] || 0, owes: 0 - (of["4111"] || 0) };
  }
  const figures = (inv) => ({ total: Number(inv.total_ttc), deducted: Number(inv.advance_applied), vat: Number(inv.advance_vat) });

  describe("turned on", () => {
    test.each([
      [5192500, 0, 0],
      [9000000, 1000000, 161426],
      [10385000, 2385000, 385000],
    ])("%d received: services %d, VAT %d, and the final invoice declares the rest", (amount, service, vat) => isolated(async () => {
      await counting(true);
      const file = await acceptedFile();
      const { declared, result: advance } = await declaredBy(() => deposit(file, amount));
      expect(declared).toBe(vat);
      expect([Number(advance.amount), Number(advance.service_amount), Number(advance.vat_amount)]).toEqual([amount, service, vat]);
      expect(await books(file)).toEqual({ advance: amount - vat, owes: 0 });

      const { declared: after, result: invoice } = await declaredBy(() => bill(file));
      expect(after).toBe(VAT - vat);
      expect(figures(invoice)).toEqual({ total: TOTAL, deducted: amount, vat });
      expect(await books(file)).toEqual({ advance: 0, owes: TOTAL - amount });
    })());

    test("a second deposit goes on where the first stopped; the invoice takes both off with their VAT", isolated(async () => {
      await counting(true);
      const file = await acceptedFile();
      expect((await declaredBy(() => deposit(file, 5192500))).declared).toBe(0);
      expect((await declaredBy(() => deposit(file, 5192500))).declared).toBe(VAT);
      const { declared, result } = await declaredBy(() => bill(file));
      expect(declared).toBe(0);
      expect(figures(result)).toEqual({ total: TOTAL, deducted: TOTAL, vat: VAT });
      expect(await books(file)).toEqual({ advance: 0, owes: 0 });
    }));

    test("two deposits that each pay for services add up to the quotation's VAT", isolated(async () => {
      await counting(true);
      const file = await acceptedFile();
      const first = await deposit(file, 9000000);
      const second = await deposit(file, 1385000);
      expect(Number(first.vat_amount) + Number(second.vat_amount)).toBe(VAT);
      expect(figures(await bill(file)).vat).toBe(VAT);
      expect(await books(file)).toEqual({ advance: 0, owes: 0 });
    }));

    test("the disbursements billed first leave the VAT for the invoice of the services", isolated(async () => {
      await counting(true);
      const file = await acceptedFile();
      await deposit(file, 9000000);
      const first = await declaredBy(async () => bill(file, await chargesOf({ fees: 0 })));
      expect([first.declared, figures(first.result)]).toEqual([0, { total: DUTIES, deducted: DUTIES, vat: 0 }]);
      const second = await declaredBy(async () => bill(file, await chargesOf({ passedOn: 0 })));
      expect([second.declared, figures(second.result)]).toEqual([VAT - 161426, { total: FEES + VAT, deducted: 1000000, vat: 161426 }]);
      expect(await books(file)).toEqual({ advance: 0, owes: FEES + VAT - 1000000 });
    }));

    test("a credit note for the whole invoice gives the deposit back as it came, with the VAT declared the day it arrived (INV-30)", isolated(async () => {
      await counting(true);
      const file = await acceptedFile();
      const { declared } = await declaredBy(async () => {
        await deposit(file, 9000000);
        const invoice = await bill(file);
        const note = await svc.credits.createDraft(c, {
          entityId: ENTITY, reversesInvoiceId: invoice.invoice_id, actor,
          lines: [{ dictionary_item_id: duties, label: "Customs Duties", amount: DUTIES }, { dictionary_item_id: fee, label: "Clearance", amount: FEES }],
        });
        await svc.credits.post(c, { creditNoteId: note.invoice_id, entryDate: today, actor });
      });
      expect(declared).toBe(161426);
      expect(await books(file)).toEqual({ advance: 9000000 - 161426, owes: 0 });
    }));

    test("beyond the quotation no VAT is counted; the client's money stays on their account", isolated(async () => {
      await counting(true);
      const file = await acceptedFile();
      const { declared } = await declaredBy(() => deposit(file, TOTAL + 615000));
      expect(declared).toBe(VAT);
      expect(figures(await bill(file))).toEqual({ total: TOTAL, deducted: TOTAL, vat: VAT });
      expect(await books(file)).toEqual({ advance: 615000, owes: 0 });
    }));

    test("the window says what it covers before it is recorded, and the preview of the invoice what it takes off", isolated(async () => {
      await counting(true);
      const file = await acceptedFile();
      const asked = { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, amount: 9000000, entryDate: today };
      expect(await svc.advances.preview(c, asked)).toEqual({ counted: true, disbursement: DUTIES, service: 1000000, vat: 161426, beyond: 0 });
      await deposit(file, 9000000);
      const draft = await svc.invoices.createDraft(c, { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, quotationId: file.quotationId, lines: await chargesOf(), actor });
      expect(await svc.invoices.previewTotals(c, { invoiceId: draft.invoice_id })).toMatchObject({ advance_applied: 9000000, advance_vat: 161426, net_due: 1385000 });
    }));

    test("a file with no accepted quotation is refused: nobody can say what the money pays for", isolated(async () => {
      await counting(true);
      const file = await newFile("SEA_FREIGHT_IMPORT", {});
      await expect(deposit(file, 1000000)).rejects.toMatchObject({ code: "QUOTATION_REQUIRED", status: 422 });
    }));

    test("the receipt says what the deposit covers, and the invoice the VAT already declared", isolated(async () => {
      await counting(true);
      const file = await acceptedFile();
      const advance = await deposit(file, 9000000);
      const invoice = await bill(file);
      const sheet = async (docType, recordId, language) => (await templates.drawSheet(c, { docType, recordId, language })).html;
      const receipt = await sheet("PROFORMA_ADVANCE", advance.advance_id, "en");
      expect([box(receipt, "Disbursements"), box(receipt, "Services Before VAT"), box(receipt, "VAT")]).toEqual(["8 000 000", "838 574", "161 426"]);
      expect(await sheet("PROFORMA_ADVANCE", advance.advance_id, "fr")).toContain("Débours");
      expect(receipt).toContain("covers disbursements first");
      const billed = await sheet("FINAL_INVOICE", invoice.invoice_id, "en");
      expect(summary(billed).slice(-3)).toEqual([["Deposits Received Before VAT (FCFA)", "-8 838 574"], ["VAT Already Declared (FCFA)", "-161 426"], ["Left to Pay (FCFA)", "1 385 000"]]);
    }));
  });

  describe("turned on, whatever the file has been offered and whatever order the money comes in (INV-44)", () => {
    const deposits = require("../../src/modules/finance/deposit_invoice/deposit_invoice.service");
    /** The storage of the goods, offered apart: 400,000 of services and 77,000 of VAT. */
    const STORAGE = 477000;
    const STORAGE_VAT = 77000;

    /** The file's first offer, accepted, then a second one for the storage. */
    async function twoOffers() {
      const file = await acceptedFile();
      const storage = await quote({ client_id: file.clientId, dossier_id: file.dossierId, lines: (await chargesOf({ passedOn: 0, fees: 400000 })).map((l) => ({ ...l, unit_cost: 0 })) });
      await send(storage);
      await svc.quotations.accept(c, { id: storage, how: "TOLD", actor });
      return { ...file, storageId: storage };
    }
    const ask = (file, amount, over = {}) => deposits.issue(c, { dossierId: file.dossierId, amount, issuedOn: today, actor, ...over });
    const covers = (it) => [it.disbursement_amount, it.service_amount];
    /** What a deposit received on its paper pays for, and the VAT it declares. */
    async function paid(file, amount, on = null, over = {}) {
      const { declared, result } = await declaredBy(() => svc.advances.recordPayment(c, {
        entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, amount, entryDate: today, sourceDocRef: "slip", actor, depositInvoiceId: on && on.deposit_invoice_id, ...over,
      }));
      const { advance } = result;
      expect(Number(advance.vat_amount)).toBe(declared);
      return [Number(advance.disbursement_amount), Number(advance.service_amount), declared];
    }

    test("two accepted quotations: each deposit pays for the one it was asked on, whichever comes first", isolated(async () => {
      await counting(true);
      const file = await twoOffers();
      const first = await ask(file, 9000000, { quotationId: file.quotationId });
      const storage = await ask(file, STORAGE, { quotationId: file.storageId });
      expect([covers(first), covers(storage)]).toEqual([[DUTIES, 1000000], [0, STORAGE]]);
      expect(await paid(file, STORAGE, storage)).toEqual([0, STORAGE, STORAGE_VAT]);
      expect(await paid(file, 9000000, first)).toEqual([DUTIES, 1000000, 161426]);
      // The rest of the first offer, asked for later: its own VAT, not the storage's again.
      const rest = await ask(file, 1385000, { quotationId: file.quotationId });
      expect(await paid(file, 1385000, rest)).toEqual([0, 1385000, VAT - 161426]);
    }));

    test("money for the whole file, asked on no paper, pays for both; more than both pays for nothing yet", isolated(async () => {
      await counting(true);
      const file = await twoOffers();
      const window = { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, amount: TOTAL + STORAGE, entryDate: today };
      expect(await svc.advances.preview(c, window)).toEqual({ counted: true, disbursement: DUTIES, service: 2385000 + STORAGE, vat: VAT + STORAGE_VAT, beyond: 0 });
      expect(await paid(file, TOTAL + STORAGE)).toEqual([DUTIES, 2385000 + STORAGE, VAT + STORAGE_VAT]);
      expect(await paid(file, 100000)).toEqual([0, 0, 0]);
    }));

    test("the other offer has no rate: it stops only the money that would pay for it", isolated(async () => {
      await counting(true);
      const file = await twoOffers();
      await c.query("UPDATE quotation SET currency = 'USD', fx_rate = NULL WHERE quotation_id = $1", [file.storageId]);
      const it = await ask(file, TOTAL, { quotationId: file.quotationId });
      expect(await paid(file, TOTAL, it)).toEqual([DUTIES, 2385000, VAT]);
      const more = await c.query("INSERT INTO deposit_invoice (doc_number, entity_id, client_id, dossier_id, quotation_id, amount, issued_on) SELECT 'IT-MORE', entity_id, client_id, dossier_id, quotation_id, 100000, issued_on FROM deposit_invoice WHERE deposit_invoice_id = $1 RETURNING deposit_invoice_id", [it.deposit_invoice_id]);
      await expect(paid(file, 100000, more.rows[0])).rejects.toMatchObject({ code: "QUOTATION_NO_RATE" });
    }));

    test("one offer billed leaves the other its VAT, and the file declares each once", isolated(async () => {
      await counting(true);
      const file = await twoOffers();
      const storage = await ask(file, STORAGE, { quotationId: file.storageId });
      expect((await declaredBy(() => bill(file))).declared).toBe(VAT);
      // The file's invoice is out and not paid: the deposit goes on it, with the VAT it declared (INV-31).
      const { declared } = await declaredBy(() => deposit(file, STORAGE, storage));
      expect(declared).toBe(0);
      const { declared: after } = await declaredBy(async () => bill({ ...file, quotationId: file.storageId }, await chargesOf({ passedOn: 0, fees: 400000 })));
      expect(after).toBe(STORAGE_VAT);
      expect(await books(file)).toEqual({ advance: 0, owes: TOTAL });
    }));

    test("paid in another order than they were asked: each pays for what its paper says", isolated(async () => {
      await counting(true);
      const file = await acceptedFile();
      const duty = await ask(file, DUTIES);
      const services = await ask(file, 2385000);
      expect([covers(duty), covers(services)]).toEqual([[DUTIES, 0], [0, 2385000]]);
      // In two times, the second first.
      expect(await paid(file, 1000000, services)).toEqual([0, 1000000, 161426]);
      expect(await svc.advances.preview(c, { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, amount: 1385000, entryDate: today, depositInvoiceId: services.deposit_invoice_id }))
        .toEqual({ counted: true, disbursement: 0, service: 1385000, vat: VAT - 161426, beyond: 0 });
      expect(await paid(file, DUTIES, duty)).toEqual([DUTIES, 0, 0]);
      expect(await paid(file, 1385000, services)).toEqual([0, 1385000, VAT - 161426]);
      const { declared, result } = await declaredBy(() => bill(file));
      expect([declared, figures(result)]).toEqual([0, { total: TOTAL, deducted: TOTAL, vat: VAT }]);
      expect(await books(file)).toEqual({ advance: 0, owes: 0 });
    }));

    test("a paper whose share was billed or paid meanwhile pays for what is left, and declares no VAT twice", isolated(async () => {
      await counting(true);
      const file = await acceptedFile();
      const services = await ask(file, 2385000, { });
      expect(covers(services)).toEqual([2385000, 0]);
      const whole = await paid(file, DUTIES);
      expect(whole).toEqual([DUTIES, 0, 0]);
      // Asked for the disbursements, which other money paid since: it pays for the services.
      expect(await paid(file, 2385000, services)).toEqual([0, 2385000, VAT]);
      expect((await declaredBy(() => bill(file))).declared).toBe(0);
    }));

    test("no accepted quotation, as for storage: whoever records it says what pays disbursements, the rest is services with their VAT", isolated(async () => {
      await counting(true);
      const file = await newFile("WAREHOUSING", {});
      await expect(paid(file, 1192500)).rejects.toMatchObject({ code: "QUOTATION_REQUIRED" });
      const window = { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, amount: 1292500, entryDate: today, disbursementPart: 100000 };
      expect(await svc.advances.preview(c, window)).toEqual({ counted: true, disbursement: 100000, service: 1192500, vat: 192500, beyond: 0 });
      expect(await paid(file, 1192500, null, { disbursementPart: 0 })).toEqual([0, 1192500, 192500]);
      const { declared, result } = await declaredBy(async () => bill(file, await chargesOf({ passedOn: 0, fees: 1000000 })));
      expect([declared, figures(result)]).toEqual([0, { total: 1192500, deducted: 1192500, vat: 192500 }]);
      expect(await books(file)).toEqual({ advance: 0, owes: 0 });
    }));

    test("asked for first, its paper says it, and the money is not asked again", isolated(async () => {
      await counting(true);
      const file = await newFile("WAREHOUSING", {});
      await expect(ask(file, 1292500)).rejects.toMatchObject({ code: "QUOTATION_REQUIRED" });
      await expect(ask(file, 1292500, { disbursementPart: 1292501 })).rejects.toMatchObject({ code: "PART_ABOVE_DEPOSIT" });
      const it = await ask(file, 1292500, { disbursementPart: 100000 });
      expect([it.quotation_id, it.vat_counted, ...covers(it)]).toEqual([null, true, 100000, 1192500]);
      expect(await paid(file, 100000, it)).toEqual([100000, 0, 0]);
      expect(await paid(file, 1192500, it)).toEqual([0, 1192500, 192500]);
    }));

    test("a company that charges no VAT declares none on such a deposit", isolated(async () => {
      await counting(true);
      await c.query("DELETE FROM entity_tax_registration WHERE entity_id = $1 AND tax_kind = 'VAT'", [ENTITY]);
      await c.query("INSERT INTO entity_tax_registration (entity_id, tax_kind, regime, country_code, is_active) VALUES ($1, 'VAT', 'FRANCHISE', 'CM', true)", [ENTITY]);
      expect(await paid(await newFile("WAREHOUSING", {}), 500000, null, { disbursementPart: 0 })).toEqual([0, 500000, 0]);
    }));
  });

  describe("off, as every company starts", () => {
    test("a new company does not count it", isolated(async () => {
      const { id } = await one("INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ('DEP-NEW', 'New Company', 'CM') RETURNING entity_id AS id");
      expect((await one("SELECT deposit_vat FROM corporate_entity WHERE entity_id = $1", [id])).deposit_vat).toBe(false);
    }));

    test.each([5192500, 9000000, 10385000])("%d received: whole on the client's advance account, no VAT, and all of it on the invoice", (amount) => isolated(async () => {
      await counting(false);
      const file = await acceptedFile();
      const { declared, result: advance } = await declaredBy(() => deposit(file, amount));
      expect([declared, Number(advance.service_amount), Number(advance.vat_amount)]).toEqual([0, 0, 0]);
      expect(await books(file)).toEqual({ advance: amount, owes: 0 });
      const lines = await one("SELECT count(*)::int AS n FROM journal_line WHERE entry_id = $1", [advance.entry_id]);
      expect(lines.n).toBe(2);
      expect(await svc.advances.preview(c, { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, amount, entryDate: today })).toEqual({ counted: false });

      const { declared: after, result: invoice } = await declaredBy(() => bill(file));
      expect(after).toBe(VAT);
      expect(figures(invoice)).toEqual({ total: TOTAL, deducted: amount, vat: 0 });
      expect(await books(file)).toEqual({ advance: 0, owes: TOTAL - amount });
      const html = async (docType, recordId) => (await templates.drawSheet(c, { docType, recordId, language: "en" })).html;
      expect(await html("PROFORMA_ADVANCE", advance.advance_id)).not.toContain("Disbursements");
      expect(await html("FINAL_INVOICE", invoice.invoice_id)).not.toContain("Already Declared");
    })());

    test("no accepted quotation is asked for", isolated(async () => {
      await counting(false);
      expect(Number((await deposit(await newFile("SEA_FREIGHT_IMPORT", {}), 1000000)).amount)).toBe(1000000);
    }));

    test("a deposit counted before it was turned off still takes its VAT off its invoice", isolated(async () => {
      await counting(true);
      const file = await acceptedFile();
      await deposit(file, 9000000);
      await counting(false);
      const { declared, result } = await declaredBy(() => bill(file));
      expect([declared, figures(result).vat]).toEqual([VAT - 161426, 161426]);
    }));
  });
});
