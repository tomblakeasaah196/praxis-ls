"use strict";
/**
 * Money in another currency, on its way into the books (E2E-95): one rule for
 * payments, receipts, advances, loans, supplier bills and transfers. The books
 * are in francs; a line keeps its own currency and the rate that gives exactly
 * its francs. The paths themselves, against a real ledger, are in
 * tests/integration/foreign-currency-postings.test.js.
 */
const fx = require("../../src/shared/finance/foreign-currency");
const { ledger } = require("@praxis/shared");

/** A database that knows the dollar at 605.5 and nothing of the naira. */
const client = {
  query: async (sql, params = []) => {
    if (/FROM currency\b/.test(sql)) return { rows: [{ code: "XAF", decimals: 0 }, { code: "EUR", decimals: 2 }, { code: "USD", decimals: 2 }] };
    if (/fx_rate_daily/.test(sql) && params.includes("USD")) {
      return { rows: [{ base_code: "USD", quote_code: "XAF", rate: "605.5", as_of_date: "2027-01-04", source: "manual", is_override: true }] };
    }
    return { rows: [] };
  },
};
const on = "2027-01-04";
const refusal = async (p) => { try { await p; } catch (e) { return { code: e.code, message: e.message, details: e.details }; } return null; };

describe("a currency's rate on the day", () => {
  test("the franc is itself, the euro is the law, the dollar is what is on file", async () => {
    expect(await fx.rateToBase(client, "XAF", on)).toBe(1);
    expect(await fx.rateToBase(client, null, on)).toBe(1);
    expect(await fx.rateToBase(client, "eur", on)).toBe(655.957);
    expect(await fx.rateToBase(client, "USD", on)).toBe(605.5);
  });

  test("no rate is a refusal that names the currency and the day, never 1", async () => {
    expect(await refusal(fx.rateToBase(client, "NGN", on))).toEqual({
      code: "FX_RATE_MISSING",
      message: "There is no NGN rate for 04/01/2027. Add it in Master Data › Currencies first.",
      details: { currency: "NGN", date: on },
    });
    expect(await fx.rateOrNull(client, "NGN", on)).toBeNull();
  });

  test("a lookup that fails for another reason is not taken for a missing rate", async () => {
    const broken = { query: async () => { throw new Error("connection lost"); } };
    await expect(fx.rateOrNull(broken, "USD", on)).rejects.toThrow("connection lost");
  });
});

describe("what an amount is worth in francs", () => {
  test("whole francs, and the rate that gives exactly them", () => {
    expect(fx.valued(5000, 655.957, 0)).toEqual({ own: 5000, base: 3279785, rate: 655.957 });
    const odd = fx.valued(1234.56, 655.957, 0);
    expect(odd.base).toBe(809818); // 809,818.27
    expect(fx.ledgerFrancs(1234.56, odd.rate)).toBe(809818);
    expect(fx.valued(1200000, 1, 0)).toEqual({ own: 1200000, base: 1200000, rate: 1 });
  });

  test("the ledger finds the same francs again for any amount under a million", () => {
    for (let i = 1; i <= 2000; i += 1) {
      const own = Math.round(i * 49998.37 * 100) / 100 % 999999 || 0.01;
      const v = fx.valued(Math.round(own * 100) / 100, 605.5 + i / 997, 0);
      expect(Number.isInteger(v.base)).toBe(true);
      expect(fx.ledgerFrancs(v.own, v.rate)).toBe(v.base);
    }
  });

  test("past a million it says what the ledger will have, so the entry still balances", () => {
    const v = fx.valued(98765432.1, 0.41237, 0);
    expect(v.base).toBe(fx.ledgerFrancs(98765432.1, v.rate));
    expect(Math.abs(v.base - 40727901)).toBeLessThan(1);
  });

  test("an amount too small to be worth a franc keeps the day's rate, and is never booked at 1", () => {
    expect(fx.valued(1, 0.41, 0)).toEqual({ own: 1, base: 0.41, rate: 0.41 });
  });
});

describe("sharing francs", () => {
  test("over lines, to the last franc", () => {
    expect(fx.spread([333.33, 333.33, 333.34], 605500, 0).reduce((a, b) => a + b, 0)).toBe(605500);
    expect(fx.spread([0, 100, 0], 605, 0)).toEqual([0, 605, 0]);
    expect(fx.spread([], 605, 0)).toEqual([]);
  });

  test("over part payments of something booked: the last one leaves nothing", () => {
    const bill = { own: 1000, base: 605500 };
    const first = fx.closing(bill, { before: 0, now: 333.33, decimals: 0 });
    const second = fx.closing(bill, { before: 333.33, now: 333.33, decimals: 0 });
    const last = fx.closing(bill, { before: 666.66, now: 333.34, decimals: 0 });
    expect([first, second, last]).toEqual([201831, 201832, 201837]);
    expect(first + second + last).toBe(605500);
  });

  test("a bill booked with cents before whole francs still closes to the cent", () => {
    expect(fx.closing({ own: 1000, base: 605500.5 }, { before: 0, now: 1000, decimals: 0 })).toBe(605500.5);
  });
});

describe("an entry in two currencies", () => {
  const accounts = { fx_loss: "676", fx_gain: "776" };
  const payable = (debit, base) => fx.worth({ account_code: "401101", debit, credit: 0 }, { currency: "USD", base });

  test("a line in francs is left as it is", () => {
    const line = { account_code: "5211", debit: 0, credit: 605500 };
    expect(fx.worth(line, { currency: "XAF", base: 605500 })).toBe(line);
    expect(fx.worthOf([line], { currency: "XAF", total: 1, decimals: 0 })).toEqual([line]);
  });

  test("paid at a dearer dollar: the supplier closes at what was booked, the rest is a loss", () => {
    const lines = fx.withDifference([payable(1000, 600000), { account_code: "5211", debit: 0, credit: 605500 }], accounts);
    expect(lines).toEqual([
      { account_code: "401101", debit: 1000, credit: 0, currency: "USD", fx_rate: 600 },
      { account_code: "5211", debit: 0, credit: 605500 },
      { account_code: "676", debit: 5500, credit: 0 },
    ]);
    expect(ledger.checkPostable(lines).ok).toBe(true);
  });

  test("paid at a cheaper dollar: a gain", () => {
    const lines = fx.withDifference([payable(1000, 610000), { account_code: "5211", debit: 0, credit: 605500 }], accounts);
    expect(lines[2]).toEqual({ account_code: "776", debit: 0, credit: 4500 });
    expect(ledger.checkPostable(lines).ok).toBe(true);
  });

  test("the same francs on both sides: no third line", () => {
    const lines = [payable(1000, 605500), { account_code: "5211", debit: 0, credit: 605500 }];
    expect(fx.withDifference(lines, accounts)).toBe(lines);
  });

  test("several lines share the francs of the whole, so the entry balances to the franc", () => {
    const lines = fx.worthOf([
      { account_code: "6381", debit: 33.33, credit: 0 }, { account_code: "6382", debit: 66.68, credit: 0 },
    ], { currency: "USD", total: 60556, rate: 605.5, decimals: 0 });
    const francs = lines.map((l) => fx.ledgerFrancs(l.debit, l.fx_rate));
    expect(francs.reduce((a, b) => a + b, 0)).toBe(60556);
    expect(francs.every(Number.isInteger)).toBe(true);
    expect(lines.every((l) => l.currency === "USD")).toBe(true);
  });
});

describe("the entry of one movement", () => {
  const accounts = { fx_loss: "676", fx_gain: "776" };
  const settle = (debit) => [{ account_code: "401101", debit, credit: 0 }];

  test("francs from a franc account: the two lines it has always had, with nothing added to them", async () => {
    const money = await fx.exchange(client, { amount: 566438, currency: "XAF", accountCurrency: "XAF", date: on });
    expect(fx.movement({ lines: settle(566438), money, accountCode: "5211", accounts })).toEqual([
      { account_code: "401101", debit: 566438, credit: 0 },
      { account_code: "5211", debit: 0, credit: 566438 },
    ]);
  });

  test("a bill of 1,000 dollars booked at 600, paid from the euro account", async () => {
    const money = await fx.exchange(client, { amount: 1000, currency: "USD", accountCurrency: "EUR", date: on });
    const lines = fx.movement({ lines: settle(1000), francs: [600000], money, accountCode: "521103", accounts });
    expect(lines).toEqual([
      { account_code: "401101", debit: 1000, credit: 0, currency: "USD", fx_rate: 600 },
      { account_code: "521103", debit: 0, credit: 923.08, currency: "EUR", fx_rate: 655.95614681 },
      { account_code: "676", debit: 5500, credit: 0 },
    ]);
    expect(ledger.checkPostable(lines).ok).toBe(true);
  });

  test("a client pays 6,000,000 francs with 10,000 dollars that are worth 6,055,000: a gain", async () => {
    const money = await fx.exchange(client, { amount: 6000000, currency: "XAF", accountCurrency: "USD", accountAmount: 10000, date: on });
    const lines = fx.movement({ lines: [{ account_code: "411101", debit: 0, credit: 6000000 }], money, accountCode: "521104", into: true, accounts });
    expect(lines).toEqual([
      { account_code: "521104", debit: 10000, credit: 0, currency: "USD", fx_rate: 605.5 },
      { account_code: "411101", debit: 0, credit: 6000000 },
      { account_code: "776", debit: 0, credit: 55000 },
    ]);
    expect(ledger.checkPostable(lines).ok).toBe(true);
  });
});

describe("what an approval limit is compared with", () => {
  test("francs as they are, another currency at the day's rate, and none without one", async () => {
    expect(await fx.inFrancs(client, 1475000, "XAF", on)).toBe(1475000);
    expect(await fx.inFrancs(client, 5000, "EUR", on)).toBe(3279785);
    expect(await fx.inFrancs(client, 5000, "USD", on)).toBe(3027500);
    expect(await fx.inFrancs(client, null, "USD", on)).toBeNull();
    expect((await refusal(fx.inFrancs(client, 5000, "NGN", on))).code).toBe("FX_RATE_MISSING");
  });
});

describe("money moving between a document and an account", () => {
  const move = (input) => fx.exchange(client, { date: on, ...input });

  test("francs to francs: nothing to work out, and no rate is read", async () => {
    const quiet = { query: async () => { throw new Error("no read expected"); } };
    expect(await fx.exchange(quiet, { amount: 1475000, currency: "XAF", accountCurrency: "XAF" }))
      .toMatchObject({ account_amount: 1475000, asked: 1475000, worth: 1475000 });
  });

  test("a bill in dollars paid from the franc account: the day's rate, or what the bank really took", async () => {
    expect(await move({ amount: 1000, currency: "USD", accountCurrency: "XAF" }))
      .toMatchObject({ account_amount: 605500, asked: 605500, worth: 605500, rate: 605.5, account_rate: 1 });
    expect(await move({ amount: 1000, currency: "USD", accountCurrency: "XAF", accountAmount: 612000 }))
      .toMatchObject({ account_amount: 612000, asked: 605500, worth: 612000 });
  });

  test("francs paid from a euro account: the cents lost in turning them into euros are no difference", async () => {
    expect(await move({ amount: 1000001, currency: "XAF", accountCurrency: "EUR" }))
      .toMatchObject({ account_amount: 1524.49, asked: 1000001, worth: 1000001, account_rate: 655.957 });
    // The same figure typed by hand is the same movement.
    expect(await move({ amount: 1000001, currency: "XAF", accountCurrency: "EUR", accountAmount: 1524.49 }))
      .toMatchObject({ worth: 1000001 });
    // The bank took another amount: its francs, at the day's rate.
    expect(await move({ amount: 1000001, currency: "XAF", accountCurrency: "EUR", accountAmount: 1530 }))
      .toMatchObject({ account_amount: 1530, asked: 1000001, worth: 1003614 });
  });

  test("dollars from a euro account, and dollars from a dollar account", async () => {
    expect(await move({ amount: 1000, currency: "USD", accountCurrency: "EUR" }))
      .toMatchObject({ account_amount: 923.08, asked: 605500, worth: 605500 });
    expect(await move({ amount: 1000, currency: "USD", accountCurrency: "USD" }))
      .toMatchObject({ account_amount: 1000, asked: 605500, worth: 605500 });
  });

  test("two amounts for one currency, no amount, and no rate are refused", async () => {
    expect((await refusal(move({ amount: 1000, currency: "USD", accountCurrency: "USD", accountAmount: 990 }))).code).toBe("SAME_CURRENCY");
    expect((await refusal(move({ amount: 1000, currency: "USD", accountCurrency: "XAF", accountAmount: 0.2 }))).code).toBe("BAD_AMOUNT");
    expect((await refusal(move({ amount: 1000, currency: "NGN", accountCurrency: "XAF" }))).code).toBe("FX_RATE_MISSING");
    expect((await refusal(move({ amount: 1000, currency: "XAF", accountCurrency: "NGN" }))).code).toBe("FX_RATE_MISSING");
  });
});
