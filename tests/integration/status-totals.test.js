"use strict";

/**
 * The totals above a list that filter it when they are pressed, on a real
 * database (owner, 31/12/2026: search, clickable totals, newest first, page by
 * page, on every list).
 *
 *   - pressing one keeps only its records, and leaves the others countable;
 *   - what is typed in the search narrows the totals with the list;
 *   - what a total says is what its list then holds.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise. Everything happens in one transaction that is rolled back.
 */

const d = process.env.DATABASE_URL ? describe : describe.skip;
const at = (p) => require(`../../src/modules/${p}`);
const MARK = "ZZTOTALS";

/** A service whose rows carry their total and their figures beside them. */
const listed = (service) => async (c, q) => {
  const rows = await at(service).list(c, q);
  return { rows, total: rows._total, figures: rows._figures };
};

/** seed: the statements; by: the filter its page sends; totals: what the seed makes under the mark; rows: how many rows hold them, when one row can hold several. */
const LISTS = {
  "contracts, every term of an engagement counted": {
    seed: async (c) => {
      const { rows: [who] } = await c.query(`INSERT INTO employee (full_name) VALUES ('${MARK} Person') RETURNING employee_id`);
      const add = (kind, status, on) => c.query(
        "INSERT INTO hr_contract (employee_id, kind, status, effective_on) VALUES ($1, $2, $3, $4)", [who.employee_id, kind, status, on]);
      // One engagement renewed: signed until today, its renewal still a draft.
      await add("EMPLOYMENT", "SIGNED", "2025-01-01");
      await add("EMPLOYMENT", "DRAFT", "2027-01-01");
      await add("INTERNSHIP", "ENDED", "2024-01-01");
    },
    page: (c, q) => at("hr/hr_contract/hr_contract.service").listPage(c, q),
    by: "status",
    // The renewed engagement is ONE row, its draft first and its signed term
    // folded behind it; a total counts both, and pressed shows that very contract.
    totals: { all: 3, draft: 1, issued: 0, signed: 1, ended: 1 },
    rows: 2,
    held: { DRAFT: 1, ENDED: 1, SIGNED: 1, ISSUED: 0 },
  },
  "leave requests": {
    seed: async (c) => {
      const { rows: [who] } = await c.query(`INSERT INTO employee (full_name) VALUES ('${MARK} Person') RETURNING employee_id`);
      await c.query(
        `INSERT INTO leave_request (employee_id, kind, status, starts_on, ends_on) VALUES
           ($1, 'leave', 'REQUESTED', '2027-02-01', '2027-02-02'), ($1, 'leave', 'REJECTED', '2027-03-01', '2027-03-02'),
           ($1, 'mission', 'REQUESTED', '2027-04-01', '2027-04-02'), ($1, 'salary_advance', 'REQUESTED', '2027-04-01', NULL)`, [who.employee_id]);
    },
    page: (c, q) => listed("hr/leave_allowance/leave_allowance.service")(c, { exclude_kind: "salary_advance", ...q }),
    by: "status",
    totals: { all: 3, requested: 2, approved: 0, rejected: 1, cancelled: 0 },
    held: { REQUESTED: 2, REJECTED: 1, APPROVED: 0 },
  },
  "payroll deductions, by state and by what is still missing": {
    seed: async (c) => {
      const { rows: [who] } = await c.query(`INSERT INTO employee (full_name) VALUES ('${MARK} Person') RETURNING employee_id`);
      const add = (kind, status, basis, outside) => c.query(
        `INSERT INTO salary_advance (employee_id, kind, amount, instalments, instalment_amount, first_period_code, status, legal_basis, paid_outside)
         VALUES ($1, $2, 1000, 1, 1000, '2027-01', $3, $4, $5)`, [who.employee_id, kind, status, basis, outside]);
      await add("ADVANCE", "ACTIVE", "ASSIGNMENT", false); // signed, and nobody has paid it out
      await add("LOAN", "SUSPENDED", "NONE", true); // paid, on hold, nothing signed
      await add("DAMAGE", "ACTIVE", "NONE", false); // money owed: nothing to pay out
      await add("ACOMPTE", "WRITTEN_OFF", "NONE", false);
    },
    page: (c, q) => at("hr/payroll/salary_advance.service").listPage(c, q),
    by: "show",
    totals: { all: 4, active: 2, on_hold: 1, not_paid_out: 1, unbacked: 2, settled: 0, cancelled: 1 },
    held: { not_paid_out: 1, unbacked: 2, on_hold: 1, settled: 0 },
  },
  "training sessions": {
    seed: (c) => c.query(
      `INSERT INTO training (title, status, starts_at) VALUES
         ('${MARK} one', 'SCHEDULED', now() + interval '2 days'), ('${MARK} two', 'SCHEDULED', now() + interval '3 days'),
         ('${MARK} three', 'DONE', now() - interval '3 days')`),
    page: listed("hr/training/training.service"),
    by: "status",
    totals: { all: 3, scheduled: 2, live: 0, done: 1, cancelled: 0 },
    held: { SCHEDULED: 2, DONE: 1, LIVE: 0 },
  },
  "procedures, by where each stands": {
    // The second version replaces the first, which is archived: one procedure, one row.
    seed: async (c) => {
      const add = (title, active, body, versionOf, no) => c.query(
        `INSERT INTO sop_document (title, is_active, body_md, version_of, version_no)
         VALUES ($1, $2, $3, $4, $5) RETURNING sop_document_id`, [title, active, body, versionOf, no]).then((r) => r.rows[0].sop_document_id);
      const first = await add(`${MARK} one`, false, "Text", null, 1);
      await add(`${MARK} one`, true, "Text", first, 2);
      await add(`${MARK} two`, true, " ", null, 1);
      await add(`${MARK} three`, false, "Text", null, 1);
    },
    page: listed("hr/sop_onboarding/sop_onboarding.service"),
    by: "state",
    totals: { all: 3, active: 2, archived: 1, unwritten: 1 },
    held: { ACTIVE: 2, ARCHIVED: 1, UNWRITTEN: 1 },
  },
  "appraisal ratings, by their reward": {
    seed: async (c) => {
      const { rows: [who] } = await c.query(`INSERT INTO employee (full_name) VALUES ('${MARK} Person') RETURNING employee_id`);
      const rate = (rating) => c.query(
        "INSERT INTO appraisal (employee_id, period_code, rating) VALUES ($1, 'ZZ-2027', $2) RETURNING appraisal_id", [who.employee_id, rating]).then((r) => r.rows[0].appraisal_id);
      const reward = (id, status) => c.query(
        "INSERT INTO employee_earning (employee_id, period_code, amount, source_ref, status) VALUES ($1, '2027-01', 1000, $2, $3)",
        [who.employee_id, `appraisal:${id}`, status]);
      await rate(2);
      await reward(await rate(4), "PENDING");
      await reward(await rate(5), "APPLIED");
      await reward(await rate(3), "CANCELLED");
    },
    page: async (c, q) => {
      const rows = await at("hr/appraisal/appraisal.service").listPage(c, { rated: "1", ...q });
      return { rows, total: rows._total, figures: rows._figures };
    },
    by: "reward",
    totals: { all: 4, none: 2, pending: 1, applied: 1 },
    held: { NONE: 2, PENDING: 1, APPLIED: 1 },
  },
  "articles of the website, by where each stands": {
    seed: (c) => c.query(
      `INSERT INTO insight_article (title_en, slug_en, is_published, published_at) VALUES
         ('${MARK} live', 'zz-totals-1', true, now() - interval '1 day'),
         ('${MARK} ahead', 'zz-totals-2', true, now() + interval '30 days'),
         ('${MARK} draft', 'zz-totals-3', false, NULL), ('${MARK} dated draft', 'zz-totals-4', false, now() - interval '1 day')`),
    page: (c, q) => at("content/insight/insight.service").listPage(c, q),
    by: "state",
    totals: { all: 4, published: 1, scheduled: 1, draft: 2 },
    held: { PUBLISHED: 1, SCHEDULED: 1, DRAFT: 2 },
  },
  "work orders": {
    seed: async (c) => {
      const { rows: [v] } = await c.query(`INSERT INTO vehicle (registration) VALUES ('${MARK} 1') RETURNING vehicle_id`);
      // Found by its vehicle, by its number and by what is to be done.
      await c.query("INSERT INTO work_order (vehicle_id, kind, status) VALUES ($1, 'CORRECTIVE', 'OPEN'), ($1, 'PREVENTIVE', 'IN_PROGRESS')", [v.vehicle_id]);
      await c.query(`INSERT INTO work_order (doc_number, kind, description, status) VALUES ('${MARK}-WO', 'CORRECTIVE', NULL, 'DONE'), (NULL, 'CORRECTIVE', 'Brakes ${MARK}', 'OPEN')`);
    },
    page: listed("fleet/work_order/work_order.service"),
    by: "status",
    totals: { all: 4, open: 2, in_progress: 1, done: 1, cancelled: 0 },
    held: { OPEN: 2, DONE: 1, CANCELLED: 0 },
  },
  "outbound orders": {
    seed: async (c) => {
      const { rows: [who] } = await c.query(`INSERT INTO client_master (name) VALUES ('${MARK} Client') RETURNING client_id`);
      await c.query("INSERT INTO outbound_order (client_id, status) VALUES ($1, 'CREATED'), ($1, 'PICKING'), ($1, 'DISPATCHED')", [who.client_id]);
    },
    page: listed("wms/outbound/outbound.service"),
    by: "status",
    totals: { all: 3, created: 1, picking: 1, packed: 0, dispatched: 1, cancelled: 0 },
    held: { PICKING: 1, PACKED: 0 },
  },
  "trips": {
    seed: async (c) => {
      const { rows: [v] } = await c.query(`INSERT INTO vehicle (registration) VALUES ('${MARK} 2') RETURNING vehicle_id`);
      await c.query("INSERT INTO fleet_dispatch (vehicle_id, status) VALUES ($1, 'ASSIGNED'), ($1, 'OUT'), ($1, 'OUT')", [v.vehicle_id]);
      await c.query("INSERT INTO fleet_dispatch (doc_number, vehicle_id, status) SELECT $2, $1, 'RETURNED'", [v.vehicle_id, `${MARK}-TS`]);
    },
    page: listed("fleet/fleet_dispatch/fleet_dispatch.service"),
    by: "status",
    totals: { all: 4, assigned: 1, out: 2, returned: 1, cancelled: 0 },
    held: { OUT: 2, RETURNED: 1, CANCELLED: 0 },
  },
  "warehouse receipts": {
    seed: async (c) => {
      await c.query(`INSERT INTO grn_inbound (doc_number, qa_status) VALUES ('${MARK}-GRN1', 'HOLD'), ('${MARK}-GRN2', 'PASSED')`);
      // Found by what came in, too.
      const { rows: [g] } = await c.query("INSERT INTO grn_inbound (qa_status) VALUES ('REJECTED') RETURNING grn_inbound_id");
      await c.query("INSERT INTO grn_line (grn_inbound_id, item) VALUES ($1, $2)", [g.grn_inbound_id, `${MARK} drums`]);
    },
    page: listed("wms/inbound/inbound.service"),
    by: "qa_status",
    totals: { all: 3, hold: 1, passed: 1, rejected: 1 },
    held: { HOLD: 1, REJECTED: 1 },
  },
  "cycle counts": {
    seed: (c) => c.query(
      `INSERT INTO cycle_count (doc_number, discrepancy) VALUES
         ('${MARK}-CC1', '[{"expected": 4, "counted": 4}]'), ('${MARK}-CC2', '{"lines": [{"expected": 4, "counted": 3}]}'),
         ('${MARK}-CC3', NULL), ('${MARK}-CC4', '[{"expected": "2", "counted": ""}]')`),
    page: listed("wms/cycle_count/cycle_count.service"),
    by: "result",
    totals: { all: 4, matched: 2, off: 2 },
    held: { MATCHED: 2, OFF: 2 },
  },
  "stock items": {
    seed: (c) => c.query(
      `INSERT INTO inventory_item (sku, description, state) VALUES ('${MARK}-1', 'Pallets', 'AVAILABLE'), (NULL, '${MARK} bags', 'AVAILABLE'), ('${MARK}-3', 'Drums', 'DAMAGED')`),
    page: listed("wms/inventory/inventory.service"),
    by: "state",
    totals: { all: 3, available: 2, qa_hold: 0, allocated: 0, dispatched: 0, damaged: 1 },
    held: { AVAILABLE: 2, DAMAGED: 1, QA_HOLD: 0 },
  },
  "incidents": {
    seed: async (c) => {
      // Found by their vehicle, by their driver and by what happened.
      const { rows: [v] } = await c.query(`INSERT INTO vehicle (registration) VALUES ('${MARK} 3') RETURNING vehicle_id`);
      const { rows: [who] } = await c.query(`INSERT INTO employee (full_name) VALUES ('${MARK} Driver') RETURNING employee_id`);
      await c.query("INSERT INTO fleet_incident (vehicle_id, severity, status) VALUES ($1, 'MINOR', 'OPEN')", [v.vehicle_id]);
      await c.query("INSERT INTO fleet_incident (driver_employee_id, severity, status) VALUES ($1, 'MAJOR', 'UNDER_REVIEW')", [who.employee_id]);
      await c.query(`INSERT INTO fleet_incident (description, severity, status) VALUES ('Gate ${MARK}', 'MINOR', 'OPEN')`);
    },
    page: listed("fleet/incident/incident.service"),
    by: "status",
    totals: { all: 3, open: 2, under_review: 1, closed: 0 },
    held: { OPEN: 2, UNDER_REVIEW: 1, CLOSED: 0 },
  },
  "equipment": {
    seed: async (c) => {
      const { rows: [l] } = await c.query(`INSERT INTO warehouse_location (zone, aisle) VALUES ('${MARK}', '1') RETURNING location_id`);
      // Found by its name, and by the place it stands at.
      await c.query("INSERT INTO wms_equipment (label, status, location_id) VALUES ('Forklift', 'IN_USE', $1)", [l.location_id]);
      await c.query(`INSERT INTO wms_equipment (label, status) VALUES ('${MARK} 1', 'AVAILABLE'), ('${MARK} 2', 'OUT_OF_SERVICE')`);
    },
    page: listed("wms/equipment/equipment.service"),
    by: "status",
    totals: { all: 3, available: 1, in_use: 1, maintenance: 0, out_of_service: 1 },
    held: { AVAILABLE: 1, IN_USE: 1, MAINTENANCE: 0 },
  },
};

d("the totals above a list (real Postgres)", () => {
  let pool;
  let c;
  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    await c.query("SELECT set_config('praxis.viewer', 'system', true)");
  }, 60000);
  afterAll(async () => {
    if (c) { await c.query("ROLLBACK"); c.release(); }
    if (pool) await pool.end();
  });
  beforeEach(() => c.query("SAVEPOINT one_list"));
  afterEach(() => c.query("ROLLBACK TO SAVEPOINT one_list"));

  test.each(Object.entries(LISTS))("%s", async (_name, { seed, page, by, totals, rows = totals.all, held }) => {
    await seed(c);
    const read = (q) => page(c, { q: MARK, limit: "50", offset: "0", ...q });
    const whole = await read({});
    expect(whole.figures).toEqual(totals);
    expect(whole.total).toBe(rows);
    for (const [status, n] of Object.entries(held)) {
      const kept = await read({ [by]: status });
      expect([status, kept.total]).toEqual([status, n]);
      // The others can still be pressed.
      expect(kept.figures).toEqual(totals);
    }
    expect((await read({ q: "nothing says this" })).figures.all).toBe(0);
  });
});
