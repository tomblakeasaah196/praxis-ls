"use strict";
/**
 * A delivery note is refused while the steps before the goods leave are not done
 * (owner decision, 31/12/2026; 16701): when it is sent for approval, again when it
 * is approved, and again when it is issued. The refusal names the steps in the
 * reader's language and says where they are finished. Only the CEO lets one
 * through, with a reason. Which steps those are, service by service, is
 * tests/integration/steps-before-delivery.test.js.
 */
jest.mock("../../src/shared/db/tx", () => ({ atomically: async (_c, fn) => fn() }));
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}), emitEvent: jest.fn(async () => {}), resolveActorId: jest.fn(async (_c, id) => id),
}));
let mockStart = {};
jest.mock("../../src/services/workflow/executor", () => ({
  start: jest.fn(async () => mockStart), closeForEntity: jest.fn(async () => 1), workflowFor: jest.fn(async () => null),
  stepsOf: jest.fn(async () => []), applicableSteps: () => [],
}));
let mockLeft = [];
jest.mock("../../src/modules/operations/milestone/milestone.service", () => ({ leftBeforeGoodsLeave: jest.fn(async () => mockLeft) }));
let mockLanguage = "en";
jest.mock("../../src/shared/notifications/mail/language", () => ({
  ...jest.requireActual("../../src/shared/notifications/mail/language"), appLanguage: jest.fn(async () => mockLanguage),
}));
jest.mock("../../src/modules/operations/shipment_details/shipment_details.service", () => ({ snapshotOnto: jest.fn(), forDossier: jest.fn(async () => ({ facets: {} })) }));
jest.mock("../../src/services/documents/numbering.service", () => ({ allocate: jest.fn(async () => ({ number: "BL-2026-0007" })) }));
jest.mock("../../src/services/documents/document.service", () => ({ capture: jest.fn(async () => ({})) }));

const executor = require("../../src/services/workflow/executor");
const numbering = require("../../src/services/documents/numbering.service");
const onApproved = require("../../src/services/workflow/on-approved");
const { audit } = require("../../src/shared/events/emit");
const notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
const repo = require("../../src/modules/operations/delivery_note/delivery_note.repo");
const { schemas } = require("../../src/modules/operations/delivery_note/delivery_note.validator");

const ID = "00000000-0000-4000-8000-000000000042";
const ACTOR = { user_id: "00000000-0000-4000-8000-000000000009" };
const CEO = { ...ACTOR, is_ceo: true };
const DUTIES = { code: "DUTIES_PAID", label_fr: "Droits et taxes payés", label_en: "Duties & taxes paid" };
const RELEASE = { code: "CARRIER_RELEASE", label_fr: "Mainlevée de la compagnie", label_en: "Carrier release" };
const REFUSED = {
  code: "STEPS_NOT_DONE", status: 422, details: { steps: [DUTIES, RELEASE], link: "/operations/files/d1?tab=milestones" },
  message: "These steps come before the goods leave and are not done yet: Duties & taxes paid, Carrier release. Finish them on the operations file, or ask the CEO to let this delivery note through.",
};

let row;
const client = () => ({ query: jest.fn(async () => ({ rows: [] })) });
beforeEach(() => {
  jest.clearAllMocks();
  mockStart = { autoApproved: false };
  mockLeft = [DUTIES, RELEASE];
  mockLanguage = "en";
  row = { delivery_note_id: ID, status: "DRAFT", entity_id: "e1", dossier_id: "d1", consignee: "A client", address: "Zone Bassa, Douala", approval_state: null };
  jest.spyOn(repo, "lockDN").mockImplementation(async () => ({ ...row }));
  jest.spyOn(repo, "getFull").mockImplementation(async () => ({ ...row }));
  jest.spyOn(repo, "listLines").mockResolvedValue([{ label: "Cartons", qty: 24 }]);
  jest.spyOn(repo, "listContainers").mockResolvedValue([]);
  jest.spyOn(repo, "update").mockImplementation(async (_c, _id, patch) => { row = { ...row, ...patch }; return { ...row }; });
});
afterEach(() => jest.restoreAllMocks());

const submit = () => notes.submitForApproval(client(), { id: ID, actor: ACTOR });
const letThrough = (actor, reason) => notes.letThrough(client(), { id: ID, reason, actor });

test("it is not sent for approval, and the refusal names the steps and the way to them", async () => {
  await expect(submit()).rejects.toMatchObject(REFUSED);
  expect(executor.start).not.toHaveBeenCalled();
  expect(row.approval_state).toBeNull();
});

test("the CEO is told how to let it through, not to ask the CEO", async () => {
  await expect(notes.submitForApproval(client(), { id: ID, actor: CEO })).rejects.toMatchObject({
    code: "STEPS_NOT_DONE",
    message: "These steps come before the goods leave and are not done yet: Duties & taxes paid, Carrier release. Finish them on the operations file, or open the delivery note and press Let It Through.",
  });
  expect(executor.start).not.toHaveBeenCalled();
});

test("the steps are named in the reader's language", async () => {
  mockLanguage = "fr";
  await expect(submit()).rejects.toThrow("not done yet: Droits et taxes payés, Mainlevée de la compagnie. Finish");
});

test("with every step done it goes to its approver", async () => {
  mockLeft = [];
  expect(await submit()).toMatchObject({ approval_state: "PENDING" });
});

test("a step reopened while it waits stops the approval, which numbers nothing", async () => {
  row.approval_state = "PENDING";
  await expect(onApproved.dispatch(client(), `delivery_note:${ID}`, ACTOR)).rejects.toMatchObject(REFUSED);
  expect(numbering.allocate).not.toHaveBeenCalled();
  expect(row.status).toBe("DRAFT");
});

test("a step reopened after the approval stops it being issued", async () => {
  row.approval_state = "APPROVED";
  await expect(notes.issue(client(), { id: ID, actor: ACTOR })).rejects.toMatchObject(REFUSED);
  expect(numbering.allocate).not.toHaveBeenCalled();
});

test("the page is told before anybody presses the button, while it is a draft of an open file", async () => {
  const left = async () => (await notes.get(client(), ID)).steps_left;
  expect(await left()).toEqual([DUTIES, RELEASE]);
  // Not a blank of its form: the note itself is complete.
  expect((await notes.get(client(), ID)).issue_blockers).toEqual([]);
  row.file_closed = true;
  expect(await left()).toEqual([]);
  row = { ...row, file_closed: false, status: "ISSUED" };
  expect(await left()).toEqual([]);
});

test("the CEO alone lets it through, and the note and the file both keep why", async () => {
  await expect(letThrough(ACTOR, "The truck is waiting")).rejects.toMatchObject({ code: "CEO_ONLY", status: 403 });
  await expect(letThrough(CEO, " ")).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422, details: { reason: [expect.any(String)] } });
  expect(repo.update).not.toHaveBeenCalled();

  expect(await letThrough(CEO, " The truck is waiting ")).toMatchObject({ steps_left: [], let_through_by: CEO.user_id, let_through_reason: "The truck is waiting" });
  const kept = (action) => audit.mock.calls.map(([, a]) => a).find((a) => a.action === action);
  expect(kept("delivery_note.let_through")).toMatchObject({ entityRef: `delivery_note:${ID}`, after: { reason: "The truck is waiting", steps: ["DUTIES_PAID", "CARRIER_RELEASE"] } });
  expect(kept("dossier.delivery_let_through")).toMatchObject({ entityRef: "dossier:d1", after: { reason: "The truck is waiting", delivery_note_id: ID } });
  expect(await submit()).toMatchObject({ approval_state: "PENDING" });
});

test("it was let through without those steps, not without the ones reopened since", async () => {
  row = { ...row, let_through_at: new Date(), let_through_steps: ["CARRIER_RELEASE"] };
  expect((await notes.get(client(), ID)).steps_left).toEqual([DUTIES]);
  await expect(submit()).rejects.toMatchObject({ details: { steps: [DUTIES] } });
});

test("there is nothing to let through on an issued note, or when nothing holds it", async () => {
  mockLeft = [];
  await expect(letThrough(CEO, "Urgent")).rejects.toMatchObject({ code: "STEPS_DONE" });
  mockLeft = [DUTIES];
  row.status = "ISSUED";
  await expect(letThrough(CEO, "Urgent")).rejects.toMatchObject({ code: "BAD_STATE" });
});

test("moved to another file, it is no longer let through", async () => {
  row = { ...row, let_through_at: new Date(), let_through_by: CEO.user_id, let_through_reason: "Urgent", let_through_steps: ["DUTIES_PAID"] };
  await notes.update(client(), { id: ID, patch: { phone: "600" }, actor: ACTOR });
  expect(row.let_through_reason).toBe("Urgent");
  await notes.update(client(), { id: ID, patch: { dossier_id: "d2" }, actor: ACTOR });
  expect(row).toMatchObject({ let_through_at: null, let_through_by: null, let_through_reason: null, let_through_steps: null });
});

test("the reason is asked by the address too", () => {
  expect(schemas.letThrough.safeParse({}).success).toBe(false);
  expect(schemas.letThrough.safeParse({ reason: "The truck is waiting" }).success).toBe(true);
});
