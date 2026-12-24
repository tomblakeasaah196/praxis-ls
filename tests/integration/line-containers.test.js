"use strict";
/**
 * A charge priced per container says which container, from the costing to the
 * page the client reads, against a real Postgres.
 *
 * The box was stored on every line and named on none past the costing sheet: a
 * client read "Port Charges" twice at two prices, and the costing printed the
 * list's code ("FT40HC"). The name is for the page only. What a costing's seal
 * hashes is the code, so naming the box must leave every seal valid.
 *
 * Everything is written inside a transaction that is rolled back.
 * Needs DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as
 * CI's `migrations` job sets them; skipped otherwise, per this directory.
 */
const crypto = require("crypto");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a charge priced per container says which one (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const quotations = require("../../src/modules/commercial/quotation/quotation.service");
  const template = require("../../src/modules/documents/template/template.service");
  const quotationDoc = require("../../src/services/documents/templates/quotation-document");
  const costingDoc = require("../../src/services/documents/templates/costing-document");
  let pool;
  let c;
  let boxes;
  let costingId;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
  });
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });
  beforeEach(async () => {
    await c.query("BEGIN");
    const tag = crypto.randomBytes(3).toString("hex");
    const types = await c.query("SELECT ref_id, code FROM dictionary_ref WHERE kind = 'CONTAINER_TYPE' AND code IN ('FT40HC', 'RF20')");
    boxes = Object.fromEntries(types.rows.map((r) => [r.code, r.ref_id]));
    const client = (await c.query("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Baobab ${tag}`])).rows[0].client_id;
    const file = (await c.query("INSERT INTO dossier (dossier_id, entity_id, client_id, ref) VALUES (gen_random_uuid(), $1, $2, $3) RETURNING dossier_id", [ENTITY, client, `F-${tag}`])).rows[0].dossier_id;
    costingId = (await c.query("INSERT INTO costing (dossier_id, status, currency, exchange_rate_to_xaf) VALUES ($1, 'APPROVED_LOCKED', 'XAF', 1) RETURNING costing_id", [file])).rows[0].costing_id;
    const line = "INSERT INTO costing_line (costing_id, label, qty, unit_cost, is_disbursement, container_type_ref_id, line_no) VALUES ($1, 'Port Charges', $2, $3, true, $4, $5)";
    await c.query(line, [costingId, 3, 96500, boxes.FT40HC, 1]);
    await c.query(line, [costingId, 2, 142000, boxes.RF20, 2]);
  });
  afterEach(async () => {
    await c.query("ROLLBACK");
  });

  test("the costing prints its name in the sheet's language, and its seal still hashes the code", async () => {
    const { data } = await template.loadRecord(c, "COSTING", costingId);
    expect(data.lines.map((l) => l.container_type)).toEqual(["FT40HC", "RF20"]);
    expect(data.lines.map((l) => l.container)).toEqual([{ en: "40' HC", fr: "40' HC" }, { en: "20' Reefer", fr: "20' Frigo" }]);
    const page = (language) => costingDoc.build(data, { language, show: {} }, { legal_name: "Demo Freight SARL" }, null);
    expect(page("en")).toContain("Port Charges, 20' Reefer");
    expect(page("fr")).toContain("Port Charges, 20' Frigo");
    expect(page("en")).not.toMatch(/FT40HC|RF20/);
  });

  test("it crosses to the quotation, on screen and on the page the client reads", async () => {
    const preview = await quotations.fromCostingPreview(c, { costingId });
    expect(preview.lines.map((l) => [l.container_type_ref_id, l.container_type_en, l.container_type_fr])).toEqual([
      [boxes.FT40HC, "40' HC", "40' HC"],
      [boxes.RF20, "20' Reefer", "20' Frigo"],
    ]);

    const made = await quotations.createFromCosting(c, { costingId, quoteRequestId: null, actor: {} });
    const id = (made.quotation || made).quotation_id;
    expect((await quotations.get(c, id)).lines.map((l) => l.container_type_ref_id)).toEqual([boxes.FT40HC, boxes.RF20]);
    const { data } = await template.loadRecord(c, "QUOTATION", id);
    const family = quotationDoc.priceRows(data, { language: "en" }).length;
    expect(family).toBeGreaterThan(0);
    const names = (language) => {
      const shown = { ...data, family_billing: Object.fromEntries((data.client_headings || []).map((h) => [h.code, "LINES"])) };
      return quotationDoc.priceRows(shown, { language }).filter((r) => r.kind === "line").map((r) => r.label);
    };
    expect(names("en")).toEqual(["Port Charges, 40' HC", "Port Charges, 20' Reefer"]);
    expect(names("fr")).toEqual(["Port Charges, 40' HC", "Port Charges, 20' Frigo"]);
  });
});
