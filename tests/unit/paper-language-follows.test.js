"use strict";
/**
 * What carries a paper speaks its language (LAN-02; owner decision D7), and so
 * does every place that used to choose one for itself (LAN-01).
 *
 * Each case is asked twice: a company allowed one language, and a company
 * allowed both, which must answer exactly what it answered before.
 */
const mockSent = jest.fn(async () => ({ messageId: "m1" }));
jest.mock("../../src/services/email.service", () => ({ send: (...a) => mockSent(...a) }));
jest.mock("../../src/services/mail-brand", () => ({
  PRODUCT: { name: "Praxis LS" }, mailBrand: jest.fn(async () => ({ name: "Workspace", primary: null, onPrimary: null, logo: null })),
}));

const requests = require("../../src/modules/vault/signature_request/signature_request.service");
const requestMail = require("../../src/modules/vault/signature_request/signature_request.mail");
const requestRepo = require("../../src/modules/vault/signature_request/signature_request.repo");
const page = require("../../src/modules/vault/signature_public/signature_public.service");
const certificate = require("../../src/services/signatures/certificate");
const sigRepo = require("../../src/modules/vault/document_signature/document_signature.repo");
const templates = require("../../src/modules/documents/template/template.service");
const presets = require("../../src/services/signatures/presets");
const tokens = require("../../src/services/signatures/tokens");
const otp = require("../../src/services/signatures/otp");

/** Statements answered by what they mention; the console's choice first. */
const db = (rules = {}, answers = []) => ({
  query: jest.fn(async (text) => {
    const sql = String(text);
    if (/paper_language/.test(sql)) return { rows: Object.entries(rules).map(([family, languages]) => ({ family, languages })) };
    const hit = answers.find(([re]) => re.test(sql));
    return { rows: hit ? hit[1] : [] };
  }),
});
const ENGLISH = { OFFICIAL: ["en"], STAFF: ["en"], BUSINESS: ["en"], INTERNAL: ["en"] };
const FRENCH = { BUSINESS: ["fr"], STAFF: ["fr"] };

beforeEach(() => mockSent.mockClear());
afterEach(() => jest.restoreAllMocks());

describe("the signing request", () => {
  const ORDER = { doc_type: "TRANSIT_ORDER", entity_ref: "transit_order:t1" };
  const CONTRACT = { doc_type: "EMPLOYMENT_CONTRACT", entity_ref: "employment_contract:c1" };

  test("the one language, or null for each signer's own", async () => {
    expect(await requestMail.fixedLanguage(db(ENGLISH), ORDER)).toBe("en");
    expect(await requestMail.fixedLanguage(db(FRENCH), ORDER)).toBe("fr");
    expect(await requestMail.fixedLanguage(db(), ORDER)).toBeNull();
  });

  test("a contract written in French is still asked for in French; the company's default does not stand in for one", async () => {
    const inFrench = [[/FROM hr_contract/, [{ number: "C-1", language: "fr", written: "fr", company: "A" }]]];
    const unsaid = [[/FROM hr_contract/, [{ number: "C-1", language: "fr", written: null, company: "A" }]]];
    expect(await requestMail.fixedLanguage(db(ENGLISH, inFrench), CONTRACT)).toBe("fr");
    expect(await requestMail.fixedLanguage(db(ENGLISH, unsaid), CONTRACT)).toBe("en");
  });

  test("an account opening keeps the language it was filled in", async () => {
    const asked = { doc_type: "ACCOUNT_OPENING", entity_ref: "account_opening:a1" };
    expect(await requestMail.fixedLanguage(db(ENGLISH, [[/FROM client_application/, [{ language: "fr" }]]]), asked)).toBe("fr");
    expect(await requestMail.fixedLanguage(db(ENGLISH), asked)).toBe("en");
  });

  test.each([[ENGLISH, "en", "en"], [{}, "fr", "fr"]])("the invitation goes out in the paper's language (%j)", async (rules, expected, partyGets) => {
    const party = { party_id: "p1", sequence_no: 1, status: "PENDING", party_kind: "COUNTERPARTY", email: "a@b.test", language: "fr" };
    jest.spyOn(requestRepo, "getRequest").mockResolvedValue({ request_id: "r1", status: "SENT", ...ORDER });
    jest.spyOn(requestRepo, "listParties").mockResolvedValue([party]);
    jest.spyOn(requestRepo, "updateParty").mockResolvedValue({ ...party, status: "SENT" });
    jest.spyOn(tokens, "mintSignToken").mockReturnValue({ token: "t", hmac: "h" });
    const sendEmail = jest.fn();
    await requests.dispatch(db(rules), { id: "r1", actor: {}, sendEmail });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ language: expected, party: expect.objectContaining({ language: partyGets }) }));
  });

  test("so do its reminders", async () => {
    const row = { party_id: "p1", ...ORDER, language: "fr" };
    jest.spyOn(requestRepo, "partiesDueReminder").mockResolvedValueOnce([row]).mockResolvedValue([]);
    expect(await requests.dueReminders(db(ENGLISH))).toEqual([{ ...row, language: "en" }]);
    requestRepo.partiesDueReminder.mockResolvedValueOnce([row]).mockResolvedValue([]);
    expect(await requests.dueReminders(db())).toEqual([row]);
  });

  test("the certificate follows the family of certificates, not the language signed in", async () => {
    jest.spyOn(requestRepo, "lockRequest").mockResolvedValue();
    jest.spyOn(requestRepo, "getRequest").mockResolvedValue({ request_id: "r1", status: "COMPLETED", ...ORDER });
    jest.spyOn(requestRepo, "listParties").mockResolvedValue([]);
    jest.spyOn(requestRepo, "otpsForRequest").mockResolvedValue([]);
    jest.spyOn(requestRepo, "ledgerForRequest").mockResolvedValue([]);
    jest.spyOn(requestRepo, "updateRequest").mockResolvedValue({});
    jest.spyOn(sigRepo, "listByRef").mockResolvedValue([]);
    jest.spyOn(templates, "renderPdfFromData").mockResolvedValue({ doc_id: "d1", content_hash: "h" });
    const built = jest.spyOn(certificate, "build").mockResolvedValue({});
    await requests.generateCertificate(db(ENGLISH), { id: "r1", language: "fr" });
    await requests.generateCertificate(db(), { id: "r1", language: "fr" });
    expect(built.mock.calls.map(([, o]) => o.language)).toEqual(["en", "fr"]);
  });
});

describe("the page where it is signed", () => {
  const TOKEN = "t".repeat(40);
  const party = { party_id: "p1", request_id: "r1", status: "VIEWED", full_name: "Ama Example", email: "ama@example.test", language: "fr", allowed_presets: ["DRAWN"] };
  beforeEach(() => {
    jest.spyOn(tokens, "signTokenCandidates").mockReturnValue(["x"]);
    jest.spyOn(requestRepo, "getPartyByTokenHmac").mockResolvedValue(party);
    jest.spyOn(requestRepo, "getRequest").mockResolvedValue({ request_id: "r1", status: "SENT", doc_type: "TRANSIT_ORDER", entity_ref: "transit_order:t1", content_hash: "h", allowed_presets: ["DRAWN"] });
    jest.spyOn(requestRepo, "listParties").mockResolvedValue([party]);
    jest.spyOn(requestRepo, "latestOtp").mockResolvedValue(null);
    jest.spyOn(presets, "resolveMenu").mockResolvedValue({ cards: [], blocked: [], default: null });
    jest.spyOn(presets, "reasons").mockResolvedValue([{ reason_code: "R", label_en: "Wrong amount", label_fr: "Montant faux" }]);
  });

  test("one language: that one, whatever the link or the signer asks, and no choice offered", async () => {
    const out = await page.resolve(db(ENGLISH), { token: TOKEN, lang: "fr" });
    expect(out).toMatchObject({ language: "en", language_fixed: true, decline_reasons: [{ label: "Wrong amount" }] });
  });

  test("both: the signer's, until they choose", async () => {
    expect(await page.resolve(db(), { token: TOKEN })).toMatchObject({ language: "fr", language_fixed: false });
    expect(await page.resolve(db(), { token: TOKEN, lang: "en" })).toMatchObject({ language: "en", language_fixed: false });
  });

  test("the code email is in it too", async () => {
    jest.spyOn(otp, "issue").mockResolvedValue({ code: "123456", otp: { otp_id: "o1", sent_to: "ama@example.test" }, resent: false });
    await page.sendOtp(db(ENGLISH), { token: TOKEN, lang: "fr", fullName: "Ama Example" });
    await page.sendOtp(db(), { token: TOKEN, lang: "fr", fullName: "Ama Example" });
    const texts = mockSent.mock.calls.map(([, m]) => m.text);
    expect(texts).toHaveLength(2);
    expect(texts[0]).not.toMatch(/Bonjour|votre/i);
    expect(texts[1]).toMatch(/votre|vous/i);
  });
});

describe("a record that stores its language", () => {
  const quotations = require("../../src/modules/commercial/quotation/quotation.service");
  const quotationRepo = require("../../src/modules/commercial/quotation/quotation.repo");
  const contracts = require("../../src/modules/hr/hr_contract/hr_contract.service");
  const contractRepo = require("../../src/modules/hr/hr_contract/hr_contract.repo");
  const employees = require("../../src/modules/master/employees/employees.service");

  test("a quotation is not moved to a language its papers may not be in, and may be moved back", async () => {
    jest.spyOn(quotationRepo, "get").mockResolvedValue({ quotation_id: "q1", status: "DRAFT", language: "EN" });
    await expect(quotations.updateDraft(db(ENGLISH), { id: "q1", patch: { language: "FR" } })).rejects.toMatchObject({ code: "LANGUAGE_NOT_ALLOWED" });
    // One drafted in French before the rule can still be moved to English.
    quotationRepo.get.mockResolvedValue({ quotation_id: "q1", status: "DRAFT", language: "FR" });
    await expect(quotations.updateDraft(db(ENGLISH), { id: "q1", patch: { language: "EN" } })).resolves.toMatchObject({ quotation_id: "q1" });
  });

  test.each([[{ STAFF: ["fr"] }, "fr"], [{ STAFF: ["en"] }, "en"], [{}, "en"]])("a new contract (%j)", async (rules, language) => {
    jest.spyOn(employees, "assertCanHaveContract").mockResolvedValue();
    jest.spyOn(contractRepo, "create").mockImplementation(async (_c, row) => ({ hr_contract_id: "new", ...row }));
    jest.spyOn(contractRepo, "entityFacts").mockResolvedValue({ default_language: "en" });
    jest.spyOn(contractRepo, "employeeFacts").mockResolvedValue({ entity_id: "ent1" });
    jest.spyOn(contractRepo, "hasAny").mockResolvedValue(true);
    const out = await contracts.create(db(rules), { data: { employee_id: "e1", kind: "EMPLOYMENT" }, actor: { user_id: "u1" } });
    expect(out.language).toBe(language);
  });

  test("a draft contract is not moved to the other one", async () => {
    jest.spyOn(contractRepo, "findById").mockResolvedValue({ hr_contract_id: "c1", status: "DRAFT", kind: "EMPLOYMENT", language: "en" });
    await expect(contracts.update(db(ENGLISH), { id: "c1", patch: { language: "fr" }, actor: { user_id: "u1" } })).rejects.toMatchObject({ code: "LANGUAGE_NOT_ALLOWED" });
  });
});

describe("emails and copies that choose for themselves", () => {
  test.each([[{ STAFF: ["fr"] }, "fr"], [{}, "en"]])("the payslip's email (%j)", async (rules, language) => {
    const mail = require("../../src/modules/hr/payroll/payslip.mail");
    const c = db(rules, [[/SELECT pri\.payroll_run_item_id/, [{ payroll_run_item_id: "i1", entity_id: "e1", period_code: "2026-07", full_name: "A B", email: "a@b.test", default_language: "fr" }]]]);
    await mail.deliverRun(c, { runId: "r1" }, {
      templateSvc: { generate: async () => ({ doc_id: "d1" }), loadRecord: async () => ({ data: { reader_language: "en" } }) },
      vault: { fetchBytes: async () => ({ buffer: Buffer.from("%PDF") }) },
      email: { send: mockSent },
    });
    expect(mockSent.mock.calls[0][1].language).toBe(language);
  });

  test.each([[ENGLISH, "en"], [{}, "fr"]])("a certified copy of a conversation (%j)", async (rules, language) => {
    const copies = require("../../src/modules/mail/certified_copy/certified_copy.service");
    const repo = require("../../src/modules/mail/certified_copy/certified_copy.repo");
    jest.spyOn(repo, "featureOn").mockResolvedValue(true);
    jest.spyOn(repo, "emailIds").mockResolvedValue(["m1"]);
    jest.spyOn(repo, "issuer").mockResolvedValue({ name: "A B" });
    const insert = jest.spyOn(repo, "insert").mockImplementation(async (_c, row) => ({ status: "PREPARING", issued_at: new Date(), ...row }));
    await copies.request(db(rules), { thread: { email_thread_id: "th", subject: "S" }, messageIds: ["m1"], language: "fr", actor: { user_id: "u1" } });
    expect(insert.mock.calls[0][1].language).toBe(language);
  });

  test.each([[ENGLISH, "en"], [{}, "fr"]])("what we ask a client for (%j)", async (rules, language) => {
    const { documentRequest } = require("../../src/modules/sales/lead/lead.documents");
    const leads = require("../../src/modules/sales/lead/lead.repo");
    jest.spyOn(leads, "get").mockResolvedValue({ lead_id: "l1", company_name: "A company", preferred_language: "en" });
    const out = await documentRequest(db(rules), { leadId: "l1", language: "fr" });
    expect(out.language).toBe(language);
  });

  test.each([[{ STAFF: ["en"] }, "en"], [{}, "fr"]])("what we write to a candidate (%j)", async (rules, language) => {
    const candidates = require("../../src/modules/hr/candidate/candidate.service");
    const repo = require("../../src/modules/hr/candidate/candidate.repo");
    jest.spyOn(repo, "get").mockResolvedValue({ applicant_id: "a1", full_name: "A B", email: "a@b.test" });
    jest.spyOn(repo, "listTemplates").mockResolvedValue([]);
    jest.spyOn(repo, "companyName").mockResolvedValue("A company");
    const out = await candidates.renderTemplate(db(rules), { id: "a1", key: "rejection", language: "fr", actor: {}, timeZone: "UTC" });
    expect(out.language).toBe(language);
  });
});

describe("the account opening form", () => {
  const service = require("../../src/modules/master/client_application/client_application.service");
  const FORM = { entity_id: "e1", entity_name: "A company", entity_country: "CM", entity_language: "fr", is_enabled: true, entity_active: true, link_token: "x".repeat(32) };
  const config = (rules) => service.configForEntity(db(rules, [[/FROM corporate_entity/, [FORM]]]), "e1");

  test("one language: the form opens in it and offers no other", async () => {
    const out = await config({ BUSINESS: ["en"] });
    expect(out.languages).toEqual(["en"]);
    expect(out.company.default_language).toBe("en");
  });
  test("both: English, French and German, on the company's own, as before", async () => {
    const out = await config({});
    expect(out.languages).toEqual(["en", "fr", "de"]);
    expect(out.company.default_language).toBe("fr");
  });
});

/** The bank reconciliation, the cash count and the printed reports: their modules
 *  work the figures out, and `renderPdfFromData` prints them. Nobody picks a language there. */
describe("a paper printed from figures its own module worked out", () => {
  const pdf = require("../../src/services/pdf.service");
  const printed = async (rules, docType) => {
    const store = jest.spyOn(pdf, "renderAndStore").mockResolvedValue({ doc_id: "d1" });
    await templates.renderPdfFromData(db(rules), { docType, data: { number: "R-1", currency: "XAF" }, actor: {} });
    return store.mock.calls[0][1].html;
  };
  test.each([
    ["BANK_RECONCILIATION", "INTERNAL", "Balance per Our Ledger", "Solde selon notre comptabilité"],
    ["CASH_COUNT_SHEET", "INTERNAL", "Cash Count", "Comptage de caisse"],
    ["income_statement", "OFFICIAL", "Income Statement", "Compte de résultat"],
  ])("%s is in the one language its family is allowed", async (docType, family, en, fr) => {
    const has = (html) => [en, fr].map((words) => html.toLowerCase().includes(words.toLowerCase()));
    expect(has(await printed({ [family]: ["en"] }, docType))).toEqual([true, false]);
    jest.restoreAllMocks();
    expect(has(await printed({ [family]: ["fr"] }, docType))).toEqual([false, true]);
  });
});
