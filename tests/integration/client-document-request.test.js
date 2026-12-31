"use strict";

/**
 * A request to a client reaches the client (owner's test, 31/12/2026).
 *
 * "Request from Client" on the Documents tab only wrote rows in the client
 * portal. The portal tells the people who have signed in to it at least once;
 * for a new client that is nobody, and the screen said the request was sent.
 *
 *   - asked through the portal alone, a client nobody can be told of is refused,
 *     and nothing is written;
 *   - the Documents tab now asks by email, for ANY type of the list and for
 *     papers that have none, by a date; the portal carries the same request;
 *   - what is still waited for is what has not come in, flagged or not, so a
 *     reminder names it and the request closes by itself at the end.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (search_path =
 * the tenant schema); self-skips otherwise, like every suite in this directory.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("Request from Client", () => {
  let pool;
  let c;
  let clientId;
  let rib;
  const stamp = Date.now();
  const portal = require("../../src/modules/portal/portal_client.service");
  const requests = require("../../src/modules/vault/compliance_flag/compliance_request.service");
  const compliance = require("../../src/modules/master/compliance/compliance.service");
  const nested = require("../../src/modules/master/_shared/nested");
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const count = async (table) => (await one(`SELECT count(*)::int AS n FROM ${table} WHERE client_id = $1`, [clientId])).n;
  const lease = "Lease of the warehouse";

  /** What Request does on the tenant schema, around the outbox's queue. */
  async function ask(extra) {
    const input = {
      document_type_ids: [], others: [], connection_id: "00000000-0000-4000-8000-0000000000b1",
      to: ["awa@example.test"], cc: [], language: "en", ...extra,
    };
    const plan = await requests.prepareRequest(c, { kind: "client", partyId: clientId, input });
    const { request_id: requestId } = await requests.saveRequest(c, { plan, input, actor: {} });
    await requests.recordRequest(c, {
      plan, requestId, input, actor: {},
      queued: { message_id_header: `<${requestId}@example.test>`, from_address: "ops@example.test", release_at: new Date(), undo_seconds: 0 },
    });
    return { plan, requestId, row: () => one("SELECT * , due_on::text AS due FROM compliance_doc_request WHERE request_id = $1", [requestId]) };
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    clientId = (await one("INSERT INTO client_master (name, legal_name, country_code) VALUES ($1, $1, 'CM') RETURNING client_id", [`Request trial ${stamp}`])).client_id;
    await c.query("INSERT INTO client_contact (client_id, name, email, is_primary) VALUES ($1, 'Awa Ngono', 'awa@example.test', true)", [clientId]);
    // A type the company does not require of a client: no flag will ever name it.
    rib = await one(
      `INSERT INTO party_document_type (code, name, applies_to, is_required, required_for_activation, requires_expiry, requires_issuing_authority)
       VALUES ($1, $2, 'CLIENT', false, false, false, false) RETURNING document_type_id, name`,
      [`REQ_TRIAL_${stamp}`, `Trial paper ${stamp}`],
    );
    await compliance.sync(c, { kind: "client", partyId: clientId });
  });

  afterAll(async () => {
    if (!c) return;
    if (clientId) {
      const ref = `client:${clientId}`;
      await c.query("DELETE FROM compliance_doc_request WHERE entity_ref = $1", [ref]);
      await c.query("DELETE FROM compliance_flag WHERE entity_ref = $1", [ref]);
      await c.query("DELETE FROM portal_notify_outbox WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM client_request WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM client_document WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM document_vault WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM client_contact WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM client_master WHERE client_id = $1", [clientId]);
    }
    if (rib) await c.query("DELETE FROM party_document_type WHERE document_type_id = $1", [rib.document_type_id]);
    c.release();
    await pool.end();
  });

  test("through the portal alone, with nobody there to tell, it is refused and nothing is written", async () => {
    await expect(portal.requestDocuments(c, { clientId, items: [{ document_type_id: rib.document_type_id }], mustReach: true, actor: {} }))
      .rejects.toMatchObject({ code: "NOBODY_TO_TELL", status: 409 });
    expect(await count("client_request")).toBe(0);
    expect(await count("portal_notify_outbox")).toBe(0);
  });

  test("the window offers every document type, what is missing first, and says who the portal would tell", async () => {
    const o = await requests.options(c, { kind: "client", partyId: clientId });
    expect(o.documents[0]).toEqual(expect.objectContaining({ in_question: true, problem: "Missing" }));
    const asked = o.documents.find((x) => x.document_type_id === rib.document_type_id);
    expect(asked).toEqual({ document_type_id: rib.document_type_id, name: rib.name, problem: null, requested: false, in_question: false, on_file: null });
    // "Other" is written, not picked: it has no line of its own in the list.
    const other = await one("SELECT document_type_id FROM party_document_type WHERE code = 'OTHER'");
    expect(o.documents.map((x) => x.document_type_id)).not.toContain(other.document_type_id);
    expect(o.portal_people).toEqual([]);
    expect(o.contacts.map((p) => p.email)).toEqual(["awa@example.test"]);
  });

  test("somebody who has signed in to the portal is told, unless they switched it off", async () => {
    const email = `awa-${stamp}@example.test`;
    await c.query("INSERT INTO portal_user (email, full_name, password_hash, status, last_login_at) VALUES ($1, 'Awa Ngono', 'x', 'ACTIVE', now())", [email]);
    await c.query("INSERT INTO portal_access (portal, client_id, subject_email, is_active, access_scope) VALUES ('CLIENT', $1, $2, true, 'ALL')", [clientId, email]);
    const people = async () => (await requests.options(c, { kind: "client", partyId: clientId })).portal_people;
    try {
      expect(await people()).toEqual([{ name: "Awa Ngono", email }]);
      await c.query("INSERT INTO portal_notify_setting (client_id, subject_email, email_off, push_off) VALUES ($1, $2, '{REQUESTS}', '{}')", [clientId, email]);
      expect(await people()).toEqual([]);
    } finally {
      await c.query("DELETE FROM portal_notify_setting WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM portal_access WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM portal_user WHERE email = $1", [email]);
    }
  });

  test("asked by email for a type nobody requires and one described, by a date: the email, the row and the portal say it", async () => {
    const { plan, requestId, row } = await ask({ document_type_ids: [rib.document_type_id], others: [lease], due_on: "2031-01-15" });
    expect(plan.email.text).toContain(`- ${rib.name}\n- ${lease}`);
    expect(plan.email.text).toContain("Please send them by 15 January 2031.");
    expect(await row()).toEqual(expect.objectContaining({ other_documents: [lease], due: "2031-01-15", status: "OPEN" }));
    const inPortal = (await c.query("SELECT title, party_document_type_id, due_on::text AS due_on, status FROM client_request WHERE client_id = $1 ORDER BY title NULLS FIRST", [clientId])).rows;
    expect(inPortal).toHaveLength(2);
    expect(inPortal[0]).toEqual({ title: null, party_document_type_id: rib.document_type_id, due_on: "2031-01-15", status: "OPEN" });
    expect(inPortal[1]).toEqual(expect.objectContaining({ title: lease, due_on: "2031-01-15" }));

    // Nothing flags either of them, and both are still waited for.
    const waited = async () => (await requests.outstanding(c, await require("../../src/modules/vault/compliance_flag/compliance_request.repo").requestById(c, requestId))).names;
    expect(await waited()).toEqual([rib.name, lease]);
    expect((await requests.options(c, { kind: "client", partyId: clientId })).documents.find((x) => x.document_type_id === rib.document_type_id).requested).toBe(true);

    // The first comes back and is approved: the lease is still waited for, in the portal too.
    const vault = async (name) => (await one(
      "INSERT INTO document_vault (doc_type, original_name, storage_path, client_id, status) VALUES ('EMAIL_ATTACHMENT', $1, $1, $2, 'PENDING') RETURNING doc_id",
      [`${name}-${stamp}.pdf`, clientId],
    )).doc_id;
    const received = async (vaultId) => (await one(
      "INSERT INTO compliance_doc_received (request_id, email_attachment_id, vault_id, filename) VALUES ($1, gen_random_uuid(), $2, 'file.pdf') RETURNING received_id",
      [requestId, vaultId],
    )).received_id;
    await requests.approve(c, { receivedId: await received(await vault("rib")), input: { document_type_id: rib.document_type_id }, actor: {} });
    expect(await waited()).toEqual([lease]);
    expect((await row()).status).toBe("OPEN");
    expect((await one("SELECT status FROM client_request WHERE client_id = $1 AND title = $2", [clientId, lease])).status).toBe("OPEN");

    // The lease, filed under Other: nothing is left to wait for.
    const other = await one("SELECT document_type_id FROM party_document_type WHERE code = 'OTHER'");
    await requests.approve(c, { receivedId: await received(await vault("lease")), input: { document_type_id: other.document_type_id }, actor: {} });
    expect(await waited()).toEqual([]);
    expect((await row()).status).toBe("CLOSED");
  });

  test("one described paper filed leaves the other described papers waiting", async () => {
    const other = await one("SELECT document_type_id FROM party_document_type WHERE code = 'OTHER'");
    const { requestId } = await ask({ others: ["Insurance policy", "Site plan"] });
    const doc = await one("INSERT INTO document_vault (doc_type, original_name, storage_path, client_id, status) VALUES ('EMAIL_ATTACHMENT', $1, $1, $2, 'PENDING') RETURNING doc_id", [`policy-${stamp}.pdf`, clientId]);
    const got = await one(
      "INSERT INTO compliance_doc_received (request_id, email_attachment_id, vault_id, filename) VALUES ($1, gen_random_uuid(), $2, 'policy.pdf') RETURNING received_id",
      [requestId, doc.doc_id],
    );
    await requests.approve(c, { receivedId: got.received_id, input: { document_type_id: other.document_type_id }, actor: {} });
    const open = (await c.query("SELECT title FROM client_request WHERE client_id = $1 AND status = 'OPEN' AND title IS NOT NULL", [clientId])).rows.map((r) => r.title);
    expect(open).toEqual(["Site plan"]);
  });

  test("a paper added by hand on the record is no longer waited for", async () => {
    const { requestId } = await ask({ document_type_ids: [rib.document_type_id] });
    const repo = require("../../src/modules/vault/compliance_flag/compliance_request.repo");
    expect((await requests.outstanding(c, await repo.requestById(c, requestId))).names).toEqual([rib.name]);
    const doc = await one("INSERT INTO document_vault (doc_type, original_name, storage_path, client_id, status) VALUES ('CLIENT_DOCUMENT', $1, $1, $2, 'PENDING') RETURNING doc_id", [`by-hand-${stamp}.pdf`, clientId]);
    await nested.fileVerifiedDocument(c, { kind: "client", parentId: clientId, documentTypeId: rib.document_type_id, vaultId: doc.doc_id, fields: {}, actor: {} });
    expect((await requests.outstanding(c, await repo.requestById(c, requestId))).names).toEqual([]);
  });
});
