"use strict";
/**
 * The purge engine against the real tenant schema and its real triggers
 * (PRG-01, PRG-02; doc/CONFIGURE_REVIEW_ENGINEERING_GUIDE.md §7, "Purge"):
 *
 *   - a costing with its quotation and a posted invoice goes in one action,
 *     journal entry included, while the period is open;
 *   - the latest invoice frees its number; an earlier one leaves a gap;
 *   - the tenant purge_log row cannot be updated or deleted;
 *   - a payment on the invoice, or a closed period, stops the purge;
 *   - the application's own role cannot open the journal's delete guard.
 *
 * Every test runs inside a transaction it rolls back: nothing here reaches
 * the database for good. Needs DATABASE_URL (search_path = the tenant schema)
 * and TEST_ENTITY_ID with an OPEN period covering today (the CI fixture).
 */
const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("purge engine (real Postgres)", () => {
  let pool;
  let plan;
  let execute;
  let numbering;
  let journalEntry;
  const entityId = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);

  beforeAll(() => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    plan = require("../../src/services/platform/purge/plan");
    execute = require("../../src/services/platform/purge/execute");
    numbering = require("../../src/services/documents/numbering.service");
    journalEntry = require("../../src/modules/finance/journal_entry/journal_entry.service");
  });
  afterAll(async () => {
    if (pool) await pool.end();
  });

  /** Run fn in a transaction that is always rolled back. */
  async function inTx(fn) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      return await fn(c);
    } finally {
      await c.query("ROLLBACK").catch(() => {});
      c.release();
    }
  }

  const meta = {
    purge_id: "00000000-0000-4000-8000-000000000001",
    ref: "PG-TEST-0001",
    reason: "integration test",
    actor: { name: "Test Admin", email: "admin@example.test", ip: "127.0.0.1" },
    approval: { via: "link", by: "CEO", at: new Date().toISOString() },
  };

  /** A file, a costing with a line, a quotation from it, and a posted invoice. */
  async function fixture(c, { post = true } = {}) {
    const { rows: [file] } = await c.query(
      "INSERT INTO dossier (ref, entity_id, status) VALUES ($1, $2, 'OPEN') RETURNING *",
      [`PURGE-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, entityId],
    );
    const { rows: [costing] } = await c.query(
      "INSERT INTO costing (dossier_id, doc_number) VALUES ($1, $2) RETURNING *",
      [file.dossier_id, `CST-T-${Math.random().toString(36).slice(2, 8)}`],
    );
    await c.query("INSERT INTO costing_line (costing_id, label) VALUES ($1, 'Freight')", [costing.costing_id]);
    const qNum = await numbering.allocate(c, { moduleKey: "MOD-27", entityId, date: today });
    const { rows: [quote] } = await c.query(
      "INSERT INTO quotation (doc_number, entity_id, dossier_id, costing_id, status) VALUES ($1, $2, $3, $4, 'CONVERTED') RETURNING *",
      [qNum.number, entityId, file.dossier_id, costing.costing_id],
    );
    const inv = await invoice(c, file, { post });
    return { file, costing, quote, invoice: inv };
  }

  async function invoice(c, file, { post = true } = {}) {
    let entryId = null;
    let number = null;
    if (post) {
      const { entry } = await journalEntry.buildAndInsert(c, {
        journalCode: "VT", entityId, entryDate: today, description: "Final invoice",
        sourceDocRef: `purge-test-${Math.random().toString(36).slice(2, 10)}`, source: "SYSTEM_RULE",
        lines: [
          { account_code: "5211", debit: 1000, credit: 0 },
          { account_code: "4191", debit: 0, credit: 1000 },
        ],
        validate: true, actor: {},
      });
      entryId = entry.entry_id;
      number = (await numbering.allocate(c, { moduleKey: "MOD-51", entityId, date: today })).number;
    }
    const { rows: [inv] } = await c.query(
      `INSERT INTO invoice (entity_id, dossier_id, type, doc_number, status, entry_id, total_ttc)
       VALUES ($1, $2, 'FINAL', $3, $4, $5, 1000) RETURNING *`,
      [entityId, file.dossier_id, number, post ? "POSTED_LOCKED" : "DRAFT", entryId],
    );
    await c.query("INSERT INTO invoice_line (invoice_id, label) VALUES ($1, 'Freight')", [inv.invoice_id]);
    return inv;
  }

  const exists = async (c, table, pk, id) =>
    (await c.query(`SELECT 1 FROM ${table} WHERE ${pk} = $1`, [id])).rowCount > 0;

  test("a costing, its quotation and its posted invoice go in one action, and the invoice number is freed", async () => {
    await inTx(async (c) => {
      const f = await fixture(c);
      const p = await plan.build(c, { type: "costing", id: f.costing.costing_id });
      // The file holds one costing, so its invoice is pre-ticked.
      expect(p.candidates.find((x) => x.key === `invoice:${f.invoice.invoice_id}`).ticked).toBe(true);
      expect(p.blockers).toEqual([]);
      expect(p.counts.quotation).toBe(1);
      expect(p.counts.invoice).toBe(1);
      expect(p.counts.journal_entry).toBe(1);
      expect(p.numbers.find((n) => n.number === f.invoice.doc_number).outcome).toBe("freed");

      const out = await execute.run(c, p, meta);
      expect(await exists(c, "costing", "costing_id", f.costing.costing_id)).toBe(false);
      expect(await exists(c, "quotation", "quotation_id", f.quote.quotation_id)).toBe(false);
      expect(await exists(c, "invoice", "invoice_id", f.invoice.invoice_id)).toBe(false);
      expect(await exists(c, "journal_entry", "entry_id", f.invoice.entry_id)).toBe(false);
      // The operation file stays: the purge started from the costing.
      expect(await exists(c, "dossier", "dossier_id", f.file.dossier_id)).toBe(true);
      expect(out.numbers.find((n) => n.number === f.invoice.doc_number).outcome).toBe("freed");

      // The next invoice reuses the freed number.
      const next = await numbering.allocate(c, { moduleKey: "MOD-51", entityId, date: today });
      expect(next.number).toBe(f.invoice.doc_number);

      // The log row is there and cannot be changed or removed.
      const { rows: [log] } = await c.query("SELECT * FROM purge_log WHERE purge_id = $1", [meta.purge_id]);
      expect(log.snapshot_sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(log.snapshot.rows.some((r) => r.key === `invoice:${f.invoice.invoice_id}`)).toBe(true);
      await c.query("SAVEPOINT s");
      await expect(c.query("UPDATE purge_log SET reason = 'x' WHERE purge_id = $1", [meta.purge_id])).rejects.toThrow(/append-only/);
      await c.query("ROLLBACK TO SAVEPOINT s");
      await expect(c.query("DELETE FROM purge_log WHERE purge_id = $1", [meta.purge_id])).rejects.toThrow(/append-only/);
    });
  });

  test("an earlier invoice leaves a recorded gap; its later sibling keeps its number", async () => {
    await inTx(async (c) => {
      const f = await fixture(c);
      const later = await invoice(c, f.file);
      const p = await plan.build(c, { type: "invoice", id: f.invoice.invoice_id });
      expect(p.numbers[0].outcome).toBe("gap");
      const out = await execute.run(c, p, meta);
      expect(out.numbers[0].outcome).toBe("gap");
      expect(await exists(c, "invoice", "invoice_id", later.invoice_id)).toBe(true);
      const next = await numbering.allocate(c, { moduleKey: "MOD-51", entityId, date: today });
      expect(next.number).not.toBe(f.invoice.doc_number);
      expect(next.number).not.toBe(later.doc_number);
    });
  });

  test("an unticked child is unlinked and stays", async () => {
    await inTx(async (c) => {
      const f = await fixture(c, { post: false });
      const p = await plan.build(c, { type: "costing", id: f.costing.costing_id, exclude: [`quotation:${f.quote.quotation_id}`, `invoice:${f.invoice.invoice_id}`] });
      expect(p.unlink.some((u) => u.key === `quotation:${f.quote.quotation_id}` && u.column === "costing_id")).toBe(true);
      await execute.run(c, p, meta);
      const { rows } = await c.query("SELECT costing_id FROM quotation WHERE quotation_id = $1", [f.quote.quotation_id]);
      expect(rows[0].costing_id).toBeNull();
      expect(await exists(c, "invoice", "invoice_id", f.invoice.invoice_id)).toBe(true);
    });
  });

  test("a payment allocated to the invoice stops the purge", async () => {
    await inTx(async (c) => {
      const f = await fixture(c);
      const { rows: [rec] } = await c.query(
        "INSERT INTO payment_receipt (method, amount, received_on) VALUES ('CASH', 1000, $1) RETURNING receipt_id",
        [today],
      );
      await c.query("INSERT INTO payment_allocation (receipt_id, invoice_id, amount) VALUES ($1, $2, 1000)", [rec.receipt_id, f.invoice.invoice_id]);
      const p = await plan.build(c, { type: "invoice", id: f.invoice.invoice_id });
      expect(p.blockers.map((b) => b.code)).toContain("payment");
      await expect(execute.run(c, p, meta)).rejects.toMatchObject({ code: "PURGE_BLOCKED" });
      expect(await exists(c, "invoice", "invoice_id", f.invoice.invoice_id)).toBe(true);
    });
  });

  test("a client's deposit taken off the invoice stops the purge (15977)", async () => {
    await inTx(async (c) => {
      const f = await fixture(c);
      const { rows: [deposit] } = await c.query("INSERT INTO advance (client_id, amount, applied_amount, received_on) SELECT client_id, 1000, 1000, $2 FROM invoice WHERE invoice_id = $1 RETURNING advance_id", [f.invoice.invoice_id, today]);
      await c.query("INSERT INTO invoice_advance (invoice_id, advance_id, amount) VALUES ($1, $2, 1000)", [f.invoice.invoice_id, deposit.advance_id]);
      const p = await plan.build(c, { type: "invoice", id: f.invoice.invoice_id });
      expect(p.blockers.find((b) => b.code === "payment").message).toContain("a customer advance taken off an invoice");
    });
  });

  test("a journal entry in a closed period stops the purge", async () => {
    await inTx(async (c) => {
      const f = await fixture(c);
      await c.query(
        "UPDATE accounting_period SET status = 'CLOSED' WHERE period_id = (SELECT period_id FROM journal_entry WHERE entry_id = $1)",
        [f.invoice.entry_id],
      );
      const p = await plan.build(c, { type: "invoice", id: f.invoice.invoice_id });
      expect(p.blockers.map((b) => b.code)).toContain("period_closed");
    });
  });

  test("the journal's delete guard stays shut without the purge flag, and for a role that does not own the table", async () => {
    await inTx(async (c) => {
      const f = await fixture(c);
      await c.query("SAVEPOINT s");
      await expect(c.query("DELETE FROM journal_entry WHERE entry_id = $1", [f.invoice.entry_id])).rejects.toThrow(/cannot be deleted/);
      await c.query("ROLLBACK TO SAVEPOINT s");
      // A role that neither owns the table nor is a superuser, flag set.
      const role = `purge_probe_${Math.random().toString(36).slice(2, 8)}`;
      await c.query(`CREATE ROLE ${role} NOLOGIN`);
      await c.query(`GRANT USAGE ON SCHEMA ${(await c.query("SELECT current_schema() AS s")).rows[0].s} TO ${role}`);
      await c.query(`GRANT SELECT, DELETE ON journal_entry, journal_line, accounting_period, invoice TO ${role}`);
      await c.query("UPDATE invoice SET entry_id = NULL WHERE invoice_id = $1", [f.invoice.invoice_id]);
      await c.query(`SET LOCAL ROLE ${role}`);
      await c.query("SET LOCAL praxis.purge = 'on'");
      await expect(c.query("DELETE FROM journal_entry WHERE entry_id = $1", [f.invoice.entry_id])).rejects.toThrow(/cannot be deleted/);
    });
  });

  test("a dry run proves the purge and leaves everything in place", async () => {
    await inTx(async (c) => {
      const f = await fixture(c);
      await c.query("SAVEPOINT dry");
      const p = await plan.build(c, { type: "dossier", id: f.file.dossier_id });
      const out = await execute.run(c, p, meta, { dryRun: true });
      expect(out.counts.dossier).toBe(1);
      await c.query("ROLLBACK TO SAVEPOINT dry");
      expect(await exists(c, "dossier", "dossier_id", f.file.dossier_id)).toBe(true);
      expect(await exists(c, "invoice", "invoice_id", f.invoice.invoice_id)).toBe(true);
    });
  });
});
