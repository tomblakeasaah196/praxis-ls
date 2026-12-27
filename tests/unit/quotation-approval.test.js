"use strict";

/**
 * Quotation approval (owner, 17/12/2026): "approval workflow should be created
 * in approval chains, we create and send for approval. Start with routing to
 * CEO". Answers: every quotation is approved (Q8); a refusal goes back to
 * Draft with the reason (Q10).
 *
 *   · Send for Approval starts the Quotation chain and locks the draft.
 *   · Withdraw cancels the open task and unlocks it.
 *   · Approved by the chain: the draft may be sent; refused: back with the note.
 *   · No chain applies: approved as it stands.
 *   · A draft is sent to the client only once approved; any change after
 *     approval asks for approval again.
 *   · Priced at or below its cost, it needs a written reason first (owner,
 *     23/12/2026), which is kept for the approver and dropped with the prices.
 *   · What is approved is in whole francs (E2E-83): a draft from before is
 *     worked out again as it goes, and left alone when it is refused.
 */
let mockRow = null;
let mockLines = [];
const mockUpdates = [];
const mockInserted = [];
jest.mock("../../src/modules/commercial/quotation/quotation.repo", () => new Proxy({}, {
  get: (_t, name) => {
    if (name === "get") return async () => (mockRow ? { ...mockRow } : null);
    if (name === "listLines") return async () => mockLines;
    if (name === "update") {
      return async (_c, _id, patch) => {
        mockUpdates.push(patch);
        mockRow = { ...mockRow, ...patch };
        return { ...mockRow };
      };
    }
    if (name === "listViews") return async () => [];
    if (name === "insertLine") return async (_c, row) => { mockInserted.push(row); };
    return async () => null;
  },
}));
jest.mock("../../src/modules/commercial/quotation/quotation.sections", () => ({ read: async () => [] }));
jest.mock("../../src/shared/db/tx", () => ({ atomically: async (_c, fn) => fn() }));
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id),
}));
jest.mock("../../src/services/documents/numbering.service", () => ({
  ...jest.requireActual("../../src/services/documents/numbering.service"),
  allocate: jest.fn(async () => ({ number: "QTE-2026-0042" })),
}));
let mockStart = { autoApproved: false };
jest.mock("../../src/services/workflow/executor", () => ({
  start: jest.fn(async () => mockStart),
  closeForEntity: jest.fn(async () => 1),
}));

const executor = require("../../src/services/workflow/executor");
const { audit } = require("../../src/shared/events/emit");
const quotation = require("../../src/modules/commercial/quotation/quotation.service");
const rules = require("../../src/modules/commercial/quotation/quotation.rules");
const onApproved = require("../../src/services/workflow/on-approved");

const ID = "00000000-0000-4000-8000-000000000042";
const ACTOR = { user_id: "00000000-0000-4000-8000-000000000009" };
const draft = (over = {}) => ({ quotation_id: ID, status: "DRAFT", entity_id: "e1", client_id: "c1", lead_id: null, currency: "XAF", total_ttc: "1193000", approval_state: null, ...over });
/** Answers with the charges given, all of them still offered, and with the VAT code the lines name. */
const db = (rows = []) => ({
  query: jest.fn(async (sql) => {
    if (String(sql).includes("NOT di.is_active")) return { rows: [] };
    if (String(sql).includes("FROM tax_code t")) return { rows: [{ named_id: "vat", tax_code_id: "vat", rate_percent: "19.2500" }] };
    return { rows };
  }),
});

beforeEach(() => {
  mockRow = draft();
  mockLines = [{ quotation_line_id: "l1", label: "Clearance", qty: 1, unit_price: 1000000, line_ht: "1000000.00", tax_code_id: "vat" }];
  mockUpdates.length = 0;
  mockInserted.length = 0;
  mockStart = { autoApproved: false };
  jest.clearAllMocks();
});

describe("Send for Approval", () => {
  test("starts the Quotation chain with the total in XAF and locks the draft", async () => {
    const out = await quotation.submitForApproval(db(), { id: ID, actor: ACTOR });
    expect(executor.start).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      eventTypeKey: "quotation.submitted", entityRef: `quotation:${ID}`, amountXaf: 1193000, actorUserId: ACTOR.user_id,
    }));
    expect(out.approval_state).toBe("PENDING");
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "quotation.submitted" }));
    expect(() => rules.assertEditable(mockRow)).toThrow(/Withdraw it from approval/);
  });

  test("a draft that still holds cents is worked out again, and the approver is asked about the whole total", async () => {
    // 19.25% of 475,000 is 91,437.50: 91,438 francs, on the page and in the books.
    mockRow = draft({ total_ht: "475000.00", total_ttc: "566437.50" });
    mockLines = [{ quotation_line_id: "l1", label: "Clearance", qty: 1, unit_price: "475000.00", line_ht: null, tax_code_id: "vat", tax_rate_percent: "19.25" }];
    await quotation.submitForApproval(db(), { id: ID, actor: ACTOR });
    expect(mockInserted).toEqual([expect.objectContaining({ label: "Clearance", line_ht: 475000 })]);
    expect(mockUpdates[0]).toEqual({ total_ht: 475000, total_ttc: 566438 });
    expect(executor.start.mock.calls[0][1].amountXaf).toBe(566438);
  });

  test("in another currency, the chain weighs it in francs, never euros as francs", async () => {
    mockRow = draft({ currency: "EUR", total_ttc: "1500" });
    await quotation.submitForApproval(db(), { id: ID, actor: ACTOR });
    expect(executor.start.mock.calls[0][1].amountXaf).toBe(983936);
  });

  /** Approving it fixes the rate of its invoice (QUO-7): asked of the person who can do something about it. */
  test("a currency with no rate on file is refused, and nobody is asked to approve it", async () => {
    mockRow = draft({ currency: "USD", total_ttc: "1500" });
    await expect(quotation.submitForApproval(db(), { id: ID, actor: ACTOR })).rejects.toMatchObject({ code: "FX_RATE_MISSING", status: 422 });
    expect(executor.start).not.toHaveBeenCalled();
    expect(mockUpdates).toHaveLength(0);
  });

  test("no chain applies: approved as it stands", async () => {
    mockStart = { autoApproved: true };
    const out = await quotation.submitForApproval(db(), { id: ID, actor: ACTOR });
    expect(out).toMatchObject({ approval_state: "APPROVED", doc_number: "QTE-2026-0042" });
  });

  test.each([
    [{ status: "SENT" }, "BAD_STATE"],
    [{ approval_state: "PENDING" }, "QUOTATION_AWAITING_APPROVAL"],
    [{ approval_state: "APPROVED" }, "QUOTATION_ALREADY_APPROVED"],
    [{ client_id: null, lead_id: null }, "QUOTATION_PARTY_REQUIRED"],
  ])("refuses %o with %s", async (over, code) => {
    mockRow = draft(over);
    await expect(quotation.submitForApproval(db(), { id: ID, actor: ACTOR })).rejects.toMatchObject({ code });
    expect(executor.start).not.toHaveBeenCalled();
  });

  test("refuses a quotation with no lines", async () => {
    mockLines = [];
    await expect(quotation.submitForApproval(db(), { id: ID, actor: ACTOR })).rejects.toMatchObject({ code: "QUOTATION_NO_LINES" });
  });
});

describe("a price at or below its cost", () => {
  const REASON = "First job for this client, agreed with the MD";
  const priced = (price, cost) => [{ quotation_line_id: "l1", label: "Clearance", qty: 2, unit_price: price, unit_cost: cost, tax_code_id: "vat" }];
  const submit = (lossReason) => quotation.submitForApproval(db(), { id: ID, lossReason, actor: ACTOR });

  test.each([["below", 90000], ["exactly at", 100000]])("%s cost: refused without a reason, with the figures, and nothing is started", async (_n, price) => {
    mockLines = priced(price, 100000);
    await expect(submit()).rejects.toMatchObject({
      code: "LOSS_REASON_REQUIRED", status: 422,
      details: { price: price * 2, cost: 200000, margin: price * 2 - 200000, currency: "XAF" },
    });
    expect(executor.start).not.toHaveBeenCalled();
    expect(mockUpdates).toHaveLength(0);
    expect(mockInserted).toHaveLength(0);
  });

  test("a token reason is not a reason", async () => {
    mockLines = priced(90000, 100000);
    await expect(submit("ok")).rejects.toMatchObject({ code: "LOSS_REASON_REQUIRED" });
  });

  test("with one it goes, and the reason is kept and audited", async () => {
    mockLines = priced(90000, 100000);
    const out = await submit(REASON);
    expect(out).toMatchObject({ approval_state: "PENDING", loss_reason: REASON });
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ after: expect.objectContaining({ loss_reason: REASON }) }));
  });

  test("a quotation that earns something keeps no reason, even one it is given", async () => {
    mockLines = priced(120000, 100000);
    expect((await submit(REASON)).loss_reason).toBeNull();
  });

  test("a line nobody costed counts as costing nothing, as the Margin tab counts it", async () => {
    mockLines = priced(50000, null);
    expect((await submit()).approval_state).toBe("PENDING");
  });

  test("new charges drop the reason given for the old ones; a new title does not", async () => {
    mockRow = draft({ loss_reason: REASON });
    await quotation.updateDraft(db(), { id: ID, title: "Import of machines", actor: ACTOR });
    expect(mockRow.loss_reason).toBe(REASON);
    await quotation.updateDraft(db(), { id: ID, lines: [{ label: "Clearance", qty: 1, unit_price: 5 }], actor: ACTOR });
    expect(mockRow.loss_reason).toBeNull();
  });

  test("the assistant's submit carries it too", () => {
    const { schemas } = require("../../src/modules/commercial/quotation/quotation.validator");
    expect(schemas.aiSubmitForApproval.parse({ quotation_id: ID, loss_reason: REASON })).toEqual({ quotation_id: ID, loss_reason: REASON });
    expect(schemas.submitForApproval.parse({})).toEqual({});
    expect(schemas.submitForApproval.safeParse({ loss_reason: "ok" }).success).toBe(false);
  });
});

describe("Withdraw", () => {
  test("cancels the open task and unlocks the draft", async () => {
    mockRow = draft({ approval_state: "PENDING" });
    const out = await quotation.withdrawApproval(db(), { id: ID, actor: ACTOR });
    expect(executor.closeForEntity).toHaveBeenCalledWith(expect.anything(), `quotation:${ID}`, expect.objectContaining({ note: expect.any(String) }));
    expect(out.approval_state).toBeNull();
    expect(() => rules.assertEditable(mockRow)).not.toThrow();
  });

  test("refuses one that is not waiting", async () => {
    await expect(quotation.withdrawApproval(db(), { id: ID, actor: ACTOR })).rejects.toMatchObject({ code: "QUOTATION_NOT_AWAITING" });
  });
});

describe("the chain decides", () => {
  test("approved: the draft may be sent", async () => {
    mockRow = draft({ approval_state: "PENDING" });
    expect(onApproved.isAtomic(`quotation:${ID}`)).toBe(true);
    await onApproved.dispatch(db(), `quotation:${ID}`, ACTOR);
    expect(mockRow.approval_state).toBe("APPROVED");
    expect(() => rules.assertApprovedToSend(mockRow)).not.toThrow();
  });

  test("refused: back to Sales as a draft, with the approver's reason", async () => {
    mockRow = draft({ approval_state: "PENDING" });
    await onApproved.dispatchReject(db([{ note: "Price too low on freight" }]), `quotation:${ID}`, ACTOR);
    const out = mockRow;
    expect(out).toMatchObject({ status: "DRAFT", approval_state: "REJECTED", approval_note: "Price too low on freight" });
    expect(() => rules.assertEditable(out)).not.toThrow();
  });

  test("a quotation no longer a draft is left alone", async () => {
    mockRow = draft({ status: "SENT", approval_state: "APPROVED" });
    await expect(quotation.approvedByChain(db(), { id: ID })).resolves.toBeNull();
    expect(mockUpdates).toHaveLength(0);
  });
});

describe("only an approved draft is sent", () => {
  test.each([[null, /for approval first/], ["PENDING", /still waiting/], ["REJECTED", /for approval first/]])("a %s draft is refused", (state, msg) => {
    expect(() => rules.assertApprovedToSend(draft({ approval_state: state }))).toThrow(msg);
  });

  test("an approved draft, or one already sent, goes", () => {
    expect(() => rules.assertApprovedToSend(draft({ approval_state: "APPROVED" }))).not.toThrow();
    expect(() => rules.assertApprovedToSend(draft({ status: "SENT", approval_state: null }))).not.toThrow();
  });
});

describe("one nature per charge (E2E-09)", () => {
  test("a catalogue charge is a disbursement exactly when the catalogue says so; a free line chooses", async () => {
    mockInserted.length = 0;
    const client = db([{ dictionary_item_id: "fee", is_disbursement: false }, { dictionary_item_id: "duty", is_disbursement: true }]);
    await quotation.replaceLines(client, ID, [
      { dictionary_item_id: "fee", label: "File Opening", is_disbursement: true, tax_code_id: "vat" },
      { dictionary_item_id: "duty", label: "Customs Duties", is_disbursement: false, tax_code_id: "vat" },
      { dictionary_item_id: null, label: "Typed by hand", is_disbursement: true },
    ]);
    expect(mockInserted.map((r) => [r.label, r.is_disbursement, r.tax_code_id])).toEqual([
      ["File Opening", false, "vat"],
      ["Customs Duties", true, null],
      ["Typed by hand", true, null],
    ]);
  });
});
