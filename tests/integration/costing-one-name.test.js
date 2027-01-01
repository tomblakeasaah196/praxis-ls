"use strict";

/**
 * One costing has one name until its approval gives it a number (owner,
 * 31/12/2026, D1): "Draft costing for Baobab", in the list, on its page, in its
 * alerts and emails, in Approvals, in the search and under a charge that uses it.
 *
 * Each of them looked up who it is for by a rule of its own, so a costing priced
 * for a client's quote request went by the client in its alert, by the company as
 * the lead has it in the list, and by no name under a charge.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("what a costing without a number is called (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  let pool;
  let raw;
  let c;
  let costings;
  let item;
  let made = 0;

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const row = (table, values) => {
    const keys = Object.keys(values);
    return one(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`, Object.values(values));
  };
  const company = async (name) => (await row("client_master", { name })).client_id;
  /** A quote request from a lead, whose company may be typed otherwise than the client it is, or not at all. */
  const request = async (lead, values = {}) => {
    made += 1;
    const { lead_id } = await row("lead", { company_name: "", entity_id: ENTITY, ...lead });
    return (await row("quote_request", { lead_id, title: "Two pallets", stage: "NEW", public_ref: `SQ-ON-${tag}-${made}`, ...values })).quote_request_id;
  };
  const costing = async (values) => {
    const { costing_id: id } = await row("costing", { status: "DRAFT", currency: "XAF", ...values });
    await c.query("INSERT INTO costing_line (costing_id, dictionary_item_id, label, qty, unit_cost) VALUES ($1, $2, 'Haulage', 1, 1000)", [id, item]);
    return id;
  };

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    costings = require("../../src/modules/costing/costing/costing.service");
    item = (await one("SELECT dictionary_item_id FROM dictionary_item WHERE is_active ORDER BY code LIMIT 1")).dictionary_item_id;
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  /** Everywhere the server says who a costing is for. */
  async function said(id, search) {
    const ref = `costing:${id}`;
    const recordLabel = require("../../src/shared/notifications/record-label");
    const { refNumbers } = require("../../src/modules/dashboard/workspace/workspace.repo");
    const { labelsFor } = require("../../src/modules/security/audit_ledger/entity-label");
    const { read } = require("../../src/shared/notifications/mail/records");
    const { compose } = require("../../src/shared/notifications/mail/compose");

    const alert = await recordLabel.resolve(c, ref);
    const listed = (await costings.list(c, { q: search, limit: 50 })).find((r) => r.costing_id === id);
    const found = await require("../../src/modules/costing/costing/costing.search").search(c, { folded: search.toLowerCase(), limit: 20 });
    const { rows: charge } = await require("../../src/modules/master/financial_dictionary/financial_dictionary.repo").usageRows(c, item, "costings", { limit: 100 });
    const logged = await labelsFor({ tenantDb: (fn) => fn(c), identityDb: (fn) => fn(c) }, [ref]);
    const mail = compose({
      alert: { title: "Approval needed", body: "", eventTypeKey: "approval.pending", entityRef: ref, category: "approvals", about: {}, record: await read(c, ref) },
      lang: "en",
    });
    return {
      list: listed && listed.client_name,
      page: await costings.get(c, id).then(({ file, request: asked }) => (file || asked).client_name),
      charge: (charge.find((r) => r.doc_id === id) || {}).party_name,
      alert: `${alert.noun} ${recordLabel.describe(alert)}`.split(",")[0],
      approvals: (await refNumbers(c, [ref]))[ref],
      audit: logged.get(ref).label.split(",")[0],
      search: (found.find((r) => r.id === id) || {}).title,
      mail: (/Draft costing for [A-Z][a-z]+ \d+/.exec(mail.subject) || [mail.subject])[0],
    };
  }
  const named = (who) => {
    const name = `Draft costing for ${who}`;
    return { list: who, page: who, charge: who, alert: name, approvals: name, audit: name, search: name, mail: name };
  };

  test("the client of its operations file", async () => {
    const client = `Baobab ${tag}`;
    const { dossier_id: file } = await row("dossier", { ref: `OPS-ON-${tag}`, client_id: await company(client), entity_id: ENTITY, status: "OPEN" });
    expect(await said(await costing({ dossier_id: file }), client)).toEqual(named(client));
  });

  test("the client who asked for a price, before there is a file", async () => {
    const client = `Palmier ${tag}`;
    const typed = { company_name: `PALMIER LTD ${tag}` };
    const known = await company(client);
    expect(await said(await costing({ quote_request_id: await request(typed, { client_id: known }) }), client)).toEqual(named(client));
    // Only its lead says which client it is, once the lead has become one.
    expect(await said(await costing({ quote_request_id: await request({ ...typed, client_id: known }) }), client)).toEqual(named(client));
  });

  test("a prospect: its company, else the person who asked", async () => {
    const firm = `Fromager ${tag}`;
    expect(await said(await costing({ quote_request_id: await request({ company_name: firm }) }), firm)).toEqual(named(firm));
    const caller = `Caller ${tag}`;
    expect(await said(await costing({ quote_request_id: await request({ contact_name: caller }) }), caller)).toEqual(named(caller));
  });
});
