"use strict";
/**
 * The delivery stage of a file follows its delivery notes (15755): it starts
 * when the first note goes out, and completes when the last of the goods is
 * signed for. It used to complete the moment a DRAFT note was created, so the
 * client read "Delivered" on goods still at the port.
 */
const mockAdvance = jest.fn(async () => ({}));
const mockAllDelivered = jest.fn();
const mockSetting = jest.fn(async () => null);
jest.mock("../../src/modules/operations/milestone/milestone.service", () => ({ advance: (...a) => mockAdvance(...a) }));
jest.mock("../../src/modules/operations/delivery_note/delivery_note.service", () => ({ allDelivered: (...a) => mockAllDelivered(...a) }));
jest.mock("../../src/shared/config/settings", () => ({ getSetting: (...a) => mockSetting(...a) }));

const { run } = require("../../src/orchestration/handlers/advance-milestone-on-op-event");
const registry = require("../../src/orchestration/registry");
require("../../src/orchestration/handlers");

const event = (key) => ({ event_type_key: key, entity_ref: "delivery_note:n1" });
/** A file whose stages are {event that completes it: [code, status]}. */
const file = (stages) => ({
  query: jest.fn(async (sql, params) => {
    if (/SELECT dossier_id FROM delivery_note/.test(sql)) return { rows: [{ dossier_id: "d1" }] };
    const [code, status] = stages[params[1]] || [];
    return { rows: code ? [{ milestone_instance_id: code, code, status }] : [] };
  }),
});
const moves = () => mockAdvance.mock.calls.map(([, a]) => `${a.instanceId}>${a.to}`);

beforeEach(() => jest.clearAllMocks());

test("a note going out starts the delivery, and completes nothing", async () => {
  await expect(run(file({ "delivery_note.delivered": ["DELIVERY", "PENDING"] }), event("delivery_note.issued"))).resolves.toEqual({ started: "DELIVERY" });
  expect(moves()).toEqual(["DELIVERY>IN_PROGRESS"]);
});

test("part of the goods signed for: the delivery stays open", async () => {
  mockAllDelivered.mockResolvedValue(false);
  await expect(run(file({ "delivery_note.delivered": ["DELIVERY", "IN_PROGRESS"] }), event("delivery_note.delivered"))).resolves.toEqual({ skipped: "part of the file is still to be delivered" });
  expect(moves()).toEqual([]);
});

test("the last of the goods signed for: the delivery is done", async () => {
  mockAllDelivered.mockResolvedValue(true);
  await expect(run(file({ "delivery_note.delivered": ["DELIVERY", "IN_PROGRESS"] }), event("delivery_note.delivered"))).resolves.toEqual({ advanced: "DELIVERY" });
  expect(mockAllDelivered).toHaveBeenCalledWith(expect.anything(), { dossierId: "d1" });
  expect(moves()).toEqual(["DELIVERY>DONE"]);
});

test("a delivery confirmed before the stage was started walks through it", async () => {
  mockAllDelivered.mockResolvedValue(true);
  await run(file({ "delivery_note.delivered": ["DELIVERY", "PENDING"] }), event("delivery_note.delivered"));
  expect(moves()).toEqual(["DELIVERY>IN_PROGRESS", "DELIVERY>DONE"]);
});

test("a warehouse's Gate Out completes when the goods leave", async () => {
  await expect(run(file({ "delivery_note.issued": ["GATE_OUT", "PENDING"] }), event("delivery_note.issued"))).resolves.toEqual({ advanced: "GATE_OUT" });
  expect(moves()).toEqual(["GATE_OUT>IN_PROGRESS", "GATE_OUT>DONE"]);
});

test("a stage already done is left alone", async () => {
  await expect(run(file({ "delivery_note.delivered": ["DELIVERY", "DONE"] }), event("delivery_note.delivered"))).resolves.toEqual({ skipped: "already done" });
  expect(moves()).toEqual([]);
});

test.each(["delivery_note.issued", "delivery_note.delivered"])("%s reaches the handler", (key) => {
  expect(registry.getHandlers(key).map((h) => h.handlerKey)).toContain(`${key}:advance-milestone`);
});
