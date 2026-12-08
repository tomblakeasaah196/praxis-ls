import { describe, expect, it } from "vitest";
import type { CalendarEvent, Deadline } from "../api";
import { DAY_LABELS, indexDeadlinesByDay, indexEventsByDay, isoDay, monthCells, weekCells } from "./dates";

describe("Calendar tenant-day indexing", () => {
  const event = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    calendar_event_id: "e1",
    title: "Night handover",
    event_type: "meeting",
    location: null,
    description: null,
    start_at: "2026-09-18T22:30:00.000Z",
    end_at: "2026-09-19T00:30:00.000Z",
    all_day: false,
    recurrence_rule: null,
    reminder_minutes: null,
    remind_at: null,
    created_by: "u1",
    created_by_name: "A User",
    entity_type: null,
    entity_id: null,
    scope_id: null,
    link_url: null,
    entity_label: null,
    has_link: false,
    participant_count: 0,
    created_at: "2026-09-01T00:00:00.000Z",
    updated_at: "2026-09-01T00:00:00.000Z",
    ...over,
  });

  it("files a spanning event by the tenant day, not the browser day", () => {
    const byDay = indexEventsByDay([event()], "Africa/Douala");
    expect([...byDay.keys()]).toEqual(["2026-09-18", "2026-09-19"]);
    expect(
      indexEventsByDay([event()], "America/New_York").has("2026-09-18"),
    ).toBe(true);
  });

  it("files deadline instants by the same tenant clock", () => {
    const deadline = {
      kind: "task",
      task_id: "t1",
      subtask_id: null,
      title: "Close the advance",
      task_title: null,
      at: "2026-09-18T22:30:00.000Z",
      status: "IN_PROGRESS",
      priority: "HIGH",
      is_done: false,
      is_overdue: false,
    } as Deadline;
    expect(
      indexDeadlinesByDay([deadline], "Asia/Tokyo").has("2026-09-19"),
    ).toBe(true);
  });
});

describe("Calendar weeks start on Monday (D3)", () => {
  it("labels the columns Monday first, so a phone reads M T W T F S S", () => {
    expect(DAY_LABELS.map((d) => d.charAt(0)).join(" ")).toBe("M T W T F S S");
  });

  it("opens a month grid on the Monday on or before the 1st", () => {
    // 1 September 2026 is a Tuesday: the grid starts on Monday 31 August.
    const cells = monthCells(2026, 8);
    expect(cells).toHaveLength(42);
    expect(isoDay(cells[0])).toBe("2026-08-31");
    // A month that starts on a Monday starts on its own 1st (June 2026).
    expect(isoDay(monthCells(2026, 5)[0])).toBe("2026-06-01");
    // One that starts on a Sunday still needs the Monday before (November 2026).
    expect(isoDay(monthCells(2026, 10)[0])).toBe("2026-10-26");
  });

  it("snaps a week to Monday to Sunday, a Sunday included", () => {
    const week = weekCells(new Date(2026, 8, 20)); // Sunday the 20th
    expect(isoDay(week[0])).toBe("2026-09-14");
    expect(isoDay(week[6])).toBe("2026-09-20");
    expect(isoDay(weekCells(new Date(2026, 8, 14))[0])).toBe("2026-09-14");
  });
});
