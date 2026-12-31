"use strict";
/**
 * A client becomes Active only when its required papers are checked and not
 * expired (owner, 31/12/2026, D16, PPL-29).
 *
 * Activate asked that each required paper was THERE: a scan nobody had looked
 * at, one refused and one out of date all let the client through. It now asks
 * for what Verify asks for, and names what is wrong with each. Accepting a
 * quotation and opening a file do not wait for it.
 */
const rules = require("../../src/modules/master/compliance/compliance.rules");
const compliance = require("../../src/modules/master/compliance/compliance.service");
const lifecycle = require("../../src/modules/master/party-lifecycle.service");
const { present, RULES } = require("../../src/modules/vault/compliance_flag/compliance_flag.labels");

const TODAY = "2027-01-04";
const rccm = {
  document_type_id: "dt-rccm", name: "Business Licence / RCCM", applies_to: "BOTH",
  is_active: true, is_required: true, required_for_activation: true, default_severity: "ESCALATED",
};
const rib = { ...rccm, document_type_id: "dt-rib", name: "Bank RIB", required_for_activation: false };
const party = { legal_name: "Example Services SA", registration_status: "DRAFT" };
const paper = (over = {}) => ({
  document_id: "d1", document_type_id: "dt-rccm", vault_id: "v1", scan_status: "SCANNED",
  verification_status: "PENDING", expires_on: "2028-01-01", ...over,
});
const evaluate = (documents, over = {}) =>
  rules.evaluate({ appliesTo: "CLIENT", party, documents, docTypes: [rccm], today: TODAY, ...over });

describe("what a required paper still lacks", () => {
  const reasons = (documents, over) => evaluate(documents, over).papers.map((p) => [p.name, p.reason]);

  it("names a paper nobody has checked, one refused, one expired, one without its file and one not there", () => {
    expect(reasons([paper()])).toEqual([["Business Licence / RCCM", "unchecked"]]);
    expect(reasons([paper({ verification_status: "REJECTED" })])).toEqual([["Business Licence / RCCM", "rejected"]]);
    expect(reasons([paper({ verification_status: "VERIFIED", expires_on: "2027-01-03" })])).toEqual([["Business Licence / RCCM", "expired"]]);
    expect(reasons([paper({ vault_id: null })])).toEqual([["Business Licence / RCCM", "no_file"]]);
    expect(reasons([])).toEqual([["Business Licence / RCCM", "missing"]]);
  });

  it("asks for nothing once one of them is checked and in date, whatever the older ones are", () => {
    const good = paper({ document_id: "d2", verification_status: "VERIFIED" });
    expect(reasons([paper({ expires_on: "2026-01-01" }), good, paper({ verification_status: "REJECTED" })])).toEqual([]);
    expect(reasons([paper({ verification_status: "VERIFIED", expires_on: TODAY })])).toEqual([]);
    expect(reasons([paper({ verification_status: "VERIFIED", expires_on: null })])).toEqual([]);
  });

  it("says once, of several papers of a type, what the nearest to being right lacks", () => {
    expect(reasons([paper({ verification_status: "REJECTED" }), paper({ document_id: "d2" })])).toEqual([["Business Licence / RCCM", "unchecked"]]);
  });

  it("asks nothing of a paper the company only wants on file, nor of a waived one", () => {
    expect(reasons([paper({ document_type_id: "dt-rib" })], { docTypes: [rib] })).toEqual([]);
    expect(reasons([paper()], { waivers: [{ rule_key: "party.doc_unchecked", document_type_id: "dt-rccm" }] })).toEqual([]);
  });

  it("Verify refuses an expired paper too", () => {
    expect(evaluate([paper({ verification_status: "VERIFIED" })]).can_verify).toBe(true);
    expect(evaluate([paper({ verification_status: "VERIFIED", expires_on: "2027-01-03" })]).can_verify).toBe(false);
  });
});

describe("the flag 'not checked yet'", () => {
  it("is on the client's Required to Activate list, amber on a live one, and asks for no reason to go on", () => {
    const draft = evaluate([paper()]);
    expect(draft.flags).toEqual([expect.objectContaining({
      rule_key: "party.doc_unchecked", severity: "WARN", onboarding: true, document_type_id: "dt-rccm",
      message: "Business Licence / RCCM not checked yet",
    })]);
    expect(draft.compliance_state).toBe("ONBOARDING");
    const live = evaluate([paper()], { party: { ...party, registration_status: "ACTIVE" } });
    expect(live.compliance_state).toBe("WARN");
  });

  it("accepting a quotation and opening a file do not wait for it", () => {
    for (const status of ["DRAFT", "PENDING_REVIEW", "ACTIVE"]) {
      const r = evaluate([paper()], { party: { ...party, registration_status: status } });
      const gate = compliance.gateDecision({ party, compliance_state: r.compliance_state, flags: r.flags });
      expect(gate).toMatchObject({ allowed: true, requiresOverride: false, blockingFlags: [] });
    }
  });

  it("is raised for a client only: a supplier is activated as before", () => {
    const r = evaluate([paper()], { appliesTo: "SUPPLIER" });
    expect(r.flags).toEqual([]);
  });

  it("reads in words on the Compliance Flags screen, and is put right on the client's Documents tab", () => {
    expect(RULES["party.doc_unchecked"]).toMatchObject({ area: "documents", tab: "Documents" });
    expect(present({ rule_key: "party.doc_unchecked", message: "Business Licence / RCCM not checked yet" })).toMatchObject({
      title: "Business Licence / RCCM", problem: "Not checked yet", action: "record", tab: "Documents",
    });
  });
});

describe("Activate", () => {
  const asked = (kind, over) => {
    jest.spyOn(compliance, "evaluateParty").mockResolvedValue({ ...evaluate([], over), ...over });
    return lifecycle.assertActivatable({}, { kind, partyId: "p1" });
  };
  afterEach(() => jest.restoreAllMocks());

  const expired = () => evaluate([paper({ verification_status: "VERIFIED", expires_on: "2027-01-03" })]);

  it("refuses a client whose paper is expired, and says which with where to put it right", async () => {
    await expect(asked("client", expired())).rejects.toMatchObject({
      code: "ACTIVATION_REQUIREMENTS_MISSING",
      status: 422,
      message: "Cannot activate this client yet. Still to put right: Business Licence / RCCM expired.",
      details: {
        registration_status: ["Business Licence / RCCM expired"],
        papers: [{ document_type_id: "dt-rccm", document_id: "d1", name: "Business Licence / RCCM", reason: "expired", message: "Business Licence / RCCM expired" }],
      },
    });
  });

  it("refuses a client whose paper nobody has checked, and says it once", async () => {
    await expect(asked("client", evaluate([paper()]))).rejects.toMatchObject({
      details: { registration_status: ["Business Licence / RCCM not checked yet"] },
    });
  });

  it("lets a client through with its papers checked and in date", async () => {
    await expect(asked("client", evaluate([paper({ verification_status: "VERIFIED" })]))).resolves.toBeTruthy();
  });

  it("leaves a supplier as it was: a paper that is there is enough", async () => {
    await expect(asked("supplier", evaluate([paper()], { appliesTo: "SUPPLIER" }))).resolves.toBeTruthy();
  });
});
