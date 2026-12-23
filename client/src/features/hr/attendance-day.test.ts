import { describe, it, expect } from "vitest";
import { dayStatusLabel, instantIn } from "./attendance-day";

describe("a time typed for a shift", () => {
  it("is the workplace's time, whatever the reader's device says", () => {
    expect(instantIn("2026-12-22T17:30", "Africa/Douala")).toBe("2026-12-22T16:30:00.000Z");
    expect(instantIn("2026-12-22T00:15", "Africa/Douala")).toBe("2026-12-21T23:15:00.000Z");
    expect(instantIn("2026-07-01T09:00", "Europe/Paris")).toBe("2026-07-01T07:00:00.000Z");
  });
});

describe("what a day is called", () => {
  it("names a mission and a suspension", () => {
    expect(dayStatusLabel("ON_MISSION")).toBe("On Mission");
    expect(dayStatusLabel("SUSPENDED")).toBe("Suspended");
    expect(dayStatusLabel("WEEKEND")).toBe("Day Off");
  });
});
