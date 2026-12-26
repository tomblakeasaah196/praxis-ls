"use strict";
/**
 * Approving a transit order gives it its number and our signature, in one move
 * (owner, 26/12/2026; TRO-02). "So that when it is approved and comes back to
 * me it is already signed, and then we can send it out for signatures."
 *
 *   · The last approver is asked to confirm it is them, and nothing has
 *     happened until they do.
 *   · Then the order is numbered, and signed with their name and job title.
 *   · An order opened again to be corrected keeps the number it had.
 *   · The email does not leave before our signature is on the order.
 *   · A company that does not sign in the app is neither asked nor held up.
 *   · A signature that cannot be written leaves the approval standing, and the
 *     order says it waits for one.
 */
jest.mock("../../src/shared/db/tx", () => ({ atomically: async (_c, fn) => fn() }));
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}), emitEvent: jest.fn(async () => {}), resolveActorId: jest.fn(async (_c, id) => id),
}));
jest.mock("../../src/services/documents/numbering.service", () => ({ allocate: jest.fn(async () => ({ number: "TRO-2026-0019" })) }));
jest.mock("../../src/services/documents/document.service", () => ({ capture: jest.fn(async () => ({})) }));
jest.mock("../../src/modules/operations/shipment_details/shipment_details.service", () => ({
  snapshotOnto: jest.fn(), forDossier: jest.fn(async () => ({ facets: {} })),
}));
const mockSteps = [];
let mockReasons;
jest.mock("../../src/modules/vault/document_signature/signing-proof.service", () => ({
  settle: jest.fn(async (_c, { proof }) => {
    if (!proof) throw Object.assign(new Error("Confirm"), { code: "SIGNING_PROOF_REQUIRED", status: 428 });
    mockSteps.push("confirmed");
    return { assurance: "AES_PASSWORD" };
  }),
}));
jest.mock("../../src/modules/vault/document_signature/document_signature.service", () => ({
  stampDefaults: jest.fn(async () => ({ require_seal: false, name_stamp: true, company_seal: true })),
  reasons: jest.fn(async () => mockReasons),
  signInternal: jest.fn(async () => { mockSteps.push("signed"); }),
}));
let mockMenu;
jest.mock("../../src/services/signatures/presets", () => ({ resolveMenu: jest.fn(async () => mockMenu()) }));

const executor = require("../../src/services/workflow/executor");
const numbering = require("../../src/services/documents/numbering.service");
const signatures = require("../../src/modules/vault/document_signature/document_signature.service");
const proofs = require("../../src/modules/vault/document_signature/signing-proof.service");
const { logger } = require("../../src/config/logger");
const workflow = require("../../src/modules/workflow/workflow.service");
const repo = require("../../src/modules/operations/transit_order/transit_order.repo");
const orders = require("../../src/modules/operations/transit_order/transit_order.service");
const sending = require("../../src/modules/operations/transit_order/transit_order.send");

const ID = "00000000-0000-4000-8000-000000000042";
const REF = `transit_order:${ID}`;
const CEO = { user_id: "00000000-0000-4000-8000-000000000009" };
const PNG = "data:image/png;base64,AA==";
const MARKS = { user_id: CEO.user_id, signature: { image: PNG }, name_stamp: { image: PNG }, seals: [{ entity_id: "e1", image: PNG }] };

let row;
let signed;
let feature;
const client = {
  query: jest.fn(async (sql) => {
    if (/feature_state/.test(sql)) return { rows: [{ state: feature }] };
    if (/FROM document_signature/.test(sql)) return { rows: signed };
    if (/SELECT entity_ref FROM approval_task/.test(sql)) return { rows: [{ entity_ref: REF }] };
    return { rows: [] };
  }),
};
const approve = (extra = {}) => workflow.actApproval(client, { approvalTaskId: "t1", action: "approve", actor: CEO, ...extra });

beforeEach(() => {
  jest.clearAllMocks();
  mockSteps.length = 0;
  mockReasons = [{ reason_code: "APPROVED_DISPATCH" }, { reason_code: "REVIEWED_ACCEPTED" }];
  signed = [];
  feature = "on";
  mockMenu = () => ({ cards: [{ preset_code: "TYPED" }, { preset_code: "DRAWN" }, { preset_code: "PRINT_SIGN" }], default: "TYPED" });
  row = {
    transit_order_id: ID, status: "DRAFT", approval_state: "PENDING", entity_id: "e1", dossier_id: "d1", ot_number: null,
    customs_regime: "IM4", service_direction: "IMPORT", declared_value: 100, declared_currency: "XAF", declared_fx_to_xaf: 1, submitted_docs: [],
  };
  jest.spyOn(repo, "lockTO").mockImplementation(async () => ({ ...row }));
  jest.spyOn(repo, "getFull").mockImplementation(async () => ({ ...row }));
  jest.spyOn(repo, "listLines").mockResolvedValue([{ label: "Pump parts", packages: 1 }]);
  jest.spyOn(repo, "update").mockImplementation(async (_c, _id, patch) => {
    if (patch.status === "ISSUED") mockSteps.push("numbered");
    row = { ...row, ...patch };
    return { ...row };
  });
  // The engine, as it runs the last step: the hook, then the answer.
  jest.spyOn(executor, "act").mockImplementation(async (_c, { beforeCleared }) => {
    await beforeCleared(REF);
    return { completed: true, approved: true, entityRef: REF };
  });
});
afterEach(() => jest.restoreAllMocks());

test("the last approver is asked to confirm, and nothing has happened yet", async () => {
  await expect(approve()).rejects.toMatchObject({ code: "SIGNING_PROOF_REQUIRED", status: 428 });
  expect(row).toMatchObject({ status: "DRAFT", approval_state: "PENDING", ot_number: null });
  expect(numbering.allocate).not.toHaveBeenCalled();
});

test("confirmed, then numbered, then signed: one move", async () => {
  const out = await approve({ proof: { password: "x" }, marks: MARKS });
  expect(mockSteps).toEqual(["confirmed", "numbered", "signed"]);
  expect(proofs.settle).toHaveBeenCalledWith(client, expect.objectContaining({ docType: "TRANSIT_ORDER", entityRef: REF, actor: CEO }));
  expect(row).toMatchObject({ status: "ISSUED", approval_state: "APPROVED", ot_number: "TRO-2026-0019" });
  expect(out.dispatch.result.signed).toBe(true);
  expect(signatures.signInternal).toHaveBeenCalledWith(client, expect.objectContaining({
    entityRef: REF, docType: "TRANSIT_ORDER", actor: CEO, signReason: "REVIEWED_ACCEPTED", supersedeStep: true,
    presetCode: "DRAWN", applyMySignature: true, addNameStamp: true, addCompanySeal: true, marks: MARKS,
  }));
});

/** It dispatches nothing: "Approved for dispatch" is a delivery note's reason (26/12/2026). */
test("a company that switched that reason off is signed for all the same, with none", async () => {
  mockReasons = [{ reason_code: "APPROVED_DISPATCH" }];
  const out = await approve({ proof: { password: "x" }, marks: MARKS });
  expect(out.dispatch.result.signed).toBe(true);
  expect(signatures.signInternal).toHaveBeenCalledWith(client, expect.objectContaining({ signReason: null }));
});

test("an approver who never drew a signature signs with their name and job title", async () => {
  await approve({ proof: { password: "x" }, marks: { user_id: CEO.user_id, signature: null, name_stamp: null, seals: [] } });
  expect(signatures.signInternal).toHaveBeenCalledWith(client, expect.objectContaining({
    presetCode: "TYPED", applyMySignature: false, addNameStamp: false, addCompanySeal: false,
  }));
});

test("an order opened again to be corrected keeps its number", async () => {
  row.ot_number = "TRO-2026-0007";
  await approve({ proof: { password: "x" }, marks: MARKS });
  expect(numbering.allocate).not.toHaveBeenCalled();
  expect(row).toMatchObject({ status: "ISSUED", ot_number: "TRO-2026-0007" });
});

test("a signature that cannot be written leaves the order approved, and says so", async () => {
  jest.spyOn(logger, "error").mockImplementation(() => {});
  signatures.signInternal.mockRejectedValueOnce(Object.assign(new Error("no seal"), { code: "COMPANY_SEAL_REQUIRED" }));
  const out = await approve({ proof: { password: "x" }, marks: MARKS });
  expect(out.dispatch.result).toMatchObject({ status: "ISSUED", signed: false });
  expect(logger.error).toHaveBeenCalled();
  expect((await orders.get(client, ID)).awaits_our_signature).toBe(true);
});

describe("the email waits for our signature", () => {
  const send = () => sending.send(client, { id: ID, input: { to: "a@b.test", language: "EN" }, actor: CEO });
  beforeEach(() => { row = { ...row, status: "ISSUED", approval_state: "APPROVED", ot_number: "TRO-2026-0019" }; });

  test("refused until somebody has signed for us", async () => {
    await expect(send()).rejects.toMatchObject({ code: "PAPER_NOT_SIGNED_BY_US", status: 422 });
  });

  test("the client's signature is not ours", async () => {
    signed = [{ party: "COUNTERPARTY", signer_name: "A client" }];
    await expect(send()).rejects.toMatchObject({ code: "PAPER_NOT_SIGNED_BY_US" });
  });

  test("signed, it says who by and no longer waits", async () => {
    signed = [{ party: "INTERNAL", signer_name: "Ada Test", signer_role: "General Manager", signed_at: "2026-12-26" }];
    expect(await orders.get(client, ID)).toMatchObject({
      awaits_our_signature: false, client_signature: null,
      our_signature: { name: "Ada Test", title: "General Manager", signed_at: "2026-12-26" },
    });
  });
});

describe("a company that does not sign this paper in the app", () => {
  const off = [
    ["signatures switched off", () => { feature = "off"; }],
    ["only paper left in its settings", () => { mockMenu = () => ({ cards: [{ preset_code: "PRINT_SIGN" }], default: "PRINT_SIGN" }); }],
    ["no way of signing left", () => { mockMenu = () => { throw Object.assign(new Error("none"), { code: "EMPTY_SIGNATURE_MENU" }); }; }],
  ];
  test.each(off)("%s: approved and numbered, nobody asked, nothing waits", async (_name, set) => {
    set();
    await approve();
    expect(proofs.settle).not.toHaveBeenCalled();
    expect(signatures.signInternal).not.toHaveBeenCalled();
    expect(row).toMatchObject({ status: "ISSUED", ot_number: "TRO-2026-0019" });
    expect((await orders.get(client, ID)).awaits_our_signature).toBe(false);
  });
});
