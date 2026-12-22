"use strict";
/**
 * Fault a0cb1996 (22/12/2026): a training saved with its end before its start
 * was refused by the table (`ck_training_window`), so the person read "A value
 * violates a domain constraint" and a fault was filed. The service now says it
 * first, on both ways in, and never sends the row to the database.
 */
jest.mock("../../src/modules/hr/training/training.repo");
jest.mock("../../src/modules/hr/training/training.minutes", () => ({}));
jest.mock("../../src/services/ai/transcription.service", () => ({}));
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => {}),
  audit: jest.fn(async () => {}),
  resolveActorId: jest.fn(async () => null),
}));

const repo = require("../../src/modules/hr/training/training.repo");
const service = require("../../src/modules/hr/training/training.service");

const T10 = "2026-12-22T10:00:00.000Z";
const T09 = "2026-12-22T09:00:00.000Z";
const T12 = "2026-12-22T12:00:00.000Z";
const saved = { training_id: "t1", status: "SCHEDULED", mode: "IN_PERSON", location: "Room 2", starts_at: new Date(T10), ends_at: new Date(T12) };

beforeEach(() => {
  jest.resetAllMocks();
  repo.create.mockImplementation(async (_c, f) => ({ training_id: "t1", ...f }));
  repo.update.mockImplementation(async (_c, _id, f) => ({ ...saved, ...f }));
  repo.findById.mockResolvedValue(saved);
});

test("creating one that ends before it starts is refused in words, before the database", async () => {
  await expect(
    service.create({}, { data: { title: "Forklift", location: "Room 2", starts_at: T10, ends_at: T09 } }),
  ).rejects.toMatchObject({ status: 422, code: "VALIDATION_ERROR", details: { ends_at: [expect.stringMatching(/must end after it starts/)] } });
  expect(repo.create).not.toHaveBeenCalled();
});

test("editing is held to the times already saved: moving only the start past the end", async () => {
  await expect(service.update({}, { id: "t1", patch: { starts_at: "2026-12-22T13:00:00.000Z" } })).rejects.toMatchObject({ status: 422 });
  await expect(service.update({}, { id: "t1", patch: { ends_at: T09 } })).rejects.toMatchObject({ status: 422 });
  expect(repo.update).not.toHaveBeenCalled();
});

test("a good window, a cleared end and an edit that touches neither time all save", async () => {
  await service.create({}, { data: { title: "Forklift", location: "Room 2", starts_at: T09, ends_at: T10 } });
  await service.update({}, { id: "t1", patch: { ends_at: null, starts_at: "2026-12-22T13:00:00.000Z" } });
  repo.findById.mockResolvedValue({ ...saved, ends_at: new Date(T09) }); // a row older than the rule
  await service.update({}, { id: "t1", patch: { title: "Forklift 2" } });
  expect(repo.create).toHaveBeenCalledTimes(1);
  expect(repo.update).toHaveBeenCalledTimes(2);
});
