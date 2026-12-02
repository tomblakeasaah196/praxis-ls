/**
 * What the transit-order form sends on a save. See transit-order-model.ts for
 * the two defects these pin.
 */
import { describe, it, expect } from "vitest";
import { transitOrderSaveBody } from "./transit-order-model";

const BODY = {
  entity_id: undefined,
  dossier_id: "d-1",
  customs_regime: "IM4",
  declared_value: 47250,
  departure_date: "2026-08-01",
  instructions: "Handle with care",
  submitted_docs: ["INVOICE"],
};

describe("transitOrderSaveBody", () => {
  it('sends null for "From the file" on a draft edit, so the server re-reads it', () => {
    const out = transitOrderSaveBody(BODY, { isNew: false, locked: false });
    expect(out.entity_id).toBeNull();
    expect(out.customs_regime).toBe("IM4");
  });

  it("keeps a picked entity", () => {
    const out = transitOrderSaveBody(
      { ...BODY, entity_id: "e-1" },
      { isNew: false, locked: false },
    );
    expect(out.entity_id).toBe("e-1");
  });

  it("leaves a new order's blank to the server's create default", () => {
    expect(
      transitOrderSaveBody(BODY, { isNew: true, locked: false }).entity_id,
    ).toBeUndefined();
  });

  it("sends only the three fields an issued order still accepts", () => {
    const out = transitOrderSaveBody(
      { ...BODY, entity_id: "e-1" },
      { isNew: false, locked: true },
    );
    expect(out).toEqual({
      departure_date: "2026-08-01",
      instructions: "Handle with care",
      submitted_docs: ["INVOICE"],
    });
  });
});
