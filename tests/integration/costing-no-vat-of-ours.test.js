"use strict";

/**
 * Our own sales VAT is no cost of ours, and it left the costing (owner,
 * 31/12/2026; 16640), against a real Postgres.
 *
 *   1. NO CLIENT PRICE MOVES. The figures of `QUOTED` and `BILLED` were measured
 *      on the code before the change, on the lines the old screen sent, which
 *      named our VAT on every service. The same costing, priced on the new screen
 *      where nobody names it, is quoted and invoiced to the same franc.
 *   2. ONE PLANNED COST, on the costing, its approval limit, the key figures, cost
 *      tracking, the operations file and the paper: a service before VAT, a charge
 *      paid for the client with its supplier's VAT.
 *   3. THE VAT A SUPPLIER CHARGES ON A SERVICE OF OURS is money to pay and no
 *      cost: it is in the budget a payment request draws on, and in nothing else.
 *   4. A COSTING APPROVED BEFORE keeps its paper to the letter, and its seals.
 *   5. A COMPANY THAT CHARGES NO VAT recovers none (16642): what its suppliers
 *      charge is part of its cost, on every reading of 2.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const fs = require("fs");
const path = require("path");
const { nested } = require("./helpers/nested-transaction");
const { settled, explained } = require("./helpers/settled-file");
const paper = require("../helpers/printed-paper");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const MIGRATION = path.resolve(__dirname, "..", "..", "migrations", "tenant", "16640_costing_without_our_vat.sql");

/** What the quotation made from `lines()` said, line by line and in all: [name, price for one, the supplier's VAT, our rate]. */
const QUOTED = {
  lines: [
    ["Agency Fees", 50000, null, 19.25],
    ["Night Delivery", 33333.33, null, 19.25],
    ["Export Papers", 40000, null, 0],
    ["Port Charges", 4445000, 855663, null],
  ],
  ht: 5490663, ttc: 5519538,
};
/** What the invoice of that quotation billed: [name, amount before our VAT]. */
const BILLED = { lines: [["Agency Fees", 50000], ["Night Delivery", 100000], ["Export Papers", 40000], ["Port Charges", 5300663]], ttc: 5519538 };

d("our own VAT has left the costing (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const later = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
  const tag = `${Date.now()}`.slice(-7);
  const actor = { user_id: null };
  const costings = require("../../src/modules/costing/costing/costing.service");
  const costingRepo = require("../../src/modules/costing/costing/costing.repo");
  const rules = require("../../src/modules/costing/costing/costing.rules");
  const quotations = require("../../src/modules/commercial/quotation/quotation.service");
  const invoices = require("../../src/modules/finance/final_invoice/final_invoice.service");
  const templates = require("../../src/modules/documents/template/template.service");
  const tracking = require("../../src/modules/costing/cost_tracking/cost_tracking.repo");
  const files = require("../../src/modules/operations/operations_file/operations_file.repo");
  const canonical = require("../../src/services/signatures/canonical");

  let pool;
  let raw;
  let c;
  let standard; // the standard sales rate, 19.25 %
  let zero; // our rate on exports, 0 %
  let agency; // our service, sold at the standard rate
  let night; // our service, whose sale rule names no VAT: the company's rate
  let exported; // our service, sold at 0 %
  let port; // paid for the client
  let truck; // our own cost, never billed

  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];

  /** Each test leaves nothing behind for the next. */
  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  async function charge(name, direction, { credit = null, taxCodeId = null } = {}) {
    const passedOn = direction === "DISBURSEMENT";
    const { dictionary_item_id: id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $2, $3, 'service', 'DOCUMENTATION', 'UNIT', $4, true, true, 'XAF') RETURNING dictionary_item_id`,
      [`#V${name.slice(0, 2).toUpperCase()}${tag}`, name, direction, passedOn],
    );
    await c.query(
      "INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement) VALUES ($1, $2, $3, $4, $5, $6)",
      direction === "EXPENSE" ? [id, "purchase", "6222", "4011", null, false] : [id, "sale", "4111", credit, taxCodeId, passedOn],
    );
    return id;
  }

  async function newFile() {
    const n = `${tag}${Math.floor(Math.random() * 1e6)}`;
    const { client_id: clientId } = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${n}`, `C-${n}`],
    );
    const { dossier_id: dossierId } = await one(
      "INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1,$2,$3,'OPEN') RETURNING dossier_id",
      [`F-${n}`, ENTITY, clientId],
    );
    await settled(c, dossierId);
    return { clientId, dossierId };
  }

  /** The costing, `vat` naming our VAT on each service as the old screen did, or leaving it out as the new one does. */
  const lines = (vat) => [
    { dictionary_item_id: agency, label: "Agency Fees", qty: 1, unit_cost: 50000, is_disbursement: false, ...vat(standard) },
    { dictionary_item_id: night, label: "Night Delivery", qty: 3, unit_cost: 33333.33, is_disbursement: false, ...vat(standard) },
    { dictionary_item_id: exported, label: "Export Papers", qty: 1, unit_cost: 40000, is_disbursement: false, ...vat(zero) },
    { dictionary_item_id: port, label: "Port Charges", qty: 1, unit_cost: 4445000, is_disbursement: true, upstream_vat_rate_percent: 19.25 },
    { dictionary_item_id: truck, label: "Truck Hire", qty: 1, unit_cost: 80000, is_disbursement: false, ...vat(standard) },
  ];
  const oldScreen = (id) => ({ tax_code_id: id });
  const newScreen = () => ({});

  /** An approved costing on its own file. Who approves it is the chain's own suite. */
  async function approved(rows) {
    const file = await newFile();
    const { costing_id: id } = await costings.createDraft(c, { data: { dossier_id: file.dossierId, lines: rows }, actor });
    await c.query("UPDATE costing SET status = 'APPROVED_LOCKED' WHERE costing_id = $1", [id]);
    return { ...file, id };
  }
  /** Its paper: what it is made of, and what it says. */
  const printed = async (id, lang = "en") => {
    const { data } = await templates.loadRecord(c, "COSTING", id);
    const kit = require("../../src/services/documents/templates/kit");
    const tpl = require("../../src/services/documents/templates/registry").get("COSTING");
    return { data, html: tpl.build(data, kit.mergeCfg({}, { language: lang }), { legal_name: "Example SARL" }, null) };
  };
  const totals = ({ totals: t }) => ({ ht: t.total_ht, vat: t.vat_total, cost: t.total_ttc, recovered: t.recoverable_vat, cash: t.cash_budget });

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");
    const codes = (await c.query(
      `SELECT tc.code::text AS code, tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
        WHERE j.country_code = 'CM' AND tc.code IN ('TVA_STD', 'TVA_EXPORT') AND tc.effective_to IS NULL`,
    )).rows;
    standard = codes.find((t) => t.code === "TVA_STD").tax_code_id;
    zero = codes.find((t) => t.code === "TVA_EXPORT").tax_code_id;
    agency = await charge("Agency Fees", "REVENUE", { credit: "7061", taxCodeId: standard });
    night = await charge("Night Delivery", "REVENUE", { credit: "7061" });
    exported = await charge("Export Papers", "REVENUE", { credit: "7061", taxCodeId: zero });
    port = await charge("Port Charges", "DISBURSEMENT", { credit: "4731" });
    truck = await charge("Truck Hire", "EXPENSE");
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test.each([["the old screen, which named our VAT", oldScreen], ["the new screen, which does not", newScreen]])(
    "the client's price is the one it was, from %s", (_name, vat) => isolated(async () => {
      const { id } = await approved(lines(vat));
      const q = await quotations.createFromCosting(c, { costingId: id, actor });
      const rate = (l) => (l.tax_rate_percent === null || l.tax_rate_percent === undefined ? null : Number(l.tax_rate_percent));
      const supplier = (l) => (l.supplier_vat_amount === null ? null : Number(l.supplier_vat_amount));
      expect({
        lines: q.lines.map((l) => [l.label, Number(l.unit_price), supplier(l), rate(l)]), ht: Number(q.total_ht), ttc: Number(q.total_ttc),
      }).toEqual(QUOTED);

      await quotations.updateDraft(c, { id: q.quotation_id, patch: { valid_until: later }, actor });
      await quotations.issue(c, { before: await one("SELECT * FROM quotation WHERE quotation_id = $1", [q.quotation_id]), entityId: ENTITY, lossReason: "The truck is on us for this one", actor });
      await quotations.accept(c, { id: q.quotation_id, actor });
      const { invoice_id: invoiceId } = await quotations.convert(c, { id: q.quotation_id, actor });
      const { lines: billed } = await invoices.get(c, invoiceId);
      const { posted } = await invoices.submit(c, { invoiceId: await explained(c, invoiceId), entryDate: today, actor });
      expect({ lines: billed.map((l) => [l.label, Number(l.line_ht)]), ttc: Number(posted.invoice.total_ttc) }).toEqual(BILLED);
    }),
  );

  test("a service keeps the VAT it is sold at through a save that does not say it, a chosen 'no VAT' too", () => isolated(async () => {
    const { id } = await approved(lines(oldScreen));
    await c.query("UPDATE costing SET status = 'DRAFT' WHERE costing_id = $1", [id]);
    await c.query("UPDATE costing_line SET tax_code_id = NULL WHERE costing_id = $1 AND label = 'Night Delivery'", [id]);
    await costings.updateDraft(c, { id, lines: [...lines(newScreen), { dictionary_item_id: exported, container_type_ref_id: null, label: "Export Papers Again", qty: 1, unit_cost: 1000 }], actor });
    const { lines: kept } = await costings.get(c, id);
    expect(kept.map((l) => [l.label, l.tax_code_id])).toEqual([
      ["Agency Fees", standard], ["Night Delivery", null], ["Export Papers", zero], ["Port Charges", null], ["Truck Hire", standard], ["Export Papers Again", zero],
    ]);
  }));

  /* What a file costs: a service before VAT, a charge paid for the client with its supplier's VAT. */
  const COSTED = () => [
    { dictionary_item_id: agency, label: "Agency Fees", qty: 1, unit_cost: 50000, is_disbursement: false },
    { dictionary_item_id: port, label: "Port Charges", qty: 1, unit_cost: 100000, is_disbursement: true, upstream_vat_rate_percent: 19.25 },
    // The trucker bills us VAT, and we get it back.
    { dictionary_item_id: truck, label: "Truck Hire", qty: 2, unit_cost: 40000, is_disbursement: false, upstream_vat_rate_percent: 19.25 },
  ];
  const PLANNED = 249250; // 50,000 + 119,250 + 80,000
  const RECOVERED = 15400; // 19.25 % of 80,000

  test("one planned cost, on every screen and on the paper; the supplier's VAT we recover is only in the cash", () => isolated(async () => {
    const { id, dossierId } = await approved(COSTED());
    const sheet = await costings.get(c, id);
    expect(totals(sheet)).toEqual({ ht: 230000, vat: 19250, cost: PLANNED, recovered: RECOVERED, cash: PLANNED + RECOVERED });
    // The row: what the list, the key figures and the approval limits read.
    expect(await one("SELECT total_ht::float AS ht, total_vat::float AS vat, total_ttc::float AS cost, total_ttc_xaf::float AS francs FROM costing WHERE costing_id = $1", [id]))
      .toEqual({ ht: 230000, vat: 19250, cost: PLANNED, francs: PLANNED });
    expect((await costings.kpis(c, { dossier_id: dossierId })).approved_ttc_xaf).toBe(PLANNED);
    expect(await tracking.approvedBudgetTotal(c, dossierId)).toBe(PLANNED);
    const { costing: onFile } = await files.overview(c, dossierId);
    expect([Number(onFile.planned_cost), Number(onFile.planned_service_cost), Number(onFile.planned_disbursement)]).toEqual([PLANNED, 130000, 119250]);

    // What a payment request may ask for: every supplier paid in full.
    const budget = await costings.budget(c, id);
    expect(budget.totals).toMatchObject({ budget: PLANNED + RECOVERED, cost: PLANNED, recoverable_vat: RECOVERED });
    expect(budget.lines.map((l) => [l.label, l.budget, l.cost, l.recoverable_vat])).toEqual([
      ["Agency Fees", 50000, 50000, 0], ["Port Charges", 119250, 119250, 0], ["Truck Hire", 95400, 80000, RECOVERED],
    ]);
    expect(rules.cashBudget(sheet.lines, 0)).toEqual({ cost: PLANNED, recoverable_vat: RECOVERED, cash_budget: PLANNED + RECOVERED });

    const { data, html } = await printed(id);
    expect(data.totals.total_ttc).toBe(PLANNED);
    expect(paper.boxes(html).find((b) => b.label.startsWith("Total Planned Cost"))).toMatchObject({ value: "249 250" });
    const said = paper.text(html);
    expect(said).toContain("Supplier's VAT we recover: 15 400");
    expect(said).toContain("Cash budget: 264 650 XAF.");
    const french = paper.text((await printed(id, "fr")).html);
    expect(french).toContain("TVA fournisseur récupérée : 15 400");
    expect(french).toContain("Budget de trésorerie : 264 650 XAF.");
  }));

  test("the rule and its SQL say the same of any line, in francs and in cents", async () => {
    // [currency, quantity, price for one, the supplier's VAT]
    const cases = [["XAF", "3", "333.33", "192"], ["XAF", "2.5", "17.77", null], ["XAF", "1", "0", "0"], ["EUR", "3", "333.33", "192.5"], ["EUR", "2.5", "17.77", "0.01"]];
    for (const [currency, qty, cost, vat] of cases) {
      for (const [passedOn, kept] of [[true, false], [false, false], [false, true]]) {
        const row = await one(
          `SELECT ${["net", "vat", "cost", "recoverable", "cash", "ttc"].map((key) => `(${costingRepo.LINE_AMOUNTS[key]})::float AS ${key}`).join(", ")}, cur.decimals
             FROM (SELECT $1::numeric(18,4) AS qty, $2::numeric(18,2) AS unit_cost, $3::numeric(18,2) AS upstream_vat_amount, $4::boolean AS is_disbursement, $6::boolean AS vat_not_recovered) cl
             JOIN currency cur ON cur.code = $5`,
          [qty, cost, vat, passedOn, currency, kept],
        );
        const { decimals, ttc, ...said } = row;
        const line = { qty, unit_cost: cost, upstream_vat_amount: vat, is_disbursement: passedOn, vat_not_recovered: kept };
        expect([line, said]).toEqual([line, rules.lineAmounts(line, decimals)]);
        expect(ttc).toBe(said.cash);
      }
    }
  });

  /** A costing approved while our VAT was counted: 50,000 of ours with 9,625 of VAT, and Port Charges. */
  async function approvedBefore() {
    const file = await approved([
      { dictionary_item_id: agency, label: "Agency Fees", qty: 1, unit_cost: 50000, is_disbursement: false, tax_code_id: standard },
      { dictionary_item_id: port, label: "Port Charges", qty: 1, unit_cost: 100000, is_disbursement: true, upstream_vat_rate_percent: 19.25 },
    ]);
    await c.query("UPDATE costing SET total_vat = 28875, total_ttc = 178875, total_ttc_xaf = 178875, updated_at = now() WHERE costing_id = $1", [file.id]);
    return file;
  }
  const row = (id) => one("SELECT total_ht::float, total_vat::float, total_ttc::float, total_ttc_xaf::float, paper_totals, updated_at FROM costing WHERE costing_id = $1", [id]);

  test("a costing approved before keeps its paper and its seals, and its cost is the planned one", () => isolated(async () => {
    const sql = fs.readFileSync(MIGRATION, "utf8");
    const { id, dossierId } = await approvedBefore();
    const today_ = await approved(COSTED());
    const untouched = await row(today_.id);
    const sealed = canonical.hash("COSTING", (await printed(id)).data);
    const before = await row(id);

    await raw.query(sql);
    const after = await row(id);
    expect(after).toEqual({
      total_ht: 150000, total_vat: 19250, total_ttc: 169250, total_ttc_xaf: 169250,
      paper_totals: { total_ht: 150000, total_vat: 28875, total_ttc: 178875 }, updated_at: before.updated_at,
    });
    // Rerunnable, and nothing on a costing that never counted our VAT.
    await raw.query(sql);
    expect(await row(id)).toEqual(after);
    expect(await row(today_.id)).toEqual(untouched);

    const { data, html } = await printed(id);
    expect(canonical.hash("COSTING", data)).toBe(sealed);
    expect(paper.boxes(html).find((b) => b.label.startsWith("Total Estimate, VAT Included"))).toMatchObject({ value: "178 875" });
    // Its budget is what it costs, like every other's.
    expect((await costings.get(c, id)).totals).toMatchObject({ vat_total: 19250, total_ttc: 169250 });
    expect((await costings.budget(c, id)).totals).toMatchObject({ budget: 169250, cost: 169250, recoverable_vat: 0 });
    expect(await tracking.approvedBudgetTotal(c, dossierId)).toBe(169250);

    // Opened again, its next paper says today's figures.
    await costings.unlockTransition(c, { id, action: "REQUEST_UNLOCK", reason: "A charge is missing", actor });
    expect((await row(id)).paper_totals).not.toBeNull();
    await costings.unlockTransition(c, { id, action: "UNLOCK", actor });
    expect((await row(id)).paper_totals).toBeNull();
    expect((await printed(id)).data.totals.total_ttc).toBe(169250);
  }));

  test("money that already left with that VAT keeps it, as its supplier's: the request stays inside its budget, the settled file keeps its figures", () => isolated(async () => {
    const hired = { dictionary_item_id: truck, is_disbursement: false, tax_code_id: standard, qty: 1, unit_cost: 100000 };
    const file = await approved([{ ...hired, label: "Asked With Its VAT" }, { ...hired, label: "Asked Before VAT" }, { ...hired, label: "Settled" }, { ...hired, label: "Untouched" }]);
    await c.query("UPDATE costing SET total_vat = 77000, total_ttc = 477000, total_ttc_xaf = 477000 WHERE costing_id = $1", [file.id]);
    const of = Object.fromEntries((await costings.get(c, file.id)).lines.map((l) => [l.label, l.costing_line_id]));
    const { cash_request_id: asked } = await one(
      "INSERT INTO cash_request (dossier_id, costing_id, amount, status) VALUES ($1, $2, 219250, 'APPROVED') RETURNING cash_request_id",
      [file.dossierId, file.id],
    );
    for (const [label, amount] of [["Asked With Its VAT", 119250], ["Asked Before VAT", 100000]]) {
      await c.query("INSERT INTO cash_request_line (cash_request_id, costing_line_id, label, budget_amount) VALUES ($1, $2, $3, $4)", [asked, of[label], label, amount]);
    }
    const { reconciliation_id: sheet } = await one("SELECT reconciliation_id FROM dossier_reconciliation WHERE dossier_id = $1", [file.dossierId]);
    await c.query("INSERT INTO dossier_reconciliation_line (reconciliation_id, costing_line_id, actual_ttc) VALUES ($1, $2, 119250), ($1, $3, 0)", [sheet, of.Settled, of.Untouched]);
    const sealed = canonical.hash("COSTING", (await printed(file.id)).data);

    const sql = fs.readFileSync(MIGRATION, "utf8");
    await raw.query(sql);
    await raw.query(sql);
    const { lines: now, totals: t } = await costings.budget(c, file.id);
    expect(now.map((l) => [l.label, l.cost, l.budget, l.remaining])).toEqual([
      ["Asked With Its VAT", 100000, 119250, 0], ["Asked Before VAT", 100000, 100000, 0], ["Settled", 100000, 119250, 119250], ["Untouched", 100000, 100000, 100000],
    ]);
    expect(t).toMatchObject({ cost: 400000, recoverable_vat: 38500, over_committed_lines: 0 });
    // One planned cost, and the paper as it was signed.
    expect(await row(file.id)).toMatchObject({ total_vat: 0, total_ttc: 400000, paper_totals: { total_ttc: 477000 } });
    expect(canonical.hash("COSTING", (await printed(file.id)).data)).toBe(sealed);
  }));

  test("a company that charges no VAT recovers none: its suppliers' VAT is part of its cost, on every reading", () => isolated(async () => {
    const hired = { dictionary_item_id: truck, label: "Truck Hire", qty: 2, unit_cost: 40000, is_disbursement: false, upstream_vat_rate_percent: 19.25 };
    const cash = { dictionary_item_id: port, label: "Port Charges", qty: 1, unit_cost: 100000, is_disbursement: true, upstream_vat_rate_percent: 19.25 };
    const before = await approved([hired, cash]);
    expect(totals(await costings.get(c, before.id))).toEqual({ ht: 180000, vat: 19250, cost: 199250, recovered: 15400, cash: 214650 });

    await c.query("DELETE FROM entity_tax_registration WHERE entity_id = $1 AND tax_kind = 'VAT'", [ENTITY]);
    await c.query("INSERT INTO entity_tax_registration (entity_id, tax_kind, regime, country_code, is_active) VALUES ($1, 'VAT', 'FRANCHISE', 'CM', true)", [ENTITY]);
    const { id, dossierId } = await approved([hired, cash]);
    const costing = await costings.get(c, id);
    expect(totals(costing)).toEqual({ ht: 180000, vat: 34650, cost: 214650, recovered: 0, cash: 214650 });
    expect(await one("SELECT total_vat::float8, total_ttc::float8, total_ttc_xaf::float8 FROM costing WHERE costing_id = $1", [id]))
      .toEqual({ total_vat: 34650, total_ttc: 214650, total_ttc_xaf: 214650 });
    expect(await tracking.approvedBudgetTotal(c, dossierId)).toBe(214650);
    const budget = await costings.budget(c, id);
    expect(budget.totals).toMatchObject({ cost: 214650, recoverable_vat: 0 });
    const paperOf = (await printed(id)).html;
    expect(paper.boxes(paperOf).find((b) => /^Total Planned Cost/.test(b.label))).toMatchObject({ value: "214 650" });
    expect(paper.text(paperOf)).toContain("Supplier VAT in the Cost 34 650");
    expect(paper.text(paperOf)).not.toMatch(/we recover|Cash budget/);

    // A new version is weighed the same way, and becomes the costing it was approved as.
    const version = require("../../src/modules/costing/costing/costing.version");
    const next = await version.propose(c, { costingId: id, lines: [{ ...hired, qty: 3 }, cash], reason: "One more truck", actor });
    expect(Number(next.total_ttc)).toBe(262350);
    // What was approved while the company charged VAT stays as it was approved.
    expect(totals(await costings.get(c, before.id))).toMatchObject({ cost: 199250, recovered: 15400 });
  }));
});
