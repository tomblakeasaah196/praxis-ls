"use strict";
const {
  computeDemurrage,
  daysBetween,
} = require("../../src/modules/commercial/extra_charge_simulation/extra_charge_simulation.rules");

describe("demurrage simulator (MOD-28)", () => {
  const tiers = [
    { from_day: 1, to_day: 5, rate: 10000 },
    { from_day: 6, to_day: null, rate: 20000 },
  ];
  test("charges only days beyond free period, tiered", () => {
    const r = computeDemurrage({ freeDays: 3, occupiedDays: 8, tiers });
    expect(r.chargeable_days).toBe(5); // days 1..5 chargeable
    expect(r.total_amount).toBe(50000); // 5 days * 10000 (all within tier 1)
    expect(r.breakdown).toHaveLength(5);
  });
  test("crosses tier boundary", () => {
    const r = computeDemurrage({ freeDays: 0, occupiedDays: 7, tiers });
    // days 1-5 @10000 = 50000, days 6-7 @20000 = 40000
    expect(r.total_amount).toBe(90000);
    expect(r.chargeable_days).toBe(7);
  });
  test("no chargeable days when within free period", () => {
    const r = computeDemurrage({ freeDays: 10, occupiedDays: 4, tiers });
    expect(r.chargeable_days).toBe(0);
    expect(r.total_amount).toBe(0);
  });
  test("daysBetween counts whole days", () => {
    expect(daysBetween("2026-01-01", "2026-01-08")).toBe(7);
    expect(daysBetween("2026-01-08", "2026-01-01")).toBe(0);
  });
  test("throws on tariff gap", () => {
    expect(() =>
      computeDemurrage({
        freeDays: 0,
        occupiedDays: 3,
        tiers: [{ from_day: 2, to_day: 5, rate: 1 }],
      }),
    ).toThrow();
  });
});
