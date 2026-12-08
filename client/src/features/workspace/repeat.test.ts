import { describe, expect, it } from "vitest";
import {
  WEEKDAY_OPTIONS,
  buildRule,
  describeRule,
  intervalUnit,
  ordinal,
  parseRule,
  repeatStateFromDue,
} from "./repeat";

describe("repeat: the weekly day list starts on Monday (D3)", () => {
  it("lists Monday to Sunday, each still keyed by its JavaScript day number", () => {
    expect(WEEKDAY_OPTIONS.map((w) => w.label)).toEqual([
      "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
    ]);
    expect(WEEKDAY_OPTIONS.map((w) => w.value)).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });

  it("still writes Sunday as SU and reads it back", () => {
    const rule = buildRule({ ...repeatStateFromDue(null), kind: "weekly", weekday: 0 });
    expect(rule).toBe("FREQ=WEEKLY;BYDAY=SU");
    expect(describeRule(rule)).toBe("Repeats every week on Sunday");
  });
});

describe("repeat — build/parse round trip", () => {
  it("builds a monthly-on-the-14th rule", () => {
    const rule = buildRule({ ...repeatStateFromDue("2026-09-14T17:00:00Z"), kind: "monthly", monthDay: 14 });
    expect(rule).toBe("FREQ=MONTHLY;BYMONTHDAY=14");
  });

  it("round-trips a weekly rule", () => {
    const rule = buildRule({ ...repeatStateFromDue(null), kind: "weekly", weekday: 1, interval: 2 });
    expect(rule).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO");
    const back = parseRule(rule, null);
    expect(back.kind).toBe("weekly");
    expect(back.interval).toBe(2);
    expect(back.weekday).toBe(1);
  });

  it("adds UNTIL as a compact date", () => {
    const rule = buildRule({ ...repeatStateFromDue(null), kind: "daily", until: "2027-09-14" });
    expect(rule).toBe("FREQ=DAILY;UNTIL=20270914");
  });

  it("returns null for does-not-repeat", () => {
    expect(buildRule({ ...repeatStateFromDue(null), kind: "none" })).toBeNull();
  });
});

describe("repeat — describe", () => {
  it("says what a monthly rule means", () => {
    expect(describeRule("FREQ=MONTHLY;BYMONTHDAY=14")).toBe("Repeats every month on the 14th");
  });

  it("falls back to a neutral sentence for an unknown rule", () => {
    expect(describeRule("FREQ=HOURLY")).toBe("Repeats");
    expect(describeRule(null)).toBeNull();
  });
});

describe("repeat — plurals and ordinals (audit item 25)", () => {
  it("makes the unit agree with the number", () => {
    expect(describeRule("FREQ=DAILY")).toBe("Repeats every day");
    expect(describeRule("FREQ=DAILY;INTERVAL=2")).toBe("Repeats every 2 days");
    expect(describeRule("FREQ=WEEKLY;INTERVAL=3;BYDAY=MO")).toBe("Repeats every 3 weeks on Monday");
    expect(describeRule("FREQ=YEARLY;INTERVAL=2")).toBe("Repeats every 2 years");
  });

  it("says the day of the month as an ordinal", () => {
    expect(describeRule("FREQ=MONTHLY;BYMONTHDAY=1")).toBe("Repeats every month on the 1st");
    expect(describeRule("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=22")).toBe("Repeats every 2 months on the 22nd");
    expect(describeRule("FREQ=MONTHLY;BYMONTHDAY=3")).toBe("Repeats every month on the 3rd");
    expect(describeRule("FREQ=MONTHLY;BYMONTHDAY=5")).toBe("Repeats every month on the 5th");
    expect(describeRule("FREQ=MONTHLY;BYMONTHDAY=12")).toBe("Repeats every month on the 12th");
  });

  it("names the Every box's unit", () => {
    expect(intervalUnit("weekly", 1)).toBe("week");
    expect(intervalUnit("weekly", 2)).toBe("weeks");
    expect(intervalUnit("daily", 10)).toBe("days");
    expect(ordinal(11)).toBe("11th");
    expect(ordinal(21)).toBe("21st");
  });
});
