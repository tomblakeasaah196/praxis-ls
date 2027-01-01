/**
 * The lists behind the Control Tower's tiles.
 *
 * Two windows asked for an address that did not exist (/proformas, /payments),
 * so they opened on an error for everybody. The first test holds every list
 * the tower asks for to the addresses the server has.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const proformas = require("../../src/modules/finance/proforma/proforma.repo");
const receivables = require("../../src/modules/finance/smart_receivables/smart_receivables.repo");

const ROOT = path.join(__dirname, "..", "..");

/** A connection that keeps what it was asked. */
function asked(rows = []) {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return { rows }; } };
}

test("every list the Control Tower asks for has an address on the server", () => {
  const source = fs.readFileSync(path.join(ROOT, "client/src/features/dashboard/use-control-tower.ts"), "utf8");
  const wanted = new Set(
    [...source.matchAll(/(?:\?|tolerant<\w+>\(|tenant<[^(]*>\()\s*"(\/[a-z][^"?]*)/g)].map((m) => m[1]),
  );
  const { routes } = JSON.parse(fs.readFileSync(path.join(ROOT, "doc/api-contract.json"), "utf8"));
  const has = (p) => `GET /api/tenant${p}` in routes || `GET /api/tenant${p}/` in routes;
  expect(wanted.size).toBeGreaterThan(20);
  expect([...wanted].filter((p) => !has(p))).toEqual([]);
});

test("the proforma window lists the invoices its tile counts, with their client", async () => {
  const db = asked([{ invoice_id: "i1", client_name: "N1", _total: "7" }]);
  await proformas.listProformas(db, { limit: 200 });
  expect(db.calls[0].sql).toMatch(/FROM invoice i/);
  expect(db.calls[0].sql).toMatch(/i\.type = 'PROFORMA'/);
  expect(db.calls[0].sql).toMatch(/c\.name AS client_name/);
  expect(db.calls[0].params).toEqual([200, 0]);
});

test("what came in this month: posted receipts of the month only, and only when asked", async () => {
  const db = asked();
  const pages = () => db.calls.map((c) => c.sql).filter((sql) => /AS _total/.test(sql));
  await receivables.listReceipts(db, { month: "current" });
  expect(pages()[0]).toMatch(/r\.status = 'POSTED_LOCKED'/);
  expect(pages()[0]).toMatch(/date_trunc\('month', \(SELECT company_today\(\)\)\)/);
  await receivables.listReceipts(db, {});
  expect(pages()[1]).not.toMatch(/date_trunc/);
});
