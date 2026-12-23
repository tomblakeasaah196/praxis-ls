"use strict";
/**
 * Renumbering client codes against the real tenant schema (launch review,
 * NUM-02): codes that change places under a UNIQUE column, the code printed on
 * an approved costing, the old code still found by the list and the search
 * box, the assistant's card, and the next new client.
 *
 * Every test runs inside a transaction it rolls back. Needs DATABASE_URL
 * (search_path = the tenant schema) and TEST_ENTITY_ID (the CI fixture).
 */
const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("renumbering client codes (real Postgres)", () => {
  const entityId = process.env.TEST_ENTITY_ID;
  const actor = { user_id: null };
  let pool;
  let service;
  let numbering;
  let clientRepo;
  let search;

  beforeAll(() => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    service = require("../../src/modules/security/numbering_setting/numbering_setting.service");
    numbering = require("../../src/services/documents/numbering.service");
    clientRepo = require("../../src/modules/master/client_master/client_master.repo");
    search = require("../../src/modules/master/client_master/client_master.search").find((p) => p.type === "client");
  });
  afterAll(async () => {
    if (pool) await pool.end();
  });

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

  /** The series as the owner sets it, and four clients of two years. */
  async function fixture(c) {
    await service.put(c, { moduleKey: "MOD-03", scheme: { code: "ZCL", padding: 3, reset: "yearly", separator: "-", year_digits: 2, year_joined: true }, actor });
    const prefix = (await numbering.schemeFor(c, "MOD-03", entityId)).prefix;
    const add = async (name, ref, at) => (await c.query(
      "INSERT INTO client_master (name, ref, entity_id, created_at) VALUES ($1, $2, $3, $4) RETURNING client_id",
      [name, ref, entityId, at],
    )).rows[0].client_id;
    // 1998 and 1999: years no other row of the fixture has.
    const first = await add("Renumber One", "OLD-0001", "1998-02-01T10:00:00Z");
    // Already reads like the code the first one is to take: they change places.
    const second = await add("Renumber Two", `${prefix}-ZCL98-001`, "1998-03-01T10:00:00Z");
    const printed = await add("Renumber Printed", "OLD-0003", "1998-04-01T10:00:00Z");
    const nextYear = await add("Renumber Next Year", "OLD-0004", "1999-01-05T10:00:00Z");
    const { rows: [file] } = await c.query(
      "INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1, $2, $3, 'OPEN') RETURNING dossier_id",
      [`RENUM-${Date.now()}`, entityId, printed],
    );
    await c.query("INSERT INTO costing (dossier_id, doc_number, status) VALUES ($1, 'CST-RENUM-1', 'APPROVED_LOCKED')", [file.dossier_id]);
    return { prefix, first, second, printed, nextYear };
  }
  const refOf = async (c, id) => (await c.query("SELECT ref FROM client_master WHERE client_id = $1", [id])).rows[0].ref;

  it("gives the codes that were shown, keeps the printed one, and the old code still finds the client", async () => {
    await inTx(async (c) => {
      const f = await fixture(c);
      await c.query(
        "WITH d AS (INSERT INTO ai_document (source_kind, source_ref, title) VALUES ('client', 'client:OLD-0001', 'Client Renumber One') RETURNING ai_document_id) " +
          "INSERT INTO ai_chunk (ai_document_id, chunk_no, content) SELECT ai_document_id, 0, 'Client Renumber One (ref OLD-0001)' FROM d",
      );

      const list = await service.renumberPreview(c, "MOD-03");
      const shown = (id) => list.rows.find((r) => r.client_id === id);
      expect(shown(f.first)).toMatchObject({ from: "OLD-0001", to: `${f.prefix}-ZCL98-001` });
      expect(shown(f.second)).toMatchObject({ from: `${f.prefix}-ZCL98-001`, to: `${f.prefix}-ZCL98-002` });
      expect(shown(f.printed)).toMatchObject({ from: "OLD-0003", to: "OLD-0003", kept: { reason: "PRINTED", on: "CST-RENUM-1" } });
      expect(shown(f.nextYear).to).toBe(`${f.prefix}-ZCL99-001`);
      expect(await refOf(c, f.first)).toBe("OLD-0001");

      const out = await service.renumberApply(c, { moduleKey: "MOD-03", plan: list.plan, actor });
      expect(out.renumbered).toBe(list.changes);
      for (const id of [f.first, f.second, f.printed, f.nextYear]) expect(await refOf(c, id)).toBe(shown(id).to);

      // Found by the code it had: the Clients list, and the search box.
      const listed = await clientRepo.listPaged(c, { q: "OLD-0001" });
      expect(listed.rows.map((r) => r.client_id)).toEqual([f.first]);
      const hits = await search.search(c, { folded: "old-0001", limit: 5, fuzzy: false });
      expect(hits.map((h) => h.id)).toEqual([f.first]);
      expect(hits[0].ref).toBe(`${f.prefix}-ZCL98-001`);

      // The assistant's card follows the client.
      const card = (await c.query(
        "SELECT d.source_ref, k.content FROM ai_document d JOIN ai_chunk k USING (ai_document_id) WHERE d.title = 'Client Renumber One'",
      )).rows;
      expect(card).toEqual([{ source_ref: `client:${f.prefix}-ZCL98-001`, content: `Client Renumber One (ref ${f.prefix}-ZCL98-001)` }]);

      // Each client's history has the old code and the new one.
      const trail = (await c.query("SELECT before_json AS before, after_json AS after FROM immutable_ledger WHERE entity_ref = $1 AND action = 'client.renumbered'", ["client:" + f.first])).rows;
      expect(trail).toEqual([{ before: { ref: "OLD-0001" }, after: { ref: `${f.prefix}-ZCL98-001` } }]);
    });
  });

  it("the next client follows on, and a second press has nothing to do", async () => {
    await inTx(async (c) => {
      const f = await fixture(c);
      const { plan } = await service.renumberPreview(c, "MOD-03");
      await service.renumberApply(c, { moduleKey: "MOD-03", plan, actor });

      const next = await numbering.allocate(c, { moduleKey: "MOD-03", entityId, date: "1998-12-01" });
      expect(next.number).toBe(`${f.prefix}-ZCL98-003`);

      const again = await service.renumberPreview(c, "MOD-03");
      expect(again.changes).toBe(0);
      await expect(service.renumberApply(c, { moduleKey: "MOD-03", plan: again.plan, actor })).rejects.toMatchObject({ code: "NOTHING_TO_RENUMBER" });
    });
  });

  it("a client created since the list was read is not renumbered unseen", async () => {
    await inTx(async (c) => {
      await fixture(c);
      const { plan } = await service.renumberPreview(c, "MOD-03");
      await c.query("INSERT INTO client_master (name, ref, entity_id) VALUES ('Renumber Late', 'OLD-0009', $1)", [entityId]);
      await expect(service.renumberApply(c, { moduleKey: "MOD-03", plan, actor })).rejects.toMatchObject({ code: "RENUMBER_CHANGED" });
      expect((await c.query("SELECT count(*)::int AS n FROM client_master WHERE ref LIKE 'OLD-%'")).rows[0].n).toBe(4);
    });
  });
});
