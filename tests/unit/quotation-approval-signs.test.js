"use strict";
/**
 * Approving a quotation gives it its number and our signature, in one move, as
 * approving a transit order does (owner and CEO, 27/12/2026; QUO-7).
 *
 *   · The last approver is asked to confirm it is them, and nothing has
 *     happened until they do.
 *   · Then everything the signature covers is fixed: the number, the last day
 *     of the offer, whom it is for. Then it is signed.
 *   · Sending it changes none of it, the first time or the next.
 *   · Changed after that, it loses the approval and our signature, and keeps
 *     its number.
 *   · It does not leave before our signature is on it, nor past its last day.
 *   · A company that does not sign in the app is neither asked nor held up, and
 *     neither is a quotation approved before approving signed it.
 */
jest.mock("../../src/shared/db/tx", () => ({ atomically: async (_c, fn) => fn() }));
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}), emitEvent: jest.fn(async () => {}), resolveActorId: jest.fn(async (_c, id) => id),
}));
jest.mock("../../src/services/documents/numbering.service", () => ({
  ...jest.requireActual("../../src/services/documents/numbering.service"),
  allocate: jest.fn(async () => { mockSteps.push("numbered"); return { number: "QTE-2026-0042" }; }),
}));
jest.mock("../../src/services/documents/document.service", () => ({ capture: jest.fn(async () => ({})) }));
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
jest.mock("../../src/modules/vault/document_signature/signed_paper.service", () => ({
  // Signed, a paper is locked: only an approved quotation still to be sent opens again.
  assertEditable: jest.fn(async () => {
    if (mockSigned.length) throw Object.assign(new Error("Signed"), { code: "PAPER_SIGNED", status: 409 });
  }),
  end: jest.fn(async () => { mockSigned = []; return { version: 2, signature_ids: ["s1"] }; }),
}));
jest.mock("../../src/modules/vault/signature_request/signature_request.service", () => ({ list: jest.fn(async () => []) }));
jest.mock("../../src/services/signatures/presets", () => ({
  resolveMenu: jest.fn(async () => ({ cards: [{ preset_code: "TYPED" }, { preset_code: "DRAWN" }], default: "TYPED" })),
}));
let mockParty = "Example Imports";
let mockRow;
let mockSigned;
jest.mock("../../src/modules/commercial/quotation/quotation.repo", () => new Proxy({}, {
  get: (_t, name) => {
    if (name === "get") return async () => ({ ...mockRow });
    if (name === "update") return async (_c, _id, patch) => { mockRow = { ...mockRow, ...patch }; return { ...mockRow }; };
    if (name === "listLines") return async () => [{ quotation_line_id: "l1", label: "Clearance", qty: 1, unit_price: 1000, line_ht: "1000.00", tax_code_id: "vat" }];
    if (name === "listViews") return async () => [];
    if (name === "clientParty") return async () => ({ name: mockParty });
    return async () => null;
  },
}));
jest.mock("../../src/modules/commercial/quotation/quotation.sections", () => ({ read: async () => [] }));

const executor = require("../../src/services/workflow/executor");
const numbering = require("../../src/services/documents/numbering.service");
const signatures = require("../../src/modules/vault/document_signature/document_signature.service");
const signedPaper = require("../../src/modules/vault/document_signature/signed_paper.service");
const { logger } = require("../../src/config/logger");
const workflow = require("../../src/modules/workflow/workflow.service");
const quotations = require("../../src/modules/commercial/quotation/quotation.service");
const sending = require("../../src/modules/commercial/quotation/quotation.send");

const ID = "00000000-0000-4000-8000-000000000042";
const REF = `quotation:${ID}`;
const CEO = { user_id: "00000000-0000-4000-8000-000000000009" };
const PNG = "data:image/png;base64,AA==";
const MARKS = { user_id: CEO.user_id, signature: { image: PNG }, name_stamp: { image: PNG }, seals: [{ entity_id: "e1", image: PNG }] };
const OURS = { party: "INTERNAL", signer_name: "Ada Test", signer_role: "General Manager", signed_at: "2026-12-26" };
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let feature;
const client = {
  query: jest.fn(async (sql) => {
    if (/feature_state/.test(sql)) return { rows: [{ state: feature }] };
    if (/FROM document_signature/.test(sql)) return { rows: mockSigned };
    if (/SELECT entity_ref FROM approval_task/.test(sql)) return { rows: [{ entity_ref: REF }] };
    if (/FROM tax_code t/.test(sql)) return { rows: [{ named_id: "vat", tax_code_id: "vat", rate_percent: "19.2500" }] };
    return { rows: [] };
  }),
};
const approve = (extra = {}) => workflow.actApproval(client, { approvalTaskId: "t1", action: "approve", actor: CEO, ...extra });
const send = () => sending.send(client, { id: ID, input: { to: "a@b.test", subject: "Your quotation", follow_up: false }, actor: CEO });
const approved = (over = {}) => {
  mockRow = { ...mockRow, approval_state: "APPROVED", doc_number: "QTE-2026-0042", valid_until: inDays(20), party_snapshot: { name: "Example Imports", lines: [] }, ...over };
};

beforeEach(() => {
  jest.clearAllMocks();
  mockSteps.length = 0;
  mockReasons = [{ reason_code: "APPROVED" }, { reason_code: "REVIEWED_ACCEPTED" }];
  mockSigned = [];
  mockParty = "Example Imports";
  feature = "on";
  mockRow = {
    quotation_id: ID, status: "DRAFT", approval_state: "PENDING", entity_id: "e1", client_id: "c1", lead_id: null, quote_request_id: null,
    doc_number: null, currency: "XAF", total_ht: "1000", total_ttc: "1193", valid_until: null,
  };
  // The engine, as it runs the last step: the hook, then the answer.
  jest.spyOn(executor, "act").mockImplementation(async (_c, { beforeCleared }) => {
    await beforeCleared(REF);
    return { completed: true, approved: true, entityRef: REF };
  });
});
afterEach(() => jest.restoreAllMocks());

test("the last approver is asked to confirm, and nothing has happened yet", async () => {
  await expect(approve()).rejects.toMatchObject({ code: "SIGNING_PROOF_REQUIRED", status: 428 });
  expect(mockRow).toMatchObject({ approval_state: "PENDING", doc_number: null });
  expect(numbering.allocate).not.toHaveBeenCalled();
});

test("confirmed, then numbered, then signed: one move, and still a draft to send", async () => {
  const out = await approve({ proof: { password: "x" }, marks: MARKS });
  expect(mockSteps).toEqual(["confirmed", "numbered", "signed"]);
  expect(out.dispatch.result.signed).toBe(true);
  expect(mockRow).toMatchObject({ status: "DRAFT", approval_state: "APPROVED", doc_number: "QTE-2026-0042", valid_until: inDays(30) });
  expect(JSON.parse(mockRow.party_snapshot)).toMatchObject({ name: "Example Imports" });
  expect(signatures.signInternal).toHaveBeenCalledWith(client, expect.objectContaining({
    entityRef: REF, docType: "QUOTATION", actor: CEO, signReason: "APPROVED", presetCode: "DRAWN", addNameStamp: true, addCompanySeal: true,
  }));
});

test("a signature that cannot be written leaves it approved, and it asks for one", async () => {
  jest.spyOn(logger, "error").mockImplementation(() => {});
  signatures.signInternal.mockRejectedValueOnce(Object.assign(new Error("no seal"), { code: "COMPANY_SEAL_REQUIRED" }));
  const out = await approve({ proof: { password: "x" }, marks: MARKS });
  expect(out.dispatch.result).toMatchObject({ approval_state: "APPROVED", signed: false });
  expect(await quotations.get(client, ID)).toMatchObject({ awaits_our_signature: true, our_signature: null });
});

describe("sending it", () => {
  const issue = () => quotations.issue(client, { before: { ...mockRow }, actor: CEO });
  const said = () => ({ number: mockRow.doc_number, until: mockRow.valid_until, party: mockRow.party_snapshot });

  test("waits for our signature, and the client's is not ours", async () => {
    approved();
    await expect(send()).rejects.toMatchObject({ code: "QUOTATION_NOT_SIGNED_BY_US", status: 422 });
    mockSigned = [{ party: "COUNTERPARTY", signer_name: "A client" }];
    await expect(send()).rejects.toMatchObject({ code: "QUOTATION_NOT_SIGNED_BY_US" });
    expect(mockRow.status).toBe("DRAFT");
  });

  test("changes nothing our signature covers", async () => {
    approved();
    mockSigned = [OURS];
    mockParty = "Example Imports SA";
    const before = said();
    await issue();
    expect(mockRow.status).toBe("SENT");
    expect(said()).toEqual(before);
    expect(numbering.allocate).not.toHaveBeenCalled();
  });

  test("is refused past its last day, never given another one behind the signature", async () => {
    approved({ valid_until: inDays(-1) });
    mockSigned = [OURS];
    await expect(send()).rejects.toMatchObject({ code: "QUOTATION_LAPSED", status: 422 });
    expect(mockRow).toMatchObject({ status: "DRAFT", valid_until: inDays(-1) });
  });

  test("one approved before approving signed it is numbered as it goes, and waits for nobody", async () => {
    mockRow.approval_state = "APPROVED";
    await issue();
    expect(mockRow).toMatchObject({ status: "SENT", doc_number: "QTE-2026-0042", valid_until: inDays(30) });
  });
});

describe("changed after it was approved", () => {
  test("it loses the approval, our signature and what it had fixed, and keeps its number", async () => {
    approved({ fx_rate: 600, shipment_details_snapshot: { for_client: {} } });
    mockSigned = [OURS];
    const out = await quotations.updateDraft(client, { id: ID, patch: { title: "Import of machines" }, actor: CEO });
    // Its signatures and its filed copy go together, and it is no new version: it never left.
    expect(signedPaper.end).toHaveBeenCalledWith(client, expect.objectContaining({ entityRef: REF, nextVersion: null }));
    expect(out).toMatchObject({ approval_state: null, doc_number: "QTE-2026-0042", our_signature: null, awaits_our_signature: false });
    expect(mockRow).toMatchObject({ party_snapshot: null, fx_rate: null, shipment_details_snapshot: null });
    mockRow.approval_state = "PENDING";
    await approve({ proof: { password: "x" }, marks: MARKS });
    expect(mockRow.doc_number).toBe("QTE-2026-0042");
    expect(numbering.allocate).not.toHaveBeenCalled();
  });

  test("saved with nothing changed, it stays approved and signed", async () => {
    approved();
    await quotations.updateDraft(client, { id: ID, patch: {}, actor: CEO });
    expect(signedPaper.end).not.toHaveBeenCalled();
    expect(mockRow.approval_state).toBe("APPROVED");
  });

  test("a draft that carries a signature and no approval stays locked", async () => {
    approved({ approval_state: null });
    mockSigned = [OURS];
    await expect(quotations.updateDraft(client, { id: ID, patch: { title: "x" }, actor: CEO })).rejects.toMatchObject({ code: "PAPER_SIGNED" });
    expect(signedPaper.end).not.toHaveBeenCalled();
  });
});

test("a company that signs nothing in the app: approved and numbered, nobody asked, nothing waits", async () => {
  feature = "off";
  await approve();
  expect(signatures.signInternal).not.toHaveBeenCalled();
  expect(await quotations.get(client, ID)).toMatchObject({ approval_state: "APPROVED", doc_number: "QTE-2026-0042", awaits_our_signature: false });
});
