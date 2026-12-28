"use strict";

/**
 * How the company writes to a client or a prospect (EML-01, EML-03).
 *
 * On 22/12/2026 a quotation left with "Hello" and a first name, and told the
 * client "they will contact you" about the company's own team. Every email a
 * client, a prospect or a supplier reads now opens with "Dear Sir or Madam," or
 * "Madame, Monsieur,", and the company speaks of itself as "we". A colleague, a
 * new hire or a candidate is a person we know: their emails keep the name.
 *
 * A new client email is added to CLIENT_MAILS below, so this file keeps saying
 * what the rule covers.
 */

jest.mock("../../src/services/mail-brand", () => ({
  mailBrand: jest.fn(async () => ({ name: "Acme", primary: "#0a7d55", onPrimary: "#ffffff", logo: null })),
  PRODUCT: { name: "Praxis LS" },
}));
jest.mock("../../src/services/email.service", () => ({ send: jest.fn() }));

const { formalGreeting, greetingTo, opensWithGreeting } = require("../../src/shared/text/greeting");
const { systemMailText } = require("../../src/services/mail-layout");
const quotation = require("../../src/modules/commercial/quotation/quotation.mail");
const application = require("../../src/modules/master/client_application/client_application.mail");
const compliance = require("../../src/modules/vault/compliance_flag/compliance_request.mail");
const signing = require("../../src/modules/vault/signature_request/signature_request.mail");
const enquiry = require("../../src/modules/sales/public_intake/enquiry-mail.service");
const registry = require("../../src/services/documents/templates/registry");

const PERSON = "Test Contact";
const party = { full_name: PERSON, party_kind: "COUNTERPARTY", email: "contact@client.test" };
const request = { doc_type: "QUOTATION", expires_at: "2027-01-21" };
// The client's own record was asked to sign: a company's name, and nobody's.
const company = { ...party, full_name: "Client Trading", source_ref: "client_master:1" };
const signingWith = (language) => ({ party: company, request, url: "https://acme.test/sign/t", code: "123456", tenantName: "Acme", language, nudge: 1 });
const DOCUMENTS = ["EXTRA_CHARGES", "EXTRA_CHARGE_SIMULATION", "DELIVERY_NOTE", "TRANSIT_ORDER", "FINAL_INVOICE", "DEPOSIT_INVOICE", "PROFORMA_ADVANCE", "QUOTATION", "PRO_FORMA", "CREDIT_NOTE", "PAYMENT_RECEIPT", "PURCHASE_ORDER", "DUNNING_LETTER"];

/** Every email a client, a prospect or a supplier reads: what it says, in a language. */
const CLIENT_MAILS = {
  "the quotation": (l) => systemMailText(quotation.covering({ url: "https://acme.test/q", number: "QUO-1", total: 1000, currency: "XAF", language: l })),
  "the request received": (l) => systemMailText(quotation.acknowledged({ reference: "SQ-1", company: "Acme", language: l })),
  "the quotation accepted": (l) => systemMailText(quotation.accepted({ number: "QUO-1", total: 1000, currency: "XAF", signedBy: "A signer", language: l })),
  "the account opened": (l) => application.applicantMail(null, l, { heading: "H", lead: [application.say("approvedLead", l, { company: "Client SARL", supplier: "Acme" }), application.say("approvedNoPortal", l)] }).text,
  "the account opening form": (l) => application.shareEmail({ supplier: "Acme", url: "https://acme.test/open", language: l }).text,
  "the papers asked for": (l) => compliance.requestEmail({ partyName: "Client SARL", documents: ["RCCM"], language: l }).text,
  "the papers chased": (l) => compliance.chaseEmail({ subject: "S", documents: ["RCCM"], language: l }).text,
  "a paper sent back": (l) => compliance.sendBackEmail({ subject: "S", filename: "a.pdf", reason: "Too dark.", language: l }).text,
  "a signature asked for": (l) => signing.signingLinkEmail(signingWith(l)).text,
  "a signature reminder": (l) => signing.reminderEmail(signingWith(l)).text,
  "a signature code": (l) => signing.otpEmail(signingWith(l)).text,
  ...Object.fromEntries(DOCUMENTS.map((docType) => [
    `the ${docType} by email`, (l) => registry.emailCopy(docType, { number: "N-1" }, { language: l, entity: { legal_name: "Acme" } }).body,
  ])),
};

describe.each(Object.entries(CLIENT_MAILS))("%s", (_name, say) => {
  test.each(["en", "fr"])("greets formally, once, and says we (%s)", (language) => {
    const words = say(language);
    expect(words.split(formalGreeting(language))).toHaveLength(2);
    expect(words).not.toMatch(/\b(?:Hello|Hi|Bonjour)\b/);
    expect(words).not.toContain(PERSON);
    expect(words).not.toMatch(language === "fr" ? /\b(?:elle|ils|leur équipe)\s+(?:vous|l'|contact|étudi)/i : /\bthey (?:will|are|have|can|contact)\b|\btheir (?:team|client portal)\b/i);
    expect(words).not.toMatch(/[\u2013\u2014]|--/);
  });
});

test("the website's acknowledgement does not call the visitor by the name typed in the form", () => {
  for (const language of ["en", "fr"]) {
    const { text, html } = enquiry.composeAck({ row: { name: PERSON, public_ref: "MSG-1" }, tenantName: "Acme", language });
    expect(text.split(`\n${formalGreeting(language)}\n`)).toHaveLength(2);
    expect(text + html).not.toContain(PERSON);
  }
});

describe("whoever signs for the client", () => {
  const greeted = (language, { theirs = null, ...signer }) => [signing.signingLinkEmail, signing.reminderEmail, signing.otpEmail]
    .map((build) => build({ ...signingWith(language), theirs, party: { ...party, ...signer } }).text);

  test("is greeted by their first name, in the three emails", () => {
    for (const text of greeted("en", { full_name: "NDI Peter", source_ref: "client_contact:1" })) expect(text).toContain("Dear Peter,");
    for (const text of greeted("fr", { full_name: "Peter Ndi", source_ref: null })) expect(text).toContain("Bonjour Peter,");
    // A person whose name merely looks like one of the words, at a client with another name.
    for (const text of greeted("en", { full_name: "Globalia Transitou", source_ref: null, theirs: ["Example Products"] })) expect(text).toContain("Dear Globalia,");
  });

  test.each([
    ["the client's own record", { full_name: "Client Trading", source_ref: "client_master:1" }],
    ["the supplier's own record", { full_name: "Client Trading", source_ref: "supplier_master:1" }],
    ["a company typed as the signatory", { full_name: "Example Client SARL", source_ref: null }],
    ["a company kept as a contact", { full_name: "Example Client S.A.", source_ref: "client_contact:1" }],
    ["a business word", { full_name: "ABC Services", source_ref: null }],
    ["a business word in second place", { full_name: "Example Trading", source_ref: null }],
    ["another one", { full_name: "Example Express", source_ref: null }],
    ["a business word in French, joined", { full_name: "Example Import-Export", source_ref: null }],
    ["the client's own name on the paper", { full_name: "Éxample Prodúcts", source_ref: null, theirs: [null, "EXAMPLE PRODUCTS SARL"] }],
  ])("stays formal for %s", (_who, signer) => {
    for (const text of greeted("en", signer)) {
      expect(text).toContain("Dear Sir or Madam,");
      expect(text).not.toMatch(/Dear (?!Sir or Madam)/);
    }
  });
});

describe("a person we know keeps their name", () => {
  test.each([
    ["a new hire signing a contract", { party_kind: "COUNTERPARTY" }, "EMPLOYMENT_CONTRACT"],
    ["a colleague signing for the company", { party_kind: "ISSUER" }, "QUOTATION"],
    ["a witness", { party_kind: "WITNESS" }, "QUOTATION"],
  ])("%s", (_who, kind, docType) => {
    for (const build of [signing.signingLinkEmail, signing.reminderEmail, signing.otpEmail]) {
      const mail = build({ ...signingWith("en"), party: { ...party, ...kind }, request: { ...request, doc_type: docType } });
      expect(mail.text).toContain(`Hello ${PERSON},`);
      expect(mail.text).not.toContain("Dear Sir or Madam");
    }
  });

  test("and so does the payslip", () => {
    const { body } = registry.EMAIL_COPY.PAYSLIP;
    expect(registry.fillCopy(body.fr, { party_name: PERSON })).toMatch(new RegExp(`^Bonjour ${PERSON},`));
    expect(registry.fillCopy(body.en, { party_name: PERSON })).toMatch(new RegExp(`^Hello ${PERSON},`));
  });
});

describe("the greeting itself", () => {
  test("three languages, and English for any other", () => {
    expect(formalGreeting("FR")).toBe("Madame, Monsieur,");
    expect(formalGreeting("fr-CM")).toBe("Madame, Monsieur,");
    expect(formalGreeting("de")).toBe("Sehr geehrte Damen und Herren,");
    for (const other of ["en", "EN-GB", "es", "", null, undefined]) expect(formalGreeting(other)).toBe("Dear Sir or Madam,");
  });

  test("a client we know by name is greeted by their first name (POR-06)", () => {
    expect(["en", "fr", "de", "es"].map((l) => greetingTo(l, "Peter Ndi"))).toEqual(["Dear Peter,", "Bonjour Peter,", "Guten Tag Peter,", "Dear Peter,"]);
    for (const [typed, name] of [["NGO Marie Claire", "Marie"], ["Mr Peter Ndi", "Peter"], ["M. Éric Nana", "Éric"], ["jean-pierre fotso", "Jean-pierre"]]) {
      expect(greetingTo("en", typed)).toBe(`Dear ${name},`);
    }
  });

  test("and formally when the first name cannot be told", () => {
    for (const unsure of ["NDI PETER", "J. Ndi", "J Ndi", "info@client.test", "Client 42", "Mr", "", null, undefined]) {
      expect(greetingTo("en", unsure)).toBe(formalGreeting("en"));
    }
  });

  test("an applicant is greeted by the name they signed with", () => {
    expect(application.applicantMail(null, "fr", { name: "Marie Ngo", heading: "H", lead: ["L"] }).text).toContain("Bonjour Marie,");
  });

  test("what somebody typed is not greeted twice", () => {
    for (const greets of ["Dear Ms Test,", "bonjour,", "Madame, Monsieur,", "Chère Madame,", "Good morning,\nthe rate holds."]) expect(opensWithGreeting(greets)).toBe(true);
    for (const plain of ["Highlights of our offer below.", "Please find our offer.", "", null]) expect(opensWithGreeting(plain)).toBe(false);
  });
});
