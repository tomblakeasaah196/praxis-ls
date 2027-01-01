"use strict";

/**
 * SIG-35 (01/01/2027): the code comes with the signature.
 *
 * A signature is proved in the call that makes it: the name, and the code
 * emailed to that person, checked against the same five attempts and its time.
 * The page keeps the code it was given in memory, so whoever signs in one go
 * types it once; opened again, or somewhere else, it asks for a new one.
 *
 * Checked on the two papers a signing link carries and on the quotation's link,
 * against a real Postgres. Everything happens inside one transaction that is
 * rolled back. Runs only with DATABASE_URL and TEST_ENTITY_ID, as CI sets them;
 * skipped otherwise.
 */

const crypto = require("crypto");
const { nested } = require("./helpers/nested-transaction");
const { noBrowser } = require("./helpers/no-browser");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
// A letter first: six digits in a row would read as the signing code.
const tag = `t${crypto.randomBytes(3).toString("hex")}`;

d("the code comes with the signature (SIG-35, real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const NAME = "Paul Example";
  const EMAIL = `paul.${tag}@client.test`;
  const ours = { user_id: null };
  const codes = [];
  let pool;
  let raw;
  let c;
  let clientId;
  let requests;
  let signing;
  let quotations;
  let link;

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const refused = (p) => p.then(() => "WENT THROUGH", (e) => e.code);
  const wrong = (code) => (code === "000000" ? "111111" : "000000");
  /** As if this much time had passed since the code was sent, or accepted. */
  const ago = (minutes) => c.query(
    `UPDATE signature_otp SET created_at = created_at - $1::interval, expires_at = expires_at - $1::interval, verified_at = verified_at - $1::interval`,
    [`${minutes} minutes`],
  );

  async function sent(table, docType) {
    const { dossier_id: dossier } = await one("INSERT INTO dossier (entity_id, client_id, ref) VALUES ($1, $2, $3) RETURNING dossier_id", [ENTITY, clientId, `W-${crypto.randomUUID()}`]);
    const number = table === "transit_order" ? "ot_number" : "doc_number";
    const { id } = await one(
      `INSERT INTO ${table} (entity_id, dossier_id, status, ${number}, issued_at) VALUES ($1, $2, 'ISSUED', $3, now()) RETURNING ${table}_id AS id`,
      [ENTITY, dossier, `${docType.slice(0, 2)}-${crypto.randomBytes(3).toString("hex")}`],
    );
    const request = await requests.create(c, {
      entityRef: `${table}:${id}`, docType, actor: ours, signatory: { full_name: NAME, role: "Director", email: EMAIL },
      parties: [{ party_kind: "COUNTERPARTY", source: "OVERRIDE", override_reason: "On the phone", full_name: NAME, party_role: "Director", email: EMAIL, language: "en" }],
    });
    await requests.dispatch(c, { id: request.request_id, actor: ours, sendEmail: null });
    const { token } = await requests.remintSignToken(c, { partyId: request.parties[0].party_id });
    return { ref: `${table}:${id}`, token, party: request.parties[0].party_id };
  }
  const asks = async (p) => {
    await signing.sendOtp(c, { token: p.token, fullName: NAME });
    return codes.at(-1);
  };
  const types = (p, code) => signing.verifyOtp(c, { token: p.token, code });
  const signs = (p, code) => signing.complete(c, { token: p.token, presetCode: "STAMP", fullName: NAME, code });
  const page = (p) => signing.resolve(c, { token: p.token });
  const signatures = async (p) => (await one("SELECT count(*)::int AS n FROM document_signature WHERE entity_ref = $1 AND party = 'EXTERNAL'", [p.ref])).n;
  const party = async (p) => (await one("SELECT status FROM signature_party WHERE party_id = $1", [p.party])).status;

  beforeAll(async () => {
    process.env.SIGNATURE_TOKEN_PEPPER = process.env.SIGNATURE_TOKEN_PEPPER || "p".repeat(40);
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    noBrowser();
    jest.spyOn(require("../../src/services/email.service"), "send").mockResolvedValue({ messageId: "<test@praxis>" });
    requests = require("../../src/modules/vault/signature_request/signature_request.service");
    signing = require("../../src/modules/vault/signature_public/signature_public.service");
    quotations = require("../../src/modules/commercial/quotation/quotation.service");
    link = require("../../src/modules/commercial/quotation_public/quotation_public.service");
    jest.spyOn(requests, "generateCertificate").mockResolvedValue({ doc_id: null });
    jest.spyOn(require("../../src/modules/vault/signature_request/signature_request.mail"), "send")
      .mockImplementation(async (_c, m) => { codes.push((String(m.text).match(/^\d{6}$/m) || [])[0]); });
    await raw.query("UPDATE workflow SET is_active = false");
    await raw.query("INSERT INTO feature_state (feature_key, state, source) VALUES ('signatures.external', 'on', 'default') ON CONFLICT (feature_key) DO UPDATE SET state = 'on'");
    ours.user_id = (await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Sender', 'x', 'ACTIVE') RETURNING user_id", [`sender.${tag}@example.test`])).user_id;
    const name = `Example Imports ${tag}`;
    clientId = (await one("INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id", [name, `C-${tag}`])).client_id;
    await c.query("INSERT INTO client_contact (client_id, name, email, is_primary) VALUES ($1, $2, $3, true)", [clientId, NAME, EMAIL]);
  }, 60000);

  beforeEach(() => raw.query("SAVEPOINT one_test"));
  afterEach(() => raw.query("ROLLBACK TO SAVEPOINT one_test"));

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) { await raw.query("ROLLBACK"); raw.release(); }
    if (pool) await pool.end();
  });

  describe.each([["transit_order", "TRANSIT_ORDER"], ["delivery_note", "DELIVERY_NOTE"]])("%s on its link", (table, docType) => {
    test("signed in one go: the code is typed once, and signs", async () => {
      const p = await sent(table, docType);
      const code = await asks(p);
      await types(p, code);
      await expect(signs(p, code)).resolves.toMatchObject({ signed: true });
      expect([await signatures(p), await party(p)]).toEqual([1, "SIGNED"]);
    });

    test("without the code, or with another one, nothing is signed", async () => {
      const p = await sent(table, docType);
      const code = await asks(p);
      await types(p, code);
      expect(await refused(signs(p))).toBe("OTP_REQUIRED");
      expect(await refused(signs(p, wrong(code)))).toBe("OTP_INVALID");
      expect([await signatures(p), await party(p)]).toEqual([0, "SENT"]);
      // The page where it was typed still holds it.
      await expect(signs(p, code)).resolves.toMatchObject({ signed: true });
    });
  });

  test("the page opened again is not told that a code was accepted: it asks for a new one", async () => {
    const p = await sent("transit_order", "TRANSIT_ORDER");
    const first = await asks(p);
    // Sent and not typed yet: the page offers to type it.
    expect((await page(p)).otp).toMatchObject({ verified_at: null });
    await types(p, first);
    expect((await page(p)).otp).toBeNull();

    await ago(1);
    const second = await asks(p);
    if (second !== first) expect(await refused(signs(p, first))).toBe("OTP_INVALID");
    await expect(signs(p, second)).resolves.toMatchObject({ signed: true });
  });

  test("five wrong codes end it, whether or not the right one was typed before", async () => {
    const p = await sent("transit_order", "TRANSIT_ORDER");
    const code = await asks(p);
    await types(p, code);
    for (let n = 0; n < 5; n += 1) expect(await refused(signs(p, wrong(code)))).toBe("OTP_INVALID");
    expect(await refused(signs(p, code))).toBe("OTP_EXHAUSTED");
    expect(await signatures(p)).toBe(0);
  });

  test("an expired code signs nothing: ten minutes to type it, half an hour to sign after that", async () => {
    const typed = await sent("transit_order", "TRANSIT_ORDER");
    const code = await asks(typed);
    await ago(11);
    expect(await refused(signs(typed, code))).toBe("OTP_EXPIRED");

    const waited = await sent("transit_order", "TRANSIT_ORDER");
    const later = await asks(waited);
    await types(waited, later);
    await ago(29);
    expect(await refused(signs(waited, wrong(later)))).toBe("OTP_INVALID");
    await ago(2);
    expect(await refused(signs(waited, later))).toBe("OTP_EXPIRED");
    expect([await signatures(typed), await signatures(waited)]).toEqual([0, 0]);
  });

  test("a code signs once, and the moment it was first accepted is on record once", async () => {
    const p = await sent("transit_order", "TRANSIT_ORDER");
    const code = await asks(p);
    await types(p, code);
    await signs(p, code);
    expect(await refused(signs(p, code))).toBe("ALREADY_SIGNED");
    // Nor for another paper sent to the same person.
    const other = await sent("transit_order", "TRANSIT_ORDER");
    expect(await refused(signs(other, code))).toBe("OTP_NOT_ISSUED");
    expect([await signatures(p), await signatures(other)]).toEqual([1, 0]);

    // Sent with the signature alone, it is recorded just the same.
    await signs(other, await asks(other));
    for (const ref of [p.ref, other.ref]) {
      expect(await one("SELECT count(*)::int AS n FROM immutable_ledger WHERE action = 'document_signature.otp_verified' AND entity_ref = $1", [ref])).toEqual({ n: 1 });
    }
  });

  test("a quotation's link asks for the code with the answer, as it did", async () => {
    const { quotation_id: id } = await quotations.createDraft(c, {
      data: {
        entity_id: ENTITY, client_id: clientId, valid_until: new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10),
        lines: [{ label: "Clearance", qty: 1, unit_price: 100000, unit_cost: 0, vat_reason: "The client holds an exemption certificate." }],
      },
      actor: ours,
    });
    await c.query("UPDATE quotation SET approval_state = 'APPROVED' WHERE quotation_id = $1", [id]);
    await require("../../src/modules/commercial/quotation/quotation.send").send(c, {
      id, input: { to: EMAIL, subject: "Your quotation", message: "Here it is.", follow_up: false, signatory: { full_name: NAME, role: "Director", email: EMAIL } },
      actor: ours, origin: "https://tenant.test", env: "live",
    });
    const token = crypto.randomBytes(24).toString("hex");
    await c.query("UPDATE quotation SET share_token_hash = $2, share_revoked_at = NULL WHERE quotation_id = $1", [id, crypto.createHash("sha256").update(token).digest("hex")]);
    const accept = (code) => link.completeAccept(c, { token, code, presetCode: "STAMP", fullName: NAME });
    await link.startAccept(c, { token, fullName: NAME });
    const code = codes.at(-1);
    expect(await refused(accept(null))).toBe("OTP_REQUIRED");
    expect(await refused(accept(wrong(code)))).toBe("OTP_INVALID");
    expect((await one("SELECT status FROM quotation WHERE quotation_id = $1", [id])).status).toBe("SENT");
    await expect(accept(code)).resolves.toMatchObject({ accepted: true });
    expect(await refused(accept(code))).toBe("QUOTATION_ANSWERED");
  });
});
