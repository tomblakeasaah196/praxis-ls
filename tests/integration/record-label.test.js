"use strict";

/**
 * An alert names a record that has no number yet, against a real Postgres.
 *
 * "Quotation 15a1cf6b is awaiting your approval: 37,295,838 XAF." (found on the
 * launch review, 25/12/2026): a quotation, an invoice and a costing are numbered
 * late, so the person asked to approve one was given eight characters of an id.
 * The unit suite checks that the registry's columns exist; this one reads real
 * rows through its joins, because a wrong join answers with the wrong company
 * and no error.
 *
 *   1. A CLIENT'S: the client's name and the file; its number once it has one.
 *   2. A PROSPECT'S: the company that asked, else the lead, and the request.
 *   3. NOBODY NAMED: nothing to say, so the caller says only what it is.
 *
 * Everything happens inside one transaction that is rolled back. Needs
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like this whole directory.
 */
const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a record with no number yet is named by who it is for (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const labels = require("../../src/shared/notifications/record-label");
  const tag = `${Date.now()}`.slice(-7);
  let pool;
  let c;
  let client;
  let file;
  let lead;

  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];
  const says = async (type, id) => labels.describe(await labels.resolve(c, `${type}:${id}`));
  const COSTING = "INSERT INTO costing (dossier_id, quote_request_id) VALUES ($1, $2) RETURNING costing_id";
  const costing = async ({ on = null, asking = null }) => (await one(COSTING, [on, asking])).costing_id;
  const numbered = (id, number) => c.query("UPDATE costing SET doc_number = $2 WHERE costing_id = $1", [id, number]);
  const REQUEST = "INSERT INTO quote_request (lead_id, requester_company, public_ref) VALUES ($1, $2, $3) RETURNING quote_request_id";
  const request = async (company, ref) => (await one(REQUEST, [lead, company, ref])).quote_request_id;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    await c.query("BEGIN");
    client = (await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Baobab ${tag}`])).client_id;
    file = (
      await one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1, $2, $3, 'OPEN') RETURNING dossier_id", [`F-${tag}`, ENTITY, client])
    ).dossier_id;
    lead = (await one("INSERT INTO lead (company_name, contact_name, entity_id) VALUES ($1, 'Awa', $2) RETURNING lead_id", [`Lead ${tag}`, ENTITY])).lead_id;
  });
  afterAll(async () => {
    if (c) {
      await c.query("ROLLBACK");
      c.release();
    }
    if (pool) await pool.end();
  });

  test("a client's costing, quotation and invoice say the client", async () => {
    const priced = await costing({ on: file });
    expect(await says("costing", priced)).toBe(`for Baobab ${tag}, F-${tag}`);
    await numbered(priced, `CST-${tag}`);
    expect(await says("costing", priced)).toBe(`CST-${tag}, Baobab ${tag}`);
    const quoted = await one("INSERT INTO quotation (entity_id, client_id, status) VALUES ($1, $2, 'DRAFT') RETURNING quotation_id", [ENTITY, client]);
    expect(await says("quotation", quoted.quotation_id)).toBe(`for Baobab ${tag}`);
    const billed = await one("INSERT INTO invoice (entity_id, client_id, dossier_id, type) VALUES ($1, $2, $3, 'FINAL') RETURNING invoice_id", [
      ENTITY,
      client,
      file,
    ]);
    expect(await says("invoice", billed.invoice_id)).toBe(`for Baobab ${tag}, F-${tag}`);
  });

  test("a prospect's say the company that asked, else the lead", async () => {
    const asked = await request(`Asked ${tag}`, `SQ-${tag}`);
    const priced = await costing({ asking: asked });
    expect(await says("costing", priced)).toBe(`for Asked ${tag}, SQ-${tag}`);
    await numbered(priced, `CST2-${tag}`);
    expect(await says("costing", priced)).toBe(`CST2-${tag}, Asked ${tag}`);
    expect(await says("costing", await costing({ asking: await request(null, `SQ2-${tag}`) }))).toBe(`for Lead ${tag}, SQ2-${tag}`);
    const quote = "INSERT INTO quotation (entity_id, lead_id, quote_request_id, status) VALUES ($1, $2, $3, 'DRAFT') RETURNING quotation_id";
    expect(await says("quotation", (await one(quote, [ENTITY, lead, asked])).quotation_id)).toBe(`for Asked ${tag}, SQ-${tag}`);
    expect(await says("quotation", (await one(quote, [ENTITY, lead, null])).quotation_id)).toBe(`for Lead ${tag}`);
  });

  test("the Approvals list names what is waiting by whom it is for (E2E-102)", async () => {
    const { REF_NUMBER, refNumbers } = require("../../src/modules/dashboard/workspace/workspace.repo");
    const named = async (type, id) => (await refNumbers(c, [`${type}:${id}`]))[`${type}:${id}`];
    const INVOICE = "INSERT INTO invoice (entity_id, client_id, dossier_id, type, status) VALUES ($1, $2, $3, $4, 'DRAFT') RETURNING invoice_id";
    const { invoice_id: billed } = await one(INVOICE, [ENTITY, client, file, "FINAL"]);
    expect(await named("invoice", billed)).toBe(`Draft invoice for Baobab ${tag}, F-${tag}`);
    const { invoice_id: bare } = await one(INVOICE, [ENTITY, null, null, "FINAL"]);
    expect(await named("invoice", bare)).toBe("Draft invoice");
    const { invoice_id: credited } = await one(INVOICE, [ENTITY, client, null, "CREDIT_NOTE"]);
    expect(await named("invoice", credited)).toBe(`Draft credit note for Baobab ${tag}`);
    await c.query("UPDATE invoice SET doc_number = $2 WHERE invoice_id = $1", [billed, `INV-${tag}`]);
    expect(await named("invoice", billed)).toBe(`INV-${tag}`);

    const { supplier_id: supplier } = await one("INSERT INTO supplier_master (name, legal_name, entity_id) VALUES ($1, $1, $2) RETURNING supplier_id", [`Garage ${tag}`, ENTITY]);
    const BILL = "INSERT INTO supplier_invoice (entity_id, supplier_id, dossier_id, supplier_ref) VALUES ($1, $2, $3, $4) RETURNING supplier_invoice_id";
    expect(await named("supplier_invoice", (await one(BILL, [ENTITY, supplier, file, "B-12"])).supplier_invoice_id)).toBe(`Draft supplier invoice from Garage ${tag}, B-12`);
    expect(await named("supplier_invoice", (await one(BILL, [ENTITY, supplier, file, null])).supplier_invoice_id)).toBe(`Draft supplier invoice from Garage ${tag}, F-${tag}`);

    // A name that cannot be read is left out without a word, so each kind's
    // statement is run here on its own: a wrong column would hide for good.
    for (const [kind, { table, pk, col, from = table, label = `t.${col}` }] of Object.entries(REF_NUMBER)) {
      const sql = from === table ? `SELECT t.${pk}, ${label} FROM ${table} t LIMIT 1` : `SELECT t.${pk}, ${label} FROM ${from} LIMIT 1`;
      await expect(c.query(sql).then(() => kind)).resolves.toBe(kind);
    }
  });

  test("nobody named: nothing to say, and the alert says only what it is", async () => {
    const bare = `costing:${await costing({})}`;
    expect(await labels.resolve(c, bare)).toBeNull();
    expect(labels.fallbackRef(bare)).toBe("Costing");
  });

  test("an alert written before the record had a number is read with it (APP-55)", async () => {
    const repo = require("../../src/modules/notification/notification.repo");
    const workspace = require("../../src/modules/dashboard/workspace/workspace.repo");
    const other = (
      await one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1, $2, $3, 'OPEN') RETURNING dossier_id", [`G-${tag}`, ENTITY, client])
    ).dossier_id;
    const id = await costing({ on: other });
    const code = String(id).slice(0, 8);
    const user = (await one("INSERT INTO app_user (full_name, email, password_hash) VALUES ('Awa', $1, 'x') RETURNING user_id", [`u${tag}@example.test`])).user_id;
    await c.query(
      "INSERT INTO notification (user_id, event_type_key, title, body, title_fr, body_fr, entity_ref) VALUES ($1, 'approval.approved', 'Approved', $2, 'Approuvé', $3, $4)",
      [user, `Your costing ${code} was approved.`, `Votre demande est approuvée\u00a0: costing ${code}.`, `costing:${id}`]);
    const read = async () => [(await repo.mine(c, user, {}))[0], (await workspace.unread(c, user))[0]].map((r) => [r.body, r.body_fr]);
    const draft = [`Your draft costing for Baobab ${tag}, G-${tag} was approved.`, "Votre demande est approuvée\u00a0: chiffrage."];
    expect(await read()).toEqual([draft, draft]);
    await numbered(id, `CST3-${tag}`);
    const said = [`Your costing CST3-${tag}, Baobab ${tag} was approved.`, `Votre demande est approuvée\u00a0: chiffrage CST3-${tag}, Baobab ${tag}.`];
    expect(await read()).toEqual([said, said]);
  });

  test("every kind of record an alert can name is read without a fault", async () => {
    // A statement that fails is swallowed and the record goes unnamed, so each is run on its own.
    for (const [type, entry] of Object.entries(labels.REGISTRY)) {
      const sql = labels.buildSql(entry);
      await expect(c.query(sql, [entry.key ? "auth.invitation" : "00000000-0000-4000-8000-000000000000"]).then(() => type)).resolves.toBe(type);
    }
    expect(await says("mail_send_point", "auth.invitation")).not.toMatch(/auth\.invitation/);
  });
});
