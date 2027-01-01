"use strict";
/**
 * One approval, opened to be decided (D10, APP-52, SIG-26): the Review window's
 * one read. What it must never do: show a paper the reader may not open, offer an
 * answer to somebody whose request it is, or open an approval that is not theirs.
 */
jest.mock("../../src/shared/db/identity-schema", () => ({ identityPrefix: async () => "" }));
const mockList = jest.fn();
jest.mock("../../src/modules/workflow/workflow.repo", () => ({ listApprovals: (...a) => mockList(...a) }));
const mockGrants = jest.fn();
jest.mock("../../src/shared/cache/identity-cache", () => ({
  getGrants: (...a) => mockGrants(...a),
  getApprovableModules: async () => ["MOD-46"],
  getDecisionGrants: async () => [],
}));
const mockChanges = jest.fn();
const mockCorrected = jest.fn();
jest.mock("../../src/modules/workflow/approval-changes", () => ({ changesOf: (...a) => mockChanges(...a), correctedOf: (...a) => mockCorrected(...a) }));
const mockSteps = jest.fn();
jest.mock("../../src/services/workflow/executor", () => ({
  ...jest.requireActual("../../src/services/workflow/executor"),
  stepsOf: (...a) => mockSteps(...a),
}));
const mockUsed = jest.fn();
jest.mock("../../src/modules/operations/_shared/paper-signature", () => ({
  ...jest.requireActual("../../src/modules/operations/_shared/paper-signature"),
  paperSignature: (o) => ({ ...jest.requireActual("../../src/modules/operations/_shared/paper-signature").paperSignature(o), used: (...a) => mockUsed(...a) }),
}));
const mockMarks = jest.fn();
jest.mock("../../src/modules/vault/my_signature/my_signature.service", () => ({ applyOptions: (...a) => mockMarks(...a) }));

const registry = require("../../src/services/documents/templates/registry");
const onApproved = require("../../src/services/workflow/on-approved");
const { PAPER_OF, paperOf, review } = require("../../src/modules/workflow/approval-review");

const ORDER = "transit_order:00000000-0000-4000-8000-000000000001";
const task = (over = {}) => ({
  approval_task_id: "t1", entity_ref: ORDER, status: "PENDING", workflow_id: "w1", step_seq: 1, step_kind: "APPROVE",
  module_key: "MOD-30", raised_by: "asker", created_at: "2026-12-30T08:00:00Z", decided_on_record: false, ...over,
});
const db = { query: jest.fn(async () => ({ rows: [] })) };
const request = (user = {}) => ({
  user: { user_id: "approver", role_ids: ["r1"], ...user },
  tenantDb: (fn) => fn(db),
  identityDb: (fn) => fn(db),
});
const plain = async (_c, rows) => rows;
const open = (over, user) => {
  mockList.mockResolvedValue(over === null ? [] : [task(over)]);
  return review(request(user), "t1", plain);
};

beforeAll(() => {
  if (!onApproved.asksLast(ORDER)) {
    onApproved.register("transit_order", async () => ({}), { atomic: true });
    onApproved.registerLast("transit_order", async () => null);
  }
});
beforeEach(() => {
  jest.clearAllMocks();
  db.query.mockResolvedValue({ rows: [] });
  mockGrants.mockResolvedValue([{ can_read: true }]);
  mockChanges.mockResolvedValue(null);
  mockCorrected.mockResolvedValue(null);
  mockSteps.mockResolvedValue([{ step_seq: 1, step_kind: "APPROVE" }]);
  mockUsed.mockResolvedValue(true);
  mockMarks.mockResolvedValue({ has_signature: true });
});

test("every paper it names is one the app can print", () => {
  for (const docType of Object.values(PAPER_OF)) expect({ docType, known: Boolean(registry.get(docType)) }).toEqual({ docType, known: true });
  expect(paperOf("payroll_run:x")).toBeNull();
  expect(paperOf("invoice:x")).toEqual({ doc_type: "FINAL_INVOICE", id: "x" });
});

describe("who may open it", () => {
  test("asks the reader's own queue for that one approval, whatever its state", async () => {
    await open();
    expect(mockList).toHaveBeenCalledWith(db, { approval_task_id: "t1", limit: 1 }, expect.objectContaining({ isCeo: false, userId: "approver", roleIds: ["r1"] }));
  });
  test("one that is not for the reader does not exist for them", async () => {
    await expect(open(null)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });
});

describe("the paper", () => {
  test("is named for whoever may open it, and what changed with it", async () => {
    mockChanges.mockResolvedValue({ version: 2, reason: "Two more boxes" });
    const r = await open();
    expect(r).toMatchObject({ paper: { doc_type: "TRANSIT_ORDER", id: ORDER.split(":")[1] }, paper_hidden: false, changes: { version: 2 } });
  });
  test("is not, for a reader without the right to its module: no figure of it either", async () => {
    mockGrants.mockResolvedValue([{ can_read: false }]);
    const r = await open();
    expect(r).toMatchObject({ paper: null, paper_hidden: true, changes: null, may_decide: true });
    expect(mockChanges).not.toHaveBeenCalled();
  });
  test("sent again after a refusal, it says what was corrected, to the same readers (CST-39)", async () => {
    const costing = { entity_ref: "costing:c1", module_key: "MOD-46" };
    mockCorrected.mockResolvedValue({ has_changes: false });
    expect((await open(costing)).corrected).toEqual({ has_changes: false });
    expect(mockCorrected).toHaveBeenCalledWith(db, "costing:c1");
    // The window opens without it when it cannot be read.
    mockCorrected.mockRejectedValue(new Error("gone"));
    expect((await open(costing)).corrected).toBeNull();
    mockCorrected.mockClear();
    mockGrants.mockResolvedValue([{ can_read: false }]);
    expect((await open(costing)).corrected).toBeNull();
    expect(mockCorrected).not.toHaveBeenCalled();
  });
  test("a record with no paper says nothing is hidden", async () => {
    const r = await open({ entity_ref: "payroll_run:1", module_key: "MOD-17" });
    expect(r).toMatchObject({ paper: null, paper_hidden: false, signature: null });
  });
});

describe("who may answer", () => {
  test.each([
    ["the approver", {}, {}, true],
    ["the person who asked for it", { raised_by: "approver" }, {}, false],
    ["the CEO, on their own request", { raised_by: "approver" }, { is_ceo: true }, true],
    ["anybody, once it is answered", { status: "APPROVED" }, {}, false],
    ["anybody, when it is decided on its own page", { decided_on_record: true, workflow_id: null }, {}, false],
  ])("%s: %#", async (_who, over, user, may) => {
    expect((await open(over, user)).may_decide).toBe(may);
  });
});

/**
 * Acting is `approve` on the module that owns the record, for Validate too, and on
 * Approvals (MOD-67) for a task with no module. Until 08/12/2026 the buttons were
 * drawn for every reader of the queue, and the wrong role was refused on the press.
 */
describe("the buttons follow the right the act route asks for", () => {
  const gate = (row) => db.query.mockImplementation(async (sql) => ({ rows: /SELECT module_key, assigned_user_id/.test(sql) ? [row] : [] }));
  const holds = (...modules) => mockGrants.mockImplementation(async (_c, { module }) => [{ can_read: true, can_approve: modules.includes(module) }]);
  test.each([
    ["approve on the record's module", "MOD-30", ["MOD-30"], true],
    ["approve on Approvals only", "MOD-30", ["MOD-67"], false],
    ["the right to read and no other", "MOD-30", [], false],
    ["approve on Approvals, for a task with no module", null, ["MOD-67"], true],
  ])("%s", async (_what, module_key, modules, may) => {
    gate({ module_key, workflow_id: "w1" });
    holds(...modules);
    expect((await open({ module_key })).may_decide).toBe(may);
  });
  test("a line manager answers their own step with no such right", async () => {
    gate({ module_key: "MOD-15", assigned_user_id: "approver", workflow_id: "w1" });
    holds();
    expect((await open({ module_key: "MOD-15", assigned_user_id: "approver" })).may_decide).toBe(true);
  });
  test("the role a chain names decides a change to a client", async () => {
    gate({ module_key: "MOD-01", assigned_role_id: "r1", workflow_id: "w1" });
    holds();
    expect((await open({ entity_ref: "party_change:p1", module_key: "MOD-01" })).may_decide).toBe(true);
  });
});

describe("approving signs the paper (SIG-26)", () => {
  test("says so, and that they have no signature image", async () => {
    mockMarks.mockResolvedValue({ has_signature: false });
    expect((await open()).signature).toEqual({ missing: true });
  });
  test("with their image, nothing is missing", async () => {
    expect((await open()).signature).toEqual({ missing: false });
  });
  test.each([
    ["somebody else answers after them", () => mockSteps.mockResolvedValue([{ step_seq: 1 }, { step_seq: 2 }]), {}],
    ["the company does not sign it in the app", () => mockUsed.mockResolvedValue(false), {}],
    ["it is a paper no approval signs", () => {}, { entity_ref: "supplier_invoice:1" }],
    ["it is answered already", () => {}, { status: "APPROVED" }],
  ])("not when %s", async (_why, set, over) => {
    set();
    expect((await open(over)).signature).toBeNull();
    expect(mockMarks).not.toHaveBeenCalled();
  });
});

test("says why it was refused the last time", async () => {
  db.query.mockImplementation(async (sql) => ({ rows: /status = 'REJECTED'/.test(sql) ? [{ at: "2026-12-29T10:00:00Z", note: "Wrong regime", by: "An Approver" }] : [] }));
  expect((await open()).refused).toMatchObject({ note: "Wrong regime", by: "An Approver" });
});

test("a part that cannot be read is left out, and the window still opens", async () => {
  mockChanges.mockRejectedValue(new Error("no such column"));
  const r = await open();
  expect(r).toMatchObject({ approval_task_id: "t1", changes: null, paper: { doc_type: "TRANSIT_ORDER" } });
});
