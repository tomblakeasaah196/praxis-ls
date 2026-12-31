"use strict";

/**
 * One line per family on the client's papers, and a split that is the ledger's
 * (QUO-02, owner 23/12/2026), against a real schema:
 *
 *   - a family that mixes our own fee, a service sold with no VAT and what we
 *     paid for the client prints as one row, on the quotation and the invoice;
 *   - under the total, "Services" is what class 7 was credited, the VAT what
 *     4432 was, and "Disbursement" what 4731 was, to the franc;
 *   - the client portal says the very same as the printed invoice;
 *   - a credit note names the family its charge had on the invoice, and both
 *     papers say their operations file and their total in words;
 *   - in English and in French.
 *
 * Everything runs in one transaction that is rolled back. Runs only with
 * DATABASE_URL pointing at a provisioned tenant; self-skips otherwise.
 */

const { nested } = require("./helpers/nested-transaction");
const { settled, explained } = require("./helpers/settled-file");
const { boxes } = require("../helpers/printed-paper");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("one line per family, and the split is the ledger's", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const later = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
  const tag = `${Date.now()}`.slice(-7);
  const actor = { user_id: null };
  const quotations = require("../../src/modules/commercial/quotation/quotation.service");
  const invoices = require("../../src/modules/finance/final_invoice/final_invoice.service");
  const templates = require("../../src/modules/documents/template/template.service");
  const registry = require("../../src/services/documents/templates/registry");
  const portal = require("../../src/modules/portal/portal.service");

  const LABELS = {
    en: { taxed: "Services, taxed", free: "Services, no VAT", vat: "VAT 19.25%", passed: "Disbursement" },
    fr: { taxed: "Prestations taxées", free: "Prestations sans TVA", vat: "TVA 19,25 %", passed: "Débours" },
  };

  let pool;
  let raw;
  let c;
  let invoiceId;
  let quotationId;
  let clientId;
  let ledger;

  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];

  async function charge(name, direction, credit, taxCode) {
    const passedOn = direction === "DISBURSEMENT";
    const { dictionary_item_id: id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $2, $3, 'service', 'DOCUMENTATION', 'UNIT', $4, true, true, 'XAF') RETURNING dictionary_item_id`,
      [`#F${name.slice(0, 2).toUpperCase()}${tag}`, name, direction, passedOn],
    );
    await c.query(
      "INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement) VALUES ($1, 'sale', '4111', $2, $3, $4)",
      [id, credit, taxCode, passedOn],
    );
    return id;
  }

  /** The cells of every table row of a printed page, and its boxes (the totals are boxes), as a person reads them. */
  const words = (cell) => cell.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
  const rowsOf = (html) => [
    ...html.split("<tr").slice(1).map((r) => (r.split("</tr>")[0].match(/<td[^>]*>[\s\S]*?<\/td>/g) || []).map(words)),
    ...boxes(html).map((b) => [b.label, b.value]),
  ];
  const figure = (text) => Number(String(text).replace(/[^\d,.-]/g, "").replace(",", "."));

  /** 10,000 of our fee given back, once for the whole suite. */
  let note;
  async function creditNote() {
    if (!note) {
      const credits = require("../../src/modules/finance/credit_note/credit_note.service");
      const { dictionary_item_id: fee } = await one("SELECT dictionary_item_id FROM invoice_line WHERE invoice_id = $1 AND label = 'Clearance Fee' ORDER BY line_no LIMIT 1", [invoiceId]);
      const { invoice_id: credited } = await credits.createDraft(c, {
        entityId: ENTITY, clientId, reversesInvoiceId: invoiceId, reason: "Agreed reduction",
        lines: [{ dictionary_item_id: fee, label: "Clearance Fee", amount: 10000 }], actor,
      });
      note = { credited };
    }
    return note;
  }

  /** A paper as printed: its family rows, and what its total is made of. */
  async function paper(docType, id, language) {
    const { data } = await templates.loadRecord(c, docType, id);
    const html = registry.get(docType).build(data, { language, show: {} }, { legal_name: "Example Transit", address: "Douala" }, null);
    const rows = rowsOf(html);
    const said = (label) => {
      const hit = rows.find((r) => r[0] === label || r[0] === `${label} (XAF)`);
      return hit ? figure(hit[hit.length - 1]) : null;
    };
    const { taxed, free, vat, passed } = LABELS[language];
    return { rows, html, made: { taxed: said(taxed), free: said(free), vat: said(vat), passed: said(passed) } };
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");
    const taxCode = async (code) => (await one(
      `SELECT tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
        WHERE j.country_code = 'CM' AND tc.code = $1 AND tc.effective_to IS NULL`, [code])).tax_code_id;
    const [std, exported] = [await taxCode("TVA_STD"), await taxCode("TVA_EXPORT")];
    const fee = await charge("Clearance Fee", "REVENUE", "7061", std);
    const abroad = await charge("Export File", "REVENUE", "7061", exported);
    const duty = await charge("Duties", "DISBURSEMENT", "4731", null);
    const scan = await charge("Scanner", "DISBURSEMENT", "4731", null);

    ({ client_id: clientId } = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${tag}`, `C-${tag}`],
    ));
    const { dossier_id: dossierId } = await one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1,$2,$3,'OPEN') RETURNING dossier_id", [`F-${tag}`, ENTITY, clientId]);
    await settled(c, dossierId);
    const line = (id, label, qty, price, extra) => ({ dictionary_item_id: id, label, qty, unit_price: price, unit_cost: price, ...extra });
    const customs = { client_heading: "CUSTOMS_FORMALITIES" };
    const q = await quotations.createDraft(c, {
      data: {
        entity_id: ENTITY, client_id: clientId, dossier_id: dossierId, valid_until: later,
        lines: [
          line(fee, "Clearance Fee", 3, 33333, { tax_code_id: std, ...customs }),
          line(duty, "Duties", 1, 1234567, { is_disbursement: true, ...customs }),
          line(abroad, "Export File", 1, 41001, { tax_code_id: exported, ...customs }),
          line(scan, "Scanner", 1, 20000, { is_disbursement: true, supplier_vat_amount: 3850, client_heading: "PORT_TERMINAL" }),
          line(fee, "Clearance Fee", 1, 17, { tax_code_id: std, client_heading: "PORT_TERMINAL" }),
        ],
      },
      actor,
    });
    quotationId = q.quotation_id;
    await quotations.issue(c, { before: await one("SELECT * FROM quotation WHERE quotation_id = $1", [quotationId]), entityId: ENTITY, actor });
    await quotations.accept(c, { id: quotationId, actor });
    ({ invoice_id: invoiceId } = await quotations.convert(c, { id: quotationId, actor }));
    const { posted } = await invoices.submit(c, { invoiceId: await explained(c, invoiceId), entryDate: today, actor });
    const { rows } = await c.query(
      `SELECT CASE WHEN account_code LIKE '7%' THEN 'services' WHEN account_code LIKE '443%' THEN 'vat' WHEN account_code = '4731' THEN 'passed' ELSE 'client' END AS part,
              SUM(credit - debit)::numeric AS amount FROM journal_line WHERE entry_id = $1 GROUP BY 1`,
      [posted.invoice.entry_id],
    );
    // To the franc: an entry can hold centimes, the paper prints none.
    ledger = Object.fromEntries(rows.map((r) => [r.part, Math.round(Number(r.amount))]));
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test.each(["en", "fr"])("the quotation and the invoice each print two families as two rows (%s)", async (language) => {
    for (const [docType, id] of [["QUOTATION", quotationId], ["FINAL_INVOICE", invoiceId]]) {
      const { rows, html } = await paper(docType, id, language);
      const names = language === "fr" ? [/^Formalités Douanières$/, /^Frais Portuaires/] : [/^Customs Formalities$/, /^Port /];
      const families = rows.filter((r) => names.some((n) => n.test(r[0] || "")));
      expect(families.map((r) => r[0])).toEqual(names.map((n) => expect.stringMatching(n)));
      // What the family comes to: our fee, the export file and the duties together.
      expect(families.map((r) => figure(r[r.length - 3]))).toEqual([99999 + 1234567 + 41001, 23850 + 17]);
      for (const hidden of ["Clearance Fee", "Duties", "Export File", "Scanner"]) expect(html).not.toContain(hidden);
    }
  });

  test.each(["en", "fr"])("the split under the invoice's total is what the ledger holds, to the franc (%s)", async (language) => {
    const { made } = await paper("FINAL_INVOICE", invoiceId, language);
    expect(made.taxed + made.free).toBe(ledger.services);
    expect(made.free).toBe(41001);
    expect(made.vat).toBe(ledger.vat);
    expect(made.passed).toBe(ledger.passed);
    expect(made.taxed + made.free + made.vat + made.passed).toBe(-ledger.client);
    // And the quotation promised the same.
    expect((await paper("QUOTATION", quotationId, language)).made).toEqual(made);
  });

  test.each([["en", "Customs Formalities", "ELEVEN THOUSAND NINE HUNDRED TWENTY-FIVE"], ["fr", "Formalités Douanières", "ONZE MILLE NEUF CENT VINGT-CINQ"]])(
    "a credit note reads like the invoice it corrects (%s)", async (language, family, inWords) => {
      const { credited } = await creditNote();
      const { rows, html } = await paper("CREDIT_NOTE", credited, language);
      // The fee was moved to this family on the invoice: its catalogue heading is another.
      expect(rows.find((r) => r[0] === family).slice(-3).map(figure)).toEqual([10000, 1925, 11925]);
      expect(words(html)).toContain(`F-${tag}`);
      expect(words(html).toUpperCase()).toContain(inWords);
      expect(html).not.toContain("Clearance Fee");
    });

  test("the invoice names its file and writes what was billed, outside its signature", async () => {
    const { data } = await templates.loadRecord(c, "FINAL_INVOICE", invoiceId);
    expect(data).toMatchObject({ file_ref: `F-${tag}`, amount_in_words: -ledger.client });
    expect(data.dossier_ref).toBeUndefined();
    const { hash } = require("../../src/services/signatures/canonical");
    expect(hash("FINAL_INVOICE", data)).toBe(hash("FINAL_INVOICE", { ...data, file_ref: null, amount_in_words: null }));
  });

  test("the client portal lists the same rows and the same split", async () => {
    const page = await portal.clientInvoice(c, { clientId, invoiceId, lang: "en" });
    expect(page.lines.map((l) => l.amount)).toEqual([1375567, 23867]);
    const { made } = await paper("FINAL_INVOICE", invoiceId, "en");
    expect(page.made_of.map((r) => ({ ...r, amount: Math.round(r.amount) }))).toEqual([
      { label: LABELS.en.taxed, amount: made.taxed }, { label: LABELS.en.free, amount: made.free },
      { label: LABELS.en.vat, amount: made.vat }, { label: LABELS.en.passed, amount: made.passed },
    ]);
  });
});
