/**
 * The two ends of a certified conversation. A wrong end here is a certificate
 * of the wrong period, so each rule is held: what a typed time means, on which
 * day the list looks, and which way round the ends are.
 */
import { describe, expect, it } from "vitest";
import type { PickMessage } from "@/lib/certificate-api";
import { dayBounds, endOfDay, messageAt, reversed, startOfDay, toFieldValue } from "./period";

const at = (h: number, m: number, s = 0) => new Date(2026, 11, 22, h, m, s);
const msg = (id: string, when: Date): PickMessage => ({
  message_id: id, created_at: when.toISOString(), author: "Awa", side: "STAFF", text: id, deleted: false, files: [], has_location: false,
});
const day = [msg("a", at(8, 41, 12)), msg("b", at(9, 10, 5)), msg("c", at(9, 10, 50)), msg("d", at(18, 0))];
const pick = (value: string, side: "start" | "end") => messageAt(day, value, side)?.message_id ?? null;

describe("the message a typed time means", () => {
  it("starts at the first message from that minute on", () => {
    expect(pick("2026-12-22T00:00", "start")).toBe("a");
    expect(pick("2026-12-22T08:41", "start")).toBe("a");
    expect(pick("2026-12-22T08:42", "start")).toBe("b");
    expect(pick("2026-12-22T09:10", "start")).toBe("b");
  });

  it("ends at the last message of that minute, seconds included", () => {
    expect(pick("2026-12-22T09:10", "end")).toBe("c");
    expect(pick("2026-12-22T17:59", "end")).toBe("c");
    expect(pick("2026-12-22T23:59", "end")).toBe("d");
  });

  it("takes the nearest one when there is none on that side", () => {
    expect(pick("2026-12-22T19:00", "start")).toBe("d");
    expect(pick("2026-12-22T07:00", "end")).toBe("a");
  });

  it("picks nothing from an empty day or a half-typed time", () => {
    expect(messageAt([], "2026-12-22T09:00", "start")).toBeNull();
    expect(pick("", "start")).toBeNull();
  });
});

describe("the day around a time", () => {
  it("runs from midnight to midnight on the reader's clock", () => {
    const { since, until } = dayBounds("2026-12-31T15:30");
    expect(since).toBe(new Date(2026, 11, 31).toISOString());
    expect(until).toBe(new Date(2027, 0, 1).toISOString());
  });

  it("keeps the field's own shape", () => {
    expect(toFieldValue(at(8, 5))).toBe("2026-12-22T08:05");
    expect(startOfDay("2026-12-22T08:05")).toBe("2026-12-22T00:00");
    expect(endOfDay("2026-12-22T08:05")).toBe("2026-12-22T23:59");
  });
});

describe("which way round", () => {
  it("is reversed only when the last was sent before the first", () => {
    expect(reversed(day[1], day[0])).toBe(true);
    expect(reversed(day[0], day[1])).toBe(false);
    expect(reversed(day[0], day[0])).toBe(false);
    expect(reversed(day[0], null)).toBe(false);
  });
});
