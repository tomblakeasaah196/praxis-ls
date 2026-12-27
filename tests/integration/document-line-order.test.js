"use strict";

/**
 * A document lists its lines in the order they were typed (15860), read back and
 * printed, against a REAL database. Seven of them sorted their lines by a random
 * id, so an order typed as the supplier quoted it printed shuffled.
 *
 *   1. A dozen lines come back, and print, as they went in.
 *   2. One added later is last.
 *   3. A LINE FROM BEFORE keeps the place it was shown in, ahead of a new one: a
 *      signature covers the order it was printed in.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema), as CI's `migrations` job sets
 * it; skipped otherwise, like every suite in this directory.
 */

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("the lines of a document keep their order (real Postgres)", () => {
  const WORDS = ["Tarpaulins", "Pallets", "Straps", "Seals", "Gloves", "Labels", "Ropes", "Drums", "Crates", "Wedges", "Chocks", "Nets"];

  let pool;
  let c;
  let template;

  /** [the document, its table, its key, how a line is added, how they are read, what prints it, where the lines are] */
  const DOCUMENTS = [
    ["a purchase order", "purchase_order", "po_id", "procurement/purchase_order", "insertItem", "listItems", "PURCHASE_ORDER", "lines"],
    ["a purchase request", "purchase_request", "pr_id", "procurement/purchase_request", "insertLine", "listLines", "PURCHASE_REQUEST", "lines"],
    ["a goods received note", "goods_received_note", "grn_id", "procurement/goods_received", "insertLine", "listLines", "GOODS_RECEIVED", "lines"],
    ["a warehouse receipt", "grn_inbound", "grn_inbound_id", "wms/inbound", "insertLine", "listLines", "GRN", "lines"],
    ["a delivery note", "delivery_note", "delivery_note_id", "operations/delivery_note", "insertLine", "listLines", "DELIVERY_NOTE", "lines"],
    ["a work order", "work_order", "work_order_id", "fleet/work_order", "addPart", "listParts", "WORK_ORDER", "parts"],
    ["an outbound order", "outbound_order", "outbound_order_id", "wms/outbound", "insertLine", "listLines", null, null],
  ];
  const LINES = {
    purchase_order: "purchase_order_item", purchase_request: "purchase_request_line", goods_received_note: "goods_received_line", grn_inbound: "grn_line",
    delivery_note: "delivery_note_line", work_order: "work_order_part", outbound_order: "outbound_line",
  };

  const open = async (table, key) => {
    const { rows } = await c.query(table === "work_order" ? "INSERT INTO work_order (kind) VALUES ('CORRECTIVE') RETURNING *" : `INSERT INTO ${table} DEFAULT VALUES RETURNING *`);
    return rows[0][key];
  };
  /** Each table names its line in its own way; an outbound line has only its quantity. */
  const named = (table, name) => ({
    grn_inbound: { item: name }, outbound_order: { qty: WORDS.indexOf(name) + 1 },
  }[table] || { label: name });
  const nameOf = (line) => line.label || line.item || WORDS[Number(line.qty) - 1];

  beforeAll(async () => {
    const { Pool } = require("pg");
    template = require("../../src/modules/documents/template/template.service");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
  });
  afterAll(async () => {
    if (c) { await c.query("ROLLBACK").catch(() => {}); c.release(); }
    if (pool) await pool.end();
  });

  test.each(DOCUMENTS)("%s", async (_, table, key, folder, add, list, docType, field) => {
    const repo = require(`../../src/modules/${folder}/${folder.split("/")[1]}.repo`);
    const id = await open(table, key);
    const read = async () => (await repo[list](c, id)).map(nameOf);
    const printed = async () => (await template.loadRecord(c, docType, id)).data[field].map(nameOf);

    for (const name of WORDS.slice(0, 11)) await repo[add](c, { [key]: id, ...named(table, name) });
    expect(await read()).toEqual(WORDS.slice(0, 11));
    if (docType) expect(await printed()).toEqual(WORDS.slice(0, 11));

    // As every line entered before 15860: no number, so by id, as it was shown.
    await c.query(`UPDATE ${LINES[table]} SET line_no = NULL WHERE ${key} = $1`, [id]);
    const before = await read();
    await repo[add](c, { [key]: id, ...named(table, WORDS[11]) });
    expect(await read()).toEqual([...before, WORDS[11]]);
    if (docType) expect(await printed()).toEqual([...before, WORDS[11]]);
  });
});
