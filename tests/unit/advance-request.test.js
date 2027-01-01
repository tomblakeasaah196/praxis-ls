"use strict";

/**
 * An employee asks for a salary advance and signs for it; HR only validates
 * (14810, owner 3 Dec 2026).
 *
 * What is pinned here is the legal chain, not the plumbing:
 *
 *   · the employee's own signature is DRAWN, confirmed by their proof, and
 *     made on the agreement's vault row;
 *   · approving creates the deduction from the SIGNED schedule, with the
 *     agreement as its legal basis (ASSIGNMENT) and its evidence, so payroll
 *     recovers exactly what the employee agreed to and shows no warning;
 *   · declining or withdrawing a signed request revokes the signature, so the
 *     agreement verifies as void;
 *   · nobody can sign, withdraw or download somebody else's request.
 */

jest.mock("../../src/modules/hr/payroll/advance_request.repo");
jest.mock("../../src/modules/hr/payroll/salary_advance.service");
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/modules/costing/cash_request/cash_request.service", () => ({ requestPayment: jest.fn() }));
jest.mock("../../src/shared/rbac/own-record", () => ({ assertNotOwn: jest.fn(async () => false) }));
jest.mock("../../src/shared/db/tx", () => ({ atomically: jest.fn(async (_c, fn) => fn()) }));
jest.mock("../../src/services/documents/numbering.service", () => ({
  allocate: jest.fn(async () => ({ number: "AVS-2026-0007", seq: 7, year: 2026 })),
  companyToday: jest.fn(async () => new Date().toISOString().slice(0, 10)),
}));
jest.mock("../../src/modules/vault/document_signature/signing-proof.service", () => ({
  settle: jest.fn(async () => ({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "cred-1" })),
}));
jest.mock("../../src/modules/vault/document_signature/document_signature.service", () => ({
  signInternal: jest.fn(async () => ({ signature_id: "sig-1" })),
  supersedeAll: jest.fn(async () => ["sig-1"]),
}));
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({
  capture: jest.fn(async () => ({ doc_id: "vault-1" })),
  getByRef: jest.fn(async () => ({ doc_id: "vault-1" })),
  fetchBytes: jest.fn(async () => ({ buffer: Buffer.from("%PDF") })),
}));
jest.mock("../../src/modules/notification/notification.service", () => ({ notifyMany: jest.fn(async () => 1) }));
jest.mock("../../src/modules/notification/notification.repo", () => ({
  recipientsWithPermission: jest.fn(async () => ["hr-1"]),
}));
jest.mock("../../src/modules/documents/template/template.service", () => ({
  generate: jest.fn(async () => ({ doc_id: "vault-1" })),
}));

const repo = require("../../src/modules/hr/payroll/advance_request.repo");
const advances = require("../../src/modules/hr/payroll/salary_advance.service");
const { emitEvent, audit } = require("../../src/shared/events/emit");
const numbering = require("../../src/services/documents/numbering.service");
const signingProof = require("../../src/modules/vault/document_signature/signing-proof.service");
const signatures = require("../../src/modules/vault/document_signature/document_signature.service");
const vault = require("../../src/modules/vault/document_vault/document_vault.service");
const service = require("../../src/modules/hr/payroll/advance_request.service");
const document = require("../../src/modules/hr/payroll/advance_request.document");
const canonical = require("../../src/services/signatures/canonical");
const registry = require("../../src/services/documents/templates/registry");

const notifications = require("../../src/modules/notification/notification.service");
const cashRequest = require("../../src/modules/costing/cash_request/cash_request.service");
const { assertNotOwn } = require("../../src/shared/rbac/own-record");
const { AppError } = require("../../src/utils/errors");

const client = { query: jest.fn(async () => ({ rows: [{ user_id: "emp-user" }] })) };
const employee = { user_id: "u-emp", employee_id: "emp-1" };
const hr = { user_id: "u-hr" };
const FUTURE = "2099-01";

const row = (over = {}) => ({
  salary_advance_request_id: "req-1",
  doc_number: "AVS-2026-0007",
  employee_id: "emp-1",
  entity_id: "ent-1",
  employee_name: "Jean Mballa",
  staff_no: "SLAS-137",
  employer_name: "Sandbox Logistics SARL",
  requested_on: "2026-12-03",
  currency: "XAF",
  amount: "100000.00",
  instalments: 3,
  instalment_amount: "33334.00",
  first_period_code: FUTURE,
  status: "AWAITING_SIGNATURE",
  verify_code: null,
  ...over,
});

const codeOf = async (p) => p.then(() => null, (e) => e.code);

beforeEach(() => {
  jest.clearAllMocks();
  repo.get.mockResolvedValue(row());
  repo.transition.mockResolvedValue("req-1");
  repo.openFor.mockResolvedValue(null);
  repo.employeeSnapshot.mockResolvedValue({
    employee_id: "emp-1", full_name: "Jean Mballa", staff_no: "SLAS-137",
    entity_id: "ent-1", employer_name: "Sandbox Logistics SARL",
  });
  repo.insert.mockResolvedValue("req-1");
  advances.create.mockResolvedValue({ salary_advance_id: "plan-1" });
});

describe("the schedule the employee signs", () => {
  it("is whole francs rounded up, with the remainder on the last month", () => {
    expect(document.scheduleFor({ amount: 100000, instalments: 3, firstPeriodCode: "2026-11" })).toEqual({
      instalments: 3, instalment_amount: 33334, last_instalment_amount: 33332,
      first_period: "2026-11", last_period: "2027-01",
    });
  });

  it("hashes the same shape the page renders, so the seal attests to what was read", () => {
    const data = document.fromRow(row({ status: "REQUESTED" }), "fr");
    const tpl = registry.get("SALARY_ADVANCE_AGREEMENT");
    const html = tpl.build(data, { language: "fr", show: {} }, {}, null);
    expect(html).toContain("Jean Mballa");
    expect(html).toContain("article 75 du Code du travail");
    // HR's decision is not part of what the employee signed.
    expect(canonical.hash("SALARY_ADVANCE_AGREEMENT", data))
      .toBe(canonical.hash("SALARY_ADVANCE_AGREEMENT", { ...data, status: "APPROVED" }));
  });
});

describe("asking (requestMine)", () => {
  const data = { amount: 100000, instalments: 3, first_period_code: FUTURE };

  it("is refused to an account with no employee record", async () => {
    expect(await codeOf(service.requestMine(client, { data, actor: { user_id: "u-x" } }))).toBe("NO_EMPLOYEE");
  });

  it("refuses a first month that has passed", async () => {
    const err = await service.requestMine(client, { data: { ...data, first_period_code: "2000-01" }, actor: employee })
      .catch((e) => e);
    expect(err.code).toBe("VALIDATION_ERROR");
    // My HR prints the field message alone, so it says why as well as what to do.
    expect(err.details).toEqual({
      first_period_code: ["The first deduction cannot be in a month that has passed. Choose this month or a later one."],
    });
  });

  it("refuses more months than the amount can be spread over, and says why", async () => {
    const err = await service.requestMine(client, { data: { ...data, amount: 3, instalments: 12 }, actor: employee })
      .catch((e) => e);
    expect(err.code).toBe("VALIDATION_ERROR");
    expect(err.details).toEqual({
      instalments: ["This amount is too small to spread over that many months. Choose fewer months."],
    });
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it("refuses a second request while one is in flight", async () => {
    repo.openFor.mockResolvedValue({ salary_advance_request_id: "req-0", status: "REQUESTED" });
    expect(await codeOf(service.requestMine(client, { data, actor: employee }))).toBe("ADVANCE_REQUEST_OPEN");
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it("numbers the request and snapshots who it names, deriving the instalment", async () => {
    const out = await service.requestMine(client, { data, actor: employee });
    expect(numbering.allocate).toHaveBeenCalledWith(client, expect.objectContaining({ moduleKey: "MOD-17-ADV", entityId: "ent-1" }));
    expect(repo.insert).toHaveBeenCalledWith(client, expect.objectContaining({
      doc_number: "AVS-2026-0007", employee_id: "emp-1", employee_name: "Jean Mballa",
      employer_name: "Sandbox Logistics SARL", amount: 100000, instalments: 3, instalment_amount: 33334,
      first_period_code: FUTURE, created_by: "u-emp",
    }));
    expect(out).toMatchObject({ status: "AWAITING_SIGNATURE", last_instalment_amount: 33332, agreement_ref: "salary_advance_agreement:req-1" });
  });
});

describe("signing (signMine)", () => {
  // The employee's own My Signature, as my_signature.service forSigning loads it.
  const marks = {
    user_id: "u-emp",
    signature: { image: "data:image/png;base64,SIG" },
    name_stamp: { image: "data:image/png;base64,STAMP" },
    seals: [],
  };
  const sign = (actor = employee, extra = {}) => service.signMine(client, {
    id: "req-1", marks, proof: { otp_code: "123456" }, actor, ip: "1.2.3.4", ...extra,
  });

  it("is the employee's own: somebody else's request reads as not found", async () => {
    expect(await codeOf(sign({ user_id: "u-other", employee_id: "emp-2" }))).toBe("NOT_FOUND");
    expect(signatures.signInternal).not.toHaveBeenCalled();
  });

  it("seals the agreement with the employee's saved signature (Apply My Signature), confirmed by their proof", async () => {
    const order = [];
    vault.capture.mockImplementation(async () => { order.push("vault"); return { doc_id: "vault-1" }; });
    signingProof.settle.mockImplementation(async () => { order.push("proof"); return { assurance: "AES_OTP" }; });
    signatures.signInternal.mockImplementation(async () => { order.push("sign"); return {}; });

    await sign();

    // The vault row exists first, so the signature records the document it was made on.
    expect(order).toEqual(["vault", "proof", "sign"]);
    expect(vault.capture).toHaveBeenCalledWith(client, expect.objectContaining({
      entityRef: "salary_advance_agreement:req-1", docType: "SALARY_ADVANCE_AGREEMENT", status: "PENDING",
    }));
    expect(signingProof.settle).toHaveBeenCalledWith(client, expect.objectContaining({
      docType: "SALARY_ADVANCE_AGREEMENT", entityRef: "salary_advance_agreement:req-1", proof: { otp_code: "123456" },
    }));
    expect(signatures.signInternal).toHaveBeenCalledWith(client, expect.objectContaining({
      entityRef: "salary_advance_agreement:req-1", presetCode: "DRAWN", signReason: "REPAYMENT_AGREED",
      marks, applyMySignature: true, addNameStamp: false, receipt: true,
      settled: { assurance: "AES_OTP" }, ip: "1.2.3.4",
    }));
    // Never an image from the request: the marks are the only source.
    expect(signatures.signInternal.mock.calls[0][1]).not.toHaveProperty("markImageB64");
    expect(repo.transition).toHaveBeenCalledWith(client, "req-1", expect.objectContaining({
      from: ["AWAITING_SIGNATURE"], patch: expect.objectContaining({ status: "REQUESTED" }),
    }));
    expect(notifications.notifyMany).toHaveBeenCalledWith(client, ["hr-1"], expect.objectContaining({ url: "/hr/payroll?tab=deductions" }));
  });

  it("adds the name stamp only when the employee ticks it", async () => {
    await sign(employee, { addNameStamp: true });
    expect(signatures.signInternal).toHaveBeenCalledWith(client, expect.objectContaining({ addNameStamp: true }));
  });

  it("refuses an employee with no saved signature before any proof is spent", async () => {
    for (const none of [null, { ...marks, signature: null }, { ...marks, signature: { image: null } }]) {
      const err = await sign(employee, { marks: none }).catch((e) => e);
      expect(err.code).toBe("NO_SIGNATURE_ON_FILE");
      expect(err.details).toEqual({ settings_route: "/workspace/my-signature" });
    }
    expect(signingProof.settle).not.toHaveBeenCalled();
    expect(vault.capture).not.toHaveBeenCalled();
    expect(signatures.signInternal).not.toHaveBeenCalled();
  });

  it("will not sign twice", async () => {
    repo.get.mockResolvedValue(row({ status: "REQUESTED" }));
    expect(await codeOf(sign())).toBe("ALREADY_SIGNED");
  });
});

describe("HR validates (approve)", () => {
  beforeEach(() => repo.get.mockResolvedValue(row({ status: "REQUESTED", verify_code: "ABCDEFGHJKMN" })));

  it("turns the signed schedule into a deduction with the agreement as its basis and evidence", async () => {
    await service.approve(client, { id: "req-1", actor: hr });
    expect(advances.create).toHaveBeenCalledWith(client, expect.objectContaining({
      data: expect.objectContaining({
        employee_id: "emp-1", kind: "ADVANCE", amount: 100000, instalments: 3, instalment_amount: 33334,
        first_period_code: FUTURE, legal_basis: "ASSIGNMENT", evidence_document_id: "vault-1",
        legal_ref: expect.stringMatching(/^AVS-2026-0007 · /),
      }),
      actor: hr,
    }));
    // The plan rests on the employee's own instrument, so the run page and the
    // payslip line raise no "no instrument" warning for it.
    const { legalWarning } = jest.requireActual("../../src/modules/hr/payroll/salary_advance.service");
    expect(legalWarning(advances.create.mock.calls[0][1].data)).toBeNull();
    expect(repo.transition).toHaveBeenCalledWith(client, "req-1", {
      from: ["REQUESTED"],
      patch: expect.objectContaining({ status: "APPROVED", salary_advance_id: "plan-1", decided_by: "u-hr" }),
    });
    expect(emitEvent).toHaveBeenCalledWith(client, expect.objectContaining({ eventTypeKey: "payroll.advance_request_approved" }));
  });

  it("asks Finance for the money in the same step (PAY-06)", async () => {
    // Approval used to create the deduction only: payroll took back money
    // nobody had handed over.
    cashRequest.requestPayment.mockResolvedValue({ cash_request_id: "cr-1", doc_number: "REG-7", status: "SUBMITTED" });
    const out = await service.approve(client, { id: "req-1", actor: hr });
    expect(cashRequest.requestPayment).toHaveBeenCalledWith(client, { sourceKind: "SALARY_ADVANCE", sourceId: "plan-1", actor: hr, inTransaction: true });
    expect(out.payment).toEqual({ cash_request_id: "cr-1", doc_number: "REG-7", status: "SUBMITTED", error: null });
  });

  it("keeps the approval and says why when the payment request cannot be raised", async () => {
    cashRequest.requestPayment.mockRejectedValue(new AppError("NO_NUMBERING", "No numbering rule for payment requests", 422));
    const out = await service.approve(client, { id: "req-1", actor: hr });
    expect(out.payment).toMatchObject({ cash_request_id: null, error: "No numbering rule for payment requests" });
    expect(repo.transition).toHaveBeenCalled();
  });

  it("is refused for your own advance, whatever your role (PAY-23)", async () => {
    assertNotOwn.mockRejectedValueOnce(new AppError("OWN_RECORD", "own", 403));
    expect(await codeOf(service.approve(client, { id: "req-1", actor: hr }))).toBe("OWN_RECORD");
    expect(advances.create).not.toHaveBeenCalled();
  });

  it("tells the employee in both languages, with the month in words (PAY-32, WSP-03)", async () => {
    client.query.mockResolvedValue({ rows: [{ user_id: "emp-user" }] });
    await service.approve(client, { id: "req-1", actor: hr });
    const said = notifications.notifyMany.mock.calls.map((c) => c[2]).find((n) => /advance/.test(n.title || ""));
    // English in the English column whoever reads it: the French is beside it.
    expect(said).toMatchObject({
      title: "Your salary advance was approved",
      body: expect.stringContaining("January 2099"),
      fr: { title: "Votre avance sur salaire est approuvée", body: expect.stringContaining("janvier 2099") },
    });
  });

  it("refuses a request the employee has not signed", async () => {
    repo.get.mockResolvedValue(row({ status: "AWAITING_SIGNATURE" }));
    expect(await codeOf(service.approve(client, { id: "req-1", actor: hr }))).toBe("NOT_SIGNED");
    expect(advances.create).not.toHaveBeenCalled();
  });

  it("refuses once the first deduction month has passed, rather than recover on a schedule nobody signed", async () => {
    repo.get.mockResolvedValue(row({ status: "REQUESTED", first_period_code: "2000-01" }));
    expect(await codeOf(service.approve(client, { id: "req-1", actor: hr }))).toBe("ADVANCE_REQUEST_STALE");
    expect(advances.create).not.toHaveBeenCalled();
  });

  it("fails when somebody else decided first, so the transaction drops the plan it made", async () => {
    repo.transition.mockResolvedValue(null);
    expect(await codeOf(service.approve(client, { id: "req-1", actor: hr }))).toBe("INVALID_TRANSITION");
  });
});

describe("declining and withdrawing void the agreement", () => {
  it("needs a reason the employee will read", async () => {
    expect(await codeOf(service.decline(client, { id: "req-1", reason: "  ", actor: hr }))).toBe("VALIDATION_ERROR");
  });

  it("revokes the employee's signature when HR declines a signed request", async () => {
    repo.get.mockResolvedValue(row({ status: "REQUESTED" }));
    await service.decline(client, { id: "req-1", reason: "Two advances this quarter already", actor: hr });
    expect(repo.transition).toHaveBeenCalledWith(client, "req-1", expect.objectContaining({
      patch: expect.objectContaining({ status: "DECLINED", decline_reason: "Two advances this quarter already" }),
    }));
    expect(signatures.supersedeAll).toHaveBeenCalledWith(client, expect.objectContaining({
      entityRef: "salary_advance_agreement:req-1", reason: "Declined: Two advances this quarter already",
    }));
  });

  it("has nothing to revoke on a request that was never signed", async () => {
    await service.decline(client, { id: "req-1", reason: "Stale", actor: hr });
    expect(signatures.supersedeAll).not.toHaveBeenCalled();
  });

  it("revokes it when the employee withdraws a signed request", async () => {
    repo.get.mockResolvedValue(row({ status: "REQUESTED" }));
    await service.cancelMine(client, { id: "req-1", actor: employee });
    expect(signatures.supersedeAll).toHaveBeenCalledWith(client, expect.objectContaining({ reason: "Withdrawn by the employee" }));
    expect(audit).toHaveBeenCalledWith(client, expect.objectContaining({ action: "payroll.advance_request_cancelled" }));
  });

  it("cannot withdraw a request HR has decided", async () => {
    repo.get.mockResolvedValue(row({ status: "APPROVED" }));
    expect(await codeOf(service.cancelMine(client, { id: "req-1", actor: employee }))).toBe("INVALID_TRANSITION");
  });
});

describe("reading the agreement back", () => {
  it("is the employee's own", async () => {
    expect(await codeOf(service.agreementPdf(client, { id: "req-1", actor: { user_id: "u-2", employee_id: "emp-2" }, own: true })))
      .toBe("NOT_FOUND");
  });

  it("renders the signed agreement now, with every seal it carries", async () => {
    repo.get.mockResolvedValue(row({ status: "REQUESTED", signed_at: "2026-12-03T10:00:00Z", signed_language: "en" }));
    const out = await service.agreementPdf(client, { id: "req-1", actor: employee, own: true });
    expect(out).toEqual({ buffer: Buffer.from("%PDF"), number: "AVS-2026-0007", language: "en", signed_language: "en" });
  });
});
