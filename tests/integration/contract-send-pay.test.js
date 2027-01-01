"use strict";

/**
 * Who a contract to sign may be sent to, and from where (PEO-07, MAI-40; review
 * of 01/01/2027). Its link opens a paper that states the pay, so the email
 * window has two doors to close, and both are tried here on the real
 * controller and a real Postgres:
 *
 *   1. somebody whose role hides pay puts their own address in copy
 *   2. the link stands in a mailbox, or a conversation, that colleagues read
 *
 * Only the grants and the sending itself are made up.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise.
 */

jest.mock("sanitize-html", () => Object.assign((h) => String(h), { defaults: { allowedTags: [], allowedAttributes: {} } }));
const mockHides = { keys: [] };
jest.mock("../../src/shared/cache/identity-cache", () => ({
  ...jest.requireActual("../../src/shared/cache/identity-cache"),
  getMaskedFieldKeys: async () => mockHides.keys,
}));
jest.mock("../../src/modules/operations/_shared/paper-request", () => ({
  sendContext: async (req) => ({ actor: req.user, may: true, mail: (fn) => req.identityDb(fn), slug: null, env: "live", origin: "https://acme.test" }),
}));

const crypto = require("crypto");
const controller = require("../../src/modules/hr/hr_contract/hr_contract.controller");
const sending = require("../../src/modules/hr/hr_contract/hr_contract.send");
const signatures = require("../../src/modules/vault/signature_request/signature_request.controller");
const requests = require("../../src/modules/vault/signature_request/signature_request.service");
const mailController = require("../../src/modules/mail/mail/mail.controller");

const d = process.env.DATABASE_URL ? describe : describe.skip;
const tag = crypto.randomBytes(3).toString("hex");
const AMA = `ama.${tag}@home.test`;

d("a contract to sign, and who may read its pay", () => {
  let pool;
  let c;
  let contract;
  let sent;
  const person = {};
  const box = {};
  const talk = {};
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  /** The whole suite is one transaction, taken back at the end: the controller's own are left out. */
  const inside = { query: (sql, ...rest) => (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) ? Promise.resolve({ rows: [] }) : c.query(sql, ...rest)) };

  const ask = async (handler, { id = contract, body = {}, query = {} } = {}) => {
    const res = { json: jest.fn(), status: () => res };
    let refused = null;
    await handler({
      user: person.hr, params: { id }, query, validatedQuery: query, body, get: () => null, protocol: "https",
      tenantDb: (fn) => fn(inside), identityDb: (fn) => fn(inside),
    }, res, (e) => { refused = e; });
    return { refused, data: res.json.mock.calls[0] && res.json.mock.calls[0][0].data };
  };
  const send = (mail) => ask(controller.sendToSign, { body: { email: AMA, mail } });
  const mailbox = async (kind, address) => (await one(
    `INSERT INTO email_connection (provider, kind, email_address, owner_user_id, status)
     VALUES ('imap_smtp', $1, $2, $3, 'CONNECTED') RETURNING email_connection_id`,
    [kind, address, person.hr.user_id],
  )).email_connection_id;
  const conversation = async (connection, visibility, ref = `employee:${person.ama}`) => {
    const { email_thread_id: id } = await one(
      `INSERT INTO email_thread (email_connection_id, thread_key, subject, participants, first_message_at, last_message_at, message_count, entity_ref, visibility)
       VALUES ($1, $2, 'Your start', ARRAY[$3]::citext[], now(), now(), 1, $4, $5) RETURNING email_thread_id`,
      [connection, crypto.randomUUID(), AMA, ref, visibility],
    );
    await c.query(
      `INSERT INTO email_message (email_thread_id, email_connection_id, external_message_id, message_id_header, direction, folder, from_address, to_address, subject, body_text, received_at)
       VALUES ($1, $2, $3, $4, 'IN', 'INBOX', $5, ARRAY['hr@company.test']::citext[], 'Your start', 'Hello', now())`,
      [id, connection, crypto.randomUUID(), `<${id}@home.test>`, AMA],
    );
    return id;
  };

  beforeAll(async () => {
    pool = new (require("pg").Pool)({ connectionString: process.env.DATABASE_URL, max: 1, options: "-c search_path=live,public" });
    c = await pool.connect();
    await c.query("BEGIN");
    for (const who of ["hr", "colleague"]) {
      person[who] = await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id", [`${who}.${tag}@company.test`, `${who} ${tag}`]);
    }
    person.ama = (await one("INSERT INTO employee (full_name, status, personal_email) VALUES ('Ama Example', 'ACTIVE', $1) RETURNING employee_id", [AMA])).employee_id;
    contract = (await one("INSERT INTO hr_contract (employee_id, kind, status) VALUES ($1, 'CDI', 'ISSUED') RETURNING hr_contract_id", [person.ama])).hr_contract_id;
    box.own = await mailbox("PERSONAL", `hr.${tag}@company.test`);
    box.team = await mailbox("SHARED", `team.${tag}@company.test`);
    for (const who of ["hr", "colleague"]) await c.query("INSERT INTO email_connection_member (email_connection_id, user_id, member_role) VALUES ($1, $2, 'AGENT')", [box.team, person[who].user_id]);
    talk.own = await conversation(box.own, "PRIVATE");
    talk.shown = await conversation(box.own, "PRIVATE");
    await c.query("INSERT INTO email_thread_share (email_thread_id, user_id) VALUES ($1, $2)", [talk.shown, person.colleague.user_id]);
    talk.company = await conversation(box.own, "COMPANY");
    talk.lead = await conversation(box.own, "PRIVATE", `lead:${crypto.randomUUID()}`);
    talk.team = await conversation(box.team, "TEAM");
    sent = jest.spyOn(sending, "sendToSign").mockResolvedValue({ sent_to: AMA });
  });
  beforeEach(() => { mockHides.keys = []; sent.mockClear(); });
  afterAll(async () => {
    jest.restoreAllMocks();
    if (!c) return;
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  test("a role that does not see pay: nothing to choose, and nothing chosen is taken", async () => {
    mockHides.keys = ["employee.salary"];
    const { data } = await ask(controller.sendOptions);
    expect(data).toMatchObject({ offers: "NONE", from: { mailboxes: [], selected: null }, conversation: null, addresses: [{ email: AMA }] });
    const me = `hr.${tag}@company.test`;
    for (const mail of [{ cc: [me] }, { bcc: [me] }, { from_connection_id: box.own }, { conversation_id: talk.own }]) {
      expect((await send(mail)).refused).toMatchObject({ code: "PAY_HIDDEN", status: 403 });
    }
    // Refused before anything is touched: the link they hold still opens.
    expect(sent).not.toHaveBeenCalled();
    expect((await send({})).refused).toBeNull();
    expect((await send(undefined)).refused).toBeNull();
    expect(sent).toHaveBeenCalledTimes(2);
  });

  test("a role that does: only a mailbox and a conversation nobody else reads", async () => {
    const { data } = await ask(controller.sendOptions);
    expect(data.offers).toBe("ALONE");
    expect(data.from.mailboxes.map((m) => m.id)).toEqual([box.own]);
    expect(data.conversation.suggested).toMatchObject({ conversation_id: talk.own });
    const listed = async (query) => (await ask(mailController.conversations, { query: { with: AMA, ...query } })).data.map((t) => t.conversation_id);
    expect(await listed({ alone: "1" })).toEqual([talk.own]);
    expect(await listed({ alone: "1", mailbox: box.team })).toEqual([]);
    expect((await listed({})).sort()).toEqual(Object.values(talk).sort());

    expect((await send({ from_connection_id: box.team })).refused).toMatchObject({ code: "MAILBOX_SHARED", status: 422 });
    for (const id of [talk.team, talk.shown, talk.company, talk.lead]) {
      expect((await send({ conversation_id: id })).refused).toMatchObject({ code: "CONVERSATION_SHARED", status: 422 });
    }
    expect(sent).not.toHaveBeenCalled();
    for (const mail of [{ from_connection_id: box.own, cc: ["boss@company.test"] }, { conversation_id: talk.own }]) expect((await send(mail)).refused).toBeNull();
    expect(sent).toHaveBeenCalledTimes(2);
  });

  test("the same through Send for Signature, which takes a contract as well", async () => {
    const paper = { entity_ref: `employment_contract:${contract}`, doc_type: "EMPLOYMENT_CONTRACT" };
    const { request_id: id } = await one("INSERT INTO signature_request (entity_ref, doc_type, status, content_hash, allowed_presets, created_by) VALUES ($1, $2, 'DRAFT', $3, '{}', $4) RETURNING request_id", [paper.entity_ref, paper.doc_type, "0".repeat(64), person.hr.user_id]);
    const left = jest.spyOn(requests, "dispatch").mockResolvedValue({ party: {} });
    const dispatch = (mail) => ask(signatures.dispatch, { id, body: { mail } });

    expect((await ask(signatures.emailWindow, { query: paper })).data).toMatchObject({ offers: "ALONE", from: { mailboxes: [{ id: box.own }] } });
    expect((await dispatch({ from_connection_id: box.team })).refused).toMatchObject({ code: "MAILBOX_SHARED" });
    mockHides.keys = ["employee.salary"];
    expect((await ask(signatures.emailWindow, { query: paper })).data).toMatchObject({ offers: "NONE", from: { mailboxes: [] } });
    expect((await dispatch({ cc: [`hr.${tag}@company.test`] })).refused).toMatchObject({ code: "PAY_HIDDEN", status: 403 });
    expect(left).not.toHaveBeenCalled();
    expect((await dispatch({})).refused).toBeNull();
    expect(left).toHaveBeenCalledTimes(1);

    // Nor is one made by them, whose addresses are typed by whoever calls.
    const made = jest.spyOn(requests, "create").mockResolvedValue({});
    const party = { party_kind: "COUNTERPARTY", source: "OVERRIDE", override_reason: "asked", full_name: "Me", email: `hr.${tag}@company.test` };
    expect((await ask(signatures.create, { body: { ...paper, parties: [party] } })).refused).toMatchObject({ code: "CONTRACT_PAY_HIDDEN", status: 403 });
    expect(made).not.toHaveBeenCalled();
    expect((await ask(signatures.create, { body: { entity_ref: "transit_order:t1", doc_type: "TRANSIT_ORDER", parties: [party] } })).refused).toBeNull();
  });
});
