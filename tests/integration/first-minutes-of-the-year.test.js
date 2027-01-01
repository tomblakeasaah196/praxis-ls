"use strict";

/**
 * Half past midnight on the first day of a year, in Douala (APP-21), against a
 * REAL Postgres. The world clock still says 31 December, and a record with no
 * day chosen used to be dated, numbered and converted by it: a transfer of the
 * new year took the next number of the old one. A transfer, a costing and an
 * invoice carry the new day and a number of the new year, and the lists that
 * count days late count them from it.
 *
 * The clock here is made up, the app's and the database's (company_today()'s own
 * default), at the turn of 2044, in months of the test's own. One transaction,
 * rolled back. Runs only with DATABASE_URL (search_path = the tenant schema) and
 * TEST_ENTITY_ID, as CI's `migrations` job sets them; skipped otherwise.
 */

const { nested } = require("./helpers/nested-transaction");
const { settled } = require("./helpers/settled-file");
const { clock } = require("./helpers/company-day");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("half past midnight on 1 January, in Douala (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const NOW = "2043-12-31T23:30:00Z";
  const NEW_DAY = "2044-01-01";
  const tag = `${Date.now()}`.slice(-7);

  let pool;
  let raw;
  let c;
  let client;
  let service;
  const maker = {};
  const checker = {};

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  let files = 0;
  const file = async () => {
    files += 1;
    return (await one(
      "INSERT INTO dossier (ref, client_id, entity_id, status) VALUES ($1, $2, $3, 'OPEN') RETURNING dossier_id",
      [`NY-${tag}-${files}`, client, ENTITY],
    )).dossier_id;
  };

  /** The years this series has given numbers in, from 2043. */
  const yearsOf = async (moduleKey) =>
    (await c.query("SELECT year FROM doc_sequence WHERE module_key = $1 AND entity_id = $2 AND year >= 2043 ORDER BY year", [moduleKey, ENTITY])).rows.map((r) => r.year);

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");
    for (const [code, from, to] of [["2043-12", "2043-12-01", "2043-12-31"], ["2044-01", "2044-01-01", "2044-01-31"]]) {
      await c.query("INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status) VALUES ($1, $2, $3, $4, 'OPEN')", [ENTITY, `${code}-${tag}`, from, to]);
    }
    for (const [who, person] of [["maker", maker], ["checker", checker]]) {
      person.user_id = (await one(
        "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id",
        [`${who}.${tag}@example.test`, `${who} ${tag}`],
      )).user_id;
    }
    client = (await one("INSERT INTO client_master (name, niu) VALUES ($1, 'M012345678901X') RETURNING client_id", [`Baobab ${tag}`])).client_id;
    service = (await one(
      `SELECT di.dictionary_item_id FROM dictionary_item di JOIN posting_rule pr USING (dictionary_item_id)
        WHERE pr.applies_context = 'sale' AND di.direction = 'REVENUE' AND di.is_active AND di.is_billable ORDER BY di.code LIMIT 1`,
    )).dictionary_item_id;

    // The database's clock, for this transaction only.
    const { def } = await one("SELECT pg_get_functiondef('company_today(timestamptz)'::regprocedure) AS def");
    await c.query(def.replace("DEFAULT now()", `DEFAULT '${NOW}'::timestamptz`));
  }, 60000);

  beforeEach(() => clock(NOW));
  afterEach(() => jest.useRealTimers());

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("the world clock is still on the old year: that is what this suite is about", async () => {
    expect(new Date().toISOString().slice(0, 10)).toBe("2043-12-31");
    expect((await one("SELECT company_today()::text AS day")).day).toBe(NEW_DAY);
  });

  test("a transfer is numbered in the new year, and sent, received and posted on the new day", () => isolated(async () => {
    const transfers = require("../../src/modules/treasury/treasury_transfer/treasury_transfer.service");
    const treasury = require("../../src/modules/master/treasury_account/treasury_account.service");
    const { treasury_category_id: categoryId } = await one("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'");
    const bank = (label, opening) => treasury.create(c, {
      entityId: ENTITY, categoryId, actor: { user_id: null }, label: `${label} ${tag}`, currency: "XAF", opening_balance: opening, opening_date: "2043-12-01",
    });
    const from = await bank("New year bank", 1000000);
    const to = await bank("New year second bank", 0);

    const { treasury_transfer_id: id } = await transfers.create(c, {
      data: { source_account_id: from.treasury_account_id, target_account_id: to.treasury_account_id, amount: 50000 }, actor: maker,
    });
    await transfers.submit(c, { id, actor: maker });
    await transfers.approve(c, { id, actor: checker });
    await transfers.send(c, { id, actor: checker });
    const done = await transfers.receive(c, { id, actor: checker });

    expect(await yearsOf("MOD-82")).toEqual([2044]);
    expect(done).toMatchObject({ status: "RECEIVED", sent_on: NEW_DAY, received_on: NEW_DAY });
    expect(done.doc_number).toMatch(/44/);
    const { rows } = await c.query("SELECT DISTINCT entry_date::text AS day FROM journal_entry WHERE source_doc_ref LIKE $1", [`%${id}%`]);
    expect(rows).toEqual([{ day: NEW_DAY }]);
  }));

  test("a costing is numbered in the new year, and its foreign price takes the new day's rate", () => isolated(async () => {
    const costings = require("../../src/modules/costing/costing/costing.service");
    const rate = (on, value) => c.query(
      "INSERT INTO fx_rate_daily (base_code, quote_code, rate, as_of_date, source) VALUES ('USD', 'XAF', $2, $1, 'manual')", [on, value],
    );
    await rate("2043-12-31", 600);
    await rate(NEW_DAY, 650);
    const made = await costings.createDraft(c, {
      data: { dossier_id: await file(), currency: "USD", lines: [{ label: "Haulage", qty: 1, unit_cost: 100, is_disbursement: false }] }, actor: maker,
    });
    const id = made.costing_id;
    expect(Number((await one("SELECT exchange_rate_to_xaf AS rate FROM costing WHERE costing_id = $1", [id])).rate)).toBe(650);
    await costings.setStatus(c, { id, to: "SUBMIT_APPROVAL", actor: maker });
    const approved = await costings.setStatus(c, { id, to: "APPROVE", actor: checker });
    expect(approved.doc_number).toMatch(/44/);
    expect(await yearsOf("MOD-46")).toEqual([2044]);
  }));

  test("an invoice approved with no day chosen is dated, numbered and posted on the new day, and its days late count from it", () => isolated(async () => {
    const invoices = require("../../src/modules/finance/final_invoice/final_invoice.service");
    const receivables = require("../../src/modules/finance/smart_receivables/smart_receivables.service");
    const draft = await invoices.createDraft(c, {
      entityId: ENTITY, clientId: client, dossierId: await settled(c, await file()),
      lines: [{ dictionary_item_id: service, label: "File Opening", qty: 1, unit_price: 100000 }], actor: maker,
    });
    const { invoice_id: id } = draft;
    await c.query("UPDATE invoice SET status = 'SUBMITTED_FOR_APPROVAL' WHERE invoice_id = $1", [id]);
    await invoices.postApproved(c, { id, actor: checker });

    const row = await invoices.get(c, id);
    expect(row).toMatchObject({ status: "POSTED_LOCKED", issued_on: NEW_DAY });
    expect(row.doc_number).toMatch(/44/);
    expect(await yearsOf("MOD-51")).toEqual([2044]);

    // Due on 31 December: a day late at 00:30, here and on the statement.
    await c.query("UPDATE invoice SET payment_due_on = '2043-12-31' WHERE invoice_id = $1", [id]);
    const late = await receivables.overdue(c, { clientId: client });
    expect(late.invoices).toEqual([expect.objectContaining({ invoice_id: id, days_overdue: 1 })]);
    expect((await receivables.ageing(c, { clientId: client })).d1_30).toBeGreaterThan(0);
  }));

  test("what is finished, earned, priced or added up in that half hour belongs to the new year too", () => isolated(async () => {
    const orders = require("../../src/modules/fleet/work_order/work_order.service");
    const vehicle = (await one("INSERT INTO vehicle (registration) VALUES ($1) RETURNING vehicle_id", [`NY-${tag}`])).vehicle_id;
    const { work_order_id: order } = await one(
      "INSERT INTO work_order (vehicle_id, kind, status) VALUES ($1, 'CORRECTIVE', 'IN_PROGRESS') RETURNING work_order_id", [vehicle],
    );
    await orders.setStatus(c, { id: order, status: "DONE", actor: maker });
    expect(await one("SELECT opened_on::text, closed_on::text FROM work_order WHERE work_order_id = $1", [order])).toEqual({ opened_on: NEW_DAY, closed_on: NEW_DAY });

    expect(await require("../../src/modules/hr/payroll/earning.repo").nextPayMonth(c, ENTITY)).toBe("2044-01");

    const dictionary = require("../../src/modules/master/financial_dictionary/financial_dictionary.service");
    await c.query("INSERT INTO expense_rate (dictionary_item_id, rate, currency) VALUES ($1, 4321, 'XAF')", [service]);
    const { series } = await dictionary.rateEvolution(c, service);
    const set = series.find((s) => s.points.some((p) => p.rate === 4321));
    expect(set).toMatchObject({ current: { rate: 4321 }, upcoming: null });

    const { ordersInFrancs } = require("../../src/shared/finance/orders-in-francs");
    for (const [on, value] of [["2043-12-31", 600], [NEW_DAY, 650]]) {
      await c.query("INSERT INTO fx_rate_daily (base_code, quote_code, rate, as_of_date, source) VALUES ('USD', 'XAF', $2, $1, 'manual')", [on, value]);
    }
    const { supplier_id: supplier } = await one("INSERT INTO supplier_master (name) VALUES ($1) RETURNING supplier_id", [`Iroko ${tag}`]);
    await c.query("INSERT INTO purchase_order (supplier_id, currency, total_ttc, created_at) VALUES ($1, 'USD', 100, $2)", [supplier, NOW]);
    expect(await ordersInFrancs(c, "supplier_id = $1", [supplier])).toMatchObject({ count: 1, total: 65000 });
  }));

  test("the database's day follows the company's zone, and a zone nobody knows reads as Douala", () => isolated(async () => {
    const at = async (when) => (await one("SELECT company_today($1::timestamptz)::text AS day", [when])).day;
    const zone = (name) => c.query(
      "INSERT INTO setting (section, key, value) VALUES ('hr', 'timezone', to_jsonb($1::text)) ON CONFLICT (section, key) DO UPDATE SET value = EXCLUDED.value", [name],
    );
    expect(await at("2043-12-31T22:59:00Z")).toBe("2043-12-31");
    expect(await at("2043-12-31T23:00:00Z")).toBe(NEW_DAY);
    await zone("America/New_York");
    expect(await at("2044-01-01T04:59:00Z")).toBe("2043-12-31");
    await zone("West Africa Time");
    expect(await at("2043-12-31T23:30:00Z")).toBe(NEW_DAY);
  }));
});
