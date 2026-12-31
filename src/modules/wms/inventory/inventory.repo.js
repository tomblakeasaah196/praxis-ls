"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { insertOne, page, TOTAL_COL, listed, sameList } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

/** What `?q=` reads: the code and what it is called, the two things its line shows. Many items have no code. */
const SEARCHED = "concat_ws(' ', sku, description)";

// inventory_item is the stock ledger head; stock_movement is its append-only
// movement journal. All SQL lives here (CONVENTIONS: repo is the only data layer).
const base = makeRepo({
  kind: "inventory",
  table: "inventory_item",
  pk: "inventory_item_id",
  activeColumn: null,
  searchColumn: SEARCHED,
  orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at", "sku", "qty_on_hand"],
  // API F-28: makeRepo's list honours only limit/offset/q — any other key was
  // silently ignored, so an unsupported filter is refused rather than dropped.
  // `location_id` is the one this repo applies itself (`list` below).
  filterable: ["location_id"],
});

/** `?sort=` for the location branch: what the shared list sorts by. */
const ORDER = sortable("inventory", "inventory_item", Object.fromEntries(base.cfg.sortable.map((col) => [col, col])));

/**
 * Each stock line with the slot it lies in, for this page's lines only. The
 * screen looked the slot up in its own list of locations, which holds 50 of
 * them: a line in the 51st showed none.
 */
async function withPlace(client, items) {
  const ids = [...new Set(items.map((i) => i.location_id).filter(Boolean))];
  if (!ids.length) return items;
  const { rows } = await client.query(
    "SELECT location_id, zone, aisle, rack, bin, yard FROM warehouse_location WHERE location_id = ANY($1::uuid[])", [ids],
  );
  const by = new Map(rows.map((l) => [l.location_id, l]));
  return sameList(items, items.map((i) => ({ ...i, ...by.get(i.location_id) })));
}

/** The parts of a slot's name, under a prefix: `from_zone`, `from_aisle`… */
const SLOT = ["zone", "aisle", "rack", "bin", "yard"];
const slotOf = (alias, prefix) => SLOT.map((part) => `${alias}.${part} AS ${prefix}_${part}`).join(", ");

module.exports = {
  ...base,

  /** One stock line with the slot it lies in, as its list shows it. */
  placed: async (client, item) => item && (await withPlace(client, [item]))[0],

  /**
   * The shared list, plus `?location_id=` — one slot's stock.
   *
   * The location 360 used to read the tenant's first 50 stock lines and filter
   * them by slot in the browser, which under-counted every slot once the
   * warehouse passed 50 lines. It asks for its own slot here instead, a page at
   * a time with the true total, sortable by quantity for "On hand".
   */
  async list(client, q = {}, scopeIds = null) {
    if (!q.location_id) return withPlace(client, await base.list(client, q, scopeIds));
    const { limit, offset } = page(q);
    // Read before the query: a sort outside the list is refused, never run.
    const order = ORDER.by(q, base.cfg.orderBy);
    const params = [limit, offset, q.location_id];
    const wh = ["location_id = $3"];
    if (q.q) {
      params.push(`%${q.q}%`);
      wh.push(`${SEARCHED} ILIKE $${params.length}`);
    }
    const { rows } = await client.query(
      // The id last: two items with the same quantity must not trade places
      // between page 1 and page 2.
      `SELECT *, ${ORDER.changed}, ${TOTAL_COL} FROM inventory_item WHERE ${wh.join(" AND ")}
        ORDER BY ${order}, inventory_item_id LIMIT $1 OFFSET $2`,
      params,
    );
    return withPlace(client, listed(rows, { limit, offset }));
  },

  /**
   * Read the stock head FOR UPDATE — the row lock the balance path needs.
   *
   * DATA 5.1 (Critical). `move()` did read-modify-write on qty_on_hand with a
   * plain SELECT: two concurrent moves both read 10, one wrote 5, the other
   * wrote 7, and the answer was 7 instead of 2. Silent, and undetectable
   * afterwards because BOTH movement rows were written.
   *
   * FOR UPDATE serialises the readers of one item. It blocks only rows for that
   * item, so unrelated stock is unaffected.
   */
  async findByIdForUpdate(client, id) {
    const { rows } = await client.query(
      "SELECT * FROM inventory_item WHERE inventory_item_id = $1 FOR UPDATE",
      [id],
    );
    return rows[0] || null;
  },

  /**
   * Apply a SIGNED delta in SQL rather than writing an absolute value computed
   * in JavaScript.
   *
   * Even under FOR UPDATE this is the safer write: the new balance is derived
   * from the row the database holds, not from a number the application read
   * earlier. `WHERE qty_on_hand + $2 >= 0` is the second line of defence — if
   * the move would go negative the UPDATE matches zero rows and the caller
   * knows, without depending on a check that ran before the lock.
   */
  async applyDelta(client, id, delta, patch = {}) {
    const sets = ["qty_on_hand = qty_on_hand + $2", "updated_at = now()"];
    const params = [id, delta];
    if (patch.location_id) {
      params.push(patch.location_id);
      sets.push(`location_id = $${params.length}`);
    }
    const { rows } = await client.query(
      `UPDATE inventory_item SET ${sets.join(", ")}
        WHERE inventory_item_id = $1 AND qty_on_hand + $2 >= 0
        RETURNING *`,
      params,
    );
    return rows[0] || null;
  },

  insertMovement: (client, data) => insertOne(client, "stock_movement", data),
  /** The newest first, each with the slot it left and the one it went to. */
  async listMovements(client, inventoryItemId, q = {}) {
    const { limit, offset } = page(q);
    const { rows } = await client.query(
      `SELECT m.*, ${slotOf("f", "from")}, ${slotOf("t", "to")}
         FROM stock_movement m
         LEFT JOIN warehouse_location f ON f.location_id = m.from_location
         LEFT JOIN warehouse_location t ON t.location_id = m.to_location
        WHERE m.inventory_item_id = $1
        ORDER BY m.moved_at DESC, m.stock_movement_id
        LIMIT $2 OFFSET $3`,
      [inventoryItemId, limit, offset],
    );
    return rows;
  },
};
