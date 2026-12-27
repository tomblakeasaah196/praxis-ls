"use strict";

/**
 * What a document's own page says of its language and its emails, against a
 * real Postgres.
 *
 *   E2E-118  A quotation prints in the one language it was written in, yet its
 *            page offered French and English buttons that changed nothing.
 *   E2E-119  Its history read "Emailed to ..." for an email TEST had withheld.
 *            It says what became of each one: gone, withheld, refused, returned.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema), like every suite here.
 */

const crypto = require("crypto");
const { nested } = require("./helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a document's own page (real Postgres)", () => {
  const controller = require("../../src/modules/documents/template/template.controller");
  const tag = crypto.randomBytes(3).toString("hex");
  const BUYER = `buyer.${tag}@client.test`;
  let pool;
  let raw;
  let c;
  let reader;

  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];
  const day = (n) => new Date(Date.UTC(2027, 0, n, 9));

  /** The answer the page receives, as the route gives it to this reader. */
  const page = (docType, id, language = null) => new Promise((resolve, reject) => {
    const req = {
      params: { docType, id }, viewQuery: { language }, user: { user_id: reader },
      tenantDb: (fn) => fn(c), identityDb: (fn) => fn(c),
    };
    controller.view(req, { json: (body) => resolve(body.data) }, reject);
  });
  const quotation = async (language) => (await one(
    "INSERT INTO quotation (entity_id, language, status, currency) VALUES ($1, $2, 'SENT', 'XAF') RETURNING quotation_id",
    [process.env.TEST_ENTITY_ID, language],
  )).quotation_id;
  const emailed = (ref, status, at, extra = {}) => c.query(
    "INSERT INTO email_send_log (to_address, subject, entity_ref, status, provider_message_id, sent_at) VALUES ($1, 'Your quotation', $2, $3, $4, $5)",
    [extra.to || BUYER, ref, status, extra.messageId || null, at],
  );
  const returned = (type, over) => c.query(
    "INSERT INTO email_bounce (recipient, bounce_type, original_message_id, original_message_id_header, reported_at) VALUES ($1, $2, $3, $4, $5)",
    [over.to || BUYER, type, over.id || null, over.header || null, over.at],
  );
  async function link(ref, at) {
    const { request_id: id } = await one(
      "INSERT INTO signature_request (entity_ref, doc_type, content_hash, allowed_presets, status, created_by) VALUES ($1, 'QUOTATION', 'x', '{DRAWN}', 'SENT', $2) RETURNING request_id",
      [ref, reader],
    );
    await c.query(
      `INSERT INTO signature_party (request_id, sequence_no, party_kind, source, full_name, email, allowed_presets, status, sent_at)
       VALUES ($1, 1, 'COUNTERPARTY', 'ON_FILE', 'Ama Buyer', $2, '{DRAWN}', 'SENT', $3)`,
      [id, BUYER, at],
    );
  }
  const said = (history) => history.map(({ kind, who, status, email_status: left }) => [kind, who, left || status || null]);

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    reader = (await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Reader', 'x', 'ACTIVE') RETURNING user_id", [`reader.${tag}@example.test`])).user_id;
  });

  /** One case that fails leaves the others their connection. */
  beforeEach(() => raw.query("SAVEPOINT one_case"));
  afterEach(() => raw.query("ROLLBACK TO SAVEPOINT one_case"));

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  describe("its language", () => {
    test("a quotation keeps the one it was written in, and the page offers no other", async () => {
      const id = await quotation("fr");
      expect(await page("QUOTATION", id, "en")).toMatchObject({ language: "fr", language_fixed: true });
    });

    test("an invoice is printed in the one that is picked", async () => {
      const { invoice_id: id } = await one("INSERT INTO invoice (entity_id, type, status) VALUES ($1, 'FINAL', 'DRAFT') RETURNING invoice_id", [process.env.TEST_ENTITY_ID]);
      expect(await page("FINAL_INVOICE", id, "fr")).toMatchObject({ language: "fr", language_fixed: false });
      expect(await page("FINAL_INVOICE", id, "en")).toMatchObject({ language: "en", language_fixed: false });
    });
  });

  describe("its emails", () => {
    test("gone, withheld by TEST or refused by the mail server: each says so, newest first", async () => {
      const id = await quotation("en");
      const ref = `quotation:${id}`;
      await emailed(ref, "SENT", day(4));
      await emailed(ref, "SUPPRESSED", day(5));
      await emailed(ref, "FAILED", day(6));
      const { history, ...rest } = await page("QUOTATION", id);
      expect(said(history)).toEqual([["emailed", BUYER, "FAILED"], ["emailed", BUYER, "SUPPRESSED"], ["emailed", BUYER, "SENT"]]);
      expect(rest).not.toHaveProperty("message_ids");
    });

    test("one that came back is a line of its own, on the day the mail server said so", async () => {
      const id = await quotation("en");
      const ref = `quotation:${id}`;
      const gone = `<${tag}.gone@praxis.test>`;
      const slow = `<${tag}.slow@praxis.test>`;
      await emailed(ref, "SENT", day(4), { messageId: gone });
      await emailed(ref, "SENT", day(5), { messageId: slow, to: `slow.${tag}@client.test` });
      await returned("HARD", { header: gone, at: day(7) });
      // A second report of the same return, a delay, and somebody else's return add nothing.
      await returned("HARD", { header: gone, at: day(8) });
      await returned("SOFT", { header: slow, to: `slow.${tag}@client.test`, at: day(8) });
      await returned("HARD", { header: `<${tag}.other@praxis.test>`, at: day(8) });
      const { history } = await page("QUOTATION", id);
      expect(said(history)).toEqual([["returned", BUYER, null], ["emailed", `slow.${tag}@client.test`, "SENT"], ["emailed", BUYER, "SENT"]]);
      expect(new Date(history[0].at)).toEqual(day(8));
    });

    test("a signing link says whether its email left; an email sent before it keeps its line", async () => {
      const id = await quotation("en");
      const ref = `quotation:${id}`;
      await emailed(ref, "SENT", day(2));
      await emailed(ref, "SUPPRESSED", new Date(day(4).getTime() - 3000));
      await link(ref, day(4));
      // Its reminder is part of the link, not one more email of the quotation.
      await emailed(ref, "SENT", day(9));
      const { history } = await page("QUOTATION", id);
      expect(said(history)).toEqual([["sign_link", "Ama Buyer", "SUPPRESSED"], ["emailed", BUYER, "SENT"]]);
    });

    test("mail written in the reader's own mailbox is there, and a draft of one is not", async () => {
      const id = await quotation("en");
      const ref = `quotation:${id}`;
      const { email_connection_id: box } = await one(
        "INSERT INTO email_connection (provider, kind, email_address, owner_user_id, status) VALUES ('imap_smtp', 'PERSONAL', $1, $2, 'CONNECTED') RETURNING email_connection_id",
        [`reader.${tag}@company.test`, reader],
      );
      const { email_thread_id: thread } = await one(
        `INSERT INTO email_thread (email_connection_id, thread_key, subject, participants, first_message_at, last_message_at, message_count, entity_ref, visibility)
         VALUES ($1, $2, 'Your quotation', $3::citext[], $4, $4, 3, $5, 'COMPANY') RETURNING email_thread_id`,
        [box, crypto.randomUUID(), [BUYER], day(4), ref],
      );
      const message = async (direction, folder, at) => (await one(
        `INSERT INTO email_message (email_thread_id, email_connection_id, external_message_id, message_id_header, direction, folder, from_address, to_address, subject, body_text, body_preview, received_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, ARRAY[$8]::citext[], 'Your quotation', 'Here it is.', 'Here it is.', $9) RETURNING email_message_id`,
        [thread, box, crypto.randomUUID(), `<${crypto.randomUUID()}@company.test>`, direction, folder, direction === "OUT" ? `reader.${tag}@company.test` : BUYER, direction === "OUT" ? BUYER : `reader.${tag}@company.test`, at],
      )).email_message_id;
      const sent = await message("OUT", "SENT", day(4));
      await message("IN", "INBOX", day(5));
      await message("OUT", "DRAFTS", day(6));
      expect(said((await page("QUOTATION", id)).history)).toEqual([["emailed", BUYER, null]]);
      await returned("HARD", { id: sent, at: day(7) });
      expect(said((await page("QUOTATION", id)).history)).toEqual([["returned", BUYER, null], ["emailed", BUYER, null]]);
    });
  });
});
