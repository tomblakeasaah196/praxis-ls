"use strict";

/**
 * A client, their operations files and every paper a file gives them, made as
 * the app makes them: for the suites that read those papers back
 * (shipment-on-client-papers, every-service-on-client-papers).
 *
 *   const bench = clientPapers();
 *   beforeAll(async () => { ({ c, svc, fee, carrier } = await bench.open()); }, 60000);
 *   afterAll(bench.close);
 *
 * One transaction, rolled back at the end; each case in `bench.isolated`. No
 * email leaves and no browser starts. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { nested } = require("./nested-transaction");
const { noBrowser } = require("./no-browser");
const { settled, explained } = require("./settled-file");
const { listedSignatory } = require("./listed-signatory");
const paper = require("../../helpers/printed-paper");

const today = new Date().toISOString().slice(0, 10);
const later = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);

function clientPapers() {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  const actor = { user_id: null };
  const { shipmentFacts } = require("../../../src/services/documents/templates/shipment-block");
  const registry = require("../../../src/services/documents/templates/registry");
  const kit = require("../../../src/services/documents/templates/kit");
  const canonical = require("../../../src/services/signatures/canonical");
  const templates = require("../../../src/modules/documents/template/template.service");

  let pool;
  let raw;
  let c;
  let svc;
  let bank;
  let fee; // our own service, with VAT
  let carrier;
  let made = 0;
  const next = () => (made += 1);

  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];
  const service = async (key) => (await one("SELECT service_type_id AS id FROM service_type WHERE key = $1", [key])).id;

  /** Each case leaves nothing behind for the next. */
  const isolated = (fn) => async () => {
    await raw.query("SAVEPOINT one_case");
    try { await fn(); } finally { await raw.query("ROLLBACK TO SAVEPOINT one_case"); }
  };

  async function client() {
    const n = `${tag}${next()}`;
    return (await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${n}`, `C-${n}`],
    )).client_id;
  }
  async function newFile(key, facts, clientId = null) {
    const owner = clientId || (await client());
    const row = { ref: `F-${tag}-${next()}`, entity_id: ENTITY, client_id: owner, status: "OPEN", service_type_id: await service(key), rate_provider_id: carrier, ...facts };
    const cols = Object.keys(row);
    const { dossier_id: dossierId } = await one(
      `INSERT INTO dossier (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING dossier_id`,
      cols.map((k) => (k === "details_json" ? JSON.stringify(row[k]) : row[k])),
    );
    // A file is invoiced once its reconciliation is settled.
    await settled(c, dossierId);
    return { clientId: owner, dossierId, ref: row.ref };
  }

  const line = (over = {}) => ({ dictionary_item_id: fee, label: "Clearance", qty: 1, unit_price: 100000, ...over });
  const quote = async (data) => (await svc.quotations.createDraft(c, { data: { entity_id: ENTITY, valid_until: later, lines: [line({ unit_cost: 0 })], ...data }, actor })).quotation_id;
  async function send(id) {
    await c.query("UPDATE quotation SET approval_state = 'APPROVED' WHERE quotation_id = $1 AND status = 'DRAFT'", [id]);
    await svc.sending.send(c, { id, input: { to: "buyer@client.test", subject: "Your quotation", message: "Here it is.", follow_up: false, signatory: listedSignatory() }, actor, origin: "https://tenant.test", env: "live" });
  }
  const draftInvoice = async (file, over) => (await svc.invoices.createDraft(c, { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, lines: [line(over)], actor })).invoice_id;
  async function invoiced(file, over) {
    const id = await explained(c, await draftInvoice(file, over));
    await svc.invoices.submit(c, { invoiceId: id, entryDate: today, actor });
    return id;
  }
  /** Part of an invoice given back. */
  async function credited(invoiceId, amount = 10000) {
    const note = await svc.credits.createDraft(c, { entityId: ENTITY, reversesInvoiceId: invoiceId, lines: [{ dictionary_item_id: fee, label: "Billed too much", amount }], actor });
    await svc.credits.post(c, { creditNoteId: note.invoice_id, entryDate: today, actor });
    return note.invoice_id;
  }
  const advanced = async (file, amount = 50000) =>
    (await svc.advances.recordPayment(c, { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, amount, entryDate: today, sourceDocRef: "slip", actor })).advance.advance_id;
  async function receive(clientId, amount) {
    const draft = await svc.receipts.createDraft(c, { clientId, method: "BANK", treasuryAccountId: bank.treasury_account_id, amount, receivedOn: today, actor });
    await svc.receipts.post(c, { receiptId: draft.receipt_id, entityId: ENTITY, entryDate: today, actor });
    return draft.receipt_id;
  }
  /** What a client asked for on the website, as Sales have it. */
  async function asked(key, facts = {}) {
    const { lead_id: lead } = await one("INSERT INTO lead (company_name, entity_id) VALUES ($1, $2) RETURNING lead_id", [`Prospect ${tag}`, ENTITY]);
    const row = { lead_id: lead, service_type_id: await service(key), stage: "NEW", public_ref: `SQ-SH-${tag}-${next()}`, ...facts };
    const cols = Object.keys(row);
    const { quote_request_id: id } = await one(
      `INSERT INTO quote_request (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING quote_request_id`,
      cols.map((k) => (k === "file_details" ? JSON.stringify(row[k]) : row[k])),
    );
    return { lead_id: lead, quote_request_id: id };
  }

  /**
   * One paper as its reader has it: the page, and the block as { name: value }.
   * The costing is our own sheet, so its block is read whole.
   */
  async function page(type, id, language = "en") {
    const { data } = await templates.loadRecord(c, type, id);
    const html = registry.get(type).build(data, kit.mergeCfg({}, { language }), { legal_name: "Example Transit", address: "Douala" }, null);
    const said = Object.fromEntries(shipmentFacts(data, language, { paper: type }).map(([label, v]) => [typeof label === "string" ? label : label[language], v.replace(/\u00a0/g, " ")]));
    return { data, html, said, box: (label) => paper.box(html, label), signed: canonical.isSignable(type) ? canonical.canonical(type, data) : null };
  }
  const said = async (type, id, language) => (await page(type, id, language)).said;

  async function open() {
    require("../../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    const at = (p) => require(`../../../src/modules/${p}`);
    svc = {
      quotations: at("commercial/quotation/quotation.service"), sending: at("commercial/quotation/quotation.send"),
      invoices: at("finance/final_invoice/final_invoice.service"), credits: at("finance/credit_note/credit_note.service"),
      receipts: at("finance/smart_receivables/smart_receivables.service"), advances: at("finance/proforma/proforma.service"),
      notes: at("operations/delivery_note/delivery_note.service"), costings: at("costing/costing/costing.service"),
    };
    jest.spyOn(require("../../../src/services/email.service"), "send").mockResolvedValue({ messageId: "<test@praxis>" });
    noBrowser();
    // Who approves what is the workflow suites' subject.
    await raw.query("UPDATE workflow SET is_active = false");
    const { treasury_category_id: categoryId } = await one("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'");
    bank = await at("master/treasury_account/treasury_account.service").create(c, { entityId: ENTITY, categoryId, actor, label: `Shipments ${tag}`, currency: "XAF", opening_balance: 0, opening_date: today });
    ({ rate_provider_id: carrier } = await one("INSERT INTO rate_provider (kind, code, name) VALUES ('SHIPPING_LINE', $1, 'Exemple Line') RETURNING rate_provider_id", [`EX${tag}`]));
    ({ dictionary_item_id: fee } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, 'Clearance', 'Dédouanement', 'REVENUE', 'service', 'DOCUMENTATION', 'UNIT', false, true, true, 'XAF') RETURNING dictionary_item_id`, [`#S${tag}`]));
    await c.query(
      `INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement)
       SELECT $1, 'sale', '4111', '7061', (SELECT tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
         WHERE j.country_code = 'CM' AND tc.code = 'TVA_STD' AND tc.effective_to IS NULL), false`, [fee]);
    return { c, svc, fee, carrier, bank };
  }

  async function close() {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  }

  return { ENTITY, actor, tag, today, later, canonical, templates, open, close, isolated, one, service, client, newFile, line, quote, send, draftInvoice, invoiced, credited, advanced, receive, asked, page, said };
}

module.exports = { clientPapers };
