import { describe, expect, it } from "vitest";
import { heldTotal } from "./held-total";

describe("what a person's open advances come to", () => {
  it("stays in the currency they all share", () => {
    expect(heldTotal([{ open_balance: "100.10", currency: "EUR", exchange_rate_to_xaf: "655.957" }, { open_balance: 50.2, currency: "EUR", exchange_rate_to_xaf: "655.957" }])).toEqual({ amount: 150.3, currency: "EUR" });
    expect(heldTotal([{ open_balance: 40000 }, { open_balance: 5000, currency: "XAF" }])).toEqual({ amount: 45000, currency: "XAF" });
  });

  it("is in francs when they do not, each at the rate it was paid out at", () => {
    expect(heldTotal([{ open_balance: 100, currency: "EUR", exchange_rate_to_xaf: "655.957" }, { open_balance: 40000, currency: "XAF", exchange_rate_to_xaf: "1" }])).toEqual({ amount: 105596, currency: "XAF" });
  });

  it("is nothing, in francs, for nobody", () => {
    expect(heldTotal([])).toEqual({ amount: 0, currency: "XAF" });
  });
});
