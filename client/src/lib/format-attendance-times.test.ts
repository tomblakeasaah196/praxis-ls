/**
 * Clock times and distances for attendance (owner, 4 Dec 2026: "exact clock-in
 * and clock-out times", and "734426 m" should read "734 km").
 *
 * Times are pinned to the WORKPLACE zone, so the same instant reads the same
 * for a manager in Lagos, Paris or on a US-configured laptop.
 */
import { describe, it, expect } from "vitest";
import { dateTimeFmt, distanceFmt, isoDayIn, timeFmt, zoneCity } from "./format";

describe("timeFmt", () => {
  it("reads the wall clock in the given zone, 24-hour", () => {
    expect(timeFmt("2026-12-04T07:47:00Z", "Africa/Douala")).toBe("08:47");
    expect(timeFmt("2026-12-04T16:05:00Z", "Africa/Douala")).toBe("17:05");
  });

  it("says the day when the time fell on another one (a night shift's clock-out)", () => {
    expect(timeFmt("2026-12-04T01:10:00Z", "Africa/Douala", "2026-12-03")).toBe("02:10, 04 Dec");
    expect(timeFmt("2026-12-03T17:00:00Z", "Africa/Douala", "2026-12-03")).toBe("18:00");
  });

  it("falls back to the device clock for a mistyped zone instead of throwing", () => {
    expect(() => timeFmt("2026-12-04T07:47:00Z", "Mars/Olympus")).not.toThrow();
  });

  it("prints a dash for nothing", () => {
    expect(timeFmt(null, "Africa/Douala")).toBe("—");
  });
});

describe("dateTimeFmt with a zone", () => {
  it("is day-first and in the workplace's time", () => {
    expect(dateTimeFmt("2026-12-04T07:47:00Z", "Africa/Douala")).toBe("04 Dec 2026, 08:47");
  });
});

describe("isoDayIn", () => {
  it("is the local day, not the UTC one", () => {
    expect(isoDayIn(new Date("2026-12-03T23:30:00Z"), "Africa/Douala")).toBe("2026-12-04");
  });
});

describe("distanceFmt", () => {
  it("uses metres under a kilometre and kilometres above", () => {
    expect(distanceFmt(120.4)).toBe("120 m");
    expect(distanceFmt(1450)).toBe("1.5 km");
    expect(distanceFmt(734426)).toBe("734 km");
    expect(distanceFmt(null)).toBe("—");
  });
});

describe("zoneCity", () => {
  it("names the place a zone is", () => {
    expect(zoneCity("Africa/Douala")).toBe("Douala");
    expect(zoneCity("America/Port_of_Spain")).toBe("Port of Spain");
    expect(zoneCity(null)).toBe("");
  });
});
