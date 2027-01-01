"use strict";

/**
 * Whose turn it is on a signing request, on a real database (after SIG-09):
 *
 *   - a request that leaves nobody to ask is refused, and nothing is written;
 *   - no link is ever sent to one of ours, wherever they stand in the order;
 *   - once they have signed, whoever asked is told that the next link is due;
 *   - one of ours whose turn comes is told in the app, and the notice opens the
 *     paper with Sign on it (SIG-10);
 *   - not to one who may not sign: whoever asked is told that instead;
 *   - a cancelled paper, or a request past its day, is nobody's turn;
 *   - a client who chose paper and opens the link again reads that they did,
 *     and can still sign online: the copy is then no longer waited for.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise. Everything is rolled back.
 */

const crypto = require("crypto");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("whose turn it is on a signing request", () => {
  let pool;
  let c;
  let service;
  let publicService;
  let repo;
  let canonical;
  let doc;
  let hash;
  let payload;
  let version;
  const codes = [];
  const sender = crypto.randomUUID();
  const colleague = crypto.randomUUID();
  const order = crypto.randomUUID();
  const REF = `transit_order:${order}`;

  const ours = { party_kind: "ISSUER", source: "ON_FILE", source_ref: `app_user:${colleague}`, full_name: "Test Colleague", email: "colleague@example.test", language: "en" };
  const client = { party_kind: "COUNTERPARTY", source: "ON_FILE", source_ref: "client", full_name: "Peter Example", email: "peter@example.test", language: "en" };
  const ask = (parties) => service.create(c, { entityRef: REF, docType: "TRANSIT_ORDER", parties, actor: { user_id: sender }, language: "en" });
  const codeOf = (p) => p.then(() => "OK", (e) => e.code);
  /** What one of ours reads in the bell when their turn comes. */
  const told = async (userId) => (await c.query(
    "SELECT title, body, title_fr, body_fr, link_url, entity_ref FROM notification WHERE event_type_key = 'document_signature.your_turn' AND user_id = $1 ORDER BY created_at",
    [userId],
  )).rows;
  /** The client signs on their page, with the code they were emailed. */
  async function clientSigns(token, fullName = "Peter Example") {
    await publicService.sendOtp(c, { token, fullName });
    await publicService.verifyOtp(c, { token, code: codes.at(-1) });
    await publicService.complete(c, { token, code: codes.at(-1), presetCode: "STAMP", fullName });
  }
  /** They hold a role that opens transit orders and signs for the company. */
  async function maySign(...people) {
    const { moduleKeyForDocType } = require("../../src/modules/vault/document_vault/document_vault.types");
    const { rows: [role] } = await c.query("INSERT INTO role (code, name) VALUES ($1, 'Signs orders') RETURNING role_id", [`SIGNS_${crypto.randomUUID().slice(0, 8)}`]);
    await c.query(
      "INSERT INTO permission (role_id, module_key, can_read, can_approve) VALUES ($1, 'MOD-64', true, true), ($1, $2, true, false)",
      [role.role_id, moduleKeyForDocType("TRANSIT_ORDER")],
    );
    for (const user of people) await c.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [user, role.role_id]);
  }
  const waiting = async (id) => (await service.list(c, { entityRef: REF })).find((r) => r.request_id === id).waiting_for;

  /** The colleague signs on the document, as signInternal records it. */
  async function colleagueSigns() {
    const { rows: [otp] } = await c.query(
      `INSERT INTO signature_otp (user_id, code_hash, sent_to, entity_ref, content_hash, expires_at, verified_at)
       VALUES ($1, 'x', 'colleague@example.test', $2, $3, now() + interval '5 minutes', now()) RETURNING otp_id`,
      [colleague, REF, hash],
    );
    const sigRepo = require("../../src/modules/vault/document_signature/document_signature.repo");
    await sigRepo.insert(c, {
      entity_ref: REF, doc_type: "TRANSIT_ORDER", payload_version: version, content_hash: hash, content_payload: JSON.stringify(payload),
      assurance_level: "SES", visual_mark: "STAMP", preset_code: "STAMP", party: "INTERNAL", identity_source: "SESSION",
      signer_user_id: colleague, signer_name: "Test Colleague", signer_email: "colleague@example.test",
      verify_code: require("../../src/services/signatures/tokens").mintVerifyCode(), otp_challenge_id: otp.otp_id,
    });
    await service.settleOurs(c, { entityRef: REF, userId: colleague, doc, actor: { user_id: colleague } });
  }

  beforeAll(async () => {
    process.env.SIGNATURE_TOKEN_PEPPER = process.env.SIGNATURE_TOKEN_PEPPER || "p".repeat(40);
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    c = await pool.connect();
    await c.query("SET search_path TO live, public");
    canonical = require("../../src/services/signatures/canonical");
    service = require("../../src/modules/vault/signature_request/signature_request.service");
    publicService = require("../../src/modules/vault/signature_public/signature_public.service");
    repo = require("../../src/modules/vault/signature_request/signature_request.repo");
    const mail = require("../../src/modules/vault/signature_request/signature_request.mail");
    jest.spyOn(mail, "send").mockImplementation(async (_c, m) => { codes.push((String(m.text).match(/^\d{6}$/m) || [])[0]); });
    jest.spyOn(service, "generateCertificate").mockResolvedValue({ doc_id: null });
  });

  beforeEach(async () => {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO app_user (user_id, email, full_name, password_hash, status)
       VALUES ($1, $3, 'Sender Test', 'x', 'ACTIVE'), ($2, $4, 'Test Colleague', 'x', 'ACTIVE')`,
      [sender, colleague, `sender-${sender}@example.test`, `colleague-${colleague}@example.test`],
    );
    await c.query("INSERT INTO transit_order (transit_order_id, status, ot_number) VALUES ($1, 'ISSUED', 'OT-TEST-2')", [order]);
    await maySign(sender, colleague);
    const sigService = require("../../src/modules/vault/document_signature/document_signature.service");
    doc = await sigService.loadDoc(c, { docType: "TRANSIT_ORDER", entityRef: REF });
    ({ hash, payload, version } = canonical.build("TRANSIT_ORDER", doc));
  });
  afterEach(() => c.query("ROLLBACK"));
  afterAll(async () => {
    c.release();
    await pool.end();
    jest.restoreAllMocks();
  });

  test("a request to somebody who has already signed is refused, in words, and leaves nothing behind", async () => {
    await colleagueSigns();
    await expect(ask([ours])).rejects.toMatchObject({ code: "ALREADY_SIGNED", status: 409, message: "Test Colleague has already signed this version." });
    expect(await service.list(c, { entityRef: REF })).toEqual([]);
    // With somebody left to ask it is made, and goes straight to them.
    const made = await ask([ours, client]);
    expect(made.parties.map((p) => p.status)).toEqual(["SIGNED", "PENDING"]);
    expect((await service.dispatch(c, { id: made.request_id })).party.full_name).toBe("Peter Example");
  });

  test("one of ours is never sent a link, first or last, and is named as the one awaited", async () => {
    const first = await ask([ours, client]);
    expect(await waiting(first.request_id)).toEqual({ full_name: "Test Colleague", party_kind: "ISSUER", status: "PENDING" });
    await expect(service.dispatch(c, { id: first.request_id })).rejects.toMatchObject({
      code: "ISSUER_NOT_SIGNED", message: "Test Colleague signs next, on the document itself. Send the next link once they have signed.",
    });

    const last = await ask([client, ours]);
    await service.dispatch(c, { id: last.request_id });
    expect(await waiting(last.request_id)).toEqual({ full_name: "Peter Example", party_kind: "COUNTERPARTY", status: "SENT" });
    expect(await codeOf(service.dispatch(c, { id: last.request_id }))).toBe("ISSUER_NOT_SIGNED");
    const parties = await repo.listParties(c, last.request_id);
    expect(parties.find((p) => p.party_kind === "ISSUER")).toMatchObject({ status: "PENDING", sent_at: null });
  });

  test("once they have signed, whoever asked is told that the next link is due", async () => {
    const { request_id: id } = await ask([ours, client]);
    await colleagueSigns();
    expect(await waiting(id)).toEqual({ full_name: "Peter Example", party_kind: "COUNTERPARTY", status: "PENDING" });
    const { rows } = await c.query("SELECT user_id, title, body FROM notification WHERE event_type_key = 'document_signature.next_link' AND entity_ref = $1", [REF]);
    expect(rows).toEqual([{ user_id: sender, title: expect.stringContaining("Test Colleague signed"), body: expect.stringContaining("Peter Example signs next") }]);
  });

  test("the first to sign is a colleague: they are told who asks, once, and the notice opens the paper", async () => {
    const { request_id: id } = await ask([ours, client]);
    expect(await told(colleague)).toEqual([{
      title: "Your signature is needed: OT-TEST-2",
      body: "Sender Test asked you to sign it. Open it, read it, then sign it.",
      title_fr: "Un ordre de transit attend votre signature",
      body_fr: "OT-TEST-2. Sender Test vous demande de signer. Ouvrez le document, lisez-le, puis signez-le.",
      link_url: `/documents/TRANSIT_ORDER/${order}`,
      entity_ref: REF,
    }]);
    expect(await service.isTurnOf(c, { entityRef: REF, userId: colleague })).toBe(true);
    expect(await service.isTurnOf(c, { entityRef: REF, userId: sender })).toBe(false);
    // Signed: their turn is over, and nothing more is said to them.
    await colleagueSigns();
    expect(await service.isTurnOf(c, { entityRef: REF, userId: colleague })).toBe(false);
    expect(await told(colleague)).toHaveLength(1);
    // The client gets their email, as before, and no colleague is told.
    expect((await service.dispatch(c, { id })).party.full_name).toBe("Peter Example");
    expect(await told(sender)).toEqual([]);
  });

  test("the client signs first: the colleague is told when their turn comes, and not before", async () => {
    const { request_id: id } = await ask([client, ours]);
    expect(await told(colleague)).toEqual([]);
    expect(await service.isTurnOf(c, { entityRef: REF, userId: colleague })).toBe(false);
    const { token } = await service.dispatch(c, { id });
    await clientSigns(token);
    expect(await told(colleague)).toEqual([expect.objectContaining({
      title: "Your signature is needed: OT-TEST-2",
      body: "Peter Example signed. It is your turn: open it, read it, then sign it.",
      body_fr: "OT-TEST-2. Peter Example a signé. À votre tour\u00a0: ouvrez le document, lisez-le, puis signez-le.",
      link_url: `/documents/TRANSIT_ORDER/${order}`,
    })]);
    expect(await service.isTurnOf(c, { entityRef: REF, userId: colleague })).toBe(true);
  });

  test("two colleagues in a row: the second is told once the first has signed, and whoever asked hears nothing yet", async () => {
    const second = { ...ours, source_ref: `app_user:${sender}`, full_name: "Sender Test", email: "sender@example.test" };
    await ask([ours, second, client]);
    expect(await told(sender)).toEqual([]);
    await colleagueSigns();
    expect(await told(sender)).toEqual([expect.objectContaining({ body: expect.stringContaining("Test Colleague signed.") })]);
    const { rows } = await c.query("SELECT 1 FROM notification WHERE event_type_key = 'document_signature.next_link' AND entity_ref = $1", [REF]);
    expect(rows).toEqual([]);
  });

  test("one who may not sign is not told to: whoever asked hears that the paper waits for them", async () => {
    await c.query("DELETE FROM user_role WHERE user_id = $1", [colleague]);
    await ask([ours, client]);
    expect(await told(colleague)).toEqual([]);
    const { rows } = await c.query("SELECT user_id, title, title_fr, body_fr FROM notification WHERE event_type_key = 'document_signature.next_link' AND entity_ref = $1", [REF]);
    expect(rows).toEqual([{
      user_id: sender,
      title: "Test Colleague cannot sign it yet",
      title_fr: "Test Colleague ne peut pas encore signer votre ordre de transit",
      body_fr: expect.stringContaining("n'a pas le droit d'ouvrir ou de signer ce document"),
    }]);
  });

  test("the order is cancelled: it is nobody's turn any more, and the client's link is closed", async () => {
    const { request_id: first } = await ask([ours, client]);
    const { request_id: second } = await ask([client]);
    await service.dispatch(c, { id: second });
    await require("../../src/modules/operations/transit_order/transit_order.service").cancel(c, { id: order, reason: "Wrong file", actor: { user_id: sender } });
    expect(await service.isTurnOf(c, { entityRef: REF, userId: colleague })).toBe(false);
    const { rows } = await c.query("SELECT request_id, status FROM signature_request WHERE entity_ref = $1", [REF]);
    expect(rows).toHaveLength(2);
    for (const id of [first, second]) expect(rows).toContainEqual({ request_id: id, status: "VOIDED" });
  });

  test("past its day, it is no longer anybody's turn", async () => {
    const { request_id: id } = await ask([ours, client]);
    await c.query("UPDATE signature_request SET expires_at = now() - interval '1 day' WHERE request_id = $1", [id]);
    expect(await service.isTurnOf(c, { entityRef: REF, userId: colleague })).toBe(false);
  });

  test("past its day, a signature still passes the turn on, and nobody is told of a turn they cannot take", async () => {
    const second = { ...ours, source_ref: `app_user:${sender}`, full_name: "Sender Test", email: "sender@example.test" };
    const { request_id: id } = await ask([ours, second, client]);
    await c.query("UPDATE signature_request SET expires_at = now() - interval '1 day' WHERE request_id = $1", [id]);
    await colleagueSigns();
    expect(await told(sender)).toEqual([]);
  });

  test("somebody else signs before them: they are not told a second time", async () => {
    const third = crypto.randomUUID();
    await c.query("INSERT INTO app_user (user_id, email, full_name, password_hash, status) VALUES ($1, $2, 'Third Test', 'x', 'ACTIVE')", [third, `third-${third}@example.test`]);
    const first = { ...ours, source_ref: `app_user:${sender}`, full_name: "Sender Test", email: "sender@example.test" };
    const notify = jest.spyOn(require("../../src/modules/notification/notification.service"), "notify");
    await service.create(c, { entityRef: REF, docType: "TRANSIT_ORDER", parties: [first, ours, client], actor: { user_id: third }, language: "en" });
    // Out of order: it is still the first one's turn, and they know.
    await colleagueSigns();
    expect(notify.mock.calls.filter(([, n]) => n.eventTypeKey === "document_signature.your_turn" && n.userId === sender)).toHaveLength(1);
    expect(await told(sender)).toHaveLength(1);
    notify.mockRestore();
  });

  test("whoever puts themselves first is not told what they have just done", async () => {
    await ask([{ ...ours, source_ref: `app_user:${sender}`, full_name: "Sender Test", email: "sender@example.test" }, client]);
    expect(await told(sender)).toEqual([]);
    expect(await service.isTurnOf(c, { entityRef: REF, userId: sender })).toBe(true);
  });

  test("paper chosen, then the link again: the page says so, and signing online ends the wait for the copy", async () => {
    const { request_id: id } = await ask([client]);
    const { token } = await service.dispatch(c, { id });
    expect((await publicService.resolve(c, { token })).paper).toBe(false);
    const party = (await repo.listParties(c, id))[0];
    const wet = require("../../src/modules/vault/signature_wet/signature_wet.service");
    await wet.issue(c, { requestId: id, partyId: party.party_id, entityRef: REF, docType: "TRANSIT_ORDER" });
    expect((await publicService.resolve(c, { token })).paper).toBe(true);

    await clientSigns(token);
    const { rows } = await c.query("SELECT status FROM signature_print_job WHERE party_id = $1", [party.party_id]);
    expect(rows).toEqual([{ status: "VOIDED" }]);
    expect((await publicService.resolve(c, { token })).paper).toBe(false);
  });
});
