"use strict";
/**
 * The 10721 gap-closers: cash-request two-step approval, PO direct payment
 * (legacy po_mark_paid), PO unlock loop, and SI reversal rules.
 */
const poRules = require("../../src/modules/procurement/purchase_order/purchase_order.rules");
const si = require("../../src/modules/procurement/supplier_invoice/supplier_invoice.rules");
const crRules = require("../../src/modules/costing/cash_request/cash_request.rules");

describe("cash request two-step approval (10721)", () => {
  test("SUBMITTED validates, VALIDATED approves — never SUBMITTED → APPROVED", () => {
    expect(crRules.assertTransition("SUBMITTED", "VALIDATED")).toBe(true);
    expect(crRules.assertTransition("VALIDATED", "APPROVED")).toBe(true);
    expect(() => crRules.assertTransition("SUBMITTED", "APPROVED")).toThrow();
    expect(() => crRules.assertTransition("DRAFT", "VALIDATED")).toThrow();
  });
  test("REJECTED is reachable from both SUBMITTED and VALIDATED", () => {
    expect(crRules.assertTransition("SUBMITTED", "REJECTED")).toBe(true);
    expect(crRules.assertTransition("VALIDATED", "REJECTED")).toBe(true);
  });
  test("the disbursed states still follow APPROVED", () => {
    expect(crRules.NEXT.APPROVED).toEqual(
      expect.arrayContaining(["PARTIALLY_DISBURSED", "DISBURSED", "REJECTED"]),
    );
  });
});

describe("what an order's payments make of it (10721, BIL-08)", () => {
  test("NOTHING MARKS AN ORDER PAID BUT ITS PAID REQUEST: no route, no status change, no assistant", () => {
    const { router: routes } = require("../../src/modules/procurement/purchase_order/purchase_order.routes");
    const paths = routes.stack.filter((l) => l.route).map((l) => l.route.path);
    expect(paths).toContain("/:id/transition");
    expect(paths.filter((p) => /pay/i.test(p))).toEqual([]);
    const { schemas } = require("../../src/modules/procurement/purchase_order/purchase_order.validator");
    expect(["PAID", "PARTIAL"].map((to) => schemas.transition.safeParse({ to }).success)).toEqual([false, false]);
    expect(schemas.transition.safeParse({ to: "APPROVED_LOCKED" }).success).toBe(true);
    const ai = require("../../src/modules/procurement/purchase_order/purchase_order.ai");
    expect(ai.writes.map((w) => w.key).filter((k) => /pay/.test(k))).toEqual([]);
    const requests = require("../../src/modules/costing/cash_request/cash_request.ai");
    expect(requests.writes.map((w) => w.key)).toContain("request_payment_purchase_order");
  });
  test("poPayState derives PARTIAL then PAID from the money, not a decision", () => {
    expect(poRules.poPayState("APPROVED_LOCKED", 1000, 0)).toBe("APPROVED_LOCKED");
    expect(poRules.poPayState("APPROVED_LOCKED", 1000, 400)).toBe("PARTIAL");
    expect(poRules.poPayState("APPROVED_LOCKED", 1000, 1000)).toBe("PAID");
    expect(poRules.poPayState("PARTIAL", 1000, 1000)).toBe("PAID");
  });
  test("a fully paid RECEIVED PO closes; a partly paid one keeps its delivery state", () => {
    expect(poRules.poPayState("RECEIVED", 1000, 1000)).toBe("CLOSED");
    expect(poRules.poPayState("RECEIVED", 1000, 400)).toBe("RECEIVED");
  });
  test("over-payment is refused, not clamped", () => {
    expect(() => poRules.poPayState("APPROVED_LOCKED", 1000, 1000.01)).toThrow();
  });
  test("nobody marks an order paid or received: its payments and its receipts do (BIL-13)", () => {
    const moves = Object.entries(poRules.NEXT).filter(([from]) => from !== "UNLOCK_REQUESTED").flatMap(([, to]) => to);
    expect(moves).not.toEqual(expect.arrayContaining([expect.stringMatching(/RECEIVED|PARTIAL|PAID/)]));
    // Approved, and whatever was paid or received since, it can be closed with what arrived.
    for (const from of poRules.OPEN) expect(poRules.NEXT[from]).toContain("CLOSED");
    // Money that left is not cancelled away.
    expect(poRules.NEXT.APPROVED_LOCKED).toContain("CANCELLED");
    for (const from of ["PARTIAL", "RECEIVED", "PAID"]) expect(poRules.NEXT[from]).not.toContain("CANCELLED");
  });
});

describe("PO unlock loop (10721, mirroring costing 10718)", () => {
  test("REQUEST_UNLOCK parks in UNLOCK_REQUESTED; UNLOCK returns to DRAFT; DENY goes back", () => {
    expect(poRules.UNLOCK_FLOW.REQUEST_UNLOCK).toEqual({ from: "APPROVED_LOCKED", to: "UNLOCK_REQUESTED" });
    expect(poRules.UNLOCK_FLOW.UNLOCK).toEqual({ from: "UNLOCK_REQUESTED", to: "DRAFT" });
    expect(poRules.UNLOCK_FLOW.DENY_UNLOCK).toEqual({ from: "UNLOCK_REQUESTED", to: "APPROVED_LOCKED" });
  });
  test("UNLOCK_REQUESTED is not a route into the normal flow", () => {
    expect(() => poRules.assertTransition("UNLOCK_REQUESTED", "RECEIVED")).toThrow();
    expect(() => poRules.assertTransition("UNLOCK_REQUESTED", "CLOSED")).toThrow();
  });
});

describe("supplier invoice reversal (10721)", () => {
  test("payState is unchanged: POSTED_LOCKED until paid in full, then PAID", () => {
    expect(si.payState(1000, 0)).toBe("POSTED_LOCKED");
    expect(si.payState(1000, 999.99)).toBe("POSTED_LOCKED");
    expect(si.payState(1000, 1000)).toBe("PAID");
  });
});
