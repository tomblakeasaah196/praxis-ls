/**
 * A call's length always carries its units (CALL-05): "17:33" beside a date
 * read as the time of day the call happened.
 */
import { describe, it, expect } from "vitest";
import { callDuration, callOutcome, callStartedAt, endReasonSentence, offersCallBack } from "./call-labels";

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

/*
 * A call that took place is never "failed" (owner, 29/12/2026). FAILED with an
 * answer and a length is how a lost call was stored before that day.
 */
describe("how a call ended", () => {
  const at = "2026-12-29T09:00:00Z";
  const lost = { status: "ENDED", end_reason: "disconnected", connected_at: at, duration_seconds: 190 } as const;
  const lostBefore = { status: "FAILED", end_reason: "ice_failed", connected_at: at, duration_seconds: 190 } as const;
  const neverConnected = { status: "FAILED", end_reason: "ice_failed", connected_at: null, duration_seconds: 0 } as const;
  const neverHeard = { ...neverConnected, connected_at: at } as const;

  it("reads Connection lost when it had connected, and failed only when it had not", () => {
    expect(callOutcome(lost, true)).toBe("Connection lost");
    expect(callOutcome(lostBefore, false)).toBe("Connection lost");
    expect(callOutcome(neverConnected, true)).toBe("Connection failed");
    expect(callOutcome(neverHeard, true)).toBe("Connection failed");
  });

  it("explains both the same way on the call's page", () => {
    const words = endReasonSentence(lost, true);
    expect(words).toMatch(/connection .* was lost/i);
    expect(endReasonSentence(lostBefore, false)).toBe(words);
    expect(endReasonSentence(neverConnected, true)).not.toBe(words);
  });

  it("a call that came while the reader was on another one is a missed call", () => {
    const busy = { status: "BUSY", end_reason: "busy", connected_at: null, duration_seconds: null } as const;
    expect(callOutcome(busy, false)).toBe("Missed");
    expect(callOutcome(busy, true)).toBe("Busy");
    expect(endReasonSentence(busy, true)).toBe("The person was already on another call.");
    expect(endReasonSentence(busy, false)).toBe("You were on another call when this one came.");
  });

  it("left on hold for five minutes: it took place, so it ended, and says why", () => {
    const held = { status: "ENDED", end_reason: "hold_timeout", connected_at: at, duration_seconds: 400 } as const;
    for (const mine of [true, false]) {
      expect(callOutcome(held, mine)).toBe("Ended on hold");
      expect(endReasonSentence(held, mine)).toMatch(/on hold for 5 minutes/);
      // Neither of them ended it, so both are offered Call Back.
      expect(offersCallBack(held, mine)).toBe(true);
    }
  });
});
