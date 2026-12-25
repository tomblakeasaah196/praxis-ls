"use strict";

/**
 * §3.5 — cash request: the disbursement method with its conditional fields
 * (legacy cash-request.php :499, :505-514) and the voucher footer
 * Subtotal / VAT / TOTAL PAYABLE from per-line VAT.
 */
const {
  assertMethod,
  computeTotals,
} = require("../../src/modules/costing/cash_request/cash_request.rules");

describe("assertMethod — CASH / BANK / CHEQUE / MOMO with their own fields", () => {
  test("CASH needs nothing", () => {
    expect(assertMethod("CASH", {})).toEqual({ method: "CASH", details: {} });
  });

  test("BANK needs bank name, account number, account name (legacy :505-514)", () => {
    expect(() => assertMethod("BANK", { bank_name: "SGC" })).toThrow(
      /needs: Account Number, Account Name\./,
    );
    const ok = assertMethod("BANK", {
      bank_name: "SGC",
      account_number: "0012345",
      account_name: "PRAXIS SARL",
    });
    expect(ok.details).toEqual({
      bank_name: "SGC",
      account_number: "0012345",
      account_name: "PRAXIS SARL",
    });
  });

  test("MOMO needs number + network, and the network must be MTN or ORANGE", () => {
    expect(() => assertMethod("MOMO", { momo_number: "670000000" })).toThrow(
      /needs: Network\./,
    );
    expect(() =>
      assertMethod("MOMO", { momo_number: "670000000", network: "AIRTEL" }),
    ).toThrow(/MTN or ORANGE/);
    expect(
      assertMethod("MOMO", { momo_number: "670000000", network: "mtn" }).details
        .network,
    ).toBe("MTN");
  });

  test("CHEQUE needs the cheque number", () => {
    expect(() => assertMethod("CHEQUE", {})).toThrow(/needs: Cheque Number\./);
    expect(
      assertMethod("CHEQUE", { cheque_number: "CH-0091" }).details,
    ).toEqual({
      cheque_number: "CH-0091",
    });
  });

  test("only the method's own fields survive — no stale cheque under a transfer", () => {
    const out = assertMethod("BANK", {
      bank_name: "SGC",
      account_number: "1",
      account_name: "X",
      cheque_number: "CH-LEFTOVER",
    });
    expect(out.details.cheque_number).toBeUndefined();
  });

  test("an unknown method is refused", () => {
    expect(() => assertMethod("CRYPTO", {})).toThrow(
      /CASH, BANK, CHEQUE or MOMO/,
    );
  });
});

describe("computeTotals — Subtotal / VAT / TOTAL PAYABLE", () => {
  test("per-line VAT feeds the payable total", () => {
    const t = computeTotals([
      { budget_amount: 500000, vat_percent: 19.25 },
      { budget_amount: 100000 }, // no VAT
    ], 0);
    expect(t.subtotal).toBe(600000);
    expect(t.vat_total).toBe(96250);
    expect(t.total_payable).toBe(696250);
  });
  test("the VAT of each line is whole francs, so what is paid is what the lines say (E2E-83)", () => {
    // 19.25% of 475,000 is 91,437.50, twice: 91,438 on each line, 182,876 at the foot.
    const line = { budget_amount: 475000, vat_percent: 19.25 };
    expect(computeTotals([line, line], 0)).toEqual({ subtotal: 950000, vat_total: 182876, total_payable: 1132876 });
    // Euros keep their cents.
    expect(computeTotals([{ budget_amount: 10.1, vat_percent: 19.25 }], 2).total_payable).toBe(12.04);
  });
  test("empty sheet totals zero, not NaN", () => {
    expect(computeTotals([], 0)).toEqual({
      subtotal: 0,
      vat_total: 0,
      total_payable: 0,
    });
  });
});
