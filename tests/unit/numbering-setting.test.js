"use strict";
/**
 * Settings › Document Numbering, the server side (Settings & Admin audit,
 * 15/12/2026; decisions D4 and D5).
 *
 *   DN-02/03  the read is per company and the prefix is the company's;
 *   DN-08     two series may not share a code;
 *   DN-09/D5  each company's next number, and a starting number while a
 *             series has issued nothing;
 *   DN-10     the operation file has no scheme;
 *   DN-14     a save merges, and the audit row has before and after.
 */

const service = require("../../src/modules/security/numbering_setting/numbering_setting.service");
const validator = require("../../src/modules/security/numbering_setting/numbering_setting.validator");

const E1 = "11111111-1111-4111-8111-111111111111";
const E2 = "22222222-2222-4222-8222-222222222222";

function fakeDb({ settings = {}, sequences = [] } = {}) {
  const state = {
    settings: { ...settings },
    sequences: sequences.map((r) => ({ ...r })),
    entities: [
      { entity_id: E1, code: "SLAS", legal_name: "Smart LS Agency", doc_prefix: "SLAS", timezone: null },
      { entity_id: E2, code: "SLTR", legal_name: "Smart LS Transit", doc_prefix: "SLTR", timezone: null },
    ],
    audits: [],
    calls: [],
  };
  const seqRow = (k, y, e) => state.sequences.find((r) => r.module_key === k && Number(r.year) === Number(y) && r.entity_id === e);
  const query = jest.fn(async (sql, p = []) => {
    const s = String(sql);
    state.calls.push(s);
    // As Postgres does outside a transaction (25P01): it is how `atomically` knows it must open one.
    if (/^SAVEPOINT /.test(s)) throw Object.assign(new Error("SAVEPOINT can only be used in transaction blocks"), { code: "25P01" });
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(s) || /pg_advisory_xact_lock/.test(s)) return { rows: [] };
    if (/SELECT key, value FROM setting WHERE section = \$1/.test(s)) {
      return { rows: Object.entries(state.settings).map(([key, value]) => ({ key, value })) };
    }
    if (/SELECT value FROM setting WHERE section = 'numbering' AND key = \$1/.test(s)) {
      return { rows: state.settings[p[0]] ? [{ value: state.settings[p[0]] }] : [] };
    }
    if (/SELECT value FROM setting WHERE section = \$1 AND key = \$2/.test(s)) {
      if (p[0] !== "numbering") return { rows: [] };
      return { rows: state.settings[p[1]] ? [{ value: state.settings[p[1]] }] : [] };
    }
    if (/INSERT INTO setting/.test(s)) {
      state.settings[p[1]] = JSON.parse(p[2]);
      return { rows: [{ section: p[0], key: p[1], value: state.settings[p[1]] }] };
    }
    if (/FROM corporate_entity WHERE is_active/.test(s)) return { rows: state.entities };
    if (/SELECT doc_prefix, timezone FROM corporate_entity/.test(s)) return { rows: state.entities.filter((e) => e.entity_id === p[0]) };
    if (/SELECT entity_id FROM corporate_entity WHERE entity_id = \$1 AND is_active/.test(s)) {
      return { rows: state.entities.filter((e) => e.entity_id === p[0]) };
    }
    if (/SELECT entity_id, year, seq, start_seq FROM doc_sequence/.test(s)) {
      return { rows: state.sequences.filter((r) => r.module_key === p[0]) };
    }
    if (/SELECT seq, start_seq FROM doc_sequence .* FOR UPDATE/.test(s)) {
      const r = seqRow(p[0], p[1], p[2]);
      return { rows: r ? [r] : [] };
    }
    if (/INSERT INTO doc_sequence .*start_seq/.test(s)) {
      const r = seqRow(p[0], p[1], p[2]);
      if (!r) {
        const row = { module_key: p[0], year: p[1], entity_id: p[2], seq: p[3], start_seq: p[4] };
        state.sequences.push(row);
        return { rows: [row] };
      }
      const base = r.start_seq !== null && r.start_seq !== undefined ? r.start_seq - 1 : 0;
      if (Number(r.seq) !== base) return { rows: [] };
      r.seq = p[3];
      r.start_seq = p[4];
      return { rows: [r] };
    }
    if (/INSERT INTO immutable_ledger/.test(s)) {
      state.audits.push({ action: p[4], before: (p[7] === null || p[7] === undefined) ? null : JSON.parse(p[7]), after: (p[8] === null || p[8] === undefined) ? null : JSON.parse(p[8]) });
      return { rows: [] };
    }
    return { rows: [] };
  });
  return { query, state };
}

beforeEach(() => jest.useFakeTimers({ now: new Date("2026-12-15T10:00:00Z") }));
afterEach(() => jest.useRealTimers());

describe("get: each company's next number (DN-09, D5)", () => {
  test("the company's prefix leads and the next number is the server's", async () => {
    const c = fakeDb({
      settings: { "MOD-51": { prefix: "INV", padding: 5, reset: "yearly", separator: "-" } },
      sequences: [{ module_key: "MOD-51", year: 2026, entity_id: E1, seq: 43, start_seq: null }],
    });
    const out = await service.get(c, "MOD-51");
    expect(out.scheme).toEqual({ code: "INV", padding: 5, reset: "yearly", separator: "-", year_digits: 4, year_joined: false });
    expect(out.scheme.prefix).toBeUndefined();
    const [a, b] = out.entities;
    expect(a).toMatchObject({ prefix: "SLAS", next_number: "SLAS-INV-2026-00044", issued_this_period: true, next: { yearly: 44, never: 1 } });
    expect(b).toMatchObject({ prefix: "SLTR", next_number: "SLTR-INV-2026-00001", issued_this_period: false });
  });

  test("the operation file has no scheme (DN-10)", async () => {
    await expect(service.get(fakeDb(), "MOD-29")).rejects.toMatchObject({ code: "NOT_NUMBERED" });
    await expect(service.get(fakeDb(), "MOD-999")).rejects.toMatchObject({ code: "UNKNOWN_SERIES" });
  });
});

describe("put: merge, guard and audit (DN-01, DN-08, DN-14)", () => {
  test("a partial save merges into what is stored and the audit has before and after", async () => {
    const c = fakeDb({ settings: { "MOD-51": { code: "INV", padding: 5 } } });
    await service.put(c, { moduleKey: "MOD-51", scheme: { padding: 6 }, actor: { user_id: "u1" } });
    expect(c.state.settings["MOD-51"]).toEqual({ code: "INV", padding: 6 });
    const a = c.state.audits.find((x) => x.action === "numbering.scheme.updated");
    expect(a.before.stored).toEqual({ code: "INV", padding: 5 });
    expect(a.after.stored).toEqual({ code: "INV", padding: 6 });
  });

  test("a legacy stored prefix is folded into the code and dropped on save", async () => {
    const c = fakeDb({ settings: { "MOD-51": { prefix: "INV", padding: 5, reset: "yearly", separator: "-" } } });
    await service.put(c, { moduleKey: "MOD-51", scheme: { padding: 4 } });
    expect(c.state.settings["MOD-51"]).toEqual({ code: "INV", padding: 4, reset: "yearly", separator: "-" });
  });

  test("an empty code is stored as empty, not dropped (DN-01)", async () => {
    const c = fakeDb();
    await service.put(c, { moduleKey: "MOD-46", scheme: { code: "", padding: 4, reset: "yearly", separator: "-" } });
    expect(c.state.settings["MOD-46"].code).toBe("");
  });

  test("a code another series prints is refused (DN-08)", async () => {
    const c = fakeDb();
    await expect(service.put(c, { moduleKey: "MOD-52", scheme: { code: "inv" } })).rejects.toMatchObject({
      code: "CODE_IN_USE", status: 409, details: { module_key: "MOD-51" },
    });
    expect(c.state.settings["MOD-52"]).toBeUndefined();
    expect(c.state.calls).toContain("ROLLBACK");
  });

  test("the route refuses a prefix, monthly and padding 0, naming the field (DN-07, DN-16)", () => {
    const next = jest.fn();
    validator.put({ body: { scheme: { prefix: "INV" } } }, {}, next);
    const err = next.mock.calls[0][0];
    expect(err.status).toBe(422);
    expect(err.details.prefix[0]).toMatch(/Document Prefix/);
    expect(err.message).not.toBe("Invalid body");
    for (const bad of [{ reset: "monthly" }, { padding: 0 }, { padding: 11 }, { code: "THIRTEENCHARS" }]) {
      const n = jest.fn();
      validator.put({ body: { scheme: bad } }, {}, n);
      expect(n.mock.calls[0][0]).toMatchObject({ status: 422 });
    }
  });

  test("the AI's set_numbering_scheme merges too (DN-14)", async () => {
    const manifest = require("../../src/modules/security/numbering_setting/numbering_setting.ai");
    const c = fakeDb({ settings: { "MOD-60": { code: "BC", separator: "/" } } });
    await manifest.writes[0].service(c, { module_key: "MOD-60", scheme: { padding: 5 } }, { user_id: "u1" });
    expect(c.state.settings["MOD-60"]).toEqual({ code: "BC", separator: "/", padding: 5 });
  });
});

describe("setStart: a series' starting number (D5)", () => {
  test("sets it while nothing is issued, and audits before and after", async () => {
    const c = fakeDb();
    const out = await service.setStart(c, { moduleKey: "MOD-51", entityId: E1, start: 100, actor: { user_id: "u1" } });
    expect(out.entities[0]).toMatchObject({ next_number: "SLAS-INV-2026-0100", start_seq: 100, issued_this_period: false });
    const a = c.state.audits.find((x) => x.action === "numbering.start.set");
    expect(a.before).toBeNull();
    expect(a.after).toMatchObject({ seq: 99, start_seq: 100, first_number: "SLAS-INV-2026-0100" });
  });

  test("may be corrected before the first number is issued", async () => {
    const c = fakeDb({ sequences: [{ module_key: "MOD-51", year: 2026, entity_id: E1, seq: 99, start_seq: 100 }] });
    const out = await service.setStart(c, { moduleKey: "MOD-51", entityId: E1, start: 200 });
    expect(out.entities[0].next_number).toBe("SLAS-INV-2026-0200");
  });

  test("is refused once the series has issued a number this year", async () => {
    const c = fakeDb({ sequences: [{ module_key: "MOD-51", year: 2026, entity_id: E1, seq: 100, start_seq: 100 }] });
    await expect(service.setStart(c, { moduleKey: "MOD-51", entityId: E1, start: 5 })).rejects.toMatchObject({ code: "SERIES_STARTED", status: 409 });
    expect(c.state.sequences[0].seq).toBe(100);
  });

  test("an allocation that lands first wins: the write is conditional", async () => {
    const c = fakeDb();
    const real = c.query.getMockImplementation();
    c.query.mockImplementation(async (sql, p) => {
      // The row appears (seq 1) between the locked read and the upsert.
      if (/INSERT INTO doc_sequence .*start_seq/.test(String(sql))) {
        c.state.sequences.push({ module_key: p[0], year: p[1], entity_id: p[2], seq: 1, start_seq: null });
      }
      return real(sql, p);
    });
    await expect(service.setStart(c, { moduleKey: "MOD-51", entityId: E1, start: 50 })).rejects.toMatchObject({ code: "SERIES_STARTED" });
  });

  test("the starting number is validated by the shared schema", () => {
    const n = jest.fn();
    validator.start({ body: { entity_id: E1, start: 0 } }, {}, n);
    expect(n.mock.calls[0][0]).toMatchObject({ status: 422 });
  });
});
