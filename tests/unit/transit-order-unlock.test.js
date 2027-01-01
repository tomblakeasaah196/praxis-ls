"use strict";
/**
 * An approved transit order is locked, and opened again with a reason (owner,
 * 26/12/2026). "Once approved it is locked and we get an unlock icon there ...
 * and a reason is entered. Then edit. If it has already been signed by the
 * client, NO EDIT."
 *
 *   · Nothing on an approved order changes, not even its departure date.
 *   · Opened again it is a draft under the same number: its approval, our
 *     signature and the client's signing link are gone.
 *   · An order that waits, is open already, is cancelled, or has the client's
 *     signature is not opened.
 *   · The client refusing to sign is told once, to whoever asked them.
 */
jest.mock("../../src/shared/db/tx", () => ({ atomically: async (_c, fn) => fn() }));
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}), emitEvent: jest.fn(async () => {}), resolveActorId: jest.fn(async (_c, id) => id),
}));
jest.mock("../../src/modules/operations/shipment_details/shipment_details.service", () => ({
  snapshotOnto: jest.fn(), forDossier: jest.fn(async () => ({ facets: {} })),
}));
jest.mock("../../src/modules/vault/document_signature/document_signature.service", () => ({ supersedeAll: jest.fn(async () => ["s1"]) }));
let mockRequests = [];
jest.mock("../../src/modules/vault/signature_request/signature_request.service", () => ({
  list: jest.fn(async () => mockRequests), voidRequest: jest.fn(async () => {}),
}));
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: jest.fn(async () => ({ sent: true })) }));

const { audit, emitEvent } = require("../../src/shared/events/emit");
const signatures = require("../../src/modules/vault/document_signature/document_signature.service");
const requests = require("../../src/modules/vault/signature_request/signature_request.service");
const { notify } = require("../../src/modules/notification/notification.service");
const repo = require("../../src/modules/operations/transit_order/transit_order.repo");
const orders = require("../../src/modules/operations/transit_order/transit_order.service");
const declined = require("../../src/orchestration/handlers/signature-declined-tell-sender");
const signedOnline = require("../../src/orchestration/handlers/transit-order-signed-tell-sender");

const ID = "00000000-0000-4000-8000-000000000042";
const REF = `transit_order:${ID}`;
const ME = { user_id: "00000000-0000-4000-8000-000000000001" };
const SENDER = "00000000-0000-4000-8000-000000000002";

let row;
let signed;
let file;
let approvers;
let team;
const client = {
  query: jest.fn(async (sql) => {
    if (/feature_state/.test(sql)) return { rows: [{ state: "on" }] };
    if (/FROM document_signature/.test(sql)) return { rows: signed };
    if (/FROM dossier_visible/.test(sql)) return { rows: [{ status: file }] };
    if (/SELECT acted_by FROM approval_task/.test(sql)) return { rows: approvers };
    if (/SELECT requested_by FROM approval_task/.test(sql)) return { rows: team };
    return { rows: [] };
  }),
};
const unlock = (reason = "The declared value is wrong") => orders.unlock(client, { id: ID, reason, actor: ME });
const change = (patch) => orders.update(client, { id: ID, patch, actor: ME });

beforeEach(() => {
  jest.clearAllMocks();
  signed = [{ party: "INTERNAL", signer_name: "Ada Test", signer_role: "General Manager" }];
  mockRequests = [];
  file = "OPEN";
  approvers = [];
  team = [];
  row = {
    transit_order_id: ID, status: "ISSUED", approval_state: "APPROVED", approval_note: null, entity_id: "e1", dossier_id: "d1",
    ot_number: "TRO-2026-0007", customs_regime: "IM4", service_direction: "IMPORT", declared_value: 100, declared_currency: "XAF",
    issued_at: "2026-12-26", issued_by: ME.user_id, shipment_details_snapshot: { a: 1 }, submitted_docs: [],
    sent_at: "2026-12-26", sent_by: SENDER, sent_to: "client@example.test", sent_cc: ["b@example.test"],
  };
  jest.spyOn(repo, "lockTO").mockImplementation(async () => (row ? { ...row } : null));
  jest.spyOn(repo, "getFull").mockImplementation(async () => ({ ...row, ref: row.ot_number, client_name: "Acme" }));
  jest.spyOn(repo, "listLines").mockResolvedValue([]);
  jest.spyOn(repo, "refusalTold").mockResolvedValue(false);
  jest.spyOn(repo, "toTell").mockResolvedValue([SENDER]);
  jest.spyOn(repo, "update").mockImplementation(async (_c, _id, patch) => { row = { ...row, ...patch }; return { ...row }; });
});
afterEach(() => jest.restoreAllMocks());

describe("locked", () => {
  test.each([
    ["issued", {}],
    ["approved before approving gave the number", { status: "DRAFT", ot_number: null }],
  ])("%s: nothing on it changes, not even the departure date", async (_name, over) => {
    row = { ...row, ...over };
    await expect(change({ departure_date: "2027-01-10" })).rejects.toMatchObject({ code: "LOCKED", status: 422, message: expect.stringMatching(/Unlock it first/) });
    await expect(orders.updateDocs(client, { transitOrderId: ID, submittedDocs: [], actor: ME })).rejects.toMatchObject({ code: "LOCKED" });
    expect(repo.update).not.toHaveBeenCalled();
  });

  test("signed by the client: it says so", async () => {
    row.status = "SIGNED";
    await expect(change({ instructions: "x" })).rejects.toMatchObject({ code: "LOCKED", message: "The client has signed this transit order, so it is locked. Unlock it to correct it as a new version." });
  });
});

describe("opened again", () => {
  test("a draft under the same number, with no approval, nothing sent, and the reason kept", async () => {
    const out = await unlock();
    expect(out).toMatchObject({ status: "DRAFT", ref: "TRO-2026-0007", approval_state: null });
    expect(row).toMatchObject({
      ot_number: "TRO-2026-0007", issued_at: null, issued_by: null, shipment_details_snapshot: null,
      sent_at: null, sent_by: null, unlock_reason: "The declared value is wrong", unlocked_by: ME.user_id,
      // Whom it went to is what the next email starts from.
      sent_to: "client@example.test", sent_cc: ["b@example.test"],
    });
    expect(row.unlocked_at).toBeInstanceOf(Date);
    await change({ declared_value: 200 });
    expect(row.declared_value).toBe(200);
  });

  test("our signature and the client's link stop speaking for it", async () => {
    mockRequests = [
      { request_id: "r1", status: "SENT" }, { request_id: "r2", status: "DECLINED" },
      { request_id: "r3", status: "PARTIALLY_SIGNED" }, { request_id: "r4", status: "COMPLETED" },
    ];
    await unlock();
    expect(signatures.supersedeAll).toHaveBeenCalledWith(client, expect.objectContaining({ entityRef: REF, actor: ME }));
    expect(requests.voidRequest.mock.calls.map(([, a]) => a.id)).toEqual(["r1", "r3"]);
    // Whoever verifies an old copy reads that it was replaced, never our reason.
    for (const [, a] of [...signatures.supersedeAll.mock.calls, ...requests.voidRequest.mock.calls]) expect(a.reason).not.toMatch(/declared value/);
  });

  test("it is on the record, with who and why", async () => {
    await unlock();
    expect(emitEvent).toHaveBeenCalledWith(client, expect.objectContaining({ eventTypeKey: "transit_order.unlocked", entityRef: REF, actorUserId: ME.user_id, payload: { reason: "The declared value is wrong" } }));
    expect(audit).toHaveBeenCalledWith(client, expect.objectContaining({ action: "transit_order.unlocked", before: expect.objectContaining({ status: "ISSUED", sent_to: "client@example.test" }) }));
  });

  test("whoever approved it is told, with the reason (CST-17)", async () => {
    approvers = [{ acted_by: SENDER }];
    await unlock();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(client, expect.objectContaining({
      userId: SENDER, eventTypeKey: "transit_order.unlocked", entityRef: REF, title: "Transit order unlocked", category: "approvals",
      about: { actorUserId: ME.user_id, note: "The declared value is wrong" },
    }));
  });

  test("whoever works from it is told too, in words that do not say they approved it (TRO-20)", async () => {
    const OFFICER = "00000000-0000-4000-8000-000000000003";
    approvers = [{ acted_by: SENDER }];
    team = [{ user_id: SENDER }, { user_id: OFFICER }];
    await unlock();
    // The one who approved it and sent it hears once.
    expect(notify.mock.calls.map(([, n]) => [n.userId, n.about.variant])).toEqual([[SENDER, undefined], [OFFICER, "team"]]);
    // Who had sent it is asked for before the unlocking clears it, and never whoever unlocks.
    expect(client.query.mock.calls.find(([sql]) => /FROM approval_task WHERE entity_ref = \$1 AND requested_by/.test(sql))[1]).toEqual([REF, SENDER, ME.user_id, ID]);
  });

  test("nobody is told of their own unlocking", async () => {
    approvers = [{ acted_by: ME.user_id }];
    await unlock();
    expect(notify).not.toHaveBeenCalled();
  });

  test("an order approved before approving gave the number opens too", async () => {
    row = { ...row, status: "DRAFT", ot_number: null };
    expect(await unlock()).toMatchObject({ status: "DRAFT", approval_state: null });
  });
});

/** "Cancel changes nothing. The order opens when the correction is saved" (review, 26/12/2026). */
describe("opened by the correction itself", () => {
  const correct = (patch, more = {}) => orders.update(client, { id: ID, patch, unlockReason: "The declared value is wrong", actor: ME, ...more });

  test("one save opens it and changes it", async () => {
    const out = await correct({ declared_value: 250 });
    expect(out).toMatchObject({ status: "DRAFT", ref: "TRO-2026-0007", approval_state: null, declared_value: 250 });
    expect(row).toMatchObject({ unlock_reason: "The declared value is wrong", unlocked_by: ME.user_id, sent_at: null });
    expect(signatures.supersedeAll).toHaveBeenCalledTimes(1);
    expect(audit.mock.calls.map(([, a]) => a.action)).toEqual(["transit_order.unlocked", "transit_order.updated"]);
  });

  test("a draft that somebody else opened meanwhile is not opened a second time", async () => {
    row = { ...row, status: "DRAFT", approval_state: null };
    await expect(correct({ declared_value: 250 })).rejects.toMatchObject({
      code: "PAPER_NOT_LOCKED", message: expect.stringMatching(/^Somebody else opened this transit order in the meantime.*Reload the page/),
    });
    expect(row.declared_value).toBe(100);
  });

  test("one that somebody else cancelled meanwhile says that it is cancelled", async () => {
    row = { ...row, status: "CANCELLED" };
    await expect(correct({ declared_value: 250 })).rejects.toMatchObject({ code: "LOCKED", message: "A CANCELLED transit order cannot be edited." });
  });
});

/** An order sent to one client became another client's, under the same number. */
describe("an order that has its number", () => {
  beforeEach(() => {
    row = { ...row, status: "DRAFT", approval_state: null };
    jest.spyOn(repo, "holdDossier").mockResolvedValue(undefined);
    jest.spyOn(repo, "liveForDossier").mockResolvedValue(null);
    jest.spyOn(repo, "dossierBrief").mockResolvedValue({ ref: "F-2", entity_id: "e2", status: "OPEN" });
  });

  test.each([
    ["another file", { dossier_id: "d2" }, ["dossier_id"]],
    ["no file", { dossier_id: null }, ["dossier_id"]],
    ["another company", { entity_id: "e2" }, ["entity_id"]],
    ["the company of its file, when that is another one now", { entity_id: null }, ["entity_id"]],
    ["another file, in the save that opens it", { dossier_id: "d2", declared_value: 5 }, ["dossier_id"], { status: "ISSUED", approval_state: "APPROVED" }, "Wrong file"],
  ])("does not move to %s", async (_name, patch, fields, over = {}, unlockReason = null) => {
    row = { ...row, ...over };
    await expect(orders.update(client, { id: ID, patch, unlockReason, actor: ME })).rejects.toMatchObject({
      code: "LOCKED", status: 422, details: { fields }, message: expect.stringMatching(/cancel this order and write a new one/),
    });
    expect(row).toMatchObject({ dossier_id: "d1", entity_id: "e1", declared_value: 100 });
  });

  test("is still corrected, also by a form that says its own file and company", async () => {
    await change({ dossier_id: "d1", entity_id: "e1", declared_value: 5 });
    expect(row).toMatchObject({ dossier_id: "d1", entity_id: "e1", declared_value: 5 });
  });

  test("a draft with no number moves freely", async () => {
    row.ot_number = null;
    await change({ dossier_id: "d2", entity_id: null });
    expect(row).toMatchObject({ dossier_id: "d2", entity_id: "e2" });
  });
});

describe("the day the client signed on paper", () => {
  const sign = (signedAt) => orders.sign(client, { id: ID, signatureVaultId: "v1", signedByName: "Awa Ndiaye", signedAt, actor: ME });
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date("2026-12-30T09:00:00Z"), doNotFake: ["nextTick", "setImmediate"] });
    // The 26th in Douala, though still the 25th in UTC.
    row.issued_at = "2026-12-25T23:30:00Z";
  });
  afterEach(() => jest.useRealTimers());

  test("is the one somebody read on it, not the day it is filed", async () => {
    await sign("2026-12-27");
    expect(row).toMatchObject({ status: "SIGNED", signed_by_name: "Awa Ndiaye", signed_at: "2026-12-27T11:00:00.000Z" });
  });

  test.each([["today", "2026-12-30"], ["nobody says", null]])("%s: it is now", async (_name, day) => {
    await sign(day);
    expect(row.signed_at).toBe("2026-12-30T09:00:00.000Z");
  });

  test("may be the day the order was issued, by the company's clock", async () => {
    await sign("2026-12-26");
    expect(row.status).toBe("SIGNED");
  });

  test.each([
    ["to come", "2026-12-31", /still to come/],
    ["before the order was issued", "2026-12-25", /before the day this order was issued/],
  ])("%s: refused", async (_name, day, says) => {
    await expect(sign(day)).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422, message: expect.stringMatching(says) });
    expect(row.status).toBe("ISSUED");
  });
});

describe("not opened", () => {
  test.each([
    ["the client signed on paper", () => { row.status = "SIGNED"; }, "PAPER_SIGNED"],
    ["it is declared", () => { row.status = "LODGED"; }, "PAPER_SIGNED"],
    ["the client signed online, among several", () => { signed.push({ party: "COUNTERPARTY", signer_name: "A client" }); }, "PAPER_SIGNED"],
    ["it waits for approval", () => { row.status = "DRAFT"; row.approval_state = "PENDING"; }, "PAPER_AWAITING_APPROVAL"],
    ["it is a draft already", () => { row.status = "DRAFT"; row.approval_state = null; }, "PAPER_NOT_LOCKED"],
    ["it is cancelled", () => { row.status = "CANCELLED"; }, "PAPER_NOT_LOCKED"],
    ["its file is completed", () => { file = "COMPLETED"; }, expect.any(String)],
    ["there is no such order", () => { row = null; }, "NOT_FOUND"],
  ])("%s", async (_name, set, code) => {
    set();
    await expect(unlock()).rejects.toMatchObject({ code });
    expect(repo.update).not.toHaveBeenCalled();
    expect(signatures.supersedeAll).not.toHaveBeenCalled();
  });
});

describe("the client refuses to sign", () => {
  const event = { entity_ref: REF, payload: { request_id: "r1", reason: "The value is wrong" } };

  test("whoever asked them is told, with the reason", async () => {
    expect(await declined.run(client, event)).toEqual({ told: 1 });
    expect(emitEvent).toHaveBeenCalledWith(client, expect.objectContaining({ eventTypeKey: "transit_order.refused", entityRef: REF }));
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(client, expect.objectContaining({
      userId: SENDER, eventTypeKey: "transit_order.refused", title: "Acme refused transit order TRO-2026-0007",
      body: "Reason: The value is wrong", entityRef: REF, about: { client: "Acme", reason: "The value is wrong" },
    }));
  });

  test("once, however often the event is handed over", async () => {
    repo.refusalTold.mockResolvedValue(true);
    expect(await declined.run(client, event)).toEqual({ skipped: "told already" });
    expect(notify).not.toHaveBeenCalled();
  });

  test("not when the order has moved on, nor for another paper", async () => {
    row.status = "SIGNED";
    expect(await declined.run(client, event)).toHaveProperty("skipped");
    expect(await declined.run(client, { ...event, entity_ref: "payslip:1" })).toHaveProperty("skipped");
    expect(await declined.run(client, { ...event, entity_ref: "constructor:1" })).toHaveProperty("skipped");
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("the client signs online", () => {
  const event = { entity_ref: REF, payload: { online: true, signature_request_id: "r1" } };

  test("whoever asked them is told, so the declaration is not found late", async () => {
    row.status = "SIGNED";
    expect(await signedOnline.run(client, event)).toEqual({ told: 1 });
    expect(notify).toHaveBeenCalledWith(client, expect.objectContaining({
      userId: SENDER, eventTypeKey: "transit_order.signed", title: "Acme signed transit order TRO-2026-0007",
      url: `/operations/transit-orders/${ID}`, dedupeKey: `transit_order.signed:r1:${SENDER}`,
      category: "clients",
    }));
    // Whoever of ours gave the last signature is not told what they just did.
    await signedOnline.run(client, { ...event, payload: { ...event.payload, closed_by: "u-9" } });
    expect(repo.toTell).toHaveBeenLastCalledWith(client, expect.objectContaining({ requestId: "r1", except: "u-9" }));
  });

  test("a paper copy was recorded by somebody here: they know", async () => {
    row.status = "SIGNED";
    expect(await signedOnline.run(client, { entity_ref: REF, payload: { signed_by_name: "A client" } })).toHaveProperty("skipped");
    expect(notify).not.toHaveBeenCalled();
  });
});
