/** The list sorts itself: Today, This Week, then by month, with nothing to file. */
import { expect, it } from "vitest";
import "@/lib/i18n";
import type { NoteRow } from "@/lib/notes-api";
import { groupNotes, whenOf } from "./note-groups";

// A Wednesday, in the machine's own zone: the groups are the reader's days.
const NOW = new Date(2026, 11, 23, 15, 0);
const note = (d: Date) => ({ note_id: d.toISOString(), updated_at: d.toISOString() }) as NoteRow;

it("groups by today, this week from Monday, and the month", () => {
  const groups = groupNotes(
    [new Date(2026, 11, 23, 9), new Date(2026, 11, 22, 9), new Date(2026, 11, 21, 0, 5), new Date(2026, 11, 20, 23), new Date(2026, 10, 3)].map(note),
    NOW,
  );
  expect(groups.map((g) => [g.label, g.notes.length])).toEqual([
    ["Today", 1],
    ["This Week", 2],
    ["December 2026", 1],
    ["November 2026", 1],
  ]);
});

it("says the time today, the day this week, and the date before", () => {
  expect(whenOf(new Date(2026, 11, 23, 9, 5).toISOString(), NOW)).toBe("09:05");
  expect(whenOf(new Date(2026, 11, 21, 9).toISOString(), NOW)).toBe("Mon");
  expect(whenOf(new Date(2026, 10, 3, 9).toISOString(), NOW)).toMatch(/^3 Nov 2026$|^03 Nov 2026$/);
});
