/**
 * Correcting the end of a shift (TIM-05). Reopening a shift Praxis had closed
 * was undone within a minute, because nobody could say when it had ended.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";
import { ReopenShiftModal } from "./attendance-day-dialogs";
import type { AttendanceRow } from "@/lib/hr-api";

const reopenPunch = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return { ...actual, reopenPunch: (...a: unknown[]) => reopenPunch(...a) };
});

const PUNCH = {
  attendance_id: "a1", employee_name: "Ada Mbarga", timezone: "Africa/Douala",
  clock_in_at: "2026-12-22T07:00:00Z", clock_out_at: "2026-12-22T16:30:00Z", auto_closed_at: "2026-12-22T16:31:00Z",
} as AttendanceRow;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  reopenPunch.mockReset().mockResolvedValue({});
});
afterEach(() => vi.useRealTimers());

const show = (now: string) => {
  vi.setSystemTime(new Date(now));
  renderScreen(<ReopenShiftModal punch={PUNCH} onClose={() => {}} onSaved={() => {}} />, {});
  return userEvent.setup();
};

describe("ReopenShiftModal", () => {
  it("starts from the recorded time, in the workplace's zone, and saves the one given", async () => {
    const user = show("2026-12-23T09:00:00Z");
    const field = screen.getByLabelText(/Shift Ended At/);
    expect(field).toHaveValue("22/12/2026 17:30");
    await user.clear(field);
    await user.type(field, "22/12/2026 18:15");
    await user.click(screen.getByRole("button", { name: "Save the Time" }));
    expect(reopenPunch).toHaveBeenCalledWith("a1", "2026-12-22T17:15:00.000Z");
  });

  it("does not offer to leave yesterday's shift running", () => {
    show("2026-12-23T09:00:00Z");
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("can put somebody still at work back on the clock, the same day", async () => {
    const user = show("2026-12-22T17:00:00Z");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Reopen Shift" }));
    expect(reopenPunch).toHaveBeenCalledWith("a1", null);
  });
});
