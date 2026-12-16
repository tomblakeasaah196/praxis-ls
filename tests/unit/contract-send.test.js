"use strict";
/**
 * A new hire signs from a link, before any account exists (EMP-04).
 *
 *   · HR sends an issued contract the company has signed; the link goes to the
 *     address on the employee file and lives 7 days.
 *   · Sending again voids the open request, so only the newest link works.
 *   · Once both have signed, the signed copy is filed on the employee as their
 *     signed employment contract and emailed to them.
 *   · The signing emails name the document in words and carry no dash.
 */

const repo = require("../../src/modules/hr/hr_contract/hr_contract.repo");
const signing = require("../../src/modules/hr/hr_contract/hr_contract.sign");
const sending = require("../../src/modules/hr/hr_contract/hr_contract.send");
const candidates = require("../../src/modules/vault/signature_request/signature_request.candidates");
const requests = require("../../src/modules/vault/signature_request/signature_request.service");
const mail = require("../../src/modules/vault/signature_request/signature_request.mail");

const ISSUED = { hr_contract_id: "c1", employee_id: "e1", status: "ISSUED", kind: "EMPLOYMENT", language: "fr" };
const COMPANY = { signature_id: "s1", sign_reason: "AGREED", party: "INTERNAL" };
const PERSON = { signature_id: "s2", sign_reason: "SIGNED", party: "EXTERNAL" };
const HIRE = {
  party_id: "e1",
  party_name: "Ama Example",
  signatories: [{ source: "ON_FILE", source_ref: "employee:e1", full_name: "Ama Example", email: "ama@example.test", language: "fr" }],
};

afterEach(() => jest.restoreAllMocks());

function stage({ row = ISSUED, state = { company: COMPANY, person: null }, who = HIRE, open = [] } = {}) {
  jest.spyOn(repo, "findById").mockResolvedValue(row);
  jest.spyOn(signing, "state").mockResolvedValue(state);
  jest.spyOn(candidates, "counterpartyFor").mockResolvedValue(who);
  jest.spyOn(requests, "list").mockResolvedValue(open);
  const voided = jest.spyOn(requests, "voidRequest").mockResolvedValue({});
  const created = jest.spyOn(requests, "create").mockResolvedValue({ request_id: "r2", expires_at: "2026-12-23T00:00:00Z" });
  const dispatched = jest.spyOn(requests, "dispatch").mockResolvedValue({
    party: { email: "ama@example.test", full_name: "Ama Example" }, token: "t",
  });
  return { voided, created, dispatched };
}

describe("sending the contract to sign", () => {
  it("emails the person on file a 7-day link, as the only signatory", async () => {
    const { created, dispatched } = stage();
    const sendEmail = jest.fn();
    const out = await sending.sendToSign({}, { id: "c1", actor: { user_id: "u1" }, sendEmail });
    expect(created).toHaveBeenCalledWith({}, expect.objectContaining({
      entityRef: "employment_contract:c1",
      docType: "EMPLOYMENT_CONTRACT",
      expiresInDays: 7,
      parties: [expect.objectContaining({
        party_kind: "COUNTERPARTY", source: "ON_FILE", source_ref: "employee:e1", email: "ama@example.test",
      })],
    }));
    expect(dispatched).toHaveBeenCalledWith({}, expect.objectContaining({ id: "r2", sendEmail }));
    expect(out).toMatchObject({ request_id: "r2", sent_to: "ama@example.test" });
  });

  it("voids the open request first, so the earlier link stops working", async () => {
    const { voided } = stage({ open: [{ request_id: "r1", status: "SENT" }, { request_id: "r0", status: "VOIDED" }] });
    await sending.sendToSign({}, { id: "c1", actor: { user_id: "u1" } });
    expect(voided).toHaveBeenCalledTimes(1);
    expect(voided).toHaveBeenCalledWith({}, expect.objectContaining({ id: "r1" }));
  });

  it("waits for the company to sign first", async () => {
    const { created } = stage({ state: { company: null, person: null } });
    await expect(sending.sendToSign({}, { id: "c1", actor: {} })).rejects.toMatchObject({ code: "COMPANY_SIGNS_FIRST" });
    expect(created).not.toHaveBeenCalled();
  });

  it("refuses a draft, and a contract the person already signed", async () => {
    stage({ row: { ...ISSUED, status: "DRAFT" } });
    await expect(sending.sendToSign({}, { id: "c1", actor: {} })).rejects.toMatchObject({ code: "CONTRACT_NOT_OPEN" });
    jest.restoreAllMocks();
    stage({ state: { company: COMPANY, person: PERSON } });
    await expect(sending.sendToSign({}, { id: "c1", actor: {} })).rejects.toMatchObject({ code: "ALREADY_SIGNED" });
  });

  it("asks for an email on the employee file rather than taking one typed in", async () => {
    stage({ who: { ...HIRE, signatories: [] } });
    await expect(sending.sendToSign({}, { id: "c1", actor: {} })).rejects.toMatchObject({ code: "NO_EMAIL_ON_FILE" });
  });
});

describe("the signed copy, once both have signed", () => {
  const templateSvc = require("../../src/modules/documents/template/template.service");
  const vault = require("../../src/modules/vault/document_vault/document_vault.service");
  const email = require("../../src/services/email.service");

  function client({ filed = true } = {}) {
    const sql = [];
    return {
      sql,
      query: async (text, params) => {
        sql.push({ text: String(text), params });
        if (/INSERT INTO employee_document/.test(text)) return { rows: filed ? [{ document_id: "d1" }] : [] };
        if (/FROM employee e/.test(text)) {
          return { rows: [{ full_name: "Ama Example", email: "ama@example.test", legal_name: "Example SARL", entity_id: "ent1" }] };
        }
        return { rows: [] };
      },
    };
  }

  function stageFiling() {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...ISSUED, status: "SIGNED", doc_number: "CT-2026-0001" });
    jest.spyOn(templateSvc, "generate").mockResolvedValue({ doc_id: "v1", content_hash: "h", filename: "CT-2026-0001.pdf" });
    jest.spyOn(vault, "fetchBytes").mockResolvedValue({ buffer: Buffer.from("%PDF") });
    return jest.spyOn(email, "send").mockResolvedValue({ sent: true });
  }

  it("files it on the employee as their signed contract and emails them the PDF", async () => {
    const sent = stageFiling();
    const c = client();
    const out = await signing.fileSigned(c, "c1", { actor: {} });
    expect(out).toEqual({ doc_id: "v1", filed: true, emailed: true });
    expect(c.sql.some((q) => /UPDATE hr_contract SET pdf_vault_id/.test(q.text))).toBe(true);
    const insert = c.sql.find((q) => /INSERT INTO employee_document/.test(q.text));
    expect(insert.text).toContain("EMP_SIGNED_CONTRACT");
    expect(insert.params.slice(0, 2)).toEqual(["e1", "v1"]);
    expect(sent).toHaveBeenCalledWith(c, expect.objectContaining({
      to: "ama@example.test",
      subject: "Votre contrat de travail signé",
      attachments: [expect.objectContaining({ filename: "CT-2026-0001.pdf", contentType: "application/pdf" })],
    }));
  });

  it("does not file or email twice", async () => {
    const sent = stageFiling();
    const out = await signing.fileSigned(client({ filed: false }), "c1", { actor: {} });
    expect(out.filed).toBe(false);
    expect(sent).not.toHaveBeenCalled();
  });

  it("leaves a contract that is not signed alone", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue(ISSUED);
    const made = jest.spyOn(templateSvc, "generate");
    expect(await signing.fileSigned(client(), "c1", {})).toBeNull();
    expect(made).not.toHaveBeenCalled();
  });

  it("writes the copy's email in the contract's language, without dashes", () => {
    const en = signing.signedCopyEmail({ name: "Ama", company: "Example SARL", language: "en" });
    expect(en.subject).toBe("Your signed employment contract");
    expect(`${en.subject}${en.text}`).not.toMatch(/—|--/);
  });
});

describe("the signing emails", () => {
  const request = { doc_type: "EMPLOYMENT_CONTRACT", expires_at: "2026-12-23T00:00:00Z" };
  const party = { full_name: "Ama Example" };

  it("name the document in words, never the code", () => {
    const link = mail.signingLinkEmail({ party, request, url: "https://x.example/sign/t", tenantName: "Example", language: "en" });
    expect(link.subject).not.toContain("EMPLOYMENT_CONTRACT");
    expect(link.text).not.toContain("EMPLOYMENT_CONTRACT");
  });

  it("carry no dash in what the person reads", () => {
    const all = [
      mail.signingLinkEmail({ party, request, url: "u", tenantName: "Example", language: "fr" }),
      mail.signingLinkEmail({ party, request, url: "u", tenantName: "Example", language: "en" }),
      mail.otpEmail({ party, request, code: "123456", tenantName: "Example", language: "fr" }),
      mail.otpEmail({ party, request, code: "123456", tenantName: "Example", language: "en" }),
      mail.reminderEmail({ party, request, url: "u", tenantName: "Example", language: "fr", nudge: 1 }),
      mail.reminderEmail({ party, request, url: "u", tenantName: "Example", language: "en", nudge: 1 }),
    ];
    for (const m of all) expect(`${m.subject}\n${m.text}`).not.toMatch(/—|--/);
  });
});
