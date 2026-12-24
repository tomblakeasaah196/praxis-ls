"use strict";

/**
 * A costing request never goes to nobody in silence (CST-03).
 *
 * Sent to Operations as a team, a request is told to everyone whose access lets
 * them price a costing. Where no active person had it, nobody was told, and the
 * form still said the request had gone to Operations. So:
 *
 *   - a request to a team of nobody is refused, before anything is written;
 *   - so is handing one back to that team from the queue;
 *   - the form can ask who can price, and is told who can give the right;
 *   - a named person who can price is still accepted, the CEO included (every
 *     permission check lets the CEO through, with no grant to find).
 */

const mockRepo = {
  requestFor: jest.fn(), liveForRequest: jest.fn(), insert: jest.fn(), update: jest.fn(),
  lock: jest.fn(), get: jest.fn(), setFileDetails: jest.fn(), markNotice: jest.fn(),
  insertNotices: jest.fn(async (_c, { userIds }) => userIds.map((u) => ({ costing_request_notice_id: "row-" + u, user_id: u }))),
};
const mockTeam = jest.fn();
const mockAdmins = jest.fn();
const mockCeo = jest.fn();
const mockNotify = jest.fn();

jest.mock("../../src/modules/costing/costing_request/costing_request.repo", () => mockRepo);
jest.mock("../../src/modules/notification/notification.repo", () => ({
  recipientsWithPermission: jest.fn(async (_c, module, action) =>
    (module === "MOD-46" && action === "create" ? mockTeam() : module === "MOD-67" && action === "approve" ? mockAdmins() : [])),
  roleCodeRecipients: jest.fn(async () => mockCeo()),
}));
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: (...a) => mockNotify(...a) }));
jest.mock("../../src/modules/smartcomm/smartcomm.service", () => ({
  createChannel: jest.fn(async () => ({ group_id: "dm" })), postMessage: jest.fn(),
}));
jest.mock("../../src/shared/db/identity-schema", () => ({ identityPrefix: async () => "live." }));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/shared/db/tx", () => ({ atomically: (_c, fn) => fn() }));
jest.mock("../../src/modules/sales/lead/lead.next-step", () => ({ close: jest.fn() }));
jest.mock("../../src/modules/sales/quote_request/quote_request.service", () => ({ moveStage: jest.fn() }));
jest.mock("../../src/modules/sales/lead/lead.service", () => ({ advanceStep: jest.fn() }));
jest.mock("../../src/modules/dashboard/workspace/tasks.repo", () => ({ insertTask: jest.fn(async () => ({ task_id: "t1" })) }));
jest.mock("../../src/modules/dashboard/workspace/tasks.service", () => ({ writeReminders: jest.fn() }));
jest.mock("../../src/modules/dashboard/workspace/workspace.events", () => ({ TASK_CREATED: "task.created", MODULE: "MOD-01" }));
jest.mock("../../src/modules/dashboard/workspace/workspace.time", () => ({
  timezoneOf: jest.fn(async () => "Africa/Douala"), zonedWallClockToUtc: jest.fn(),
  toInstant: jest.fn(() => new Date("2027-01-05T16:00:00Z")),
}));
jest.mock("../../src/modules/operations/shipment_details/shipment_details.repo", () => ({ activeFieldSet: jest.fn(async () => null) }));

const service = require("../../src/modules/costing/costing_request/costing_request.service");

const NAMES = { u1: "Ama", u2: "Ben", ceo: "Chantal", admin: "Didi" };
const client = {
  query: jest.fn(async (sql, params) => ({
    rows: /app_user/.test(sql) ? params[0].map((id) => ({ user_id: id, full_name: NAMES[id], email: `${id}@x.test` })) : [],
  })),
};
const ask = (over = {}) => service.create(client, {
  data: { quote_request_id: "q1", due_at: "2027-01-05T17:00", ...over }, actor: { user_id: "sales" },
});

beforeEach(() => {
  jest.clearAllMocks();
  mockTeam.mockReturnValue([]);
  mockAdmins.mockReturnValue([]);
  mockCeo.mockReturnValue(["ceo"]);
  mockRepo.requestFor.mockResolvedValue({ quote_request_id: "q1", lead_id: "l1", stage: "NEW", public_ref: "SQ-1", company_name: "Acme", service_type_id: "s1" });
  mockRepo.liveForRequest.mockResolvedValue(null);
  mockRepo.insert.mockImplementation(async (_c, r) => ({ costing_request_id: "cr1", ...r }));
  mockRepo.update.mockImplementation(async (_c, id, patch) => ({ costing_request_id: id, assigned_to: "ceo", ...patch }));
  mockRepo.get.mockImplementation(async (_c, id) => ({ costing_request_id: id }));
});

describe("asking for a costing when nobody on the team can price", () => {
  it("is refused with a message beside Send To, and nothing is written", async () => {
    await expect(ask()).rejects.toMatchObject({
      code: "NOBODY_CAN_PRICE", status: 422,
      details: { assigned_to: ["Nobody on the Operations team can price costings yet. Pick a person."] },
    });
    expect(mockRepo.insert).not.toHaveBeenCalled();
    expect(mockRepo.setFileDetails).not.toHaveBeenCalled();
  });

  it("goes to a named person who can price, the CEO included, and they are told", async () => {
    await ask({ assigned_to: "ceo" });
    expect(mockRepo.insert).toHaveBeenCalledWith(client, expect.objectContaining({ assigned_to: "ceo" }));
    expect(mockNotify).toHaveBeenCalledWith(client, expect.objectContaining({ userId: "ceo" }));
  });

  it("still refuses a named person who cannot price", async () => {
    await expect(ask({ assigned_to: "u9" })).rejects.toMatchObject({ code: "NOT_AN_OFFICER" });
    expect(mockRepo.insert).not.toHaveBeenCalled();
  });

  it("goes to the team as before once somebody is on it", async () => {
    mockTeam.mockReturnValue(["u1", "u2"]);
    await ask();
    expect(mockNotify.mock.calls.map((c) => c[1].userId).sort()).toEqual(["u1", "u2"]);
  });

  it("cannot be handed back to a team of nobody from the queue", async () => {
    await expect(service.assign(client, { id: "cr1", assignedTo: null, actor: { user_id: "ceo" } }))
      .rejects.toMatchObject({ code: "NOBODY_CAN_PRICE" });
    expect(mockRepo.lock).not.toHaveBeenCalled();
  });
});

describe("who can price", () => {
  it("offers the CEO when the team is empty, and names who can give the right", async () => {
    mockAdmins.mockReturnValue(["admin", "ceo"]);
    expect(await service.whoCanPrice(client)).toEqual({
      team_empty: true,
      officers: [{ user_id: "ceo", name: "Chantal" }],
      can_grant: [{ user_id: "ceo", name: "Chantal" }, { user_id: "admin", name: "Didi" }],
    });
  });

  it("offers the team alone once there is one", async () => {
    mockTeam.mockReturnValue(["u1", "u2"]);
    const team = [{ user_id: "u1", name: "Ama" }, { user_id: "u2", name: "Ben" }];
    expect(await service.whoCanPrice(client)).toEqual({ team_empty: false, officers: team, can_grant: [] });
    expect(await service.officers(client)).toEqual(team);
  });
});
