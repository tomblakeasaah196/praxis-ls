/**
 * Training sessions: who is told, how long a pass is good for, and what ending
 * one records (Empower QA HIR-06, 07, 24, 36, 47, 48).
 */
"use strict";

const mockRepo = {
  cfg: { table: "training", pk: "training_id" },
  findById: jest.fn(), get: jest.fn(), create: jest.fn(), update: jest.fn(), presenceRows: jest.fn(), findAttendee: jest.fn(),
  insertAttendee: jest.fn(), getAttendee: jest.fn(), updateAttendee: jest.fn(), listAttendees: jest.fn(), complianceRows: jest.fn(),
  getRequirement: jest.fn(), listRequirements: jest.fn(), accountsOn: jest.fn(), accountsOf: jest.fn(), mine: jest.fn(), listNotes: jest.fn(),
};
const mockLinked = {
  create: jest.fn(), setGuests: jest.fn(), cancel: jest.fn(), restore: jest.fn(), change: jest.fn(), tell: jest.fn(),
  whenOf: jest.fn(async () => "Tue 5 Jan, 09:00"),
};
jest.mock("../../src/modules/hr/training/training.repo", () => mockRepo);
jest.mock("../../src/modules/dashboard/workspace/linked-events", () => mockLinked);
jest.mock("../../src/modules/dashboard/workspace/workspace.time", () => ({ timezoneOf: jest.fn(async () => "Africa/Douala") }));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null),
}));

const rules = require("../../src/modules/hr/training/training.rules");
const diary = require("../../src/modules/hr/training/training.diary");
const service = require("../../src/modules/hr/training/training.service");

const client = { query: jest.fn(async () => ({ rows: [] })) };
const actor = { user_id: "u-hr" };
const NEXT = {
  training_id: "t-1", title: "Fire Safety", status: "SCHEDULED", mode: "IN_PERSON", location: "Meeting room", join_url: null,
  starts_at: "2099-01-05T08:00:00.000Z", ends_at: "2099-01-05T10:00:00.000Z", calendar_event_id: null,
};
const PAST = { ...NEXT, starts_at: "2026-01-05T08:00:00.000Z", ends_at: "2026-01-05T10:00:00.000Z" };

beforeEach(() => {
  jest.clearAllMocks();
  mockLinked.create.mockResolvedValue("ev-1");
  mockRepo.accountsOn.mockResolvedValue(["u-ann", "u-trainer"]);
  mockRepo.accountsOf.mockResolvedValue(["u-ann"]);
  mockRepo.presenceRows.mockResolvedValue([]);
  mockRepo.findAttendee.mockResolvedValue(null);
  mockRepo.insertAttendee.mockImplementation(async (_c, d) => ({ training_attendance_id: "ta-1", ...d }));
  mockRepo.update.mockImplementation(async (_c, id, p) => ({ ...NEXT, training_id: id, ...p }));
  mockRepo.updateAttendee.mockImplementation(async (_c, id, p) => ({ training_attendance_id: id, ...p }));
});

describe("the times of a session", () => {
  test("an end at or before the start is refused in words, on the end box", async () => {
    for (const ends_at of ["2099-01-05T07:00:00Z", NEXT.starts_at]) {
      await expect(service.create(client, { data: { title: "X", mode: "IN_PERSON", location: "Room", starts_at: NEXT.starts_at, ends_at } }))
        .rejects.toMatchObject({ code: "END_BEFORE_START", status: 422, message: "The end must be after the start." });
    }
    expect(mockRepo.create).not.toHaveBeenCalled();
  });

  test("changing one end is checked against the other end already saved", async () => {
    mockRepo.findById.mockResolvedValue(NEXT);
    await expect(service.update(client, { id: "t-1", patch: { starts_at: "2099-01-05T11:00:00Z" } })).rejects.toMatchObject({ code: "END_BEFORE_START" });
    expect(mockRepo.update).not.toHaveBeenCalled();
  });

  test("a session ended without being started keeps the planned times, or the ones given", () => {
    const now = new Date("2026-02-01T12:00:00Z");
    expect(rules.ranWindow({ training: PAST, now })).toEqual({ opened_at: PAST.starts_at, closed_at: PAST.ends_at });
    expect(rules.ranWindow({ training: PAST, opened_at: "2026-01-06T08:00:00Z", closed_at: "2026-01-06T09:00:00Z", now }))
      .toEqual({ opened_at: "2026-01-06T08:00:00.000Z", closed_at: "2026-01-06T09:00:00.000Z" });
    // Started here: it ends when somebody ends it.
    expect(rules.ranWindow({ training: { ...PAST, opened_at: "2026-02-01T10:00:00Z" }, now }).closed_at).toBe(now.toISOString());
  });

  test("one that has not begun cannot be ended, and none ended in the future", () => {
    expect(() => rules.ranWindow({ training: NEXT })).toThrow(/not started yet/);
    expect(() => rules.ranWindow({ training: PAST, closed_at: "2099-01-01T00:00:00Z" })).toThrow(/in the future/);
    expect(() => rules.ranWindow({ training: PAST, closed_at: "2026-01-04T00:00:00Z" })).toThrow(/after the start/);
  });
});

describe("how long a pass is good for", () => {
  test("counts from the day of the session, not the day somebody ticked it", () => {
    expect(rules.sessionDate(PAST, "Africa/Douala")).toBe("2026-01-05");
    // Late evening UTC is already tomorrow in the company's own time.
    expect(rules.sessionDate({ starts_at: "2026-01-05T23:30:00Z" }, "Africa/Douala")).toBe("2026-01-06");
    expect(rules.passExpiry({ attendedOn: "2026-01-05", validMonths: 12 })).toBe("2027-01-05");
    expect(rules.passExpiry({ attendedOn: "2026-01-05", validMonths: null })).toBeNull();
    expect(rules.passExpiry({ attendedOn: "2026-01-05", validMonths: 12, certificateExpiresOn: "2026-06-30" })).toBe("2026-06-30");
  });

  test("a twelve-month course taken three years ago reads Expired", async () => {
    mockRepo.getRequirement.mockResolvedValue({ training_requirement_id: "r-1", title: "Forklift", valid_months: 12, warn_days: 30, is_active: true });
    mockRepo.complianceRows.mockResolvedValue([
      { employee_id: "e-1", full_name: "Ann", attended_on: "2023-01-05", certificate_expires_on: null },
      { employee_id: "e-2", full_name: "Ben", attended_on: null, certificate_expires_on: null },
    ]);
    const out = await service.compliance(client, "r-1");
    const rows = out.people;
    expect(rows.find((r) => r.employee_id === "e-1")).toMatchObject({ status: "EXPIRED", expires_on: "2024-01-05" });
    expect(rows.find((r) => r.employee_id === "e-2")).toMatchObject({ status: "NEVER" });
  });

  test("the certificate of an old session is dated that day", async () => {
    mockRepo.getAttendee.mockResolvedValue({ training_attendance_id: "ta-1", training_id: "t-1", attended: true });
    mockRepo.get.mockResolvedValue({ ...PAST, status: "DONE", closed_at: "2026-03-01T00:00:00Z", requirement_valid_months: 12 });
    await service.updateAttendee(client, { trainingId: "t-1", attendeeId: "ta-1", patch: { certificate_vault_id: "d-1" }, actor });
    expect(mockRepo.updateAttendee.mock.calls[0][2]).toMatchObject({ certificate_issued_on: "2026-01-05", certificate_expires_on: "2027-01-05" });
  });

  test("an expiry typed by hand survives the next tick", async () => {
    mockRepo.getAttendee.mockResolvedValue({
      training_attendance_id: "ta-1", training_id: "t-1", attended: false, certificate_vault_id: "d-1",
      certificate_issued_on: "2026-01-05", certificate_expires_on: "2026-06-30",
    });
    mockRepo.get.mockResolvedValue({ ...PAST, status: "DONE", requirement_valid_months: 12 });
    await service.updateAttendee(client, { trainingId: "t-1", attendeeId: "ta-1", patch: { attended: true }, actor });
    expect(mockRepo.updateAttendee.mock.calls[0][2]).not.toHaveProperty("certificate_expires_on");
  });

  test("nobody can be marked as attended before the session starts", async () => {
    mockRepo.getAttendee.mockResolvedValue({ training_attendance_id: "ta-1", training_id: "t-1", attended: null });
    mockRepo.get.mockResolvedValue(NEXT);
    await expect(service.updateAttendee(client, { trainingId: "t-1", attendeeId: "ta-1", patch: { attended: true }, actor }))
      .rejects.toMatchObject({ code: "TRAINING_NOT_STARTED", status: 409 });
  });
});

describe("telling the people on it", () => {
  test("a booking puts it in their calendar and tells them, with a link to their own list", async () => {
    mockRepo.findById.mockResolvedValue(NEXT);
    await service.addAttendee(client, { trainingId: "t-1", data: { employee_id: "e-1" }, actor });
    expect(mockLinked.create.mock.calls[0][1]).toMatchObject({ type: "training", title: "Fire Safety", startAt: NEXT.starts_at, endAt: NEXT.ends_at });
    expect(mockRepo.update).toHaveBeenCalledWith(client, "t-1", { calendar_event_id: "ev-1" });
    expect(mockLinked.setGuests).toHaveBeenCalledWith(client, "ev-1", ["u-ann", "u-trainer"]);
    expect(mockLinked.tell.mock.calls[0][1]).toMatchObject({ userIds: ["u-ann"], url: diary.MY_TRAININGS, title: "You are booked on a training session" });
    expect(mockLinked.tell.mock.calls[0][1].body).toBe("Fire Safety, Tue 5 Jan, 09:00, Meeting room.");
  });

  test("the roster of a session already over rings nobody", async () => {
    mockRepo.findById.mockResolvedValue(PAST);
    await service.addAttendee(client, { trainingId: "t-1", data: { employee_id: "e-1" }, actor });
    expect(mockLinked.create).not.toHaveBeenCalled();
    expect(mockLinked.tell).not.toHaveBeenCalled();
  });

  test("moving it moves the calendar entry and tells everybody; a new description does not", async () => {
    const on = { ...NEXT, calendar_event_id: "ev-1" };
    mockRepo.findById.mockResolvedValue(on);
    mockRepo.update.mockImplementation(async (_c, _id, p) => ({ ...on, ...p }));
    await service.update(client, { id: "t-1", patch: { description: "Bring boots" }, actor });
    expect(mockLinked.tell).not.toHaveBeenCalled();
    await service.update(client, { id: "t-1", patch: { starts_at: "2099-01-06T08:00:00.000Z", ends_at: "2099-01-06T10:00:00.000Z" }, actor });
    expect(mockLinked.change).toHaveBeenLastCalledWith(client, "ev-1", expect.objectContaining({ start_at: "2099-01-06T08:00:00.000Z" }));
    expect(mockLinked.tell.mock.calls[0][1]).toMatchObject({ title: "A training session has moved", userIds: ["u-ann", "u-trainer"] });
  });

  test("cancelling takes it out of the calendar and says so once", async () => {
    const on = { ...NEXT, calendar_event_id: "ev-1" };
    mockRepo.findById.mockResolvedValue(on);
    mockRepo.update.mockImplementation(async (_c, _id, p) => ({ ...on, ...p }));
    await service.setStatus(client, { id: "t-1", status: "CANCELLED", actor });
    expect(mockLinked.cancel).toHaveBeenCalledWith(client, "ev-1");
    expect(mockLinked.tell.mock.calls[0][1]).toMatchObject({ title: "A training session was cancelled", dedupe: "training:t-1:cancelled" });
  });
});
