"use strict";

/**
 * What the page of one operations file says about its money and its route,
 * against a REAL database.
 *
 * OPS-14: Outstanding was right and nothing explained it. The panel now lists
 * each invoice: billed, received, credited and left, and the deposits no invoice
 * has used. The lines add up to the tile, and to Billing by file.
 *
 * OPS-11: the number beside Billed counted the drafts too, which bill nothing.
 *
 * OPS-13: a file opened from a won request without its port of loading said "?"
 * on its page and was left out of the map's "need a location".
 *
 * Everything happens inside one transaction that is rolled back. Needs
 * DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the money and the route of one file (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, newFile } = bench;
  let c;
  let files;
  let byFile;
  let tower;

  beforeAll(async () => {
    ({ c } = await bench.open());
    files = require("../../src/modules/operations/operations_file/operations_file.service");
    byFile = require("../../src/modules/finance/final_invoice/final_invoice.by-file");
    tower = require("../../src/modules/dashboard/dashboard/dashboard.repo");
  }, 60000);
  afterAll(bench.close);

  const page = (file) => files.overview(c, file.dossierId);

  describe("paid and outstanding", () => {
    test("nothing billed: no line, nothing left, and the deposit is waiting", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", { pol: "Shanghai" });
      expect((await page(file)).receivables).toEqual({ invoices: [], unused_deposits: 0, refund_waiting: 0, paid_too_much: 0 });
      await bench.advanced(file, 50000);
      expect((await page(file)).receivables).toEqual({ invoices: [], unused_deposits: 50000, refund_waiting: 0, paid_too_much: 0 });
    }));

    test("a draft bills nothing: it is not counted beside Billed, and not in the list", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", { pol: "Shanghai" });
      await bench.draftInvoice(file);
      const { invoicing, receivables, documents } = await page(file);
      expect(invoicing.count).toBe(0);
      expect(receivables.invoices).toEqual([]);
      expect(documents.invoices).toBe(1); // it is still a paper of the file
    }));

    test("each invoice says what was billed, received, credited and is left, and they add up to the tile", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", { pol: "Shanghai" });
      const id = await bench.invoiced(file); // 119,250 with VAT
      await bench.receive(file.clientId, 40000);
      await bench.credited(id); // 11,925 with VAT

      const { invoicing, receivables } = await page(file);
      expect(receivables.invoices).toEqual([
        expect.objectContaining({ invoice_id: id, billed: 119250, received: 40000, from_deposits: 0, credited: 11925, left_to_pay: 67325 }),
      ]);
      const [line] = receivables.invoices;
      expect(line.ref).toBeTruthy();
      expect(line.issued_on).toBeTruthy();
      expect(line.billed - line.received - line.credited).toBe(line.left_to_pay);
      expect(invoicing).toEqual({ count: 1, billed_ttc: 107325, outstanding: 67325 });
      expect(await billing(file)).toMatchObject({ billed: 107325, received: 40000, left_to_pay: 67325, paid_ahead: 0 });
    }));

    test("a deposit the invoice deducted counts as received, and what it left is unused", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", { pol: "Shanghai" });
      await bench.advanced(file, 300000);
      await bench.invoiced(file);
      const { invoicing, receivables } = await page(file);
      expect(receivables.invoices[0]).toMatchObject({ billed: 119250, received: 119250, from_deposits: 119250, credited: 0, left_to_pay: 0 });
      expect(receivables).toMatchObject({ unused_deposits: 180750, paid_too_much: 0 });
      expect(invoicing.outstanding).toBe(0);
    }));

    test("an invoice credited after it was paid owes nothing, and the rest is the client's", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", { pol: "Shanghai" });
      const id = await bench.invoiced(file);
      await bench.receive(file.clientId, 119250);
      await bench.credited(id);
      const { receivables } = await page(file);
      expect(receivables.invoices[0]).toMatchObject({ billed: 119250, received: 107325, credited: 11925, left_to_pay: 0 });
      expect(receivables).toMatchObject({ unused_deposits: 0, paid_too_much: 11925 });
    }));
  });

  test("a deposit somebody asked to give back is not one an invoice can use", isolated(async () => {
    const file = await newFile("SEA_FREIGHT_IMPORT", { pol: "Shanghai" });
    const depositId = await bench.advanced(file, 50000);
    await c.query(
      "INSERT INTO cash_request (dossier_id, amount, amount_xaf, status, source_kind, source_id) VALUES ($1, 20000, 20000, 'SUBMITTED', 'DEPOSIT_REFUND', $2)",
      [file.dossierId, depositId],
    );
    expect((await page(file)).receivables).toMatchObject({ unused_deposits: 30000, refund_waiting: 20000, paid_too_much: 0 });
    expect((await billing(file)).paid_ahead).toBe(50000);
  }));

  describe("the port of loading", () => {
    // What each service's own form asks, as the seeds have it.
    const ASKED = ["SEA_FREIGHT_IMPORT", "SEA_FREIGHT_EXPORT", "AIR_FREIGHT_IMPORT", "AIR_FREIGHT_EXPORT"];
    const NOT_ASKED = ["INLAND_TRANSPORTATION", "WAREHOUSING", "HINTERLAND_TRANSIT"];

    test.each(ASKED)("%s without one says so, on its page and on the map", (key) => isolated(async () => {
      const file = await newFile(key, {});
      expect((await page(file)).dossier.origin_missing).toBe(true);
      expect(await mapped(file)).toMatchObject({ is_movement: true, needs_location: true, origin_missing: true });
    })());

    test.each(NOT_ASKED)("%s needs none, so none is missing", (key) => isolated(async () => {
      const file = await newFile(key, {});
      expect((await page(file)).dossier.origin_missing).toBe(false);
      expect((await mapped(file)).origin_missing).toBe(false);
    })());

    test("one was typed: it is not missing any more", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", { pol: "Shanghai" });
      expect((await page(file)).dossier.origin_missing).toBe(false);
      expect((await mapped(file)).origin_missing).toBe(false);
    }));

    test("spaces are not a port", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", { pol: "  " });
      expect((await page(file)).dossier.origin_missing).toBe(true);
    }));

    test("a file that is over is not waiting for one", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", { status: "CANCELLED" });
      expect((await page(file)).dossier.origin_missing).toBe(false);
    }));

    test("the map counts it with the others, and its list of files to fix has it", isolated(async () => {
      const before = await tower.controlTower(c, { limit: 1 });
      const file = await newFile("SEA_FREIGHT_IMPORT", {});
      const after = await tower.controlTower(c, { limit: 1 });
      expect(needing(after)).toBe(needing(before) + 1);
      expect(await mapped(file, { verified: "UNVERIFIED" })).toBeTruthy();
      expect(await mapped(file, { verified: "VERIFIED" })).toBeUndefined();
    }));

    test("the list of files says it too", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", {});
      const { rows } = await require("../../src/modules/operations/operations_file/operations_file.repo").listPaged(c, { ids: file.dossierId });
      expect(rows[0].origin_missing).toBe(true);
    }));
  });

  const needing = (t) => t.operation_files.needs_location;
  const billing = async (file) => (await byFile.listPaged(c, { dossier_id: file.dossierId })).rows[0];
  /** The map lists the newest first, so a file made a moment ago is on its first page. */
  const mapped = async (file, options = {}) =>
    (await tower.controlTower(c, { limit: 100, ...options })).live_shipments.find((s) => s.dossier_id === file.dossierId);
});
