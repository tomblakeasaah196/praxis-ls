"use strict";

/**
 * What an upload belongs to, read from the real tables (E2E-105): the queries
 * behind "whoever may work on the record may attach to it". Who then passes is
 * tests/unit/document-filing-right.test.js.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("whose right attaches a document", () => {
  const { filedUnder } = require("../../src/modules/vault/document_vault/document_vault.filing");
  let pool;
  let c;
  const ids = {};
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const under = (body) => filedUnder(c, body);

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    const mark = Date.now().toString(36).toUpperCase();
    const entity = (await one("INSERT INTO corporate_entity (code, legal_name) VALUES ($1, 'Example Freight SA') RETURNING entity_id", [`F${mark}`.slice(0, 12)])).entity_id;
    ids.client = (await one("INSERT INTO client_master (name) VALUES ('Example Trading') RETURNING client_id")).client_id;
    ids.other = (await one("INSERT INTO client_master (name) VALUES ('Another Company') RETURNING client_id")).client_id;
    const file = (ref, status) =>
      one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1, $2, $3, $4) RETURNING dossier_id", [ref, entity, ids.client, status]).then((r) => r.dossier_id);
    ids.file = await file(`FILE${mark}`, "OPEN");
    ids.elsewhere = await file(`ELSE${mark}`, "OPEN");
    ids.draft = await file(`DRAFT-${mark}`, "DRAFT");
    ids.order = (await one("INSERT INTO transit_order (dossier_id) VALUES ($1) RETURNING transit_order_id", [ids.file])).transit_order_id;
    ids.orderElsewhere = (await one("INSERT INTO transit_order (dossier_id) VALUES ($1) RETURNING transit_order_id", [ids.elsewhere])).transit_order_id;
    ids.note = (await one("INSERT INTO delivery_note (dossier_id) VALUES ($1) RETURNING delivery_note_id", [ids.file])).delivery_note_id;
    ids.bl = (await one("SELECT ref_id FROM dictionary_ref WHERE kind = 'DOCUMENT_TYPE' AND code = 'BL'")).ref_id;
  });

  afterAll(async () => {
    if (c) {
      await c.query("ROLLBACK");
      c.release();
    }
    if (pool) await pool.end();
  });

  it("the proof of a cost of a file is the costs'", async () => {
    expect(await under({ dossier_id: ids.file, doc_type: "COST_PROOF" })).toBe("cost");
  });

  it("a paper of the file is the file's, on the file itself, on its transit order and on its delivery note", async () => {
    expect(await under({ dossier_id: ids.file, doc_type_ref_id: ids.bl, client_id: ids.client, entity_ref: `dossier:${ids.file}` })).toBe("file");
    expect(await under({ dossier_id: ids.file, doc_type: "TRANSIT_ORDER_SIGNED", entity_ref: `transit_order:${ids.order}` })).toBe("file");
    expect(await under({ dossier_id: ids.file, doc_type: "POD", entity_ref: `delivery_note:${ids.note}` })).toBe("file");
    expect(await under({ dossier_id: ids.file })).toBe("file");
  });

  it("the new-file window attaches to its own draft", async () => {
    expect(await under({ dossier_id: ids.draft, doc_type_ref_id: ids.bl, entity_ref: `dossier:${ids.draft}` })).toBe("file");
  });

  it("anything that does not belong to that file is the vault's", async () => {
    expect(await under({ dossier_id: ids.file, entity_ref: `transit_order:${ids.orderElsewhere}` })).toBe("vault");
    expect(await under({ dossier_id: ids.file, entity_ref: `dossier:${ids.elsewhere}` })).toBe("vault");
    expect(await under({ dossier_id: ids.file, entity_ref: "transit_order:not-an-id" })).toBe("vault");
    expect(await under({ dossier_id: ids.file, client_id: ids.other })).toBe("vault");
    expect(await under({ dossier_id: ids.file, doc_type: "FINAL_INVOICE" })).toBe("vault");
    expect(await under({ dossier_id: ids.client, doc_type: "COST_PROOF" })).toBe("vault");
    expect(await under({ doc_type: "COST_PROOF" })).toBe("vault");
    expect(await under({})).toBe("vault");
  });
});
