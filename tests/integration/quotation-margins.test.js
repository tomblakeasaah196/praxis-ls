"use strict";

/**
 * What quotations earn (MOD-27), against a real schema.
 *
 * Three things only the database can prove:
 *
 *   1. The list's figures, its totals under a filter, Sales & CRM's Margins and
 *      the shared rule the Margin tab uses (`figuresOf`) say the same amounts.
 *   2. Each offer counts once: not a revision still being drafted, nor the
 *      version a sent revision replaced, nor a quotation with no charge.
 *   3. A quotation at or below its cost cannot go for approval without a reason,
 *      and the reason is on the row for the approver.
 *
 * Runs inside a transaction that is rolled back. Self-skips without DATABASE_URL.
 */
const { quotation: shared } = require("@praxis/shared");
const service = require("../../src/modules/commercial/quotation/quotation.service");
const margins = require("../../src/modules/commercial/quotation/quotation.margins");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("what quotations earn", () => {
  let pool;
  let c;
  let clientId;
  const SEES = { canSeeFinancials: true, canSeeMargins: true };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
  });
  afterAll(async () => {
    if (!c) return;
    c.release();
    await pool.end();
  });
  beforeEach(async () => {
    await c.query("BEGIN");
    clientId = (await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Margins ${Date.now()}`])).client_id;
  });
  afterEach(() => c.query("ROLLBACK"));

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  async function quote(lines, over = {}) {
    const row = { status: "SENT", currency: "XAF", sent_at: new Date(), client_id: clientId, ...over };
    const cols = Object.keys(row);
    const { quotation_id: id } = await one(
      `INSERT INTO quotation (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING quotation_id`,
      Object.values(row),
    );
    // Sold without VAT, with its reason: what a line earns is the subject here.
    for (const l of lines) {
      await c.query(
        "INSERT INTO quotation_line (quotation_id, label, qty, unit_price, unit_cost, is_disbursement, vat_reason) VALUES ($1, 'Line', $2, $3, $4, $5, $6)",
        [id, l.qty ?? 1, l.unit_price, l.unit_cost ?? null, l.is_disbursement === true, l.is_disbursement ? null : "Sold to a client abroad"],
      );
    }
    return id;
  }
  const HAULAGE = [
    { qty: 2, unit_price: 150000, unit_cost: 100000 },
    { qty: 1, unit_price: 50000, unit_cost: 50000, is_disbursement: true },
  ];
  const list = (q = {}) => service.listPage(c, { client_id: clientId, figures: "1", ...q }, SEES);
  /** The report's line for this client alone: the schema may hold other quotations. */
  const mine = async (q = {}) => (await margins.margins(c, { months: 12, ...q })).by_client.find((x) => x.key === clientId);

  test("the row, the totals, the report and the Margin tab's rule agree", async () => {
    const id = await quote(HAULAGE);
    const expected = shared.figuresOf(HAULAGE, { decimals: 0 });
    delete expected.passed_on; // what a reason depends on, asked on one quotation alone
    expect(expected).toMatchObject({ price: 350000, cost: 250000, margin: 100000, percent: 28.6 });
    const page = await list();
    expect(page.rows.find((r) => r.quotation_id === id).figures).toEqual(expected);
    // On one quotation `uncosted` counts lines; added up, it counts quotations.
    expect(page.totals).toEqual([{ currency: "XAF", quotations: 1, ...expected }]);
    expect(await mine()).toMatchObject({ quotations: 1, ...expected });
  });

  test("the totals follow the filter, and two currencies stay apart", async () => {
    await quote(HAULAGE);
    await quote([{ unit_price: 100, unit_cost: 120 }], { status: "ACCEPTED" });
    await quote([{ unit_price: 10, unit_cost: 4 }], { currency: "EUR" });
    expect((await list()).totals.map((t) => [t.currency, t.quotations])).toEqual([["XAF", 2], ["EUR", 1]]);
    expect((await list({ status: "ACCEPTED" })).totals).toEqual([
      { currency: "XAF", quotations: 1, price: 100, cost: 120, margin: -20, percent: -20, uncosted: 0 },
    ]);
  });

  test("each offer counts once, and one with no charge not at all", async () => {
    const sent = await quote(HAULAGE);
    await quote([{ unit_price: 1, unit_cost: 9 }], { status: "DRAFT", sent_at: null, supersedes_id: sent });
    await quote([{ unit_price: 1, unit_cost: 9 }], { superseded_at: new Date() });
    await quote([], { status: "DRAFT", sent_at: null });
    const page = await list();
    // Every one of them is still a row of the list.
    expect(page.rows).toHaveLength(4);
    expect(page.totals).toEqual([expect.objectContaining({ quotations: 1, margin: 100000 })]);
    expect(await mine()).toMatchObject({ quotations: 1, margin: 100000 });
  });

  test("a charge nobody costed is counted, so the margin can say it reads too high", async () => {
    await quote([{ unit_price: 100, unit_cost: 40 }, { unit_price: 100 }]);
    expect((await list()).totals[0]).toMatchObject({ margin: 160, uncosted: 1 });
    expect((await mine()).uncosted).toBe(1);
  });

  test("the report counts a quotation by the month it went out", async () => {
    await quote(HAULAGE, { sent_at: new Date(Date.now() - 400 * 86400000) });
    expect(await mine()).toBeUndefined();
    expect(await mine({ months: 24 })).toMatchObject({ quotations: 1 });
  });

  test("at or below cost, it needs a reason, which the approver finds on the row", async () => {
    const id = await quote([{ unit_price: 100000, unit_cost: 100000 }], { status: "DRAFT", sent_at: null });
    await expect(service.submitForApproval(c, { id, actor: {} })).rejects.toMatchObject({ code: "LOSS_REASON_REQUIRED", status: 422 });
    const reason = "First job for this client, agreed with the MD";
    await service.submitForApproval(c, { id, lossReason: reason, actor: {} });
    expect(await one("SELECT loss_reason FROM quotation WHERE quotation_id = $1", [id])).toEqual({ loss_reason: reason });
  });

  test("made only of costs passed on at cost, it needs none (E2E-94)", async () => {
    const passedOn = { unit_price: 100000, unit_cost: 100000, is_disbursement: true };
    const id = await quote([passedOn, passedOn], { status: "DRAFT", sent_at: null });
    await service.submitForApproval(c, { id, actor: {} });
    expect(await one("SELECT loss_reason FROM quotation WHERE quotation_id = $1", [id])).toEqual({ loss_reason: null });

    // One service of our own sold at its cost: the reason is asked as before.
    const mixed = await quote([passedOn, { unit_price: 5000, unit_cost: 5000 }], { status: "DRAFT", sent_at: null });
    await expect(service.submitForApproval(c, { id: mixed, actor: {} })).rejects.toMatchObject({ code: "LOSS_REASON_REQUIRED" });
  });
});
