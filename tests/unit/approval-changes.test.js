"use strict";
/** What is new about a record that comes back for approval (APP-52). */
const mockCosting = { get: jest.fn(), listLines: jest.fn(), latestSnapshot: jest.fn() };
jest.mock("../../src/modules/costing/costing/costing.repo", () => mockCosting);
const mockVersion = { describe: jest.fn() };
jest.mock("../../src/modules/costing/costing/costing.version", () => mockVersion);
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
  test("whose next version waits: why, by whom, what its own page says of it, and the approved sheet is the one still printed", async () => {
    const sheet = { status: "APPROVED_LOCKED", currency: "XAF" };
    const inUse = [cost("Port dues", 1, 100000)];
    mockCosting.get.mockResolvedValue(sheet);
    mockCosting.listLines.mockResolvedValue(inUse);
    const moves = { currency: "XAF", total: { from: 119250, to: 143100 }, added: [], changed: [{ label: "Port dues" }], removed: [], unchanged_count: 0 };
    mockVersion.describe.mockResolvedValue({ reason: "The carrier raised its rate", requested_by: "An Officer", requested_at: "2026-12-30", lines: [], totals: {}, ...moves });
    expect(await changesOf(client, "costing:c1", "COSTING")).toEqual({
      reason: "The carrier raised its rate", by: "An Officer", at: "2026-12-30", shown: "IN_FORCE", costing: moves,
    });
    expect(mockVersion.describe).toHaveBeenCalledWith(client, sheet, inUse, 0);
  });
  test("opened again and changed in place is compared with the sheet last approved", async () => {
    // Its planned cost, as the top of its page says it, and not the sum before tax (CST-18).
    mockCosting.get.mockResolvedValue({ status: "SUBMITTED_FOR_APPROVAL", currency: "EUR", total_ttc: "11.50" });
    mockCosting.listLines.mockResolvedValue([cost("Freight", 1, 10.5)]);
    mockCosting.latestSnapshot.mockResolvedValue({ total_ttc: "10.25", lines: [cost("Freight", 1, 9.25)].map((l) => ({ ...l, amount: 9.25 })) });
    const r = await changesOf(client, "costing:c1", "COSTING");
    expect(r).toMatchObject({ costing: { currency: "EUR", total: { from: 10.25, to: 11.5 }, changed: [{ label: "Freight", was_amount: 9.25, amount: 10.5 }], unchanged_count: 0 } });
    expect(r.amount).toBeUndefined();
    expect(r.shown).toBeUndefined();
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
