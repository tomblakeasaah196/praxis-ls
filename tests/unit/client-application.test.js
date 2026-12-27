"use strict";

/**
 * The Account Opening Form B2B (owner, 18/12/2026; migration 15620).
 *
 * Pins the rules a company applying through the link meets, the words it
 * signs, what its signature covers, and the sheet it gets back. The flow
 * against a real database (create, papers, code, signature, PENDING_REVIEW
 * client, send back, sign again, the chain's approval, ACTIVE) was run by hand
 * on a provisioned tenant when this shipped; these are the parts that must not
 * drift without a test saying so.
 */

process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "test-access-secret-0123456789";

const { clientApplication: shared } = require("@praxis/shared");
const rules = require("../../src/modules/master/client_application/client_application.rules");
const document = require("../../src/modules/master/client_application/client_application.document");
const service = require("../../src/modules/master/client_application/client_application.service");
const mail = require("../../src/modules/master/client_application/client_application.mail");
const canonical = require("../../src/services/signatures/canonical");
const accountOpening = require("../../src/services/documents/templates/account-opening");
const k = require("../../src/services/documents/templates/kit");
const { text } = require("../helpers/printed-paper");

/** A French client of the German company: the paper form's own case. */
function answers(overrides = {}) {
  return {
    language: "fr",
    company: {
      legal_name: "Acme Transports SAS", trade_name: "Acme", legal_form: "SAS", country_code: "FR",
      registered_address: { line1: "12 rue du Port", postal_code: "13002", city: "Marseille", country_code: "FR" },
      register: { number: "123 456 789 00012", authority: "RCS Marseille" }, tax: { number: "FR12345678901" },
      website: "www.acme.fr", phone: "+33 4 91 00 00 00", email: "contact@acme.fr",
      legal_representative: { first_name: "Claire", last_name: "Martin", role: "Présidente" },
    },
    billing: { same_as_registered: true },
    delivery: { same_as_registered: false, address: { line1: "Quai 4", postal_code: "13002", city: "Marseille", country_code: "FR" } },
    invoice_email: "factures@acme.fr",
    contacts: { accounting: { name: "Paul Petit", email: "paul@acme.fr", phone: "+33491000001" }, operations: { name: "Lina Roy", email: "lina@acme.fr" } },
    services: ["Fret maritime"],
    payment: { method: "TRANSFER", terms_days: 30, iban: "FR76 3000 6000 0112 3456 7890 189", bic: "BNPAFRPPXXX", bank_name: "BNP Paribas" },
    signatory: { full_name: "Claire Martin", role: "Présidente", email: "claire@acme.fr", is_legal_representative: true },
    place: "Marseille",
    consents: { accuracy: true, terms: true, privacy: true },
    ...overrides,
  };
}
// The standard form: what a company that changed nothing asks.
const parse = (a) => shared.answersFor({}).safeParse(a);
const issues = (r) => (r.success ? [] : r.error.issues.map((i) => i.path.join(".")));

describe("the answers", () => {
  test("a complete French application parses, and its numbers are filed without spaces", () => {
    const r = parse(answers());
    expect(r.success).toBe(true);
    const a = shared.normalizeAnswers(r.data);
    expect(a.company.register.number).toBe("12345678900012");
    expect(a.payment.iban).toBe("FR7630006000011234567890189");
  });

  test("the country decides the register: Germany asks for HRB and its court, France for SIREN/SIRET and RCS", () => {
    expect(shared.registerRules("DE").register.kind).toBe("HRB");
    expect(shared.registerRules("DE").register.authority.label.de).toBe("Registergericht");
    expect(shared.registerRules("FR").register.label.fr).toBe("N° SIREN / SIRET");
    expect(shared.registerRules("CM").register.kind).toBe("RCCM");
    expect(shared.registerRules("CM").tax[0].kind).toBe("NIU");
    expect(shared.registerRules("US").register.kind).toBe("COMPANY_REGISTRATION");
    expect(shared.registerRules("FR").tax[0].required).toBe(true);
    expect(shared.registerRules("US").tax[0].required).toBe(false);
  });

  test("a German company's numbers are checked against Germany's formats", () => {
    const de = answers({
      company: { ...answers().company, country_code: "DE", register: { number: "HRB 746268", authority: "Registergericht Mannheim" }, tax: { number: "DE123456789" } },
    });
    expect(parse(de).success).toBe(true);
    const bad = answers({ company: { ...answers().company, country_code: "DE", register: { number: "746268" }, tax: { number: "FR12345678901" } } });
    expect(issues(parse(bad))).toEqual(expect.arrayContaining(["company.register.number", "company.register.authority", "company.tax.number"]));
  });

  test("an IBAN with a mistyped digit is refused before Finance ever sees it", () => {
    expect(shared.ibanValid("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(shared.ibanValid("DE89 3704 0044 0532 0130 01")).toBe(false);
    expect(issues(parse(answers({ payment: { method: "TRANSFER", iban: "DE89370400440532013001" } })))).toContain("payment.iban");
  });

  test("a direct debit needs an IBAN, and Other needs to say what", () => {
    expect(issues(parse(answers({ payment: { method: "SEPA_DEBIT" } })))).toContain("payment.iban");
    expect(issues(parse(answers({ payment: { method: "OTHER" } })))).toContain("payment.method_other");
  });

  test("the payment term is a request with a ceiling, never more than the form allows", () => {
    expect(issues(parse(answers({ payment: { method: "TRANSFER", terms_days: shared.MAX_TERMS_DAYS + 1 } })))).toContain("payment.terms_days");
  });

  test("nothing is signed without the three ticks", () => {
    const r = parse(answers({ consents: { accuracy: true, terms: false, privacy: true } }));
    expect(issues(r)).toContain("consents.terms");
  });

  test("an unknown key is refused: the public form may send only what the schema names", () => {
    expect(shared.submit.safeParse({ answers: answers(), extra: 1 }).success).toBe(false);
  });
});

describe("the words the applicant signs", () => {
  test("an EU applicant signs the VAT clause, anyone else the sentence without it, in their language", () => {
    expect(rules.declarationFor({}, "FR", "de")).toMatch(/Unternehmer im Sinne des Umsatzsteuerrechts/);
    expect(rules.declarationFor({}, "CM", "de")).not.toMatch(/Umsatzsteuerrechts/);
    expect(rules.declarationFor({}, "FR", "fr")).toMatch(/assujetti professionnel/);
    expect(rules.declarationFor({}, "US", "en")).toBe(shared.DEFAULT_DECLARATION_OTHER.en);
  });

  test("a company's own wording wins, and a language it left empty falls back to the shipped one", () => {
    const form = { declaration_eu: { en: "Our own words.", fr: "  " } };
    expect(rules.declarationFor(form, "DE", "en")).toBe("Our own words.");
    expect(rules.declarationFor(form, "DE", "fr")).toBe(shared.DEFAULT_DECLARATION_EU.fr);
  });

  test("the payment line opens a conversation and commits to nothing", () => {
    for (const lang of shared.LANGUAGES) {
      const line = rules.paymentNoteFor({}, lang);
      expect(line.length).toBeGreaterThan(40);
    }
    expect(shared.DEFAULT_PAYMENT_NOTE.en).toMatch(/after our credit review/);
    expect(shared.DEFAULT_PAYMENT_NOTE.en).toMatch(/confirmed in writing/);
    expect(shared.DEFAULT_PAYMENT_NOTE.en).not.toMatch(/prefinanc|credit line|guarantee/i);
  });

  test("direct debit is offered only by a company with a SEPA creditor ID", () => {
    expect(rules.methodsFor({})).toEqual(["TRANSFER", "PREPAYMENT", "OTHER"]);
    expect(rules.methodsFor({ sepa_creditor_id: "DE98ZZZ09999999999" })).toContain("SEPA_DEBIT");
  });

  test("the SEPA mandate signed with the form names the creditor and its ID, in each language", () => {
    for (const lang of shared.LANGUAGES) {
      const t = service.sepaMandateText("Exemple Logistik & Services UG", "DE98ZZZ09999999999", lang);
      expect(t).toContain("Exemple Logistik & Services UG");
      expect(t).toContain("DE98ZZZ09999999999");
    }
  });
});

describe("the papers", () => {
  test("the register extract and the representative's ID always; a power of attorney when someone else signs", () => {
    const app = (a) => ({ country_code: "FR", answers: a });
    expect(service.missingPapers(app(answers()), [])).toEqual(["REGISTER_EXTRACT", "REPRESENTATIVE_ID"]);
    const other = app(answers({ signatory: { ...answers().signatory, is_legal_representative: false } }));
    expect(service.missingPapers(other, [{ kind: "REGISTER_EXTRACT" }, { kind: "REPRESENTATIVE_ID" }])).toEqual(["POWER_OF_ATTORNEY"]);
  });
});

describe("the client it makes", () => {
  test("a PENDING_REVIEW client, its registrations filed under the kind its country uses, the payment term only noted", () => {
    const a = shared.normalizeAnswers(parse(answers()).data);
    const data = service.clientData({ entity_id: "e1", ref: "AO-2026-0001", answers: a });
    expect(data.registration_status).toBe("PENDING_REVIEW");
    expect(data.registrations).toEqual([
      { country_code: "FR", kind: "SIRET", number: "12345678900012", issuing_authority: "RCS Marseille" },
      { country_code: "FR", kind: "VAT", number: "FR12345678901", issuing_authority: null },
    ]);
    // The request is not a term: nothing sets payment_terms_days.
    expect(data.payment_terms_days).toBeUndefined();
    expect(data.notes).toMatch(/A request, not agreed/);
    expect(data.primary_contact.role_tags).toContain("PORTAL_ADMIN");
    // The language the portal and its emails read, not only the one the record shows.
    expect(data.preferred_language).toBe(data.default_language);
  });

  test("a nine-digit French number is a SIREN, and a German number is filed under its own register", () => {
    expect(shared.kindOf(shared.registerRules("FR").register, "123456789")).toBe("SIREN");
    expect(shared.kindOf(shared.registerRules("DE").register, "HRA 1234")).toBe("HRA");
  });
});

describe("what the signature covers", () => {
  const app = (a, extra = {}) => ({
    ref: "AO-2026-0001", revision: 1, language: "fr", supplier_name: "Exemple Logistik & Services UG",
    declaration_text: "Le signataire certifie.", payment_note_text: "Note.", answers: a, created_at: "2026-12-18", ...extra,
  });
  const a = shared.normalizeAnswers(parse(answers()).data);

  test("the IBAN is never in the payload a verifier can read: only its digest", () => {
    const payload = canonical.canonical("ACCOUNT_OPENING", document.dataOf(app(a)));
    expect(JSON.stringify(payload)).not.toContain("FR7630006000011234567890189");
    expect(payload.payment.bank_sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test("a paper swapped after signing, a corrected revision or a changed IBAN changes the hash", () => {
    const docs = [{ kind: "REGISTER_EXTRACT", original_name: "kbis.pdf", content_hash: "a".repeat(64) }];
    const base = canonical.hash("ACCOUNT_OPENING", document.dataOf(app(a), docs));
    expect(canonical.hash("ACCOUNT_OPENING", document.dataOf(app(a), [{ ...docs[0], content_hash: "b".repeat(64) }]))).not.toBe(base);
    expect(canonical.hash("ACCOUNT_OPENING", document.dataOf(app(a, { revision: 2 }), docs))).not.toBe(base);
    const otherBank = { ...a, payment: { ...a.payment, iban: "DE89370400440532013000" } };
    expect(canonical.hash("ACCOUNT_OPENING", document.dataOf(app(otherBank), docs))).not.toBe(base);
  });

  test("the moment of signing and a file's name are not what was attested: neither moves the hash", () => {
    const docs = [{ kind: "REGISTER_EXTRACT", original_name: "kbis.pdf", content_hash: "a".repeat(64) }];
    const base = canonical.hash("ACCOUNT_OPENING", document.dataOf(app(a), docs));
    expect(canonical.hash("ACCOUNT_OPENING", document.dataOf(app(a, { signed_at: "2026-12-19T10:00:00Z" }), [{ ...docs[0], original_name: "x.pdf" }]))).toBe(base);
  });
});

describe("the sheet", () => {
  const entity = { legal_name: "Exemple Logistik & Services UG", address_lines: ["Rheingoldstrasse"], identifiers: [] };
  test("a German application prints in German alone", () => {
    const html = accountOpening.build({ ...accountOpening.sampleData, language: "de" }, k.mergeCfg({}, { language: "en" }), entity, null);
    expect(html).toContain("Kundenstammdatenblatt");
    expect(html).not.toContain("Account Opening Form (B2B)");
    expect(html).not.toMatch(/Fiche d.ouverture/);
  });

  test("the blank form carries none of an applicant's answers, and keeps the stamp box", () => {
    const html = accountOpening.build(accountOpening.blankData({ language: "fr" }), k.mergeCfg({}, {}), entity, null);
    expect(text(html)).toContain("Signature autorisée Cachet de l'entreprise");
    expect(html).not.toContain("Acme");
  });
});

describe("the follow-up link", () => {
  test("is derived from the application, so later emails carry the same link, and only its hash is stored", () => {
    const t1 = service.followToken("4b1d4b1d-0000-4000-8000-000000000001");
    expect(service.followToken("4b1d4b1d-0000-4000-8000-000000000001")).toBe(t1);
    expect(service.followToken("4b1d4b1d-0000-4000-8000-000000000002")).not.toBe(t1);
    expect(rules.FOLLOW_RE.test(t1)).toBe(true);
    expect(rules.hashToken(t1)).toMatch(/^[0-9a-f]{64}$/);
  });

  test("an application moves only forward, and back only when sent back", () => {
    expect(rules.canMove("AWAITING_SIGNATURE", "SUBMITTED")).toBe(true);
    expect(rules.canMove("SUBMITTED", "RETURNED")).toBe(true);
    expect(rules.canMove("RETURNED", "SUBMITTED")).toBe(true);
    expect(rules.canMove("APPROVED", "RETURNED")).toBe(false);
    expect(rules.canMove("AWAITING_SIGNATURE", "APPROVED")).toBe(false);
  });

  test("the application's reference and its document's are two, so whoever set the form up is never its maker", () => {
    expect(rules.entityRef("x")).toBe("client_application:x");
    expect(rules.docRef("x")).toBe("account_opening:x");
  });
});

describe("the emails", () => {
  test("every email is written in English, French and German, with no dash in any of them", () => {
    for (const [key, words] of Object.entries(mail.COPY)) {
      for (const lang of shared.LANGUAGES) {
        expect(typeof words[lang]).toBe("string");
        expect(words[lang].length).toBeGreaterThan(1);
        expect(`${key}:${words[lang]}`).not.toMatch(/\u2014|\u2013|--/);
      }
    }
  });

  test("the decline does not carry the approver's note: it was written for colleagues", () => {
    expect(JSON.stringify(mail.COPY.rejectedLead)).not.toMatch(/\{note\}|\{reason\}/);
  });
});

describe("the invitation staff send", () => {
  test("carries the link in each language, escaped, with no dash, ready for the composer", () => {
    for (const language of shared.LANGUAGES) {
      const out = mail.shareEmail({ supplier: "Example & Co", url: "https://company.example/open-account/abc", language });
      expect(out.language).toBe(language);
      expect(out.subject).toContain("Example & Co");
      expect(out.html).toContain('<a href="https://company.example/open-account/abc">');
      expect(out.html).toContain("Example &amp; Co");
      expect(out.text).toContain("https://company.example/open-account/abc");
      expect(`${out.subject}${out.text}`).not.toMatch(/\u2014|\u2013|--/);
    }
  });

  test("an unknown language falls back to English", () => {
    expect(mail.shareEmail({ supplier: "S", url: "https://x.example/a", language: "es" }).language).toBe("en");
  });
});

describe("the printed sheet's letterhead", () => {
  const lh = require("../../src/modules/master/entity-letterhead.service");
  const blocks = require("../../src/services/documents/templates/letterhead-blocks");

  test("a register number typed with its kind is not prefixed again, and a German one carries its court", () => {
    const ids = lh.identifiers({}, [
      { kind: "HRB", number: "HRB 746268", issuing_authority: "Registergericht Mannheim" },
      { kind: "RCCM", number: "RC/DLA/2019/B/1234", issuing_authority: "Tribunal de Douala" },
    ]);
    expect(lh.identifierText(ids)).toEqual(["HRB 746268, Registergericht Mannheim · RCCM: RC/DLA/2019/B/1234"]);
  });

  test("only a kind that is really typed in the number is left out: any other keeps its label", () => {
    const one = (kind, number) => lh.identifierText(lh.identifiers({}, [{ kind, number }]))[0];
    expect(one("HRB", "746268")).toBe("HRB: 746268");
    expect(one("hrb", "hrb 746268")).toBe("hrb 746268");
    expect(one("SIREN", "SIRENE 12")).toBe("SIREN: SIRENE 12");
    // A kind in another alphabet is a label like any other.
    expect(one("ИНН", "7707083893")).toBe("ИНН: 7707083893");
  });

  test("a German sheet's letterhead reads its capital in German, and the phone as dialled", () => {
    const out = blocks.compose({ entity: { legal_name: "Smart LS UG", legal_form: "UG", share_capital: 1000, share_capital_currency: "EUR", phone: "+491799017275", email: "info@example.com" } }, "de");
    const text = JSON.stringify(out);
    expect(text).toContain("Stammkapital 1.000 EUR");
    expect(text).toContain("+49 179 9017275");
  });
});

describe("the legal forms an applicant picks from", () => {
  const legalForms = require("@praxis/shared/data/legal-forms");
  const forms = (country) => service.rulesFor(country).legal_forms;
  const first = (country, n) => forms(country).slice(0, n).map((f) => f.abbreviation);

  test("each country's usual forms come first, under the short name people use", () => {
    expect(first("FR", 5)).toEqual(["SAS", "SARL", "SA", "SNC", "EI"]);
    expect(first("DE", 7)).toEqual(["GmbH", "UG", "AG", "KG", "OHG", "e.K.", "GbR"]);
    expect(first("GB", 4)).toEqual(["Ltd", "PLC", "LLP", "LP"]);
    expect(first("CM", 7)).toEqual(["SARL", "SARLU", "SA", "SAS", "SASU", "SNC", "GIE"]);
  });

  test("every form of the country is offered, once each: the United States has 729", () => {
    for (const country of ["FR", "DE", "CM", "US"]) {
      const keys = forms(country).map((f) => f.key);
      expect(new Set(keys).size).toBe(keys.length);
      expect([...keys].sort()).toEqual(legalForms.forCountry(country).map((f) => f.key).sort());
    }
    expect(forms("US").some((f) => f.name === "Limited Partnership")).toBe(true);
  });
});

/*
 * On screen, printed and stored are three calls, and each decides the
 * letterhead's language for itself.
 */
describe("a German application's letterhead is German wherever it is drawn", () => {
  const templates = require("../../src/modules/documents/template/template.service");
  const ID = "4b1d4b1d-0000-4000-8000-000000000001";
  const ENTITY = "11111111-1111-4111-8111-111111111111";
  const client = (language) => ({
    query: async (sql) => {
      const q = String(sql);
      if (/FROM client_application WHERE/.test(q)) {
        return { rows: [{ client_application_id: ID, entity_id: ENTITY, ref: "AO-2026-0001", revision: 1, language, supplier_name: "Smart LS UG", declaration_text: "Erklärung.", payment_note_text: "", answers: shared.normalizeAnswers(parse(answers()).data), created_at: "2026-12-18T09:00:00Z" }] };
      }
      if (/FROM corporate_entity WHERE entity_id/.test(q)) {
        return { rows: [{ entity_id: ENTITY, legal_name: "Smart LS UG", legal_form: "UG", share_capital: 1000, share_capital_currency: "EUR", country_code: "DE" }] };
      }
      if (/FROM entity_address/.test(q)) {
        return { rows: [{ entity_id: ENTITY, line1: "Rheingoldstrasse 1", postal_code: "68199", city: "Mannheim", country_code: "DE", type: "REGISTERED", is_primary: true }] };
      }
      return { rows: [] };
    },
  });
  const drawn = {
    "on screen": async (language) => (await templates.preview(client(language), { docType: "ACCOUNT_OPENING", recordId: ID })).html,
    "printed or stored": async (language) => (await templates.documentSheet(client(language), { docType: "ACCOUNT_OPENING", recordId: ID })).html,
  };

  test.each(Object.keys(drawn))("%s", async (where) => {
    const german = await drawn[where]("de");
    expect(german).toContain("Stammkapital 1.000 EUR");
    expect(german).toContain("Deutschland");
    expect(german).not.toMatch(/share capital|Germany/);

    const english = await drawn[where]("en");
    expect(english).toMatch(/share capital 1.000 EUR/);
    expect(english).toContain("Germany");
    expect(english).not.toMatch(/Stammkapital|Deutschland/);
  });
});
