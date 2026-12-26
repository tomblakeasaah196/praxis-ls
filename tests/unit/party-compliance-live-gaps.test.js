"use strict";
/**
 * A live party's missing papers read amber, not red (live QA 08/12/2026, OUT-4b).
 *
 * A new client was activated before its Attestation de Conformité Fiscale was
 * uploaded. Activate does not check papers (only Verify does), so the client
 * went live with an activation gap, and the gap kept the document type's own
 * severity, ESCALATED. The header turned red "Escalated" while the Compliance
 * card listed nothing escalated: the gap is an onboarding flag, shown under
 * "Required to activate" with no severity, and the transactional gate leaves
 * onboarding flags out of its blocking list. So the state demanded a logged
 * override for a reason no screen named.
 *
 * The owner's decision: Activate still works; a missing paper on a live party
 * is amber (WARN) and named; red stays for real problems (an expired or
 * rejected paper, a sanctions hit, an unverified bank).
 */
const {
  evaluate,
  stateForParty,
} = require("../../src/modules/master/compliance/compliance.rules");
const { gateDecision } = require("../../src/modules/master/compliance/compliance.service");

const TODAY = "2026-12-08";
const acf = {
  document_type_id: "dt-acf",
  name: "Attestation de conformité fiscale",
  applies_to: "CLIENT",
  is_active: true,
  is_required: true,
  required_for_activation: true,
  default_severity: "ESCALATED",
};
const live = { legal_name: "Example Services SA", registration_status: "ACTIVE" };

describe("a live party's activation gaps (OUT-4b)", () => {
  it("rolls a missing activation paper up to WARN, still named and still on the checklist", () => {
    const r = evaluate({ appliesTo: "CLIENT", party: live, documents: [], docTypes: [acf], today: TODAY });
    const f = r.flags.find((x) => x.rule_key === "party.doc_missing");
    expect(f).toBeTruthy();
    expect(f.severity).toBe("WARN");
    expect(f.onboarding).toBe(true);
    expect(f.message).toBe("Missing Attestation de conformité fiscale");
    expect(r.compliance_state).toBe("WARN");
    // Verify (the real gate) still refuses until the paper is in.
    expect(r.can_verify).toBe(false);
  });

  it("asks for no override, so the gate and the pill agree", () => {
    const r = evaluate({ appliesTo: "CLIENT", party: live, documents: [], docTypes: [acf], today: TODAY });
    const g = gateDecision({ party: live, compliance_state: r.compliance_state, flags: r.flags });
    expect(g.allowed).toBe(true);
    expect(g.requiresOverride).toBe(false);
    expect(g.blockingFlags).toEqual([]);
  });

  it("keeps a real problem red on the same live party", () => {
    const expired = evaluate({
      appliesTo: "CLIENT",
      party: live,
      documents: [{ document_type_id: "dt-acf", vault_id: "v1", expires_on: "2026-11-01", verification_status: "VERIFIED" }],
      docTypes: [acf],
      today: TODAY,
    });
    expect(expired.compliance_state).toBe("ESCALATED");
    const bank = evaluate({
      appliesTo: "CLIENT",
      party: live,
      documents: [],
      docTypes: [acf],
      banks: [{ is_active: true, is_verified: false, bank_name: "Afriland" }],
      today: TODAY,
    });
    expect(bank.compliance_state).toBe("ESCALATED");
  });

  it("leaves a party still being onboarded on the neutral ONBOARDING", () => {
    const r = evaluate({
      appliesTo: "CLIENT",
      party: { ...live, registration_status: "DRAFT" },
      documents: [],
      docTypes: [acf],
      today: TODAY,
    });
    expect(r.compliance_state).toBe("ONBOARDING");
  });

  it("stateForParty caps onboarding gaps at WARN for a live party", () => {
    expect(stateForParty([{ severity: "ESCALATED", onboarding: true }], live)).toBe("WARN");
    expect(stateForParty([{ severity: "ESCALATED" }], live)).toBe("ESCALATED");
  });
});
