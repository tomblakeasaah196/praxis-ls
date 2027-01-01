"use strict";
/** What is new about a record that comes back for approval (APP-52). */
const mockCosting = { get: jest.fn(), listLines: jest.fn(), latestSnapshot: jest.fn() };
jest.mock("../../src/modules/costing/costing/costing.repo", () => mockCosting);
const mockVersion = { waiting: jest.fn() };
jest.mock("../../src/modules/costing/costing/costing.version.repo", () => mockVersion);
const mockQuotation = { get: jest.fn(), listLines: jest.fn() };
jest.mock("../../src/modules/commercial/quotation/quotation.repo", () => mockQuotation);
const mockPapers = { earlier: jest.fn() };
jest.mock("../../src/modules/vault/document_signature/signed_paper.repo", () => mockPapers);
jest.mock("../../src/shared/finance/currency-decimals", () => ({ decimalsOf: async (_c, code) => (code === "XAF" ? 0 : 2) }));

const { changesOf, compared, MOST } = require("../../src/modules/workflow/approval-changes");

const client = { query: jest.fn(async () => ({ rows: [] })) };
const cost = (label, qty, unit_cost) => ({ label, qty, unit_cost });
const sale = (label, qty, unit_price) => ({ label, qty, unit_price });

beforeEach(() => {
  jest.resetAllMocks();
  client.query.mockResolvedValue({ rows: [] });
});

describe("a costing", () => {
  test("whose next version waits: why, by whom, and the approved sheet is the one still printed", async () => {
    mockCosting.get.mockResolvedValue({ status: "APPROVED_LOCKED", currency: "XAF" });
    mockCosting.listLines.mockResolvedValue([cost("Port dues", 1, 100000), cost("Transport", 1, 50000), cost("Storage", 2, 1000)]);
    mockVersion.waiting.mockResolvedValue({
      reason: "The carrier raised its rate", requested_by_name: "An Officer", requested_at: "2026-12-30",
      lines: [cost("Port dues", 1, 120000), cost("Storage", 2, 1000), cost("Escort", 1, 30000)],
    });
    expect(await changesOf(client, "costing:c1", "COSTING")).toEqual({
      reason: "The carrier raised its rate", by: "An Officer", at: "2026-12-30", shown: "IN_FORCE",
      amount: { from: 152000, to: 152000, currency: "XAF" },
      lines: [
        { what: "CHANGED", label: "Port dues", from: 100000, to: 120000 },
        { what: "ADDED", label: "Escort", from: null, to: 30000 },
        { what: "REMOVED", label: "Transport", from: 50000, to: null },
      ],
      more: 0, unchanged: 1,
    });
  });
  test("opened again and changed in place is compared with the sheet last approved", async () => {
    mockCosting.get.mockResolvedValue({ status: "SUBMITTED_FOR_APPROVAL", currency: "EUR" });
    mockCosting.listLines.mockResolvedValue([cost("Freight", 1, 10.5)]);
    mockCosting.latestSnapshot.mockResolvedValue({ lines: [cost("Freight", 1, 9.25)].map((l) => ({ ...l, amount: 9.25 })) });
    const r = await changesOf(client, "costing:c1", "COSTING");
    expect(r).toMatchObject({ amount: { from: 9.25, to: 10.5, currency: "EUR" }, lines: [{ what: "CHANGED", from: 9.25, to: 10.5 }] });
    expect(r.shown).toBeUndefined();
    expect(mockVersion.waiting).not.toHaveBeenCalled();
  });
  test("seen for the first time has nothing to compare", async () => {
    mockCosting.get.mockResolvedValue({ status: "SUBMITTED_FOR_APPROVAL", currency: "XAF" });
    mockCosting.listLines.mockResolvedValue([cost("Freight", 1, 10)]);
    mockCosting.latestSnapshot.mockResolvedValue(null);
    expect(await changesOf(client, "costing:c1", "COSTING")).toBeNull();
  });
});

describe("a quotation", () => {
  const offers = (now, was) => mockQuotation.get.mockImplementation(async (_c, id) => (id === "q2" ? now : was));
  test("that revises another says its version and what moved", async () => {
    offers({ supersedes_id: "q1", version: 2, currency: "XAF" }, { quotation_id: "q1", currency: "XAF" });
    mockQuotation.listLines.mockImplementation(async (_c, id) => (id === "q1" ? [sale("Clearance", 1, 500)] : [sale("Clearance", 1, 450)]));
    expect(await changesOf(client, "quotation:q2", "QUOTATION")).toMatchObject({
      version: 2, amount: { from: 500, to: 450, currency: "XAF" }, lines: [{ what: "CHANGED", label: "Clearance", from: 500, to: 450 }],
    });
  });
  test("in another currency than the one before is not subtracted from it", async () => {
    offers({ supersedes_id: "q1", version: 3, currency: "EUR" }, { quotation_id: "q1", currency: "XAF" });
    expect(await changesOf(client, "quotation:q2", "QUOTATION")).toEqual({ version: 3, currency: { from: "XAF", to: "EUR" } });
    expect(mockQuotation.listLines).not.toHaveBeenCalled();
  });
  test("that is the first has nothing to compare", async () => {
    offers({ supersedes_id: null }, null);
    expect(await changesOf(client, "quotation:q2", "QUOTATION")).toBeNull();
  });
});

test("a signed order that was corrected says which version it is and what was being corrected", async () => {
  mockPapers.earlier.mockResolvedValue([{ version_no: 1, reason: "Wrong regime", replaced_by_name: "An Officer", replaced_at: "2026-12-30" }]);
  expect(await changesOf(client, "transit_order:o1", "TRANSIT_ORDER")).toEqual({ version: 2, reason: "Wrong regime", by: "An Officer", at: "2026-12-30" });
  expect(mockPapers.earlier).toHaveBeenCalledWith(client, "transit_order:o1");
  mockPapers.earlier.mockResolvedValue([]);
  expect(await changesOf(client, "transit_order:o1", "TRANSIT_ORDER")).toBeNull();
});

test("a paper is asked by the name its signatures go by", async () => {
  mockPapers.earlier.mockResolvedValue([]);
  await changesOf(client, "invoice:i1", "FINAL_INVOICE");
  expect(mockPapers.earlier).toHaveBeenCalledWith(client, "final_invoice:i1");
});

test("a change to a client's details says why it was asked for", async () => {
  client.query.mockResolvedValue({ rows: [{ reason: "New bank" }] });
  expect(await changesOf(client, "party_change:p1")).toEqual({ reason: "New bank" });
  client.query.mockResolvedValue({ rows: [{ reason: null }] });
  expect(await changesOf(client, "party_change:p1")).toBeNull();
});

test("a record with nothing to say has nothing", async () => {
  expect(await changesOf(client, "payroll_run:r1")).toBeNull();
  expect(await changesOf(client, null)).toBeNull();
});

test("a long list stops, and says how many more there are", () => {
  const after = Array.from({ length: MOST + 3 }, (_, i) => cost(`Charge ${i}`, 1, 10));
  const r = compared([], after, { currency: "XAF", decimals: 0 });
  expect(r.lines).toHaveLength(MOST);
  expect(r.more).toBe(3);
});
