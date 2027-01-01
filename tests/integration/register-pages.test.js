"use strict";

/**
 * Every register, against a REAL database holding more than one page of it
 * (owner, 30/12/2026).
 *
 * The screens asked for "the list" and got its first 50 rows, which is all the
 * API sends unasked, in the order they were SAVED: the 51st record could not be
 * reached, the tile above counted 50, a link to an older record opened on a
 * table that did not hold it, and an invoice dated last March and entered today
 * stood on top. For each register, 60 records later:
 *
 *   - a page holds 50, says how many there are, and the next holds the ten others;
 *   - the newest is on top by the date the PAPER carries, not the day it was saved;
 *   - the record a link points at comes first, whatever its age;
 *   - sorted the other way, all 60 are the other way round, not the 50 of a page;
 *   - each says the day a person last changed it, and the last changed is found
 *     on top when the reader asks for it;
 *   - the figures above it count all 60.
 *
 * The database is shared with every other suite, so nothing is assumed of what
 * it holds: the 60 are dated ahead of all of it, and counted on top of it.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise. Everything happens in one transaction that is rolled back.
 */

const LISTS = require("../helpers/register-lists");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

const N = 60;

/**
 * 1 is the newest paper, 60 the oldest. Where a paper has a date of its own,
 * its rows are SAVED the other way round, so the two orders cannot be mistaken
 * for each other.
 */
const PAPER = "CURRENT_DATE + 1000 - n";
const SAVED = `now() + interval '1000 days' - n * interval '1 hour'`;
const SAVED_BACKWARDS = `now() - (${N + 1} - n) * interval '1 hour'`;

/** [entity, client, supplier, place, vehicle, journal, period, bank, cash box]: what a seed calls $1 to $9. */
let party;

/** By the address its page asks; what that calls is in tests/helpers/register-lists.js. */
const REGISTERS = {
  "/final-invoices": {
    seed: `INSERT INTO invoice (entity_id, client_id, type, status, issued_on, total_ttc, created_at)
           SELECT $1, $2, 'FINAL', CASE WHEN n > 5 THEN 'POSTED_LOCKED' ELSE 'DRAFT' END, ${PAPER}, 1000, ${SAVED_BACKWARDS} FROM generate_series(1, ${N}) n RETURNING invoice_id AS id`,
    id: "invoice_id",
    // What was billed is what was posted: a draft is not billed yet.
    figures: { all: N, draft: 5, unpaid: N - 5, billed: (N - 5) * 1000 },
  },
  "/credit-notes": {
    seed: `INSERT INTO invoice (entity_id, client_id, type, status, issued_on, total_ttc, created_at)
           SELECT $1, $2, 'CREDIT_NOTE', 'DRAFT', ${PAPER}, 1000, ${SAVED_BACKWARDS} FROM generate_series(1, ${N}) n RETURNING invoice_id AS id`,
    id: "invoice_id",
    figures: { all: N, draft: N },
  },
  "/journal-entries": {
    seed: `INSERT INTO journal_entry (journal_id, entity_id, period_id, entry_no, entry_date, created_at)
           SELECT $6, $1, $7, n, ${PAPER}, ${SAVED_BACKWARDS} FROM generate_series(1, ${N}) n RETURNING entry_id AS id`,
    id: "entry_id",
    figures: { validated: 0 },
  },
  "/assets": {
    seed: `INSERT INTO asset (entity_id, label, acquisition_cost, useful_life_months, acquired_on, created_at)
           SELECT $1, 'Forklift ' || n, 1000, 60, ${PAPER}, ${SAVED_BACKWARDS} FROM generate_series(1, ${N}) n RETURNING asset_id AS id`,
    id: "asset_id",
    figures: { cost: N * 1000 },
  },
  "/tax/declarations": {
    seed: `INSERT INTO tax_declaration (entity_id, kind, period_code, created_at)
           SELECT $1, 'TVA', to_char(CURRENT_DATE + (1000 - n) * interval '1 month', 'YYYY-MM'), ${SAVED_BACKWARDS} FROM generate_series(1, ${N}) n RETURNING tax_declaration_id AS id`,
    id: "tax_declaration_id",
    linked: false,
  },
  "/supplier-invoices": {
    // Fifty-five in the books, each still owing 800 of its 1,000; a draft owes nothing yet.
    seed: `INSERT INTO supplier_invoice (entity_id, supplier_id, status, invoice_date, amount_ttc, amount_paid, created_at)
           SELECT $1, $3, CASE WHEN n > 5 THEN 'POSTED_LOCKED' ELSE 'DRAFT' END, ${PAPER}, 1000, CASE WHEN n > 5 THEN 200 ELSE 0 END, ${SAVED_BACKWARDS}
             FROM generate_series(1, ${N}) n RETURNING supplier_invoice_id AS id`,
    id: "supplier_invoice_id",
    figures: { unpaid: 55, owed: 55 * 800 },
    names: { supplier_name: "Register Supplier" },
  },
  "/purchase-orders": {
    seed: `INSERT INTO purchase_order (entity_id, supplier_id, status, total_ttc, created_at)
           SELECT $1, $3, CASE WHEN n > 5 THEN 'APPROVED_LOCKED' ELSE 'DRAFT' END, 1000, ${SAVED} FROM generate_series(1, ${N}) n RETURNING po_id AS id`,
    id: "po_id",
    figures: { approved_locked: 55, spend: N * 1000, unpriced: 0 },
    names: { supplier_name: "Register Supplier" },
  },
  "/purchase-requests": {
    seed: `INSERT INTO purchase_request (status, created_at)
           SELECT CASE WHEN n > 55 THEN 'APPROVED' ELSE 'DRAFT' END, ${SAVED} FROM generate_series(1, ${N}) n RETURNING pr_id AS id`,
    id: "pr_id",
    figures: { approved: 5 },
  },
  "/goods-received": {
    seed: `INSERT INTO goods_received_note (received_on, created_at)
           SELECT ${PAPER}, ${SAVED_BACKWARDS} FROM generate_series(1, ${N}) n RETURNING grn_id AS id`,
    id: "grn_id",
  },
  "/cash-requests": {
    seed: `INSERT INTO cash_request (created_at) SELECT ${SAVED} FROM generate_series(1, ${N}) n RETURNING cash_request_id AS id`,
    id: "cash_request_id",
  },
  "/regie": {
    seed: `INSERT INTO regie_advance (amount, issued_on, created_at)
           SELECT 1000, ${PAPER}, ${SAVED_BACKWARDS} FROM generate_series(1, ${N}) n RETURNING regie_advance_id AS id`,
    id: "regie_advance_id",
  },
  "/costings": {
    seed: `INSERT INTO costing (created_at) SELECT ${SAVED} FROM generate_series(1, ${N}) n RETURNING costing_id AS id`,
    id: "costing_id",
  },
  "/treasury-transfers": {
    // The date it was received, else sent, else planned for: the one it shows.
    seed: `INSERT INTO treasury_transfer (entity_id, source_account_id, target_account_id, amount, target_amount, planned_on, created_at)
           SELECT $1, $8, $9, 1000, 1000, ${PAPER}, ${SAVED_BACKWARDS} FROM generate_series(1, ${N}) n RETURNING treasury_transfer_id AS id`,
    id: "treasury_transfer_id",
    linked: false,
  },
  "/receivables": {
    seed: `INSERT INTO payment_receipt (client_id, method, amount, received_on, created_at)
           SELECT $2, 'BANK', 1000, ${PAPER}, ${SAVED_BACKWARDS} FROM generate_series(1, ${N}) n RETURNING receipt_id AS id`,
    id: "receipt_id",
    names: { client_name: "Register Client" },
  },
  "/extra-charge-simulations": {
    seed: `INSERT INTO extra_charge_simulation (created_at) SELECT ${SAVED} FROM generate_series(1, ${N}) n RETURNING extra_charge_simulation_id AS id`,
    id: "extra_charge_simulation_id",
  },
  "/inbound": {
    seed: `INSERT INTO grn_inbound (putaway_location, created_at) SELECT $4, ${SAVED} FROM generate_series(1, ${N}) n RETURNING grn_inbound_id AS id`,
    id: "grn_inbound_id",
    names: { zone: "REG", bin: "09" },
  },
  "/inventory": {
    seed: `INSERT INTO inventory_item (description, location_id, created_at) SELECT 'Pallet ' || n, $4, ${SAVED} FROM generate_series(1, ${N}) n RETURNING inventory_item_id AS id`,
    id: "inventory_item_id",
    names: { zone: "REG", bin: "09" },
  },
  "/cycle-counts": {
    seed: `INSERT INTO cycle_count (location_id, created_at) SELECT $4, ${SAVED} FROM generate_series(1, ${N}) n RETURNING cycle_count_id AS id`,
    id: "cycle_count_id",
    names: { zone: "REG", bin: "09" },
  },
  "/outbound": {
    seed: `INSERT INTO outbound_order (created_at) SELECT ${SAVED} FROM generate_series(1, ${N}) n RETURNING outbound_order_id AS id`,
    id: "outbound_order_id",
  },
  "/work-orders": {
    seed: `INSERT INTO work_order (kind, vehicle_id, opened_on, created_at)
           SELECT 'CORRECTIVE', $5, ${PAPER}, ${SAVED_BACKWARDS} FROM generate_series(1, ${N}) n RETURNING work_order_id AS id`,
    id: "work_order_id",
    names: { registration: "REG 001 CM" },
  },
  "/fuel": {
    seed: `INSERT INTO fuel_log (vehicle_id, odometer, litres, cost, created_at)
           SELECT $5, 10000 - n * 100, 40, 30000, ${SAVED} FROM generate_series(1, ${N}) n RETURNING fuel_log_id AS id`,
    // The screen adds up one vehicle's fills.
    asks: () => ({ vehicle_id: party[4] }),
    id: "fuel_log_id",
    figures: { litres: N * 40, cost: N * 30000, first_km: 10000 - N * 100, last_km: 9900 },
    names: { registration: "REG 001 CM" },
  },
  "/incidents": {
    seed: `INSERT INTO fleet_incident (vehicle_id, occurred_at, created_at)
           SELECT $5, ${PAPER}, ${SAVED_BACKWARDS} FROM generate_series(1, ${N}) n RETURNING fleet_incident_id AS id`,
    id: "fleet_incident_id",
    names: { registration: "REG 001 CM" },
  },
  "/dispatch": {
    seed: `INSERT INTO fleet_dispatch (vehicle_id, created_at, check_out_at) SELECT $5, ${SAVED}, ${SAVED} FROM generate_series(1, ${N}) n RETURNING fleet_dispatch_id AS id`,
    id: "fleet_dispatch_id",
    names: { registration: "REG 001 CM" },
  },
  "/drivers": {
    order: "the next to expire on top",
    seed: `INSERT INTO driver_license (license_class, expires_on, created_at)
           SELECT 'C', CURRENT_DATE - 10000 + n::int, ${SAVED_BACKWARDS} FROM generate_series(1, ${N}) n RETURNING driver_license_id AS id`,
    id: "driver_license_id",
  },
  // People and things are looked for by name, so theirs stays A to Z.
  "/vehicles": {
    order: "A to Z",
    seed: `INSERT INTO vehicle (registration, created_at) SELECT '000 ' || lpad(n::text, 3, '0'), ${SAVED_BACKWARDS} FROM generate_series(1, ${N}) n RETURNING vehicle_id AS id`,
    id: "vehicle_id",
  },
  "/users": {
    order: "A to Z",
    asks: () => ({ q: "Register Person" }),
    seed: `INSERT INTO app_user (email, full_name, password_hash, status, created_at)
           SELECT 'register' || n || '@example.test', 'Register Person ' || lpad(n::text, 3, '0'), 'x', CASE WHEN n <= 55 THEN 'ACTIVE' ELSE 'SUSPENDED' END, ${SAVED_BACKWARDS}
             FROM generate_series(1, ${N}) n RETURNING user_id AS id`,
    id: "user_id",
    linked: false,
  },
};

d("every register, past its first page (real Postgres)", () => {
  let pool;
  let c;
  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    // The books belong to nobody's side here: every row is read.
    await c.query("SELECT set_config('praxis.viewer', 'system', true)");
    const entity = await one(
      `INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ('CIREG', 'CI Registers', 'CM')
       ON CONFLICT (code) DO UPDATE SET legal_name = corporate_entity.legal_name RETURNING entity_id`,
    );
    const client = await one("INSERT INTO client_master (name, country_code) VALUES ('Register Client', 'CM') RETURNING client_id");
    const supplier = await one("INSERT INTO supplier_master (name, country_code) VALUES ('Register Supplier', 'CM') RETURNING supplier_id");
    const place = await one("INSERT INTO warehouse_location (zone, bin) VALUES ('REG', '09') RETURNING location_id");
    const vehicle = await one("INSERT INTO vehicle (registration) VALUES ('REG 001 CM') RETURNING vehicle_id");
    const journal = await one("INSERT INTO journal (code, name, entity_id) VALUES ('REGT', 'Registers', $1) RETURNING journal_id", [entity.entity_id]);
    const period = await one(
      `INSERT INTO accounting_period (entity_id, code, starts_on, ends_on) VALUES ($1, 'REGT', CURRENT_DATE, CURRENT_DATE + 1000) RETURNING period_id`, [entity.entity_id]);
    const account = (kind, coa) => one(
      "INSERT INTO treasury_account (entity_id, kind, label, coa_code) VALUES ($1, $2, 'Registers ' || $2, $3) RETURNING treasury_account_id", [entity.entity_id, kind, coa]);
    party = [entity.entity_id, client.client_id, supplier.supplier_id, place.location_id, vehicle.vehicle_id, journal.journal_id, period.period_id,
      (await account("BANK", "521")).treasury_account_id, (await account("CASH", "571")).treasury_account_id];
  }, 60000);
  afterAll(async () => {
    if (c) { await c.query("ROLLBACK"); c.release(); }
    if (pool) await pool.end();
  });

  /** Only the parameters the statement names, renumbered: Postgres refuses one it cannot type. */
  const seeded = async (sql) => {
    const used = [...new Set([...sql.matchAll(/\$(\d)/g)].map((m) => Number(m[1])))].sort();
    const text = used.reduce((s, n, i) => s.replaceAll(`$${n}`, `$#${i + 1}`), sql).replaceAll("$#", "$");
    return (await c.query(text, used.map((n) => party[n - 1]))).rows.map((r) => r.id);
  };
  /** The page as its screen reads it, whichever of the two shapes the service answers. */
  const asked = async (r, q = {}) => {
    const out = await LISTS[r.address].list(c, { ...(r.asks ? r.asks() : {}), ...q });
    return Array.isArray(out)
      ? { rows: out, total: out._total, figures: out._figures }
      : { rows: out.rows, total: out.total, figures: out.figures };
  };

  /** Which of `ids` come in what order when every page is read. */
  const through = async (r, ids, sort) => {
    const found = [];
    for (let offset = 0, total = 1; offset < total; offset += 200) {
      const page = await asked(r, { sort, limit: 200, offset });
      total = page.total;
      found.push(...page.rows.map((x) => x[r.id]).filter((id) => ids.includes(id)));
    }
    return found;
  };

  describe.each(Object.entries(REGISTERS))("%s", (address, entry) => {
    const r = { ...entry, address };
    let ids; // in the order the register shows them
    let before; // what it held already
    beforeAll(async () => {
      await c.query("SAVEPOINT one_register");
      before = await asked(r);
      ids = await seeded(r.seed);
    });
    afterAll(() => c.query("ROLLBACK TO SAVEPOINT one_register"));

    test(`a page of 50 that says how many there are, ${r.order || "the newest paper on top"}, then the other ten`, async () => {
      const first = await asked(r);
      expect(first.total).toBe(before.total + N);
      expect(first.rows.map((x) => x[r.id])).toEqual(ids.slice(0, 50));
      const second = await asked(r, { limit: 50, offset: 50 });
      expect(second.total).toBe(before.total + N);
      expect(second.rows.slice(0, N - 50).map((x) => x[r.id])).toEqual(ids.slice(50));
    });

    if (r.linked !== false) {
      test("the record a link points at comes first, and pushes nothing else out of order", async () => {
        const oldest = ids[N - 1];
        const { rows } = await asked(r, { focus: oldest });
        expect(rows.map((x) => x[r.id])).toEqual([oldest, ...ids.slice(0, 49)]);
        expect((await asked(r, { focus: "not-an-id" })).rows.map((x) => x[r.id])).toEqual(ids.slice(0, 50));
      });
    }

    if (r.figures) {
      test("the figures above it count every one, whichever page is open", async () => {
        const added = Object.fromEntries(Object.entries(r.figures).map(([name, n]) => [name, before.figures[name] + n]));
        for (const offset of [0, 50]) expect((await asked(r, { offset })).figures).toMatchObject(added);
      });
    }

    if (r.names) {
      test("each row says who or where it is, so the screen looks nothing up", async () => {
        for (const row of (await asked(r)).rows) expect(row).toMatchObject(r.names);
      });
    }

    test("sorted the other way by what it opens by, all of it turns round, not the page", async () => {
      const { sorts: [opensBy] } = LISTS[address];
      // Newest first, or A to Z and the next to expire.
      const [asItOpens, turned] = r.order ? [opensBy, `-${opensBy}`] : [`-${opensBy}`, opensBy];
      expect(await through(r, ids, asItOpens)).toEqual(ids);
      expect(await through(r, ids, turned)).toEqual([...ids].reverse());
    });

    test("the last one somebody changed is on top when asked for, and says which day", async () => {
      const [older, last] = [ids[N - 1], ids[N - 2]];
      const { kind } = LISTS[address];
      for (const [id, inDays] of [[older, 2000], [last, 1500], [last, 2001]]) {
        await c.query("INSERT INTO record_change (entity_ref, changed_at) VALUES ($1, now() + $2 * interval '1 day')", [`${kind}:${id}`, inDays]);
      }
      const { rows } = await asked(r, { sort: "-changed_at" });
      expect(rows.slice(0, 2).map((x) => x[r.id])).toEqual([last, older]);
      const ahead = async (n) => (await one("SELECT now() + $1 * interval '1 day' AS t", [n])).t.toISOString();
      expect(rows.slice(0, 2).map((x) => new Date(x.changed_at).toISOString())).toEqual([await ahead(2001), await ahead(2000)]);
      // One nobody has touched since says the day it was entered.
      const { rows: [untouched] } = await asked(r, { focus: ids[0] });
      if (r.linked !== false) expect(untouched.changed_at).toBeTruthy();
    });
  });

  test("the Users screen counts everybody the search finds, whichever total is pressed, and a colleague picker is told nothing of it", async () => {
    await c.query("SAVEPOINT people");
    const { listUsers } = require("../../src/modules/security/app_user/app_user.service");
    await seeded(REGISTERS["/users"].seed);
    const nobody = (await one("SELECT COUNT(*)::int AS n FROM app_user WHERE archived_at IS NULL")).n - N;
    await c.query("UPDATE app_user SET status = 'LOCKED', is_2fa_enabled = true WHERE email = 'register1@example.test'");
    await c.query("UPDATE app_user SET archived_at = now() WHERE email = 'register60@example.test'");
    const figures = { all: N - 1, active: 54, suspended: N - 56, locked: 1, with_2fa: 1, new_email: 0, archived: 1 };
    const register = async (q) => listUsers(c, { register: "1", q: "register person", ...q });
    for (const [filter, n] of [[{}, N - 1], [{ status: "SUSPENDED" }, N - 56], [{ status: "LOCKED" }, 1], [{ with_2fa: "1" }, 1], [{ new_email: "1" }, 0], [{ archived: "1" }, 1]]) {
      const page = await register(filter);
      expect([filter, page._total ?? page.length]).toEqual([filter, n]);
      expect(page._figures).toEqual(figures);
    }
    expect((await listUsers(c, { register: "1" }))._figures).toMatchObject({ all: nobody + N - 1 });
    expect(await listUsers(c, { q: "register person" })).toMatchObject({ _total: N - 1, _figures: undefined });
    await c.query("ROLLBACK TO SAVEPOINT people");
  });
});
