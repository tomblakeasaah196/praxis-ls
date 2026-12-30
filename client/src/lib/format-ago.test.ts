/**
 * How long ago, in words beside a date (`agoFmt`). Like `format-dates.test.ts`,
 * the zones are set by hand: the suite runs in UTC, and what is "yesterday" is a
 * question of the reader's own midnight.
 */
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/lib/i18n";
import { agoFmt } from "./format";

const inDouala = <T>(fn: () => T): T => {
  const previous = process.env.TZ;
  process.env.TZ = "Africa/Douala";
  try {
    return fn();
  } finally {
    process.env.TZ = previous;
  }
};
/** What a reader in Douala is told at `now` of what happened at `at`. */
const ago = (at: string | Date | null | undefined, now: string) => inDouala(() => agoFmt(at, new Date(now)));

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("agoFmt", () => {
  // 16 January 2027, 15:00 in Douala.
  const NOW = "2027-01-16T14:00:00Z";

  it.each([
    ["2027-01-16T13:59:30Z", "just now"],
    ["2027-01-16T13:59:00Z", "1 minute ago"],
    ["2027-01-16T13:35:00Z", "25 minutes ago"],
    ["2027-01-16T13:00:00Z", "1 hour ago"],
    ["2027-01-16T10:59:00Z", "3 hours ago"],
    ["2027-01-15T14:00:00Z", "yesterday"],
    ["2027-01-13T09:00:00Z", "3 days ago"],
    ["2026-12-17T09:00:00Z", "30 days ago"],
    ["2026-12-16T09:00:00Z", "1 month ago"],
    ["2026-08-20T09:00:00Z", "4 months ago"],
    ["2026-01-17T09:00:00Z", "11 months ago"],
    ["2026-01-16T09:00:00Z", "1 year ago"],
    ["2023-06-01T09:00:00Z", "3 years ago"],
  ])("%s is %s", (at, words) => {
    expect(ago(at, NOW)).toBe(words);
  });

  it("counts days by the reader's midnight, not by 24 hours", () => {
    // Monday 23:30 in Douala, read on Tuesday at 07:00.
    expect(ago("2027-01-18T22:30:00Z", "2027-01-19T06:00:00Z")).toBe("yesterday");
    // The same evening, half an hour before midnight.
    expect(ago("2027-01-18T20:00:00Z", "2027-01-18T22:30:00Z")).toBe("2 hours ago");
    // A few minutes on either side of midnight are still minutes.
    expect(ago("2027-01-18T22:55:00Z", "2027-01-18T23:05:00Z")).toBe("10 minutes ago");
  });

  it("gives a day alone no hour", () => {
    expect(ago("2027-01-16", NOW)).toBe("today");
    expect(ago("2027-01-15", NOW)).toBe("yesterday");
    expect(ago("2026-12-16", NOW)).toBe("1 month ago");
  });

  it("says nothing of a day to come, nor of what is not a date", () => {
    expect(ago("2027-01-17", NOW)).toBe("");
    expect(ago("2027-01-16T18:00:00Z", NOW)).toBe("");
    for (const none of [null, undefined, "", "not a date"]) expect(ago(none, NOW)).toBe("");
  });

  it("takes a server a little ahead of this device for now", () => {
    expect(ago("2027-01-16T14:00:20Z", NOW)).toBe("just now");
  });

  it("is said in French", async () => {
    await i18n.changeLanguage("fr");
    expect(ago("2027-01-16T13:59:50Z", NOW)).toBe("à l'instant");
    expect(ago("2027-01-16T13:35:00Z", NOW)).toBe("il y a 25 minutes");
    expect(ago("2027-01-16T13:00:00Z", NOW)).toBe("il y a 1 heure");
    expect(ago("2027-01-15T14:00:00Z", NOW)).toBe("hier");
    expect(ago("2027-01-13T09:00:00Z", NOW)).toBe("il y a 3 jours");
    expect(ago("2026-12-16T09:00:00Z", NOW)).toBe("il y a 1 mois");
    expect(ago("2023-06-01T09:00:00Z", NOW)).toBe("il y a 3 ans");
  });
});
