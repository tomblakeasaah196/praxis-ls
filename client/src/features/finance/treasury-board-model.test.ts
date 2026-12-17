/** The Treasury › Accounts board's figures (Transact restructure §7.1, TRX-61). */
import { describe, it, expect } from "vitest";
import { boardTotals, daysSince, isStale, positionsOf } from "./treasury-board-model";
import type { AccountPosition } from "@/lib/treasury-api";

const NOW = new Date("2026-12-17T10:00:00Z");
const acc = (over: Partial<AccountPosition>): AccountPosition => ({
  treasury_account_id: "a",
  label: "Main account",
  kind: "BANK",
  category_label: null,
  coa_code: "5211",
  currency: "XAF",
  bank_name: null,
  momo_network: null,
  is_primary: false,
  float_limit: null,
  balance: 0,
  last_reconciled_on: null,
  reconciled_gap: null,
  ...over,
});

describe("the Accounts board", () => {
  it("counts the days since a reconciliation", () => {
    expect(daysSince("2026-12-07", NOW)).toBe(10);
    expect(daysSince(null, NOW)).toBeNull();
  });

  it("flags an account never reconciled, or not for more than 30 days", () => {
    expect(isStale(acc({ last_reconciled_on: null }), NOW)).toBe(true);
    expect(isStale(acc({ last_reconciled_on: "2026-11-01" }), NOW)).toBe(true);
    expect(isStale(acc({ last_reconciled_on: "2026-12-01" }), NOW)).toBe(false);
  });

  it("adds only base-currency balances to Total Available, and passes the class 5 holdings through", () => {
    const t = boardTotals(
      {
        accounts: [
          acc({ balance: 1000, last_reconciled_on: "2026-12-10" }),
          acc({ balance: 250, kind: "CASH" }),
          acc({ balance: 99, currency: "EUR", last_reconciled_on: "2026-12-10" }),
        ],
        in_transit: 40,
        held_in_advances: 300,
      },
      "XAF",
      NOW,
    );
    expect(t).toEqual({ available: 1250, inTransit: 40, heldInAdvances: 300, stale: 1 });
  });
});

describe("positionsOf", () => {
  it("reads an odd reply as no accounts, rather than crashing the board", () => {
    expect(positionsOf([])).toEqual({ accounts: [], held_in_advances: 0, in_transit: 0 });
    expect(positionsOf(null)).toEqual({ accounts: [], held_in_advances: 0, in_transit: 0 });
    expect(positionsOf({ accounts: [], held_in_advances: "350000", in_transit: 5 })).toEqual({
      accounts: [],
      held_in_advances: 350000,
      in_transit: 5,
    });
  });
});
