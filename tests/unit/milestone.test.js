"use strict";
/** Milestone engine (MOD-31): due-date from offsets + stage transitions. */
const {
  computeDue,
  stageDays,
  canAdvance,
} = require("../../src/modules/operations/milestone/milestone.rules");
const { shareOut } = require("@praxis/shared").stageShares;

describe("computeDue", () => {
  it("adds offset days", () => {
    expect(computeDue("2026-02-01", 5)).toBe("2026-02-06");
    expect(computeDue("2026-02-01", 0)).toBe("2026-02-01");
  });
  it("crosses month/year boundaries", () => {
    expect(computeDue("2026-02-26", 5)).toBe("2026-03-03");
    expect(computeDue("2026-12-30", 3)).toBe("2027-01-02");
  });
});

describe("stageDays: the day each stage of a published chain falls on", () => {
  const stage = (weight, chain_segment, default_offset_days) => ({ weight, chain_segment, default_offset_days });
  const DAYS = { count: 10, basis: "WORKING_DAYS" };

  it("is its share of what the service usually takes, never the day the file opens", () => {
    const chain = [stage(5, "MAIN"), stage(55, "MAIN"), stage(40, "MAIN")];
    expect(stageDays(chain, [], DAYS)).toEqual([1, 6, 10]);
    expect(stageDays(chain.map((s) => ({ weight: s.weight })), [], DAYS)).toEqual([1, 6, 10]);
    // Nobody said how long it takes: no days, rather than invented ones.
    expect(stageDays(chain, [], null)).toEqual([0, 0, 0]);
  });

  it("follows a service that takes longer or shorter than it did, in every part of its chain", () => {
    const before = [stage(50, "INBOUND", 2), stage(50, "INBOUND", 3), stage(0, "STEADY", 0), stage(100, "OUTBOUND", 2)];
    expect(stageDays(before, before, { count: 6, basis: "WORKING_DAYS" })).toEqual([3, 6, 0, 6]);
    expect(stageDays(before, before, { count: 1, basis: "CALENDAR_DAYS" })).toEqual([1, 1, 0, 1]);
    // Two months of work, in the working days they hold.
    expect(stageDays([stage(50, "MAIN", 1), stage(50, "MAIN", 2)], [], { count: 2, basis: "MONTHS" })).toEqual([21, 42]);
  });

  it("keeps the days a part of an agreement had, and moves its stages with their new weights", () => {
    const before = [stage(50, "MANDATE", 10), stage(50, "MANDATE", 20), stage(0, "STEADY", 0), stage(100, "RENEWAL", 10)];
    const year = { count: 12, basis: "MONTHS" };
    expect(stageDays(before, before, year)).toEqual([10, 20, 0, 10]);
    expect(stageDays([stage(20, "MANDATE"), stage(80, "MANDATE"), stage(0, "STEADY"), stage(100, "RENEWAL")], before, year)).toEqual([4, 20, 0, 10]);
    // Twelve months are how long the agreement runs, not how long a new part of it takes.
    expect(stageDays([...before, stage(100, "INBOUND")], before, year)).toEqual([10, 20, 0, 10, 0]);
  });
});

describe("shareOut: what the others keep when one takes or leaves its share", () => {
  const sum = (list) => list.reduce((a, b) => a + b, 0);

  it("keeps their proportions and totals exactly what is asked", () => {
    expect(shareOut([50, 30, 20], 90)).toEqual([45, 27, 18]);
    expect(shareOut([45, 27, 18], 100)).toEqual([50, 30, 20]);
    // Rounded one by one these make 99 and 102.
    expect(shareOut([1, 1, 1], 100)).toEqual([34, 33, 33]);
    expect(sum(shareOut([7, 7, 7, 7, 7, 7], 100))).toBe(100);
  });

  it("leaves every stage that had a share at least one point, and gives none to one that had none", () => {
    expect(shareOut([98, 1, 1], 3)).toEqual([1, 1, 1]);
    expect(shareOut([90, 0, 10], 50)).toEqual([45, 0, 5]);
    expect(shareOut([0, 0], 100)).toEqual([0, 0]);
  });

  it("holds for any chain and any share", () => {
    for (let n = 1; n <= 40; n += 1) {
      const weights = Array.from({ length: n }, (_, i) => ((i * 37) % 29) + 1);
      for (let points = n; points <= 100; points += 1) {
        const out = shareOut(weights, points);
        expect(sum(out)).toBe(points);
        expect(Math.min(...out)).toBeGreaterThanOrEqual(1);
      }
    }
  });
});

describe("canAdvance", () => {
  it("PENDING → IN_PROGRESS → DONE", () => {
    expect(canAdvance("PENDING", "IN_PROGRESS")).toBe(true);
    expect(canAdvance("IN_PROGRESS", "DONE")).toBe(true);
  });
  it("block + unblock", () => {
    expect(canAdvance("IN_PROGRESS", "BLOCKED")).toBe(true);
    expect(canAdvance("BLOCKED", "IN_PROGRESS")).toBe(true);
  });
  it("rejects illegal / from-DONE", () => {
    expect(canAdvance("PENDING", "DONE")).toBe(false);
    expect(canAdvance("DONE", "IN_PROGRESS")).toBe(false);
  });
});
