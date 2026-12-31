"use strict";

/**
 * What the approver of a new version reads on each line (CST-18): the lines as
 * they would be, each beside the approved line it replaces.
 */
const { markLines } = require("../../src/modules/costing/costing/costing.rules");

const line = (over = {}) => ({ dictionary_item_id: "freight", container_type_ref_id: null, label: "Freight", qty: 1, unit_cost: 1000, is_disbursement: false, upstream_vat_amount: null, ...over });
const approved = (over = {}) => line({ costing_line_id: "l-1", ...over });
const changeOf = (was, now) => markLines([was], [now], 0).lines[0].change;

describe("the lines of a new version, beside the approved ones", () => {
  it("says nothing on a line that did not move, however Postgres wrote its figures", () => {
    expect(changeOf(approved({ qty: "1.0000", unit_cost: "1000.00", upstream_vat_amount: "0.00" }), line())).toBeNull();
  });

  it("says what the line was when a figure moves: quantity, price, supplier's VAT, or whose cost it is", () => {
    const was = { qty: 1, unit_cost: 1000, amount: 1000, supplier_vat: 0, is_disbursement: false };
    for (const now of [{ qty: 2 }, { unit_cost: 1200 }, { upstream_vat_amount: 193 }, { is_disbursement: true }]) {
      expect(changeOf(approved(), line(now))).toEqual({ kind: "CHANGED", was });
    }
    // The same money said another way is still not the line that was approved.
    expect(changeOf(approved(), line({ qty: 2, unit_cost: 500 }))).toEqual({ kind: "CHANGED", was });
  });

  it("marks a new line, and names the approved ones that go", () => {
    const { lines, dropped } = markLines([approved(), approved({ costing_line_id: "l-2", dictionary_item_id: "port", label: "Port" })], [line(), line({ dictionary_item_id: "truck", label: "Trucking" })], 0);
    expect(lines.map((l) => [l.label, l.change])).toEqual([["Freight", null], ["Trucking", { kind: "ADDED" }]]);
    expect(dropped.map((l) => l.costing_line_id)).toEqual(["l-2"]);
  });

  it("pairs a charge that stands twice in order, never one with both", () => {
    const now = [approved({ unit_cost: 10 }), approved({ costing_line_id: "l-2", unit_cost: 20 })];
    const { lines, dropped } = markLines(now, [line({ unit_cost: 10 }), line({ unit_cost: 25 })], 0);
    expect(lines.map((l) => l.change && l.change.was.unit_cost)).toEqual([null, 20]);
    expect(dropped).toEqual([]);
  });
});
