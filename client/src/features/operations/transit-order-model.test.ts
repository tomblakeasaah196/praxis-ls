/**
 * What the transit-order form sends on a save. See transit-order-model.ts for
 * the two defects these pin.
 */
import { describe, it, expect } from "vitest";
import { OTHER_REGIME, orderStep, regimeBody, regimeChoice, transitOrderSaveBody } from "./transit-order-model";

const BODY = {
  entity_id: undefined,
  dossier_id: "d-1",
  customs_regime: "IM4",
  declared_value: 47250,
  departure_date: "2026-08-01",
  instructions: "Handle with care",
  submitted_docs: ["INVOICE"],
};

describe("the step an order is at", () => {
  it.each([
    ["PREPARE", { status: "DRAFT", approval_state: null }],
    ["PREPARE", { status: "DRAFT", approval_state: "REJECTED" }],
    ["APPROVE", { status: "DRAFT", approval_state: "PENDING" }],
    // Approved, and nobody could sign it for us as they approved.
    ["APPROVE", { status: "ISSUED", awaits_our_signature: true }],
    ["SEND", { status: "ISSUED" }],
    ["SIGNED", { status: "SIGNED" }],
    ["SIGNED", { status: "LODGED" }],
    [null, { status: "CANCELLED" }],
  ])("is %s", (step, order) => {
    expect(orderStep(order as never)).toBe(step);
  });
});

describe("the customs regime", () => {
  it("is not answered on a new order, rather than answered with another regime", () => {
    expect(regimeChoice(null)).toBe("");
    expect(regimeChoice({ customs_regime: null, customs_regime_other: null })).toBe("");
  });

  it("opens on what the order holds", () => {
    expect(regimeChoice({ customs_regime: "IM4", customs_regime_other: null })).toBe("IM4");
    expect(regimeChoice({ customs_regime: null, customs_regime_other: "S130" })).toBe(OTHER_REGIME);
  });

  it("is saved as one of the two, never both, and as neither until it is answered", () => {
    expect(regimeBody("IM4", "left from before")).toEqual({ customs_regime: "IM4", customs_regime_other: null });
    expect(regimeBody(OTHER_REGIME, " S130 ")).toEqual({ customs_regime: null, customs_regime_other: "S130" });
    expect(regimeBody("", "")).toEqual({ customs_regime: null, customs_regime_other: null });
  });
});

describe("transitOrderSaveBody", () => {
  it('sends null for "From the file" on a draft edit, so the server re-reads it', () => {
    const out = transitOrderSaveBody(BODY, { isNew: false });
    expect(out.entity_id).toBeNull();
    expect(out.customs_regime).toBe("IM4");
  });

  it("keeps a picked entity", () => {
    const out = transitOrderSaveBody(
      { ...BODY, entity_id: "e-1" },
      { isNew: false },
    );
    expect(out.entity_id).toBe("e-1");
  });

  it("sends neither the file nor the company of an order that has its number", () => {
    const out = transitOrderSaveBody({ ...BODY, entity_id: "e-1", dossier_id: "d-1" }, { isNew: false, numbered: true });
    expect(out).not.toHaveProperty("entity_id");
    expect(out).not.toHaveProperty("dossier_id");
    expect(out.customs_regime).toBe("IM4");
  });

  it("leaves a new order's blank to the server's create default", () => {
    expect(
      transitOrderSaveBody(BODY, { isNew: true }).entity_id,
    ).toBeUndefined();
  });
});
