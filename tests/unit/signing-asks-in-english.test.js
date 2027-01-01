"use strict";
/**
 * Nobody chose a language: whoever is asked to sign is written to in English
 * (owner, 31/12/2026). A transit order and a delivery note reached an English
 * client in French, because every step fell back to French on its own.
 *
 * One rule, `languageFor`, asked by every step: what the company allows for the
 * paper, the paper's own language, the contact's, the client's, then English.
 */
const mockSent = jest.fn(async () => ({ messageId: "m1" }));
jest.mock("../../src/services/email.service", () => ({ send: (...a) => mockSent(...a) }));
jest.mock("../../src/services/mail-brand", () => ({
  PRODUCT: { name: "Praxis LS" }, mailBrand: jest.fn(async () => ({ name: "Workspace", primary: null, onPrimary: null, logo: null })),
}));
jest.mock("../../src/services/tenant/registry.service", () => ({ withTenantConnection: jest.fn((_m, _e, fn) => fn(global.mockClient)) }));

const { languageFor } = require("../../src/modules/vault/signature_request/signature_request.language");
const requests = require("../../src/modules/vault/signature_request/signature_request.service");
const candidates = require("../../src/modules/vault/signature_request/signature_request.candidates");
const requestMail = require("../../src/modules/vault/signature_request/signature_request.mail");
const requestRepo = require("../../src/modules/vault/signature_request/signature_request.repo");
const signatures = require("../../src/modules/vault/document_signature/document_signature.service");
const signedPaper = require("../../src/modules/vault/document_signature/signed_paper.service");
const signedRepo = require("../../src/modules/vault/document_signature/signed_paper.repo");
const sigRepo = require("../../src/modules/vault/document_signature/document_signature.repo");
const signatories = require("../../src/modules/master/party_signatory/party_signatory.service");
const page = require("../../src/modules/vault/signature_public/signature_public.service");
const templates = require("../../src/modules/documents/template/template.service");
const certificate = require("../../src/services/signatures/certificate");
const presets = require("../../src/services/signatures/presets");
const tokens = require("../../src/services/signatures/tokens");
const otp = require("../../src/services/signatures/otp");

const UUID = "00000000-0000-4000-8000-000000000001";
const ORDER = { docType: "TRANSIT_ORDER", entityRef: `transit_order:${UUID}` };
const CONTACT = `client_contact:${UUID}`;

/** A company whose own language is French, whose client and contacts say what is given. */
const db = ({ allows = {}, client = null, contact = null, paper = null, answers = [] } = {}) => ({
  query: jest.fn(async (text) => {
    const sql = String(text);
    if (/paper_language/.test(sql)) return { rows: Object.entries(allows).map(([family, languages]) => ({ family, languages })) };
    const hit = answers.find(([re]) => re.test(sql));
    if (hit) return { rows: hit[1] };
    if (/default_language/.test(sql) && !/hr_contract/.test(sql)) return { rows: [{ default_language: "fr" }] };
    if (/AS party_language/.test(sql)) return { rows: [{ party_id: UUID, party_name: "A client", party_email: "ama@client.test", party_language: client }] };
    if (/FROM client_contact/.test(sql)) return { rows: [{ contact_id: UUID, name: "Ama Example", email: "ama@client.test", language: contact, is_primary: true }] };
    if (/AS written/.test(sql)) return { rows: [{ number: "TRO-1", language: paper, written: paper, company: "A company" }] };
    return { rows: [] };
  }),
});

beforeEach(() => mockSent.mockClear());
afterEach(() => jest.restoreAllMocks());

describe("the one rule", () => {
  const party = { source_ref: CONTACT };
  test("nobody chose: English, though the company itself works in French", async () => {
    expect(await languageFor(db(), { ...ORDER, party })).toBe("en");
    expect(await languageFor(db(), ORDER)).toBe("en");
  });
  test("the client's language, then the contact's before it", async () => {
    expect(await languageFor(db({ client: "fr" }), { ...ORDER, party })).toBe("fr");
    expect(await languageFor(db({ client: "fr", contact: "en" }), { ...ORDER, party })).toBe("en");
    expect(await languageFor(db({ client: "en" }), { ...ORDER, party: { ...party, language: "fr" } })).toBe("fr");
  });
  test("a paper written in a language is asked for in it, whoever signs", async () => {
    const quotation = { docType: "QUOTATION", entityRef: `quotation:${UUID}` };
    expect(await languageFor(db({ paper: "FR", contact: "en" }), { ...quotation, party })).toBe("fr");
  });
  test("one language allowed: that one, before everybody's", async () => {
    expect(await languageFor(db({ allows: { BUSINESS: ["fr"] }, client: "en", contact: "en" }), { ...ORDER, party })).toBe("fr");
  });
  test("an official paper keeps the language the company set for it", async () => {
    jest.spyOn(templates, "documentLanguage").mockResolvedValue("fr");
    expect(await languageFor(db({ client: "en" }), { docType: "balance_sheet", entityRef: "balance_sheet:2026" })).toBe("fr");
  });
  test("a language that is neither English nor French is nobody's choice", async () => {
    expect(await languageFor(db({ client: "de", contact: "es" }), { ...ORDER, party })).toBe("en");
  });
});

describe("every step asks it", () => {
  const TOKEN = "t".repeat(40);
  const request = { request_id: "r1", status: "SENT", doc_type: ORDER.docType, entity_ref: ORDER.entityRef, content_hash: "h", allowed_presets: ["DRAWN"] };
  // As a request made before this rule holds it: no language at all.
  const party = { party_id: "p1", request_id: "r1", sequence_no: 1, status: "PENDING", party_kind: "COUNTERPARTY", source: "ON_FILE", source_ref: CONTACT, full_name: "Ama Example", email: "ama@client.test", language: null, allowed_presets: ["DRAWN"] };
  const opened = { ...party, status: "VIEWED" };

  beforeEach(() => {
    jest.spyOn(tokens, "signTokenCandidates").mockReturnValue(["x"]);
    jest.spyOn(tokens, "mintSignToken").mockReturnValue({ token: "t", hmac: "h" });
    jest.spyOn(requestRepo, "getPartyByTokenHmac").mockResolvedValue(opened);
    jest.spyOn(requestRepo, "getRequest").mockResolvedValue(request);
    jest.spyOn(requestRepo, "listParties").mockResolvedValue([party]);
    jest.spyOn(requestRepo, "updateParty").mockResolvedValue({ ...party, status: "SENT" });
    jest.spyOn(requestRepo, "latestOtp").mockResolvedValue(null);
    jest.spyOn(presets, "resolveMenu").mockResolvedValue({ cards: [{ preset_code: "DRAWN", visual_mark: "DRAWN", assurance_level: "AES_OTP" }], blocked: [], default: "DRAWN" });
    jest.spyOn(presets, "reasons").mockResolvedValue([{ reason_code: "R", label_en: "Wrong amount", label_fr: "Montant faux" }]);
  });

  test("the request is made with it", async () => {
    jest.spyOn(signatures, "loadDoc").mockResolvedValue({ number: "TRO-1", lines: [] });
    jest.spyOn(signedPaper, "assertIssued").mockResolvedValue();
    jest.spyOn(signedPaper, "assertUnmoved").mockResolvedValue();
    // Who may sign it is another rule, with its own tests (signatories.test.js).
    jest.spyOn(signatories, "ensure").mockResolvedValue(true);
    jest.spyOn(requestRepo, "insertRequest").mockResolvedValue(request);
    const insert = jest.spyOn(requestRepo, "insertParty").mockResolvedValue(party);
    const c = db({ answers: [[/FROM app_user/, [{ user_id: UUID }]]] });
    await requests.create(c, {
      ...ORDER, actor: { user_id: UUID },
      parties: [{ party_kind: "COUNTERPARTY", source: "ON_FILE", source_ref: CONTACT, full_name: "Ama Example", email: "ama@client.test" }],
    });
    expect(insert.mock.calls[0][1].language).toBe("en");
  });

  test("the link", async () => {
    const sendEmail = jest.fn();
    await requests.dispatch(db(), { id: "r1", sendEmail });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ language: "en", party: expect.objectContaining({ language: "en" }) }));
  });

  test("the page, and the paper it opens", async () => {
    expect(await page.resolve(db(), { token: TOKEN })).toMatchObject({ language: "en", language_fixed: false, decline_reasons: [{ label: "Wrong amount" }] });
    expect((await page.resolveToken(db(), TOKEN)).party.language).toBe("en");
    expect(await page.resolve(db({ client: "fr" }), { token: TOKEN })).toMatchObject({ language: "fr" });
  });

  test("the code", async () => {
    jest.spyOn(otp, "issue").mockResolvedValue({ code: "123456", otp: { otp_id: "o1", sent_to: "ama@client.test" }, resent: false });
    await page.sendOtp(db(), { token: TOKEN, fullName: "Ama Example" });
    expect(mockSent.mock.calls[0][1].text).toMatch(/This code signs/);
  });

  test("declining", async () => {
    const declined = jest.spyOn(requestRepo, "settleParty").mockResolvedValue({ ...party, status: "DECLINED" });
    jest.spyOn(requestRepo, "transitionRequest").mockResolvedValue(request);
    jest.spyOn(otp, "verify").mockResolvedValue({ otp_id: "o1" });
    const out = await page.declineSigning(db(), { token: TOKEN, reasonCode: "R", fullName: "Ama Example", code: "123456", lang: null });
    expect(out.reason).toBe("Wrong amount");
    expect(declined).toHaveBeenCalledTimes(1);
  });

  test("the reminder", async () => {
    const row = { ...party, status: "SENT", req_id: "r1", doc_type: ORDER.docType, entity_ref: ORDER.entityRef };
    jest.spyOn(requestRepo, "partiesDueReminder").mockResolvedValueOnce([row]).mockResolvedValue([]);
    jest.spyOn(requests, "expireOverdue");
    jest.spyOn(requestRepo, "getParty").mockResolvedValue({ ...party, status: "SENT" });
    global.mockClient = db();
    await require("../../src/jobs/handlers/signature-reminder")({ data: { tenantMeta: { slug: "a", name: "A" } } });
    expect(mockSent.mock.calls[0][1].text).toMatch(/We are still waiting for your signature/);
  });

  test("the certificate: what the signer read, whoever presses the button", async () => {
    jest.spyOn(requestRepo, "getRequest").mockResolvedValue({ ...request, status: "COMPLETED" });
    jest.spyOn(requestRepo, "otpsForRequest").mockResolvedValue([]);
    jest.spyOn(requestRepo, "ledgerForRequest").mockResolvedValue([]);
    jest.spyOn(requestRepo, "updateRequest").mockResolvedValue({});
    jest.spyOn(sigRepo, "listByRef").mockResolvedValue([]);
    jest.spyOn(templates, "renderPdfFromData").mockResolvedValue({ doc_id: "d1", content_hash: "h" });
    const built = jest.spyOn(certificate, "build").mockResolvedValue({});
    await requests.generateCertificate(db(), { id: "r1" });
    await requests.generateCertificate(db({ contact: "fr" }), { id: "r1" });
    expect(built.mock.calls.map(([, o]) => o.language)).toEqual(["en", "fr"]);
  });

  test("the signed file, kept for good, is in the language it was signed in", async () => {
    const asked = [];
    const sig = { signature_id: "s1", doc_type: ORDER.docType, party: "EXTERNAL", signed_at: new Date() };
    jest.spyOn(signedRepo, "signatures").mockResolvedValue([sig]);
    jest.spyOn(signedRepo, "signedBy").mockResolvedValue({ source_ref: CONTACT, language: null });
    asked.push(await signedPaper.languageOf(db(), { docType: ORDER.docType, recordId: UUID }));
    signedRepo.signedBy.mockResolvedValue({ source_ref: CONTACT, language: "fr" });
    asked.push(await signedPaper.languageOf(db(), { docType: ORDER.docType, recordId: UUID }));
    // Nobody outside signed it: the paper keeps the language the company set.
    signedRepo.signedBy.mockResolvedValue(null);
    signedRepo.signatures.mockResolvedValue([{ ...sig, party: "INTERNAL" }]);
    asked.push(await signedPaper.languageOf(db(), { docType: "CASH_REQUEST", recordId: UUID }));
    expect(asked).toEqual(["en", "fr", null]);
  });
});

describe("the window that asks", () => {
  test("the message is ready in English, and each person says the language they will be asked in", async () => {
    const out = await candidates.list(db(), { ...ORDER });
    expect(out.message.language).toBe("en");
    expect(out.message.text).toMatch(/^Please read and sign/);
    expect(out.counterparty.signatories[0].asked_in).toBe("en");
    // The other language is ready too, for a sender who picks somebody else.
    expect(out.message.texts.fr).toMatch(/^Merci de lire/);
    expect((await candidates.list(db({ contact: "fr" }), { ...ORDER })).message.language).toBe("fr");
  });
});

test("an email written without a language is in English", () => {
  const { text } = requestMail.signingLinkEmail({ party: { full_name: "Ama Example" }, request: { doc_type: ORDER.docType }, url: "https://x.test" });
  expect(text).toMatch(/We invite you to sign/);
});
