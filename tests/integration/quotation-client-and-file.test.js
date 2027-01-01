"use strict";
/**
 * An accepted quotation knows its client and its file, against a real Postgres.
 *
 * A quotation sent to a prospect named no client and no file, and stayed that
 * way after the client said yes: their portal did not list what they had
 * signed, the invoice draft made from it was addressed to nobody, and no
 * invoice was ever checked against it. Naming the client must not change the
 * page the client signed, so a quotation keeps the name it went out with.
 *
 *   1. THE MIGRATION (15730) on rows from before it, applied verbatim twice.
 *   2. A PROSPECT'S YES: one client, one file, both on the quotation, and the
 *      signed page and its seal unchanged when Finance completes the client.
 *   3. PRICED ON AN OPEN FILE: that file is the request's; none opens beside it.
 *   4. THE INVOICE DRAFT: client, file and lines, once; refused when no rate
 *      was kept with a quotation in another currency, and when there is nobody
 *      to invoice.
 *
 * Mail and the PDF engine are stubbed (no SMTP and no Chrome here).
 * Needs DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as
 * CI's `migrations` job sets them; skipped otherwise, per this directory.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { noBrowser } = require("./helpers/no-browser");
const { listedSignatory } = require("./helpers/listed-signatory");
const { settled } = require("./helpers/settled-file");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const MIGRATION = path.resolve(__dirname, "..", "..", "migrations", "tenant", "15730_quotation_client_and_file.sql");
const uid = () => crypto.randomUUID();
const tag = () => crypto.randomBytes(3).toString("hex");
const soon = () => new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);

d("an accepted quotation knows its client and its file (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const OWNER = uid();
  const actor = { user_id: OWNER };
  const quotations = require("../../src/modules/commercial/quotation/quotation.service");
  const quotationDoc = require("../../src/modules/commercial/quotation/quotation.document");
  const sending = require("../../src/modules/commercial/quotation/quotation.send");
  const leads = require("../../src/modules/sales/lead/lead.service");
  const template = require("../../src/modules/documents/template/template.service");
  const canonical = require("../../src/services/signatures/canonical");
  const handler = require("../../src/orchestration/handlers/quotation-accepted-win-request");
  const candidates = require("../../src/modules/vault/signature_request/signature_request.candidates");
  const portal = require("../../src/modules/portal/portal_quotation.service");
  const recordLabel = require("../../src/shared/notifications/record-label");
  let pool;
  let c;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    await c.query(
      "INSERT INTO app_user (user_id, email, full_name, password_hash, status) VALUES ($1, $2, 'Quote Owner', 'not-a-hash', 'ACTIVE')",
      [OWNER, `client-file-${tag()}@revamp.test`],
    );
    jest.spyOn(require("../../src/services/email.service"), "send").mockResolvedValue({ messageId: "<test@praxis>" });
    noBrowser();
  });

  afterAll(async () => {
    if (c) {
      // Leave the outbox drained, as a later suite expects to find it.
      const dispatcher = require("../../src/orchestration/dispatcher");
      for (let i = 0; i < 25; i += 1) {
        const out = await dispatcher.dispatchPending(c, { limit: 200 });
        if (!out.scanned || out.scanned < 200) break;
      }
      c.release();
    }
    jest.restoreAllMocks();
    if (pool) await pool.end();
  });

  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];
  const row = (id) => one("SELECT * FROM quotation WHERE quotation_id = $1", [id]);

  async function prospect(name) {
    return leads.capture(c, {
      data: {
        company_name: name, contact_name: "Awa Ndiaye", email: `${tag()}@prospect.test`, phone: `+237 ${crypto.randomInt(100000000, 999999999)}`,
        entity_id: ENTITY, next_step: { action: "Call back", due_at: soon() },
      },
      actor,
    });
  }
  const LINES = [{ label: "File opening", qty: 1, unit_price: 50000 }, { label: "Delivery to Bonaberi", qty: 2, unit_price: 90000 }];
  const draft = (lead, extra = {}) => quotations.createDraft(c, { data: { lead_id: lead.lead_id, entity_id: ENTITY, valid_until: soon(), lines: LINES, ...extra }, actor });
  async function send(id) {
    // The approval chain has its own suite; here the draft is approved as it would leave it.
    await c.query("UPDATE quotation SET approval_state = 'APPROVED' WHERE quotation_id = $1 AND status = 'DRAFT'", [id]);
    return (await sending.send(c, { id, input: { to: `${tag()}@prospect.test`, subject: "Your quotation", message: "Here it is.", signatory: listedSignatory() }, actor, origin: "https://tenant.test", env: "live" })).quotation;
  }
  /** The yes, and what the outbox does with it a moment later. */
  async function won(id) {
    await quotations.accept(c, { id, actor });
    await handler.run(c, { entity_ref: `quotation:${id}`, actor_user_id: null });
    return row(id);
  }
  /** What a signature covers on this quotation, as its verification works it out. */
  async function seal(id) {
    return canonical.hash("QUOTATION", (await template.loadRecord(c, "QUOTATION", id)).data);
  }

  test("what proves the yes is a document of the quotation, then of the file it opens (QUO-8)", async () => {
    const acceptance = require("../../src/modules/commercial/quotation/quotation.acceptance");
    const { quotation_id: id } = await draft(await prospect(`Proof ${tag()}`));
    await send(id);
    const scan = (doc_type, of = id) => one(
      "INSERT INTO document_vault (doc_type, entity_ref, storage_path, content_hash, status, original_name) VALUES ($1, $2, $3, $4, 'VERIFIED', 'order.pdf') RETURNING doc_id",
      [doc_type, `quotation:${of}`, `test/vault/doc_${uid()}.pdf`, tag()],
    );
    const elsewhere = await scan("CLIENT_PURCHASE_ORDER", uid());
    const input = (doc) => ({ how: "PURCHASE_ORDER", document_id: doc.doc_id, order_number: "PO-77" });
    await expect(acceptance.record(c, { id, input: input(elsewhere), actor })).rejects.toMatchObject({ code: "ACCEPTANCE_PROOF_MISSING" });

    const order = await scan("CLIENT_PURCHASE_ORDER");
    await acceptance.record(c, { id, input: input(order), actor });
    await handler.run(c, { entity_ref: `quotation:${id}`, actor_user_id: null });
    const after = await row(id);
    expect(after).toMatchObject({ status: "ACCEPTED", acceptance_how: "PURCHASE_ORDER", acceptance_document_id: order.doc_id, acceptance_order_number: "PO-77" });
    expect(after.dossier_id).toBeTruthy();
    expect((await one("SELECT dossier_id FROM document_vault WHERE doc_id = $1", [order.doc_id])).dossier_id).toBe(after.dossier_id);
  });

  test("the email that holds their yes is found among what this person may read", async () => {
    const acceptance = require("../../src/modules/commercial/quotation/quotation.acceptance");
    const from = `${tag()}@prospect.test`;
    const word = `agreed${tag()}`;
    const at = new Date();
    const { email_connection_id: box } = await one(
      "INSERT INTO email_connection (provider, kind, email_address, owner_user_id, status) VALUES ('imap_smtp', 'PERSONAL', $1, $2, 'CONNECTED') RETURNING email_connection_id",
      [`sales-${tag()}@company.test`, OWNER],
    );
    const { email_thread_id: thread } = await one(
      `INSERT INTO email_thread (email_connection_id, thread_key, subject, participants, first_message_at, last_message_at, message_count, visibility)
       VALUES ($1, $2, 'Your quotation', $3::citext[], $4, $4, 2, 'PRIVATE') RETURNING email_thread_id`,
      [box, uid(), [from], at],
    );
    const say = (direction, by, words) => one(
      `INSERT INTO email_message (email_thread_id, email_connection_id, external_message_id, message_id_header, direction, folder, from_address, to_address, subject, body_text, body_preview, received_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, ARRAY['x@company.test']::citext[], 'Your quotation', $8, $8, $9) RETURNING email_message_id`,
      [thread, box, uid(), `<${uid()}@test>`, direction, direction === "IN" ? "INBOX" : "SENT", by, words, at],
    );
    await say("OUT", "sales@company.test", `Have you ${word}?`);
    const yes = await say("IN", from, `We have ${word}.`);

    const ids = async (opts) => (await acceptance.emails(c, { actor, refs: [], addresses: [], ...opts })).map((m) => m.email_message_id);
    expect(await ids({ addresses: [from] })).toEqual([yes.email_message_id]);
    expect(await ids({ q: word })).toEqual([yes.email_message_id]);
    expect(await ids({ q: word, actor: { user_id: uid() } })).toEqual([]);
    expect(await acceptance.readEmail(c, { actor, messageId: yes.email_message_id })).toMatchObject({ from_address: from, body_text: `We have ${word}.` });
    await expect(acceptance.readEmail(c, { actor: { user_id: uid() }, messageId: yes.email_message_id })).rejects.toMatchObject({ code: "EMAIL_GONE" });
  });

  test("15730: rows from before it keep what they print, and learn their client and their file", async () => {
    const t = tag();
    const [CLIENT, PROSPECT, OF_CLIENT, REQUEST, DRAFT, SENT, ACCEPTED, DIRECT] = Array.from({ length: 8 }, uid);
    await c.query("BEGIN");
    try {
      await c.query("INSERT INTO client_master (client_id, name, niu, rccm, payment_terms_days) VALUES ($1, $2, $3, NULL, 45)", [CLIENT, `Baobab ${t}`, `M0${t}`]);
      const lead = "INSERT INTO lead (lead_id, company_name, contact_name, email, status, source, intake_channel, entity_id, client_id, payment_terms_days) VALUES ($1, $2, 'Awa Ndiaye', $3, 'OPEN', 'MANUAL', 'MANUAL', $4, $5, 15)";
      await c.query(lead, [PROSPECT, `Prospect ${t}`, `p-${t}@prospect.test`, ENTITY, null]);
      await c.query(lead, [OF_CLIENT, `Baobab ${t}`, `b-${t}@client.test`, ENTITY, CLIENT]);
      const file = await one("INSERT INTO dossier (dossier_id, entity_id, client_id, ref) VALUES ($1, $2, $3, $4) RETURNING dossier_id", [uid(), ENTITY, CLIENT, `F-${t}`]);
      await settled(c, file.dossier_id);
      await c.query("INSERT INTO quote_request (quote_request_id, lead_id, stage, dossier_id) VALUES ($1, $2, 'WON', $3)", [REQUEST, OF_CLIENT, file.dossier_id]);
      const q = "INSERT INTO quotation (quotation_id, entity_id, lead_id, client_id, quote_request_id, status, updated_at) VALUES ($1, $2, $3, $4, $5, $6, now() - interval '40 days')";
      await c.query(q, [DRAFT, ENTITY, PROSPECT, null, null, "DRAFT"]);
      await c.query(q, [SENT, ENTITY, PROSPECT, null, null, "SENT"]);
      await c.query(q, [ACCEPTED, ENTITY, OF_CLIENT, null, REQUEST, "ACCEPTED"]);
      await c.query(q, [DIRECT, ENTITY, null, CLIENT, null, "SENT"]);
      const when = (await row(SENT)).updated_at;

      const sql = fs.readFileSync(MIGRATION, "utf8");
      await c.query(sql);
      const first = await Promise.all([DRAFT, SENT, ACCEPTED, DIRECT].map(row));
      await c.query(sql); // a second run changes nothing
      expect(await Promise.all([DRAFT, SENT, ACCEPTED, DIRECT].map(row))).toEqual(first);

      const [dr, se, ac, di] = first;
      expect(dr).toMatchObject({ party_snapshot: null, client_id: null });
      expect(se).toMatchObject({ party_snapshot: { name: `Prospect ${t}`, lines: ["Awa Ndiaye", `p-${t}@prospect.test`] }, payment_terms_days: 15, client_id: null });
      // Signed as a prospect, a client since: the page keeps the prospect's block.
      expect(ac).toMatchObject({ party_snapshot: { name: `Baobab ${t}`, lines: ["Awa Ndiaye", `b-${t}@client.test`] }, client_id: CLIENT, dossier_id: file.dossier_id });
      expect(di).toMatchObject({ party_snapshot: { name: `Baobab ${t}`, lines: [`NIU M0${t}`] }, payment_terms_days: 45, dossier_id: null });
      expect(se.updated_at).toEqual(when);
      expect((await one("SELECT tgenabled FROM pg_trigger WHERE tgname = 'trg_quotation_updated' AND tgrelid = 'quotation'::regclass")).tgenabled).toBe("O");
    } finally {
      await c.query("ROLLBACK");
    }
  });

  test("a prospect's yes: one client and one file, on the quotation, and the signed page unchanged", async () => {
    const name = `Savane ${tag()}`;
    const lead = await prospect(name);
    const q = await draft(lead);
    // Without a number yet, an alert says who it is for: a prospect is no client, and a code says nothing.
    const called = () => recordLabel.resolve(c, `quotation:${q.quotation_id}`);
    expect(await called()).toMatchObject({ noun: "Quotation", label: `for ${name}` });
    const sent = await send(q.quotation_id);
    expect(await called()).toMatchObject({ label: sent.doc_number, party: name });
    const block = { name, lines: ["Awa Ndiaye", lead.email] };
    expect((await row(q.quotation_id)).party_snapshot).toEqual(block);
    const sealed = await seal(q.quotation_id);
    // Before there is a client, the person to write to is the company row's own contact.
    const signer = async () => (await candidates.list(c, { docType: "QUOTATION", entityRef: `quotation:${q.quotation_id}` })).counterparty.signatories;
    // Whoever was named to sign is offered too, and stays once it is a client (SIG-23).
    const listed = expect.objectContaining({ source_ref: expect.stringMatching(/^party_signatory:/), email: listedSignatory().email });
    expect(await signer()).toEqual([listed, expect.objectContaining({ source_ref: `lead:${lead.lead_id}`, full_name: "Awa Ndiaye", email: lead.email, language: "en" })]);

    const after = await won(q.quotation_id);
    const { client_id: clientId } = await leads.get(c, lead.lead_id);
    expect(await signer()).toEqual([expect.objectContaining({ source_ref: expect.stringMatching(/^client_/) }), listed]);
    // What they signed is in their own portal.
    expect((await portal.list(c, { clientId })).map((x) => [x.quotation_id, x.status])).toEqual([[q.quotation_id, "ACCEPTED"]]);
    const request = await one("SELECT stage, dossier_id FROM quote_request WHERE quote_request_id = $1", [sent.quote_request_id]);
    expect(clientId).toBeTruthy();
    expect(request).toMatchObject({ stage: "WON" });
    expect(after).toMatchObject({ status: "ACCEPTED", client_id: clientId, dossier_id: request.dossier_id });
    expect(after.dossier_id).toBeTruthy();

    // Finance completes the client: what was signed stays as it was signed.
    await c.query("UPDATE client_master SET name = $2, niu = $3 WHERE client_id = $1", [clientId, `${name} SARL`, `M1${tag()}`]);
    expect(await quotationDoc.partyOf(c, await row(q.quotation_id))).toEqual(block);
    expect(await seal(q.quotation_id)).toBe(sealed);
    // A new draft for the same company reads the client's record.
    const next = await draft({ lead_id: lead.lead_id });
    expect((await quotationDoc.partyOf(c, await row(next.quotation_id))).name).toBe(`${name} SARL`);
  });

  test("marked won by hand before the client answered: their yes lands on the file already open", async () => {
    const lead = await prospect(`Edea ${tag()}`);
    const q = await draft(lead);
    const sent = await send(q.quotation_id);
    const win = await require("../../src/modules/sales/quote_request/quote_request.win").win(c, { id: sent.quote_request_id, via: "MANUAL", actor });
    expect((await row(q.quotation_id)).status).toBe("SENT");
    const after = await won(q.quotation_id);
    expect(after).toMatchObject({ status: "ACCEPTED", dossier_id: win.dossier_id });
    expect(after.client_id).toBeTruthy();
    expect((await one("SELECT count(*)::int AS n FROM dossier WHERE client_id = $1", [after.client_id])).n).toBe(1);
  });

  test("a corridor ends where the client said, on Request Costing's form and on the file: its port of entry is not known yet", async () => {
    const lead = await prospect(`Corridor ${tag()}`);
    const service = await one("SELECT service_type_id FROM service_type WHERE key = 'HINTERLAND_TRANSIT'");
    const request = uid();
    await c.query(
      "INSERT INTO quote_request (quote_request_id, lead_id, stage, service_type_id, origin_location, destination_location) VALUES ($1, $2, 'NEW', $3, 'Douala', 'N''Djamena')",
      [request, lead.lead_id, service.service_type_id],
    );
    const { form, values } = await require("../../src/modules/costing/costing_request/costing_request.service").fileForm(c, { quoteRequestId: request });
    const asked = Object.fromEntries(form.groups.flatMap((g) => g.fields).map((f) => [f.column_name, values[f.key]]));
    expect([asked.pol, asked.pod, asked.place_delivery]).toEqual(["Douala", undefined, "N'Djamena"]);

    const { quotation_id: id } = await draft(lead, { quote_request_id: request });
    await send(id);
    const { dossier_id: file } = await won(id);
    expect(await one("SELECT pol, pod, place_delivery FROM dossier WHERE dossier_id = $1", [file])).toEqual({ pol: "Douala", pod: null, place_delivery: "N'Djamena" });
  });

  test("sent again after a correction, it is addressed as corrected", async () => {
    const lead = await prospect(`Limbe ${tag()}`);
    const q = await draft(lead);
    await send(q.quotation_id);
    await c.query("UPDATE lead SET company_name = 'Limbe Corrected' WHERE lead_id = $1", [lead.lead_id]);
    expect((await quotationDoc.partyOf(c, await row(q.quotation_id))).name).toBe(lead.company_name);
    await send(q.quotation_id);
    expect((await quotationDoc.partyOf(c, await row(q.quotation_id))).name).toBe("Limbe Corrected");
  });

  test("priced on an open file: the request takes that file, and none opens beside it", async () => {
    const lead = await prospect(`Kribi ${tag()}`);
    const first = await draft(lead);
    await send(first.quotation_id);
    const { client_id: clientId, dossier_id: fileId } = await won(first.quotation_id);
    const files = () => one("SELECT count(*)::int AS n FROM dossier WHERE client_id = $1", [clientId]);
    expect((await files()).n).toBe(1);

    const extra = await draft({ lead_id: lead.lead_id }, { client_id: clientId, dossier_id: fileId, lines: [{ label: "Second delivery", qty: 1, unit_price: 80000 }] });
    const sent = await send(extra.quotation_id);
    const after = await won(extra.quotation_id);
    expect(after.dossier_id).toBe(fileId);
    expect(await one("SELECT stage, dossier_id FROM quote_request WHERE quote_request_id = $1", [sent.quote_request_id])).toEqual({ stage: "WON", dossier_id: fileId });
    expect((await files()).n).toBe(1);
  });

  describe("the invoice draft", () => {
    test("asked for before the outbox has run: the win runs first, then one draft with its client, file and lines", async () => {
      const lead = await prospect(`Mbalmayo ${tag()}`);
      const q = await draft(lead);
      await send(q.quotation_id);
      await quotations.accept(c, { id: q.quotation_id, actor });
      expect((await row(q.quotation_id)).client_id).toBeNull();

      // The win makes the file. Its reconciliation has to be settled before it is billed.
      await expect(quotations.convert(c, { id: q.quotation_id, actor })).rejects.toMatchObject({ code: "RECONCILIATION_UNSETTLED", status: 422 });
      await settled(c, (await row(q.quotation_id)).dossier_id);
      const { invoice_id: invoiceId } = await quotations.convert(c, { id: q.quotation_id, actor });
      const made = await row(q.quotation_id);
      const invoice = await one("SELECT client_id, dossier_id, status, currency FROM invoice WHERE invoice_id = $1", [invoiceId]);
      expect(made.status).toBe("CONVERTED");
      expect(invoice).toEqual({ client_id: made.client_id, dossier_id: made.dossier_id, status: "DRAFT", currency: "XAF" });
      expect(invoice.client_id && invoice.dossier_id).toBeTruthy();
      const { rows: lines } = await c.query("SELECT label, qty::float AS qty, unit_price::float AS unit_price FROM invoice_line WHERE invoice_id = $1 ORDER BY line_no", [invoiceId]);
      expect(lines).toEqual(LINES);
      // Typed by hand on the quotation, they name no charge: Submit asks for each by its words, before anybody approves.
      const invoices = require("../../src/modules/finance/final_invoice/final_invoice.service");
      expect(await invoices.previewTotals(c, { invoiceId })).toMatchObject({ totals: null, unnamed: LINES.map((l, i) => ({ line_no: i + 1, label: l.label })) });

      await expect(quotations.convert(c, { id: q.quotation_id, actor })).rejects.toMatchObject({ code: "QUOTATION_ALREADY_INVOICED", status: 409 });
      expect((await one("SELECT count(*)::int AS n FROM invoice WHERE dossier_id = $1", [made.dossier_id])).n).toBe(1);
      // The outbox delivers the yes after all of it: nothing is made twice.
      await handler.run(c, { entity_ref: `quotation:${q.quotation_id}`, actor_user_id: null });
      expect((await one("SELECT count(*)::int AS n FROM dossier WHERE client_id = $1", [made.client_id])).n).toBe(1);
    });

    // In euros or dollars it makes one in francs: quotation-rate-and-vat.test.js.
    test("asked for with the yes and refused: the yes stands, and the answer says only the invoice was not made", async () => {
      const q = await draft(await prospect(`Dollar ${tag()}`), { currency: "EUR" });
      await send(q.quotation_id);
      // As one sent in dollars before its rate was kept with it (15855).
      await c.query("UPDATE quotation SET currency = 'USD', fx_rate = NULL WHERE quotation_id = $1", [q.quotation_id]);
      await expect(quotations.accept(c, { id: q.quotation_id, convert: true, actor })).rejects.toMatchObject({
        code: "QUOTATION_CURRENCY", status: 422, details: { accepted: true },
        message: expect.stringMatching(/^The quotation is accepted\. Only the invoice draft was not created: /),
      });
      expect((await row(q.quotation_id)).status).toBe("ACCEPTED");
    });

    test("with no title, the document says the service and the route the client asked for (E2E-70)", async () => {
      const lead = await prospect(`Untitled ${tag()}`);
      const service = await one("SELECT service_type_id, COALESCE(name_en, name_fr) AS en, COALESCE(name_fr, name_en) AS fr FROM service_type WHERE name_fr IS NOT NULL ORDER BY key LIMIT 1");
      const request = uid();
      await c.query("INSERT INTO quote_request (quote_request_id, lead_id, stage, service_type_id, origin_location, destination_location) VALUES ($1, $2, 'NEW', $3, 'Paris', 'Douala')", [request, lead.lead_id, service.service_type_id]);
      const subject = async (extra) => {
        const q = await draft(lead, { quote_request_id: request, ...extra });
        return (await template.loadRecord(c, "QUOTATION", q.quotation_id)).data.subject;
      };
      expect(await subject({ language: "EN" })).toBe(`${service.en}, Paris to Douala`);
      expect(await subject({ language: "FR" })).toBe(`${service.fr}, Paris vers Douala`);
      expect(await subject({ title: "Machines for the plant" })).toBe("Machines for the plant");
    });

    test("nobody to invoice: said so, and nothing is made", async () => {
      const id = uid();
      await c.query("INSERT INTO quotation (quotation_id, entity_id, status, currency) VALUES ($1, $2, 'ACCEPTED', 'XAF')", [id, ENTITY]);
      await expect(quotations.convert(c, { id, actor })).rejects.toMatchObject({ code: "QUOTATION_NO_CLIENT", status: 422 });
      expect((await row(id)).status).toBe("ACCEPTED");
    });
  });
});
