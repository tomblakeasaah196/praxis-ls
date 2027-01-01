"use strict";

/**
 * SIG-31: a delivery note sent with no planned day, which is every note of the
 * first days. Delivering it writes the day the goods were received where the
 * plan was blank, and the note that had just been signed then read "the document
 * has changed since", to its signer, to us and on the page of its printed code.
 *
 * Nobody changed it: that day is the delivery. Any other day written there
 * after the signature is still a change.
 *
 * Against a real Postgres, in one transaction that is rolled back. Runs only
 * with DATABASE_URL and TEST_ENTITY_ID, as CI sets them; skipped otherwise.
 */

const crypto = require("crypto");
const { nested } = require("./helpers/nested-transaction");
const { noBrowser } = require("./helpers/no-browser");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
// A letter first: six digits in a row would read as the signing code.
const tag = `t${crypto.randomBytes(3).toString("hex")}`;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

d("a delivery note signed with no planned day (SIG-31, real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const NAME = "Paul Example";
  const EMAIL = `paul.${tag}@client.test`;
  const mails = [];
  const ours = { user_id: null };
  let pool;
  let raw;
  let c;
  let clientId;
  let notes;
  let wet;
  let requests;
  let signing;
  let signatures;

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const note = (id) => one("SELECT status, delivery_date::text AS delivery_date, received_at FROM delivery_note WHERE delivery_note_id = $1", [id]);
  const code = () => (String(mails[mails.length - 1].text).match(/^\d{6}$/m) || [])[0];

  /** A note we have sealed, sent to the client to sign. */
  async function sent(planned = null) {
    const { dossier_id: dossier } = await one("INSERT INTO dossier (entity_id, client_id, ref) VALUES ($1, $2, $3) RETURNING dossier_id", [ENTITY, clientId, `U-${crypto.randomUUID()}`]);
    const { id } = await one(
      "INSERT INTO delivery_note (entity_id, dossier_id, status, doc_number, issued_at, consignee, delivery_date) VALUES ($1, $2, 'ISSUED', $3, now() - interval '3 days', 'Example Warehouse', $4) RETURNING delivery_note_id AS id",
      [ENTITY, dossier, `DN-${crypto.randomBytes(3).toString("hex")}`, planned],
    );
    const ref = `delivery_note:${id}`;
    const who = { full_name: NAME, role: "Director", email: EMAIL };
    const request = await requests.create(c, {
      entityRef: ref, docType: "DELIVERY_NOTE", actor: ours, signatory: who,
      parties: [{ party_kind: "COUNTERPARTY", source: "OVERRIDE", override_reason: "On the phone", full_name: NAME, party_role: "Director", email: EMAIL, language: "en" }],
    });
    await requests.dispatch(c, { id: request.request_id, actor: ours, sendEmail: null });
    const { token } = await requests.remintSignToken(c, { partyId: request.parties[0].party_id });
    return { id, ref, token, request: request.request_id };
  }

  async function signsOnline(p) {
    await signing.sendOtp(c, { token: p.token, fullName: NAME });
    await signing.verifyOtp(c, { token: p.token, code: code() });
    return signing.complete(c, { token: p.token, code: code(), presetCode: "STAMP", fullName: NAME });
  }
  /** As the note's own page, the link, and the page of the printed code read it. */
  async function reads(p) {
    const { rows } = await c.query("SELECT * FROM document_signature WHERE entity_ref = $1", [p.ref]);
    expect(rows.length).toBeGreaterThan(0);
    const doc = await signatures.loadDoc(c, { docType: "DELIVERY_NOTE", entityRef: p.ref });
    return [...new Set(rows.map((s) => signatures.statusOf(s, doc)))];
  }

  beforeAll(async () => {
    process.env.SIGNATURE_TOKEN_PEPPER = process.env.SIGNATURE_TOKEN_PEPPER || "p".repeat(40);
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    noBrowser();
    jest.spyOn(require("../../src/services/email.service"), "send").mockResolvedValue({ messageId: "<test@praxis>" });
    jest.spyOn(require("../../src/services/storage.service"), "put").mockImplementation(async (_b, o) => ({ key: o.key }));
    notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
    wet = require("../../src/modules/vault/signature_wet/signature_wet.service");
    requests = require("../../src/modules/vault/signature_request/signature_request.service");
    signing = require("../../src/modules/vault/signature_public/signature_public.service");
    signatures = require("../../src/modules/vault/document_signature/document_signature.service");
    jest.spyOn(requests, "generateCertificate").mockResolvedValue({ doc_id: null });
    jest.spyOn(require("../../src/modules/vault/signature_request/signature_request.mail"), "send").mockImplementation(async (_c, m) => { mails.push(m); });
    await raw.query("UPDATE workflow SET is_active = false");
    await raw.query("INSERT INTO feature_state (feature_key, state, source) VALUES ('signatures.wet', 'on', 'default'), ('signatures.external', 'on', 'default') ON CONFLICT (feature_key) DO UPDATE SET state = 'on'");
    ours.user_id = (await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Sender', 'x', 'ACTIVE') RETURNING user_id", [`sender.${tag}@example.test`])).user_id;
    const name = `Example Imports ${tag}`;
    clientId = (await one("INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id", [name, `C-${tag}`])).client_id;
  }, 60000);

  beforeEach(() => raw.query("SAVEPOINT one_test"));
  afterEach(() => raw.query("ROLLBACK TO SAVEPOINT one_test"));

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) { await raw.query("ROLLBACK"); raw.release(); }
    if (pool) await pool.end();
  });

  test("signed online: delivered that day, and the signature stands, for us and for whoever signed", async () => {
    const p = await sent();
    await signsOnline(p);
    const after = await note(p.id);
    expect(after).toMatchObject({ status: "DELIVERED", delivery_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(await reads(p)).toEqual(["VALID"]);
    expect(await signing.resolve(c, { token: p.token })).toMatchObject({ state: "SIGNED" });
  });

  test("signed by hand, the copy matched by us: the same", async () => {
    const p = await sent();
    const { print_job: job } = await signing.complete(c, { token: p.token, presetCode: "PRINT_SIGN" });
    const scan = await wet.ingest(c, { dataUrl: `data:image/png;base64,${PNG}`, actor: ours, slug: "citenant" });
    await wet.bind(c, { ingestId: scan.ingest_id, printJobId: job.print_job_id, actor: ours });
    expect((await note(p.id)).status).toBe("DELIVERED");
    expect(await reads(p)).toEqual(["VALID"]);
  });

  test("confirmed by us first, on an earlier day: the client can still sign it, and it stands", async () => {
    const p = await sent();
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    await notes.confirmDelivery(c, { id: p.id, receivedByName: NAME, receivedAt: yesterday, proof: "NONE", reason: "The copy follows", actor: ours });
    expect(await note(p.id)).toMatchObject({ status: "DELIVERED", delivery_date: yesterday });
    await signsOnline(p);
    expect(await reads(p)).toEqual(["VALID"]);
  });

  test("the day planned, moved after the signature, is still a change; so is any other day where it was blank", async () => {
    const planned = await sent("2026-12-20");
    await signsOnline(planned);
    expect(await reads(planned)).toEqual(["VALID"]);
    await c.query("UPDATE delivery_note SET delivery_date = '2026-12-21' WHERE delivery_note_id = $1", [planned.id]);
    expect(await reads(planned)).toEqual(["AMENDED"]);

    const blank = await sent();
    await signsOnline(blank);
    await c.query("UPDATE delivery_note SET delivery_date = '2026-12-21' WHERE delivery_note_id = $1", [blank.id]);
    expect(await reads(blank)).toEqual(["AMENDED"]);
  });

  test("whoever signed opens the link again: the PDF is the note with their signature on it", async () => {
    const p = await sent();
    await signsOnline(p);
    const sheet = jest.spyOn(require("../../src/modules/documents/template/template.service"), "documentSheet").mockResolvedValue({ html: "<p>signed</p>", filename: "n.pdf" });
    const ctx = await c.query("SELECT r.*, p.party_id, p.status AS party_status, p.language FROM signature_request r JOIN signature_party p ON p.request_id = r.request_id WHERE r.request_id = $1", [p.request]);
    const row = ctx.rows[0];
    expect(await signing.signedSheet(c, { request: row, party: { party_id: row.party_id, status: row.party_status, language: row.language } })).toMatchObject({ html: "<p>signed</p>" });
    sheet.mockRestore();
  });
});
