"use strict";

/**
 * SIG-27 (owner, 31/12/2026): a paper signed by hand comes back through the
 * page it was sent from, and once one of us has confirmed it the paper itself
 * moves on: a transit order is Signed, a delivery note Delivered.
 *
 * Against a real Postgres, because the fault was between modules: the scan was
 * matched, the request completed, and the paper was never told.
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
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const photo = (name = "signed.png") => ({ buffer: Buffer.from(PNG, "base64"), mimetype: "image/png", originalname: name });

d("a paper signed by hand and sent back (SIG-27, real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  let pool;
  let raw;
  let c;
  let staff;
  let clientId;
  let wet;
  let requests;
  let signing;
  let copies;
  let certificate;
  const mails = [];

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const refuses = (p) => p.then(() => null, (e) => ({ code: e.code, status: e.status }));
  const told = async () => (await c.query("SELECT title, body, link_url AS url FROM notification WHERE user_id = $1 AND event_type_key = 'document_signature.scanned_returned' ORDER BY created_at", [staff])).rows;
  const statusOf = async (p) => (await one(`SELECT status FROM ${p.table} WHERE ${p.table}_id = $1`, [p.id])).status;
  const ours = { user_id: null };

  /** A paper already sent before signatories were asked for: this file is about the copy that comes back. */
  async function sent(table, docType) {
    const { dossier_id: dossier } = await one("INSERT INTO dossier (entity_id, client_id, ref) VALUES ($1, $2, $3) RETURNING dossier_id", [ENTITY, clientId, `H-${crypto.randomUUID()}`]);
    const number = table === "transit_order" ? "ot_number" : "doc_number";
    const row = await one(
      `INSERT INTO ${table} (entity_id, dossier_id, status, ${number}, issued_at) VALUES ($1, $2, 'ISSUED', $3, now()) RETURNING ${table}_id AS id`,
      [ENTITY, dossier, `${docType.slice(0, 2)}-${crypto.randomBytes(3).toString("hex")}`],
    );
    const request = await requests.create(c, {
      entityRef: `${table}:${row.id}`, docType, actor: ours,
      signatory: { full_name: "Paul Example", role: "Director", email: `paul.${tag}@client.test` },
      parties: [{ party_kind: "COUNTERPARTY", source: "OVERRIDE", override_reason: "On the phone", full_name: "Paul Example", party_role: "Director", email: `paul.${tag}@client.test`, language: "en" }],
    });
    await requests.dispatch(c, { id: request.request_id, actor: ours, sendEmail: null });
    const party = request.parties[0].party_id;
    const { token } = await requests.remintSignToken(c, { partyId: party });
    return { table, id: row.id, ref: `${table}:${row.id}`, dossier, request: request.request_id, party, token };
  }
  const choosesPaper = (p) => signing.complete(c, { token: p.token, presetCode: "PRINT_SIGN" });
  /** The suite is one transaction, so one moment: what came before must read as earlier. */
  const later = async () => {
    for (const table of ["signature_ingest", "signature_otp"]) await c.query(`UPDATE ${table} SET created_at = created_at - interval '1 minute'`);
  };
  const codeIn = (m) => String(m.text).match(/^\d{6}$/m)[0];
  /** The code emailed to whoever sends it back (SIG-33). */
  const asksCode = async (p, fullName = "Paul Example") => {
    await signing.sendOtp(c, { token: p.token, fullName, purpose: "copy" });
    return codeIn(mails.at(-1));
  };
  /** One copy, one code, whatever its number of pages. */
  const sends = async (p, file = photo()) => {
    await later();
    p.code = p.code || await asksCode(p);
    return signing.sendCopy(c, { token: p.token, file, slug: "citenant", fullName: "Paul Example", code: p.code });
  };
  const page = (p) => signing.resolve(c, { token: p.token });
  const waiting = async (p) => (await requests.list(c, { entityRef: p.ref }))[0].returned_copy;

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
    wet = require("../../src/modules/vault/signature_wet/signature_wet.service");
    requests = require("../../src/modules/vault/signature_request/signature_request.service");
    signing = require("../../src/modules/vault/signature_public/signature_public.service");
    copies = require("../../src/modules/vault/signature_wet/signed_copy.service");
    certificate = requests.generateCertificate;
    jest.spyOn(requests, "generateCertificate").mockResolvedValue({ doc_id: null });
    jest.spyOn(require("../../src/modules/vault/signature_request/signature_request.mail"), "send").mockImplementation(async (_c, m) => { mails.push(m); });
    await raw.query("UPDATE workflow SET is_active = false");
    await raw.query("INSERT INTO feature_state (feature_key, state, source) VALUES ('signatures.wet', 'on', 'default'), ('signatures.external', 'on', 'default'), ('signatures.portal', 'on', 'default') ON CONFLICT (feature_key) DO UPDATE SET state = 'on'");
    staff = (await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Sender', 'x', 'ACTIVE') RETURNING user_id", [`sender.${tag}@example.test`])).user_id;
    ours.user_id = staff;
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

  test.each([
    ["transit_order", "TRANSIT_ORDER", "SIGNED"],
    ["delivery_note", "DELIVERY_NOTE", "DELIVERED"],
  ])("matched by staff, the paper itself moves on: %s", async (table, docType, after) => {
    const p = await sent(table, docType);
    const { print_job: job } = await choosesPaper(p);
    const scan = await wet.ingest(c, { dataUrl: `data:image/png;base64,${PNG}`, actor: ours, slug: "citenant" });
    await wet.bind(c, { ingestId: scan.ingest_id, printJobId: job.print_job_id, actor: ours });
    expect(await statusOf(p)).toBe(after);
    expect((await requests.get(c, p.request)).status).toBe("COMPLETED");
    await readsByHand(p);
  });

  /** It said "Online" of a copy nobody signed online, and its certificate that a code had been emailed. */
  async function readsByHand(p) {
    const service = require(`../../src/modules/operations/${p.table}/${p.table}.service`);
    const paper = await service.get(c, p.id);
    expect(paper.client_signature).toMatchObject({ name: "Paul Example", by_hand: true, confirmed_by: "Sender", confirmed_at: expect.any(Date), copy: expect.any(String) });
    const story = await require("../../src/modules/operations/_shared/paper-history").paperHistory(c, { prefix: p.table, id: p.id });
    expect(story.find((h) => h.what.startsWith("CLIENT_SIGNED"))).toMatchObject({ what: "CLIENT_SIGNED_BY_HAND", by: "Sender" });
    const { rows: signatures } = await c.query("SELECT * FROM document_signature WHERE entity_ref = $1", [p.ref]);
    const seals = (language) => require("../../src/services/signatures/seal-view").build(c, signatures, { language, origin: "https://tenant.test" });
    expect((await seals("en"))[0]).toMatchObject({ method: "Signed by hand", byHand: "By hand. Confirmed by Sender" });
    expect((await seals("fr"))[0].byHand).toBe("À la main. Confirmé par Sender");
    const print = jest.spyOn(require("../../src/modules/documents/template/template.service"), "renderPdfFromData").mockResolvedValue({ doc_id: null, content_hash: "x" });
    await certificate(c, { id: p.request });
    const { acts: [act] } = print.mock.calls[0][1].data;
    print.mockRestore();
    expect(act.identity_words).toMatch(/^Signed on a printed copy, checked and confirmed by Sender, \d{2}\/\d{2}\/\d{4}/);
  }

  test("the client sends it back from the page: it is filed, we are told, and one click makes the order Signed", async () => {
    const p = await sent("transit_order", "TRANSIT_ORDER");
    expect(await refuses(sends(p))).toEqual({ code: "NOT_ON_PAPER", status: 409 });
    await choosesPaper(p);
    expect((await page(p))).toMatchObject({ paper: true, copy: null });

    const before = (await told()).length;
    expect(await sends(p)).toEqual({ received: true });
    await sends(p, photo("page 2.png"));
    // A photograph nobody has looked at signs nothing.
    expect(await statusOf(p)).toBe("ISSUED");
    expect(await page(p)).toMatchObject({ state: "OPEN", paper: true, copy: { state: "RECEIVED" } });

    const copy = await waiting(p);
    expect(copy).toMatchObject({ name: "Paul Example" });
    expect(copy.files.map((f) => f.name)).toEqual(["signed.png", "page 2.png"]);
    expect(await one("SELECT entity_ref, dossier_id, status FROM document_vault WHERE doc_id = $1", [copy.files[0].doc_id]))
      .toEqual({ entity_ref: p.ref, dossier_id: p.dossier, status: "PENDING" });
    const alerts = (await told()).slice(before);
    // Two pages of one paper: one alert.
    expect(alerts).toHaveLength(1);
    expect(alerts[0].url).toContain(p.id);

    await copies.confirm(c, { ingestId: copy.ingest_id, actor: ours });
    expect(await statusOf(p)).toBe("SIGNED");
    await readsByHand(p);
    expect(await waiting(p)).toBeNull();
    expect((await c.query("SELECT DISTINCT status FROM document_vault WHERE doc_id = ANY($1::uuid[])", [copy.files.map((f) => f.doc_id)])).rows).toEqual([{ status: "VERIFIED" }]);
    expect(await one("SELECT signer_name, assurance_level, document_vault_id AS doc FROM document_signature WHERE signature_request_id = $1", [p.request]))
      .toEqual({ signer_name: "Paul Example", assurance_level: "WET", doc: copy.files[0].doc_id });
    expect(await page(p)).toMatchObject({ state: "SIGNED", signed: { name: "Paul Example" } });
    expect((await refuses(sends(p))).code).toBe("ALREADY_SIGNED");
    expect((await refuses(copies.confirm(c, { ingestId: copy.ingest_id, actor: ours }))).code).toBe("COPY_ANSWERED");
  });

  test("a person in copy sends nothing back in the client's name: a name, and the code emailed to them (SIG-33)", async () => {
    const director = { full_name: "Diana Example", role: "Director", email: `diana.${tag}@client.test` };
    await require("../../src/modules/master/party_signatory/party_signatory.service").add(c, { party: { kind: "client", id: clientId }, data: { ...director, papers: [] }, actor: ours });
    const [p, other] = [await sent("transit_order", "TRANSIT_ORDER"), await sent("transit_order", "TRANSIT_ORDER")];
    await choosesPaper(p);
    await choosesPaper(other);
    const before = (await told()).length;
    const tries = async (more) => (await refuses(signing.sendCopy(c, { token: p.token, file: photo(), slug: "citenant", ...more })) || {}).code;
    const fullName = director.full_name;

    // As the live version let it through: nobody's name, and no code.
    expect(await tries()).toBe("NAME_REQUIRED");
    expect(await tries({ fullName })).toBe("OTP_REQUIRED");
    expect(await tries({ fullName, code: "123456" })).toBe("OTP_NOT_ISSUED");
    // Their own name: the code is not theirs to read, it goes where the paper was sent.
    await asksCode(p, "Curious Colleague");
    expect(mails.at(-1).to).toBe(`paul.${tag}@client.test`);
    expect(mails.at(-1)).toMatchObject({ subject: expect.stringMatching(/your code to send the signed copy/i), text: expect.stringMatching(/the signed copy of “Transit order/) });
    expect(mails.at(-1).text).not.toMatch(/This code (signs|refuses)/);
    // Another paper's code, one that is wrong, and one emailed for something else.
    const theirs = await asksCode(other, fullName);
    const mine = await asksCode(p, fullName);
    expect(mails.at(-1).to).toBe(director.email);
    if (theirs !== mine) expect(await tries({ fullName, code: theirs })).toBe("OTP_INVALID");
    expect(await tries({ fullName, code: mine === "000000" ? "111111" : "000000" })).toBe("OTP_INVALID");
    expect(await tries({ fullName: "Curious Colleague", code: mine })).toBe("OTP_REQUIRED");
    expect((await refuses(signing.verifyOtp(c, { token: p.token, code: mine }))).code).toBe("OTP_INVALID");
    await signing.sendOtp(c, { token: p.token, fullName, purpose: "decline" });
    expect(await tries({ fullName, code: codeIn(mails.at(-1)) })).toBe("OTP_INVALID");
    // Nothing was kept, and nobody was told.
    expect(await waiting(p)).toBeNull();
    expect(await one("SELECT count(*)::int AS n FROM document_vault WHERE entity_ref = $1", [p.ref])).toEqual({ n: 0 });
    expect((await told()).length).toBe(before);

    // Ten minutes on, a code of its own.
    await c.query("UPDATE signature_otp SET created_at = created_at - interval '11 minutes', expires_at = now() - interval '1 minute' WHERE party_id = $1", [p.party]);
    const code = await asksCode(p, fullName);
    await signing.sendCopy(c, { token: p.token, file: photo(), slug: "citenant", fullName, code });
    // The next page goes under the same code, and under no other.
    expect(await tries({ fullName, code: code === "000000" ? "111111" : "000000" })).toBe("OTP_INVALID");
    await later();
    await signing.sendCopy(c, { token: p.token, file: photo("page 2.png"), slug: "citenant", fullName, code });
    // Half an hour later it is nobody's pass any more.
    await c.query("UPDATE signature_otp SET verified_at = now() - interval '31 minutes' WHERE party_id = $1 AND verified_at IS NOT NULL", [p.party]);
    expect(await tries({ fullName, code })).toBe("OTP_NOT_ISSUED");
    expect((await waiting(p)).files.map((f) => f.name)).toEqual(["signed.png", "page 2.png"]);
    expect((await told()).at(-1).title).toMatch(/^Diana Example sent back the signed copy/);
    expect((await one("SELECT after_json AS after FROM immutable_ledger WHERE entity_ref = $1 AND action = 'document_signature.scanned_returned' LIMIT 1", [p.ref])).after)
      .toMatchObject({ sent_by: director.full_name, sent_to: director.email, otp_id: expect.any(String) });
  });

  test("the officer of the file and the salesperson are told as well as the sender, each once", async () => {
    const person = async (name) => (await one(
      "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id", [`${name}.${tag}@example.test`, name],
    )).user_id;
    const officer = await person("officer");
    const seller = await person("seller");
    await c.query("UPDATE client_master SET relationship_manager_user_id = $2 WHERE client_id = $1", [clientId, seller]);
    const p = await sent("transit_order", "TRANSIT_ORDER");
    await c.query("UPDATE dossier SET owner_ops_id = $2 WHERE dossier_id = $1", [p.dossier, officer]);
    await choosesPaper(p);
    await sends(p);
    await sends(p, photo("page 2.png"));
    const { rows } = await c.query(
      "SELECT user_id, category, link_url FROM notification WHERE event_type_key = 'document_signature.scanned_returned' AND user_id = ANY($1::uuid[])", [[staff, officer, seller]],
    );
    expect(rows.map((n) => n.user_id).sort()).toEqual([staff, officer, seller].sort());
    // "Client activity", whose email each of them can switch off.
    expect(new Set(rows.map((n) => n.category))).toEqual(new Set(["clients"]));
    expect(rows.every((n) => n.link_url.includes(p.id))).toBe(true);
  });

  test("a copy we cannot use is refused with a reason: the client reads it, and sends another", async () => {
    const p = await sent("delivery_note", "DELIVERY_NOTE");
    await choosesPaper(p);
    await sends(p);
    mails.length = 0;
    await copies.refuse(c, { ingestId: (await waiting(p)).ingest_id, reason: "The stamp is missing.", actor: ours });
    expect(await statusOf(p)).toBe("ISSUED");
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: `paul.${tag}@client.test` });
    expect(mails[0].text).toContain("The stamp is missing.");
    // The link they had was never kept, so the email brings a new one, and says so.
    expect((await refuses(page(p))).status).toBe(404);
    p.token = decodeURIComponent(mails[0].text.match(/\/sign\/([^\s?]+)/)[1]);
    expect(await page(p)).toMatchObject({ state: "OPEN", paper: true, copy: { state: "REFUSED", reason: "The stamp is missing." } });

    await sends(p);
    expect(await page(p)).toMatchObject({ copy: { state: "RECEIVED" } });
    // What they wrote by hand is on the note, as it is when they sign online.
    await copies.confirm(c, { ingestId: (await waiting(p)).ingest_id, comments: "Two boxes wet.", actor: ours });
    expect(await one("SELECT status, received_by_name, reservations FROM delivery_note WHERE delivery_note_id = $1", [p.id]))
      .toEqual({ status: "DELIVERED", received_by_name: "Paul Example", reservations: "Two boxes wet." });
  });

  test("while we have not looked at it, they get no reminder and the request does not run out", async () => {
    const p = await sent("transit_order", "TRANSIT_ORDER");
    await choosesPaper(p);
    await c.query("UPDATE signature_party SET sent_at = now() - interval '30 days' WHERE party_id = $1", [p.party]);
    const due = async () => (await requests.dueReminders(c)).some((r) => r.party_id === p.party);
    expect(await due()).toBe(true);
    await sends(p);
    expect(await due()).toBe(false);
    await c.query("UPDATE signature_request SET expires_at = now() - interval '1 hour' WHERE request_id = $1", [p.request]);
    await requests.expireOverdue(c);
    expect((await requests.get(c, p.request)).status).toBe("SENT");
    await copies.confirm(c, { ingestId: (await waiting(p)).ingest_id, actor: ours });
    expect(await statusOf(p)).toBe("SIGNED");
  });

  test("somebody else signs after them: they are not marked as sent a link that nobody emailed", async () => {
    const p = await sent("transit_order", "TRANSIT_ORDER");
    await c.query(
      `INSERT INTO signature_party (request_id, sequence_no, party_kind, source, full_name, email, status, allowed_presets)
       SELECT request_id, 2, 'COUNTERPARTY', 'ON_FILE', 'Second Signer', $2, 'PENDING', allowed_presets FROM signature_party WHERE party_id = $1`,
      [p.party, `second.${tag}@client.test`],
    );
    await choosesPaper(p);
    await sends(p);
    await copies.confirm(c, { ingestId: (await waiting(p)).ingest_id, actor: ours });
    const request = await requests.get(c, p.request);
    expect(request.status).toBe("PARTIALLY_SIGNED");
    expect(request.parties.map((x) => x.status)).toEqual(["SIGNED", "PENDING"]);
    expect(await statusOf(p)).toBe("ISSUED");
  });

  test("signed online after all: the copy is put away, and confirming it signs nothing twice", async () => {
    const p = await sent("transit_order", "TRANSIT_ORDER");
    await choosesPaper(p);
    await sends(p);
    const copy = await waiting(p);
    await c.query("UPDATE signature_request SET requires_signatory = false WHERE request_id = $1", [p.request]);
    mails.length = 0;
    await later();
    await signing.sendOtp(c, { token: p.token, fullName: "Paul Example" });
    await signing.verifyOtp(c, { token: p.token, code: String(mails[0].text).match(/^\d{6}$/m)[0] });
    await signing.complete(c, { token: p.token, presetCode: "STAMP", fullName: "Paul Example" });
    expect(await statusOf(p)).toBe("SIGNED");
    expect(await waiting(p)).toBeNull();
    expect((await refuses(copies.confirm(c, { ingestId: copy.ingest_id, actor: ours }))).code).toBe("COPY_ANSWERED");
    expect((await one("SELECT count(*)::int AS n FROM document_signature WHERE signature_request_id = $1", [p.request])).n).toBe(1);
  });

  test("a scan that staff brought in is matched the usual way, never confirmed as the client's", async () => {
    const scan = await wet.ingest(c, { dataUrl: `data:image/png;base64,${PNG}`, actor: ours, slug: "citenant" });
    expect((await refuses(copies.confirm(c, { ingestId: scan.ingest_id, actor: ours }))).code).toBe("NOT_FOUND");
  });
});
