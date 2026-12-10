"use strict";
// The Audit Log's server side (USR-10..13): a period, a search run on the
// server, Load More by keyset, and names instead of UUIDs.

const repo = require("../../src/modules/security/audit_ledger/audit_ledger.repo");
const { labelsFor } = require("../../src/modules/security/audit_ledger/entity-label");

function fakeClient(rows) {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: typeof rows === "function" ? rows(sql, params) : rows };
    },
  };
}

describe("audit log search", () => {
  test("asks for one row past the limit and reports has_more from it", async () => {
    const client = fakeClient([{ ledger_id: 3 }, { ledger_id: 2 }, { ledger_id: 1 }]);
    const out = await repo.searchLog(client, { limit: 2 });
    expect(out.rows.map((r) => r.ledger_id)).toEqual([3, 2]);
    expect(out.hasMore).toBe(true);
    expect(client.calls[0].params).toEqual([3]);
    expect(client.calls[0].sql).toMatch(/ORDER BY ledger_id DESC LIMIT \$1$/);
  });

  test("the period, the cursor and the search are all parameters", async () => {
    const client = fakeClient([]);
    await repo.searchLog(client, {
      q: "50%_off",
      from: "2026-11-10",
      to: "2026-12-11",
      before: "900",
      limit: 50,
      moduleKeys: ["MOD-64"],
    });
    const { sql, params } = client.calls[0];
    expect(sql).toContain("created_at >= $1::timestamptz");
    expect(sql).toContain("created_at < $2::timestamptz");
    expect(sql).toContain("ledger_id < $3::bigint");
    expect(sql).toContain("actor_name_snapshot ILIKE $4");
    expect(sql).toContain("upper(module_key::text) = ANY($5::text[])");
    expect(params[3]).toBe("%50\\%\\_off%");
    expect(params[4]).toEqual(["MOD-64"]);
    expect(params[5]).toBe(51);
    expect(sql).not.toContain("50%");
  });

  test("no search, no WHERE", async () => {
    const client = fakeClient([]);
    await repo.searchLog(client, { limit: 50 });
    expect(client.calls[0].sql).not.toContain("WHERE");
  });
});

describe("audit log names", () => {
  const ID_A = "11111111-1111-4111-8111-111111111111";
  const ID_B = "22222222-2222-4222-8222-222222222222";

  test("one query per record type, names mapped back to every row that cited them", async () => {
    const tenant = fakeClient((sql) => {
      if (/^SAVEPOINT|^RELEASE/.test(sql)) return [];
      if (sql.includes("FROM employee")) return [{ id: ID_A, label: "Awa  Mbarga", party: null }];
      if (sql.includes("FROM invoice")) return [{ id: ID_B, label: "FA-2026-0012", party: "Northwind" }];
      return [];
    });
    const req = { tenantDb: (fn) => fn(tenant), identityDb: (fn) => fn(tenant) };
    const out = await labelsFor(req, [`employee:${ID_A}`, `employee:${ID_A}`, `invoice:${ID_B}`, "auth:login", null]);
    expect(out.get(`employee:${ID_A}`)).toEqual({ label: "Awa Mbarga", noun: null });
    expect(out.get(`invoice:${ID_B}`)).toEqual({ label: "FA-2026-0012, Northwind", noun: "Invoice" });
    expect(out.has("auth:login")).toBe(false);
    const selects = tenant.calls.filter((c) => c.sql.startsWith("SELECT"));
    expect(selects).toHaveLength(2);
  });

  test("a type whose table is missing leaves the row unnamed and does not throw", async () => {
    const tenant = fakeClient([]);
    tenant.query = async (sql) => {
      tenant.calls.push({ sql });
      if (sql.startsWith("SELECT")) throw new Error('relation "employee" does not exist');
      return { rows: [] };
    };
    const req = { tenantDb: (fn) => fn(tenant), identityDb: (fn) => fn(tenant) };
    const out = await labelsFor(req, [`employee:${ID_A}`]);
    expect(out.size).toBe(0);
    expect(tenant.calls.some((c) => c.sql.startsWith("ROLLBACK TO SAVEPOINT"))).toBe(true);
  });
});
