"use strict";

/**
 * SIG-30 (click test on the live version, 01/01/2027): a person in copy of a
 * request to sign could press Decline on the link and refuse the paper in the
 * client's name, with no code, and the officer was told the client refused.
 *
 * Refusing is proved like signing: a name, and the code emailed to that
 * person's own address on the list, or to the address the paper was sent to
 * (To, never Cc). Checked here on the server, for a paper on a signing link, a
 * quotation's link, and the portal, against a real Postgres: every refusal that
 * is not proved leaves the paper exactly as it was.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL and TEST_ENTITY_ID, as CI sets them; skipped otherwise.
 */

const crypto = require("crypto");
const { nested } = require("./helpers/nested-transaction");
const { noBrowser } = require("./helpers/no-browser");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
// A letter first: six digits in a row would read as the code.
const tag = `t${crypto.randomBytes(3).toString("hex")}`;

d("refusing a paper is proved like signing it (SIG-30, real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const TO = `office.${tag}@client.test`;
  const DIRECTOR = { full_name: "Élodie Ngo Bassong", role: "Managing Director", email: `director.${tag}@client.test` };
  const COPIED = "Curious Colleague";
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const sent = []; // every signing email: who, its words, and the code in it
  let pool;
  let raw;
  let c;
  let staff;
  let reason;
  let offer;
  let quotations;
  let sending;
  let link;
  let portal;
  let signatories;
  let requests;
  let signing;

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const refused = (p) => p.then(() => "WENT THROUGH", (e) => e.code);
  /** The suite is one transaction, so one moment: a code asked for again must read as the later one. */
  const later = () => c.query("UPDATE signature_otp SET created_at = created_at - interval '1 minute'");
  /** Six digits that are not the code. */
  const wrong = (code) => (code === "000000" ? "111111" : "000000");

  async function aClient() {
    const name = `Example Imports ${crypto.randomBytes(3).toString("hex")}`;
    const row = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [name, `C-${crypto.randomBytes(4).toString("hex")}`],
    );
    await c.query("INSERT INTO client_contact (client_id, name, email, is_primary) VALUES ($1, 'Peter Example', $2, true)", [row.client_id, TO]);
    await signatories.add(c, { party: { kind: "client", id: row.client_id }, data: { ...DIRECTOR, papers: [] }, actor: { user_id: staff } });
    return row.client_id;
  }

  /** A paper on a signing link, sent to the client's office. */
  async function asked(docType, { listed = true } = {}) {
    const clientId = await aClient();
    const { dossier_id: dossier } = await one("INSERT INTO dossier (entity_id, client_id, ref) VALUES ($1, $2, $3) RETURNING dossier_id", [ENTITY, clientId, `S-${crypto.randomUUID()}`]);
    const ref = {
      TRANSIT_ORDER: async () => `transit_order:${(await one("INSERT INTO transit_order (entity_id, dossier_id, status, ot_number) VALUES ($1, $2, 'ISSUED', $3) RETURNING transit_order_id AS id", [ENTITY, dossier, `OT-${crypto.randomUUID()}`])).id}`,
      DELIVERY_NOTE: async () => `delivery_note:${(await one("INSERT INTO delivery_note (entity_id, dossier_id, status) VALUES ($1, $2, 'ISSUED') RETURNING delivery_note_id AS id", [ENTITY, dossier])).id}`,
      EMPLOYMENT_CONTRACT: async () => `hr_contract:${crypto.randomUUID()}`,
    }[docType];
    const request = await one(
      `INSERT INTO signature_request (entity_ref, doc_type, status, payload_version, content_hash, allowed_presets, requires_signatory, created_by)
       VALUES ($1, $2, 'SENT', 1, $3, ARRAY['STAMP'], $4, $5) RETURNING request_id, entity_ref`,
      [await ref(), docType, crypto.randomBytes(32).toString("hex"), listed, staff],
    );
    const { party_id: partyId } = await one(
      `INSERT INTO signature_party (request_id, sequence_no, party_kind, source, full_name, email, language, allowed_presets, status)
       VALUES ($1, 1, 'COUNTERPARTY', 'ON_FILE', 'Peter Example', $2, 'en', ARRAY['STAMP'], 'SENT') RETURNING party_id`,
      [request.request_id, TO],
    );
    const { token } = await requests.remintSignToken(c, { partyId, expiresAt: new Date(Date.now() + 86400000) });
    const standing = () => one(
      `SELECT r.status AS request, p.status AS party, p.full_name, p.email::text AS email, p.decline_reason
         FROM signature_request r JOIN signature_party p ON p.request_id = r.request_id WHERE r.request_id = $1`,
      [request.request_id],
    );
    return { token, standing, ref: request.entity_ref };
  }
  const refuse = (token, more = {}) => signing.declineSigning(c, { token, reasonCode: reason.reason_code, lang: "en", ...more });

  async function aQuotation() {
    const clientId = await aClient();
    const { quotation_id: id } = await quotations.createDraft(c, {
      data: {
        entity_id: ENTITY, client_id: clientId, valid_until: day(20),
        lines: [{ label: "Clearance", qty: 1, unit_price: 100000, unit_cost: 0, vat_reason: "The client holds an exemption certificate." }],
      },
      actor: { user_id: staff },
    });
    await c.query("UPDATE quotation SET approval_state = 'APPROVED' WHERE quotation_id = $1", [id]);
    await sending.send(c, {
      id, input: { to: TO, cc: [`copied.${tag}@client.test`], subject: "Your quotation", message: "Here it is.", follow_up: false },
      actor: { user_id: staff }, origin: "https://tenant.test", env: "live",
    });
    const token = crypto.randomBytes(24).toString("hex");
    await c.query("UPDATE quotation SET share_token_hash = $2, share_revoked_at = NULL WHERE quotation_id = $1", [id, crypto.createHash("sha256").update(token).digest("hex")]);
    const standing = () => one("SELECT status, answered_by_name, answered_by_email, decline_reason FROM quotation WHERE quotation_id = $1", [id]);
    return { id, clientId, token, standing };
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
    quotations = require("../../src/modules/commercial/quotation/quotation.service");
    sending = require("../../src/modules/commercial/quotation/quotation.send");
    link = require("../../src/modules/commercial/quotation_public/quotation_public.service");
    portal = require("../../src/modules/portal/portal_quotation.service");
    signatories = require("../../src/modules/master/party_signatory/party_signatory.service");
    requests = require("../../src/modules/vault/signature_request/signature_request.service");
    signing = require("../../src/modules/vault/signature_public/signature_public.service");
    jest.spyOn(require("../../src/modules/vault/signature_request/signature_request.mail"), "send")
      .mockImplementation(async (_c, m) => { sent.push({ to: m.to, subject: m.subject, text: m.text, code: (String(m.text).match(/^\d{6}$/m) || [])[0] }); });
    await raw.query("UPDATE workflow SET is_active = false");
    staff = (await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Sender', 'x', 'ACTIVE') RETURNING user_id", [`sender.${tag}@example.test`])).user_id;
    [reason] = await require("../../src/services/signatures/presets").reasons(c, { kind: "DECLINE" });
    // A quotation is refused for reasons of its own (QUO-12).
    [offer] = await require("../../src/services/signatures/presets").reasons(c, { kind: "DECLINE", docType: "QUOTATION" });
  }, 60000);
  beforeEach(() => { sent.length = 0; });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) { await raw.query("ROLLBACK"); raw.release(); }
    if (pool) await pool.end();
  });

  test.each([["TRANSIT_ORDER", true], ["DELIVERY_NOTE", true], ["EMPLOYMENT_CONTRACT", false]])("%s on its link: no code, a wrong one, or somebody else's refuses nothing", async (docType, listed) => {
    const paper = await asked(docType, { listed });
    const other = await asked(docType, { listed });
    const before = await paper.standing();
    const fullName = listed ? "elodie ngo bassong" : "Peter Example";

    // As the live version let it through: nobody's name, and no code.
    expect(await refused(refuse(paper.token))).toBe("NAME_REQUIRED");
    expect(await refused(refuse(paper.token, { fullName }))).toBe("OTP_REQUIRED");
    // A code nobody asked for, and the code another paper's party was sent.
    expect(await refused(refuse(paper.token, { fullName, code: "123456" }))).toBe("OTP_NOT_ISSUED");
    await signing.sendOtp(c, { token: other.token, fullName, purpose: "decline" });
    const theirs = sent.at(-1).code;
    expect(await refused(refuse(paper.token, { fullName, code: theirs }))).toBe("OTP_NOT_ISSUED");
    await signing.sendOtp(c, { token: paper.token, fullName, purpose: "decline" });
    const mine = sent.at(-1).code;
    expect(sent.at(-1).to).toBe(listed ? DIRECTOR.email : TO);
    if (theirs !== mine) expect(await refused(refuse(paper.token, { fullName, code: theirs }))).toBe("OTP_INVALID");
    expect(await refused(refuse(paper.token, { fullName, code: wrong(mine) }))).toBe("OTP_INVALID");
    expect(await paper.standing()).toEqual(before);

    // The code they were sent: refused, in the name of whoever it was sent to.
    await refuse(paper.token, { fullName, code: mine, note: "The value is wrong" });
    expect(await paper.standing()).toMatchObject({
      request: "DECLINED", party: "DECLINED", full_name: listed ? DIRECTOR.full_name : "Peter Example", email: listed ? DIRECTOR.email : TO,
      decline_reason: `${reason.label_en}: The value is wrong`,
    });
    expect((await other.standing()).request).toBe("SENT");
  });

  test("a person in copy never reads the code: it goes to the address the paper was sent to, or to the person they name", async () => {
    const paper = await asked("TRANSIT_ORDER");
    // Their own name: they are nobody's signatory, and the code is not theirs to read.
    await signing.sendOtp(c, { token: paper.token, fullName: COPIED, purpose: "decline" });
    await signing.sendOtp(c, { token: paper.token, fullName: DIRECTOR.full_name, purpose: "decline" });
    expect(sent.map((m) => m.to)).toEqual([TO, DIRECTOR.email]);
    // Nobody tried to sign: the salesperson is not told that somebody did.
    expect(await one("SELECT count(*)::int AS n FROM event_log WHERE event_type_key = 'party_signatory.refused' AND entity_ref = $1", [paper.ref])).toEqual({ n: 0 });
    // The director's code, under another name: whoever refuses is who the code was sent to.
    expect(await refused(refuse(paper.token, { fullName: COPIED, code: sent.at(-1).code }))).toBe("OTP_REQUIRED");
    expect((await paper.standing()).party).toBe("SENT");
  });

  test("the email says what its code does, and a code does nothing else", async () => {
    const paper = await asked("TRANSIT_ORDER");
    const fullName = DIRECTOR.full_name;
    await signing.sendOtp(c, { token: paper.token, fullName, purpose: "decline" });
    expect(sent.at(-1)).toMatchObject({ subject: expect.stringMatching(/your code to refuse/i), text: expect.stringMatching(/This code refuses/) });
    expect(sent.at(-1).text).not.toMatch(/This code signs/);
    // The page does not take it for a code to sign, and it signs nothing.
    expect((await signing.resolve(c, { token: paper.token })).otp).toBeNull();
    expect(await refused(signing.verifyOtp(c, { token: paper.token, code: sent.at(-1).code }))).toBe("OTP_INVALID");
    // A code asked for to sign does not refuse.
    await signing.sendOtp(c, { token: paper.token, fullName });
    expect(sent.at(-1).text).toMatch(/This code signs/);
    expect(await refused(refuse(paper.token, { fullName, code: sent.at(-1).code }))).toBe("OTP_INVALID");
    // Nor does one already typed to sign, left on the page by whoever signs.
    await signing.verifyOtp(c, { token: paper.token, code: sent.at(-1).code });
    expect(await refused(refuse(paper.token, { fullName, code: sent.at(-1).code }))).toBe("OTP_NOT_ISSUED");
    expect((await paper.standing()).party).toBe("VIEWED");
  });

  test("a quotation's link: the code of a person on the list, or of the person it was sent to", async () => {
    const say = (q, more = {}) => link.decline(c, { token: q.token, reasonCode: offer.reason_code, lang: "EN", ...more });
    const q = await aQuotation();
    const other = await aQuotation();
    const before = await q.standing();
    sent.length = 0;
    expect(await refused(say(q))).toBe("NAME_REQUIRED");
    expect(await refused(say(q, { fullName: COPIED }))).toBe("OTP_REQUIRED");
    expect(await refused(say(q, { fullName: COPIED, code: "123456" }))).toBe("OTP_REQUIRED");
    expect(sent).toEqual([]);

    await link.startDecline(c, { token: other.token, fullName: DIRECTOR.full_name, lang: "EN" });
    const theirs = sent.at(-1).code;
    const started = await link.startDecline(c, { token: q.token, fullName: DIRECTOR.full_name, lang: "EN" });
    expect(sent.map((m) => m.to)).toEqual([DIRECTOR.email, DIRECTOR.email]);
    expect(started.sent_to).toMatch(/^d.*@client\.test$/);
    expect(JSON.stringify(started)).not.toContain(DIRECTOR.email);
    const mine = sent.at(-1).code;
    if (theirs !== mine) expect(await refused(say(q, { fullName: DIRECTOR.full_name, code: theirs }))).toBe("OTP_INVALID");
    expect(await refused(say(q, { fullName: DIRECTOR.full_name, code: wrong(mine) }))).toBe("OTP_INVALID");
    expect(await q.standing()).toEqual(before);
    await say(q, { fullName: DIRECTOR.full_name, code: mine, note: "Too slow" });
    expect(await q.standing()).toEqual({
      status: "REJECTED", answered_by_name: DIRECTOR.full_name, answered_by_email: DIRECTOR.email, decline_reason: `${offer.label_en}: Too slow`,
    });

    // Not on the list: the person it was sent to may still say no, from that address and no other.
    await link.startDecline(c, { token: (await aQuotation()).token, fullName: COPIED, lang: "EN" });
    expect(sent.at(-1).to).toBe(TO);
    await later();
    await link.startDecline(c, { token: other.token, fullName: "Peter Example", lang: "EN" });
    expect(sent.at(-1).to).toBe(TO);
    await say(other, { fullName: "Peter Example", code: sent.at(-1).code });
    expect(await other.standing()).toMatchObject({ status: "REJECTED", answered_by_name: "Peter Example", answered_by_email: TO });
  });

  test("the portal: the same as accepting there, a code where accepting is signing", async () => {
    const me = { full_name: COPIED, email: `portal.${tag}@client.test`, portal_user_id: crypto.randomUUID() };
    const q = await aQuotation();
    const at = { clientId: q.clientId, quotationId: q.id };
    const say = (more = {}) => portal.decline(c, { ...at, me, reasonCode: offer.reason_code, ...more });
    const before = await q.standing();
    sent.length = 0;
    expect(await refused(say())).toBe("OTP_REQUIRED");
    // Signed in, and nobody the quotation was sent to: the code is not theirs.
    await portal.startDecline(c, { ...at, me });
    expect(sent.map((m) => m.to)).toEqual([TO]);
    expect(await refused(say({ code: wrong(sent.at(-1).code) }))).toBe("OTP_INVALID");
    expect(await q.standing()).toEqual(before);
    const director = { ...me, full_name: DIRECTOR.full_name };
    await portal.startDecline(c, { ...at, me: director });
    expect(sent.at(-1).to).toBe(DIRECTOR.email);
    await say({ me: director, code: sent.at(-1).code });
    expect(await q.standing()).toMatchObject({ status: "REJECTED", answered_by_name: DIRECTOR.full_name, answered_by_email: DIRECTOR.email });

    // A company that takes no signature on a screen: accepting asks for a name on the list and no code, and so does refusing.
    const plain = await aQuotation();
    jest.spyOn(require("../../src/services/signatures/presets"), "resolveMenu").mockResolvedValue({ cards: [] });
    const there = { clientId: plain.clientId, quotationId: plain.id, reasonCode: offer.reason_code };
    expect(await refused(portal.decline(c, { ...there, me }))).toBe("NOT_AUTHORISED_SIGNATORY");
    expect(await plain.standing()).toMatchObject({ status: "SENT" });
    await portal.decline(c, { ...there, me: director });
    expect(await plain.standing()).toMatchObject({ status: "REJECTED", answered_by_name: DIRECTOR.full_name });
  });
});
