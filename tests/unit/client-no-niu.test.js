"use strict";
/**
 * A client with no NIU can be entered, as a declared choice (live QA 08/12/2026,
 * OUT-4a).
 *
 * The NIU box refused "NIL" (it must be 8 to 20 letters and digits), and a
 * tenant that makes NIU required refused a blank one, so a client that genuinely
 * has no taxpayer number could not be created at all. The owner's decision: a
 * "No NIU" tick beside the box. Ticking it records `no_niu` on the client, which
 * answers the tenant's NIU requirement, and the client's page says "No NIU" so it
 * reads as a choice, not a forgotten field.
 */
const { partyConfig, clientMaster } = require("@praxis/shared");
const { applyNoNiu } = require("../../src/modules/master/_shared/party-write.service");

const NIU_REQUIRED = [
  { field_key: "niu", is_required: true, required_for_activation: true, is_visible: true },
];

describe("No NIU (OUT-4a)", () => {
  it("is part of the client schema, on create and on edit", () => {
    expect(clientMaster.create.parse({ name: "Example Services", no_niu: true }).no_niu).toBe(true);
    expect(clientMaster.update.parse({ no_niu: false }).no_niu).toBe(false);
  });

  it("answers a tenant's NIU requirement, at creation and at activation", () => {
    expect(partyConfig.checkRequired({ name: "X" }, NIU_REQUIRED).missing).toEqual(["niu"]);
    expect(partyConfig.checkRequired({ name: "X", no_niu: true }, NIU_REQUIRED).ok).toBe(true);
    expect(partyConfig.checkActivationRequired({ no_niu: true }, NIU_REQUIRED).ok).toBe(true);
    // Only a real `true` counts: a stray string is not a declaration.
    expect(partyConfig.checkRequired({ no_niu: "yes" }, NIU_REQUIRED).ok).toBe(false);
  });

  it("drops any NIU sent with the tick, so the record cannot say both", () => {
    const out = applyNoNiu({
      no_niu: true,
      niu: "NIL",
      registrations: [
        { kind: "NIU", number: "NIL" },
        { kind: "RCCM", number: "RC/DLA/2020/B/1234" },
      ],
    });
    expect(out.niu).toBeNull();
    expect(out.registrations).toEqual([{ kind: "RCCM", number: "RC/DLA/2020/B/1234" }]);
    expect(out.no_niu).toBe(true);
  });

  it("clears the tick when a real NIU arrives later", () => {
    const viaReg = applyNoNiu({ registrations: [{ kind: "NIU", number: "P0123456789A" }] });
    expect(viaReg.no_niu).toBe(false);
    const viaColumn = applyNoNiu({ niu: "P0123456789A" });
    expect(viaColumn.no_niu).toBe(false);
  });

  it("leaves a payload that says nothing about NIU alone", () => {
    expect(applyNoNiu({ name: "X" })).toEqual({ name: "X" });
  });
});
