"use strict";
// The Audit Log's server side (USR-10..13): a period, a search run on the
// server, Load More by keyset, and names instead of UUIDs.

const repo = require("../../src/modules/security/audit_ledger/audit_ledger.repo");
const { labelsFor, refsNamed } = require("../../src/modules/security/audit_ledger/entity-label");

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

  test("the records and people named by the search are parameters too", async () => {
    const client = fakeClient([]);
    await repo.searchLog(client, {
      q: "Nadège",
      limit: 50,
      entityRefs: ["app_user:u-1", "user_capability:u-1"],
      actorIds: ["u-1"],
    });
    const { sql, params } = client.calls[0];
    expect(sql).toContain("entity_ref = ANY($2::text[])");
    expect(sql).toContain("actor_user_id::text = ANY($3::text[])");
    expect(params[1]).toEqual(["app_user:u-1", "user_capability:u-1"]);
    expect(params[2]).toEqual(["u-1"]);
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

  test("a change waiting for approval keeps the French the server wrote with it", async () => {
    const summary = "Client · Acme · Credit limit: None to 1,500,000";
    const summaryFr = "Client · Acme · Plafond de crédit : 1 500 000 (avant : aucun)";
    const tenant = fakeClient((sql) => (/^SELECT/.test(sql) ? [{ id: ID_A, label: summary, label_fr: sql.includes("(t.summary_fr)::text AS label_fr") ? summaryFr : null, party: null }] : []));
    const req = { tenantDb: (fn) => fn(tenant), identityDb: (fn) => fn(tenant) };
    const out = await labelsFor(req, [`party_change:${ID_A}`]);
    expect(out.get(`party_change:${ID_A}`)).toEqual({ label: summary, noun: "Change", label_fr: summaryFr });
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

// Found filming Control (16/12/2026): the ledger holds ids, and the actor's
// name snapshot is mostly empty, so searching "Nadège" found neither what was
// done to her access nor what she did. The search now matches names.
describe("audit log search by name", () => {
  const NADEGE = "33333333-3333-4333-8333-333333333333";
  const CLIENT = "44444444-4444-4444-8444-444444444444";

  function dbs() {
    const identity = fakeClient((sql, p) => (/FROM app_user/.test(sql) && /Nad/.test(p[0]) ? [{ id: NADEGE }] : []));
    const tenant = fakeClient((sql, p) => (/FROM client_master/.test(sql) && /Brass/.test(p[0]) ? [{ id: CLIENT }] : []));
    return { identity, tenant, req: { identityDb: (fn) => fn(identity), tenantDb: (fn) => fn(tenant) } };
  }

  test("a person: every ref that points at them, and their id as the one who acted", async () => {
    const { req, identity } = dbs();
    const out = await refsNamed(req, "Nadège");
    expect(out.refs).toEqual(expect.arrayContaining([`app_user:${NADEGE}`, `user_capability:${NADEGE}`]));
    expect(out.userIds).toEqual([NADEGE]);
    const select = identity.calls.find((c) => /FROM app_user/.test(c.sql));
    expect(select.params).toEqual(["%Nadège%"]);
    // One query per table, however many prefixes point at it.
    expect(identity.calls.filter((c) => /FROM app_user/.test(c.sql))).toHaveLength(1);
  });

  test("a client: both prefixes its writers use", async () => {
    const { req } = dbs();
    const out = await refsNamed(req, "Brasseries");
    expect(out.refs).toEqual(expect.arrayContaining([`client:${CLIENT}`, `client_master:${CLIENT}`]));
    expect(out.userIds).toEqual([]);
  });

  test("one letter asks nothing, and a missing table does not throw", async () => {
    const { req, identity, tenant } = dbs();
    expect(await refsNamed(req, "N")).toEqual({ refs: [], userIds: [] });
    expect(identity.calls.length + tenant.calls.length).toBe(0);
    const broken = fakeClient([]);
    broken.query = async (sql) => {
      if (sql.startsWith("SELECT")) throw new Error("relation does not exist");
      return { rows: [] };
    };
    const out = await refsNamed({ identityDb: (fn) => fn(broken), tenantDb: (fn) => fn(broken) }, "Serge");
    expect(out).toEqual({ refs: [], userIds: [] });
  });
});
