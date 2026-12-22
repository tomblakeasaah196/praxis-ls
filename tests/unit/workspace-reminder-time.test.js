/**
 * When a "minutes before" reminder rings (reminder-time.js).
 *
 * Expected instants are worked out by hand for Africa/Douala, UTC+1 all year:
 * 08:00 there is 07:00Z.
 */
"use strict";

const { ringAt, isOver } = require("../../src/modules/dashboard/workspace/reminder-time");

const NOW = new Date("2026-12-22T12:00:00Z");
const ring = (over) => ringAt({ minutes: 60, timeZone: "Africa/Douala", now: NOW, ...over });

describe("ringAt", () => {
  it("counts back from the due or start moment", () => {
    expect(ring({ at: "2026-12-23T14:00:00Z" })).toBe("2026-12-23T13:00:00.000Z");
    expect(ring({ at: "2026-12-23T14:00:00Z", minutes: 0 })).toBe("2026-12-23T14:00:00.000Z");
    expect(ring({ at: new Date("2027-01-05T09:00:00Z"), minutes: 10080 })).toBe("2026-12-29T09:00:00.000Z");
  });

  it("counts an all-day event back from 08:00 on the company's clock, not from midnight", () => {
    // Midnight on the 25th in Douala.
    const at = "2026-12-24T23:00:00Z";
    expect(ring({ at, allDay: true, minutes: 0 })).toBe("2026-12-25T07:00:00.000Z");
    expect(ring({ at, allDay: true, minutes: 1440 })).toBe("2026-12-24T07:00:00.000Z");
    // The same event for a company in Paris starts at 23:00Z too, and 08:00 there is 07:00Z.
    expect(ring({ at, allDay: true, minutes: 15, timeZone: "Europe/Paris" })).toBe("2026-12-25T06:45:00.000Z");
  });

  it("is silent when its moment has gone, or there is no date", () => {
    expect(ring({ at: "2026-12-22T12:30:00Z" })).toBeNull();
    expect(ring({ at: "2026-12-22T13:00:00Z" })).toBeNull();
    expect(ring({ at: "2026-12-01T13:00:00Z", minutes: 0 })).toBeNull();
    expect(ring({ at: null })).toBeNull();
  });

  it("late: an occurrence just created still rings while it is ahead, and not once it is over", () => {
    expect(ring({ at: "2026-12-22T12:30:00Z", late: true })).toBe("2026-12-22T11:30:00.000Z");
    expect(ring({ at: "2026-12-22T11:59:00Z", late: true })).toBeNull();
  });
});

describe("isOver", () => {
  it("only a minutes-before reminder, and only an hour after the thing itself", () => {
    expect(isOver({ minutes: 60, end: "2026-12-22T10:59:00Z", now: NOW })).toBe(true);
    expect(isOver({ minutes: 60, end: "2026-12-22T11:30:00Z", now: NOW })).toBe(false);
    expect(isOver({ minutes: null, end: "2026-12-01T10:00:00Z", now: NOW })).toBe(false);
    expect(isOver({ minutes: 60, end: null, now: NOW })).toBe(false);
  });
});
