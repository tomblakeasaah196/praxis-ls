"use strict";

/**
 * Variance over time (MOD-76), against a real schema.
 *
 * Two properties that only the database can prove:
 *
 *   1. The report and the file's own sheet never disagree. Both are given the
 *      same file, with a line somebody recorded, a line only the ledger knows,
 *      a disbursement, and VAT, and their quoted, actual and margin must match.
 *   2. The quoted price is read from the ACCEPTED quotation. Nothing writes
 *      `dossier_reconciliation.quoted_ht` (13801), which is why the screen this
 *      replaced was empty for every tenant.
 *
 * Runs inside a transaction that is rolled back. Self-skips without DATABASE_URL.
 */
const service = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.service");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("variance over time", () => {
  let pool;
  let c;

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
  beforeEach(() => c.query("BEGIN"));
  afterEach(() => c.query("ROLLBACK"));

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const tag = `RVT-${Date.now()}`;
  let n = 0;

  /**
   * One file, start to finish: an accepted quotation, an approved costing and a
   * reconciliation. `lines` are the costing's; `recorded` is what a person typed
   * (TTC), `posted` what the ledger holds (HT).
   */
  async function makeFile({
    quotes = [], lines, status = "SETTLED", settledAt = "now()", currency = "XAF", rate = 1,
    clientId = null, serviceTypeId = null, dossierStatus = "OPEN",
  }) {
    n += 1;
    const { dossier_id: dossierId } = await one(
      "INSERT INTO dossier (ref, status, client_id, service_type_id) VALUES ($1, $2, $3, $4) RETURNING dossier_id",
      [`${tag}-${n}`, dossierStatus, clientId, serviceTypeId],
    );
    for (const q of quotes) {
      const { quotation_id: id } = await one(
        "INSERT INTO quotation (dossier_id, currency, status, answered_at, superseded_at) VALUES ($1, $2, $3, now(), $4) RETURNING quotation_id",
        [dossierId, q.currency || "XAF", q.status || "ACCEPTED", q.superseded ? new Date() : null],
      );
      for (const l of q.lines) {
        await c.query(
          "INSERT INTO quotation_line (quotation_id, label, qty, unit_price, is_disbursement) VALUES ($1, 'Line', $2, $3, $4)",
          [id, l.qty || 1, l.price, l.disbursement === true],
        );
      }
    }
    const { costing_id: costingId } = await one(
      "INSERT INTO costing (dossier_id, currency, exchange_rate_to_xaf, status) VALUES ($1, $2, $3, 'APPROVED_LOCKED') RETURNING costing_id",
      [dossierId, currency, rate],
    );
    const { reconciliation_id: reconId } = await one(
      `INSERT INTO dossier_reconciliation (dossier_id, status, settled_at, currency, exchange_rate_to_xaf)
       VALUES ($1, $2, ${settledAt}, $3, $4) RETURNING reconciliation_id`,
      [dossierId, status, currency, rate],
    );
    let no = 0;
    for (const l of lines) {
      no += 1;
      const { costing_line_id: lineId } = await one(
        `INSERT INTO costing_line (costing_id, label, qty, unit_cost, line_no, is_disbursement, upstream_vat_amount, tax_code_id)
         VALUES ($1, 'Line', 1, $2, $3, $4, $5, $6) RETURNING costing_line_id`,
        [costingId, l.cost, no, l.disbursement === true, l.upstreamVat ?? null, l.taxCodeId || null],
      );
      if (l.recorded !== undefined) {
        await c.query(
          "INSERT INTO dossier_reconciliation_line (reconciliation_id, costing_line_id, actual_ttc, actual_source) VALUES ($1, $2, $3, 'OVERRIDDEN')",
          [reconId, lineId, l.recorded],
        );
      }
      for (const [amount, category] of l.posted || []) {
        await c.query(
          "INSERT INTO cost_entry (dossier_id, category, amount, costing_line_id) VALUES ($1, $2, $3, $4)",
          [dossierId, category || "reconciliation", amount, lineId],
        );
      }
    }
    return { dossierId, ref: `${tag}-${n}` };
  }

  const mine = (report, key) => report[key].filter((f) => String(f.ref || "").startsWith(tag));

  test("a file reads the same in the report and on its own sheet", async () => {
    const tax = await one("SELECT tax_code_id, rate_percent FROM tax_code WHERE rate_percent > 0 ORDER BY rate_percent DESC LIMIT 1");
    const gross = (ht) => Math.round(ht * (1 + Number(tax.rate_percent) / 100) * 100) / 100;
    const file = await makeFile({
      quotes: [{ lines: [{ price: 900000 }, { price: 5000000, disbursement: true }] }],
      lines: [
        { cost: 600000, taxCodeId: tax.tax_code_id, recorded: gross(700000) }, // 100 000 over
        { cost: 300000, posted: [[320000], [20000, "reconciliation_reversal"]] }, // the ledger's 300 000
        { cost: 4000000, disbursement: true, upstreamVat: 770000, recorded: 9000000 }, // never in a margin
      ],
    });

    const sheet = await service.sheetFor(c, { dossierId: file.dossierId });
    const report = await service.variance(c, { months: 3 });
    const [row] = mine(report, "losses");

    expect(row).toMatchObject({
      ref: file.ref, quoted: 900000, budget: 900000, actual: 1000000,
      planned_margin: 0, actual_margin: -100000, overspend: 100000, cause: "SPEND",
    });
    expect(sheet.totals.actual_ht).toBe(row.actual);
    expect(sheet.totals.margin_ht).toBe(row.actual_margin);
    expect(sheet.grades.margin.key).toBe("LOSS");
  });

  test("every accepted quotation counts; a draft, a declined and a replaced one do not", async () => {
    const file = await makeFile({
      quotes: [
        { lines: [{ price: 100000 }] },
        { status: "CONVERTED", lines: [{ qty: 2, price: 25000 }] },
        { status: "DRAFT", lines: [{ price: 999999 }] },
        { status: "REJECTED", lines: [{ price: 999999 }] },
        { superseded: true, lines: [{ price: 999999 }] },
      ],
      lines: [{ cost: 200000, recorded: 200000 }],
    });
    const [row] = mine(await service.variance(c, { months: 3 }), "losses");
    expect(row).toMatchObject({ ref: file.ref, quoted: 150000, actual_margin: -50000, cause: "PRICE" });
  });

  test("a quotation in euros meets a costing in francs at the parity", async () => {
    const file = await makeFile({
      quotes: [{ currency: "EUR", lines: [{ price: 1000 }] }],
      lines: [{ cost: 700000, recorded: 700000 }],
    });
    const [row] = mine(await service.variance(c, { months: 3 }), "losses");
    expect(row).toMatchObject({ ref: file.ref, quoted: 655957, actual_margin: -44043 });
    // And the sheet agrees in its own currency.
    expect((await service.sheetFor(c, { dossierId: file.dossierId })).totals.margin_ht).toBe(-44043);
  });

  test("a costing in euros is added up in francs, and its sheet stays in euros", async () => {
    const file = await makeFile({
      quotes: [{ currency: "EUR", lines: [{ price: 1000 }] }],
      currency: "EUR", rate: 655.957,
      lines: [{ cost: 1100, recorded: 1100 }],
    });
    const [row] = mine(await service.variance(c, { months: 3 }), "losses");
    expect(row).toMatchObject({ ref: file.ref, quoted: 655957, actual_margin: -65595.7 });
    expect((await service.sheetFor(c, { dossierId: file.dossierId })).totals.margin_ht).toBe(-100);
  });

  test("what cannot be compared is left out and counted, never priced at zero", async () => {
    const before = await service.variance(c, { months: 3 });
    await makeFile({ quotes: [], lines: [{ cost: 100, recorded: 100 }] });
    await makeFile({ quotes: [{ lines: [{ price: 1 }] }], lines: [{ cost: 100, recorded: 100 }], status: "OPEN" });
    await makeFile({ quotes: [{ lines: [{ price: 1 }] }], lines: [{ cost: 100, recorded: 100 }], settledAt: "now() - interval '5 months'" });
    const after = await service.variance(c, { months: 3 });

    // Only the settled one with no quotation is a settled file of this window.
    expect(after.settled).toBe(before.settled + 1);
    expect(after.left_out.no_quotation).toBe(before.left_out.no_quotation + 1);
    expect(after.totals).toEqual(before.totals);
    expect(mine(after, "losses")).toEqual([]);
  });

  test("months, services and clients each add up to the total", async () => {
    const { client_id: clientId } = await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`${tag} client`]);
    const { service_type_id: serviceTypeId } = await one("SELECT service_type_id FROM service_type ORDER BY created_at LIMIT 1");
    await makeFile({ clientId, serviceTypeId, quotes: [{ lines: [{ price: 1000 }] }], lines: [{ cost: 800, recorded: 700 }] });
    await makeFile({ clientId, quotes: [{ lines: [{ price: 1000 }] }], lines: [{ cost: 800, recorded: 1200 }] });
    await makeFile({ quotes: [{ lines: [{ price: 500 }] }], lines: [{ cost: 100, recorded: 100 }], settledAt: "now() - interval '1 month'" });

    const report = await service.variance(c, { months: 3 });
    for (const key of ["by_month", "by_service", "by_client"]) {
      const sum = (k) => report[key].reduce((s, g) => s + g[k], 0);
      expect(sum("files")).toBe(report.totals.files);
      expect(sum("actual_margin")).toBeCloseTo(report.totals.actual_margin, 2);
    }
    expect(report.by_month).toHaveLength(3);
    expect(report.by_client.find((g) => g.key === clientId)).toMatchObject({
      files: 2, quoted: 2000, planned_margin: 400, planned_margin_percent: 20, actual_margin: 100, actual_margin_percent: 5, overspend: 300,
    });
  });
});
