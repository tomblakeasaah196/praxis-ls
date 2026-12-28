"use strict";
/**
 * Treasury transfers (MOD-82): the pure rules, every posting and every check
 * the service leans on. The postings against a real ledger are in
 * tests/integration/treasury-transfer.test.js.
 */
const rules = require("../../src/modules/treasury/treasury_transfer/treasury_transfer.rules");
const { treasuryTransfer, ledger, currencies } = require("@praxis/shared");

// Each account in what its currency has, and the books in francs, which have no cents (E2E-83).
const resolveAmounts = (input) => rules.resolveAmounts({ decimals: currencies.decimalsFor, ...input });
const sendLegs = (input) => rules.sendLegs({ decimals: 0, ...input });
const receiveLegs = (input) => rules.receiveLegs({ decimals: 0, ...input });
const countOutcome = (input) => rules.countOutcome({ decimals: 0, ...input });

const code = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };

describe("treasury transfer states", () => {
  test.each([
    ["DRAFT", "SUBMITTED", true], ["DRAFT", "CANCELLED", true], ["DRAFT", "APPROVED", false],
    ["SUBMITTED", "APPROVED", true], ["SUBMITTED", "REJECTED", true], ["SUBMITTED", "CANCELLED", true],
    ["APPROVED", "IN_TRANSIT", true], ["APPROVED", "RECEIVED", true], ["APPROVED", "CANCELLED", true],
    ["IN_TRANSIT", "RECEIVED", true], ["IN_TRANSIT", "CANCELLED", false],
    ["REJECTED", "DRAFT", true], ["RECEIVED", "CANCELLED", false], ["CANCELLED", "DRAFT", false],
  ])("%s to %s: %s", (from, to, ok) => {
    expect(treasuryTransfer.canMove(from, to)).toBe(ok);
    expect(code(() => rules.assertMove(from, to))).toBe(ok ? null : "INVALID_TRANSITION");
  });
});

describe("resolveAmounts", () => {
  test("one currency: the same amount arrives, at rate 1", () => {
    expect(resolveAmounts({ amount: 1000, currency: "XAF", targetCurrency: "XAF" }))
      .toEqual({ amount: 1000, target_amount: 1000, exchange_rate: 1 });
    expect(code(() => resolveAmounts({ amount: 1000, currency: "XAF", targetCurrency: "XAF", targetAmount: 990 }))).toBe("SAME_CURRENCY");
  });
  test("two currencies: the amount that arrives or the rate, the other derived", () => {
    expect(resolveAmounts({ amount: 655957, currency: "XAF", targetCurrency: "EUR", targetAmount: 1000 }).exchange_rate).toBeCloseTo(0.00152449, 8);
    expect(resolveAmounts({ amount: 1000, currency: "EUR", targetCurrency: "XAF", exchangeRate: 655.957 }).target_amount).toBe(655957);
    expect(code(() => resolveAmounts({ amount: 1000, currency: "EUR", targetCurrency: "XAF" }))).toBe("RATE_REQUIRED");
  });
  test("each amount in what its own currency has", () => {
    expect(resolveAmounts({ amount: 100.1, currency: "EUR", targetCurrency: "XAF", exchangeRate: 655.957 })).toMatchObject({ amount: 100.1, target_amount: 65661 }); // 65,661.30
    expect(resolveAmounts({ amount: 65661, currency: "XAF", targetCurrency: "EUR", targetAmount: 100.1 }).target_amount).toBe(100.1);
  });
  test("nothing to move is refused", () => {
    expect(code(() => resolveAmounts({ amount: 0, currency: "XAF", targetCurrency: "XAF" }))).toBe("BAD_AMOUNT");
  });
});

describe("postings through 585", () => {
  test("sent: Dr 585 / Cr source, balanced", () => {
    const legs = sendLegs({ amount: 200000, sourceCoa: "521101", currency: "XAF", rateToBase: 1 });
    expect(legs.map((l) => [l.account_code, l.debit, l.credit])).toEqual([["585", 200000, 0], ["521101", 0, 200000]]);
    expect(ledger.checkPostable(legs).ok).toBe(true);
  });
  test("sent from a euro account: 585 at the base value, the source in euros, balanced in base", () => {
    const legs = sendLegs({ amount: 1000, sourceCoa: "521103", currency: "EUR", rateToBase: 655.957 });
    expect(legs.map((l) => [l.account_code, l.debit, l.credit, l.fx_rate])).toEqual([["585", 655957, 0, 1], ["521103", 0, 1000, 655.957]]);
    expect(ledger.checkPostable(legs).ok).toBe(true);
  });
  test("received in the same currency: Dr target / Cr 585, no difference", () => {
    const { legs, difference } = receiveLegs({ targetAmount: 200000, targetCoa: "571101", targetCurrency: "XAF", rateToBase: 1, transitValue: 200000 });
    expect(difference).toBe(0);
    expect(legs.map((l) => [l.account_code, l.debit, l.credit])).toEqual([["571101", 200000, 0], ["585", 0, 200000]]);
  });
  test("received at a loss on the rate: Dr 676", () => {
    const { legs, difference } = receiveLegs({ targetAmount: 990, targetCoa: "521103", targetCurrency: "EUR", rateToBase: 655.957, transitValue: 655957 });
    expect(difference).toBe(-6560); // 990 EUR is 649,397.43
    expect(legs.map((l) => [l.account_code, l.debit, l.credit])).toEqual([["521103", 990, 0], ["676", 6560, 0], ["585", 0, 655957]]);
    expect(ledger.checkPostable(legs).ok).toBe(true);
  });
  test("received at a gain on the rate: Cr 776", () => {
    const { legs, difference } = receiveLegs({ targetAmount: 1010, targetCoa: "521103", targetCurrency: "EUR", rateToBase: 655.957, transitValue: 655957 });
    expect(difference).toBe(6560);
    expect(legs.map((l) => [l.account_code, l.debit, l.credit])).toEqual([["521103", 1010, 0], ["585", 0, 655957], ["776", 0, 6560]]);
    expect(ledger.checkPostable(legs).ok).toBe(true);
  });
});

describe("checks", () => {
  test("the source must hold the amount and the fee", () => {
    expect(code(() => rules.assertFunds({ balance: 1000, amount: 990, fee: 10 }))).toBeNull();
    expect(code(() => rules.assertFunds({ balance: 1000, amount: 995, fee: 10 }))).toBe("INSUFFICIENT_FUNDS");
  });
  test("an agreed overdraft is used down to its limit, and no further", () => {
    expect(code(() => rules.assertFunds({ balance: 1000, overdraft: 5000, amount: 6000 }))).toBeNull();
    expect(code(() => rules.assertFunds({ balance: -4000, overdraft: 5000, amount: 1000 }))).toBeNull();
    expect(code(() => rules.assertFunds({ balance: -4000, overdraft: 5000, amount: 1001 }))).toBe("INSUFFICIENT_FUNDS");
  });
  test("a cash box over its float warns, never refuses", () => {
    expect(rules.floatWarning({ floatLimit: null, balance: 0, incoming: 1e9 })).toBeNull();
    expect(rules.floatWarning({ floatLimit: 500000, balance: 400000, incoming: 100000 })).toBeNull();
    expect(rules.floatWarning({ kind: "CASH", floatLimit: 500000, balance: 400000, incoming: 200000 }))
      .toEqual({ code: "ABOVE_FLOAT", kind: "CASH", balance_after: 600000, float_limit: 500000 });
  });
  test("the custodian's count: required, never over, short with a note", () => {
    expect(code(() => countOutcome({ targetAmount: 1000, counted: null }))).toBe("COUNT_REQUIRED");
    expect(code(() => countOutcome({ targetAmount: 1000, counted: 1001 }))).toBe("COUNT_OVER");
    expect(code(() => countOutcome({ targetAmount: 1000, counted: 900 }))).toBe("SHORTFALL_UNEXPLAINED");
    expect(countOutcome({ targetAmount: 1000, counted: 900, note: "Torn note" })).toEqual({ counted: 900, shortfall: 100 });
    expect(countOutcome({ targetAmount: 1000, counted: 1000 })).toEqual({ counted: 1000, shortfall: 0 });
  });
  test("send and receive in one step is for two banks", () => {
    expect(code(() => rules.assertSameDayPair("BANK", "BANK"))).toBeNull();
    expect(code(() => rules.assertSameDayPair("BANK", "CASH"))).toBe("NOT_TWO_BANKS");
  });
});
