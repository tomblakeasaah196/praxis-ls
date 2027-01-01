"use strict";

/**
 * The page of a job, a trip, goods in, a stock count, an outbound order and a
 * stock item, against a real tenant (APP-51): each reads its record with its
 * names, and ⌘K finds it. The papers approved after the fact say where they
 * stand on the page of their record (SIG-08).
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise. Everything happens in one transaction that is rolled back.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("The record pages of fleet and warehouse", () => {
  let pool;
  let c;
  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];
  const service = (name) => require(`../../src/modules/${name}/${name.split("/")[1]}.service`);
  const found = async (name, term) => {
    const provider = require(`../../src/modules/${name}/${name.split("/")[1]}.search`);
    return provider.search(c, { folded: term.toLowerCase(), limit: 5, fuzzy: false });
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
  });
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });

  let vehicle;
  let slot;
  let item;
  beforeEach(async () => {
    await c.query("BEGIN");
    vehicle = await one("INSERT INTO vehicle (registration, category) VALUES ('CI-PAGE-1', 'TRUCK') RETURNING *");
    slot = await one("INSERT INTO warehouse_location (zone, aisle) VALUES ('CIZ', '7') RETURNING *");
    item = await one("INSERT INTO inventory_item (sku, description, qty_on_hand, state, location_id) VALUES ('CI-SKU-9', 'CI page pallet', 12, 'AVAILABLE', $1) RETURNING *", [slot.location_id]);
  });
  afterEach(() => c.query("ROLLBACK"));

  test("a work order, by its vehicle and its number", async () => {
    const wo = await one(
      "INSERT INTO work_order (vehicle_id, kind, status, description, doc_number) VALUES ($1, 'CORRECTIVE', 'OPEN', 'CI brakes', 'CI-WO-77') RETURNING *", [vehicle.vehicle_id],
    );
    expect(await service("fleet/work_order").read(c, wo.work_order_id)).toMatchObject({ doc_number: "CI-WO-77", registration: "CI-PAGE-1", dossier_ref: null });
    expect(await found("fleet/work_order", "ci-wo-77")).toMatchObject([{ type: "work_order", ref: "CI-WO-77", url: `/fleet/work-orders/${wo.work_order_id}` }]);
    expect(await service("fleet/work_order").read(c, vehicle.vehicle_id)).toBeNull();
  });

  test("a trip, by its vehicle", async () => {
    const trip = await one("INSERT INTO fleet_dispatch (vehicle_id, status) VALUES ($1, 'ASSIGNED') RETURNING *", [vehicle.vehicle_id]);
    expect(await service("fleet/fleet_dispatch").read(c, trip.fleet_dispatch_id)).toMatchObject({ registration: "CI-PAGE-1", status: "ASSIGNED" });
    expect(await found("fleet/fleet_dispatch", "ci-page-1")).toMatchObject([{ title: "CI-PAGE-1", url: `/fleet/dispatch/${trip.fleet_dispatch_id}` }]);
  });

  test("a stock item, with the slot it lies in", async () => {
    expect(await service("wms/inventory").read(c, item.inventory_item_id)).toMatchObject({ sku: "CI-SKU-9", zone: "CIZ", aisle: "7" });
    expect(await found("wms/inventory", "ci page pal")).toMatchObject([{ ref: "CI-SKU-9", title: "CI page pallet", url: `/wms/inventory/${item.inventory_item_id}` }]);
  });

  test("an outbound order, by its client, and by the start of its id for who wrote that down", async () => {
    const client = await one("INSERT INTO client_master (name) VALUES ('CI Page Client') RETURNING client_id");
    const order = await one("INSERT INTO outbound_order (client_id, status) VALUES ($1, 'CREATED') RETURNING *", [client.client_id]);
    const id = order.outbound_order_id;
    expect(await service("wms/outbound").read(c, id)).toMatchObject({ client_name: "CI Page Client", status: "CREATED" });
    // Named in words until it is released and has its number, never by its id (outbound-number.test.js).
    const hit = { ref: null, title: "Outbound order for CI Page Client", url: `/wms/outbound/${id}` };
    expect(await found("wms/outbound", "ci page cl")).toMatchObject([hit]);
    expect(await found("wms/outbound", id.slice(0, 8))).toMatchObject([hit]);
  });

  test("goods received and a stock count, with their lines by name", async () => {
    const grn = await one("INSERT INTO grn_inbound (qa_status, doc_number) VALUES ('HOLD', 'CI-GRN-5') RETURNING *");
    await one("INSERT INTO grn_line (grn_inbound_id, inventory_item_id, item, ordered, received) VALUES ($1, $2, '', 12, 10)", [grn.grn_inbound_id, item.inventory_item_id]);
    const read = await service("wms/inbound").read(c, grn.grn_inbound_id);
    expect(read).toMatchObject({ doc_number: "CI-GRN-5", qa_status: "HOLD" });
    expect(read.lines).toMatchObject([{ item: "CI page pallet", ordered: "12.0000", received: "10.0000" }]);
    expect(await found("wms/inbound", "ci-grn-5")).toMatchObject([{ url: `/wms/inbound/${grn.grn_inbound_id}` }]);

    const count = await one("INSERT INTO cycle_count (location_id, doc_number, discrepancy) VALUES ($1, 'CI-CC-5', $2) RETURNING *", [
      slot.location_id, JSON.stringify([{ inventory_item_id: item.inventory_item_id, expected: 12, counted: 11 }]),
    ]);
    const sheet = await service("wms/cycle_count").read(c, count.cycle_count_id);
    expect(sheet.lines).toMatchObject([{ item: "CI page pallet", sku: "CI-SKU-9", expected: 12, counted: 11 }]);
    expect(sheet.discrepancy_summary).toMatchObject({ lines: 1, off_lines: 1, net_variance: -1 });
    expect(await found("wms/cycle_count", "ciz 7")).toMatchObject([{ ref: "CI-CC-5", url: `/wms/cycle-counts/${count.cycle_count_id}` }]);
  });
});
