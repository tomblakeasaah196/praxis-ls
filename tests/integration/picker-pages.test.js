"use strict";

/**
 * Every search field of a form, and every list with Load More, past the first
 * page of what it holds, against a REAL database (owner, 30/12/2026).
 *
 * The fields asked for "the clients" and got the first 50, which is all the API
 * sends unasked: with more than 50, the others could not be chosen on a receipt
 * or a purchase order. A field now shows 50, brings 50 more each time Load More
 * is pressed, and finds any of them as its name is typed. It asks each page with
 * one row more than it shows, which says whether there are others
 * (`client/src/lib/use-more-pages.ts`).
 *
 * So each address below is asked as its field asks it, through its own route:
 * the rules of the query, the rights, and the controller that hands the page on.
 * With 60 records of one word:
 *
 *   - the first page is 51, the next holds the ten others, and between them each
 *     of the 60 comes once, in the same order;
 *   - the last of them is found by typing its name;
 *   - with nothing typed the first page is full, so Load More stands there.
 *
 * `client/src/test/every-list-has-a-next-page.test.ts` holds the other half: that
 * no form offers the first page of a register and nothing else.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise. Everything happens in one transaction that is rolled back.
 */

require("../../src/shared/http/async-safe");
const express = require("express");
const request = require("supertest");
const { nested } = require("../helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

jest.mock("../../src/middleware/auth", () => ({
  ...jest.requireActual("../../src/middleware/auth"),
  authMiddleware: (_req, _res, next) => next(),
}));

const N = 60;
const SHOWN = 50;
const WORD = "Zanzibar";
/** "Zanzibar 001" … "Zanzibar 060": what each record is called. */
const NAME = `'${WORD} ' || lpad(n::text, 3, '0')`;
const LAST = `${WORD} ${String(N).padStart(3, "0")}`;
const SIXTY = `generate_series(1, ${N}) n`;

/**
 * What every field can offer, sixty of each. In this order: a purchase order is
 * for one of the suppliers, and an invoice for one of the clients.
 */
const SEEDS = [
  `INSERT INTO role (code, name) VALUES ('ZANZIBAR', 'Zanzibar') ON CONFLICT DO NOTHING`,
  `INSERT INTO permission (role_id, module_key, can_read) SELECT role_id, 'MOD-29', true FROM role WHERE code = 'ZANZIBAR'`,
  `INSERT INTO employee (full_name, is_active) SELECT ${NAME}, true FROM ${SIXTY}`,
  `INSERT INTO app_user (email, full_name, password_hash, status, employee_id)
   SELECT 'zanzibar' || row_number() OVER (ORDER BY full_name) || '@example.test', full_name, 'x', 'ACTIVE', employee_id FROM employee WHERE full_name LIKE '${WORD} %'`,
  `INSERT INTO user_role (user_id, role_id) SELECT u.user_id, r.role_id FROM app_user u, role r WHERE u.full_name LIKE '${WORD} %' AND r.code = 'ZANZIBAR'`,
  `INSERT INTO client_master (name, country_code) SELECT ${NAME}, 'CM' FROM ${SIXTY}`,
  `INSERT INTO supplier_master (name, country_code, registration_status, verification_status, avl_status)
   SELECT ${NAME}, 'CM', 'ACTIVE', 'VERIFIED', 'APPROVED' FROM ${SIXTY}`,
  `INSERT INTO corporate_entity (code, legal_name, country_code, registration_status) SELECT 'ZZ' || n, ${NAME}, 'CM', 'ACTIVE' FROM ${SIXTY}`,
  `INSERT INTO vehicle (registration) SELECT ${NAME} FROM ${SIXTY}`,
  `INSERT INTO warehouse_location (zone) SELECT ${NAME} FROM ${SIXTY}`,
  `INSERT INTO inventory_item (description) SELECT ${NAME} FROM ${SIXTY}`,
  `INSERT INTO sop_document (title) SELECT ${NAME} FROM ${SIXTY}`,
  `INSERT INTO purchase_request (status, justification) SELECT 'APPROVED', ${NAME} FROM ${SIXTY}`,
  `INSERT INTO purchase_order (entity_id, supplier_id, status)
   SELECT (SELECT entity_id FROM corporate_entity WHERE code = 'ZZ1'), supplier_id, 'APPROVED_LOCKED' FROM supplier_master WHERE name LIKE '${WORD} %'`,
  `INSERT INTO invoice (entity_id, client_id, type, status, issued_on, total_ttc)
   SELECT (SELECT entity_id FROM corporate_entity WHERE code = 'ZZ1'), client_id, 'FINAL', 'POSTED_LOCKED', CURRENT_DATE, 1000 FROM client_master WHERE name LIKE '${WORD} %'`,
  `INSERT INTO lead (company_name) SELECT ${NAME} FROM ${SIXTY}`,
  `INSERT INTO quotation (client_id, status) SELECT client_id, 'DRAFT' FROM client_master WHERE name LIKE '${WORD} %'`,
  `INSERT INTO dossier (ref, client_id, status) SELECT 'ZZF-' || right(name, 3), client_id, 'OPEN' FROM client_master WHERE name LIKE '${WORD} %'`,
  `INSERT INTO costing (dossier_id, doc_number) SELECT dossier_id, 'ZZC-' || ref FROM dossier WHERE ref LIKE 'ZZF-%'`,
  `INSERT INTO dictionary_item (code, label_fr, label_en, category, direction) SELECT 'ZZ-' || n, ${NAME}, ${NAME}, 'service', 'REVENUE' FROM ${SIXTY}`,
  `INSERT INTO rate_provider (kind, code, name) SELECT 'SHIPPING_LINE', 'ZZ' || n, ${NAME} FROM ${SIXTY}`,
  `INSERT INTO chart_of_accounts (code, label_fr, class, normal_balance, is_postable) SELECT '6099' || lpad(n::text, 3, '0'), ${NAME}, 6, 'D', true FROM ${SIXTY}`,
];

/** The address a field asks, and what each row is known by there. `finds`: what is typed, where it is not the word. */
const FIELDS = {
  "/clients": { id: "client_id" },
  "/clients/account-manager-candidates?active=true": { id: "employee_id" },
  "/suppliers": { id: "supplier_id" },
  "/suppliers?usable=1": { id: "supplier_id" },
  "/entities": { id: "entity_id" },
  "/entities?registration_status=ACTIVE": { id: "entity_id" },
  "/users": { id: "user_id" },
  "/workspace/tasks/assignees": { id: "user_id" },
  "/operations/in-charge-candidates": { id: "user_id" },
  "/employees": { id: "employee_id" },
  "/employees?active=true": { id: "employee_id" },
  "/employees?active=true&has_account=true": { id: "employee_id" },
  "/vehicles": { id: "vehicle_id" },
  "/locations": { id: "location_id" },
  "/inventory": { id: "inventory_item_id" },
  "/sops": { id: "sop_document_id" },
  "/purchase-orders?to_receive=1": { id: "po_id" },
  "/purchase-orders/requests": { id: "pr_id" },
  "/supplier-invoices/orders": { id: "po_id" },
  "/final-invoices?posted=1": { id: "invoice_id" },
  "/leads?view=open": { id: "lead_id" },
  "/quotations?status=DRAFT": { id: "quotation_id" },
  "/costings": { id: "costing_id", word: "ZZC-", last: "ZZC-ZZF-060" },
  "/operations": { id: "dossier_id" },
  "/operations?open=true": { id: "dossier_id" },
  "/financial-dictionary?billed=true": { id: "dictionary_item_id" },
  "/rate-providers?active=true&kind=SHIPPING_LINE,FERRY": { id: "rate_provider_id" },
  "/chart-of-accounts?purpose=rule": { id: "code" },
  "/chart-of-accounts?purpose=rule&class=6": { id: "code" },
  "/ai/options?ref=list_clients": { id: "value" },
};

d("every search field, past its first page (real Postgres)", () => {
  let pool;
  let c;
  let app;

  beforeAll(async () => {
    const { Pool } = require("pg");
    const { discover } = require("../../src/shared/http/module-loader");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    await c.query("SELECT set_config('praxis.viewer', 'system', true)");
    for (const sql of SEEDS) await c.query(sql);
    await require("../../src/services/ai/action-registrar").syncCatalogue(c);

    /** One question at a time: one that fails takes nothing else down with it, and none of them is kept. */
    const inside = nested(c);
    const db = async (fn) => {
      await c.query("SAVEPOINT asked");
      try {
        return await fn(inside);
      } finally {
        await c.query("ROLLBACK TO SAVEPOINT asked");
      }
    };
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      Object.assign(req, {
        user: { user_id: "00000000-0000-4000-8000-000000000000", role_ids: [], is_ceo: true },
        tenant: { slug: "acme", db_name: "tenant_acme" }, env: "live", tenantDb: db, identityDb: db,
      });
      next();
    });
    for (const m of discover()) {
      const { basePath, router } = require(m.routesFile);
      if (router) app.use(basePath || "/", router);
    }
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: { code: err.code, message: err.message, details: err.details } }));
  }, 120000);

  afterAll(async () => {
    if (c) { await c.query("ROLLBACK"); c.release(); }
    if (pool) await pool.end();
  });

  /** One page as `useMorePages` asks it. */
  const page = async (path, { q = "", offset = 0 } = {}) => {
    const word = q ? `q=${encodeURIComponent(q)}&` : "";
    const res = await request(app).get(`${path}${path.includes("?") ? "&" : "?"}${word}limit=${SHOWN + 1}${offset ? `&offset=${offset}` : ""}`);
    if (res.status !== 200) throw new Error(`${path} answered ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body.data;
  };

  describe.each(Object.entries(FIELDS))("%s", (path, { id, word = WORD.toLowerCase(), last = LAST }) => {
    const known = (rows) => rows.map((r) => r[id]);

    test("Load More brings the ten others, and between them each of the sixty comes once", async () => {
      const first = known(await page(path, { q: word }));
      expect(first).toHaveLength(SHOWN + 1);
      const next = known(await page(path, { q: word, offset: SHOWN }));
      expect(next).toHaveLength(N - SHOWN);
      // The row that said "there are others" is the one the next page starts with.
      expect(next[0]).toBe(first[SHOWN]);
      expect(new Set([...first, ...next]).size).toBe(N);
      expect(known(await page(path, { q: word, offset: N }))).toEqual([]);
    });

    test("any of them is found as its name is typed", async () => {
      const found = await page(path, { q: last });
      expect(found).toHaveLength(1);
      expect(found[0][id]).toBeTruthy();
    });

    test("with nothing typed, the first page is full and says there are others", async () => {
      expect((await page(path)).length).toBeGreaterThan(SHOWN);
    });
  });

  test("a supplier an order may not be given to is not offered, whatever page it is on", async () => {
    await c.query("SAVEPOINT refused");
    await c.query(`UPDATE supplier_master SET avl_status = 'SUSPENDED' WHERE name = '${LAST}'`);
    expect(await page("/suppliers?usable=1", { q: LAST })).toEqual([]);
    expect(await page("/suppliers", { q: LAST })).toHaveLength(1);
    await c.query("ROLLBACK TO SAVEPOINT refused");
  });

  /*
   * The lists of a page that bring fifty more: one vehicle's histories, one
   * person's leave and purchase requests, the cost of every file. All the rows
   * are saved in one go, so nothing but the list's own order keeps a row from
   * coming twice, or never.
   */
  describe("a list with Load More", () => {
    const one = async (sql) => (await c.query(sql)).rows[0].id;
    const ME = "00000000-0000-4000-8000-000000000000";
    let vehicle, employee;

    beforeAll(async () => {
      await c.query("SAVEPOINT lists");
      vehicle = await one(`SELECT vehicle_id AS id FROM vehicle WHERE registration = '${LAST}'`);
      employee = await one(`SELECT employee_id AS id FROM employee WHERE full_name = '${LAST}'`);
      await c.query(`INSERT INTO app_user (user_id, email, full_name, password_hash, status) VALUES ('${ME}', 'zanzibar-me@example.test', 'Somebody', 'x', 'ACTIVE') ON CONFLICT DO NOTHING`);
      for (const sql of [
        `INSERT INTO fuel_log (vehicle_id, litres, cost) SELECT '${vehicle}', n, 1000 FROM ${SIXTY}`,
        `INSERT INTO work_order (vehicle_id, kind) SELECT '${vehicle}', 'CORRECTIVE' FROM ${SIXTY}`,
        `INSERT INTO fleet_dispatch (vehicle_id) SELECT '${vehicle}' FROM ${SIXTY}`,
        `INSERT INTO vehicle_compliance (vehicle_id, kind) SELECT '${vehicle}', 'INSURANCE' FROM ${SIXTY}`,
        `INSERT INTO fleet_incident (vehicle_id) SELECT '${vehicle}' FROM ${SIXTY}`,
        `INSERT INTO leave_request (employee_id, starts_on, ends_on) SELECT '${employee}', CURRENT_DATE, CURRENT_DATE FROM ${SIXTY}`,
        `INSERT INTO purchase_request (requested_by, justification) SELECT '${ME}', ${NAME} FROM ${SIXTY}`,
        `INSERT INTO cost_entry (dossier_id, amount) SELECT dossier_id, 100 FROM dossier WHERE ref LIKE 'ZZF-%'`,
      ]) await c.query(sql);
    });
    afterAll(() => c.query("ROLLBACK TO SAVEPOINT lists"));

    test.each([
      ["a vehicle's fuel", () => `/fuel?vehicle_id=${vehicle}`, "fuel_log_id"],
      ["a vehicle's work orders", () => `/work-orders?vehicle_id=${vehicle}`, "work_order_id"],
      ["a vehicle's dispatches", () => `/dispatch?vehicle_id=${vehicle}`, "fleet_dispatch_id"],
      ["a vehicle's compliance", () => `/vehicle-compliance?vehicle_id=${vehicle}`, "compliance_id"],
      ["a vehicle's incidents", () => `/incidents?vehicle_id=${vehicle}`, "fleet_incident_id"],
      ["a person's leave", () => `/leave?employee_id=${employee}`, "leave_request_id"],
      ["one's own purchase requests", () => "/purchase-requests/mine", "pr_id"],
      ["the cost of every file", () => "/cost-tracking/portfolio", "dossier_id"],
    ])("%s, to its last row", async (_name, path, id) => {
      const known = (rows) => rows.map((r) => r[id]);
      const first = known(await page(path()));
      expect(first).toHaveLength(SHOWN + 1);
      const next = known(await page(path(), { offset: SHOWN }));
      expect(next[0]).toBe(first[SHOWN]);
      expect(next.every(Boolean)).toBe(true);
      expect(new Set([...first, ...next]).size).toBe(SHOWN + next.length);
      expect(next.length).toBeGreaterThanOrEqual(N - SHOWN);
    });

    test("the totals over the cost sheet, and its master ledger, count every file and not the newest 200", async () => {
      const get = async (path) => (await request(app).get(path)).body.data;
      const before = await get("/cost-tracking/kpis");
      const ledger = (await get("/cost-tracking/matrix")).rows.length;
      expect(ledger).toBe(before.files_tracked);
      const MANY = 210;
      await c.query("SAVEPOINT many");
      await c.query(`INSERT INTO dossier (ref, status) SELECT 'ZZG-' || n, 'OPEN' FROM generate_series(1, ${MANY}) n`);
      await c.query("INSERT INTO cost_entry (dossier_id, amount) SELECT dossier_id, 100 FROM dossier WHERE ref LIKE 'ZZG-%'");
      const after = await get("/cost-tracking/kpis");
      expect(after.files_tracked).toBe(before.files_tracked + MANY);
      expect(after.total_actual).toBe(before.total_actual + MANY * 100);
      const { rows } = await get("/cost-tracking/matrix");
      expect(rows).toHaveLength(after.files_tracked);
      expect(rows.filter((r) => String(r.ref).startsWith("ZZG-") && r.total_spend === 100)).toHaveLength(MANY);
      // The assistant still reads a page of it, not a thousand files.
      const { matrix } = require("../../src/modules/costing/cost_tracking/cost_tracking.service");
      expect((await matrix(c, {})).rows).toHaveLength(SHOWN);
      await c.query("ROLLBACK TO SAVEPOINT many");
    });
  });

  /*
   * A form opened on a saved record says the name of what it points to. It used
   * to look that name up in its own first 50, and showed the record's number or
   * nothing for the 51st.
   */
  describe("a record names what it points to, so a form looks nothing up", () => {
    const get = async (path) => {
      const res = await request(app).get(path);
      if (res.status !== 200) throw new Error(`${path} answered ${res.status}: ${JSON.stringify(res.body)}`);
      return res.body.data;
    };
    const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];
    /** The last of the sixty, which no first page holds. */
    const the = async (table, id, name) => (await one(`SELECT ${id} AS id FROM ${table} WHERE ${name} = '${LAST}'`)).id;

    beforeEach(() => c.query("SAVEPOINT named"));
    afterEach(() => c.query("ROLLBACK TO SAVEPOINT named"));

    test("an invoice its client, and a bill its supplier", async () => {
      const invoice = await one("SELECT invoice_id AS id FROM invoice WHERE client_id = $1", [await the("client_master", "client_id", "name")]);
      expect(await get(`/final-invoices/${invoice.id}`)).toMatchObject({ client_name: LAST });
      const bill = await one("INSERT INTO supplier_invoice (supplier_id) VALUES ($1) RETURNING supplier_invoice_id AS id", [await the("supplier_master", "supplier_id", "name")]);
      expect(await get(`/supplier-invoices/${bill.id}`)).toMatchObject({ supplier_name: LAST });
    });

    test("a delivery note's line and a picking line the goods they take", async () => {
      const item = await the("inventory_item", "inventory_item_id", "description");
      const note = await one("INSERT INTO delivery_note (dossier_id) SELECT dossier_id FROM dossier WHERE ref = 'ZZF-060' RETURNING delivery_note_id AS id");
      await c.query("INSERT INTO delivery_note_line (delivery_note_id, label, inventory_item_id) VALUES ($1, 'Twelve drums', $2), ($1, 'A letter', NULL)", [note.id, item]);
      const { lines } = await get(`/delivery-notes/${note.id}`);
      expect(lines.map((l) => [l.label, l.stock_item_name]).sort()).toEqual([["A letter", null], ["Twelve drums", LAST]]);
      const order = await one("INSERT INTO outbound_order DEFAULT VALUES RETURNING outbound_order_id AS id");
      await c.query("INSERT INTO outbound_line (outbound_order_id, inventory_item_id, qty) VALUES ($1, $2, 3)", [order.id, item]);
      expect(await get(`/outbound/${order.id}/lines`)).toMatchObject([{ item_name: LAST, item_sku: null }]);
    });

    test("equipment who has it", async () => {
      await c.query("INSERT INTO wms_equipment (label, assigned_to) VALUES ('Zanzibar forklift', $1)", [await the("app_user", "user_id", "full_name")]);
      const [forklift] = (await get("/equipment?limit=200")).filter((e) => e.label === "Zanzibar forklift");
      expect(forklift).toMatchObject({ assigned_to_name: LAST });
    });

    test("a stock line where it lies once it is moved, and its journal both places, fifty at a time", async () => {
      const item = await the("inventory_item", "inventory_item_id", "description");
      const [from, to] = [await the("warehouse_location", "location_id", "zone"), (await one("SELECT location_id AS id FROM warehouse_location WHERE zone = 'Zanzibar 059'")).id];
      await c.query("UPDATE inventory_item SET location_id = $2, qty_on_hand = 10 WHERE inventory_item_id = $1", [item, from]);
      const moved = await request(app).post(`/inventory/${item}/move`).send({ movement_kind: "PUTAWAY", qty: 0, to_location: to });
      expect(moved.body.data).toMatchObject({ location_id: to, zone: "Zanzibar 059" });
      await c.query(
        `INSERT INTO stock_movement (inventory_item_id, movement_kind, qty, from_location, to_location, moved_at)
         SELECT $1, 'PUTAWAY', n, $2, $3, now() - n * interval '1 minute' FROM ${SIXTY}`, [item, from, to]);
      const first = await page(`/inventory/${item}/movements`);
      expect(first).toHaveLength(SHOWN + 1);
      expect(first[0]).toMatchObject({ qty: "1.0000", from_zone: LAST, to_zone: "Zanzibar 059" });
      const next = await page(`/inventory/${item}/movements`, { offset: SHOWN });
      expect(new Set([...first, ...next].map((m) => m.stock_movement_id)).size).toBe(N);
    });
  });

  /**
   * Three of the assistant's lists are of one record (a vacancy's applicants, a
   * tax place's codes, an order's lines) and answer nothing without it.
   */
  const OF_ONE_RECORD = new Set(["list_applicants", "list_tax_codes", "list_outbound_lines"]);

  test("the lists the assistant's forms choose from can each be asked for the next page", async () => {
    const { loadManifests, buildCatalogue } = require("../../src/services/ai/action-registrar");
    const { buildFieldMeta } = require("../../src/services/ai/action-fields");
    const catalogue = buildCatalogue(loadManifests());
    const reads = new Set(catalogue.filter((a) => !a.is_write && a.ai_enabled).map((a) => a.action_key));
    const refs = new Set();
    const look = (meta) => {
      for (const m of Object.values(meta || {})) {
        if (m && m.ref && !OF_ONE_RECORD.has(m.ref)) refs.add(m.ref);
        if (m && typeof m === "object") for (const inner of [m.fields, m.item && m.item.fields]) if (inner) look(inner);
      }
    };
    for (const a of catalogue) if (a.is_write) look(buildFieldMeta(a.payload_schema, reads));
    expect(refs.size).toBeGreaterThan(20);

    const wrong = [];
    for (const ref of refs) {
      try {
        const first = await page(`/ai/options?ref=${ref}`);
        if (first.length > SHOWN + 1) wrong.push(`${ref} answers ${first.length} rows`);
        if (first.length <= SHOWN) continue;
        const next = await page(`/ai/options?ref=${ref}`, { offset: SHOWN });
        if (!next.length || next[0].value !== first[SHOWN].value) wrong.push(`${ref}: the next page does not go on from the first`);
      } catch (e) {
        wrong.push(e.message);
      }
    }
    expect(wrong).toEqual([]);
  }, 60000);
});
