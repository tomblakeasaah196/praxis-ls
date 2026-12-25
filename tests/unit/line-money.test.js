"use strict";
/**
 * What a line bills and what it costs us (@praxis/shared `lineMoney`): one
 * arithmetic for the screens, the server, the ledger and the paper. Its SQL
 * twin, and the whole way from a costing to the ledger, are held by
 * tests/integration/quotation-supplier-vat.test.js.
 */
const { lineMoney: m, quotation } = require("@praxis/shared");

const passedOn = (over = {}) => ({ is_disbursement: true, qty: 2, unit_price: 1250000, unit_cost: 1250000, supplier_vat_amount: 481250, ...over });
const service = (over = {}) => ({ is_disbursement: false, qty: 2, unit_price: 125000, unit_cost: 100000, supplier_vat_amount: 38500, ...over });

describe("a charge paid for the client", () => {
  test("bills what we really pay: its cost and the VAT its supplier charges, once for the whole line", () => {
    expect(m.lineAmount(passedOn())).toBe(2981250);
    expect(m.lineCost(passedOn())).toBe(2981250);
    // The unit price a client reads shares the whole amount over the quantity.
    expect(m.unitBilled(passedOn())).toBe(1490625);
  });

  test("with no VAT recorded it is quantity times price, as before", () => {
    for (const none of [null, undefined, "", 0]) expect(m.lineAmount(passedOn({ supplier_vat_amount: none }))).toBe(2500000);
    expect(m.unitBilled(passedOn({ supplier_vat_amount: null }))).toBe(1250000);
  });

  test("a price that is not its cost is seen, above it or below it; a blank box is not a price", () => {
    expect(m.pricedOffCost(passedOn({ unit_price: 1250001 }))).toBe(true);
    expect(m.pricedOffCost(passedOn({ unit_price: 0 }))).toBe(true);
    for (const same of [{}, { unit_price: "1250000.00" }, { unit_price: "" }, { unit_cost: null }]) expect(m.pricedOffCost(passedOn(same))).toBe(false);
  });

  test("put at cost, it takes its cost, or its price when only that was given", () => {
    expect(m.atCost(passedOn({ unit_price: 9 }))).toMatchObject({ unit_price: 1250000, unit_cost: 1250000 });
    expect(m.atCost(passedOn({ unit_cost: null, unit_price: "77.5" }))).toMatchObject({ unit_price: 77.5, unit_cost: 77.5 });
  });

  test("the VAT follows the quantity and the cost at the rate it was charged", () => {
    const rate = m.supplierVatRate(passedOn());
    expect(rate).toBe(0.1925);
    expect(m.supplierVatAt(rate, { qty: 3, unit_cost: 1000 })).toBe(577.5);
    expect(m.supplierVatRate(passedOn({ supplier_vat_amount: null }))).toBeNull();
    expect(m.supplierVatRate(passedOn({ unit_cost: 0 }))).toBeNull();
  });
});

describe("a service of ours", () => {
  test("carries no supplier's VAT, whatever is on the line, and may be priced as we like", () => {
    expect(m.supplierVatOf(service())).toBe(0);
    expect(m.lineAmount(service())).toBe(250000);
    expect(m.lineCost(service())).toBe(200000);
    expect(m.pricedOffCost(service())).toBe(false);
    expect(m.atCost(service())).toMatchObject({ unit_price: 125000, unit_cost: 100000 });
  });
});

describe("who is ever billed (E2E-75): nature first, tick second", () => {
  test.each([
    ["REVENUE", false, true, false],
    ["REVENUE", false, false, true],
    ["DISBURSEMENT", true, true, false],
    ["DISBURSEMENT", true, false, true],
    ["EXPENSE", false, true, true],
    ["EXPENSE", false, false, true],
    ["ASSET", false, true, true],
  ])("%s, paid for the client %s, Billable %s: never billed %s", (direction, isDisbursement, isBillable, never) => {
    expect(m.neverBilled({ direction, is_disbursement: isDisbursement, is_billable: isBillable })).toBe(never);
  });

  test("a line typed freely is in no catalogue, and is billed", () => {
    expect(m.neverBilled(null)).toBe(false);
  });
});

describe("what a quotation earns", () => {
  test("the supplier's VAT is on both sides, so it makes no profit and hides no loss", () => {
    expect(quotation.figuresOf([passedOn()])).toMatchObject({ price: 2981250, cost: 2981250, margin: 0 });
    expect(quotation.figuresOf([passedOn(), service()])).toMatchObject({ margin: 50000 });
  });

  test("what the costing counted and nobody is billed is still our cost", () => {
    expect(quotation.figuresOf([passedOn(), service()], { ownCost: 80000 })).toMatchObject({ cost: 3261250, margin: -30000 });
  });

  test("priced at cost it asks for a reason, unless every charge is passed on at cost (E2E-94)", () => {
    const asks = (lines, over) => quotation.needsLossReason(quotation.figuresOf(lines, over));
    expect(asks([passedOn()])).toBe(false);
    expect(asks([passedOn(), service()])).toBe(false);
    expect(asks([passedOn(), service()], { ownCost: 50000 })).toBe(true); // our own cost eats the margin
    expect(asks([passedOn()], { ownCost: 50000 })).toBe(true); // passed on at cost, and we still lose money
    expect(asks([])).toBe(true);
  });
});
