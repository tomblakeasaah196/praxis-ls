/**
 * Procedures keep the words people wrote, and onboarding checklists belong to
 * somebody and can be called off (Empower QA HIR-04, 31, 35, 49).
 */
"use strict";

const mockSop = { findById: jest.fn(), update: jest.fn(), insert: jest.fn(), list: jest.fn(), summary: jest.fn(), versions: jest.fn(async () => []) };
const mockLlm = { chat: jest.fn() };
const mockTemplates = { generate: jest.fn() };
const mockOnb = {
  getChecklist: jest.fn(), insertChecklist: jest.fn(), updateChecklist: jest.fn(), deleteChecklist: jest.fn(), listItems: jest.fn(),
  getItem: jest.fn(), updateItem: jest.fn(), insertItem: jest.fn(), listTemplateItems: jest.fn(),
};
jest.mock("../../src/modules/hr/sop_onboarding/sop_onboarding.repo", () => mockSop);
jest.mock("../../src/services/ai/llm.service", () => mockLlm);
jest.mock("../../src/modules/documents/template/template.service", () => mockTemplates);
jest.mock("../../src/modules/hr/onboarding/onboarding.repo", () => mockOnb);
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null),
}));

const sops = require("../../src/modules/hr/sop_onboarding/sop_onboarding.service");
const sopValidator = require("../../src/modules/hr/sop_onboarding/sop_onboarding.validator");
const onboarding = require("../../src/modules/hr/onboarding/onboarding.service");

const client = { query: jest.fn(async () => ({ rows: [] })) };
const actor = { user_id: "u-1" };
const WRITTEN = {
  sop_document_id: "s-1", title: "Gate Checks", scope: "COMPANY", department: null, owner_role: null, category: null, effective_on: null, summary: null,
  body_md: "## Procedure\n1. Stop the truck.\n2. Read the seal.", ai_generated: false, ai_drafted_at: null, text_changed_at: null,
};
const LONG = `## Purpose\n${"A sentence about the gate. ".repeat(20)}`;

beforeEach(() => {
  jest.clearAllMocks();
  mockSop.findById.mockResolvedValue(WRITTEN);
  mockSop.update.mockImplementation(async (_c, id, p) => ({ ...WRITTEN, sop_document_id: id, ...p }));
  mockLlm.chat.mockResolvedValue({ text: LONG, provider: "claude" });
});

describe("a new draft of a procedure", () => {
  test("is refused while the text might be somebody's, and nothing is asked of the model", async () => {
    await expect(sops.draft(client, { id: "s-1", input: {}, actor })).rejects.toMatchObject({ code: "PROCEDURE_HAS_TEXT", status: 409 });
    expect(mockLlm.chat).not.toHaveBeenCalled();
    expect(mockSop.update).not.toHaveBeenCalled();
  });

  test("goes ahead once the person agreed, and the model is shown the text in force", async () => {
    const row = await sops.draft(client, { id: "s-1", input: { replace: true }, actor });
    expect(mockLlm.chat.mock.calls[0][0].messages[1].content).toContain("2. Read the seal.");
    expect(row).toMatchObject({ body_md: LONG.trim(), ai_generated: true });
  });

  test("keeps the text when Praxis AI cannot write, instead of filing an outline over it", async () => {
    mockLlm.chat.mockRejectedValue(new Error("no vendor"));
    await expect(sops.draft(client, { id: "s-1", input: { replace: true }, actor })).rejects.toMatchObject({ code: "DRAFT_UNAVAILABLE", status: 409 });
    expect(mockSop.update).not.toHaveBeenCalled();
  });

  test("still gives an outline to a procedure that has no text", async () => {
    mockSop.findById.mockResolvedValue({ ...WRITTEN, body_md: null });
    mockLlm.chat.mockRejectedValue(new Error("no vendor"));
    const row = await sops.draft(client, { id: "s-1", input: { steps: ["Stop the truck"] }, actor });
    expect(row.ai_generated).toBe(false);
    expect(row.body_md).toContain("1. Stop the truck");
  });

  test("replaces an earlier draft nobody has touched without asking", async () => {
    const at = "2026-12-01T10:00:00.000Z";
    mockSop.findById.mockResolvedValue({ ...WRITTEN, ai_generated: true, ai_drafted_at: at, text_changed_at: at });
    await sops.draft(client, { id: "s-1", input: {}, actor });
    expect(mockSop.update).toHaveBeenCalledTimes(1);
    mockSop.findById.mockResolvedValue({ ...WRITTEN, ai_generated: true, ai_drafted_at: at, text_changed_at: "2026-12-02T10:00:00.000Z" });
    await expect(sops.draft(client, { id: "s-1", input: {}, actor })).rejects.toMatchObject({ code: "PROCEDURE_HAS_TEXT" });
  });

  test("the agreement survives validation", () => {
    const next = jest.fn();
    const req = { body: { purpose: "Safety", replace: true } };
    sopValidator.draft(req, {}, next);
    expect(next).toHaveBeenCalledWith();
    expect(req.body.replace).toBe(true);
  });
});

describe("the filed PDF", () => {
  const FILED = { ...WRITTEN, pdf_vault_id: "d-1", pdf_rendered_at: "2026-12-01T10:00:00.000Z" };

  test("is out of date once the text changes, and only then", async () => {
    mockSop.findById.mockResolvedValue(FILED);
    expect((await sops.get(client, "s-1")).pdf_is_stale).toBe(false);
    await sops.update(client, { id: "s-1", patch: { review_on: "2027-01-01" }, actor });
    expect(mockSop.update.mock.calls[0][2]).not.toHaveProperty("text_changed_at");
    await sops.update(client, { id: "s-1", patch: { body_md: "New words" }, actor });
    expect(mockSop.update.mock.calls[1][2]).toHaveProperty("text_changed_at");
    mockSop.findById.mockResolvedValue({ ...FILED, text_changed_at: "2026-12-02T10:00:00.000Z" });
    expect((await sops.get(client, "s-1")).pdf_is_stale).toBe(true);
  });

  test("the list keeps its true count", async () => {
    const rows = [FILED];
    Object.defineProperty(rows, "_total", { value: 41, enumerable: false });
    mockSop.list.mockResolvedValue(rows);
    const out = await sops.list(client, {});
    expect(out._total).toBe(41);
    expect(out[0]).toHaveProperty("pdf_is_stale", false);
  });
});

describe("an onboarding checklist", () => {
  const OPEN = { onboarding_checklist_id: "c-1", employee_id: "e-1", status: "OPEN", onboarding_template_id: null };
  beforeEach(() => {
    mockOnb.getChecklist.mockResolvedValue(OPEN);
    mockOnb.listItems.mockResolvedValue([{ onboarding_item_id: "i-1", label: "Laptop", is_done: false }]);
    mockOnb.updateChecklist.mockImplementation(async (_c, id, p) => ({ ...OPEN, onboarding_checklist_id: id, ...p }));
    mockOnb.insertChecklist.mockResolvedValue(OPEN);
  });

  test("cannot be raised for nobody", async () => {
    await expect(onboarding.create(client, { items: ["Laptop"], actor })).rejects.toMatchObject({ code: "EMPLOYEE_REQUIRED", status: 422 });
    expect(mockOnb.insertChecklist).not.toHaveBeenCalled();
  });

  test("is called off with who and why, and its steps stop moving", async () => {
    await onboarding.cancel(client, { id: "c-1", reason: "Did not turn up", actor });
    expect(mockOnb.updateChecklist.mock.calls[0][2]).toMatchObject({ status: "CANCELLED", cancelled_by: "u-1", cancel_reason: "Did not turn up" });
    mockOnb.getChecklist.mockResolvedValue({ ...OPEN, status: "CANCELLED" });
    mockOnb.getItem.mockResolvedValue({ onboarding_item_id: "i-1", onboarding_checklist_id: "c-1", is_done: false });
    await expect(onboarding.updateItem(client, { itemId: "i-1", patch: { is_done: true }, actor })).rejects.toMatchObject({ code: "CHECKLIST_CANCELLED" });
    await expect(onboarding.addItem(client, { checklistId: "c-1", data: { label: "X" }, actor })).rejects.toMatchObject({ code: "CHECKLIST_CANCELLED" });
    await expect(onboarding.complete(client, { id: "c-1", actor })).rejects.toMatchObject({ code: "CHECKLIST_CANCELLED" });
    await expect(onboarding.cancel(client, { id: "c-1", actor })).rejects.toMatchObject({ code: "CHECKLIST_CLOSED" });
  });

  test("made by mistake is deleted, with a copy in the recycle bin", async () => {
    mockOnb.deleteChecklist.mockResolvedValue(OPEN);
    expect(await onboarding.remove(client, { id: "c-1", actor })).toEqual({ deleted: true, onboarding_checklist_id: "c-1" });
    expect(client.query.mock.calls.some(([sql]) => /INSERT INTO soft_delete/.test(sql))).toBe(true);
    expect(mockOnb.deleteChecklist).toHaveBeenCalledWith(client, "c-1");
  });

  test("with a step already done is kept as a record", async () => {
    mockOnb.listItems.mockResolvedValue([{ onboarding_item_id: "i-1", label: "CNPS", is_done: true }]);
    await expect(onboarding.remove(client, { id: "c-1", actor })).rejects.toMatchObject({ code: "CHECKLIST_HAS_WORK", status: 409 });
    expect(mockOnb.deleteChecklist).not.toHaveBeenCalled();
    // One that belongs to nobody is a leftover of the old form: it can go.
    mockOnb.getChecklist.mockResolvedValue({ ...OPEN, employee_id: null });
    mockOnb.deleteChecklist.mockResolvedValue(OPEN);
    await onboarding.remove(client, { id: "c-1", actor });
    expect(mockOnb.deleteChecklist).toHaveBeenCalled();
  });
});
