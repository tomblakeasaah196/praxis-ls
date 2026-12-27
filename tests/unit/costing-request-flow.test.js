"use strict";

/**
 * Costing requests (ENG-04): the pieces of the flow that decide what Sales and
 * Operations may do, run DB-free against stubbed repositories.
 *
 *   - A price goes to Sales only once its costing is approved: Sales quote only
 *     from a costing in quotation.COSTING_QUOTABLE, the same statuses Create
 *     Quotation is offered on.
 *   - A request that is won or lost withdraws its live costing request, so the
 *     queue holds only work that still matters.
 *   - On a win the request's costing moves onto the new file, once, and never
 *     over a costing the file already has.
 *   - Request Documents asks for what the client record will need, and does
 *     not ask again for what is already on file.
 */

const mockRepo = {
  lock: jest.fn(),
  update: jest.fn(),
  get: jest.fn(),
  costingLineCount: jest.fn(),
  costingStatus: jest.fn(),
  requestFor: jest.fn(),
  liveForRequest: jest.fn(),
};
const mockClose = jest.fn();
const mockAudit = jest.fn();
const mockEmit = jest.fn();

jest.mock("../../src/modules/costing/costing_request/costing_request.repo", () => mockRepo);
// The stage a costing moves the request to: request-stage-follows-the-work.test.js.
jest.mock("../../src/modules/sales/quote_request/quote_request.service", () => ({ moveStage: jest.fn() }));
jest.mock("../../src/modules/sales/lead/lead.next-step", () => ({ close: (...a) => mockClose(...a) }));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: (...a) => mockEmit(...a),
  audit: (...a) => mockAudit(...a),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/shared/db/tx", () => ({ atomically: (_c, fn) => fn() }));
jest.mock("../../src/modules/dashboard/workspace/tasks.repo", () => ({}));
jest.mock("../../src/modules/dashboard/workspace/tasks.service", () => ({}));
jest.mock("../../src/modules/dashboard/workspace/workspace.events", () => ({}));
jest.mock("../../src/modules/dashboard/workspace/workspace.time", () => ({
  timezoneOf: jest.fn(), zonedWallClockToUtc: jest.fn(), toInstant: jest.fn(),
}));
jest.mock("../../src/modules/notification/notification.repo", () => ({
  recipientsWithPermission: jest.fn(async () => []),
}));
jest.mock("../../src/modules/notification/notification.service", () => ({
  notify: jest.fn(), notifyMany: jest.fn(), send: jest.fn(),
}));

const service = require("../../src/modules/costing/costing_request/costing_request.service");

const client = { query: jest.fn(async () => ({ rows: [] })) };

beforeEach(() => {
  jest.clearAllMocks();
  mockRepo.update.mockImplementation(async (_c, id, patch) => ({ costing_request_id: id, ...patch }));
  mockRepo.get.mockImplementation(async (_c, id) => ({ costing_request_id: id }));
  mockRepo.requestFor.mockResolvedValue({ public_ref: "RQ-1", company_name: "Acme" });
});

describe("the price goes to Sales", () => {
  const live = { costing_request_id: "cr1", status: "IN_PROGRESS", costing_id: "c1", quote_request_id: "q1", task_id: "t1" };

  it("is refused while the costing has no line", async () => {
    mockRepo.lock.mockResolvedValue(live);
    mockRepo.costingLineCount.mockResolvedValue(0);
    await expect(service.markPriced(client, { id: "cr1", actor: { user_id: "u1" } }))
      .rejects.toMatchObject({ code: "COSTING_EMPTY" });
    expect(mockRepo.update).not.toHaveBeenCalled();
  });

  it("is refused while the costing is still a draft", async () => {
    mockRepo.lock.mockResolvedValue(live);
    mockRepo.costingLineCount.mockResolvedValue(3);
    mockRepo.costingStatus.mockResolvedValue("DRAFT");
    await expect(service.markPriced(client, { id: "cr1", actor: { user_id: "u1" } }))
      .rejects.toMatchObject({ code: "COSTING_NOT_READY" });
    expect(mockRepo.update).not.toHaveBeenCalled();
    expect(mockClose).not.toHaveBeenCalled();
  });

  it("is refused while the costing waits for approval (E2E-02: Sales quote only from an approved costing)", async () => {
    mockRepo.lock.mockResolvedValue(live);
    mockRepo.costingLineCount.mockResolvedValue(3);
    mockRepo.costingStatus.mockResolvedValue("SUBMITTED_FOR_APPROVAL");
    await expect(service.markPriced(client, { id: "cr1", actor: { user_id: "u1" } }))
      .rejects.toMatchObject({ code: "COSTING_NOT_READY" });
    expect(mockRepo.update).not.toHaveBeenCalled();
  });

  it("sends an approved costing, and closes the deadline task", async () => {
    mockRepo.lock.mockResolvedValue(live);
    mockRepo.costingLineCount.mockResolvedValue(3);
    mockRepo.costingStatus.mockResolvedValue("APPROVED_LOCKED");
    await service.markPriced(client, { id: "cr1", actor: { user_id: "u1" } });
    expect(mockClose).toHaveBeenCalledWith(client, { taskId: "t1", status: "DONE", actorId: "u1" });
    expect(mockRepo.update).toHaveBeenCalledWith(client, "cr1", expect.objectContaining({ status: "PRICED", priced_by: "u1" }));
  });

  it("does nothing twice: a priced request stays priced", async () => {
    mockRepo.lock.mockResolvedValue({ ...live, status: "PRICED" });
    await service.markPriced(client, { id: "cr1", actor: { user_id: "u1" } });
    expect(mockRepo.update).not.toHaveBeenCalled();
  });
});

describe("a request that is won or lost", () => {
  it("withdraws its live costing request and closes the task", async () => {
    mockRepo.liveForRequest.mockResolvedValue({ costing_request_id: "cr1", status: "OPEN", task_id: "t9" });
    const row = await service.settleForRequest(client, { quoteRequestId: "q1", actor: { user_id: "u2" } });
    expect(row).toMatchObject({ costing_request_id: "cr1", status: "CANCELLED" });
    expect(mockClose).toHaveBeenCalledWith(client, { taskId: "t9", status: "CANCELLED", actorId: "u2" });
    expect(mockAudit).toHaveBeenCalledWith(client, expect.objectContaining({
      after: { status: "CANCELLED", reason: "request_settled" },
    }));
  });

  it("is a no-op when nothing is on Operations' desk", async () => {
    mockRepo.liveForRequest.mockResolvedValue(null);
    expect(await service.settleForRequest(client, { quoteRequestId: "q1" })).toBeNull();
    expect(mockRepo.update).not.toHaveBeenCalled();
  });
});

describe("Request Documents checklist", () => {
  const leadRepo = require("../../src/modules/sales/lead/lead.repo");
  const compliance = require("../../src/modules/master/compliance/compliance.service");
  const { documentRequest } = require("../../src/modules/sales/lead/lead.documents");

  afterEach(() => jest.restoreAllMocks());

  it("for a client, ticks only what is not on file and writes in the company's language", async () => {
    jest.spyOn(leadRepo, "get").mockResolvedValue({
      lead_id: "l1", client_id: "c1", company_name: "Acme", email: "ops@acme.test", preferred_language: "fr",
    });
    jest.spyOn(compliance, "activationDocTypes").mockResolvedValue([
      { document_type_id: "d1", code: "RCCM", name: "Trade register" },
      { document_type_id: "d2", code: "NIU", name: "Tax card" },
    ]);
    const db = { query: jest.fn(async () => ({ rows: [{ document_type_id: "d1" }] })) };
    const out = await documentRequest(db, { leadId: "l1" });
    expect(out.documents).toEqual([
      { document_type_id: "d1", code: "RCCM", name: "Trade register", on_file: true },
      { document_type_id: "d2", code: "NIU", name: "Tax card", on_file: false },
    ]);
    expect(out.picked).toEqual(["d2"]);
    expect(out.language).toBe("fr");
    expect(out.to).toBe("ops@acme.test");
    expect(out.entity_ref).toBe("lead:l1");
    expect(out.email.subject).toBeTruthy();
    expect(out.email.text || out.email.body || "").toContain("Tax card");
  });

  it("writes no email when nothing is picked", async () => {
    jest.spyOn(leadRepo, "get").mockResolvedValue({ lead_id: "l1", client_id: "c1", company_name: "Acme" });
    jest.spyOn(compliance, "activationDocTypes").mockResolvedValue([{ document_type_id: "d1", code: "RCCM", name: "Trade register" }]);
    const db = { query: jest.fn(async () => ({ rows: [{ document_type_id: "d1" }] })) };
    const out = await documentRequest(db, { leadId: "l1" });
    expect(out.picked).toEqual([]);
    expect(out.email).toBeNull();
  });

  it("refuses a lead that does not exist", async () => {
    jest.spyOn(leadRepo, "get").mockResolvedValue(null);
    await expect(documentRequest({ query: jest.fn() }, { leadId: "nope" })).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });
});
