"use strict";

/**
 * An outbound order takes its number when it is released (D1, owner,
 * 31/12/2026: every paper gets its number at approval), against a real tenant:
 * once, by whichever way it is released, for the company whose goods they are,
 * and never before. The orders released before this are numbered by migration
 * 16730, in the order they were released, exactly as the allocator would have.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise. Everything happens in one transaction that is rolled back.
 */

const fs = require("fs");
const path = require("path");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;
const MIGRATION = path.join(__dirname, "..", "..", "migrations", "tenant", "16730_outbound_order_number.sql");
const ACTOR = { user_id: null };

d("The number of an outbound order", () => {
  const outbound = require("../../src/modules/wms/outbound/outbound.service");
  const numbering = require("../../src/services/documents/numbering.service");
  const unnumbered = require("../../src/shared/records/unnumbered-paper");
  let pool;
  let c;
  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];
  const empty = (data = {}) => outbound.create(c, { data, actor: ACTOR });
  const make = async (data = {}) => {
    const order = await empty(data);
    await outbound.addLine(c, { orderId: order.outbound_order_id, data: { qty: 1 }, actor: ACTOR }).catch((e) => {
      if (e.code !== "ORDER_LOCKED") throw e; // made already released
    });
    return order;
  };
  const to = (o, ...steps) => steps.reduce((p, status) => p.then(() => outbound.setStatus(c, { id: o.outbound_order_id, status, actor: ACTOR })), Promise.resolve());
  const release = (o) => to(o, "PICKING", "PACKED", "DISPATCHED");
  const company = (name, prefix, timezone = null) =>
    one("INSERT INTO corporate_entity (code, legal_name, doc_prefix, timezone, created_at) VALUES ($1, $2, $3, $4, now() + interval '1 day') RETURNING entity_id", [prefix, name, prefix, timezone]);
  const clientOf = (name, entity) => one("INSERT INTO client_master (name, entity_id) VALUES ($1, $2) RETURNING client_id", [name, entity]);
  const scheme = (value) => c.query("INSERT INTO setting (section, key, value) VALUES ('numbering', 'MOD-36', $1::jsonb) ON CONFLICT (section, key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(value)]);

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
  });
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });

  let ours;
  let client;
  beforeEach(async () => {
    await c.query("BEGIN");
    await c.query("DELETE FROM setting WHERE section = 'numbering' AND key = 'MOD-36'");
    ours = (await company("CI Outbound Company", "CIOUT")).entity_id;
    client = (await clientOf("CI Outbound Client", ours)).client_id;
  });
  afterEach(() => c.query("ROLLBACK"));

  test("none while it is picked and packed, one when it is dispatched, and the same for life", async () => {
    const order = await make({ client_id: client });
    expect(order.doc_number).toBeNull();
    expect(await to(order, "PICKING", "PACKED")).toMatchObject({ status: "PACKED", doc_number: null });
    const year = await numbering.yearFor(c, null, ours);
    const gone = await to(order, "DISPATCHED");
    expect(gone).toMatchObject({ doc_number: `CIOUT-OUT-${year}-0001`, dispatched_at: expect.any(Date) });

    // Pressed twice: refused, and no number is used up.
    await expect(to(order, "DISPATCHED")).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    expect((await release(await make({ client_id: client }))).doc_number).toBe(`CIOUT-OUT-${year}-0002`);
  });

  test("with no goods on it, it is neither packed nor dispatched, and no number is used up", async () => {
    const order = await empty({ client_id: client });
    const change = (patch) => outbound.update(c, { id: order.outbound_order_id, patch, actor: ACTOR });
    await to(order, "PICKING");
    const none = { code: "ORDER_EMPTY", message: "This order has no goods yet. Add at least one line first." };
    await expect(to(order, "PACKED")).rejects.toMatchObject(none);
    await expect(change({ status: "DISPATCHED" })).rejects.toMatchObject(none);
    expect((await c.query("SELECT 1 FROM doc_sequence WHERE module_key = 'MOD-36' AND entity_id = $1", [ours])).rows).toEqual([]);
    await outbound.addLine(c, { orderId: order.outbound_order_id, data: { qty: 1 }, actor: ACTOR });
    expect(await to(order, "PACKED", "DISPATCHED")).toMatchObject({ status: "DISPATCHED", doc_number: expect.stringMatching(/-0001$/) });
  });

  test("a cancelled order never takes one", async () => {
    const order = await make({ client_id: client });
    expect((await to(order, "CANCELLED")).doc_number).toBeNull();
    expect((await c.query("SELECT 1 FROM doc_sequence WHERE module_key = 'MOD-36' AND entity_id = $1", [ours])).rows).toEqual([]);
  });

  test("released by a change or as it is made, it is numbered and dated the same", async () => {
    const order = await make({ client_id: client });
    const change = (patch) => outbound.update(c, { id: order.outbound_order_id, patch, actor: ACTOR });
    expect((await change({ status: "PACKED" })).doc_number).toBeNull();
    const first = await change({ status: "DISPATCHED" });
    expect(first).toMatchObject({ doc_number: expect.stringMatching(/^CIOUT-OUT-\d{4}-0001$/), dispatched_at: expect.any(Date) });
    // Changed again, or brought back and released again: the number it has.
    expect(await change({ status: "DISPATCHED" })).toMatchObject({ doc_number: first.doc_number, dispatched_at: first.dispatched_at });
    await change({ status: "PACKED" });
    expect((await to(order, "DISPATCHED")).doc_number).toBe(first.doc_number);
    expect(await make({ client_id: client, status: "DISPATCHED" })).toMatchObject({ doc_number: expect.stringMatching(/-0002$/), dispatched_at: expect.any(Date) });
  });

  test("for its file's company, then its client's", async () => {
    const other = (await company("CI Other Company", "CIOTH")).entity_id;
    const file = await one("INSERT INTO dossier (entity_id, client_id, ref, status) VALUES ($1, $2, 'CI-OUT-26-1', 'OPEN') RETURNING dossier_id", [other, client]);
    expect((await release(await make({ client_id: client, dossier_id: file.dossier_id }))).doc_number).toMatch(/^CIOTH-OUT-/);
    expect((await release(await make({ client_id: client }))).doc_number).toMatch(/^CIOUT-OUT-/);
    expect((await release(await make())).doc_number).toMatch(/-OUT-\d{4}-\d{4}$/);
  });

  test("the company's own scheme of Document Numbering", async () => {
    await scheme({ code: "BS", padding: 3, separator: "/", year_digits: 2, year_joined: true });
    expect((await release(await make({ client_id: client }))).doc_number).toMatch(/^CIOUT\/BS\d{2}\/001$/);
  });

  test("the list and the search find it by its number; before that it goes by its file and its client", async () => {
    const file = await one("INSERT INTO dossier (entity_id, client_id, ref, status) VALUES ($1, $2, 'CI-OUT-26-2', 'OPEN') RETURNING dossier_id", [ours, client]);
    const order = await make({ dossier_id: file.dossier_id });
    const search = require("../../src/modules/wms/outbound/outbound.search");
    const found = (term) => search.search(c, { folded: term.toLowerCase(), limit: 5, fuzzy: false });
    expect(await found("ci-out-26-2")).toMatchObject([
      { ref: null, title: "Outbound order for CI-OUT-26-2, CI Outbound Client", title_fr: "Ordre de sortie pour CI-OUT-26-2, CI Outbound Client" },
    ]);
    const { doc_number } = await release(order);
    expect(await found(doc_number)).toMatchObject([{ ref: doc_number, title: doc_number, title_fr: doc_number, sub: "CI Outbound Client · CI-OUT-26-2" }]);
    expect((await outbound.list(c, { q: doc_number.toLowerCase() })).map((o) => o.outbound_order_id)).toEqual([order.outbound_order_id]);
    expect(await outbound.list(c, { q: "no-such-number" })).toHaveLength(0);
  });

  test("with neither a file nor a client it is an outbound order, and never a piece of its id", async () => {
    const order = await make();
    const { called } = await one(
      `SELECT ${unnumbered.nameOf("outbound")} AS called FROM outbound_order t LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id LEFT JOIN client_master c ON c.client_id = t.client_id WHERE t.outbound_order_id = $1`,
      [order.outbound_order_id],
    );
    expect(called).toBe("Outbound order");
  });

  describe("the orders released before they were numbered (migration 16730)", () => {
    const old = (at, { status = "DISPATCHED", of = client } = {}) =>
      one("INSERT INTO outbound_order (client_id, status, created_at, dispatched_at) VALUES ($1, $2, '2025-01-01', $3) RETURNING outbound_order_id", [of, status, at]);
    const numberOf = async (o) => (await one("SELECT doc_number FROM outbound_order WHERE outbound_order_id = $1", [o.outbound_order_id])).doc_number;
    const migrate = () => c.query(fs.readFileSync(MIGRATION, "utf8"));
    /** What the allocator gives the same releases, in the same order, on counters nobody has used. */
    const asAllocated = async (releases) => {
      await c.query("SAVEPOINT allocated");
      const out = [];
      for (const date of releases) out.push((await numbering.allocate(c, { moduleKey: "MOD-36", entityId: ours, date: new Date(date) })).number);
      await c.query("ROLLBACK TO SAVEPOINT allocated");
      return out;
    };

    test("in the order of their release, each in its year, and only the released ones", async () => {
      const last = await old("2026-03-02T09:00:00Z");
      const second = await old("2025-11-20T09:00:00Z");
      const first = await old("2025-02-10T09:00:00Z");
      const open = await old(null, { status: "PACKED" });
      const dropped = await old(null, { status: "CANCELLED" });
      await migrate();
      expect(await Promise.all([first, second, last, open, dropped].map(numberOf))).toEqual(["CIOUT-OUT-2025-0001", "CIOUT-OUT-2025-0002", "CIOUT-OUT-2026-0001", null, null]);

      // Again: nothing moves, and the next release goes on from there.
      await migrate();
      expect(await numberOf(last)).toBe("CIOUT-OUT-2026-0001");
      expect((await numbering.allocate(c, { moduleKey: "MOD-36", entityId: ours, date: "2026-12-31" })).number).toBe("CIOUT-OUT-2026-0002");
    });

    const releases = ["2025-06-01T10:00:00Z", "2025-12-31T23:30:00Z", "2026-06-01T10:00:00Z"];
    test.each([
      ["nothing saved", null],
      ["every setting of it", { code: "BS", padding: 3, separator: "/", year_digits: 2, year_joined: true }],
      ["one counter that never starts again", { code: "OUT", padding: 5, reset: "never", separator: "-" }],
      ["no code", { code: "", padding: 4, separator: "" }],
      ["a prefix of before, which was the code", { prefix: "SORT", code: "", padding: 5 }],
      ["a prefix of before, which was not", { prefix: "SORT", padding: 2, reset: "monthly" }],
      ["the generic prefix of before", { prefix: "DOC", code: "" }],
    ])("as the allocator writes them: %s", async (_what, value) => {
      if (value) await scheme(value);
      const orders = [];
      for (const at of releases) orders.push(await old(at));
      const expected = await asAllocated(releases);
      await migrate();
      expect(await Promise.all(orders.map(numberOf))).toEqual(expected);
    });

    test("the year is the company's, in its own time zone", async () => {
      const east = (await company("CI Eastern Company", "CIEST", "Asia/Dubai")).entity_id;
      const order = await old("2025-12-31T21:30:00Z", { of: (await clientOf("CI Eastern Client", east)).client_id });
      await migrate();
      expect(await numberOf(order)).toBe("CIEST-OUT-2026-0001");
    });
  });
});
