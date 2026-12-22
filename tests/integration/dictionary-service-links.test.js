"use strict";
/**
 * What a save in the Financial Dictionary leaves alone, against a real Postgres
 * (rows E2E-65 and E2E-67, 22/12/2026).
 *
 * Correcting one account on a line open to any operation deleted every service
 * that offers it, so Suggest Charges stopped offering it; on a service-scoped
 * line it reset the order of all of them. And the account list, once a supplier
 * had its own account, offered that one supplier's account instead of 4011.
 *
 * `update` opens its own transaction, so each test makes its own line and
 * removes it. Needs DATABASE_URL (search_path = the tenant schema), as CI's
 * `migrations` job sets it; skipped otherwise, per this directory.
 */
const crypto = require("crypto");

const d = process.env.DATABASE_URL ? describe : describe.skip;
const ACTOR = { user_id: null };
const LONG_AGO = "2026-01-05T08:00:00.000Z";

d("a save in the Financial Dictionary leaves the rest alone (real Postgres)", () => {
  const service = require("../../src/modules/master/financial_dictionary/financial_dictionary.service");
  const chart = require("../../src/modules/master/chart_of_accounts/chart_of_accounts.service");
  const costing = require("../../src/modules/costing/costing/costing.repo");
  let pool;
  let c;
  let services;
  let made;

  /** A line with one Sale rule, offered on three services in an order of its own. */
  async function line(mode) {
    // In one transaction: the schema refuses a line without a posting rule.
    await c.query("BEGIN");
    const { rows } = await c.query(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, is_disbursement, is_billable, is_active, currency, applicability_mode, service_type_key)
       VALUES ($1, 'Berth Trial', 'Essai de poste', 'REVENUE', 'service', 'DOCUMENTATION', false, true, true, 'XAF', $2, $3) RETURNING dictionary_item_id`,
      [`#L${crypto.randomBytes(3).toString("hex")}`, mode, services[1].key],
    );
    const id = rows[0].dictionary_item_id;
    made.push(id);
    await c.query("INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account) VALUES ($1, 'sale', '4111', '7061')", [id]);
    await c.query("COMMIT");
    const links = [[0, "FULL", 317], [1, "BASIC", 104], [2, "ADVANCED", 212]];
    for (const [i, tier, order] of links) {
      await c.query("INSERT INTO service_type_dictionary_item (service_type_id, dictionary_item_id, tier, sort_order, created_at) VALUES ($1, $2, $3, $4, $5)", [services[i].service_type_id, id, tier, order, LONG_AGO]);
    }
    return id;
  }
  const linksOf = async (id) =>
    (await c.query("SELECT service_type_id, tier, sort_order, created_at FROM service_type_dictionary_item WHERE dictionary_item_id = $1 ORDER BY service_type_id", [id])).rows;
  const keyOf = async (id) => (await c.query("SELECT service_type_key::text AS k FROM dictionary_item WHERE dictionary_item_id = $1", [id])).rows[0].k;
  const rule = (over = {}) => [{ applies_context: "sale", debit_account: "4111", credit_account: "7061", is_disbursement: false, ...over }];
  const audits = async (id, action) => {
    const { rows } = await c.query(
      `SELECT a.before_json AS before, a.after_json AS after FROM immutable_ledger a JOIN dictionary_item di ON a.entity_ref = 'dict:' || di.code::text
        WHERE di.dictionary_item_id = $1 AND a.action = $2`,
      [id, action],
    );
    return rows;
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    services = (await c.query("SELECT service_type_id, key::text AS key FROM service_type WHERE is_active ORDER BY key LIMIT 4")).rows;
  });
  beforeEach(() => {
    made = [];
  });
  afterEach(async () => {
    await c.query("DELETE FROM dictionary_item WHERE dictionary_item_id = ANY($1::uuid[])", [made]);
  });
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });

  test.each(["ANY_OPERATIONS", "SERVICE_SCOPED"])("correcting an account on a %s line keeps its services, their tier and their order", async (mode) => {
    const id = await line(mode);
    const before = await linksOf(id);
    // What the form sends when nobody touched the services: everything else.
    const saved = await service.update(c, { id, patch: { label_fr: "Essai de poste", applicability_mode: mode, posting_rules: rule({ credit_account: "7062" }) }, actor: ACTOR });
    expect(saved.posting_rules[0].credit_account).toBe("7062");
    expect(await linksOf(id)).toEqual(before);
    expect(await keyOf(id)).toBe(services[1].key);
    expect(await audits(id, "dictionary_item.services_changed")).toHaveLength(0);
  });

  test("taking one service off removes that link only, and says so in the audit trail", async () => {
    const id = await line("SERVICE_SCOPED");
    const before = await linksOf(id);
    const kept = before.filter((l) => l.service_type_id !== services[1].service_type_id);
    await service.update(c, { id, patch: { service_tiers: kept.map(({ service_type_id, tier }) => ({ service_type_id, tier })) }, actor: ACTOR });
    expect(await linksOf(id)).toEqual(kept);
    // The core service left, so the label follows the next one.
    expect(await keyOf(id)).toBe(services[2].key);
    const [entry] = await audits(id, "dictionary_item.services_changed");
    expect(entry.before.services.map((s) => s.service).sort()).toEqual([services[0].key, services[1].key, services[2].key].sort());
    expect(entry.after.services.map((s) => s.service).sort()).toEqual([services[0].key, services[2].key].sort());
  });

  test("a changed tier keeps the link's place, and a new service joins without moving the others", async () => {
    const id = await line("ANY_OPERATIONS");
    const sent = [
      { service_type_id: services[0].service_type_id, tier: "BASIC" },
      { service_type_id: services[1].service_type_id, tier: "BASIC" },
      { service_type_id: services[2].service_type_id, tier: "ADVANCED" },
      { service_type_id: services[3].service_type_id, tier: "FULL" },
    ];
    await service.update(c, { id, patch: { service_tiers: sent }, actor: ACTOR });
    const byService = new Map((await linksOf(id)).map((l) => [l.service_type_id, l]));
    expect(byService.get(services[0].service_type_id)).toMatchObject({ tier: "BASIC", sort_order: 317, created_at: new Date(LONG_AGO) });
    expect(byService.get(services[1].service_type_id)).toMatchObject({ tier: "BASIC", sort_order: 104 });
    expect(byService.get(services[2].service_type_id)).toMatchObject({ tier: "ADVANCED", sort_order: 212 });
    expect(byService.get(services[3].service_type_id)).toMatchObject({ tier: "FULL", sort_order: 100 });
  });

  test("opened to any operation, a service-scoped line is still offered on its services", async () => {
    const id = await line("SERVICE_SCOPED");
    const before = await linksOf(id);
    await service.update(c, { id, patch: { applicability_mode: "ANY_OPERATIONS" }, actor: ACTOR });
    expect(await linksOf(id)).toEqual(before);
    const offered = await costing.tieredItems(c, { serviceTypeId: services[1].service_type_id, tier: "BASIC" });
    expect(offered.map((i) => i.dictionary_item_id)).toContain(id);
  });

  test("a line on services becomes an overhead only when it is taken off them", async () => {
    const id = await line("ANY_OPERATIONS");
    const before = await linksOf(id);
    await expect(service.update(c, { id, patch: { applicability_mode: "NON_OPERATIONAL" }, actor: ACTOR }))
      .rejects.toMatchObject({ code: "LINE_ON_SERVICES", status: 422, message: "This line is still offered on 3 services. Take it off them before you make it an overhead." });
    expect(await linksOf(id)).toEqual(before);

    await service.update(c, { id, patch: { applicability_mode: "NON_OPERATIONAL", service_tiers: [] }, actor: ACTOR });
    expect(await linksOf(id)).toEqual([]);
    expect(await keyOf(id)).toBeNull();
    const [entry] = await audits(id, "dictionary_item.services_changed");
    expect(entry.before.services).toHaveLength(3);
    expect(entry.after.services).toEqual([]);
  });

  describe("the accounts a rule may name (E2E-65)", () => {
    // Twenty-five suppliers, each with an account of its own under 4011: more
    // than the twenty rows a picker asks for.
    beforeEach(async () => {
      await c.query("BEGIN");
      await c.query("UPDATE chart_of_accounts SET is_postable = false WHERE code IN ('4011', '4111')");
      for (let i = 1; i <= 25; i += 1) {
        const code = `4011${String(8000 + i)}`;
        await c.query("INSERT INTO chart_of_accounts (code, parent_code, label_fr, class, normal_balance, is_postable, is_system) VALUES ($1, '4011', $2, 4, 'C', true, false)", [code, `Fournisseur essai ${i}`]);
        await c.query("INSERT INTO supplier_master (name, coa_aux_account) VALUES ($1, $2)", [`Fournisseur essai ${i}`, code]);
      }
      // An account the company made itself under 4011 belongs to nobody.
      await c.query("INSERT INTO chart_of_accounts (code, parent_code, label_fr, class, normal_balance, is_postable, is_system) VALUES ('401190', '4011', 'Fournisseurs divers', 4, 'C', true, false)");
    });
    afterEach(async () => {
      await c.query("ROLLBACK");
    });

    test("typing 4011 offers the suppliers' general account, never one supplier's own", async () => {
      const codes = (await chart.list(c, { purpose: "rule", q: "4011", limit: 20 })).map((r) => r.code);
      expect(codes).toEqual(expect.arrayContaining(["4011", "401190"]));
      expect(codes.filter((code) => /^40118\d{3}$/.test(code))).toEqual([]);
      const class4 = (await chart.list(c, { purpose: "rule", class: 4, limit: 100 })).map((r) => r.code);
      expect(class4).toEqual(expect.arrayContaining(["4011", "4111"]));
      // The Chart of Accounts itself still lists everything.
      expect((await chart.list(c, { q: "4011" })).length).toBeGreaterThan(25);
    });

    test("the import reads the same list", async () => {
      const repo = require("../../src/modules/master/financial_dictionary/financial_dictionary.repo");
      const codes = (await repo.postableAccounts(c, { partyControl: ["4111", "4011"] })).map((r) => r.code);
      expect(codes).toEqual(expect.arrayContaining(["4011", "4111", "401190"]));
      expect(codes).not.toContain("40118001");
    });
  });

  test("a rule on one supplier's own account is refused, unless the line already had it", async () => {
    const code = "40119777";
    await c.query("INSERT INTO chart_of_accounts (code, parent_code, label_fr, class, normal_balance, is_postable, is_system) VALUES ($1, '4011', 'Fournisseur essai', 4, 'C', true, false)", [code]);
    const { rows } = await c.query("INSERT INTO supplier_master (name, coa_aux_account) VALUES ('Fournisseur essai', $1) RETURNING supplier_id", [code]);
    try {
      const id = await line("ANY_OPERATIONS");
      const bought = { applies_context: "purchase", debit_account: "6271", credit_account: code, is_disbursement: false };
      await expect(service.update(c, { id, patch: { posting_rules: [...rule(), bought] }, actor: ACTOR }))
        .rejects.toMatchObject({ code: "ACCOUNT_OF_ONE_PARTY", status: 422, message: expect.stringContaining("Choose the general account: 4111 for clients, 4011 for suppliers.") });

      // A line saved that way before the rule still opens and saves its other fields.
      await c.query("INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account) VALUES ($1, 'purchase', '6271', $2)", [id, code]);
      const saved = await service.update(c, { id, patch: { label_fr: "Essai de poste, quai 2", posting_rules: [...rule(), bought] }, actor: ACTOR });
      expect(saved.label_fr).toBe("Essai de poste, quai 2");
    } finally {
      await c.query("DELETE FROM dictionary_item WHERE dictionary_item_id = ANY($1::uuid[])", [made]);
      await c.query("DELETE FROM supplier_master WHERE supplier_id = $1", [rows[0].supplier_id]);
      await c.query("DELETE FROM chart_of_accounts WHERE code = $1", [code]);
    }
  });
});
