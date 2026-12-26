"use strict";

/**
 * A charge nobody has priced is not a charge that costs nothing, against a REAL
 * Postgres (15842).
 *
 * Suggest Charges offers a charge with no rate on file without a price. It was
 * saved as 0, and the costing went for approval with it. Now the line says it
 * has no price, and the costing is refused until somebody types one.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");
const approvalChain = require("./helpers/approval-chain");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a costing with a charge nobody has priced (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);

  let pool;
  let raw;
  let c;
  let costings;
  let officer;
  let boss;
  let service;
  let request;

  const { chainOn, waiting, answer } = approvalChain(() => c, () => boss);
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const charge = (label, more = {}) => ({ label, qty: 2, is_disbursement: false, ...more });
  const save = (id, lines) => costings.updateDraft(c, { id, lines, actor: officer });
  const submit = (id) => costings.setStatus(c, { id, to: "SUBMIT_APPROVAL", actor: officer });
  /** What the sheet and every other reader get: the line, its price, and whether it has one. */
  const prices = async (id) => (await costings.get(c, id)).lines.map((l) => [l.label, Number(l.unit_cost), l.price_missing]);

  /** Each test leaves nothing behind for the next. */
  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  /** A costing for a request, as Operations start one from the queue. */
  const started = async (lines) => {
    const { costing_id: id } = await costings.createForRequest(c, { quoteRequestId: request, actor: officer });
    await save(id, lines);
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
    await raw.query("UPDATE workflow SET is_active = false");
    const person = async (who) => {
      const { user_id } = await one(
        "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id",
        [`${who}.${tag}@example.test`, `${who} ${tag}`],
      );
      return { user_id };
    };
    officer = await person("pricer");
    boss = await person("approver");
    service = (await one("INSERT INTO service_type (key, name_en, name_fr) VALUES ($1, 'Haulage', 'Transport routier') RETURNING service_type_id", [`NOPRICE_${tag}`])).service_type_id;
    const { lead_id: lead } = await one("INSERT INTO lead (company_name, entity_id) VALUES ($1, $2) RETURNING lead_id", [`Prospect ${tag}`, ENTITY]);
    request = (await one(
      "INSERT INTO quote_request (lead_id, service_type_id, title, stage, public_ref) VALUES ($1, $2, 'Two pallets', 'NEW', $3) RETURNING quote_request_id",
      [lead, service, `SQ-NP-${tag}`],
    )).quote_request_id;
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("is kept as one with no price, and refused for approval until each has one", () => isolated(async () => {
    await chainOn("costing.submitted");
    const id = await started([
      charge("Haulage", { unit_cost: 150000 }), charge("Toll", { unit_cost: null }), charge("Weighing"), charge("Escort", { unit_cost: 0 }),
    ]);
    // The box left empty, a price left out, and a 0 somebody typed: only the last is a price.
    expect(await prices(id)).toEqual([["Haulage", 150000, false], ["Toll", 0, true], ["Weighing", 0, true], ["Escort", 0, false]]);
    expect((await costings.get(c, id)).totals.total_ht).toBe(300000);

    await raw.query("SAVEPOINT refused");
    const refusal = await submit(id).catch((e) => e);
    await raw.query("ROLLBACK TO SAVEPOINT refused");
    expect(refusal).toMatchObject({ code: "LINE_NEEDS_PRICE", status: 422, details: { lines: [{ label: "Toll", line_no: 2 }, { label: "Weighing", line_no: 3 }] } });
    expect(refusal.message).toBe("No price yet for Toll, Weighing. Type it, or 0 if it costs nothing, then submit again.");
    expect(await costings.get(c, id)).toMatchObject({ status: "DRAFT", doc_number: null });
    expect(await waiting(`costing:${id}`)).toBeUndefined();

    await save(id, [
      charge("Haulage", { unit_cost: 150000 }), charge("Toll", { unit_cost: 5000 }), charge("Weighing", { unit_cost: 0 }), charge("Escort", { unit_cost: 0 }),
    ]);
    await submit(id);
    expect(await costings.get(c, id)).toMatchObject({ status: "SUBMITTED_FOR_APPROVAL", totals: { total_ht: 310000 } });
  }));

  test("an emptied box takes the price away again, and a costing sent back keeps what each line says", () => isolated(async () => {
    await chainOn("costing.submitted");
    const id = await started([charge("Haulage", { unit_cost: 150000 }), charge("Escort", { unit_cost: 0 })]);
    await submit(id);
    await answer(`costing:${id}`, "reject", "The haulage is last year's rate.");
    expect(await prices(id)).toEqual([["Haulage", 150000, false], ["Escort", 0, false]]);
    await save(id, [charge("Haulage", { unit_cost: null }), charge("Escort", { unit_cost: 0 })]);
    expect(await prices(id)).toEqual([["Haulage", 0, true], ["Escort", 0, false]]);
    await raw.query("SAVEPOINT refused");
    await expect(submit(id)).rejects.toMatchObject({ code: "LINE_NEEDS_PRICE" });
    await raw.query("ROLLBACK TO SAVEPOINT refused");
  }));

  test("Suggest Charges brings a charge with no rate on file without a price", () => isolated(async () => {
    const { dictionary_item_id: item } = await one(
      `SELECT di.dictionary_item_id FROM dictionary_item di
        WHERE di.is_active AND NOT di.varies_by_equipment
          AND NOT EXISTS (SELECT 1 FROM expense_rate r WHERE r.dictionary_item_id = di.dictionary_item_id)
        ORDER BY di.code LIMIT 1`,
    );
    await c.query("INSERT INTO service_type_dictionary_item (service_type_id, dictionary_item_id, tier) VALUES ($1, $2, 'BASIC')", [service, item]);
    const { bands } = await require("../../src/modules/costing/costing/costing.suggest").build(c, { quoteRequestId: request, tier: "BASIC" });
    const lines = bands.flatMap((band) => band.lines);
    expect(lines).toMatchObject([{ dictionary_item_id: item, unit_cost: null, price_source: "NONE" }]);
    const id = await started(lines.map(({ dictionary_item_id, label, qty, unit_cost, is_disbursement }) => ({ dictionary_item_id, label, qty: qty || 1, unit_cost, is_disbursement })));
    expect((await prices(id)).map(([, , missing]) => missing)).toEqual([true]);
  }));
});
