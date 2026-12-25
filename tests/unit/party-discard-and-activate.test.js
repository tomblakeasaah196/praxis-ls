"use strict";

/**
 * Parties audit 14/12/2026.
 *
 *   A-06  a supplier draft can be discarded like a client draft: a draft with
 *         no history goes, anything else is refused with "Deactivate instead".
 *   D2    Activate refuses until every "Required to activate" item is in, in
 *         LIVE when it is ASKED for, not only when the approver applies it.
 */
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => {}),
  audit: jest.fn(async () => {}),
}));

const supplierService = require("../../src/modules/master/supplier_master/supplier_master.service");
const discardRepo = require("../../src/modules/master/supplier_master/supplier_master.discard.repo");
const repo = require("../../src/modules/master/supplier_master/supplier_master.repo");
const lifecycle = require("../../src/modules/master/party-lifecycle.service");
const changeRequest = require("../../src/modules/master/_shared/change-request.service");

const ZERO = {
  purchase_orders: 0, supplier_invoices: 0, expenses: 0, journal_lines: 0,
  signatures: 0, change_requests: 0, other_documents: 0, related_parties: 0,
};

function fakeClient(row) {
  const calls = [];
  return {
    calls,
    async query(sql) {
      calls.push(String(sql));
      if (/FOR UPDATE/.test(sql)) return { rows: row ? [row] : [] };
      if (/DELETE FROM supplier_master/.test(sql)) return { rowCount: 1, rows: [] };
      return { rows: [], rowCount: 0 };
    },
  };
}

afterEach(() => jest.restoreAllMocks());

describe("A-06 discard a draft supplier", () => {
  it("a draft with no history is offered and then deleted", async () => {
    jest.spyOn(repo, "get").mockResolvedValue({ supplier_id: "s1", registration_status: "DRAFT" });
    jest.spyOn(discardRepo, "history").mockResolvedValue(ZERO);
    const c = fakeClient({ supplier_id: "s1", registration_status: "DRAFT" });
    expect(await supplierService.discardCheck(c, { id: "s1" })).toMatchObject({ can_discard: true, reason: null });
    const out = await supplierService.discard(c, { id: "s1", actor: { user_id: "u1" } });
    expect(out).toMatchObject({ discarded: true, supplier_id: "s1" });
    expect(c.calls.some((q) => /DELETE FROM supplier_master/.test(q))).toBe(true);
  });

  it("a draft with a purchase order is refused with Deactivate instead, naming it", async () => {
    jest.spyOn(repo, "get").mockResolvedValue({ supplier_id: "s1", registration_status: "DRAFT" });
    jest.spyOn(discardRepo, "history").mockResolvedValue({ ...ZERO, purchase_orders: 2 });
    const c = fakeClient({ supplier_id: "s1", registration_status: "DRAFT" });
    await expect(supplierService.discard(c, { id: "s1" })).rejects.toMatchObject({
      code: "SUPPLIER_HAS_HISTORY",
      message: "This supplier already has purchase orders (2). Deactivate instead.",
    });
    expect(c.calls.some((q) => /DELETE FROM supplier_master/.test(q))).toBe(false);
  });

  it("an active supplier is never discarded", async () => {
    const c = fakeClient({ supplier_id: "s1", registration_status: "ACTIVE" });
    await expect(supplierService.discard(c, { id: "s1" })).rejects.toMatchObject({ code: "SUPPLIER_NOT_DRAFT" });
  });

  it("the routes ask the register's delete grant", () => {
    const src = require("fs").readFileSync(
      require("path").join(__dirname, "../../src/modules/master/supplier_master/supplier_master.routes.js"),
      "utf8",
    );
    expect(src).toMatch(/router\.get\("\/:id\/discard-check", requirePermission\(MODULE, "delete"\)/);
    expect(src).toMatch(/router\.delete\("\/:id", requirePermission\(MODULE, "delete"\)/);
  });
});

describe("D2 Activate refuses until complete, when asked in LIVE", () => {
  it("checks before the request is raised", async () => {
    const refusal = Object.assign(new Error("Cannot activate this client yet. Still required: Bank RIB."), {
      code: "ACTIVATION_REQUIREMENTS_MISSING",
    });
    const check = jest.spyOn(lifecycle, "assertActivatable").mockRejectedValue(refusal);
    const raise = jest.spyOn(changeRequest, "raise");
    await expect(
      changeRequest.settleMasterEdit({ query: jest.fn() }, {
        kind: "client",
        partyId: "c1",
        env: "LIVE",
        changes: [{ changeType: "STATUS", payload: { registration_status: "ACTIVE" } }],
      }),
    ).rejects.toMatchObject({ code: "ACTIVATION_REQUIREMENTS_MISSING" });
    expect(check).toHaveBeenCalledWith(expect.anything(), { kind: "client", partyId: "c1" });
    expect(raise).not.toHaveBeenCalled();
  });
});

describe("A-07 a blocked supplier gets no new supplier invoice", () => {
  const { assertSupplierUsable } = require("../../src/modules/procurement/supplier-eligibility");
  const row = {
    supplier_id: "s1", name: "Kribi Fuel", registration_status: "ACTIVE",
    verification_status: "VERIFIED", avl_status: "APPROVED",
    hard_blocked_at: "2026-12-01", hard_block_reason: "Unpaid customs fine",
  };
  const client = { query: async () => ({ rows: [row] }) };

  it("refuses a new document, naming the reason", async () => {
    await expect(assertSupplierUsable(client, "s1", { required: true, notBlocked: true })).rejects.toMatchObject({
      code: "SUPPLIER_BLOCKED",
      message: "Kribi Fuel is blocked: Unpaid customs fine. Unblock it before raising anything new for it.",
    });
  });

  it("leaves a bill raised before the block alone", async () => {
    await expect(assertSupplierUsable(client, "s1", { required: true })).resolves.toMatchObject({ supplier_id: "s1" });
  });

  it("the supplier invoice draft asks for it", () => {
    const src = require("fs").readFileSync(
      require("path").join(__dirname, "../../src/modules/procurement/supplier_invoice/supplier_invoice.service.js"),
      "utf8",
    );
    expect(src).toMatch(/assertSupplierUsable\(client, supplierId, \{ required: true, lock: true, notBlocked: true \}\)/);
  });
});
