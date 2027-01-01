"use strict";

/**
 * §8.1 — the five orchestration handlers, and owner decision B (17/09/2026).
 *
 * Each of these posts a `cost_entry` on a dossier with NO costing line and no
 * cash request. Option B's premise, pinned here: they KEEP posting — the
 * ledger must record what happened — and the rows land in the reconciliation
 * sheet's Unaccounted spend tray (`costing_line_id` NULL, 13801/13830), where
 * each one is mapped to a budget line or the costing is amended to carry it.
 *
 * One exception since 31/12/2026 (INV-61): a line of a supplier's bill that names a
 * budget line of the file puts its cost there. One that says it was not budgeted
 * still lands in the tray.
 *
 * If this file ever starts failing because a handler REFUSES an item the
 * costing does not carry, that is option A being smuggled back in — the
 * decision was recorded in the guide's correction table, and reversing it is
 * the owner's call, not a refactor.
 *
 * The fourth note from the brief, verified structurally here: only four of
 * the five filenames match *cost* — the fifth is the driver-labour one.
 */

jest.mock("../../src/modules/costing/cost_tracking/cost_tracking.repo", () => ({
  insertCostEntry: jest.fn(async (c, data) => ({ cost_entry_id: "ce-" + data.category, ...data })),
  insertBillCosts: jest.fn(async () => [{ cost_entry_id: "ce-1", dictionary_item_id: "port" }, { cost_entry_id: "ce-2", dictionary_item_id: null }]),
  reverseBillCosts: jest.fn(async () => [{ cost_entry_id: "ce-3" }, { cost_entry_id: "ce-4" }]),
}));
jest.mock("../../src/modules/costing/cost_tracking/cost_tracking.service", () => ({
  recordCost: jest.fn(async () => ({ cost_entry: { cost_entry_id: "ce-fuel" } })),
  recordCosts: jest.fn(async () => []),
  recordCostInner: jest.fn(async () => ({ cost_entry: { cost_entry_id: "ce-fuel" }, entry: {} })),
}));
jest.mock("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.service", () => ({ mapUnaccounted: jest.fn(async () => ({})) }));
jest.mock("../../src/shared/config/settings", () => ({
  getSetting: jest.fn(),
}));

const costRepo = require("../../src/modules/costing/cost_tracking/cost_tracking.repo");
const costTracking = require("../../src/modules/costing/cost_tracking/cost_tracking.service");
const { getSetting } = require("../../src/shared/config/settings");
const { mapUnaccounted } = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.service");

const supplierInvoice = require("../../src/orchestration/handlers/supplier-invoice-posted-cost-entry");
const billReversed = require("../../src/orchestration/handlers/supplier-invoice-reversed-cost-entry");
const fuelLog = require("../../src/orchestration/handlers/fuel-log-created-dossier-cost");
const outbound = require("../../src/orchestration/handlers/outbound-dispatched-handling-cost");
const workOrder = require("../../src/orchestration/handlers/work-order-done-dossier-cost");
const fleetLabour = require("../../src/orchestration/handlers/fleet-dispatch-returned-driver-labour");

const DOSSIER = "d-00000001";
const noCostingLine = (data) => {
  // No key at all is the assertion: insertCostEntry writes `data` as the
  // column list, so a missing key is the column's DEFAULT — NULL — which is
  // what puts the row in the tray.
  expect(data).not.toHaveProperty("costing_line_id");
};

// mockClear, not mockReset: reset would strip the implementations the mock
// factory installed, and the handlers then read `undefined.cost_entry_id`.
beforeEach(() => {
  costRepo.insertCostEntry.mockClear();
  costRepo.insertBillCosts.mockClear();
  costRepo.reverseBillCosts.mockClear();
  costTracking.recordCost.mockClear();
  mapUnaccounted.mockClear();
  getSetting.mockClear();
});

test("all five handlers exist and are wired to their events", () => {
  expect(supplierInvoice.eventKey).toBe("supplier_invoice.posted");
  expect(fuelLog.eventKey).toBe("fuel_log.created");
  expect(outbound.eventKey).toBe("outbound.status_changed");
  expect(workOrder.eventKey).toBe("work_order.status_changed");
  expect(fleetLabour.eventKey).toBe("fleet_dispatch.status_changed");
  // Four of the five filenames match *cost*; the fifth is the labour one.
  const files = [
    "supplier-invoice-posted-cost-entry.js",
    "fuel-log-created-dossier-cost.js",
    "outbound-dispatched-handling-cost.js",
    "work-order-done-dossier-cost.js",
    "fleet-dispatch-returned-driver-labour.js",
  ];
  expect(files.filter((f) => f.includes("cost"))).toHaveLength(4);
});

/** A bill as its handler finds it; `linked` when its costs are on the file already. */
const billClient = (bill, linked = false, lines = []) => ({
  async query(sql) {
    if (/FROM supplier_invoice_line/.test(sql)) return { rows: lines };
    if (/FROM supplier_invoice/.test(sql)) return { rows: bill ? [bill] : [] };
    if (/FROM cost_entry WHERE entry_id/.test(sql)) return { rows: linked ? [{ "?column?": 1 }] : [] };
    return { rows: [] };
  },
});
const POSTED = { dossier_id: DOSSIER, entry_id: "e-inv", status: "POSTED_LOCKED" };
const BILL = { entity_ref: "supplier_invoice:si-1" };

test("supplier invoice posted: one cost per line of its own GL entry, on no costing line when it names none", async () => {
  const client = billClient(POSTED, false, [{ dictionary_item_id: "port", costing_line_id: null }, { dictionary_item_id: null, costing_line_id: null }]);
  expect(await supplierInvoice.run(client, BILL)).toEqual({ created: true, costs: 2, placed: 0 });
  expect(mapUnaccounted).not.toHaveBeenCalled();
  // What each line costs, its charge and its file are read from the entry, never worked out again here.
  expect(costRepo.insertBillCosts).toHaveBeenCalledWith(client, { entryId: "e-inv", billRef: "supplier_invoice:si-1" });
  expect(costRepo.insertCostEntry).not.toHaveBeenCalled();
});

describe("supplier invoice posted: a line that names its budget line (INV-61)", () => {
  const LINES = [{ dictionary_item_id: "port", costing_line_id: "cl-port" }, { dictionary_item_id: null, costing_line_id: null }];

  test("puts its cost there, and the other lines wait for a person", async () => {
    const client = billClient(POSTED, false, LINES);
    expect(await supplierInvoice.run(client, BILL)).toEqual({ created: true, costs: 2, placed: 1 });
    expect(mapUnaccounted.mock.calls).toEqual([[client, { dossierId: DOSSIER, costEntryId: "ce-1", costingLineId: "cl-port" }]]);
  });

  test("with the sheet at Finance, or its costing revised since, the cost waits in the tray; another fault is not hidden", async () => {
    for (const code of ["BAD_STATE", "NOT_FOUND"]) {
      mapUnaccounted.mockRejectedValueOnce(Object.assign(new Error(code), { code }));
      expect(await supplierInvoice.run(billClient(POSTED, false, LINES), BILL)).toEqual({ created: true, costs: 2, placed: 0 });
    }
    mapUnaccounted.mockRejectedValueOnce(new Error("the database is away"));
    await expect(supplierInvoice.run(billClient(POSTED, false, LINES), BILL)).rejects.toThrow("the database is away");
  });

  test("the costs and the lines do not pair: none is placed by guess", async () => {
    expect(await supplierInvoice.run(billClient(POSTED, false, LINES.slice(0, 1)), BILL)).toMatchObject({ placed: 0 });
    expect(await supplierInvoice.run(billClient(POSTED, false, [{ dictionary_item_id: "truck", costing_line_id: "cl-port" }, LINES[1]]), BILL)).toMatchObject({ placed: 0 });
  });
});

test.each([
  ["already on the file", POSTED, true],
  ["tagged to no file", { ...POSTED, dossier_id: null }, false],
  ["not in the books", { ...POSTED, entry_id: null }, false],
  ["taken back before this ran", { ...POSTED, status: "REVERSED" }, false],
  ["not there", null, false],
])("supplier invoice posted: a bill %s records nothing", async (_why, bill, linked) => {
  expect(await supplierInvoice.run(billClient(bill, linked), BILL)).toMatchObject({ skipped: expect.any(String) });
  expect(costRepo.insertBillCosts).not.toHaveBeenCalled();
});

test("supplier invoice reversed: its costs come off the file again", async () => {
  expect(billReversed.eventKey).toBe("supplier_invoice.reversed");
  const client = billClient({ ...POSTED, status: "REVERSED" });
  expect(await billReversed.run(client, BILL)).toEqual({ created: true, costs: 2 });
  expect(costRepo.reverseBillCosts).toHaveBeenCalledWith(client, { entryId: "e-inv" });
  // A bill that still stands keeps its costs.
  costRepo.reverseBillCosts.mockClear();
  expect(await billReversed.run(billClient(POSTED), BILL)).toMatchObject({ skipped: "not reversed" });
  expect(costRepo.reverseBillCosts).not.toHaveBeenCalled();
});

test("fuel log created: records with no costing line, idempotent on the cost entry's ref", async () => {
  const asked = [];
  const client = { async query(sql) { asked.push(sql); return { rows: [] }; } };
  const out = await fuelLog.run(client, { entity_ref: "fuel_log:fl-1", payload: { dossier_id: DOSSIER, cost: 12000 } });
  expect(out).toMatchObject({ created: true });
  // A file with no company lost its fuel here, without a word: a cost holds no company (E2E-109).
  expect(asked.join("\n")).not.toMatch(/entity_id/);
  expect(costTracking.recordCost.mock.calls[0][1]).not.toHaveProperty("entityId");
  expect(costTracking.recordCost).toHaveBeenCalledWith(
    client,
    expect.objectContaining({ dossierId: DOSSIER, category: "fuel", amount: 12000 }),
  );
  expect(costTracking.recordCost.mock.calls[0][1]).not.toHaveProperty("costingLineId");
  // 15530: the cost is recorded, never paid from here.
  expect(costTracking.recordCost.mock.calls[0][1]).not.toHaveProperty("expenseCoa");
});

test("fuel log created: a fill already recorded is skipped", async () => {
  const client = {
    async query(sql) {
      if (/FROM cost_entry WHERE source_ref/.test(sql)) return { rows: [{ "?column?": 1 }] };
      return { rows: [] };
    },
  };
  const out = await fuelLog.run(client, { entity_ref: "fuel_log:fl-1", payload: { dossier_id: DOSSIER, cost: 12000 } });
  expect(out).toMatchObject({ skipped: "already recorded" });
  expect(costTracking.recordCost).not.toHaveBeenCalled();
});

test("outbound dispatched: handling cost posts with no costing line", async () => {
  const client = {
    async query(sql) {
      if (/FROM outbound_order/.test(sql)) return { rows: [{ status: "DISPATCHED", dossier_id: DOSSIER }] };
      if (/FROM outbound_line/.test(sql)) return { rows: [{ units: 40 }] };
      if (/FROM cost_entry WHERE source_ref/.test(sql)) return { rows: [] };
      return { rows: [] };
    },
  };
  getSetting.mockResolvedValue({ flat: 1000, per_unit: 25 });
  const out = await outbound.run(client, { entity_ref: "outbound:ob-1" });
  expect(out).toMatchObject({ created: true, amount: 2000 });
  expect(costRepo.insertCostEntry).toHaveBeenCalledWith(
    client,
    expect.objectContaining({ dossier_id: DOSSIER, category: "handling", source_ref: "outbound_order:ob-1" }),
  );
  noCostingLine(costRepo.insertCostEntry.mock.calls[0][1]);
});

test("work order done: maintenance cost posts with no costing line", async () => {
  const client = {
    async query(sql) {
      if (/FROM work_order/.test(sql))
        return { rows: [{ status: "DONE", dossier_id: DOSSIER, cost: 45000, entry_id: "e-wo" }] };
      if (/FROM cost_entry WHERE source_ref/.test(sql)) return { rows: [] };
      return { rows: [] };
    },
  };
  const out = await workOrder.run(client, { entity_ref: "work_order:wo-1" });
  expect(out).toMatchObject({ created: true, amount: 45000 });
  expect(costRepo.insertCostEntry).toHaveBeenCalledWith(
    client,
    expect.objectContaining({ dossier_id: DOSSIER, category: "maintenance", entry_id: "e-wo" }),
  );
  noCostingLine(costRepo.insertCostEntry.mock.calls[0][1]);
});

test("fleet dispatch returned: driver labour posts with no costing line", async () => {
  const client = {
    async query(sql) {
      if (/FROM fleet_dispatch fd/.test(sql))
        return {
          rows: [
            {
              status: "RETURNED",
              dossier_id: DOSSIER,
              check_out_at: "2026-09-10T08:00:00Z",
              check_in_at: "2026-09-11T08:00:00Z",
              base_salary: 44000,
            },
          ],
        };
      if (/FROM cost_entry WHERE source_ref/.test(sql)) return { rows: [] };
      return { rows: [] };
    },
  };
  getSetting.mockResolvedValue(22);
  const out = await fleetLabour.run(client, { entity_ref: "fleet_dispatch:fd-1" });
  expect(out).toMatchObject({ created: true, amount: 2000, days: 1 });
  expect(costRepo.insertCostEntry).toHaveBeenCalledWith(
    client,
    expect.objectContaining({ dossier_id: DOSSIER, category: "driver_labour", entry_id: null }),
  );
  noCostingLine(costRepo.insertCostEntry.mock.calls[0][1]);
});
