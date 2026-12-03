"use strict";
/**
 * Signing a contract (14830).
 *
 *   · Only an ISSUED contract is signed: issue fixes the text both sign.
 *   · The person signs only their OWN contract, once.
 *   · The contract becomes SIGNED by itself once both boxes are filled,
 *     whoever signed last and however (My HR, the Company, or an emailed
 *     signature request).
 */

const repo = require("../../src/modules/hr/hr_contract/hr_contract.repo");
const signing = require("../../src/modules/hr/hr_contract/hr_contract.sign");
const service = require("../../src/modules/hr/hr_contract/hr_contract.service");

const ISSUED = { hr_contract_id: "c1", employee_id: "e1", status: "ISSUED", kind: "EMPLOYMENT" };

/** A client whose only SQL is the signature listing. */
const withSignatures = (rows) => ({ query: async () => ({ rows }) });

afterEach(() => jest.restoreAllMocks());

describe("who has signed", () => {
  it("puts the person's signature in their box, whatever route it came by", async () => {
    const s = await signing.state(withSignatures([
      { signature_id: "s1", sign_reason: "AGREED", party: "INTERNAL" },
      { signature_id: "s2", sign_reason: "SIGNED", party: "EXTERNAL" },
    ]), "c1");
    expect(s.company.signature_id).toBe("s1");
    expect(s.person.signature_id).toBe("s2");
  });

  it("reads Read and approved as the person's", async () => {
    const s = await signing.state(withSignatures([{ signature_id: "s3", sign_reason: "READ_APPROVED", party: "INTERNAL" }]), "c1");
    expect(s.person.signature_id).toBe("s3");
    expect(s.company).toBeNull();
  });

  it("signs under the document type's own ref", () => {
    expect(signing.refOf("c1")).toBe("employment_contract:c1");
  });
});

describe("when both have signed", () => {
  it("moves the contract to SIGNED", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue(ISSUED);
    const moved = jest.spyOn(service, "setStatus").mockResolvedValue({ ...ISSUED, status: "SIGNED" });
    const client = withSignatures([
      { signature_id: "s1", sign_reason: "AGREED", party: "INTERNAL" },
      { signature_id: "s2", sign_reason: "READ_APPROVED", party: "INTERNAL" },
    ]);
    const out = await signing.completeIfBoth(client, "c1", { user_id: "u1" });
    expect(moved).toHaveBeenCalledWith(client, { id: "c1", status: "SIGNED", actor: { user_id: "u1" } });
    expect(out.status).toBe("SIGNED");
  });

  it("leaves it ISSUED while one box is empty", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue(ISSUED);
    const moved = jest.spyOn(service, "setStatus");
    await signing.completeIfBoth(withSignatures([{ signature_id: "s1", sign_reason: "AGREED", party: "INTERNAL" }]), "c1", {});
    expect(moved).not.toHaveBeenCalled();
  });
});

describe("the person signing", () => {
  it("cannot sign somebody else's contract", async () => {
    jest.spyOn(repo, "ownedBy").mockResolvedValue(null);
    await expect(signing.signAsPerson({}, { id: "c1", actor: { user_id: "u2", employee_id: "e2" } }))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });

  it("cannot sign a draft", async () => {
    jest.spyOn(repo, "ownedBy").mockResolvedValue({ ...ISSUED, status: "DRAFT" });
    await expect(signing.signAsPerson({}, { id: "c1", actor: { user_id: "u1", employee_id: "e1" } }))
      .rejects.toMatchObject({ code: "CONTRACT_NOT_ISSUED" });
  });

  it("signs once", async () => {
    jest.spyOn(repo, "ownedBy").mockResolvedValue(ISSUED);
    const client = withSignatures([{ signature_id: "s2", sign_reason: "READ_APPROVED", party: "INTERNAL" }]);
    await expect(signing.signAsPerson(client, { id: "c1", actor: { user_id: "u1", employee_id: "e1" } }))
      .rejects.toMatchObject({ code: "ALREADY_SIGNED", status: 409 });
  });

  it("needs an employee record on the account", async () => {
    await expect(signing.signAsPerson({}, { id: "c1", actor: { user_id: "u1" } }))
      .rejects.toMatchObject({ code: "NO_EMPLOYEE" });
  });
});

describe("the Company signing", () => {
  it("cannot sign before the contract is issued", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...ISSUED, status: "DRAFT" });
    await expect(signing.signForCompany({}, { id: "c1", actor: { user_id: "u1" } }))
      .rejects.toMatchObject({ code: "CONTRACT_NOT_ISSUED" });
  });

  it("cannot sign an ended contract", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...ISSUED, status: "ENDED" });
    await expect(signing.signForCompany({}, { id: "c1", actor: { user_id: "u1" } }))
      .rejects.toMatchObject({ code: "CONTRACT_NOT_OPEN" });
  });
});
