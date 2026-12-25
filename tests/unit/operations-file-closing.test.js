"use strict";

/**
 * Closing an operations file (15758): what decides, without a database.
 *
 * The owner's three answers of 23/12/2026 are the cases here: Operations complete
 * a file whose milestones are all done and the CEO one that is not; documents,
 * papers and money still open are in the same warning and need a reason; a
 * milestone takes its document or a reason. The real tables are in
 * tests/integration/file-closing.test.js.
 */

jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null) }));
jest.mock("../../src/modules/operations/operations_file/operations_file.closing.repo");
const mockChain = jest.fn();
const mockCompleteWithFile = jest.fn();
jest.mock("../../src/modules/operations/milestone/milestone.service", () => ({
  chain: (...a) => mockChain(...a), completeWithFile: (...a) => mockCompleteWithFile(...a),
}));
const mockOpenOnFile = jest.fn();
const mockCloseOnFile = jest.fn();
jest.mock("../../src/modules/dashboard/workspace/file-closed", () => ({
  openOnFile: (...a) => mockOpenOnFile(...a), closeOnFile: (...a) => mockCloseOnFile(...a),
}));
const mockProgress = jest.fn();
const mockWithdraw = jest.fn();
jest.mock("../../src/modules/operations/delivery_note/delivery_note.service", () => ({
  progress: (...a) => mockProgress(...a), withdrawApprovalsOnFile: (...a) => mockWithdraw("delivery note", ...a),
}));
jest.mock("../../src/modules/operations/transit_order/transit_order.service", () => ({
  withdrawApprovalsOnFile: (...a) => mockWithdraw("transit order", ...a),
}));
const mockTell = jest.fn();
jest.mock("../../src/modules/dashboard/workspace/linked-events", () => ({ tell: (...a) => mockTell(...a) }));

const { fileClosing } = require("@praxis/shared");
const repo = require("../../src/modules/operations/operations_file/operations_file.closing.repo");
const closing = require("../../src/modules/operations/operations_file/operations_file.closing");
const { leftToDo, allotDocuments } = require("../../src/modules/operations/milestone/milestone.rules");
const { compose } = require("../../src/shared/notifications/mail/compose");
const { systemMailText } = require("../../src/services/mail-layout");

const FILE = { dossier_id: "d-1", ref: "SL-1", status: "IN_PROGRESS", owner_ops_id: "u-ops", owner_sales_id: "u-sales" };
const WHY = "The client asked us to close it today.";
const stage = (code, over = {}) => ({
  milestone_instance_id: `m-${code}`, code, label: code, label_fr: code, label_en: code, status: "DONE",
  is_optional: false, auto_advance_on_event: null, required_document: null, document: null, evidence_missing_reason: null, ...over,
});
const BL = { code: "BL", ref_id: "r-bl", name_en: "Bill of lading", name_fr: "Connaissement" };
const check = (over = {}) => closing.check({}, { file: FILE, to: "COMPLETED", ...over });

beforeEach(() => {
  jest.clearAllMocks();
  mockChain.mockResolvedValue([stage("ONE"), stage("TWO")]);
  mockOpenOnFile.mockResolvedValue({ tasks: 0, events: 0 });
  mockCloseOnFile.mockResolvedValue({ tasks: 0, events: 0, people: new Map() });
  mockProgress.mockResolvedValue({ containerised: false, delivered: 0, total: 0 });
  mockWithdraw.mockResolvedValue(0);
  repo.papers.mockResolvedValue([]);
  repo.hasDeliveryNote.mockResolvedValue(false);
  repo.invoices.mockResolvedValue([{ id: "i-1", ref: "INV-1", status: "POSTED_LOCKED", currency: "XAF", total: "100", balance: "0" }]);
  for (const read of ["advances", "cashRequests", "supplierInvoices", "purchaseOrders"]) repo[read].mockResolvedValue([]);
  repo.costsToReconcile.mockResolvedValue(false);
  repo.openQueries.mockResolvedValue(0);
});

describe("who may close, and when a reason is needed", () => {
  test("a finished file: Operations, with nothing to explain", async () => {
    expect(await check()).toMatchObject({ needs_reason: false, needs_approval: false, may_close: true });
  });

  test("one milestone left: the CEO, and a reason", async () => {
    mockChain.mockResolvedValue([stage("ONE"), stage("TWO", { status: "IN_PROGRESS" })]);
    expect(await check()).toMatchObject({ needs_reason: true, needs_approval: true, may_close: false });
    expect(await check({ mayApprove: true })).toMatchObject({ needs_reason: true, may_close: true });
  });

  test("a file with no milestones at all is not a finished file", async () => {
    mockChain.mockResolvedValue([]);
    expect(await check()).toMatchObject({ needs_approval: true, may_close: false, needs_reason: true });
  });

  test("an optional milestone, or the one closing completes, holds nobody back", async () => {
    mockChain.mockResolvedValue([stage("ONE"), stage("MAYBE", { status: "PENDING", is_optional: true }), stage("END", { status: "PENDING", auto_advance_on_event: "dossier.completed" })]);
    expect(await check()).toMatchObject({ needs_approval: false, needs_reason: false, milestones: { total: 3, open: [] } });
  });

  test("cancelling is always the CEO's, always with a reason, and asks for no documents", async () => {
    mockChain.mockResolvedValue([stage("ONE", { required_document: BL })]);
    const found = await check({ to: "CANCELLED" });
    expect(found).toMatchObject({ needs_reason: true, needs_approval: true, may_close: false, documents: [] });
  });

  test("questions of the client are shown and hold nothing back", async () => {
    repo.openQueries.mockResolvedValue(3);
    expect(await check()).toMatchObject({ queries: 3, needs_reason: false });
  });
});

describe("what is still open", () => {
  test("the documents of the milestones, with the reason somebody gave; an optional one only when it was done", async () => {
    mockChain.mockResolvedValue([
      stage("ONE", { required_document: BL, evidence_missing_reason: WHY }),
      stage("TWO", { required_document: BL, document: { doc_id: "v-1" } }),
      stage("SKIPPED", { required_document: BL, is_optional: true, status: "PENDING" }),
      stage("CHOSEN", { required_document: BL, is_optional: true }),
    ]);
    const found = await check();
    expect(found.documents.map((d) => [d.stage.code, d.reason])).toEqual([["ONE", WHY], ["CHOSEN", null]]);
    expect(found.needs_reason).toBe(true);
  });

  test("each paper by what it still lacks, and the boxes still to deliver", async () => {
    repo.papers.mockResolvedValue([
      { paper: "transit_order", id: "t1", ref: null, status: "DRAFT" }, { paper: "transit_order", id: "t2", ref: "OT-2", status: "ISSUED" },
      { paper: "transit_order", id: "t3", ref: "OT-3", status: "SIGNED" }, { paper: "delivery_note", id: "n1", ref: null, status: "DRAFT" },
      { paper: "delivery_note", id: "n2", ref: "DN-2", status: "ISSUED" },
    ]);
    repo.hasDeliveryNote.mockResolvedValue(true);
    mockProgress.mockResolvedValue({ containerised: true, delivered: 1, total: 3 });
    expect((await check()).papers).toEqual([
      { kind: "TRANSIT_ORDER_NOT_ISSUED", id: "t1", ref: null }, { kind: "TRANSIT_ORDER_NOT_SIGNED", id: "t2", ref: "OT-2" },
      { kind: "NO_DECLARATION", id: "t3", ref: "OT-3" }, { kind: "DELIVERY_NOTE_NOT_ISSUED", id: "n1", ref: null },
      { kind: "DELIVERY_NOTE_NOT_SIGNED", id: "n2", ref: "DN-2" }, { kind: "GOODS_LEFT", delivered: 1, total: 3 },
    ]);
  });

  test("a service that delivers nothing is not asked what is left to deliver", async () => {
    await check();
    expect(mockProgress).not.toHaveBeenCalled();
  });

  test("the money, each kind under the module that owns it", async () => {
    repo.invoices.mockResolvedValue([
      { id: "i-1", ref: null, status: "DRAFT", currency: "XAF", total: "100", balance: "100" },
      { id: "i-2", ref: "INV-2", status: "APPROVED_LOCKED", currency: "XAF", total: "200", balance: "50.005" },
    ]);
    repo.advances.mockResolvedValue([{ id: "a-1", ref: "ADV-1", currency: null, amount: "10" }]);
    repo.cashRequests.mockResolvedValue([
      { id: "c-1", ref: "CR-1", status: "SUBMITTED", currency: "XAF", amount: "5", disbursed_amount: null },
      { id: "c-2", ref: "CR-2", status: "DISBURSED", currency: "XAF", amount: "9", disbursed_amount: "8" },
    ]);
    repo.supplierInvoices.mockResolvedValue([{ id: "s-1", ref: "S-1", currency: "XAF", amount: "7" }]);
    repo.purchaseOrders.mockResolvedValue([{ id: "p-1", ref: "PO-1", currency: "XAF", amount: "6" }]);
    repo.costsToReconcile.mockResolvedValue(true);
    const all = await check({ readable: null });
    expect(all.money.map((m) => [m.kind, m.records.map((r) => r.amount)])).toEqual([
      ["INVOICE_NOT_ISSUED", [100]], ["INVOICE_UNPAID", [50.01]], ["ADVANCE_LEFT", [10]], ["CASH_WAITING", [5]],
      ["CASH_NOT_JUSTIFIED", [8]], ["SUPPLIER_UNPAID", [7]], ["PURCHASE_ORDER_OPEN", [6]], ["COSTS_NOT_RECONCILED", []],
    ]);
    expect(all.money_hidden).toBe(false);
    const some = await check({ readable: ["MOD-49"] });
    expect(some.money.map((m) => m.kind)).toEqual(["CASH_WAITING", "CASH_NOT_JUSTIFIED"]);
    expect(some.money_hidden).toBe(true);
    // Every kind has a module, or somebody could read it who may not.
    for (const m of all.money) expect((await check({ readable: closing.MONEY_MODULES })).money).toContainEqual(m);
  });

  test("a cancelled job owes nobody a final invoice", async () => {
    repo.invoices.mockResolvedValue([]);
    expect((await check()).money).toEqual([{ kind: "NO_FINAL_INVOICE", records: [] }]);
    expect((await check({ to: "CANCELLED" })).money).toEqual([]);
  });
});

describe("closing it", () => {
  const settle = (over = {}) => closing.settle({}, { file: FILE, to: "COMPLETED", reason: null, mayApprove: false, actor: { user_id: "u-1", display_name: "Awa" }, ...over });

  test("a finished file closes with no reason, and says who and when", async () => {
    const { fields } = await settle();
    expect(fields).toMatchObject({ closed_by: "u-1", closed_by_name: "Awa", closing_reason: null });
    expect(new Date(fields.closed_at).getTime()).toBeGreaterThan(0);
    expect(mockCompleteWithFile).toHaveBeenCalledWith({}, expect.objectContaining({ dossierId: "d-1" }));
  });

  test("nobody is left to approve an order or a note of it", async () => {
    repo.papers.mockResolvedValue([
      { paper: "transit_order", id: "t1", ref: null, status: "DRAFT", approval_state: "PENDING" },
      { paper: "delivery_note", id: "n1", ref: null, status: "DRAFT", approval_state: null },
    ]);
    const { fields } = await settle({ reason: WHY });
    expect(JSON.parse(fields.closed_with)).toMatchObject({ approvals: 1 });
    expect(mockWithdraw.mock.calls.map(([kind, , { dossierId }]) => [kind, dossierId])).toEqual([["transit order", "d-1"], ["delivery note", "d-1"]]);
  });

  test("the right is asked before the reason, and neither refusal closes anything", async () => {
    mockChain.mockResolvedValue([stage("ONE", { status: "PENDING" })]);
    await expect(settle()).rejects.toMatchObject({ code: "APPROVAL_NEEDED", status: 403 });
    await expect(settle({ mayApprove: true })).rejects.toMatchObject({ code: "REASON_REQUIRED", status: 422 });
    await expect(settle({ mayApprove: true, reason: "because" })).rejects.toMatchObject({ code: "REASON_REQUIRED" });
    expect(mockCloseOnFile).not.toHaveBeenCalled();
    expect(mockWithdraw).not.toHaveBeenCalled();
    expect(mockCompleteWithFile).not.toHaveBeenCalled();
  });

  test("a cancelled file does not complete the milestone that says it was closed", async () => {
    await settle({ to: "CANCELLED", mayApprove: true, reason: WHY });
    expect(mockCompleteWithFile).not.toHaveBeenCalled();
    expect(mockCloseOnFile).toHaveBeenCalled();
  });

  test("a draft is only thrown away: no reason, no record, but still the CEO's", async () => {
    const draft = { file: { ...FILE, status: "DRAFT" }, to: "CANCELLED" };
    await expect(settle(draft)).rejects.toMatchObject({ code: "APPROVAL_NEEDED" });
    expect(await settle({ ...draft, mayApprove: true })).toBeNull();
    expect(mockCloseOnFile).not.toHaveBeenCalled();
  });
});

describe("telling the people concerned", () => {
  const PEOPLE = new Map([["u-ops", { tasks: 2, events: 0 }], ["u-other", { tasks: 1, events: 1 }]]);
  const tell = (over = {}) => closing.tell({}, { file: FILE, to: "COMPLETED", people: PEOPLE, reason: WHY, actor: { user_id: "u-1" }, ...over });

  test("each once: those whose work closed, and the two the file belongs to", async () => {
    await tell();
    const said = mockTell.mock.calls.map(([, m]) => [m.userIds[0], m.body]);
    expect(said).toEqual([["u-ops", "Tasks closed with it: 2."], ["u-sales", "Nothing more can be changed on it."], ["u-other", "Tasks closed with it: 1. Events closed with it: 1."]]);
    expect(mockTell.mock.calls.every(([, m]) => m.actorId === "u-1")).toBe(true);
  });

  const mail = (about, lang) => compose({
    alert: { eventTypeKey: "dossier.closed", title: "x", body: "y", category: "operations", entityRef: "dossier:d-1", linkUrl: "/operations/files/d-1", about, record: null },
    lang, tz: "Africa/Douala", origin: "https://acme.app.test", company: "Acme Freight",
  });

  test("the email gives the reason and what closed, in the reader's language", async () => {
    await tell({ to: "CANCELLED" });
    const { about } = mockTell.mock.calls[0][1];
    const en = mail({ ...about, actor: "Awa Biya" }, "en");
    expect(en.heading).toBe("File SL-1 is cancelled");
    expect(systemMailText(en)).toContain("Awa Biya cancelled it and gave this reason.");
    expect(systemMailText(en)).toContain(WHY);
    expect(en.facts).toContainEqual(expect.objectContaining({ label: "Tasks closed with it", value: "2" }));
    const fr = mail({ ...about, actor: "Awa Biya" }, "fr");
    expect(fr.heading).toBe("Le dossier SL-1 est annulé");
    expect(systemMailText(fr)).toContain("Awa Biya a annulé ce dossier et en donne la raison.");
    expect(fr.facts).toContainEqual(expect.objectContaining({ label: "Tâches closes avec lui", value: "2" }));
  });

  test("with no reason there is no sentence that announces one", async () => {
    await tell({ reason: null });
    const text = systemMailText(mail({ ...mockTell.mock.calls[1][1].about, actor: "Awa Biya" }, "en"));
    expect(text).toContain("Awa Biya completed it. Nothing more can be changed on it.");
    expect(text).not.toMatch(/reason/);
  });
});

describe("the rules both sides share", () => {
  test("a reason is a sentence, not a full stop", () => {
    for (const no of [null, undefined, "", "   ", "ok", "........", "         x"]) expect(fileClosing.isReason(no)).toBe(false);
    expect(fileClosing.isReason(WHY)).toBe(true);
  });

  test("a move carries a reason or none, never a bad one", () => {
    expect(fileClosing.transition.safeParse({ to: "COMPLETED" }).success).toBe(true);
    expect(fileClosing.transition.safeParse({ to: "COMPLETED", reason: null }).success).toBe(true);
    expect(fileClosing.transition.safeParse({ to: "COMPLETED", reason: "no" }).success).toBe(false);
    expect(fileClosing.transition.safeParse({ to: "OPEN" }).success).toBe(false);
    expect(fileClosing.closing.safeParse({ to: "IN_PROGRESS" }).success).toBe(false);
  });

  test("what is left to do", () => {
    const left = leftToDo([
      stage("DONE"), stage("WORK", { status: "BLOCKED" }), stage("MAYBE", { status: "PENDING", is_optional: true }),
      stage("END", { status: "PENDING", auto_advance_on_event: "dossier.completed" }), stage("BILL", { status: "PENDING", auto_advance_on_event: "invoice.issued" }),
    ]);
    expect(left.map((s) => s.code)).toEqual(["WORK", "BILL"]);
  });
});

describe("which document answers which milestone", () => {
  const asks = (code, type, over = {}) => ({ milestone_instance_id: code, required_evidence_doc_type: type, evidence_vault_id: null, ...over });
  const doc = (doc_id, type_code) => ({ doc_id, type_code });

  test("a document filed on the file answers the first milestone asking for its type, once", () => {
    const got = allotDocuments([asks("A", "BOND"), asks("B", "BOND"), asks("C", null)], [doc("v1", "BOND"), doc("v2", "BL")]);
    expect([...got].map(([k, d]) => [k, d.doc_id, d.linked])).toEqual([["A", "v1", false]]);
  });

  test("one somebody attached is that milestone's, whatever its type, and may serve two", () => {
    const got = allotDocuments([asks("A", "BOND", { evidence_vault_id: "v1" }), asks("B", "POD", { evidence_vault_id: "v1" }), asks("C", "BL")], [doc("v1", "BL")]);
    expect([...got].map(([k, d]) => [k, d.doc_id, d.linked])).toEqual([["A", "v1", true], ["B", "v1", true]]);
  });

  test("one that left the file no longer answers", () => {
    expect(allotDocuments([asks("A", "BOND", { evidence_vault_id: "gone" })], [doc("v2", "BL")]).size).toBe(0);
  });
});
