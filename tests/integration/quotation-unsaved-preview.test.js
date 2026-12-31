"use strict";

/**
 * A quotation as it would print, before it is saved, against a real Postgres
 * (launch review, QUO-06).
 *
 *   1. THE SAME PAGE: the sheet drawn from the unsaved worksheet is, to the
 *      letter, the sheet drawn once that worksheet is saved.
 *   2. NOTHING KEPT: the lines, the totals, the approval, the time of the last
 *      change and the audit trail are what they were, and no table of the tenant
 *      gained a row: no event waiting to be sent, no notification, no number.
 *   3. REFUSED AS THE SAVE IS, and the draft is still usable afterwards.
 *   4. A quotation that is out is not redrawn from a worksheet.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite in this
 * directory.
 */

const { nested } = require("./helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a quotation previewed before it is saved (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  const actor = { user_id: null };
  const document = require("../../src/modules/commercial/quotation/quotation.document");
  const quotations = require("../../src/modules/commercial/quotation/quotation.service");
  const template = require("../../src/modules/documents/template/template.service");
  const { quotation: shared } = require("@praxis/shared");

  let pool;
  let raw;
  let c;
  let port; // paid for the client

  // Without VAT, so the figures below are the ones typed.
  const service = (label, unit_cost, unit_price, heading) => ({ label, qty: 1, unit_cost, unit_price, is_disbursement: false, tax_code_id: null, client_heading: heading });
  const SAVED = () => [service("Customs file", 40000, 60000, "Paperwork Here"), service("Delivery", 90000, 120000, "Delivery Here")];
  const TYPED = () => [
    service("Customs file", 40000, 75000, "Paperwork Here"),
    { ...service("Port dues", 200000, 200000, "Paperwork Here"), dictionary_item_id: port, is_disbursement: true },
    service("Delivery", 90000, 150000, "Delivery Here"),
  ];

  async function draft(over = {}) {
    const { rows } = await c.query(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${tag}${Math.random()}`, `C-${tag}${Math.floor(Math.random() * 1e6)}`],
    );
    return quotations.createDraft(c, { data: { entity_id: ENTITY, client_id: rows[0].client_id, currency: "XAF", lines: SAVED(), ...over }, actor });
  }
  const unsaved = (id, over = {}) => document.unsavedSheet(c, { id, lines: TYPED(), language: "EN", actor, ...over });
  const stored = (id) => template.documentSheet(c, { docType: "QUOTATION", recordId: id, language: "en" });

  /** The figures on a sheet, whatever separates their thousands. */
  const figuresOn = (sheet) => sheet.html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/(\d)[\s,\u00a0\u202f](?=\d{3})/g, "$1");

  /** Everything a save would have touched. */
  async function state(id) {
    const q = (await c.query("SELECT to_jsonb(q) AS row FROM quotation q WHERE quotation_id = $1", [id])).rows[0].row;
    const lines = (await c.query("SELECT to_jsonb(l) AS row FROM quotation_line l WHERE quotation_id = $1 ORDER BY line_no", [id])).rows.map((r) => r.row);
    const audits = Number((await c.query("SELECT count(*) FROM immutable_ledger WHERE entity_ref = $1", [`quotation:${id}`])).rows[0].count);
    return { q, lines, audits, tables: await sizes() };
  }

  /** How many rows every table of the tenant holds, and where each numbering stands. */
  async function sizes() {
    const { rows } = await c.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY 1");
    const counted = await c.query(rows.map(({ t }) => `SELECT '${t}' AS t, count(*)::int AS n FROM "${t}"`).join(" UNION ALL "));
    const { rows: numbers } = await c.query("SELECT to_jsonb(s) AS row FROM doc_sequence s ORDER BY 1");
    return { ...Object.fromEntries(counted.rows.map((x) => [x.t, x.n])), numbers: numbers.map((x) => x.row) };
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    port = (await c.query(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, 'Port dues', 'Droits de port', 'DISBURSEMENT', 'service', 'DOCUMENTATION', 'UNIT', true, true, true, 'XAF') RETURNING dictionary_item_id`,
      [`#P${tag}`],
    )).rows[0].dictionary_item_id;
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("the page before saving is the page after, and nothing was kept", async () => {
    const q = await draft();
    // Approved, so that a save would send it back for approval.
    await c.query("UPDATE quotation SET approval_state = 'APPROVED' WHERE quotation_id = $1", [q.quotation_id]);
    const before = await state(q.quotation_id);
    // One family line by line, the other at one price: 431,001 instead of 275,000.
    const patch = {
      family_billing: { "custom:delivery here": "LINES", "custom:paperwork here": "PRICE" }, family_prices: { "custom:paperwork here": 431001 },
      family_units: { "custom:paperwork here": { qty: 3, unit_price: 143667 } },
      family_order: shared.familyOrder.parse(["custom:delivery here", "custom:paperwork here"]),
    };

    const shown = await unsaved(q.quotation_id, { patch });
    expect(await state(q.quotation_id)).toEqual(before);
    // Typed: 431,001 for one family, 150,000 for the other. Stored: 180,000.
    for (const figure of ["150000", "581001", "143667"]) expect(figuresOn(shown)).toContain(figure);
    expect(figuresOn(await stored(q.quotation_id))).toContain("180000");
    expect(figuresOn(await stored(q.quotation_id))).not.toContain("581001");

    await quotations.updateDraft(c, { id: q.quotation_id, lines: TYPED(), patch, actor });
    expect((await stored(q.quotation_id)).html).toBe(shown.html);
    // The save itself does leave its mark, so the comparison above means something.
    const after = await state(q.quotation_id);
    expect(after.q.approval_state).toBeNull();
    expect(after.audits).toBeGreaterThan(before.audits);
  });

  test("in the quotation's own language, as it prints", async () => {
    const [en, fr] = [await draft(), await draft({ language: "FR" })];
    const shown = [await unsaved(en.quotation_id), await unsaved(fr.quotation_id, { language: "FR" })];
    expect(shown.map((x) => x.language)).toEqual(["en", "fr"]);
  });

  test("a line the save would refuse is refused the same way, and the draft still previews", async () => {
    const q = await draft();
    const before = await state(q.quotation_id);
    const wrong = TYPED().map((l) => (l.is_disbursement ? { ...l, unit_price: 260000 } : l));
    const saving = await quotations.updateDraft(c, { id: q.quotation_id, lines: wrong, actor }).catch((e) => e);
    expect(saving.code).toBe("PRICE_NOT_AT_COST");
    await expect(unsaved(q.quotation_id, { lines: wrong })).rejects.toMatchObject({ code: saving.code, status: saving.status, message: saving.message });
    expect(await state(q.quotation_id)).toEqual(before);
    expect(figuresOn(await unsaved(q.quotation_id))).toContain("425000");
  });

  test("a quotation that is out, or waits for its approver, is not redrawn from a worksheet", async () => {
    const q = await draft();
    await c.query("UPDATE quotation SET approval_state = 'PENDING' WHERE quotation_id = $1", [q.quotation_id]);
    await expect(unsaved(q.quotation_id)).rejects.toMatchObject({ status: expect.any(Number) });
    await c.query("UPDATE quotation SET approval_state = 'APPROVED', status = 'SENT' WHERE quotation_id = $1", [q.quotation_id]);
    await expect(unsaved(q.quotation_id)).rejects.toMatchObject({ code: "LOCKED" });
    await expect(unsaved("00000000-0000-4000-8000-000000000000")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
