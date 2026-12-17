/**
 * A call's length always carries its units (CALL-05): "17:33" beside a date
 * read as the time of day the call happened.
 */
import { describe, it, expect } from "vitest";
import { callDuration, callStartedAt } from "./call-labels";

describe("callDuration", () => {
  it("labels minutes and seconds", () => {
    expect(callDuration(1053)).toBe("17 min 33 s");
    expect(callDuration(312)).toBe("5 min 12 s");
    expect(callDuration(60)).toBe("1 min 0 s");
  });

  it("drops the minutes under one minute, and adds hours past one", () => {
    expect(callDuration(45)).toBe("45 s");
    expect(callDuration(3725)).toBe("1 h 2 min 5 s");
  });

  it("is empty for a call that never connected", () => {
    expect(callDuration(0)).toBeNull();
    expect(callDuration(null)).toBeNull();
  });
});

describe("callStartedAt", () => {
  it("is day-first with a 24-hour clock, in the reader's zone", () => {
    expect(callStartedAt(new Date(2026, 11, 16, 23, 11).toISOString())).toBe("16/12/2026, 23:11");
  });

  it("is empty without a start", () => {
    expect(callStartedAt(null)).toBeNull();
    expect(callStartedAt("not a date")).toBeNull();
  });
});
