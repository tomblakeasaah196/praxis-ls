"use strict";
/**
 * Taking a booking off a training session (4 Dec 2026).
 *
 * Booking a whole department at once made a wrong booking an everyday case, and
 * there was no way back. Removal is allowed only while the row is still just a
 * booking: once the person is marked attended, or the session is over, the row
 * is evidence a compliance answer and a certificate rest on, and it stays.
 */
jest.mock("../../src/modules/hr/training/training.repo");
jest.mock("../../src/modules/hr/training/training.minutes", () => ({}));
jest.mock("../../src/modules/hr/training/training.diary", () => ({ booked: jest.fn(), unbooked: jest.fn(), changed: jest.fn(), cancelled: jest.fn() }));
jest.mock("../../src/services/ai/transcription.service", () => ({}));
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null),
}));

const repo = require("../../src/modules/hr/training/training.repo");
const { emitEvent, audit } = require("../../src/shared/events/emit");
const service = require("../../src/modules/hr/training/training.service");

const client = {};
const actor = { user_id: "u-1" };
const booking = { training_attendance_id: "a-1", training_id: "t-1", employee_id: "e-1", attended: false };

beforeEach(() => {
  jest.clearAllMocks();
  repo.getAttendee.mockResolvedValue(booking);
  repo.get.mockResolvedValue({ training_id: "t-1", status: "SCHEDULED" });
  repo.deleteAttendee.mockResolvedValue(booking);
});

test("removes a booking on a scheduled session, and audits who did it", async () => {
  const row = await service.removeAttendee(client, { trainingId: "t-1", attendeeId: "a-1", actor });
  expect(row).toEqual(booking);
  expect(repo.deleteAttendee).toHaveBeenCalledWith(client, "a-1");
  expect(emitEvent).toHaveBeenCalledWith(client, expect.objectContaining({ eventTypeKey: "training.attendee_removed", actorUserId: "u-1" }));
  expect(audit).toHaveBeenCalledWith(client, expect.objectContaining({ action: "training.attendee_removed", before: booking }));
});

test("answers null for a booking on another session, so the route says 404", async () => {
  repo.getAttendee.mockResolvedValue({ ...booking, training_id: "t-2" });
  expect(await service.removeAttendee(client, { trainingId: "t-1", attendeeId: "a-1", actor })).toBeNull();
  expect(repo.deleteAttendee).not.toHaveBeenCalled();
});

test("refuses once the person is marked attended: that row is evidence", async () => {
  repo.getAttendee.mockResolvedValue({ ...booking, attended: true });
  await expect(service.removeAttendee(client, { trainingId: "t-1", attendeeId: "a-1", actor })).rejects.toMatchObject({ code: "ATTENDEE_ATTENDED" });
  expect(repo.deleteAttendee).not.toHaveBeenCalled();
});

test.each(["DONE", "CANCELLED"])("refuses on a %s session: its roster is a record", async (status) => {
  repo.get.mockResolvedValue({ training_id: "t-1", status });
  await expect(service.removeAttendee(client, { trainingId: "t-1", attendeeId: "a-1", actor })).rejects.toMatchObject({ code: "TRAINING_CLOSED" });
  expect(repo.deleteAttendee).not.toHaveBeenCalled();
});
