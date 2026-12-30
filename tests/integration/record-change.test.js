"use strict";

/**
 * The day a person last changed a record, against a REAL database (owner,
 * 30/12/2026): "an edit, a status change, or something added inside: a contact or
 * document on a client, a payment on an invoice. Opening a page and automatic
 * checks never count."
 *
 * The registers sort by it and the 360s name who was behind it. It is kept with
 * the audit line of the act (src/shared/records/change.js), so each case here is
 * the act itself, done by the service the screen calls. The rules one by one are
 * in tests/unit/record-kinds.test.js.
 *
 * Everything happens in one transaction that is rolled back, but for the case of
 * two people at once, which needs two and takes its rows away. Needs DATABASE_URL
 * and TEST_ENTITY_ID; skipped otherwise.
 */

const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
const { clientPapers } = require("./helpers/client-papers");
const { ownerFile } = require("./helpers/owner-file");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const [MIGRATION] = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/16600_record_change.sql"), "utf8").split(/\r?\n-- VERIFY/);

d("the day a person last changed a record (real Postgres)", () => {
  const bench = clientPapers();
  const owner = ownerFile(bench);
  const { isolated, one, receive, quote } = bench;
  const { acceptedFile, bill, TOTAL } = owner;
  const at = (p) => require(`../../src/modules/${p}`);
  const nested = at("master/_shared/nested");
  const { audit } = require("../../src/shared/events/emit");
  const storage = require("../../src/services/storage.service");
  let c;
  let svc;
  let bank;
  let me;

  beforeAll(async () => {
    const on = await bench.open();
    ({ c, svc, bank } = on);
    await owner.open(on);
    jest.spyOn(storage, "put").mockImplementation(async (_bytes, { key }) => ({ key }));
    ({ user_id: me } = await one(
      "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Aicha Ngono', 'x', 'ACTIVE') RETURNING user_id", [`changes-${bench.tag}@example.test`]));
    // From here on, everything is done by somebody.
    bench.actor.user_id = me;
  }, 60000);
  afterAll(bench.close);

  /** The records `act` moved, by name, with who it was. Nothing is kept from before it. */
  async function moved(act) {
    await c.query("DELETE FROM record_change");
    await act();
    const { rows } = await c.query("SELECT entity_ref, changed_by, changed_at = now() AS now FROM record_change ORDER BY entity_ref");
    return rows;
  }
  const by = (who, ...refs) => [...refs].sort().map((entity_ref) => ({ entity_ref, changed_by: who, now: true }));

  test("an edit of a client, and a contact added to it, corrected or taken off", isolated(async () => {
    const id = await bench.client();
    const clients = at("master/client_master/client_master.service");
    const contacts = nested.partyResource("client", "contacts");
    expect(await moved(() => clients.update(c, { id, patch: { website: "https://client.example" }, actor: bench.actor }))).toEqual(by(me, `client:${id}`));

    let contact;
    expect(await moved(async () => {
      contact = await contacts.create(c, { parentId: id, data: { name: "Aline Mbarga", is_primary: true }, actor: bench.actor });
    })).toEqual(by(me, `client:${id}`));
    expect(await moved(() => contacts.update(c, { parentId: id, id: contact.contact_id, patch: { phone: "+237 699 000 000" }, actor: bench.actor }))).toEqual(by(me, `client:${id}`));
    expect(await moved(() => contacts.remove(c, { parentId: id, id: contact.contact_id, actor: bench.actor }))).toEqual(by(me, `client:${id}`));
  }));

  test("a file put on a record, and taken off it again; on the operations file it is for as well", isolated(async () => {
    const { clientId, dossierId } = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    const vault = at("vault/document_vault/document_vault.service");
    const trash = at("vault/document_vault/document_vault.trash");
    const file = () => ({ buffer: Buffer.from("%PDF-1.4 a scan"), mimetype: "application/pdf", originalname: "scan.pdf" });
    const put = (on) => vault.createDocument(c, { file: file(), docType: "OTHER", slug: "test", actor: bench.actor, ...on });
    const removing = (id) => trash.removeFromLibrary(c, { ids: [id], actor: bench.actor, allowed: async () => true });

    let doc;
    expect(await moved(async () => { doc = await put({ entityRef: `client:${clientId}` }); })).toEqual(by(me, `client:${clientId}`, `document_vault:${doc.doc_id}`));
    expect(await moved(() => removing(doc.doc_id))).toEqual(by(me, `client:${clientId}`, `document_vault:${doc.doc_id}`));
    expect(await moved(() => trash.restore(c, { id: doc.doc_id, actor: bench.actor, mayRemove: async () => true }))).toEqual(by(me, `client:${clientId}`, `document_vault:${doc.doc_id}`));
    // A paper of the shipment is on the file, not on its client; one filed under the client alone is on the client.
    expect(await moved(async () => { doc = await put({ dossierId, clientId }); })).toEqual(by(me, `document_vault:${doc.doc_id}`, `dossier:${dossierId}`));
    expect(await moved(async () => { doc = await put({ clientId }); })).toEqual(by(me, `client:${clientId}`, `document_vault:${doc.doc_id}`));
  }));

  test("a payment put on an invoice, and the same payment taken back", isolated(async () => {
    const file = await acceptedFile();
    const invoiceId = await bill(file);
    let receiptId;
    const paid = await moved(async () => { receiptId = await receive(file.clientId, TOTAL); });
    expect(paid).toEqual(expect.arrayContaining(by(me, `invoice:${invoiceId}`, `payment_receipt:${receiptId}`)));

    const { entry_id: entryId } = await one("SELECT entry_id FROM payment_receipt WHERE receipt_id = $1", [receiptId]);
    const back = await moved(() => at("master/treasury_account/treasury_account.service").reverseEntry(c, { accountId: bank.treasury_account_id, entryId, reason: "Returned unpaid", actor: bench.actor }));
    expect(back).toEqual(expect.arrayContaining(by(me, `invoice:${invoiceId}`, `payment_receipt:${receiptId}`)));
  }));

  test("a deposit the client paid: on the deposit invoice that asked for it", isolated(async () => {
    const file = await acceptedFile();
    const { deposit_invoice_id: asked } = await at("finance/deposit_invoice/deposit_invoice.service").issue(c, { dossierId: file.dossierId, amount: 1000000, issuedOn: bench.today, actor: bench.actor });
    let paid;
    const refs = await moved(async () => { ({ advance: paid } = await owner.pay(file, 400000, { depositInvoiceId: asked })); });
    expect(refs).toEqual(expect.arrayContaining(by(me, `advance:${paid.advance_id}`, `deposit_invoice:${asked}`)));
  }));

  test("a price set on a line of the dictionary: on the line, and corrected the same day on both", isolated(async () => {
    const dictionary = at("master/financial_dictionary/financial_dictionary.service");
    const { id, code } = await one("SELECT dictionary_item_id AS id, code FROM dictionary_item WHERE code = $1", [`#S${bench.tag}`]);
    const price = (rate) => moved(() => dictionary.supersedeRate(c, { id, data: { rate, effective_from: bench.today }, actor: bench.actor }));
    expect(await price(1500)).toEqual(by(me, `dict:${code}`));
    const again = await price(1600);
    const { expense_rate_id: rateId } = await one("SELECT expense_rate_id FROM expense_rate WHERE dictionary_item_id = $1 AND effective_to IS NULL", [id]);
    expect(again).toEqual(by(me, `dict:${code}`, `expense_rate:${rateId}`));
  }));

  test("a client who answers from a link: the record moves, and nobody of ours is named", isolated(async () => {
    const file = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    const id = await quote({ client_id: file.clientId, dossier_id: file.dossierId });
    await bench.send(id);
    const answered = await moved(() => svc.quotations.accept(c, { id, actor: {}, by: { name: "Client Buyer", email: "buyer@client.test" }, via: "LINK" }));
    expect(answered).toContainEqual({ entity_ref: `quotation:${id}`, changed_by: null, now: true });
  }));

  test("nothing, when a page is opened and when the system checks a record by itself", isolated(async () => {
    const file = await acceptedFile();
    const id = await bill(file);
    const viewer = { user_id: me };
    expect(await moved(async () => {
      // The client's page runs its compliance check as it opens, and raises what is missing.
      await at("master/party-360.service").clientDossier(c, { partyId: file.clientId, canSeeFinancials: true, viewer });
      await svc.invoices.get(c, id);
      await at("operations/operations_file/operations_file.service").get(c, file.dossierId);
      await audit(c, { actorUserId: null, action: "invoice.reminder_sent", moduleKey: "MOD-52", entityRef: `invoice:${id}` });
      await audit(c, { actorUserId: me, action: "client.bank_revealed", moduleKey: "MOD-03", entityRef: `client:${file.clientId}` });
    })).toEqual([]);
  }));

  test("an act that is refused leaves the day where it was", isolated(async () => {
    const id = await bench.client();
    expect(await moved(async () => {
      await c.query("SAVEPOINT refused");
      await audit(c, { actorUserId: me, action: "client.updated", moduleKey: "MOD-03", entityRef: `client:${id}` });
      await c.query("ROLLBACK TO SAVEPOINT refused");
    })).toEqual([]);
  }));

  /**
   * Writing a line of the trail never made anybody wait, and two people adding to
   * one client at the same moment must not start to: each of two long saves could
   * then hold what the other needs.
   */
  test("two people changing one record at the same moment never wait for each other", async () => {
    const { Pool } = require("pg");
    const { keptWith } = require("../../src/shared/records/change");
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
    const [a, b] = [await pool.connect(), await pool.connect()];
    const ref = `client:${randomUUID()}`;
    const [aicha, boris] = [randomUUID(), randomUUID()];
    // Everything but the line of the trail, which nobody could take away again.
    const change = (who) => [keptWith("SELECT 1", "$1", "$2"), [[ref], who]];
    const rows = async () => (await pool.query("SELECT changed_by FROM record_change WHERE entity_ref = $1", [ref])).rows.map((r) => r.changed_by).sort();
    try {
      for (const con of [a, b]) await con.query("SET lock_timeout = '2s'");
      // Twice: once with no row yet, once with both of them held by the other.
      for (let turn = 0; turn < 2; turn += 1) {
        await a.query("BEGIN");
        await b.query("BEGIN");
        await a.query(...change(aicha));
        await b.query(...change(boris));
        await a.query("COMMIT");
        await b.query("COMMIT");
      }
      // Whoever reads takes the latest: two or three rows are still one last change.
      expect((await rows()).length).toBeLessThanOrEqual(3);
      expect(new Set(await rows())).toEqual(new Set([aicha, boris]));
      // Nobody else in the way: the rows there are move, and none is added.
      const before = (await rows()).length;
      await a.query(...change(aicha));
      expect(await rows()).toEqual(Array(before).fill(aicha));
    } finally {
      await pool.query("DELETE FROM record_change WHERE entity_ref = $1", [ref]);
      a.release();
      b.release();
      await pool.end();
    }
  });

  describe("the trail kept before this one (migration 16600)", () => {
    /** One line of the trail as it was written then, some days ago. */
    const line = (daysAgo, { who = null, action, ref, before = null, after = null }) => c.query(
      `INSERT INTO immutable_ledger (created_at, actor_user_id, action, module_key, entity_ref, before_json, after_json)
       VALUES (now() - $1 * interval '1 day', $2, $3, 'MOD-03', $4, $5, $6)`,
      [daysAgo, who, action, ref, before && JSON.stringify(before), after && JSON.stringify(after)],
    );
    const kept = async (ref) => (await c.query(
      "SELECT extract(day FROM now() - changed_at)::int AS days, changed_by FROM record_change WHERE entity_ref = $1", [ref],
    )).rows;

    test("is read once: the last act of a person counts, and nothing the system did after it", isolated(async () => {
      const [client, contact, invoice, invoice2, opened] = Array.from({ length: 5 }, () => randomUUID());
      await line(40, { who: me, action: "client.updated", ref: `client:${client}` });
      await line(12, { who: me, action: "client_contact.created", ref: `client_contact:${contact}`, after: { client_id: client } });
      await line(3, { who: me, action: "client.bank_revealed", ref: `client:${client}` });
      await line(1, { action: "client.compliance_checked", ref: `client:${client}` });
      await line(8, { who: me, action: "credit_note.updated", ref: `credit_note:${invoice}` });
      await line(5, { action: "quotation.accepted", ref: `quotation:${invoice2}` });
      await line(2, { action: "client.compliance_checked", ref: `client:${opened}` });
      await line(6, { who: me, action: "dictionary_item.updated", ref: `dict:#S${bench.tag}` });
      await line(7, { who: me, action: "meeting.minutes_saved", ref: `meeting:${contact}#minutes` });
      await c.query("DELETE FROM record_change");
      await c.query(MIGRATION);
      expect(await kept(`client:${client}`)).toEqual([{ days: 12, changed_by: me }]);
      expect(await kept(`invoice:${invoice}`)).toEqual([{ days: 8, changed_by: me }]);
      expect(await kept(`quotation:${invoice2}`)).toEqual([{ days: 5, changed_by: null }]);
      expect(await kept(`client:${opened}`)).toEqual([]);
      // A code of the dictionary begins with a #; after an id, it names a part of the record.
      expect(await kept(`dict:#S${bench.tag}`)).toEqual([{ days: 6, changed_by: me }]);
      expect(await kept(`meeting:${contact}`)).toEqual([{ days: 7, changed_by: me }]);

      const { n } = await one("SELECT count(*)::int AS n FROM record_change");
      expect((await one("SELECT count(DISTINCT entity_ref)::int AS n FROM record_change")).n).toBe(n);
      await c.query(MIGRATION);
      expect((await one("SELECT count(*)::int AS n FROM record_change")).n).toBe(n);
    }));

    test("gives what the acts of today give: the same records, moved by the same people", isolated(async () => {
      const file = await acceptedFile();
      const contacts = nested.partyResource("client", "contacts");
      const live = await moved(async () => {
        await contacts.create(c, { parentId: file.clientId, data: { name: "Aline Mbarga" }, actor: bench.actor });
        await bill(file);
        await receive(file.clientId, TOTAL);
      });
      expect(live.length).toBeGreaterThan(3);
      const names = live.map((r) => r.entity_ref);
      await c.query("DELETE FROM record_change");
      await c.query(MIGRATION);
      const { rows } = await c.query(
        "SELECT entity_ref, changed_by, changed_at = now() AS now FROM record_change WHERE entity_ref = ANY($1) ORDER BY entity_ref", [names]);
      expect(rows).toEqual(live);
    }));
  });
});
