"use strict";

/**
 * What a client's deposit pays for, and the VAT in it (BIL-03, KB §8.1): the
 * disbursements first, then our services with their VAT. The figures are the
 * owner's own example: 8,000,000 of disbursements, 2,000,000 of services and
 * 385,000 of VAT.
 */

const { applyAdvances, coverOf, vatBetween } = require("../../src/services/accounting/invoicing.rules");

const STD = { tax_code_id: "std", account_code: "4432" };
const quoted = { disbursement: 8000000, services: [{ ...STD, ttc: 2385000, vat: 385000 }] };
const NOTHING = { billed: { disbursement: 0, service: 0 }, held: { service: 0, rest: 0 } };
const cover = (amount, over = {}) => coverOf(amount, { offers: [{ quoted, ...NOTHING, ...over }] }, 0);

describe("what a deposit pays for", () => {
  test.each([
    [5192500, { disbursement: 5192500, service: 0, vat: 0 }],
    [9000000, { disbursement: 8000000, service: 1000000, vat: 161426 }],
    [10385000, { disbursement: 8000000, service: 2385000, vat: 385000 }],
  ])("%d received", (amount, expected) => {
    expect(cover(amount)).toMatchObject({ ...expected, beyond: 0 });
    expect(cover(amount).vats).toEqual(expected.vat ? [{ ...STD, amount: expected.vat }] : []);
  });

  test("a second deposit goes on where the first stopped, and the VAT of both is the quotation's", () => {
    expect(cover(5192500, { held: { service: 0, rest: 5192500 } })).toMatchObject({ disbursement: 2807500, service: 2385000, vat: 385000 });
    const first = cover(9000000);
    const second = cover(1385000, { held: { service: first.service, rest: first.disbursement } });
    expect(second).toMatchObject({ disbursement: 0, service: 1385000, beyond: 0 });
    expect(first.vat + second.vat).toBe(385000);
  });

  test("beyond the quotation it pays for nothing, and has no VAT", () => {
    expect(cover(11000000)).toMatchObject({ disbursement: 8000000, service: 2385000, beyond: 615000, vat: 385000 });
    expect(cover(500000, { held: { service: 2385000, rest: 8000000 } })).toMatchObject({ disbursement: 0, service: 0, beyond: 500000, vat: 0 });
  });

  test("a deposit recorded before VAT was counted still paid for something: the next one starts after it", () => {
    // 9,000,000 recorded with no VAT: the disbursements and 1,000,000 of services.
    expect(cover(1385000, { held: { service: 0, rest: 9000000 } })).toMatchObject({ service: 1385000, vat: 223574 });
    expect(cover(500000, { held: { service: 0, rest: 10385000 } })).toMatchObject({ service: 0, beyond: 500000, vat: 0 });
  });

  test("what an invoice already charges is not paid for twice", () => {
    expect(cover(2385000, { billed: { disbursement: 8000000, service: 0 } })).toMatchObject({ disbursement: 0, service: 2385000, vat: 385000 });
    // Billed above the quotation: nothing is left of the disbursements, not less than nothing.
    expect(cover(1000000, { billed: { disbursement: 9000000, service: 0 } })).toMatchObject({ disbursement: 0, service: 1000000, vat: 161426 });
  });

  test("services at different rates share the money, each with its own VAT", () => {
    const mixed = { disbursement: 0, services: [{ ...STD, ttc: 1192500, vat: 192500 }, { tax_code_id: null, account_code: null, ttc: 807500, vat: 0 }] };
    const half = coverOf(1000000, { offers: [{ quoted: mixed, ...NOTHING }] }, 0);
    expect(half).toMatchObject({ service: 1000000, vat: 96250, vats: [{ ...STD, amount: 96250 }] });
  });

  test("the parts of a VAT add up to it exactly", () => {
    const parts = [[0, 333333], [333333, 777777], [777777, 1000000]].map(([from, to]) => vatBetween({ vat: 161426, whole: 1000000, from, to }, 0));
    expect(parts.reduce((n, v) => n + v, 0)).toBe(161426);
  });
});

describe("what a deposit pays for on a file with several accepted quotations, or paid in another order (INV-44)", () => {
  const storage = { disbursement: 0, services: [{ ...STD, ttc: 477000, vat: 77000 }] };
  const NONE = { service: 0, rest: 0 };
  const customs = (over = {}) => ({ quoted, ...NOTHING, ...over });
  const store = (over = {}) => ({ quoted: storage, ...NOTHING, ...over });
  const on = (amount, offers, share = null) => coverOf(amount, { offers, share }, 0);

  test("the one it is on first, then the others", () => {
    expect(on(477000, [store(), customs()])).toMatchObject({ disbursement: 0, service: 477000, vat: 77000, beyond: 0 });
    expect(on(577000, [store(), customs()])).toMatchObject({ disbursement: 100000, service: 477000, vat: 77000, beyond: 0 });
    expect(on(10862000, [store(), customs()])).toMatchObject({ disbursement: 8000000, service: 2862000, beyond: 0, vats: [{ ...STD, amount: 462000 }] });
    expect(on(10962000, [customs(), store()])).toMatchObject({ beyond: 100000, vat: 462000 });
  });

  test("what is billed on one leaves the other whole", () => {
    expect(on(477000, [store({ billed: { disbursement: 0, service: 477000 } }), customs()])).toMatchObject({ disbursement: 477000, service: 0 });
    // One billed above its price takes nothing from the other.
    expect(on(477000, [store(), customs({ billed: { disbursement: 9000000, service: 3000000 } })])).toMatchObject({ service: 477000, vat: 77000, beyond: 0 });
  });

  test("a deposit held for more than its quotation had room for is held on the others", () => {
    const held = { service: 477000, rest: 8500000 };
    // From 500,000 to 1,500,000 of the services: 242,138 of VAT less the 80,713 before it.
    expect(on(1000000, [customs(), store({ held })])).toMatchObject({ disbursement: 0, service: 1000000, vat: 161425 });
    expect(on(3000000, [customs(), store({ held })])).toMatchObject({ disbursement: 0, service: 1885000, beyond: 1115000 });
  });

  test("the part its paper says is paid first, and the VAT of the file adds up whatever the order", () => {
    const services = on(2385000, [customs()], { disbursement: 0, service: 2385000 });
    expect(services).toMatchObject({ disbursement: 0, service: 2385000, vat: 385000 });
    expect(on(8000000, [customs({ held: { service: 2385000, rest: 0 } })], { disbursement: 8000000, service: 0 })).toMatchObject({ disbursement: 8000000, service: 0, vat: 0 });
    // Other money paid for that part since: it pays for what is left.
    expect(on(2385000, [customs({ held: { service: 0, rest: 8000000 } })], { disbursement: 2385000, service: 0 })).toMatchObject({ disbursement: 0, service: 2385000, vat: 385000 });
    // More than its paper: the rest goes where any money goes.
    expect(on(3000000, [customs({ held: NONE })], { disbursement: 0, service: 2000000 })).toMatchObject({ disbursement: 1000000, service: 2000000, beyond: 0 });
  });
});

describe("taking deposits off an invoice", () => {
  const deposit = (over) => ({ advance_id: "a1", amount: 9000000, applied_amount: 0, service_amount: 1000000, service_applied: 0, ...over });

  test("the whole invoice: the whole deposit, its services part with it", () => {
    expect(applyAdvances(10385000, [deposit()], { disbursement: 8000000 })).toEqual({
      applied_total: 9000000, net_due: 1385000, allocations: [{ advance_id: "a1", amount: 9000000, service_amount: 1000000 }],
    });
  });

  test("an invoice of disbursements alone leaves the services part, and its VAT, for the next", () => {
    const first = applyAdvances(8000000, [deposit()], { disbursement: 8000000 });
    expect(first.allocations).toEqual([{ advance_id: "a1", amount: 8000000 }]);
    const next = applyAdvances(2385000, [deposit({ applied_amount: 8000000 })], { disbursement: 0 });
    expect(next).toEqual({ applied_total: 1000000, net_due: 1385000, allocations: [{ advance_id: "a1", amount: 1000000, service_amount: 1000000 }] });
  });

  test("an invoice of services first takes the part that paid for services, then the rest", () => {
    const two = [deposit({ advance_id: "a1", amount: 5000000, service_amount: 0 }), deposit({ advance_id: "a2", amount: 4000000 })];
    expect(applyAdvances(2385000, two, { disbursement: 0 }).allocations).toEqual([
      { advance_id: "a1", amount: 1385000 }, { advance_id: "a2", amount: 1000000, service_amount: 1000000 },
    ]);
  });

  test("a services part the invoice has no services for still pays for it", () => {
    expect(applyAdvances(9500000, [deposit()], { disbursement: 9500000 })).toMatchObject({
      applied_total: 9000000, net_due: 500000, allocations: [{ amount: 9000000, service_amount: 1000000 }],
    });
  });

  test("deposits with no VAT are taken off oldest first, whatever the invoice charges", () => {
    const plain = [{ advance_id: "a1", amount: 800000 }, { advance_id: "a2", amount: 500000 }, { advance_id: "a3", amount: 100000 }];
    for (const disbursement of [0, 250000, 850000, 1000000]) {
      expect(applyAdvances(1000000, plain, { disbursement })).toEqual({
        applied_total: 1000000, net_due: 0, allocations: [{ advance_id: "a1", amount: 800000 }, { advance_id: "a2", amount: 200000 }],
      });
    }
  });
});
