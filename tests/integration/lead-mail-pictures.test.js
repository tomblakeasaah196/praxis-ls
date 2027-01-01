"use strict";

/**
 * The pictures of a lead's emails, on a real database (LED-13, tenant test of
 * 31/12/2026): a colleague with no mailbox at all gets the parts an email draws
 * and its remote pictures through the lead, and through no other lead.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (search_path =
 * the tenant schema); self-skips otherwise. Everything is rolled back.
 */

const mockAsked = [];
jest.mock("../../src/modules/mail/mail/remote-image.service", () => ({
  imageFor: async (_c, messageId, url) => { mockAsked.push([messageId, url]); return { contentType: "image/png", buffer: Buffer.from("x") }; },
}));

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("the pictures of a lead's emails", () => {
  const leadMail = require("../../src/modules/sales/lead/lead.mail");
  const URL = "https://pictures.example.test/logo.png";
  const stamp = Date.now();
  let pool;
  let c;
  let ids;
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    const user = async (n) => (await one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, $2, 'x') RETURNING user_id", [`${n}-${stamp}@example.test`, n])).user_id;
    const lead = async (n) => (await one("INSERT INTO lead (company_name) VALUES ($1) RETURNING lead_id", [`${n} ${stamp}`])).lead_id;
    ids = { owner: await user("owner"), colleague: await user("colleague"), lead: await lead("Pictures trial"), other: await lead("Another trial") };
    ids.box = (await one("INSERT INTO email_connection (email_address, owner_user_id, kind) VALUES ($1, $2, 'PERSONAL') RETURNING email_connection_id", [`pictures-${stamp}@example.test`, ids.owner])).email_connection_id;
    ids.thread = (await one(
      "INSERT INTO email_thread (email_connection_id, thread_key, subject, entity_ref, visibility) VALUES ($1, $2, 'Our plant', $3, 'PRIVATE') RETURNING email_thread_id",
      [ids.box, `pictures-${stamp}`, `lead:${ids.lead}`],
    )).email_thread_id;
    ids.message = (await one(
      `INSERT INTO email_message (email_thread_id, email_connection_id, direction, folder, from_address, subject, body_html, external_message_id, received_at)
       VALUES ($1, $2, 'IN', 'INBOX', $3, 'Our plant', $4, gen_random_uuid()::text, now()) RETURNING email_message_id`,
      [ids.thread, ids.box, `stranger-${stamp}@elsewhere.test`, `<img src="cid:plant@x"><img src="${URL}">`],
    )).email_message_id;
    const vault = (await one("INSERT INTO document_vault (storage_path, original_name) VALUES ($1, 'plant.png') RETURNING doc_id", [`pending://pictures/${stamp}`])).doc_id;
    ids.part = (await one(
      `INSERT INTO email_attachment (email_message_id, vault_id, filename, content_type, disposition, content_id)
       VALUES ($1, $2, 'plant.png', 'image/png', 'inline', 'plant@x') RETURNING email_attachment_id`,
      [ids.message, vault],
    )).email_attachment_id;
  });

  afterAll(async () => {
    if (!c) return;
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  test("a colleague with no mailbox reads the parts the email draws, and Mail's answer about a stranger", async () => {
    const thread = await leadMail.read(c, await leadMail.scope(c, ids.lead), ids.thread, { userId: ids.colleague });
    expect(thread.can_open).toBe(false);
    expect(thread.messages).toHaveLength(1);
    expect(thread.messages[0]).toMatchObject({
      attachments: [],
      inline_parts: [{ email_attachment_id: ids.part, filename: "plant.png", content_id: "plant@x" }],
      image_trust: { trusted: false, reason: null },
    });
  });

  test("and its remote pictures, through that lead alone", async () => {
    expect(await leadMail.image(c, await leadMail.scope(c, ids.lead), ids.message, URL)).toMatchObject({ contentType: "image/png" });
    expect(mockAsked).toEqual([[ids.message, URL]]);
    const elsewhere = await leadMail.scope(c, ids.other);
    await expect(leadMail.image(c, elsewhere, ids.message, URL)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await c.query("UPDATE email_message SET folder = 'TRASH' WHERE email_message_id = $1", [ids.message]);
    await expect(leadMail.image(c, await leadMail.scope(c, ids.lead), ids.message, URL)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mockAsked).toHaveLength(1);
  });
});
