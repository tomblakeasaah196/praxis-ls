"use strict";

/**
 * A client signs or accepts, and three people hear of it: whoever sent the
 * paper, the officer in charge of its file, and the client's salesperson
 * (SIG-25, owner, 31/12/2026). In the app and by email, under "Client activity",
 * which each of them can switch off.
 *
 * Only the sender did, and only for a transit order or a delivery note; a
 * quotation accepted from its link told none of the client's people.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (CI sets it after
 * `provision-tenant`); self-skips otherwise, like every suite in this directory.
 */

const crypto = require("crypto");
const { Pool } = require("pg");

const ENTITY = process.env.TEST_ENTITY_ID;
const hasDb = Boolean(process.env.DATABASE_URL) && Boolean(ENTITY);
const d = hasDb ? describe : describe.skip;

const { nested } = require("./helpers/nested-transaction");
const email = require("../../src/services/email.service");
const team = require("../../src/shared/notifications/notify-client-team");
const signedOrder = require("../../src/orchestration/handlers/transit-order-signed-tell-sender");
const signedNote = require("../../src/orchestration/handlers/delivery-note-signed-tell-sender");
const declined = require("../../src/orchestration/handlers/signature-declined-tell-sender");

const tag = `t${crypto.randomBytes(3).toString("hex")}`;

d("a client's answer is told to the people on the paper (SIG-25, real Postgres)", () => {
  let pool;
  let raw;
  let c;
  let clientId;
  let dossier;
  const who = {};

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const nameOf = (userId) => Object.keys(who).find((k) => who[k] === userId);
  /** Who has it in the app, under which switch, and where it leads. */
  const told = async (eventTypeKey) => {
    const { rows } = await c.query(
      "SELECT user_id, category, title, link_url FROM notification WHERE event_type_key = $1 AND user_id = ANY($2::uuid[])",
      [eventTypeKey, Object.values(who)],
    );
    return rows.map((r) => ({ ...r, who: nameOf(r.user_id) })).sort((a, b) => a.who.localeCompare(b.who));
  };
  const names = async (eventTypeKey) => (await told(eventTypeKey)).map((r) => r.who);

  /** Who was written to: the address is the person's name here. */
  const emailed = () => [...new Set(email.send.mock.calls.map(([, m]) => String(m.to).split(".")[0]))].filter((n) => who[n]).sort();

  async function person(name) {
    const row = await one(
      "INSERT INTO app_user (email, password_hash, full_name, status) VALUES ($1, 'x', $2, 'ACTIVE') RETURNING user_id",
      [`${name}.${tag}@citenant.test`, `${name} ${tag}`],
    );
    who[name] = row.user_id;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: "-c search_path=live,public" });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    jest.spyOn(email, "send").mockResolvedValue({ sent: true });
    for (const name of ["sender", "asker", "officer", "seller", "stranger"]) await person(name);
    const company = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days, relationship_manager_user_id) VALUES ($1,$1,lower($1),$2,'DRAFT',30,$3) RETURNING client_id",
      [`Example Imports ${tag}`, `C-${tag}`, who.seller],
    );
    clientId = company.client_id;
    const file = await one(
      "INSERT INTO dossier (entity_id, client_id, ref, owner_ops_id) VALUES ($1, $2, $3, $4) RETURNING dossier_id",
      [ENTITY, clientId, `S-${tag}`, who.officer],
    );
    dossier = file.dossier_id;
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });
  beforeEach(() => {
    email.send.mockClear();
    return raw.query("SAVEPOINT one_test");
  });
  afterEach(() => raw.query("ROLLBACK TO SAVEPOINT one_test"));

  /** A paper `sender` emailed and `asker` asked the client to sign, as its event says it was. */
  async function paper(table, docType, status, number) {
    const row = await one(
      `INSERT INTO ${table} (entity_id, dossier_id, status, ${number}, issued_at, sent_at, sent_by) VALUES ($1, $2, 'ISSUED', $3, now(), now(), $4) RETURNING ${table}_id AS id`,
      [ENTITY, dossier, `N-${tag}`, who.sender],
    );
    if (status === "DELIVERED") await c.query("UPDATE delivery_note SET status = 'DELIVERED', received_by_name = 'Peter Example', received_at = now() WHERE delivery_note_id = $1", [row.id]);
    if (status === "SIGNED") await c.query("UPDATE transit_order SET status = 'SIGNED', signed_by_name = 'Peter Example', signed_at = now() WHERE transit_order_id = $1", [row.id]);
    const entityRef = `${table}:${row.id}`;
    const request = await one(
      `INSERT INTO signature_request (entity_ref, doc_type, status, completed_at, content_hash, allowed_presets, created_by)
       VALUES ($1, $2, 'COMPLETED', now(), 'h', ARRAY['TYPED'], $3) RETURNING request_id`,
      [entityRef, docType, who.asker],
    );
    return { entity_ref: entityRef, payload: { signature_request_id: request.request_id, request_id: request.request_id, online: true } };
  }

  test.each([
    ["transit_order", "TRANSIT_ORDER", "SIGNED", "ot_number", signedOrder, "transit_order.signed", "/operations/transit-orders/"],
    ["delivery_note", "DELIVERY_NOTE", "DELIVERED", "doc_number", signedNote, "delivery_note.delivered", "/operations/delivery-notes/"],
  ])("a %s signed online", async (table, docType, status, number, handler, key, page) => {
    await handler.run(c, await paper(table, docType, status, number));
    const rows = await told(key);
    expect(rows.map((r) => r.who)).toEqual(["asker", "officer", "seller", "sender"]);
    // "Client activity": the switch whose email is on until somebody turns it off.
    expect([...new Set(rows.map((r) => r.category))]).toEqual(["clients"]);
    expect(rows[0].link_url).toContain(page);
    expect(emailed()).toEqual(["asker", "officer", "seller", "sender"]);
  });

  test("whoever confirmed a signed copy is not told what they just did", async () => {
    const event = await paper("transit_order", "TRANSIT_ORDER", "SIGNED", "ot_number");
    await signedOrder.run(c, { ...event, payload: { ...event.payload, closed_by: who.officer } });
    expect(await names("transit_order.signed")).toEqual(["asker", "seller", "sender"]);
  });

  test("a refusal reaches the same people, and nobody who has left", async () => {
    await c.query("UPDATE app_user SET status = 'SUSPENDED' WHERE user_id = $1", [who.seller]);
    const event = await paper("transit_order", "TRANSIT_ORDER", "ISSUED", "ot_number");
    await declined.run(c, { ...event, payload: { ...event.payload, reason: "Wrong amount: see line 2" } });
    expect(await names("transit_order.refused")).toEqual(["asker", "officer", "sender"]);
  });

  async function quotation(over = {}) {
    const row = {
      entity_id: ENTITY, client_id: clientId, dossier_id: dossier, status: "ACCEPTED", currency: "XAF", sent_by: who.sender, ...over,
    };
    const keys = Object.keys(row);
    const made = await one(
      `INSERT INTO quotation (${keys.join(", ")}) VALUES (${keys.map((_, i) => "$" + (i + 1)).join(", ")}) RETURNING quotation_id`,
      keys.map((k) => row[k]),
    );
    return `quotation:${made.quotation_id}`;
  }
  const answered = (eventTypeKey, entityRef, over = {}) => team.onEvent(c, {
    eventTypeKey, entityRef, actorUserId: null,
    payload: { client_id: clientId, doc_number: `Q-${tag}`, via: "LINK", by: { name: "Peter Example", email: "peter@client.test" }, ...over },
  });

  test.each(["LINK", "PORTAL"])("a quotation accepted from the %s", async (via) => {
    const ids = await answered("quotation.accepted", await quotation(), { via });
    expect(ids).toEqual(expect.arrayContaining([who.sender, who.officer, who.seller]));
    const rows = await told("quotation.accepted");
    expect(rows.map((r) => r.who)).toEqual(["officer", "seller", "sender"]);
    expect(rows[0]).toMatchObject({ category: "clients", title: `Example Imports ${tag} accepted quotation Q-${tag}` });
    expect(rows[0].link_url).toContain("/sales/quotations?focus=");
  });

  test("one our own team recorded is no news to them", async () => {
    expect(await answered("quotation.accepted", await quotation(), { via: "STAFF", by: null })).toEqual([]);
  });

  test("a prospect's answer reaches whoever sent it and whoever looks after the lead", async () => {
    const lead = await one(
      "INSERT INTO lead (company_name, contact_name, owner_user_id) VALUES ($1, 'Peter Example', $2) RETURNING lead_id",
      [`Prospect ${tag}`, who.seller],
    );
    const ref = await quotation({ client_id: null, lead_id: lead.lead_id, dossier_id: null });
    await answered("quotation.accepted", ref, { client_id: null, lead_id: lead.lead_id });
    await answered("quotation.declined_by_client", ref, { client_id: null, lead_id: lead.lead_id, reason: "Too expensive" });
    for (const key of ["quotation.accepted", "quotation.declined_by_client"]) {
      const rows = await told(key);
      expect(rows.map((r) => r.who)).toEqual(["seller", "sender"]);
      expect(rows[0].title).toContain(`Prospect ${tag}`);
    }
  });

  test("whoever turned the email of Client activity off still has it in the app, and no email", async () => {
    await c.query("INSERT INTO notification_preference (user_id, channel, category, enabled) VALUES ($1, 'EMAIL', 'clients', false)", [who.officer]);
    await answered("quotation.accepted", await quotation());
    expect(await names("quotation.accepted")).toEqual(["officer", "seller", "sender"]);
    expect(emailed()).toEqual(["seller", "sender"]);
  });
});
