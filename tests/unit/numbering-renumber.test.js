"use strict";
/**
 * Renumbering client codes already given (launch review, NUM-02): the list a
 * person reads first, what it refuses, and that what is applied is what was
 * read. The SQL itself runs against a real database in
 * tests/integration/numbering-renumber.test.js.
 */
const renumber = require("../../src/modules/security/numbering_setting/numbering_setting.renumber");
const service = require("../../src/modules/security/numbering_setting/numbering_setting.service");

const E1 = "11111111-1111-4111-8111-111111111111";
const E2 = "22222222-2222-4222-8222-222222222222";
const SCHEME = { code: "CL", padding: 3, reset: "yearly", separator: "-", year_digits: 2, year_joined: true };

const client = (n, over = {}) => ({
  client_id: `c${n}`, ref: `ACME-CLI-000${n}`, name: `Client ${n}`, entity_id: E1, merged_into_id: null,
  created_at: new Date(`2026-0${n}-10T09:00:00Z`), ...over,
});

function fakeDb({ clients = [], printed = [], scheme = SCHEME, counters = [], entities } = {}) {
  const calls = [];
  const companies = entities || [
    { entity_id: E1, doc_prefix: "ACME", timezone: "Africa/Douala" },
    { entity_id: E2, doc_prefix: "BETA", timezone: "Africa/Douala" },
  ];
  const query = jest.fn(async (sql, p = []) => {
    const s = String(sql).replace(/\s+/g, " ").trim();
    calls.push({ sql: s, params: p });
    if (/^SAVEPOINT/.test(s)) throw Object.assign(new Error("no transaction"), { code: "25P01" });
    if (/FROM client_master ORDER BY created_at/.test(s)) return { rows: clients };
    if (/FROM costing c/.test(s)) return { rows: printed };
    if (/SELECT entity_id FROM corporate_entity WHERE is_active IS NOT false ORDER BY/.test(s)) return { rows: companies.slice(0, 1) };
    if (/SELECT entity_id FROM corporate_entity WHERE is_active/.test(s)) return { rows: companies };
    if (/SELECT doc_prefix, timezone FROM corporate_entity/.test(s)) return { rows: companies.filter((e) => e.entity_id === p[0]) };
    if (/SELECT value FROM setting WHERE section = 'numbering'/.test(s)) return { rows: scheme ? [{ value: scheme }] : [] };
    if (/SELECT entity_id, year, seq, start_seq FROM doc_sequence/.test(s)) return { rows: counters };
    return { rows: [] };
  });
  return { query, calls };
}
const codes = (out) => out.rows.map((r) => r.to);

describe("the list", () => {
  it("numbers clients in the order they were created, each year from 001", async () => {
    const db = fakeDb({
      clients: [
        client(1, { created_at: new Date("2025-11-02T09:00:00Z") }),
        client(2, { created_at: new Date("2026-01-05T09:00:00Z") }),
        client(3, { created_at: new Date("2026-02-05T09:00:00Z") }),
        client(4, { created_at: new Date("2027-01-04T09:00:00Z") }),
      ],
    });
    const out = await renumber.preview(db, "MOD-03");
    expect(codes(out)).toEqual(["ACME-CL25-001", "ACME-CL26-001", "ACME-CL26-002", "ACME-CL27-001"]);
    expect(out).toMatchObject({ changes: 4, kept: 0 });
    expect(out.rows[0]).toMatchObject({ from: "ACME-CLI-0001", name: "Client 1" });
  });

  it("the year is the company's own: 23:30 UTC on 31 December is already January in Douala", async () => {
    const db = fakeDb({ clients: [client(1, { created_at: new Date("2026-12-31T23:30:00Z") })] });
    expect(codes(await renumber.preview(db, "MOD-03"))).toEqual(["ACME-CL27-001"]);
  });

  it("each company counts on its own, and a client with none follows the group's", async () => {
    const db = fakeDb({ clients: [client(1), client(2, { entity_id: E2 }), client(3, { entity_id: null })] });
    expect(codes(await renumber.preview(db, "MOD-03"))).toEqual(["ACME-CL26-001", "BETA-CL26-001", "ACME-CL26-002"]);
  });

  it("starts from the series' starting number when it has one", async () => {
    const db = fakeDb({ clients: [client(1), client(2)], counters: [{ entity_id: E1, year: 2026, seq: 60, start_seq: 50 }] });
    expect(codes(await renumber.preview(db, "MOD-03"))).toEqual(["ACME-CL26-050", "ACME-CL26-051"]);
  });

  it("changes nothing when it is only read", async () => {
    const db = fakeDb({ clients: [client(1)] });
    await renumber.preview(db, "MOD-03");
    expect(db.calls.filter((c) => /\b(INSERT|UPDATE|DELETE|BEGIN)\b/.test(c.sql))).toEqual([]);
  });

  it("only client codes: an issued paper keeps its number", async () => {
    await expect(renumber.preview(fakeDb(), "MOD-51")).rejects.toMatchObject({ code: "NOT_RENUMBERED", status: 422 });
    expect(renumber.isRenumberable("MOD-04")).toBe(false);
  });
});

describe("what is refused", () => {
  it("a code printed on an issued costing stays, and the list says which", async () => {
    const db = fakeDb({ clients: [client(1), client(2), client(3)], printed: [{ client_id: "c2", doc_number: "ACME-CST-2026-0009" }] });
    const out = await renumber.preview(db, "MOD-03");
    expect(codes(out)).toEqual(["ACME-CL26-001", "ACME-CLI-0002", "ACME-CL26-002"]);
    expect(out.rows[1].kept).toEqual({ reason: "PRINTED", on: "ACME-CST-2026-0009" });
    expect(out).toMatchObject({ changes: 2, kept: 1 });
  });

  it("nobody is given a code that was kept, now or later", async () => {
    // Client 3 already reads the new way and is on a paper; 002 is its.
    const db = fakeDb({
      clients: [client(1), client(2), client(3, { ref: "ACME-CL26-002" }), client(4)],
      printed: [{ client_id: "c3", doc_number: null }],
    });
    expect(codes(await renumber.preview(db, "MOD-03"))).toEqual(["ACME-CL26-001", "ACME-CL26-003", "ACME-CL26-002", "ACME-CL26-004"]);

    const later = fakeDb({ clients: [client(1), client(2, { ref: "ACME-CL26-007" })], printed: [{ client_id: "c2", doc_number: null }] });
    const { counters } = await renumber.build(later, "MOD-03");
    expect(counters).toEqual([{ entity_id: E1, year: 2026, seq: 7 }]);
  });

  it("a merged duplicate keeps its code and is not listed", async () => {
    const db = fakeDb({ clients: [client(1, { merged_into_id: "c2", ref: "ACME-CL26-001" }), client(2)] });
    const out = await renumber.preview(db, "MOD-03");
    expect(out.rows).toHaveLength(1);
    expect(codes(out)).toEqual(["ACME-CL26-002"]);
  });

  it("two companies that print the same prefix never share a code", async () => {
    const same = [{ entity_id: E1, doc_prefix: "ACME", timezone: "UTC" }, { entity_id: E2, doc_prefix: "ACME", timezone: "UTC" }];
    const db = fakeDb({ clients: [client(1), client(2, { entity_id: E2 })], entities: same });
    expect(codes(await renumber.preview(db, "MOD-03"))).toEqual(["ACME-CL26-001", "ACME-CL26-002"]);
  });
});

describe("applying it", () => {
  const written = (db) => db.calls.filter((c) => /^(INSERT|UPDATE|DELETE)/.test(c.sql)).map((c) => c.sql);

  it("applies exactly the list that was read, and records old and new for each client", async () => {
    const setup = { clients: [client(1), client(2)] };
    const { plan } = await renumber.preview(fakeDb(setup), "MOD-03");
    const db = fakeDb(setup);
    await expect(renumber.apply(db, { key: "MOD-03", plan, actor: { user_id: "u1" } })).resolves.toEqual({ renumbered: 2 });

    const sql = written(db);
    const cleared = sql.findIndex((s) => /UPDATE client_master SET ref = NULL/.test(s));
    const given = sql.findIndex((s) => /UPDATE client_master c SET ref = m.ref/.test(s));
    expect(cleared).toBeGreaterThan(-1);
    expect(given).toBeGreaterThan(cleared);
    expect(sql.some((s) => /INSERT INTO party_alias/.test(s) && /FORMER_CODE/.test(s))).toBe(true);
    expect(db.calls[db.calls.length - 1].sql).toBe("COMMIT");

    const audits = db.calls.filter((c) => /INSERT INTO immutable_ledger/.test(c.sql));
    expect(audits).toHaveLength(3);
    expect(JSON.stringify(audits[0].params)).toMatch(/ACME-CLI-0001.*ACME-CL26-001/);
  });

  it("refuses a list that changed since it was read, and writes no code", async () => {
    const { plan } = await renumber.preview(fakeDb({ clients: [client(1)] }), "MOD-03");
    const db = fakeDb({ clients: [client(1), client(2)] });
    await expect(renumber.apply(db, { key: "MOD-03", plan })).rejects.toMatchObject({ code: "RENUMBER_CHANGED", status: 409 });
    expect(written(db).some((s) => /client_master/.test(s))).toBe(false);
    expect(db.calls[db.calls.length - 1].sql).toBe("ROLLBACK");
  });

  it("pressing it twice changes nothing the second time", async () => {
    const setup = { clients: [client(1, { ref: "ACME-CL26-001" })] };
    const { plan, changes } = await renumber.preview(fakeDb(setup), "MOD-03");
    expect(changes).toBe(0);
    await expect(renumber.apply(fakeDb(setup), { key: "MOD-03", plan })).rejects.toMatchObject({ code: "NOTHING_TO_RENUMBER" });
  });

  it("holds the counters before it reads the clients", async () => {
    const setup = { clients: [client(1)] };
    const { plan } = await renumber.preview(fakeDb(setup), "MOD-03");
    const db = fakeDb(setup);
    await renumber.apply(db, { key: "MOD-03", plan });
    const at = (re) => db.calls.findIndex((c) => re.test(c.sql));
    expect(at(/FROM doc_sequence .*FOR UPDATE/)).toBeLessThan(at(/FROM client_master ORDER BY/));
    expect(at(/FROM doc_sequence .*FOR UPDATE/)).toBeGreaterThan(-1);
  });
});

describe("who may do it", () => {
  const { router } = require("../../src/modules/security/numbering_setting/numbering_setting.routes");
  it("both routes ask for more than reading the settings", () => {
    const layers = router.stack.filter((l) => l.route && l.route.path === "/:moduleKey/renumber");
    expect(layers.map((l) => Object.keys(l.route.methods)[0]).sort()).toEqual(["get", "post"]);
    // settings edit + client edit, then the handler (and the body check on post)
    expect(layers.map((l) => l.route.stack.length).sort()).toEqual([3, 4]);
  });
  it("the assistant cannot renumber", () => {
    const manifest = require("../../src/modules/security/numbering_setting/numbering_setting.ai");
    expect([...manifest.reads, ...manifest.writes].map((a) => a.key).join()).not.toMatch(/renumber/);
  });
  it("the settings read says which series can be", async () => {
    expect(service.renumberPreview).toBeInstanceOf(Function);
    const db = fakeDb();
    expect((await service.get(db, "MOD-03")).can_renumber).toBe(true);
    expect((await service.get(db, "MOD-51")).can_renumber).toBe(false);
  });
});
