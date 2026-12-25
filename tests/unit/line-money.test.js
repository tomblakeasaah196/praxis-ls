"use strict";
/**
 * What a line bills and what it costs us (@praxis/shared `lineMoney`): one
 * arithmetic for the screens, the server, the ledger and the paper. Its SQL
 * twin, and the whole way from a costing to the ledger, are held by
 * tests/integration/quotation-supplier-vat.test.js.
 */
const { lineMoney: m, quotation } = require("@praxis/shared");

/** The decimals of the document's currency (E2E-83): none in francs, two in euros. */
const XAF = 0;
const EUR = 2;
const inFrancs = (lines, over = {}) => quotation.figuresOf(lines, { decimals: XAF, ...over });

const passedOn = (over = {}) => ({ is_disbursement: true, qty: 2, unit_price: 1250000, unit_cost: 1250000, supplier_vat_amount: 481250, ...over });
const service = (over = {}) => ({ is_disbursement: false, qty: 2, unit_price: 125000, unit_cost: 100000, supplier_vat_amount: 38500, ...over });

describe("a charge paid for the client", () => {
  test("bills what we really pay: its cost and the VAT its supplier charges, once for the whole line", () => {
    expect(m.lineAmount(passedOn(), XAF)).toBe(2981250);
    expect(m.lineCost(passedOn(), XAF)).toBe(2981250);
    // The unit price a client reads shares the whole amount over the quantity.
    expect(m.unitBilled(passedOn(), 2981250)).toBe(1490625);
  });

  test("with no VAT recorded it is quantity times price, as before", () => {
    for (const none of [null, undefined, "", 0]) expect(m.lineAmount(passedOn({ supplier_vat_amount: none }), XAF)).toBe(2500000);
    expect(m.unitBilled(passedOn({ supplier_vat_amount: null }), 2500000)).toBe(1250000);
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
    expect(m.supplierVatAt(rate, { qty: 3, unit_cost: 1000 }, EUR)).toBe(577.5);
    expect(m.supplierVatAt(rate, { qty: 3, unit_cost: 1000 }, XAF)).toBe(578);
    expect(m.supplierVatRate(passedOn({ supplier_vat_amount: null }))).toBeNull();
    expect(m.supplierVatRate(passedOn({ unit_cost: 0 }))).toBeNull();
  });
});

/* Owner, 23/12/2026: "own fees start at 19.25%, choosing 0% needs a written reason". */
describe("a service with no VAT", () => {
  const needs = (l, facts) => m.needsVatReason(service(l), facts);

  test("says why, whether no VAT was picked or a rate of 0 %", () => {
    expect(needs({}, { rate: null, ruled: 19.25 })).toBe(true);
    expect(needs({}, { rate: "0.0000", ruled: 19.25 })).toBe(true);
    expect(needs({}, { rate: null, ruled: null })).toBe(true);
    expect(needs({}, {})).toBe(true);
    expect(needs({}, { rate: "19.2500", ruled: 19.25 })).toBe(false);
  });

  test("nothing is asked where nobody chose it", () => {
    // Paid for the client: it carries no VAT of ours.
    expect(m.needsVatReason(passedOn(), {})).toBe(false);
    // Sold at 0 % by the dictionary itself, which is the accountant's word.
    expect(needs({}, { rate: null, ruled: "0.0000" })).toBe(false);
    // No price yet, and a company that charges no VAT.
    expect(needs({ unit_price: 0 }, {})).toBe(false);
    expect(needs({}, { charged: false })).toBe(false);
  });

  test("a reason has at least ten characters that say something", () => {
    for (const none of [null, undefined, "", "exempt", "         .", "  exempted  "]) expect(m.vatReasonGiven(none)).toBe(false);
    expect(m.vatReasonGiven("Exempt: transit")).toBe(true);
    expect(m.VAT_REASON_MIN).toBe(10);
  });
});

describe("whole in its currency (E2E-83)", () => {
  const byTheKilo = { is_disbursement: false, qty: 1001, unit_price: 12.5, unit_cost: 10.25 };

  test("a price for one keeps its cents, and what the line comes to is whole francs", () => {
    expect(m.lineAmount(byTheKilo, XAF)).toBe(12513); // 12,512.50
    expect(m.lineCost(byTheKilo, XAF)).toBe(10260); // 10,260.25
    expect(m.unitBilled(byTheKilo, 12513)).toBe(12.5);
    expect(m.lineAmount(byTheKilo, EUR)).toBe(12512.5);
  });

  test("a line saved with its amount keeps it, whatever its price would come to today", () => {
    expect(m.lineAmount({ ...byTheKilo, line_ht: "12000.00" }, XAF)).toBe(12000);
    expect(m.lineAmount({ ...byTheKilo, line_ht: null }, XAF)).toBe(12513);
  });

  test("the decimals are never guessed", () => {
    expect(() => m.lineAmount(byTheKilo)).toThrow(/decimals of its currency/);
    expect(() => quotation.figuresOf([byTheKilo], {})).toThrow(/decimals of its currency/);
  });
});

describe("a service of ours", () => {
  test("carries no supplier's VAT, whatever is on the line, and may be priced as we like", () => {
    expect(m.supplierVatOf(service(), XAF)).toBe(0);
    expect(m.lineAmount(service(), XAF)).toBe(250000);
    expect(m.lineCost(service(), XAF)).toBe(200000);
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
    expect(inFrancs([passedOn()])).toMatchObject({ price: 2981250, cost: 2981250, margin: 0 });
    expect(inFrancs([passedOn(), service()])).toMatchObject({ margin: 50000 });
  });

  test("what the costing counted and nobody is billed is still our cost", () => {
    expect(inFrancs([passedOn(), service()], { ownCost: 80000 })).toMatchObject({ cost: 3261250, margin: -30000 });
  });

  test("priced at cost it asks for a reason, unless every charge is passed on at cost (E2E-94)", () => {
    const asks = (lines, over) => quotation.needsLossReason(inFrancs(lines, over));
    expect(asks([passedOn()])).toBe(false);
    expect(asks([passedOn(), service()])).toBe(false);
    expect(asks([passedOn(), service()], { ownCost: 50000 })).toBe(true); // our own cost eats the margin
    expect(asks([passedOn()], { ownCost: 50000 })).toBe(true); // passed on at cost, and we still lose money
    expect(asks([])).toBe(true);
  });
});
