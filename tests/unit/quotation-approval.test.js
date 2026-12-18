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
const draft = (over = {}) => ({ quotation_id: ID, status: "DRAFT", client_id: "c1", lead_id: null, currency: "XAF", total_ttc: "1193000", approval_state: null, ...over });
const db = (rows = []) => ({ query: jest.fn(async () => ({ rows })) });

beforeEach(() => {
  mockRow = draft();
  mockLines = [{ quotation_line_id: "l1", label: "Clearance", qty: 1, unit_price: 100000 }];
  mockUpdates.length = 0;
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

  test("a quotation in another currency goes to the chain without an amount", async () => {
    mockRow = draft({ currency: "EUR", total_ttc: "1500" });
    await quotation.submitForApproval(db(), { id: ID, actor: ACTOR });
    expect(executor.start.mock.calls[0][1].amountXaf).toBeNull();
  });

  test("no chain applies: approved as it stands", async () => {
    mockStart = { autoApproved: true };
    const out = await quotation.submitForApproval(db(), { id: ID, actor: ACTOR });
    expect(out.approval_state).toBe("APPROVED");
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
