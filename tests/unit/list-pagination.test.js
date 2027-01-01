"use strict";
/**
 * Server-side pagination + search for the Finance hub lists (audit F8).
 *
 * THE BUG THESE GUARD. `page()` clamps every list endpoint to 50 rows, but the
 * endpoints reported no total and supported no text search, so the Finance hub
 * fetched 50 rows and filtered them in the browser. A tenant with 300 invoices
 * searching for the 200th got "No invoices match" for an invoice that exists.
 * That is wrong data, not slow data — hence tests at the SQL-shape level rather
 * than only on the happy path.
 */
const {
  splitTotal,
  TOTAL_COL,
  page,
} = require("../../src/shared/db/query-helpers");
const invoiceRepo = require("../../src/modules/finance/final_invoice/final_invoice.repo");
const journalRepo = require("../../src/modules/finance/journal_entry/journal_entry.repo");
const receiptRepo = require("../../src/modules/finance/smart_receivables/smart_receivables.repo");
const proformaRepo = require("../../src/modules/finance/proforma/proforma.repo");
const dossierRepo = require("../../src/modules/operations/operations_file/operations_file.repo");
const { sendPaged } = require("../../src/shared/http/paged");

/** A pg client that records the SQL it was handed and replays canned rows. */
function fakeClient(rows = []) {
  const calls = [];
  return {
    calls,
    query: (sql, params) => {
      calls.push({ sql, params });
      // What the listed invoices were billed for: a sum, so always one row.
      if (/ AS billed FROM invoice /.test(sql)) return Promise.resolve({ rows: [{ billed: "0" }] });
      return Promise.resolve({ rows });
    },
  };
}

describe("splitTotal", () => {
  test("strips _total off every row and reports it once", () => {
    const { rows, total } = splitTotal([
      { invoice_id: "a", _total: "300" },
      { invoice_id: "b", _total: "300" },
    ]);
    expect(total).toBe(300);
    expect(rows).toEqual([{ invoice_id: "a" }, { invoice_id: "b" }]);
    // The window-function column is an implementation detail; leaking it would
    // put a "_total" column in every consumer's row objects.
    expect(rows.every((r) => !("_total" in r))).toBe(true);
  });

  test("an empty page is total 0, not a crash reading rows[0]", () => {
    expect(splitTotal([])).toEqual({ rows: [], total: 0 });
    expect(splitTotal(undefined)).toEqual({ rows: [], total: 0 });
  });

  test("total survives pg returning COUNT as a string", () => {
    // node-pg returns bigint columns as strings; Number() here is deliberate.
    const { total } = splitTotal([{ x: 1, _total: "42" }]);
    expect(total).toBe(42);
    expect(typeof total).toBe("number");
  });
});

describe("invoice list: total + search across the fields the hub searches", () => {
  // The invoices are counted at each stage first, before one of the stages is asked for.
  const listed = (c) => c.calls.find(({ sql }) => sql.includes(TOTAL_COL));

  test("asks for the window-function total", async () => {
    const c = fakeClient([{ invoice_id: "a", _total: "300" }]);
    const out = await invoiceRepo.listInvoices(c, {});
    expect(listed(c)).toBeDefined();
    expect(out.total).toBe(300);
    expect(out.rows).toEqual([{ invoice_id: "a" }]);
  });

  test("q matches doc_number, client name AND dossier ref", async () => {
    const c = fakeClient([]);
    await invoiceRepo.listInvoices(c, { q: "SBX-2026" });
    const { sql, params } = listed(c);
    // Read as one text, accents aside: "societe" finds "Société".
    expect(sql).toMatch(/search_fold\(concat_ws\(' ', i\.doc_number, c\.name, d\.ref\)\)/);
    // One placeholder for all three, not three copies of the term.
    expect(params.filter((p) => p === "SBX-2026")).toHaveLength(1);
  });

  test("joins are LEFT so an invoice with no client or dossier still lists", async () => {
    const c = fakeClient([]);
    await invoiceRepo.listInvoices(c, {});
    expect(listed(c).sql).toMatch(/LEFT JOIN client_master/);
    expect(listed(c).sql).toMatch(/LEFT JOIN dossier/);
    expect(listed(c).sql).not.toMatch(/\bINNER JOIN\b/);
  });

  test("limit/offset are clamped", async () => {
    const c = fakeClient([]);
    await invoiceRepo.listInvoices(c, { limit: "9999", offset: "50" });
    expect(listed(c).params.slice(-2)).toEqual([200, 50]); // page() ceiling
  });

  test("still filters to FINAL invoices", async () => {
    const c = fakeClient([]);
    await invoiceRepo.listInvoices(c, {});
    expect(listed(c).sql).toMatch(/i\.type = 'FINAL'/);
  });
});

describe("the other three hub lists", () => {
  test("journals search source_doc_ref and source, and clamp via page()", async () => {
    const c = fakeClient([{ entry_id: "e", _total: "7" }]);
    const out = await journalRepo.listEntries(c, { q: "INV-1", limit: "9999" });
    expect(c.calls[0].sql).toContain(TOTAL_COL);
    expect(c.calls[0].sql).toMatch(/source_doc_ref ILIKE/);
    expect(c.calls[0].sql).toMatch(/source ILIKE/);
    expect(c.calls[0].params[0]).toBe(200);
    expect(out.total).toBe(7);
  });

  test("journals scope to one entity when asked", async () => {
    // The corporate-entity dossier's Journal tile counts
    // `journal_entry WHERE entity_id = $1`; the drill-in that opens from that
    // tile has to read the same set, and before this filter existed it could
    // only ask for the tenant's whole ledger and hope.
    const c = fakeClient([{ entry_id: "e", _total: "3" }]);
    await journalRepo.listEntries(c, { entity_id: "ent-1" });
    const { sql, params } = c.calls[0];
    expect(sql).toContain("entity_id = $3");
    expect(params).toEqual([50, 0, "ent-1"]);
  });

  test("journals combine the entity filter with the text search", async () => {
    const c = fakeClient([]);
    await journalRepo.listEntries(c, { entity_id: "ent-1", q: "FUEL" });
    const { sql, params } = c.calls[0];
    expect(sql).toContain("entity_id = $3");
    expect(sql).toMatch(/source_doc_ref ILIKE \$4/);
    expect(params).toEqual([50, 0, "ent-1", "%FUEL%"]);
  });

  test("receipts search client name and no longer take limit raw", async () => {
    const c = fakeClient([{ receipt_id: "r", _total: "12" }]);
    const out = await receiptRepo.listReceipts(c, { q: "Acme", limit: "9999" });
    // The page is the read that counts the rows; the totals by status are another.
    const read = c.calls.find((q) => q.sql.includes(TOTAL_COL));
    expect(read.sql).toMatch(/c\.name ILIKE/);
    // Previously `limit` went to SQL unclamped, straight off the query string.
    expect(read.params.at(-2)).toBe(200);
    expect(out.total).toBe(12);
  });

  test("receipts called with no arguments still page sanely", async () => {
    const c = fakeClient([]);
    await receiptRepo.listReceipts(c);
    expect(c.calls.find((q) => q.sql.includes(TOTAL_COL)).params).toEqual([page({}).limit, 0]);
  });

  test("proformas search client name", async () => {
    const c = fakeClient([{ advance_id: "a", _total: "3" }]);
    const out = await proformaRepo.listAdvances(c, { q: "Acme" });
    expect(c.calls[0].sql).toContain(TOTAL_COL);
    expect(c.calls[0].sql).toMatch(/c\.name ILIKE/);
    expect(out.total).toBe(3);
  });
});

/**
 * The Operations files list, brought onto the same footing in Phase 3.
 *
 * Exactly the Finance defect, one module over: the screen advertised "Search by
 * ref, client, BL/MAWB, vessel…" while the endpoint matched `ref` only and
 * reported no total, so the screen filtered the fifty most recent dossiers in
 * the browser and said "No operation files" for a file that existed.
 */
describe("dossier list: total + the four fields the screen advertises", () => {
  test("asks for the window-function total and strips it off the rows", async () => {
    const c = fakeClient([{ dossier_id: "d1", _total: "128" }]);
    const out = await dossierRepo.listPaged(c, {});
    expect(c.calls[0].sql).toContain(TOTAL_COL);
    expect(out.total).toBe(128);
    expect(out.rows).toEqual([{ dossier_id: "d1" }]);
  });

  test("q matches ref, client name, BL/MAWB and vessel on one placeholder", async () => {
    const c = fakeClient([]);
    await dossierRepo.listPaged(c, { q: "MAEU" });
    const { sql, params } = c.calls[0];
    expect(sql).toMatch(/d\.ref ILIKE/);
    expect(sql).toMatch(/cm\.name ILIKE/);
    expect(sql).toMatch(/d\.bl_mawb ILIKE/);
    expect(sql).toMatch(/d\.vessel_flight ILIKE/);
    expect(params.filter((x) => x === "%MAEU%")).toHaveLength(1);
  });

  test("keeps the joins LEFT so a dossier with no client or service type lists", async () => {
    const c = fakeClient([]);
    await dossierRepo.listPaged(c, {});
    expect(c.calls[0].sql).toMatch(/LEFT JOIN client_master/);
    expect(c.calls[0].sql).toMatch(/LEFT JOIN service_type/);
    expect(c.calls[0].sql).not.toMatch(/\bINNER JOIN\b/);
  });

  test("status and service_type_id filter in SQL, qualified to the dossier", async () => {
    const c = fakeClient([]);
    await dossierRepo.listPaged(c, { status: "OPEN", service_type_id: "st-1" });
    const { sql, params } = c.calls[0];
    // Qualified: the SELECT joins two tables, and an unqualified `status` would
    // be ambiguous the moment either of them grows one.
    expect(sql).toMatch(/d\.status = \$/);
    expect(sql).toMatch(/d\.service_type_id = \$/);
    expect(params).toContain("OPEN");
    expect(params).toContain("st-1");
  });

  test("limit/offset are clamped by page(), not taken raw off the query string", async () => {
    const c = fakeClient([]);
    await dossierRepo.listPaged(c, { limit: "9999", offset: "25" });
    expect(c.calls[0].params[0]).toBe(200);
    expect(c.calls[0].params[1]).toBe(25);
  });

  test("list() still hands back a bare array for its non-paging callers", async () => {
    const c = fakeClient([{ dossier_id: "d1", _total: "1" }]);
    await expect(dossierRepo.list(c, {})).resolves.toEqual([
      { dossier_id: "d1" },
    ]);
  });
});

describe("sendPaged", () => {
  test("puts the count in X-Total-Count and leaves the body a bare array", () => {
    const headers = {};
    const res = {
      set: (k, v) => {
        headers[k] = v;
      },
      json: (b) => b,
    };
    const body = sendPaged(res, { rows: [{ a: 1 }], total: 300 });
    expect(headers["X-Total-Count"]).toBe("300");
    // The body shape must NOT change — every existing consumer reads `data` as
    // an array, and wrapping it would break all of them at once.
    expect(body).toEqual({ data: [{ a: 1 }] });
  });
});
