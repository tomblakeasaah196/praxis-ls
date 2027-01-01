"use strict";

/**
 * Chase Again, on a real database (MAI-41, MAI-40; tenant test of 31/12/2026):
 * the window opens inside the request's own conversation for whoever may answer
 * there, and a request is chased once a day, whoever presses.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (search_path =
 * the tenant schema); self-skips otherwise. Everything is rolled back.
 */

const mockSent = [];
jest.mock("../../src/modules/mail/mail/outbox.service", () => ({
  send: async (_c, _actor, m) => { mockSent.push(m); return { email_send_queue_id: `q-${mockSent.length}`, message_id_header: `<chase-${mockSent.length}@example.test>`, release_at: new Date(), undo_seconds: 0 }; },
  cancel: async (_c, _actor, id) => { mockSent.push({ cancelled: id }); },
}));

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("Chase Again (real Postgres)", () => {
  const requests = require("../../src/modules/vault/compliance_flag/compliance_request.service");
  const flags = require("../../src/modules/vault/compliance_flag/compliance_flag.service");
  const repo = require("../../src/modules/vault/compliance_flag/compliance_request.repo");
  const stamp = Date.now();
  let pool;
  let c;
  let owner;
  let colleague;
  let clientId;
  let requestId;
  let threadId;
  let box;
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const db = { tenantDb: (fn) => fn(c), identityDb: (fn) => fn(c) };
  const row = () => one("SELECT chase_count, message_ids, last_sent_at FROM compliance_doc_request WHERE request_id = $1", [requestId]);
  const written = (hours) => c.query("UPDATE compliance_doc_request SET last_sent_at = now() - ($2 || ' hours')::interval WHERE request_id = $1", [requestId, hours]);
  const chase = (user, input) => requests.chase(db, { requestId, input, actor: { user_id: user }, env: "live", slug: "citenant" });

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    await c.query("BEGIN");
    const user = async (n) => (await one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, $2, 'x') RETURNING user_id", [`${n}-${stamp}@example.test`, n])).user_id;
    owner = await user("Owner");
    colleague = await user("Colleague");
    const mailbox = async (n, who) => (await one(
      "INSERT INTO email_connection (email_address, owner_user_id, kind) VALUES ($1, $2, 'PERSONAL') RETURNING email_connection_id", [`${n}-${stamp}@example.test`, who],
    )).email_connection_id;
    box = { owner: await mailbox("papers", owner), colleague: await mailbox("colleague", colleague) };
    clientId = (await one("INSERT INTO client_master (name, legal_name, country_code) VALUES ($1, $1, 'CM') RETURNING client_id", [`Chase trial ${stamp}`])).client_id;
    await c.query("INSERT INTO client_contact (client_id, name, email, is_primary) VALUES ($1, 'Awa Ngono', 'awa@example.test', true)", [clientId]);
    const type = (await one(
      `INSERT INTO party_document_type (code, name, applies_to, is_required, required_for_activation, requires_expiry, requires_issuing_authority)
       VALUES ($1, $2, 'CLIENT', false, false, false, false) RETURNING document_type_id`, [`CHASE_${stamp}`, `Chase paper ${stamp}`],
    )).document_type_id;
    threadId = (await one(
      "INSERT INTO email_thread (email_connection_id, thread_key, subject, visibility, participants) VALUES ($1, $2, 'Documents needed: Chase trial', 'PRIVATE', ARRAY['awa@example.test']::citext[]) RETURNING email_thread_id",
      [box.owner, `chase-${stamp}`],
    )).email_thread_id;
    await c.query(
      `INSERT INTO email_message (email_thread_id, email_connection_id, direction, folder, from_address, to_address, cc_address, subject, message_id_header, external_message_id, received_at)
       VALUES ($1, $2, 'OUT', 'SENT', $3, ARRAY['awa@example.test'], ARRAY['paul@example.test'], 'Documents needed: Chase trial', $4::text, $4::text, now() - interval '3 days')`,
      [threadId, box.owner, `papers-${stamp}@example.test`, `<ask-${stamp}@example.test>`],
    );
    requestId = (await one(
      `INSERT INTO compliance_doc_request (entity_ref, party_kind, party_id, document_type_ids, email_connection_id, from_address, to_addresses, cc_addresses, subject, language, message_ids, created_at, last_sent_at)
       VALUES ('client:' || $1::text, 'client', $1::uuid, ARRAY[$2]::uuid[], $3, $4, ARRAY['awa@example.test'], ARRAY['paul@example.test'], 'Documents needed: Chase trial', 'fr', ARRAY[$5], now() - interval '3 days', now() - interval '3 days')
       RETURNING request_id`, [clientId, type, box.owner, `papers-${stamp}@example.test`, `<ask-${stamp}@example.test>`],
    )).request_id;
  });
  afterAll(async () => {
    if (!c) return;
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  test("the window opens in the request's conversation, for whoever may answer there", async () => {
    const mine = await requests.chaseOptions(db, { requestId, actor: { user_id: owner } });
    expect(mine).toMatchObject({
      to: ["awa@example.test"], cc: ["paul@example.test"], mailbox: box.owner, message: expect.stringContaining(`\n\n- Chase paper ${stamp}\n\n`),
      conversation: { conversation_id: threadId, reply_subject: "Re: Documents needed: Chase trial", to: ["awa@example.test"], cc: ["paul@example.test"] },
    });
    expect(mine.message).toMatch(/^Madame, Monsieur,\n\n/);
    // It is in somebody else's mailbox: a colleague writes from their own, and sees nothing of it.
    const theirs = await requests.chaseOptions(db, { requestId, actor: { user_id: colleague } });
    expect(theirs).toMatchObject({ mailbox: box.colleague, conversation: null });
    expect(theirs.mailboxes.map((m) => m.email_connection_id)).toEqual([box.colleague]);
  });

  test("chased once, then not again before the next day, by anybody", async () => {
    await chase(owner);
    expect(mockSent[0]).toMatchObject({ connectionId: box.owner, email_thread_id: threadId, to: ["awa@example.test"], cc: ["paul@example.test"] });
    expect(await row()).toMatchObject({ chase_count: 1, message_ids: [`<ask-${stamp}@example.test>`, "<chase-1@example.test>"] });
    await expect(chase(colleague, { connection_id: box.colleague, subject: "Your documents" })).rejects.toMatchObject({ code: "CHASED_RECENTLY", status: 409 });
    await expect(requests.chaseOptions(db, { requestId, actor: { user_id: owner } })).rejects.toMatchObject({ code: "CHASED_RECENTLY" });
    expect(mockSent).toHaveLength(1);
    await written(23);
    await expect(chase(owner)).rejects.toMatchObject({ code: "CHASED_RECENTLY" });
    await written(25);
    await chase(owner);
    expect(await row()).toMatchObject({ chase_count: 2 });
  });

  test("the second of two people at the same moment writes nothing", async () => {
    await written(25);
    expect(await repo.addSent(c, requestId, { messageId: "<late@example.test>", chase: true, after: 1 })).toBe(false);
    expect((await row()).message_ids).not.toContain("<late@example.test>");
    expect(await repo.addSent(c, requestId, { messageId: null, chase: true, after: 2 })).toBe(true);
    expect((await row()).message_ids).not.toContain(null);
  });

  test("the card says from when it can be used again", async () => {
    await require("../../src/modules/master/compliance/compliance.service").sync(c, { kind: "client", partyId: clientId });
    const shown = async () => (await flags.board(c, { q: `Chase trial ${stamp}` }, { canSeeStaff: true })).cards[0].requests[0];
    const { last_sent_at: last } = await row();
    expect((await shown()).chase_from).toEqual(new Date(last.getTime() + 24 * 3600000));
    await written(25);
    expect((await shown()).chase_from).toBeNull();
  });
});
