"use strict";
/**
 * A delivery note follows the transit order (DEL-01 to DEL-03, 26/12/2026):
 * locked once approved, opened again with a reason under the same number, and
 * delivered by the client's own signature.
 */
jest.mock("../../src/shared/db/tx", () => ({ atomically: async (_c, fn) => fn() }));
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}), emitEvent: jest.fn(async () => {}), resolveActorId: jest.fn(async (_c, id) => id),
}));
jest.mock("../../src/services/documents/numbering.service", () => ({ allocate: jest.fn(async () => ({ number: "DN-2026-0099" })) }));
jest.mock("../../src/services/documents/document.service", () => ({ capture: jest.fn(async () => ({})) }));
jest.mock("../../src/modules/operations/shipment_details/shipment_details.service", () => ({ snapshotOnto: jest.fn(), forDossier: jest.fn() }));
jest.mock("../../src/modules/vault/document_signature/document_signature.service", () => ({ supersedeAll: jest.fn(async () => ["s1"]) }));
let mockRequests = [];
jest.mock("../../src/modules/vault/signature_request/signature_request.repo", () => ({
  ...jest.requireActual("../../src/modules/vault/signature_request/signature_request.repo"),
  lockRequest: jest.fn(), nextPendingParty: jest.fn(async () => null), transitionRequest: jest.fn(async () => ({})),
  signerNotes: jest.fn(async () => "One carton torn"),
  outsideSignature: jest.fn(async () => ({ signer_name: "Awa Ndiaye", signed_at: "2026-12-29T15:30:00.000Z" })),
}));
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: jest.fn(async () => ({ sent: true })) }));

const { audit, emitEvent } = require("../../src/shared/events/emit");
const numbering = require("../../src/services/documents/numbering.service");
const signatures = require("../../src/modules/vault/document_signature/document_signature.service");
const requests = require("../../src/modules/vault/signature_request/signature_request.service");
const { notify } = require("../../src/modules/notification/notification.service");
const repo = require("../../src/modules/operations/delivery_note/delivery_note.repo");
const notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
const declined = require("../../src/orchestration/handlers/signature-declined-tell-sender");
const signedOnline = require("../../src/orchestration/handlers/delivery-note-signed-tell-sender");

const ID = "00000000-0000-4000-8000-000000000042";
const REF = `delivery_note:${ID}`;
const ME = { user_id: "00000000-0000-4000-8000-000000000001" };
const SENDER = "00000000-0000-4000-8000-000000000002";
const [KEPT, GONE, ADDED] = ["a", "b", "c"].map((x) => `00000000-0000-4000-8000-00000000000${x}`);

let row;
let signed;
let file;
const client = {
  query: jest.fn(async (sql) => {
    if (/feature_state/.test(sql)) return { rows: [{ state: "on" }] };
    if (/FROM document_signature/.test(sql)) return { rows: signed };
    if (/SELECT status FROM dossier_visible/.test(sql)) return { rows: [{ status: file }] };
    return { rows: [] };
  }),
};
const correct = (patch, more = {}) => notes.update(client, { id: ID, patch, unlockReason: "They moved to gate 4", actor: ME, ...more });

beforeEach(() => {
  jest.clearAllMocks();
  signed = [{ party: "INTERNAL", signer_name: "Ada Test" }];
  mockRequests = [];
  file = "OPEN";
  row = {
    delivery_note_id: ID, status: "ISSUED", approval_state: "APPROVED", entity_id: "e1", dossier_id: "d1", doc_number: "DN-2026-0007",
    consignee: "Acme", address: "Zone Bassa", delivery_date: "2026-12-28", issued_at: "2026-12-26T09:00:00Z", shipment_details_snapshot: { a: 1 },
    sent_at: "2026-12-26", sent_by: SENDER, sent_to: "client@example.test",
  };
  jest.spyOn(requests, "list").mockImplementation(async () => mockRequests);
  jest.spyOn(requests, "voidRequest").mockResolvedValue({});
  jest.spyOn(repo, "lockDN").mockImplementation(async () => (row ? { ...row } : null));
  jest.spyOn(repo, "getFull").mockImplementation(async () => ({ ...row, ref: row.doc_number, client_name: "Acme" }));
  jest.spyOn(repo, "listLines").mockResolvedValue([{ label: "Cartons", qty: 2 }]);
  jest.spyOn(repo, "listContainers").mockResolvedValue([]);
  jest.spyOn(repo, "refusalTold").mockResolvedValue(false);
  jest.spyOn(repo, "toTell").mockResolvedValue([SENDER]);
  jest.spyOn(repo, "update").mockImplementation(async (_c, _id, patch) => { row = { ...row, ...patch }; return { ...row }; });
});
afterEach(() => jest.restoreAllMocks());

describe("locked, and corrected", () => {
  test("nothing on an approved note changes, not even the phone or the planned day", async () => {
    await expect(notes.update(client, { id: ID, patch: { phone: "+237 600" }, actor: ME })).rejects.toMatchObject({ code: "LOCKED", message: expect.stringMatching(/Unlock it first/) });
    await expect(notes.update(client, { id: ID, lines: [], actor: ME })).rejects.toMatchObject({ code: "LOCKED" });
    expect(repo.update).not.toHaveBeenCalled();
  });

  test("one save opens it and changes it: a draft under the same number, our signature and the client's link withdrawn", async () => {
    mockRequests = [{ request_id: "r1", status: "SENT" }, { request_id: "r2", status: "COMPLETED" }];
    expect(await correct({ address: "Gate 4" })).toMatchObject({ status: "DRAFT", ref: "DN-2026-0007", approval_state: null, address: "Gate 4" });
    expect(row).toMatchObject({ unlock_reason: "They moved to gate 4", unlocked_by: ME.user_id, sent_at: null, shipment_details_snapshot: null });
    expect(signatures.supersedeAll).toHaveBeenCalledTimes(1);
    expect(requests.voidRequest.mock.calls.map(([, a]) => a.id)).toEqual(["r1"]);
    expect(audit.mock.calls.map(([, a]) => a.action)).toEqual(["delivery_note.unlocked", "delivery_note.updated"]);
  });

  test("approved again, it keeps its number and the day it was first issued", async () => {
    await correct({ address: "Gate 4" });
    row.approval_state = "APPROVED";
    await notes.issue(client, { id: ID, actor: ME });
    expect(row).toMatchObject({ status: "ISSUED", doc_number: "DN-2026-0007", issued_at: "2026-12-26T09:00:00Z" });
    expect(numbering.allocate).not.toHaveBeenCalled();
  });

  test.each([
    ["the client signed", { status: "DELIVERED" }, "PAPER_SIGNED"],
    ["it waits for approval", { status: "DRAFT", approval_state: "PENDING" }, "PAPER_AWAITING_APPROVAL"],
    ["a colleague opened it meanwhile", { status: "DRAFT", approval_state: null }, "PAPER_NOT_LOCKED"],
    ["it is cancelled", { status: "CANCELLED" }, "LOCKED"],
  ])("not when %s", async (_name, over, code) => {
    row = { ...row, ...over };
    await expect(correct({ address: "Gate 4" })).rejects.toMatchObject({ code });
    expect(row.address).toBe("Zone Bassa");
  });

  test.each([["file", { dossier_id: "d2" }], ["company", { entity_id: "e2" }]])("a numbered note stays on its %s", async (_name, patch) => {
    await expect(correct(patch)).rejects.toMatchObject({ code: "LOCKED", message: expect.stringMatching(/cancel this note and write a new one/) });
    row = { ...row, status: "DRAFT", approval_state: null, doc_number: null };
    await expect(notes.update(client, { id: ID, patch, actor: ME })).resolves.toMatchObject(patch);
  });

  test("a container kept on it left the port the day it left; one taken off goes back", async () => {
    const box = (id, day) => ({ dossier_container_unit_id: id, left_port_on: day });
    repo.listContainers.mockResolvedValue([box(KEPT, "2026-12-26"), box(GONE, "2026-12-26")]);
    jest.spyOn(repo, "unitsOnDossier").mockResolvedValue(new Map([[KEPT, { container_no: "ONE" }], [ADDED, { container_no: "TWO" }]]));
    jest.spyOn(repo, "deliveredUnits").mockResolvedValue(new Map());
    jest.spyOn(repo, "linesOnDossier").mockResolvedValue(new Map());
    jest.spyOn(repo, "deleteContainers").mockResolvedValue({});
    const back = jest.spyOn(repo, "backInPort").mockResolvedValue(1);
    const put = jest.spyOn(repo, "insertContainer").mockResolvedValue({});
    await correct({}, { containers: [{ dossier_container_unit_id: KEPT }, { dossier_container_unit_id: ADDED }] });
    expect(back).toHaveBeenCalledWith(client, ID, { keep: [KEPT, ADDED] });
    expect(put.mock.calls.map(([, c]) => [c.dossier_container_unit_id, c.left_port_on])).toEqual([[KEPT, "2026-12-26"], [ADDED, undefined]]);
  });
});

test("goods are not received before the day their note was issued", async () => {
  const confirm = (receivedAt) => notes.confirmDelivery(client, { id: ID, receivedByName: "Awa Ndiaye", receivedAt, proof: "NONE", reason: "The driver has the signed copy", actor: ME });
  await expect(confirm("2026-12-25T10:00:00Z")).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "The goods cannot have been received before the day this note was issued." });
  // Earlier the same day is somebody issuing it as the lorry leaves.
  await expect(confirm("2026-12-26T06:00:00Z")).resolves.toMatchObject({ status: "DELIVERED" });
});

/** SIG-01: once the client has signed, a mistake is corrected as the next version. */
describe("corrected as the next version", () => {
  const next = (more = {}) => notes.correct(client, { id: ID, reason: "Wrong gate", actor: ME, ...more });

  test("is for a delivered note: one still waiting for the client is unlocked instead", async () => {
    await expect(next()).rejects.toMatchObject({ code: "BAD_STATE", message: expect.stringMatching(/Use Request Unlock/) });
  });

  // One of two people on their side has signed: neither way out of it may be shut.
  test("is for one the client has signed, though a second person of theirs is still asked", async () => {
    jest.spyOn(require("../../src/modules/vault/document_signature/signed_paper.service"), "end").mockResolvedValue({ version: 2 });
    signed = [{ party: "INTERNAL", signer_name: "Us" }, { party: "EXTERNAL", signer_name: "Awa" }];
    await expect(correct({ address: "Gate 4" })).rejects.toMatchObject({ code: "PAPER_SIGNED" });
    await expect(next()).resolves.toMatchObject({ status: "DRAFT", ref: "DN-2026-0007" });
  });

  test("the next version keeps the number, and is received and signed for again", async () => {
    jest.spyOn(require("../../src/modules/vault/document_signature/signed_paper.service"), "end").mockResolvedValue({ version: 2 });
    row = { ...row, status: "DELIVERED", received_by_name: "Awa", received_at: "2026-12-28", reservations: "One torn", signature_request_id: "r1" };
    await next();
    expect(row).toMatchObject({
      status: "DRAFT", doc_number: "DN-2026-0007", approval_state: null, received_by_name: null, received_at: null, reservations: null, signature_request_id: null,
    });
  });

  // APP-50: the transit order's own way. One save opens it and changes it, and the draft says who opened it and why.
  test("one save opens it and changes it", async () => {
    jest.spyOn(require("../../src/modules/vault/document_signature/signed_paper.service"), "end").mockImplementation(async () => { signed = []; return { version: 2 }; });
    row = { ...row, status: "DELIVERED", received_by_name: "Awa", received_at: "2026-12-28" };
    expect(await next({ patch: { address: "Gate 4" } })).toMatchObject({ status: "DRAFT", ref: "DN-2026-0007", address: "Gate 4" });
    expect(row).toMatchObject({ unlock_reason: "Wrong gate", unlocked_by: ME.user_id });
    expect(audit.mock.calls.map(([, a]) => a.action)).toEqual(["delivery_note.corrected", "delivery_note.updated"]);
  });
});

describe("the client signs online", () => {
  /** The last signature of the request comes in. */
  const complete = () => requests.advance(client, { request: { request_id: "r1", doc_type: "DELIVERY_NOTE", entity_ref: REF } });

  test("the note is delivered: by whom and when is what they signed", async () => {
    await complete();
    expect(row).toMatchObject({ status: "DELIVERED", received_by_name: "Awa Ndiaye", received_at: "2026-12-29T15:30:00.000Z", signature_request_id: "r1", reservations: "One carton torn" });
    expect(emitEvent).toHaveBeenCalledWith(client, expect.objectContaining({ eventTypeKey: "delivery_note.delivered", payload: { signature_request_id: "r1", online: true, closed_by: null } }));
  });

  test("one with its signed copy already is left alone", async () => {
    row = { ...row, status: "DELIVERED", received_by_name: "Somebody", signature_vault_id: "v1" };
    await complete();
    expect(row.received_by_name).toBe("Somebody");
  });

  test("one confirmed without a signature gets it now, and keeps the day it was delivered (BIL-10)", async () => {
    row = { ...row, status: "DELIVERED", received_by_name: "Somebody", received_at: "2026-12-28T09:00:00.000Z", proof_kind: "NONE" };
    await complete();
    expect(row).toMatchObject({ received_by_name: "Awa Ndiaye", received_at: "2026-12-28T09:00:00.000Z", signature_request_id: "r1" });
  });

  test("whoever sent it is told; one confirmed by hand is known here", async () => {
    row = { ...row, status: "DELIVERED", received_by_name: "Awa Ndiaye" };
    expect(await signedOnline.run(client, { entity_ref: REF, payload: { online: true, signature_request_id: "r1" } })).toEqual({ told: 1 });
    expect(notify).toHaveBeenCalledWith(client, expect.objectContaining({
      userId: SENDER, title: "Acme signed delivery note DN-2026-0007", body: "Received by Awa Ndiaye.", url: `/operations/delivery-notes/${ID}`,
    }));
    expect(await signedOnline.run(client, { entity_ref: REF, payload: {} })).toHaveProperty("skipped");
  });

  test("refused: whoever sent it is told why", async () => {
    expect(await declined.run(client, { entity_ref: REF, payload: { request_id: "r1", reason: "One box is missing" } })).toEqual({ told: 1 });
    expect(notify).toHaveBeenCalledWith(client, expect.objectContaining({ title: "Acme refused delivery note DN-2026-0007", body: "Reason: One box is missing" }));
  });
});

describe("what its form reads of the file", () => {
  const cache = require("../../src/shared/cache/identity-cache");
  const { router } = require("../../src/modules/operations/delivery_note/delivery_note.routes");
  const guard = router.stack.find((l) => l.route && l.route.path === "/prefill").route.stack[0].handle;
  const ask = async (column) => {
    jest.spyOn(cache, "getGrants").mockResolvedValue([{ [column]: true }]);
    jest.spyOn(cache, "getUserScopeClosure").mockResolvedValue([]);
    return guard({ user: { user_id: ME.user_id, role_ids: ["r"] }, identityDb: (fn) => fn({}) }, {}, () => "in");
  };
  afterEach(() => jest.restoreAllMocks());

  it.each(["can_create", "can_update", "can_approve"])("is for whoever may raise or correct one: %s", async (column) => {
    expect(await ask(column)).toBe("in");
  });
  it("and for nobody who may only read", async () => {
    await expect(ask("can_read")).rejects.toMatchObject({ code: "PERMISSION_DENIED", status: 403 });
  });
});
