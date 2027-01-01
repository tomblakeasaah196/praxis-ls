"use strict";

/**
 * The final invoice with its supporting bills in one package (BIL-05; owner,
 * 28/12/2026), against a real Postgres: from the reconciliation of the file to
 * the email that leaves.
 *
 *   1. AN INVOICE IS NOT SENT FOR APPROVAL while something the client pays back
 *      is not proved to the franc, or explained in writing when nothing can.
 *   2. THE PACKAGE is one PDF: the invoice, the list, each bill. With no bill,
 *      one, or twenty; a PDF or a photo. A damaged one is named, never left out.
 *   3. ONLY THIS FILE'S and this client's documents go in, and never our own papers.
 *   4. WHAT WAS APPROVED is what leaves: changed since, it is approved again.
 *   5. ONE SEND: the email, the portal and the exact copy kept.
 *
 * One transaction, rolled back; no email leaves and no browser starts. Needs
 * DATABASE_URL and TEST_ENTITY_ID, as CI's `migrations` job sets them.
 */

const { PDFDocument } = require("@cantoo/pdf-lib");
const sharp = require("sharp");
const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("an invoice and its supporting bills (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, tag, today, actor, ENTITY } = bench;
  let c;
  let svc;
  let bills;
  let sending;
  let vault;
  let port; // paid for the client
  let duties; // paid for the client
  let mail;
  let printed; // the last page each document was drawn from
  const run = (fn) => fn(c);

  async function pdf(pages = 1, text = "Bill") {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i += 1) doc.addPage().drawText(`${text} ${i + 1}`);
    return Buffer.from(await doc.save());
  }
  const photo = () => sharp({ create: { width: 600, height: 400, channels: 3, background: "#88aaff" } }).jpeg().toBuffer();
  const pagesOf = async (buffer) => (await PDFDocument.load(buffer)).getPageCount();

  async function charge(name) {
    const { dictionary_item_id: id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $3, 'DISBURSEMENT', 'service', 'DOCUMENTATION', 'UNIT', true, true, true, 'XAF') RETURNING dictionary_item_id`,
      [`#P${name.slice(0, 2).toUpperCase()}${tag}`, `${name} ${tag}`, `${name} (fr) ${tag}`],
    );
    await c.query("INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, is_disbursement) VALUES ($1, 'sale', '4111', '4731', true)", [id]);
    return id;
  }

  /**
   * A file whose reconciliation is settled. `lines`: { item, cost, files } where
   * `files` are { buffer, type, name, amount, note }.
   */
  async function settledFile(lines = [], over = {}) {
    const file = await bench.newFile("SEA_FREIGHT_IMPORT", {}, over.clientId);
    const { costing_id: costing } = await one("INSERT INTO costing (dossier_id, currency, exchange_rate_to_xaf, status) VALUES ($1, 'XAF', 1, 'APPROVED_LOCKED') RETURNING costing_id", [file.dossierId]);
    const { reconciliation_id: sheet } = await one(
      `INSERT INTO dossier_reconciliation (dossier_id, status, settled_at) VALUES ($1, 'SETTLED', now())
       ON CONFLICT (dossier_id) DO UPDATE SET status = 'SETTLED' RETURNING reconciliation_id`, [file.dossierId]);
    for (const [i, l] of lines.entries()) {
      const { costing_line_id: budget } = await one(
        "INSERT INTO costing_line (costing_id, dictionary_item_id, label, qty, unit_cost, line_no, is_disbursement) VALUES ($1, $2, 'Budget', 1, $3, $4, $5) RETURNING costing_line_id",
        [costing, l.item, l.cost, i + 1, l.item !== bench.fee]);
      const { line_id: line } = await one(
        "INSERT INTO dossier_reconciliation_line (reconciliation_id, costing_line_id, actual_ttc, actual_source) VALUES ($1, $2, $3, 'OVERRIDDEN') RETURNING line_id", [sheet, budget, l.cost]);
      for (const f of l.files || []) {
        const doc = await vault.createDocument(c, { file: { buffer: f.buffer, mimetype: f.type || "application/pdf" }, originalName: f.name || "bill.pdf", docType: f.docType || "COST_PROOF", dossierId: file.dossierId, clientId: file.clientId, exact: true, slug: "test", actor });
        await c.query("INSERT INTO dossier_reconciliation_document (line_id, doc_id, amount, note) VALUES ($1, $2, $3, $4)", [line, doc.doc_id, f.amount ?? null, f.note || null]);
      }
    }
    return { ...file, sheet };
  }

  async function draft(file, lines) {
    return (await svc.invoices.createDraft(c, {
      entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, actor,
      lines: lines.map(([item, amount, label = "Charge"]) => ({ dictionary_item_id: item, label, qty: 1, unit_price: amount })),
    })).invoice_id;
  }
  const submitInvoice = (id) => svc.invoices.submit(c, { invoiceId: id, entryDate: today, actor });
  const view = (id) => bills.view(c, { invoiceId: id });
  const send = (id, over = {}) => sending.send(run, { invoiceId: id, input: { to: "buyer@client.test", subject: "Your invoice", language: "EN", ...over }, actor, origin: "https://tenant.test", env: "live", slug: "test" });
  const chain = (on) => c.query("UPDATE workflow w SET is_active = $1 FROM event_type e WHERE e.event_type_id = w.event_type_id AND e.key = 'invoice_package.submitted'", [on]);
  let boss;
  const { waiting, answer } = require("./helpers/approval-chain")(() => c, () => boss);

  beforeAll(async () => {
    ({ c, svc } = await bench.open());
    bench.fee = (await one("SELECT dictionary_item_id AS id FROM dictionary_item WHERE code = $1", [`#S${tag}`])).id;
    const at = (p) => require(`../../src/modules/${p}`);
    bills = at("finance/invoice_package/invoice_package.service");
    sending = at("finance/invoice_package/invoice_package.send");
    vault = at("vault/document_vault/document_vault.service");
    boss = await one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Approver', 'x') RETURNING user_id", [`boss-${tag}@tenant.test`]);
    port = await charge("Port dues");
    duties = await charge("Duties");
    mail = require("../../src/services/email.service").send;
    jest.spyOn(require("../../src/services/pdf.service"), "renderHtml").mockImplementation(async (html) => {
      printed = html;
      return pdf(1, "Printed");
    });
    // Two papers of the invoice are drawn through the cache of printed pages.
    jest.spyOn(require("../../src/services/pdf-cache"), "renderCached").mockImplementation(async () => pdf(1, "Invoice"));
    await c.query("INSERT INTO feature_state (feature_key, state) VALUES ('portal.client', 'on') ON CONFLICT (feature_key) DO UPDATE SET state = 'on'");
  }, 60000);
  beforeEach(() => { mail.mockClear(); printed = ""; });
  afterAll(async () => {
    require("../../src/services/pdf-work").close();
    await bench.close();
  });

  describe("before the invoice is sent for approval", () => {
    test("a charge the client pays back with no bill stops it, by name; a reason lets it through", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 90000 }]);
      const id = await draft(file, [[port, 90000, "Port dues"], [bench.fee, 50000, "Clearance"]]);
      await expect(submitInvoice(id)).rejects.toMatchObject({ code: "SUPPORTING_BILLS_INCOMPLETE", message: expect.stringContaining("Port dues: no bill and no reason") });
      await bills.giveReason(c, { invoiceId: id, itemId: port, reason: "The counter gives no receipt.", actor });
      await submitInvoice(id);
      const now = await view(id);
      expect(now.stage).toBe("APPROVED");
      expect(now.charges.map((x) => [x.repaid, x.state])).toEqual(expect.arrayContaining([[true, "EXPLAINED"], [false, "NOT_NEEDED"]]));
    }));

    test("bills that come to another amount stop it, and no reason explains it away", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 90000, files: [{ buffer: await pdf(), amount: 80000 }] }]);
      const id = await draft(file, [[port, 90000, "Port dues"]]);
      await expect(submitInvoice(id)).rejects.toMatchObject({ code: "SUPPORTING_BILLS_INCOMPLETE", message: expect.stringContaining("80,000 XAF and the invoice says 90,000 XAF") });
      await bills.giveReason(c, { invoiceId: id, itemId: port, reason: "We rounded it for the client.", actor });
      await expect(submitInvoice(id)).rejects.toMatchObject({ code: "SUPPORTING_BILLS_INCOMPLETE" });
      const [bill] = (await view(id)).charges[0].bills;
      await bills.changeBill(c, { invoiceId: id, itemId: port, docId: bill.doc_id, patch: { amount: 90000 }, actor });
      await submitInvoice(id);
      expect((await view(id)).charges[0].state).toBe("MATCHED");
    }));

    test("two bills on one line must say what each is worth, and add up", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 90000, files: [{ buffer: await pdf(1, "a"), name: "a.pdf" }, { buffer: await pdf(1, "b"), name: "b.pdf" }] }]);
      const id = await draft(file, [[port, 90000]]);
      expect((await view(id)).charges[0].state).toBe("AMOUNT_MISSING");
      const [a, b] = (await view(id)).charges[0].bills;
      await bills.changeBill(c, { invoiceId: id, itemId: port, docId: a.doc_id, patch: { amount: 60000 }, actor });
      const after = await bills.changeBill(c, { invoiceId: id, itemId: port, docId: b.doc_id, patch: { amount: 30000, note: "They call it a gate fee." }, actor });
      expect(after.charges[0]).toMatchObject({ state: "MATCHED", covered: 90000 });
    }));

    test("a bill missing from the sheet is uploaded on its line, and Operations find it on the sheet", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 90000 }]);
      const id = await draft(file, [[port, 90000]]);
      await bills.uploadBill(c, { invoiceId: id, itemId: port, amount: 90000, note: "Terminal's own bill", file: { buffer: await pdf(2), mimetype: "application/pdf", originalname: "terminal.pdf" }, slug: "test", actor });
      const now = await view(id);
      expect(now.charges[0]).toMatchObject({ state: "MATCHED", bills: [expect.objectContaining({ file_name: "terminal.pdf", removable: true, uploaded_here: true })] });
      const sheet = await require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.service").sheetFor(c, { dossierId: file.dossierId });
      expect(sheet).toMatchObject({ status: "SETTLED", lines: [expect.objectContaining({ actual_ttc: 90000, documents: [expect.objectContaining({ note: "Terminal's own bill", amount: "90000.00" })] })] });
      // Taken off again, it leaves both.
      const gone = await bills.removeBill(c, { invoiceId: id, itemId: port, docId: now.charges[0].bills[0].doc_id, actor });
      expect(gone.charges[0].bills).toHaveLength(0);
    }));

    test("a file whose reconciliation is not settled has no invoice, and one opened again is not submitted", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 1000, files: [{ buffer: await pdf() }] }]);
      const id = await draft(file, [[port, 1000]]);
      await c.query("UPDATE dossier_reconciliation SET status = 'OPEN' WHERE dossier_id = $1", [file.dossierId]);
      await expect(submitInvoice(id)).rejects.toMatchObject({ code: "RECONCILIATION_UNSETTLED" });
      await expect(draft(file, [[port, 1000]])).rejects.toMatchObject({ code: "RECONCILIATION_UNSETTLED" });
      // Its costing is what is missing now, so that is what is said, and where the link goes (INV-52).
      const { rows: [{ costing_id: costing }] } = await c.query("UPDATE costing SET status = 'DRAFT' WHERE dossier_id = $1 RETURNING costing_id", [file.dossierId]);
      await expect(bills.fileReady(c, { dossierId: file.dossierId })).resolves.toMatchObject({ cause: "COSTING_NOT_APPROVED", costing_id: costing, why_not: expect.stringContaining("costing is not approved yet") });
      await expect(submitInvoice(id)).rejects.toMatchObject({ code: "RECONCILIATION_UNSETTLED", details: { cause: "COSTING_NOT_APPROVED", costing_id: costing } });
    }));
  });

  describe("the package", () => {
    test("no bill: the invoice and the list that says why", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 5000 }]);
      const id = await draft(file, [[port, 5000]]);
      await bills.giveReason(c, { invoiceId: id, itemId: port, reason: "The counter gives no receipt.", actor });
      await submitInvoice(id);
      const out = await send(id);
      expect(out.mail).toMatchObject({ delivered: true, documents: 0, pages: 2, on_portal: true });
      expect(printed).toContain("The counter gives no receipt.");
    }));

    test("one bill: approved with its invoice, sent once, shared on the portal, and the exact file kept", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 90000, files: [{ buffer: await pdf(3), name: "maersk.pdf" }] }, { item: bench.fee, cost: 20000, files: [{ buffer: await pdf(1, "ours"), name: "our-cost.pdf" }] }]);
      const id = await draft(file, [[port, 90000], [bench.fee, 50000]]);
      const before = await view(id);
      // What stands behind our own service shows our cost: listed, never ticked.
      expect(before.charges.find((x) => !x.repaid).bills).toEqual([expect.objectContaining({ file_name: "our-cost.pdf", included: false })]);
      await expect(send(id)).rejects.toMatchObject({ code: "PACKAGE_NOT_APPROVED" });
      expect(mail).not.toHaveBeenCalled();
      await submitInvoice(id);
      const out = await send(id, { cc: ["boss@client.test"] });

      expect(mail).toHaveBeenCalledTimes(1);
      const [, sent] = mail.mock.calls[0];
      expect(sent).toMatchObject({ to: "buyer@client.test", cc: ["boss@client.test"], sendPoint: "invoice.issued", purpose: "BILLING" });
      expect(sent.attachments).toHaveLength(1);
      expect(await pagesOf(sent.attachments[0].content)).toBe(5); // invoice, list, three pages of the bill
      expect(printed).toContain("maersk");
      expect(printed).not.toContain("our-cost");
      expect(printed).toContain("3-5");

      const now = out.package;
      expect(now.sends).toEqual([expect.objectContaining({ to: "buyer@client.test", cc: ["boss@client.test"], carried_by: "ATTACHED", on_portal: true, documents: [expect.objectContaining({ name: "maersk", amount: 90000 })] })]);
      expect(now.portal).toMatchObject({ has_package: true, items: [expect.objectContaining({ name: "maersk" })] });
      // The invoice's own page says it left.
      const page = await require("../../src/modules/documents/template/template.view").summary(c, { docType: "FINAL_INVOICE", recordId: id, language: "en" });
      expect(page.history).toEqual([expect.objectContaining({ kind: "emailed", who: "buyer@client.test", status: "SENT" })]);
      const kept = await sending.sentFile(c, { invoiceId: id, sendId: now.sends[0].send_id });
      expect(kept.buffer.equals(sent.attachments[0].content)).toBe(true);
      const theirs = await require("../../src/modules/portal/invoice_bundle.service").clientPackage(c, { clientId: file.clientId, invoiceId: id });
      expect(theirs.buffer.equals(kept.buffer)).toBe(true);
    }));

    test("twenty bills, PDFs and photos: each once, in the order of the invoice, on the page the list says", isolated(async () => {
      const papers = [];
      for (let i = 1; i <= 20; i += 1) papers.push(i % 4 === 0 ? { buffer: await photo(), type: "image/jpeg", name: `photo-${i}.jpg`, amount: 1000 } : { buffer: await pdf(1, `n${i}`), name: `bill-${i}.pdf`, amount: 1000 });
      const file = await settledFile([{ item: duties, cost: 15000, files: papers.slice(0, 15) }, { item: port, cost: 5000, files: papers.slice(15) }]);
      const id = await draft(file, [[duties, 15000], [port, 5000]]);
      await submitInvoice(id);
      const out = await send(id);
      expect(out.mail).toMatchObject({ documents: 20, pages: 22 });
      expect(out.package.sends[0].documents.map((x) => x.n)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
      expect(printed).toContain("photo-20");
    }), 60000);

    test("a damaged file is named before the approval and before the send, and never left out", isolated(async () => {
      const whole = await pdf(4);
      const file = await settledFile([{ item: port, cost: 9000, files: [{ buffer: whole.subarray(0, 500), name: "cut.pdf" }] }]);
      const id = await draft(file, [[port, 9000]]);
      expect((await bills.check(c, { invoiceId: id })).blockers).toEqual([expect.objectContaining({ code: "FILE_UNREADABLE", file_name: "cut.pdf" })]);
      await expect(submitInvoice(id)).rejects.toMatchObject({ code: "SUPPORTING_BILLS_INCOMPLETE", message: expect.stringContaining("cut.pdf: it is damaged") });
      await expect(sending.preview(run, { invoiceId: id })).rejects.toMatchObject({ code: "PACKAGE_FILE_UNREADABLE", message: expect.stringContaining("cut.pdf") });
      await expect(bills.uploadBill(c, { invoiceId: id, itemId: port, amount: 1, file: { buffer: whole.subarray(0, 500), mimetype: "application/pdf", originalname: "x.pdf" }, actor })).rejects.toMatchObject({ code: "BAD_FILE" });
    }));

    test("a file that is gone is named too", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 9000, files: [{ buffer: await pdf(1, "gone"), name: "gone.pdf" }] }]);
      const id = await draft(file, [[port, 9000]]);
      const { storage_path: key } = await one("SELECT v.storage_path FROM document_vault v WHERE v.dossier_id = $1", [file.dossierId]);
      await require("../../src/services/storage.service").delete(key);
      expect((await bills.check(c, { invoiceId: id })).blockers).toEqual([expect.objectContaining({ code: "FILE_MISSING", file_name: "gone.pdf" })]);
    }));

    test("too heavy: refused with the heaviest named, and nothing leaves", isolated(async () => {
      const { LIMITS } = require("../../src/modules/finance/invoice_package/invoice_package.pdf");
      const file = await settledFile([{ item: port, cost: 9000, files: [{ buffer: await pdf(2), name: "heavy.pdf" }] }]);
      const id = await draft(file, [[port, 9000]]);
      await submitInvoice(id);
      const usual = LIMITS.bytes;
      LIMITS.bytes = 100;
      try {
        await expect(send(id)).rejects.toMatchObject({ code: "PACKAGE_TOO_LARGE", status: 413, message: expect.stringContaining("heavy.pdf") });
      } finally { LIMITS.bytes = usual; }
      expect(mail).not.toHaveBeenCalled();
      expect((await view(id)).sends).toHaveLength(0);
    }));

    test("nobody picked a language: the contact's, the client's, else English, though the company is in French (SIG-24)", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 90000, files: [{ buffer: await pdf(1) }] }]);
      const id = await draft(file, [[port, 90000, "Port dues"]]);
      await submitInvoice(id);
      await c.query("UPDATE corporate_entity SET default_language = 'fr' WHERE entity_id = $1", [ENTITY]);
      await c.query("UPDATE client_master SET preferred_language = NULL WHERE client_id = $1", [file.clientId]);
      const spoken = async (to) => {
        mail.mockClear();
        await send(id, { language: undefined, to });
        return mail.mock.calls[0][1].language;
      };
      expect((await sending.defaults(c, { invoiceId: id })).language).toBe("EN");
      expect(await spoken("buyer@client.test")).toBe("en");
      await c.query("UPDATE client_master SET preferred_language = 'fr' WHERE client_id = $1", [file.clientId]);
      expect(await spoken("buyer@client.test")).toBe("fr");
      await c.query("INSERT INTO client_contact (client_id, name, email, language) VALUES ($1, 'Peter Example', 'peter@client.test', 'en')", [file.clientId]);
      expect(await spoken("peter@client.test")).toBe("en");
      // Picked in the window, it is what was picked.
      mail.mockClear();
      await send(id, { language: "FR", to: "peter@client.test" });
      expect(mail.mock.calls[0][1].language).toBe("fr");
    }));

    test.each([["EN", "Supporting Bills", "Port dues"], ["FR", "Justificatifs de la facture", "Port dues (fr)"]])("in %s, the list and the email speak it", (language, title, named) => isolated(async () => {
      const file = await settledFile([{ item: port, cost: 9000, files: [{ buffer: await pdf() }] }]);
      const id = await draft(file, [[port, 9000]]);
      await submitInvoice(id);
      await send(id, { language });
      expect(printed).toContain(title);
      expect(printed).toContain(named);
      const [, sent] = mail.mock.calls[0];
      expect(sent.language).toBe(language.toLowerCase());
      expect(sent.text).toContain(language === "FR" ? "Veuillez trouver ci-joint notre facture" : "Please find attached our invoice");
    })());
  });

  describe("only what belongs to this file and this client", () => {
    test("another client's document is refused, whatever the request names", isolated(async () => {
      const mine = await settledFile([{ item: port, cost: 9000 }]);
      const theirs = await settledFile([{ item: port, cost: 9000, files: [{ buffer: await pdf(), name: "theirs.pdf" }] }]);
      const { doc_id: stray } = await one("SELECT doc_id FROM document_vault WHERE dossier_id = $1", [theirs.dossierId]);
      const id = await draft(mine, [[port, 9000]]);
      await expect(bills.addBill(c, { invoiceId: id, itemId: port, docId: stray, amount: 9000, actor })).rejects.toMatchObject({ code: "NOT_ON_THIS_FILE" });
      await expect(bills.changeBill(c, { invoiceId: id, itemId: port, docId: stray, patch: { included: true }, actor })).rejects.toMatchObject({ code: "NOT_ON_THIS_FILE" });
      expect((await bills.documents(c, { invoiceId: id })).map((x) => x.doc_id)).not.toContain(stray);
    }));

    test("a paper we wrote for ourselves is listed and can never be ticked", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 9000, files: [{ buffer: await pdf(), name: "costing.pdf", docType: "COSTING" }] }]);
      const id = await draft(file, [[port, 9000]]);
      const [ours] = (await view(id)).charges[0].bills;
      expect(ours).toMatchObject({ state: "OURS", included: false });
      await expect(bills.changeBill(c, { invoiceId: id, itemId: port, docId: ours.doc_id, patch: { included: true }, actor })).rejects.toMatchObject({ code: "INTERNAL_DOCUMENT" });
    }));
  });

  describe("what was approved is what leaves", () => {
    test("a note changed afterwards waits for the chain, and leaves once it says yes", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 9000, files: [{ buffer: await pdf() }] }]);
      const id = await draft(file, [[port, 9000]]);
      await submitInvoice(id);
      const docId = (await view(id)).charges[0].bills[0].doc_id;
      const changed = await bills.changeBill(c, { invoiceId: id, itemId: port, docId, patch: { note: "The terminal calls it THC." }, actor });
      expect(changed.stage).toBe("TO_APPROVE");
      await expect(send(id)).rejects.toMatchObject({ code: "PACKAGE_NOT_APPROVED" });

      await chain(true);
      const { stage } = await bills.submit(c, { invoiceId: id, actor });
      expect(stage).toBe("PENDING");
      await expect(bills.changeBill(c, { invoiceId: id, itemId: port, docId, patch: { note: "x" }, actor })).rejects.toMatchObject({ code: "PACKAGE_LOCKED" });
      await expect(send(id)).rejects.toMatchObject({ code: "PACKAGE_NOT_APPROVED" });

      // One step, the CEO: the chain migration 16041 gives a company.
      const task = await waiting(bills.ref(id));
      expect((await one("SELECT code FROM role WHERE role_id = $1", [task.assigned_role_id])).code).toBe("CEO");
      await answer(bills.ref(id), "reject", "Say which terminal.");
      expect(await view(id)).toMatchObject({ stage: "REJECTED", approval_note: "Say which terminal." });
      await bills.submit(c, { invoiceId: id, actor });
      await answer(bills.ref(id), "approve");
      expect((await view(id)).stage).toBe("APPROVED");
      await send(id);
      expect(printed).toContain("The terminal calls it THC.");
    }));

    test("put back as it was approved, it may leave again without asking twice", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 9000, files: [{ buffer: await pdf() }] }]);
      const id = await draft(file, [[port, 9000]]);
      await submitInvoice(id);
      const docId = (await view(id)).charges[0].bills[0].doc_id;
      await bills.changeBill(c, { invoiceId: id, itemId: port, docId, patch: { note: "One more word" }, actor });
      const back = await bills.changeBill(c, { invoiceId: id, itemId: port, docId, patch: { note: "" }, actor });
      expect(back.stage).toBe("APPROVED");
    }));

    test("a paper Operations add afterwards joins nothing by itself", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 9000, files: [{ buffer: await pdf() }] }]);
      const id = await draft(file, [[port, 9000]]);
      await submitInvoice(id);
      const { line_id: line } = await one("SELECT line_id FROM dossier_reconciliation_line WHERE reconciliation_id = $1", [file.sheet]);
      const late = await vault.createDocument(c, { file: { buffer: await pdf(1, "late"), mimetype: "application/pdf" }, originalName: "late.pdf", docType: "COST_PROOF", dossierId: file.dossierId, clientId: file.clientId, slug: "test", actor });
      await c.query("INSERT INTO dossier_reconciliation_document (line_id, doc_id) VALUES ($1, $2)", [line, late.doc_id]);
      const now = await view(id);
      expect(now.stage).toBe("APPROVED");
      expect(Object.fromEntries(now.charges[0].bills.map((b) => [b.file_name, b.included]))).toEqual({ "bill.pdf": true, "late.pdf": false });
    }));

    test("an email that does not leave shares nothing and is said so", isolated(async () => {
      const file = await settledFile([{ item: port, cost: 9000, files: [{ buffer: await pdf() }] }]);
      const id = await draft(file, [[port, 9000]]);
      await submitInvoice(id);
      mail.mockRejectedValueOnce(new Error("mailbox unavailable"));
      await expect(send(id)).rejects.toMatchObject({ code: "PACKAGE_MAIL_FAILED" });
      const now = await view(id);
      expect(now.sends).toHaveLength(0);
      expect(now.portal).toBeNull();
    }));
  });
});
