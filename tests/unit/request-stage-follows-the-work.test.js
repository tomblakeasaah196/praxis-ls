"use strict";
/**
 * LED-08: a request does not read New while Operations price it. Asking for a
 * costing moves it to Contacted (the client reads Under review), and so does
 * the costing coming back, for a request asked before this rule. The move is
 * the system's own: forward only, never out of Won or Lost.
 *
 * The real stage rule runs here, on a client that holds one request.
 */
const mockCosting = {
  requestFor: jest.fn(), liveForRequest: jest.fn(async () => null), setFileDetails: jest.fn(),
  insert: jest.fn(async (_c, r) => ({ costing_request_id: "cr1", ...r })), get: jest.fn(async () => ({ costing_request_id: "cr1" })),
  lock: jest.fn(async () => ({ costing_request_id: "cr1", status: "IN_PROGRESS", costing_id: "c1", quote_request_id: "q1" })),
  update: jest.fn(async (_c, id, f) => ({ costing_request_id: id, quote_request_id: "q1", ...f })),
  costingLineCount: jest.fn(async () => 1), costingStatus: jest.fn(async () => "APPROVED_LOCKED"),
};
const mockEmit = jest.fn();
jest.mock("../../src/modules/costing/costing_request/costing_request.repo", () => new Proxy(mockCosting, {
  get: (t, k) => (k in t ? t[k] : (t[k] = jest.fn(async () => []))),
}));
jest.mock("../../src/modules/operations/shipment_details/shipment_details.repo", () => ({ activeFieldSet: async () => null }));
jest.mock("../../src/modules/sales/lead/lead.service", () => ({ advanceStep: jest.fn(), answered: jest.fn() }));
jest.mock("../../src/shared/db/tx", () => ({ atomically: (_c, fn) => fn() }));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: (...a) => mockEmit(...a), audit: jest.fn(), resolveActorId: async (_c, id) => id || null,
}));
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: jest.fn() }));
jest.mock("../../src/modules/notification/notification.repo", () => ({ recipientsWithPermission: async () => ["officer"], roleCodeRecipients: async () => [] }));

const service = require("../../src/modules/costing/costing_request/costing_request.service");

/** One request, at `stage`; an UPDATE changes it. */
function dbWith(stage) {
  const row = { quote_request_id: "q1", lead_id: "l1", stage, service_type_id: "st", public_ref: "QR-1" };
  mockCosting.requestFor.mockImplementation(async () => ({ ...row }));
  return {
    row,
    query: jest.fn(async (sql, params) => {
      if (/^\s*UPDATE "?quote_request"?/.test(sql)) row.stage = params.find((p) => typeof p === "string" && /^[A-Z]+$/.test(p));
      return { rows: /quote_request/.test(sql) ? [{ ...row }] : [] };
    }),
  };
}
const moves = () => mockEmit.mock.calls.map(([, e]) => e).filter((e) => e.eventTypeKey === "quote_request.stage_moved");

beforeEach(() => mockEmit.mockClear());

const ask = (db) => service.create(db, { data: { quote_request_id: "q1", assigned_to: null, due_at: "2027-01-20" }, actor: { user_id: "u1" } });
const priced = (db) => service.markPriced(db, { id: "cr1", actor: { user_id: "u1" } });

describe.each([["a costing is asked", ask], ["the costing comes back", priced]])("when %s", (_label, act) => {
  it("a new request moves on", async () => {
    const db = dbWith("NEW");
    await act(db);
    expect(db.row.stage).toBe("CONTACTED");
    expect(moves().map((m) => m.payload)).toEqual([expect.objectContaining({ from: "NEW", to: "CONTACTED", auto: true })]);
  });

  it.each(["CONTACTED", "MEETING", "QUOTED"])("a request already at %s stays there", async (stage) => {
    const db = dbWith(stage);
    await act(db);
    expect(db.row.stage).toBe(stage);
    expect(moves()).toEqual([]);
  });
});
