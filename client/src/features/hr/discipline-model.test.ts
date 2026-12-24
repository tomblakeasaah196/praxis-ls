/**
 * What a sanction's state is called. Pinned: one approved for a later day is
 * Upcoming until that day, then In Effect, and only an approved one is asked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { sanctionApprovalEffect, sanctionStatusLabel, sanctionStatusTone } from "./discipline-model";

describe("a sanction's state", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 23, 9, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is Upcoming until its first day", () => {
    expect(sanctionStatusLabel("ACTIVE", "2026-12-28")).toBe("Upcoming");
    expect(sanctionStatusTone("ACTIVE", "2026-12-28")).toBe("warn");
  });

  it("is In Effect from its first day on, and when no day is known", () => {
    for (const from of ["2026-12-23", "2026-12-01T00:00:00.000Z", null, undefined]) {
      expect(sanctionStatusLabel("ACTIVE", from)).toBe("In Effect");
      expect(sanctionStatusTone("ACTIVE", from)).toBe("bad");
    }
  });

  it("says before approving that it begins later, or now", () => {
    expect(sanctionApprovalEffect("2026-12-28")).toBe("It takes effect on 28 Dec 2026. The employee is told in My HR now.");
    for (const from of ["2026-12-23", "2026-12-01", null]) {
      expect(sanctionApprovalEffect(from)).toBe("It takes effect now and the employee is told in My HR.");
    }
  });

  it("keeps every other state, whatever its first day", () => {
    expect(sanctionStatusLabel("PENDING_APPROVAL", "2026-12-28")).toBe("Awaiting Approval");
    expect(sanctionStatusLabel("LIFTED", "2026-12-28")).toBe("Lifted");
    expect(sanctionStatusLabel(null)).toBe("");
  });
});
