"use strict";
/**
 * E2E-21 (end-to-end test of 17/12/2026): a prospect's next step stayed
 * "Answer website request" through the costing, the quotation and the win.
 * Each stage now closes the step the row had (Done) and points at the one
 * the stage calls for, and a win with nothing else open leaves no step.
 * The deal's own write never fails over it: the step runs under a savepoint.
 */

const mockRepo = {
  get: jest.fn(),
  update: jest.fn(async () => ({})),
  openRequestCount: jest.fn(async () => 0),
};
const mockSteps = {
  current: jest.fn(),
  close: jest.fn(async () => ({})),
  create: jest.fn(async ({ action, dueAt }) => ({ task_id: "t-new", title: action, due_at: dueAt })),
};

jest.mock("../../src/modules/sales/lead/lead.repo", () => mockRepo);
jest.mock("../../src/modules/sales/lead/lead.next-step", () => mockSteps);
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => ({})),
  audit: jest.fn(async () => ({})),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/modules/dashboard/workspace/workspace.time", () => ({
  ...jest.requireActual("../../src/modules/dashboard/workspace/workspace.time"),
  timezoneOf: jest.fn(async () => "Africa/Douala"),
}));

const leads = require("../../src/modules/sales/lead/lead.service");

const client = () => {
  const calls = [];
  return { calls, query: jest.fn(async (sql) => { calls.push(sql); return { rows: [] }; }) };
};

const OPEN_PROSPECT = { lead_id: "L1", status: "OPEN", client_id: null, owner_user_id: "U-owner", next_step_task_id: "t-old" };

beforeEach(() => {
  jest.clearAllMocks();
  mockSteps.current.mockResolvedValue({ task_id: "t-old", assigned_to: "U-owner", status: "OPEN" });
});

describe("advanceStep (E2E-21)", () => {
  test("costing requested: Done on the old step, follow the costing up by its deadline", async () => {
    mockRepo.get.mockResolvedValue(OPEN_PROSPECT);
    const c = client();
    const due = "2026-12-18T10:00:00.000Z";
    await leads.advanceStep(c, { leadId: "L1", stage: "COSTING_REQUESTED", requestRef: "QR-0007", dueAt: due, actor: { user_id: "U-sales" } });
    expect(mockSteps.close).toHaveBeenCalledWith(c, expect.objectContaining({ taskId: "t-old", status: "DONE" }));
    expect(mockSteps.create).toHaveBeenCalledWith(c, expect.objectContaining({ action: "Follow up the costing for QR-0007", dueAt: due, assignedTo: "U-owner" }));
    expect(mockRepo.update).toHaveBeenCalledWith(c, "L1", { next_step_task_id: "t-new" });
    expect(c.calls).toEqual(expect.arrayContaining([expect.stringMatching(/^SAVEPOINT/), expect.stringMatching(/^RELEASE SAVEPOINT/)]));
  });

  test("costing ready, then quoted: the step names the quotation", async () => {
    mockRepo.get.mockResolvedValue(OPEN_PROSPECT);
    await leads.advanceStep(client(), { leadId: "L1", stage: "COSTING_READY", requestRef: "QR-0007" });
    expect(mockSteps.create).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ action: "Send the quotation for QR-0007" }));
    await leads.advanceStep(client(), { leadId: "L1", stage: "QUOTED", requestRef: "QR-0007" });
    expect(mockSteps.create).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ action: "Follow up the quotation for QR-0007" }));
  });

  test("refused: the step is to follow the refusal up, with the client's own reason", async () => {
    mockRepo.get.mockResolvedValue(OPEN_PROSPECT);
    await leads.advanceStep(client(), { leadId: "L1", stage: "REFUSED", requestRef: "QR-0007", reason: "Price too high: went with the incumbent" });
    expect(mockSteps.close).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ taskId: "t-old", status: "DONE" }));
    expect(mockSteps.create).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      action: "Follow up the refusal of QR-0007: Price too high: went with the incumbent", assignedTo: "U-owner",
    }));
    await leads.advanceStep(client(), { leadId: "L1", stage: "REFUSED", requestRef: "QR-0007" });
    expect(mockSteps.create).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ action: "Follow up the refusal of QR-0007" }));
  });

  test("won, a client with nothing else open: the step is Done and none replaces it", async () => {
    mockRepo.get.mockResolvedValue({ ...OPEN_PROSPECT, client_id: "C1" });
    mockRepo.openRequestCount.mockResolvedValue(0);
    const out = await leads.advanceStep(client(), { leadId: "L1", stage: "WON", requestRef: "QR-0007" });
    expect(out).toBeNull();
    expect(mockSteps.close).toHaveBeenCalled();
    expect(mockSteps.create).not.toHaveBeenCalled();
    expect(mockRepo.update).toHaveBeenCalledWith(expect.anything(), "L1", { next_step_task_id: null });
  });

  test("won, but the win could not make the client: the step says so", async () => {
    mockRepo.get.mockResolvedValue(OPEN_PROSPECT);
    await leads.advanceStep(client(), { leadId: "L1", stage: "WON", requestRef: "QR-0007" });
    expect(mockSteps.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "Make the client from QR-0007" }));
  });

  describe("lost", () => {
    const lose = (title, { open = 0, lead = OPEN_PROSPECT } = {}) => {
      mockRepo.get.mockResolvedValue(lead);
      mockRepo.openRequestCount.mockResolvedValue(open);
      mockSteps.current.mockResolvedValue(title && { task_id: "t-old", title, assigned_to: "U-owner", status: "TO_DO" });
      return leads.advanceStep(client(), { leadId: "L1", stage: "LOST", requestRef: "QR-0007" });
    };
    const created = () => mockSteps.create.mock.calls.map(([, step]) => step.action);

    test("a prospect with nothing else open: the step about it is dropped, and what is next is to be decided", async () => {
      await lose("Follow up the costing for QR-0007");
      expect(mockSteps.close).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ taskId: "t-old", status: "CANCELLED" }));
      expect(created()).toEqual(["Decide what is next after losing QR-0007"]);
    });

    test("the same step saved back from a French screen is dropped too", async () => {
      await lose("Relancer le chiffrage de QR-0007");
      expect(created()).toEqual(["Decide what is next after losing QR-0007"]);
    });

    test("another request is open: work that one", async () => {
      await lose("Follow up the quotation for QR-0007", { open: 2 });
      expect(created()).toEqual(["Work the next open request"]);
    });

    test("a client with nothing else open owes no step", async () => {
      await lose("Follow up the quotation for QR-0007", { lead: { ...OPEN_PROSPECT, client_id: "C1" } });
      expect(mockSteps.close).toHaveBeenCalled();
      expect(created()).toEqual([]);
      expect(mockRepo.update).toHaveBeenCalledWith(expect.anything(), "L1", { next_step_task_id: null });
    });

    test.each([
      ["a person's own words", "Visit their warehouse on Friday", 0],
      ["Call back, which a person kept", "Call back", 0],
      ["the step an older company was given", "Follow up", 0],
      ["the answer to an enquiry", "Follow up enquiry", 0],
      ["a step for another request", "Send the quotation for QR-0009", 1],
      ["an answer owed while another request is open", "Answer website request", 1],
    ])("%s stays", async (_name, title, open) => {
      await lose(title, { open });
      expect(mockSteps.close).not.toHaveBeenCalled();
      expect(mockSteps.create).not.toHaveBeenCalled();
      expect(mockRepo.update).not.toHaveBeenCalled();
    });
  });

  test("a closed row, or no row, is left alone", async () => {
    mockRepo.get.mockResolvedValue({ ...OPEN_PROSPECT, status: "ARCHIVED" });
    await leads.advanceStep(client(), { leadId: "L1", stage: "QUOTED" });
    await leads.advanceStep(client(), { leadId: null, stage: "QUOTED" });
    expect(mockSteps.close).not.toHaveBeenCalled();
    expect(mockSteps.create).not.toHaveBeenCalled();
  });

  test("a failure rolls back to the savepoint and never throws", async () => {
    mockRepo.get.mockResolvedValue(OPEN_PROSPECT);
    mockSteps.create.mockRejectedValueOnce(new Error("boom"));
    const c = client();
    await expect(leads.advanceStep(c, { leadId: "L1", stage: "QUOTED", requestRef: "QR-0007" })).resolves.toBeNull();
    expect(c.calls).toEqual(expect.arrayContaining([expect.stringMatching(/^ROLLBACK TO SAVEPOINT/)]));
  });
});
