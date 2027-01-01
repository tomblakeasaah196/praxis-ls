"use strict";

/**
 * SIG-23 (owner, 31/12/2026): only somebody the client told us may sign, signs.
 *
 * One offer and one transit order, from the Send window to the signature,
 * against a real Postgres: what is refused, whose address the code goes to,
 * what the paper says afterwards, and that a paper sent before the rule is
 * signed as it always was.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL and TEST_ENTITY_ID, as CI sets them; skipped otherwise.
 */

const crypto = require("crypto");
const { nested } = require("./helpers/nested-transaction");
const { noBrowser } = require("./helpers/no-browser");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
// A letter first: six digits in a row would read as the signing code.
const tag = `t${crypto.randomBytes(3).toString("hex")}`;

d("who may sign for a client (SIG-23, real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const CONTACT = `office.${tag}@client.test`;
  const DIRECTOR = { full_name: "Élodie Ngo Bassong", role: "Managing Director", email: `director.${tag}@client.test` };
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  let pool;
  let raw;
  let c;
  let staff;
  let seller;
  const sent = []; // every signing email: who, and the code in it
  let quotations;
  let sending;
  let link;
  let signatories;
  let requests;
  let signing;

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const refuses = (p) => p.then(() => null, (e) => ({ code: e.code, status: e.status }));
  const told = async (userId) => (await c.query("SELECT title, body, link_url AS url FROM notification WHERE user_id = $1 AND event_type_key = 'party_signatory.refused' ORDER BY created_at, body DESC", [userId])).rows;

  async function aClient(name = `Example Imports t${crypto.randomBytes(3).toString("hex")}`) {
    const row = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days, relationship_manager_user_id) VALUES ($1,$1,lower($1),$2,'DRAFT',30,$3) RETURNING client_id",
      [name, `C-${crypto.randomBytes(4).toString("hex")}`, seller],
    );
    await c.query("INSERT INTO client_contact (client_id, name, email, is_primary) VALUES ($1, 'Peter Example', $2, true)", [row.client_id, CONTACT]);
    return row.client_id;
  }
  async function approved(clientId) {
    const { quotation_id: id } = await quotations.createDraft(c, {
      data: {
        entity_id: ENTITY, client_id: clientId, valid_until: day(20),
        lines: [{ label: "Clearance", qty: 1, unit_price: 100000, unit_cost: 0, vat_reason: "The client holds an exemption certificate." }],
      },
      actor: { user_id: staff },
    });
    await c.query("UPDATE quotation SET approval_state = 'APPROVED' WHERE quotation_id = $1", [id]);
    return id;
  }
  const send = (id, more = {}) => sending.send(c, {
    id, input: { to: CONTACT, subject: "Your quotation", message: "Here it is.", follow_up: false, ...more },
    actor: { user_id: staff }, origin: "https://tenant.test", env: "live",
  });
  /** The link in the email, made again: only its hash is kept. */
  async function linkOf(id) {
    const token = crypto.randomBytes(24).toString("hex");
    await c.query("UPDATE quotation SET share_token_hash = $2, share_revoked_at = NULL WHERE quotation_id = $1", [id, crypto.createHash("sha256").update(token).digest("hex")]);
    return token;
  }
  /** The suite is one transaction, so one moment: a code asked for again must read as the later one. */
  const later = () => c.query("UPDATE signature_otp SET created_at = created_at - interval '1 minute'");
  const finish = (token, fullName) => link.completeAccept(c, { token, code: sent.at(-1).code, presetCode: "STAMP", fullName, role: "Whatever" });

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
    signatories = require("../../src/modules/master/party_signatory/party_signatory.service");
    requests = require("../../src/modules/vault/signature_request/signature_request.service");
    signing = require("../../src/modules/vault/signature_public/signature_public.service");
    jest.spyOn(requests, "generateCertificate").mockResolvedValue({ doc_id: null });
    jest.spyOn(require("../../src/modules/vault/signature_request/signature_request.mail"), "send")
      .mockImplementation(async (_c, m) => { sent.push({ to: m.to, code: (String(m.text).match(/^\d{6}$/m) || [])[0] }); });
    await raw.query("UPDATE workflow SET is_active = false");
    const user = async (name) => (await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id", [`${name}.${tag}@example.test`, name])).user_id;
    staff = await user("sender");
    seller = await user("seller");
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) { await raw.query("ROLLBACK"); raw.release(); }
    if (pool) await pool.end();
  });

  test("a quotation nobody could accept does not leave; naming somebody in the window lists them for quotations only", async () => {
    const clientId = await aClient();
    const id = await approved(clientId);
    expect((await sending.defaults(c, { id })).signatories).toMatchObject({ needed: true, people: [] });
    expect(await refuses(send(id))).toEqual({ code: "SIGNATORY_NEEDED", status: 422 });
    expect((await quotations.get(c, id)).status).toBe("DRAFT");

    await send(id, { signatory: DIRECTOR });
    const [person] = await signatories.list(c, { kind: "client", id: clientId });
    expect(person).toMatchObject({ full_name: DIRECTOR.full_name, email: DIRECTOR.email, role: "Managing Director", papers: ["QUOTATION"], is_active: true });
    expect((await sending.defaults(c, { id })).signatories).toMatchObject({ needed: false, people: [{ full_name: DIRECTOR.full_name }] });
    // A delivery note is still nobody's: a signatory is listed for what they were named for.
    expect(signatories.maySign(person, "DELIVERY_NOTE")).toBe(false);
  });

  test("accepted online: a stranger is refused and the salesperson told; the listed person gets the code at their own address", async () => {
    const clientId = await aClient();
    const id = await approved(clientId);
    await send(id, { signatory: DIRECTOR });
    const token = await linkOf(id);

    sent.length = 0;
    expect(await refuses(link.startAccept(c, { token, fullName: "Peter Example" }))).toEqual({ code: "NOT_AUTHORISED_SIGNATORY", status: 403 });
    expect(sent).toEqual([]);
    expect(await one("SELECT count(*)::int AS n FROM signature_request WHERE entity_ref = $1", [`quotation:${id}`])).toEqual({ n: 0 });
    const [alert] = await told(seller);
    expect(alert.title).toContain("Peter Example tried to sign for");
    expect(alert.url).toBe(`/master/clients?focus=${clientId}&tab=Signatories&signatory=Peter+Example&paper=QUOTATION`);

    // Nobody left on the list: the salesperson reads that, and not that a name is missing from it.
    await c.query("UPDATE party_signatory SET is_active = false WHERE client_id = $1", [clientId]);
    expect((await refuses(link.startAccept(c, { token, fullName: "Mary Example" }))).code).toBe("NOT_AUTHORISED_SIGNATORY");
    expect((await told(seller)).map((n) => n.body)).toEqual([expect.stringContaining("not on the list"), expect.stringContaining("Nobody is listed yet")]);
    await c.query("UPDATE party_signatory SET is_active = true WHERE client_id = $1", [clientId]);

    // Typed without the accents, in the other order, with one slip.
    const typed = "ngo basong elodie";
    const started = await link.startAccept(c, { token, fullName: typed });
    expect(sent.map((m) => m.to)).toEqual([DIRECTOR.email]);
    expect(started.signer.full_name).toBe(DIRECTOR.full_name);
    expect(started.signer.email_masked).toMatch(/^d.*@client\.test$/);
    expect(JSON.stringify(started)).not.toContain(DIRECTOR.email);

    // The code is theirs: it does not sign for somebody else.
    await signatories.add(c, { party: { kind: "client", id: clientId }, data: { full_name: "Paul Other", email: `paul.${tag}@client.test`, papers: [] }, actor: { user_id: staff } });
    expect((await refuses(finish(token, "Paul Other"))).code).toBe("OTP_REQUIRED");
    await later();
    await link.resendCode(c, { token, fullName: "Paul Other" });
    expect(sent.at(-1).to).toBe(`paul.${tag}@client.test`);
    await link.resendCode(c, { token, fullName: typed });

    // The code that verifies it reads as it is printed, in groups of four.
    expect((await finish(token, typed)).signature.verify_code).toMatch(/^\w{4}-\w{4}-\w{4}$/);
    expect(await one("SELECT status, answered_by_name, answered_by_email FROM quotation WHERE quotation_id = $1", [id])).toEqual({
      status: "ACCEPTED", answered_by_name: DIRECTOR.full_name, answered_by_email: DIRECTOR.email,
    });
    expect(await one("SELECT signer_name, signer_role, signer_email FROM document_signature WHERE entity_ref = $1 AND party = 'EXTERNAL'", [`quotation:${id}`]))
      .toEqual({ signer_name: DIRECTOR.full_name, signer_role: DIRECTOR.role, signer_email: DIRECTOR.email });
  });

  test("a quotation sent before the rule is accepted as it was, with the code to the address it was sent to", async () => {
    const id = await approved(await aClient());
    await send(id, { signatory: DIRECTOR });
    await c.query("UPDATE quotation SET requires_signatory = false WHERE quotation_id = $1", [id]);
    const token = await linkOf(id);
    sent.length = 0;
    await link.startAccept(c, { token, fullName: "Peter Example" });
    expect(sent.map((m) => m.to)).toEqual([CONTACT]);
    await finish(token, "Peter Example");
    expect(await one("SELECT answered_by_name, answered_by_email FROM quotation WHERE quotation_id = $1", [id])).toEqual({ answered_by_name: "Peter Example", answered_by_email: CONTACT });
  });

  test("a paper sent for signature: refused with nobody listed, then only the person listed signs it from the link", async () => {
    const clientId = await aClient();
    const { dossier_id: dossier } = await one("INSERT INTO dossier (entity_id, client_id, ref) VALUES ($1, $2, $3) RETURNING dossier_id", [ENTITY, clientId, `S-${crypto.randomUUID()}`]);
    const { transit_order_id: order } = await one("INSERT INTO transit_order (entity_id, dossier_id, status, ot_number) VALUES ($1, $2, 'ISSUED', $3) RETURNING transit_order_id", [ENTITY, dossier, `OT-${tag}`]);
    const ref = `transit_order:${order}`;
    const ask = (more = {}) => requests.create(c, {
      entityRef: ref, docType: "TRANSIT_ORDER", actor: { user_id: staff },
      parties: [{ party_kind: "COUNTERPARTY", source: "OVERRIDE", override_reason: "On the phone", full_name: "Peter Example", email: CONTACT, language: "en" }], ...more,
    });
    expect((await refuses(ask())).code).toBe("SIGNATORY_NEEDED");
    // Listed for delivery notes, a storekeeper signs no transit order.
    await signatories.add(c, { party: { kind: "client", id: clientId }, data: { full_name: "Store Keeper", email: `store.${tag}@client.test`, papers: ["DELIVERY_NOTE"] }, actor: { user_id: staff } });
    expect((await refuses(ask())).code).toBe("SIGNATORY_NEEDED");

    // Somebody listed is not enough: whoever the link goes to has to be one of them, the second as well as the first.
    const director = { party_kind: "COUNTERPARTY", source: "ON_FILE", source_ref: "client_contact:x", full_name: "elodie ngo bassong", email: CONTACT, language: "en" };
    const refusal = await ask({ signatory: DIRECTOR }).catch((e) => e);
    expect(refusal).toMatchObject({ code: "SIGNER_NOT_LISTED", status: 422, message: expect.stringContaining("Peter Example is not on the list") });
    await signatories.name(c, { entityRef: ref, docType: "TRANSIT_ORDER", person: DIRECTOR, actor: { user_id: staff } });
    const second = { ...director, full_name: "Second Example", email: `second.${tag}@client.test` };
    expect((await refuses(ask({ parties: [director, second] }))).code).toBe("SIGNER_NOT_LISTED");
    // The company's own mailbox is nobody's name: a person on the list signs from it.
    const { name: company } = await one("SELECT name FROM client_master WHERE client_id = $1", [clientId]);
    await expect(ask({ parties: [{ ...director, source_ref: `client_master:${clientId}`, full_name: company }] })).resolves.toMatchObject({ requires_signatory: true });
    // Off the list since it was made: their link is not emailed.
    expect(await signatories.name(c, { entityRef: ref, docType: "TRANSIT_ORDER", person: { full_name: second.full_name, email: second.email }, actor: { user_id: staff } })).toMatchObject({ needed: false, people: [{}, {}] });
    const chain = await ask({ parties: [second, director] });
    const other = await ask({ parties: [director, second] });
    const gone = (await signatories.list(c, { kind: "client", id: clientId })).find((p) => p.email === second.email);
    await signatories.change(c, { party: { kind: "client", id: clientId }, id: gone.signatory_id, patch: { is_active: false }, actor: { user_id: staff } });
    expect((await refuses(requests.dispatch(c, { id: chain.request_id, actor: { user_id: staff }, sendEmail: async () => {} }))).code).toBe("SIGNER_NOT_LISTED");
    // The same person next in a chain: the one before them signs, and that signature stands.
    await requests.dispatch(c, { id: other.request_id, actor: { user_id: staff }, sendEmail: null });
    const first = await requests.remintSignToken(c, { partyId: other.parties[0].party_id });
    sent.length = 0;
    await signing.sendOtp(c, { token: first.token, fullName: DIRECTOR.full_name });
    await signing.verifyOtp(c, { token: first.token, code: sent[0].code });
    const on = [];
    await signing.complete(c, { token: first.token, code: sent[0].code, presetCode: "STAMP", fullName: DIRECTOR.full_name, sendEmail: async (m) => { on.push(m.party.email); } });
    expect((await c.query("SELECT status FROM signature_party WHERE request_id = $1 ORDER BY sequence_no", [other.request_id])).rows).toEqual([{ status: "SIGNED" }, { status: "SENT" }]);
    expect(on).toEqual([second.email]);
    await later();

    const request = await ask({ parties: [director] });
    await requests.dispatch(c, { id: request.request_id, actor: { user_id: staff }, sendEmail: null });
    const { token } = await requests.remintSignToken(c, { partyId: request.parties[0].party_id });
    expect((await signing.resolve(c, { token })).signer).toMatchObject({ listed_only: true });
    // No name, no code: nobody can say whose it is, whatever the page did.
    sent.length = 0;
    for (const fullName of [undefined, null, "", "  ", "P"]) expect(await refuses(signing.sendOtp(c, { token, fullName }))).toEqual({ code: "NAME_REQUIRED", status: 422 });
    expect(sent).toEqual([]);
    expect((await refuses(signing.sendOtp(c, { token, fullName: "Store Keeper" }))).code).toBe("NOT_AUTHORISED_SIGNATORY");
    sent.length = 0;
    await signing.sendOtp(c, { token, fullName: DIRECTOR.full_name });
    expect(sent.map((m) => m.to)).toEqual([DIRECTOR.email]);
    await signing.verifyOtp(c, { token, code: sent[0].code });
    await signing.complete(c, { token, code: sent[0].code, presetCode: "STAMP", fullName: DIRECTOR.full_name });
    expect(await one("SELECT full_name, email::text AS email, source, status FROM signature_party WHERE request_id = $1", [request.request_id]))
      .toEqual({ full_name: DIRECTOR.full_name, email: DIRECTOR.email, source: "ON_FILE", status: "SIGNED" });
    // Opened again, the link says who signed: they are found by the address that signed.
    expect(await signing.resolve(c, { token })).toMatchObject({ state: "SIGNED", signed: { name: DIRECTOR.full_name } });
  });

  test("a lead's people sign for the client it becomes", async () => {
    const { lead_id: lead } = await one("INSERT INTO lead (company_name, contact_name, owner_user_id) VALUES ($1, 'Peter Example', $2) RETURNING lead_id", [`Lead ${tag}`, seller]);
    await signatories.add(c, { party: { kind: "lead", id: lead }, data: { ...DIRECTOR, papers: [] }, actor: { user_id: staff } });
    const { client_id: clientId } = await require("../../src/modules/sales/lead/lead.service").makeClient(c, { id: lead, actor: { user_id: staff }, strict: false });
    expect(await signatories.list(c, { kind: "client", id: clientId })).toMatchObject([{ full_name: DIRECTOR.full_name, client_id: clientId, lead_id: null }]);
    // Asked for the lead, the list is the client's.
    expect(await signatories.list(c, { kind: "lead", id: lead })).toHaveLength(1);
  });
});
