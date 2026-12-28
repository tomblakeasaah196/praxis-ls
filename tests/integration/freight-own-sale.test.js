"use strict";

/**
 * Freight is our own sale with a margin, against a real Postgres (QUO-03).
 *
 *   1. A NEW COMPANY starts with ocean, inland and air freight as services,
 *      each with its own-cost line, and no line paid on behalf offered.
 *   2. A COMPANY AT WORK is brought there by the function the counted script
 *      calls: a count keeps nothing, applying keeps it once, and a second run
 *      has nothing to do.
 *   3. WHAT IS ALREADY ISSUED keeps the on-behalf line: it is billed from the
 *      accepted quotation and posts to 4731 with no VAT, as before. A new line
 *      cannot name it, on a costing or on an invoice.
 *   4. THE CARRIER'S BILL has an account: 613x and the transport VAT, from the
 *      own-cost line, on every path that pays a supplier.
 *   5. A TEST SIDE BUILT AGAIN from the seeds follows its LIVE side.
 *
 * Everything happens in a transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, per this directory.
 */

const fs = require("fs");
const path = require("path");
const { nested } = require("./helpers/nested-transaction");
const { settled } = require("./helpers/settled-file");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const SEED = fs.readFileSync(path.resolve(__dirname, "../../migrations/seeds/90999996_dictionary_freight_own_sale.sql"), "utf8");
const FREIGHTS = { ocean: "Ocean Freight", inland: "Inland Freight", air: "Air Freight" };

d("freight is our own sale (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const { sellFreight } = require("../../scripts/ops/freight-own-sale");
  const dictionary = require("../../src/modules/master/financial_dictionary/financial_dictionary.service");
  const costings = require("../../src/modules/costing/costing/costing.service");
  const costingRepo = require("../../src/modules/costing/costing/costing.repo");
  const invoices = require("../../src/modules/finance/final_invoice/final_invoice.service");
  const determination = require("../../src/services/accounting/determination");

  let pool;
  let raw;
  let c;

  const many = async (sql, params = []) => (await c.query(sql, params)).rows;
  const one = async (sql, params = []) => (await many(sql, params))[0];
  const line = (name, direction) =>
    one("SELECT * FROM dictionary_item WHERE label_en = $1 AND direction = $2 ORDER BY is_active DESC, code LIMIT 1", [name, direction]);
  const rule = (id, context) =>
    one(
      `SELECT pr.debit_account, pr.credit_account, tc.code::text AS vat
         FROM posting_rule pr LEFT JOIN tax_code tc USING (tax_code_id)
        WHERE pr.dictionary_item_id = $1 AND pr.applies_context = $2`,
      [id, context],
    );
  const linksOf = (id) => many("SELECT service_type_id, tier, sort_order FROM service_type_dictionary_item WHERE dictionary_item_id = $1 ORDER BY 1", [id]);
  const lines = async () =>
    many(`SELECT code::text AS code, label_en, direction, is_active FROM dictionary_item
           WHERE label_en ~ '^(Ocean|Inland|Air) Freight' ORDER BY code`);

  /** The dictionary of a company at work since before: ocean and inland paid on behalf only, air both ways. */
  async function before() {
    const added = `SELECT dictionary_item_id FROM dictionary_item
                    WHERE direction IN ('REVENUE', 'EXPENSE') AND label_en IN ('Ocean Freight', 'Ocean Freight (Own Cost)', 'Inland Freight', 'Inland Freight (Own Cost)')`;
    // Out of the way under another name, not deleted: a paper another suite left behind may name one.
    for (const t of ["service_type_dictionary_item", "expense_rate"]) await c.query(`DELETE FROM ${t} WHERE dictionary_item_id IN (${added})`);
    await c.query(`UPDATE dictionary_item SET label_en = 'Set aside ' || code, label_fr = 'Set aside ' || code, is_active = false, sibling_group = NULL WHERE dictionary_item_id IN (${added})`);
    await c.query("UPDATE posting_rule SET debit_account = '6131' WHERE debit_account = '6134'");
    await c.query("DELETE FROM chart_of_accounts WHERE code = '6134'");
    await c.query("UPDATE dictionary_item SET is_active = true WHERE direction = 'DISBURSEMENT' AND label_en IN ('Ocean Freight', 'Inland Freight', 'Air Freight (Client Account)')");
  }

  async function dossier() {
    const client = await one("INSERT INTO client_master (name) VALUES ('Freight Test Co') RETURNING client_id");
    const file = await one("INSERT INTO dossier (ref, client_id) VALUES ($1, $2) RETURNING dossier_id, client_id", [`FOS-${Date.now()}-${Math.random()}`.slice(0, 24), client.client_id]);
    await settled(c, file.dossier_id);
    return file;
  }
  const refused = (work) => work.then(() => null, (e) => e);

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    raw = await pool.connect();
    await raw.query("SET search_path = live, public");
    c = nested(raw);
  });
  afterAll(async () => {
    if (raw) raw.release();
    if (pool) await pool.end();
  });
  beforeEach(() => raw.query("BEGIN"));
  afterEach(() => raw.query("ROLLBACK"));

  test("a new company starts with three services, their own cost, and nothing paid on behalf", async () => {
    const accounts = { ocean: "6134", inland: "6131", air: "6133" };
    for (const [key, name] of Object.entries(FREIGHTS)) {
      const sale = await line(name, "REVENUE");
      const own = await line(`${name} (Own Cost)`, "EXPENSE");
      expect([sale, own].map((r) => r && [r.is_active, r.is_billable])).toEqual([[true, true], [true, false]]);
      expect(sale.sibling_group).toBe(own.sibling_group);
      expect(await rule(sale.dictionary_item_id, "sale")).toEqual({ debit_account: "4111", credit_account: "7061", vat: "TVA_STD" });
      expect(await rule(own.dictionary_item_id, "purchase")).toEqual({ debit_account: accounts[key], credit_account: "4011", vat: "TVA_INPUT_TRANSPORT" });
    }
    const behalf = (await lines()).filter((l) => l.direction === "DISBURSEMENT");
    expect(behalf).toHaveLength(3);
    expect(behalf.some((l) => l.is_active)).toBe(false);
  });

  test("a count keeps nothing, applying keeps it, and there is nothing left for a second run", async () => {
    await before();
    const was = await lines();
    const counted = await sellFreight(c, {});
    expect(counted.steps.filter((s) => s.did === "RETIRED").map((s) => s.charge).sort()).toEqual(["air", "inland", "ocean"]);
    expect(counted.steps.filter((s) => s.did === "LINE_ADDED")).toHaveLength(4);
    expect(await lines()).toEqual(was);

    const vat = { ocean: "TVA_EXPORT", inland: "TVA_STD", air: "TVA_STD" };
    const applied = await sellFreight(c, { vat, apply: true });
    expect(applied.steps.map((s) => s.did)).toEqual(counted.steps.map((s) => s.did));
    expect(applied.vatNow.map((v) => [v.label_en, v.vat_code])).toEqual([["Air Freight", "TVA_STD"], ["Inland Freight", "TVA_STD"], ["Ocean Freight", "TVA_EXPORT"]]);
    expect(await one("SELECT count(*)::int AS n FROM immutable_ledger WHERE entity_ref = 'dictionary:freight'")).toEqual({ n: 1 });

    // The service stands where the old line stood: same services, same words, same heading, same carriers' prices.
    const [old, sale, own] = [await line("Ocean Freight", "DISBURSEMENT"), await line("Ocean Freight", "REVENUE"), await line("Ocean Freight (Own Cost)", "EXPENSE")];
    for (const k of ["label_fr", "subcategory", "unit_of_measure", "varies_by_equipment", "provider_kind", "client_heading_ref_id"]) expect(sale[k]).toEqual(old[k]);
    expect(await linksOf(sale.dictionary_item_id)).toEqual(await linksOf(old.dictionary_item_id));
    expect((await linksOf(sale.dictionary_item_id)).length).toBeGreaterThan(0);
    expect(own.sibling_group).toBe(old.sibling_group);
    // And the old line keeps its code, its names and both its rules.
    expect(await rule(old.dictionary_item_id, "sale")).toEqual({ debit_account: "4111", credit_account: "4731", vat: null });
    expect(await rule(old.dictionary_item_id, "purchase")).toEqual({ debit_account: "4731", credit_account: "4011", vat: null });

    expect((await sellFreight(c, { vat, apply: true })).steps).toEqual([]);
    expect(await one("SELECT count(*)::int AS n FROM immutable_ledger WHERE entity_ref = 'dictionary:freight'")).toEqual({ n: 1 });
  });

  test("the carriers' prices move to the service once, and a VAT code that is not one of a sale changes nothing", async () => {
    await before();
    const old = await line("Ocean Freight", "DISBURSEMENT");
    await c.query("INSERT INTO expense_rate (dictionary_item_id, rate, currency, effective_from) VALUES ($1, 1500000, 'XAF', '2026-01-01')", [old.dictionary_item_id]);
    const was = await lines();
    for (const code of ["TVA_INPUT_TRANSPORT", "NO_SUCH_CODE"]) {
      expect((await refused(sellFreight(c, { vat: { ocean: code }, apply: true }))).message).toMatch(/There is no VAT code/);
    }
    expect(await lines()).toEqual(was);
    await sellFreight(c, { apply: true });
    await sellFreight(c, { apply: true });
    const sale = await line("Ocean Freight", "REVENUE");
    expect((await many("SELECT rate::float AS rate FROM expense_rate WHERE dictionary_item_id = $1", [sale.dictionary_item_id])).filter((r) => r.rate === 1500000)).toHaveLength(1);
  });

  test("a price entered on the own-cost line prices the service too, until the service has its own", async () => {
    const [sale, own] = [await line("Ocean Freight", "REVENUE"), await line("Ocean Freight (Own Cost)", "EXPENSE")];
    await c.query("DELETE FROM expense_rate WHERE dictionary_item_id = ANY($1::uuid[])", [[sale.dictionary_item_id, own.dictionary_item_id]]);
    const rate = (item, amount) => c.query("INSERT INTO expense_rate (dictionary_item_id, rate, currency, effective_from) VALUES ($1, $2, 'XAF', '2026-01-01')", [item.dictionary_item_id, amount]);
    const priced = async (item) => ((await costingRepo.ratesForItems(c, [item.dictionary_item_id])).get(item.dictionary_item_id) || []).map((r) => Number(r.rate));
    expect(await priced(sale)).toEqual([]);
    await rate(own, 1400000);
    expect(await priced(sale)).toEqual([1400000]);
    await rate(sale, 1450000);
    expect(await priced(sale)).toEqual([1450000]);
    expect(await priced(own)).toEqual([1400000]);
  });

  test("the search and the suggestions offer the service, and a line that still names the old one is told what replaces it", async () => {
    const [old, sale, own] = [await line("Ocean Freight", "DISBURSEMENT"), await line("Ocean Freight", "REVENUE"), await line("Ocean Freight (Own Cost)", "EXPENSE")];
    const hits = await dictionary.searchItems(c, { q: "Ocean Freight", limit: 20 });
    const offered = hits.flatMap((h) => [h.dictionary_item_id, ...(h.siblings || []).map((s) => s.dictionary_item_id)]);
    expect(offered).toEqual(expect.arrayContaining([sale.dictionary_item_id, own.dictionary_item_id]));
    expect(offered).not.toContain(old.dictionary_item_id);

    const [link] = await linksOf(sale.dictionary_item_id);
    const tiered = (await costingRepo.tieredItems(c, { serviceTypeId: link.service_type_id, tier: "FULL", onDate: today })).map((r) => r.dictionary_item_id);
    expect(tiered).toContain(sale.dictionary_item_id);
    expect(tiered).not.toContain(old.dictionary_item_id);

    const info = (await dictionary.siblingsFor(c, [old.dictionary_item_id]))[old.dictionary_item_id];
    expect(info.is_active).toBe(false);
    expect(info.siblings.map((s) => s.dictionary_item_id).sort()).toEqual([sale.dictionary_item_id, own.dictionary_item_id].sort());
  });

  test("a costing keeps the old line it has, and takes it on no new line", async () => {
    const [old, sale] = [await line("Ocean Freight", "DISBURSEMENT"), await line("Ocean Freight", "REVENUE")];
    const file = await dossier();
    const asked = (item) => ({ dossier_id: file.dossier_id, currency: "XAF", lines: [{ dictionary_item_id: item.dictionary_item_id, label: "Ocean Freight", qty: 1, unit_cost: 100000, is_disbursement: item.is_disbursement }] });
    const no = await refused(costings.createDraft(c, { data: asked(old) }));
    expect(no).toMatchObject({ code: "CHARGE_RETIRED", status: 422 });
    expect(no.message).toBe(`Ocean Freight (${old.code}) is no longer offered. Use Ocean Freight (${sale.code}).`);

    // One saved while it was offered: the line is priced again, and stays.
    await c.query("UPDATE dictionary_item SET is_active = true WHERE dictionary_item_id = $1", [old.dictionary_item_id]);
    const sheet = await costings.createDraft(c, { data: asked(old) });
    await c.query("UPDATE dictionary_item SET is_active = false WHERE dictionary_item_id = $1", [old.dictionary_item_id]);
    const saved = await costings.updateDraft(c, { id: sheet.costing_id, lines: [{ ...asked(old).lines[0], unit_cost: 120000 }] });
    expect(saved.lines.map((l) => [l.dictionary_item_id, Number(l.unit_cost)])).toEqual([[old.dictionary_item_id, 120000]]);
  });

  test("what the client accepted is billed and posted as before; a new invoice names the service", async () => {
    const [old, sale] = [await line("Ocean Freight", "DISBURSEMENT"), await line("Ocean Freight", "REVENUE")];
    const file = await dossier();
    const bill = (item) => ({ entityId: ENTITY, clientId: file.client_id, dossierId: file.dossier_id, lines: [{ dictionary_item_id: item.dictionary_item_id, label: "Ocean Freight", qty: 1, unit_price: 500000, amount: 500000 }] });
    expect(await refused(invoices.createDraft(c, bill(old)))).toMatchObject({ code: "CHARGE_RETIRED" });

    const { quotation_id: quotation } = await one(
      "INSERT INTO quotation (entity_id, client_id, dossier_id, total_ht, total_ttc, status, currency) VALUES ($1, $2, $3, 500000, 500000, 'ACCEPTED', 'XAF') RETURNING quotation_id",
      [ENTITY, file.client_id, file.dossier_id],
    );
    await c.query("INSERT INTO quotation_line (quotation_id, dictionary_item_id, label, qty, unit_cost, unit_price, is_disbursement, line_no) VALUES ($1, $2, 'Ocean Freight', 1, 500000, 500000, true, 1)", [quotation, old.dictionary_item_id]);
    const invoice = await invoices.createDraft(c, bill(old));
    expect(invoice.lines.map((l) => l.is_disbursement)).toEqual([true]);
    // Changed again with the quotation gone, the invoice still keeps the line it has.
    await c.query("UPDATE quotation SET status = 'EXPIRED' WHERE quotation_id = $1", [quotation]);
    await expect(invoices.updateDraft(c, { invoiceId: invoice.invoice_id, lines: bill(old).lines })).resolves.toMatchObject({ status: "DRAFT" });

    const posted = (item, isDisbursement) =>
      determination.resolve(c, { context: "sale", counterpartAccount: "4111", entryDate: today, lines: [{ dictionary_item_id: item.dictionary_item_id, amount: 500000, is_disbursement: isDisbursement, dossier_id: file.dossier_id }] });
    const asBefore = await posted(old, true);
    expect(asBefore.totals).toMatchObject({ disbursement_total: 500000, tax_total: 0, total: 500000 });
    expect(asBefore.lines.map((l) => l.account_code)).toEqual(["4111", "4731"]);
    const sold = await posted(sale, false);
    expect(sold.totals).toMatchObject({ subtotal_ht: 500000, disbursement_total: 0, tax_total: 96250, total: 596250 });
    expect(sold.lines.map((l) => l.account_code)).toContain("7061");
  });

  test("a carrier paid on a freight service is booked as our transport cost, with the VAT to deduct", async () => {
    const { purchaseRuleAccount } = require("../../src/modules/costing/cost_tracking/cost_tracking.repo");
    const { chargeBooking } = require("../../src/modules/procurement/supplier_invoice/supplier_invoice.repo");
    const { taxRateForItems } = require("../../src/modules/procurement/purchase_order/purchase_order.repo");
    const { inputVatAccounts } = require("../../src/shared/finance/input-vat");
    const [old, sale] = [await line("Ocean Freight", "DISBURSEMENT"), await line("Ocean Freight", "REVENUE")];
    const id = sale.dictionary_item_id;
    expect(await purchaseRuleAccount(c, id)).toBe("6134");
    expect(await purchaseRuleAccount(c, old.dictionary_item_id)).toBe("4731");
    expect(await chargeBooking(c, id)).toMatchObject({ expense_account: "6134", requires_analytic: true, vat_rate_percent: expect.stringMatching(/^19\.25/) });
    expect(await taxRateForItems(c, [id])).toEqual({ [id]: 19.25 });
    const { posts_debit_account: transportVat } = await one("SELECT posts_debit_account FROM tax_code WHERE code = 'TVA_INPUT_TRANSPORT' LIMIT 1");
    expect(await inputVatAccounts(c, [{ dictionary_item_id: id }])).toEqual([transportVat]);

    // A service with no cost line of its own still has no account: nothing is guessed.
    const alone = await one("SELECT dictionary_item_id FROM dictionary_item WHERE code = '#R001'");
    expect(await purchaseRuleAccount(c, alone.dictionary_item_id)).toBeNull();
  });

  /* The seed as a rebuild runs it: in the TEST schema, whose dictionary the
     older seeds have just filled, beside a LIVE side that is at work. */
  describe("a TEST side built again from the seeds", () => {
    const offered = async (schema) =>
      (await many(`SELECT direction, label_en FROM ${schema}.dictionary_item WHERE is_active AND label_en ~ '^(Ocean|Inland|Air) Freight' ORDER BY 1, 2`)).map((r) => `${r.direction} ${r.label_en}`);
    const PAID_ON_BEHALF = ["DISBURSEMENT Air Freight (Client Account)", "DISBURSEMENT Inland Freight", "DISBURSEMENT Ocean Freight", "EXPENSE Air Freight (Own Cost)", "REVENUE Air Freight"];
    const SOLD = Object.values(FREIGHTS).flatMap((name) => [`EXPENSE ${name} (Own Cost)`, `REVENUE ${name}`]).sort();

    const vatOf = async (schema) =>
      Object.fromEntries((await many(
        `SELECT di.label_en, tc.code::text AS vat FROM ${schema}.dictionary_item di
           JOIN ${schema}.posting_rule pr ON pr.dictionary_item_id = di.dictionary_item_id AND pr.applies_context = 'sale'
           LEFT JOIN ${schema}.tax_code tc ON tc.tax_code_id = pr.tax_code_id
          WHERE di.direction = 'REVENUE' AND di.is_active AND di.label_en = ANY($1)`, [Object.values(FREIGHTS)])).map((r) => [r.label_en, r.vat]));

    /** `vat`: what LIVE charges on some of its freight, by name. */
    async function rebuilt({ liveSells, vat = {} }) {
      await c.query("INSERT INTO live.app_user (email, full_name, password_hash) VALUES ($1, 'Someone At Work', 'x')", [`freight-${Date.now()}@example.test`]);
      if (!liveSells) await before();
      for (const [name, code] of Object.entries(vat)) {
        await c.query(
          `UPDATE live.posting_rule SET tax_code_id = (SELECT tax_code_id FROM live.tax_code WHERE code = $2 LIMIT 1)
            WHERE applies_context = 'sale' AND dictionary_item_id = $1`,
          [(await line(name, "REVENUE")).dictionary_item_id, code],
        );
      }
      await c.query("SET LOCAL search_path = sandbox, public");
      await before();
      expect(await offered("sandbox")).toEqual(PAID_ON_BEHALF);
      const live = await offered("live");
      await c.query(SEED);
      // What the database checks when a rebuild is kept: every charge has its rule.
      await c.query("SET CONSTRAINTS ALL IMMEDIATE");
      expect(await offered("live")).toEqual(live);
      return offered("sandbox");
    }

    test("sells its freight when LIVE does, with every line and account of it", async () => {
      expect(await rebuilt({ liveSells: true })).toEqual(SOLD);
      const ocean = await line("Ocean Freight", "REVENUE");
      expect(await rule(ocean.dictionary_item_id, "sale")).toEqual({ debit_account: "4111", credit_account: "7061", vat: "TVA_STD" });
      expect(await rule((await line("Ocean Freight (Own Cost)", "EXPENSE")).dictionary_item_id, "purchase")).toMatchObject({ debit_account: "6134" });
      expect((await linksOf(ocean.dictionary_item_id)).length).toBeGreaterThan(0);
      // Built again the next night, it is the same.
      await c.query(SEED);
      expect(await offered("sandbox")).toEqual(SOLD);
    });

    test("charges the VAT that LIVE charges; where only LIVE has the code, a freight starts with Air Freight's", async () => {
      await c.query("UPDATE live.tax_code SET code = 'ONLY_IN_LIVE' WHERE code = 'TVA_STD_SALES'");
      expect((await one("SELECT count(*)::int AS n FROM live.tax_code WHERE code = 'ONLY_IN_LIVE'")).n).toBeGreaterThan(0);
      expect(await rebuilt({ liveSells: true, vat: { "Ocean Freight": "TVA_EXPORT", "Inland Freight": "ONLY_IN_LIVE" } })).toEqual(SOLD);
      expect(await vatOf("live")).toEqual({ "Air Freight": "TVA_STD", "Ocean Freight": "TVA_EXPORT", "Inland Freight": "ONLY_IN_LIVE" });
      expect(await vatOf("sandbox")).toEqual({ "Air Freight": "TVA_STD", "Ocean Freight": "TVA_EXPORT", "Inland Freight": "TVA_STD" });
    });

    test("changes Air Freight too, which TEST already has as a service", async () => {
      expect(await rebuilt({ liveSells: true, vat: { "Air Freight": "TVA_EXPORT" } })).toEqual(SOLD);
      expect(await vatOf("sandbox")).toEqual({ "Air Freight": "TVA_EXPORT", "Ocean Freight": "TVA_STD", "Inland Freight": "TVA_STD" });
    });

    test("keeps what LIVE has when LIVE does not sell it yet, and the seed never changes a LIVE side at work", async () => {
      expect(await rebuilt({ liveSells: false })).toEqual(PAID_ON_BEHALF);
      await c.query("SET LOCAL search_path = live, public");
      await c.query(SEED);
      expect(await offered("live")).toEqual(PAID_ON_BEHALF);
    });
  });
});
