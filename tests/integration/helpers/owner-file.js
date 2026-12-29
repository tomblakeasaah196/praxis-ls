"use strict";

/**
 * The owner's example (KB §8.1), for the suites that follow a client's money
 * across their papers: a file whose client accepted 8,000,000 of disbursements,
 * 2,000,000 of services and 385,000 of VAT, 10,385,000 in all.
 *
 *   const owner = ownerFile(bench);           // bench: helpers/client-papers.js
 *   beforeAll(async () => { const on = await bench.open(); ({ c, svc } = on); await owner.open(on); }, 60000);
 *
 * `accounts(clientId)` is what the books say: what the client owes on their own
 * account, and what we hold for them on their advance account.
 */

const { explained } = require("./settled-file");

const DUTIES = 8000000;
const FEES = 2000000;
const VAT = 385000;
const TOTAL = DUTIES + FEES + VAT;

function ownerFile(bench) {
  const { ENTITY, actor, tag, today, one, newFile, quote, send } = bench;
  let duties;
  let vatCode;
  let c;
  let svc;
  let fee;

  async function open(on) {
    ({ c, svc, fee } = on);
    ({ dictionary_item_id: duties } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, 'Customs Duties', 'Droits de douane', 'DISBURSEMENT', 'disbursement', 'CUSTOMS', 'UNIT', true, true, true, 'XAF') RETURNING dictionary_item_id`, [`#D${tag}`]));
    await c.query(
      "INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, is_disbursement) VALUES ($1, 'sale', '4111', '4731', true)", [duties]);
    ({ id: vatCode } = await one(
      `SELECT tc.tax_code_id AS id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
        WHERE j.country_code = 'CM' AND tc.code = 'TVA_STD' AND tc.effective_to IS NULL`));
  }

  /** The lines of the offer, or of a part of it. */
  const lines = ({ disbursement = DUTIES, services = FEES } = {}) => [
    ...(disbursement ? [{ dictionary_item_id: duties, label: "Customs Duties", qty: 1, unit_price: disbursement, is_disbursement: true }] : []),
    ...(services ? [{ dictionary_item_id: fee, label: "Clearance", qty: 1, unit_price: services, tax_code_id: vatCode }] : []),
  ];

  /** Another offer the client accepted on the same file. */
  async function accepted(file, parts) {
    const id = await quote({ client_id: file.clientId, dossier_id: file.dossierId, lines: lines(parts).map((l) => ({ ...l, unit_cost: l.is_disbursement ? l.unit_price : 0 })) });
    await send(id);
    await svc.quotations.accept(c, { id, how: "TOLD", actor });
    return id;
  }
  async function acceptedFile(parts) {
    const file = await newFile("SEA_FREIGHT_IMPORT", {});
    return { ...file, quotationId: await accepted(file, parts) };
  }

  const draft = async (file, parts) => (await svc.invoices.createDraft(c, {
    entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, quotationId: file.quotationId, lines: lines(parts), actor,
  })).invoice_id;
  /** The whole offer billed, or a part of it, and posted. */
  async function bill(file, parts) {
    const id = await draft(file, parts);
    await svc.invoices.submit(c, { invoiceId: await explained(c, id), entryDate: today, actor });
    return id;
  }
  /** Credited in full, or `lines` of it. */
  async function credit(invoiceId, credited = lines()) {
    const note = await svc.credits.createDraft(c, {
      entityId: ENTITY, reversesInvoiceId: invoiceId, actor,
      lines: credited.map((l) => ({ dictionary_item_id: l.dictionary_item_id, label: l.label, amount: l.unit_price })),
    });
    await svc.credits.post(c, { creditNoteId: note.invoice_id, entryDate: today, actor });
    return note.invoice_id;
  }
  const pay = (file, amount, over = {}) => svc.advances.recordPayment(c, {
    entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, amount, entryDate: today, sourceDocRef: "slip", actor, ...over,
  });

  /** What an invoice still asks for, as every screen and paper reads it. */
  const owes = async (invoiceId) => {
    const { owedSql } = require("../../../src/shared/finance/invoice-owed.sql");
    return Number((await one(`SELECT ${owedSql("i")} AS n FROM invoice i WHERE i.invoice_id = $1`, [invoiceId])).n);
  };
  const balance = async (code) => (code ? Number((await one(
    `SELECT COALESCE(SUM(l.debit - l.credit), 0) AS n FROM journal_line l JOIN journal_entry e ON e.entry_id = l.entry_id
      WHERE e.status = 'validated' AND l.account_code = $1`, [code])).n) : 0);
  /** { owes, held }: their own account, and their advance account the other way round. */
  async function accounts(clientId) {
    const { own, ahead } = await one("SELECT coa_aux_account AS own, coa_advance_account AS ahead FROM client_master WHERE client_id = $1", [clientId]);
    return { owes: await balance(own), held: 0 - (await balance(ahead)) };
  }

  return { open, lines, accepted, acceptedFile, draft, bill, credit, pay, owes, accounts, DUTIES, FEES, VAT, TOTAL };
}

module.exports = { ownerFile };
