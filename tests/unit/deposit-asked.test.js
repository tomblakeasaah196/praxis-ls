"use strict";
/** What a pro forma asks for, and what it leaves for the final invoice (BIL-01). */
const { depositAsked, quotation } = require("@praxis/shared");

const LINES = [
  { qty: 1, unit_price: 6000000, is_disbursement: true, supplier_vat_amount: 2000000 },
  { qty: 2, unit_price: 1000000, is_disbursement: false },
];
const TOTAL = 10385000;
const asked = (basis, value = null, over = {}, decimals = 0) => depositAsked.askedOn({ basis, value, total: TOTAL, lines: LINES, ...over }, decimals);

describe("the deposit asked", () => {
  test.each([
    ["PERCENT", 50, 5192500, 5192500],
    ["PERCENT", 33.33, 3461321, 6923679],
    // Two decimals, as it is kept: what is typed and what is printed are one figure.
    ["PERCENT", 33.333, 3461321, 6923679],
    ["AMOUNT", 9000000, 9000000, 1385000],
    // The supplier's VAT is part of what we pay for the client.
    ["DISBURSEMENTS", null, 8000000, 2385000],
    ["TOTAL", null, TOTAL, 0],
  ])("%s %s", (basis, value, amount, left) => {
    expect(asked(basis, value)).toMatchObject({ basis, amount, left, disbursements: 8000000, services: 2385000 });
  });

  test("to be discussed, or never chosen, names no figure", () => {
    expect(asked("TO_DISCUSS")).toMatchObject({ basis: "TO_DISCUSS", amount: null, left: null });
    expect(asked(null)).toMatchObject({ basis: null, amount: null, left: null });
    expect(depositAsked.refusal(asked(null))).toBeNull();
  });

  test("cents stay in a currency that has them", () => {
    expect(asked("PERCENT", 30, { total: 1234.55, lines: [] }, 2)).toMatchObject({ amount: 370.37, left: 864.18 });
  });

  test("never more than the total, and no disbursements where there are none", () => {
    expect(depositAsked.refusal(asked("AMOUNT", TOTAL + 1))).toBe(depositAsked.OVER_TOTAL);
    expect(depositAsked.refusal(asked("AMOUNT", TOTAL))).toBeNull();
    expect(depositAsked.refusal(asked("DISBURSEMENTS", null, { lines: [LINES[1]] }))).toBe(depositAsked.NO_DISBURSEMENTS);
  });

  test("a percentage and an amount need their figure; the others need none", () => {
    const why = (body) => { const r = quotation.askDeposit.safeParse(body); return r.success ? null : r.error.issues[0].message; };
    for (const value of [undefined, null, 0, 0.5, -5, 101]) expect(why({ basis: "PERCENT", value })).toBe("Enter a percentage from 1 to 100.");
    for (const value of [undefined, 0]) expect(why({ basis: "AMOUNT", value })).toBe("Enter the amount of the deposit.");
    expect(why({ basis: "HALF" })).toBe("Choose the deposit to ask for.");
    for (const basis of ["DISBURSEMENTS", "TOTAL", "TO_DISCUSS"]) expect(why({ basis })).toBeNull();
    expect(why({ basis: "PERCENT", value: 50 })).toBeNull();
  });
});
