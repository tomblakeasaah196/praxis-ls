"use strict";

/**
 * Editing the Account Opening Form (owner, 23/12/2026; migration 15750).
 *
 * Each company takes fields off, renames them, and adds its own questions and
 * documents, by the client's country. Pinned here: a company that changed
 * nothing asks exactly what everybody was asked before; what cannot be taken
 * off; that an answer nobody asked for is not kept; that a renamed or removed
 * question never changes what was signed; and that the sheet, the client record
 * and the signature follow the form the applicant actually filled.
 */

process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "test-access-secret-0123456789";

const { clientApplication: shared } = require("@praxis/shared");
const { SITE_COPY_ENTRIES } = require("../../packages/shared/data/site-copy.generated");
const rules = require("../../src/modules/master/client_application/client_application.rules");
const document = require("../../src/modules/master/client_application/client_application.document");
const service = require("../../src/modules/master/client_application/client_application.service");
const mail = require("../../src/modules/master/client_application/client_application.mail");
const canonical = require("../../src/services/signatures/canonical");
const sheet = require("../../src/services/documents/templates/account-opening");
const k = require("../../src/services/documents/templates/kit");

const { form } = shared;

function answers(country = "CM", overrides = {}) {
  const office = { line1: "Rue Joss", postal_code: "1234", city: "Douala", country_code: country };
  return {
    language: "fr",
    company: {
      legal_name: "Acme SARL", legal_form: "SARL", country_code: country, registered_address: office,
      register: { number: "RC/DLA/2021/B/2060", authority: "Tribunal de Douala" }, tax: { number: "M012345678901A" },
      legal_representative: { first_name: "Awa", last_name: "Mbarga", role: "Gérante" },
    },
    billing: { same_as_registered: true }, delivery: { same_as_registered: true },
    invoice_email: "factures@acme.cm",
    contacts: { accounting: { name: "Paul", email: "paul@acme.cm" }, operations: { name: "Lina", email: "lina@acme.cm" } },
    payment: { method: "TRANSFER", iban: "FR7630006000011234567890189" },
    signatory: { full_name: "Awa Mbarga", role: "Gérante", email: "awa@acme.cm", is_legal_representative: true },
    place: "Douala",
    consents: { accuracy: true, terms: true, privacy: true },
    ...overrides,
  };
}
const row = (layout, extra = {}) => ({ layout, layout_version: 3, entity_name: "Smart LS SARL", ...extra });
const keys = (f) => f.documents.map((d) => d.key);

/** Smart LS Cameroon's form: no IBAN, the ACF for Cameroonian clients only, a question of its own. */
const CAMEROON = {
  fields: {
    "payment.iban": { off: true }, "payment.bic": { off: true },
    "company.trade_name": { label: { en: "Brand", fr: "Enseigne" } },
    "company.website": { required: true, countries: ["EU"] },
  },
  documents: [
    { key: "REGISTER_EXTRACT" },
    { key: "D_ACF001", label: { en: "Tax Compliance Certificate (ACF)", fr: "Attestation de Conformité Fiscale (ACF)" }, countries: ["CM"], type_id: "11111111-1111-4111-8111-111111111111" },
    { key: "REPRESENTATIVE_ID", off: true },
  ],
  questions: [
    { id: "q_volume", step: "company", type: "CHOICE", required: true, label: { en: "Monthly containers", fr: "Conteneurs par mois" }, options: [{ id: "few", label: { en: "Under 10", fr: "Moins de 10" } }, { id: "many", label: { en: "10 or more", fr: "10 ou plus" } }] },
    { id: "q_since1", step: "documents", type: "DATE", label: { en: "Trading since" }, countries: ["OHADA"] },
  ],
};

describe("a company that changed nothing", () => {
  test("asks what everybody was asked before", () => {
    const f = shared.resolveForm({}, "FR");
    expect(Object.values(f.fields).every((x) => x.on && x.label === null)).toBe(true);
    expect(keys(f)).toEqual(["REGISTER_EXTRACT", "REPRESENTATIVE_ID", "POWER_OF_ATTORNEY", "OTHER"]);
    expect(form.requiredDocuments(f, answers("FR"))).toEqual(["REGISTER_EXTRACT", "REPRESENTATIVE_ID"]);
    expect(f.questions).toEqual([]);
    expect(f.payment_methods).toEqual(["TRANSFER", "PREPAYMENT", "OTHER"]);
  });

  test("the editor and the website call every field and paper the same thing", () => {
    // The names live twice: the website's copy (which a company may reword) and
    // the engine's, for the editor, the sheet and the emails. The register and
    // tax lines are the country's own (registerRules), so they have no copy.
    const byCountry = ["company.register.number", "company.register.authority", "company.tax.number"];
    const words = SITE_COPY_ENTRIES.filter((e) => e[0].startsWith("site.accountOpening."));
    for (const f of [...form.FIELDS, ...form.DOCUMENTS]) {
      if (byCountry.includes(f.key)) continue;
      expect([f.key, words.some((e) => e[3] === f.label.en && e[4] === f.label.fr)]).toEqual([f.key, true]);
      expect([f.key, words.some((e) => e[0].startsWith("site.accountOpening.de.") && e[3] === f.label.de)]).toEqual([f.key, true]);
    }
  });

  test("a register's place is asked only where the country has one", () => {
    const withPlace = shared.resolveForm({}, "DE");
    const without = shared.resolveForm({}, "US");
    expect(withPlace.fields["company.register.authority"].on).toBe(true);
    expect(without.fields["company.register.authority"].on).toBe(Boolean(shared.registerRules("US").register.authority));
  });
});

describe("what a company may change", () => {
  const ok = (l) => shared.formLayout.safeParse(l);
  test("fields off, renamed, required, limited to countries; its own documents and questions", () => {
    expect(ok(CAMEROON).success).toBe(true);
  });

  test.each(["company.legal_name", "company.country_code", "company.registered_address", "signatory.full_name", "signatory.role", "signatory.email"])("%s stays on every form, and can still be renamed", (key) => {
    expect(ok({ fields: { [key]: { off: true } } }).success).toBe(false);
    expect(ok({ fields: { [key]: { countries: ["CM"] } } }).success).toBe(false);
    expect(ok({ fields: { [key]: { label: { en: "Another name" } } } }).success).toBe(true);
    // Even a layout written around the check asks it.
    expect(shared.resolveForm({ fields: { [key]: { off: true } } }, "CM").fields[key]).toMatchObject({ on: true, required: true });
  });

  test("a document or a question needs a name, a choice needs two, and nothing is listed twice", () => {
    expect(ok({ documents: [{ key: "D_ABC123" }] }).success).toBe(false);
    expect(ok({ documents: [{ key: "D_ABC123", label: { en: "A" } }, { key: "D_ABC123", label: { en: "B" } }] }).success).toBe(false);
    expect(ok({ questions: [{ id: "q_abc123", step: "company", type: "TEXT", label: {} }] }).success).toBe(false);
    expect(ok({ questions: [{ id: "q_abc123", step: "company", type: "CHOICE", label: { en: "x" }, options: [{ id: "a", label: { en: "A" } }] }] }).success).toBe(false);
    expect(ok({ fields: { "company.shoe_size": { off: true } } }).success).toBe(false);
    expect(ok({ documents: [{ key: "D_ABC123", label: { en: "A" }, countries: ["ZZ"] }] }).success).toBe(false);
  });
});

describe("the company and the country decide together", () => {
  test("Cameroon is asked for the ACF; France, Germany and a UG's client are not", () => {
    expect(keys(shared.resolveForm(CAMEROON, "CM"))).toEqual(["REGISTER_EXTRACT", "D_ACF001", "POWER_OF_ATTORNEY", "OTHER"]);
    expect(keys(shared.resolveForm(CAMEROON, "FR"))).not.toContain("D_ACF001");
  });

  test("the tax compliance certificate is required of a Cameroonian company on every form, and of nobody else", () => {
    const cm = shared.resolveForm({}, "CM");
    expect(keys(cm)).toEqual(["REGISTER_EXTRACT", "REPRESENTATIVE_ID", "TAX_COMPLIANCE", "POWER_OF_ATTORNEY", "OTHER"]);
    expect(form.requiredDocuments(cm, answers("CM"))).toEqual(["REGISTER_EXTRACT", "REPRESENTATIVE_ID", "TAX_COMPLIANCE"]);
    for (const country of ["FR", "DE", "TD"]) expect(keys(shared.resolveForm({}, country))).not.toContain("TAX_COMPLIANCE");
    // On a form changed before it existed too, before the papers of "anything else".
    expect(keys(shared.resolveForm({ documents: [{ key: "REGISTER_EXTRACT" }, { key: "D_LICENCE", label: { en: "Licence" } }, { key: "OTHER" }] }, "CM")))
      .toEqual(["REGISTER_EXTRACT", "D_LICENCE", "REPRESENTATIVE_ID", "TAX_COMPLIANCE", "POWER_OF_ATTORNEY", "OTHER"]);
  });

  test("a company makes it optional, takes it off, or asks it of others", () => {
    const acf = (it, country) => shared.resolveForm({ documents: [{ key: "TAX_COMPLIANCE", ...it }] }, country).documents.find((d) => d.key === "TAX_COMPLIANCE");
    expect(acf({ required: false }, "CM").required).toBe(false);
    expect(acf({ off: true }, "CM")).toBeUndefined();
    expect(acf({ countries: ["CEMAC"] }, "TD")).toBeTruthy();
    expect(acf({ countries: [] }, "FR")).toBeTruthy();
    expect(acf({}, "FR")).toBeUndefined();
  });

  test.each([
    { en: "Tax Compliance Certificate (ACF)", fr: "Attestation de Conformité Fiscale (ACF)" },
    { fr: "Attestation de conformité fiscale" }, { en: "ACF" }, { fr: "ACF 2026" }, { en: "Attestation of Fiscal Compliance" },
  ])("a company that already asks for it as %j is not made to ask twice", (label) => {
    const f = shared.resolveForm({ documents: [{ key: "REGISTER_EXTRACT" }, { key: "D_OWN123", label }] }, "CM");
    expect(keys(f)).toEqual(["REGISTER_EXTRACT", "D_OWN123", "REPRESENTATIVE_ID", "POWER_OF_ATTORNEY", "OTHER"]);
  });

  test("the register extract is called what the country calls it, unless the company renamed it", () => {
    const label = (layout, c) => shared.resolveForm(layout, c).documents.find((d) => d.key === "REGISTER_EXTRACT").label;
    expect(label({}, "CM").fr).toBe("Extrait RCCM");
    expect(label({}, "DE").de).toBe("Handelsregisterauszug");
    expect(label({}, "FR").fr).toBe("Extrait K-bis ou RNE");
    expect(label({ documents: [{ key: "REGISTER_EXTRACT", label: { fr: "Registre" } }] }, "CM").fr).toBe("Registre");
    expect(label({ documents: [{ key: "REGISTER_EXTRACT", names: [{ countries: ["CEMAC"], label: { fr: "RCCM (moins de 3 mois)" } }] }] }, "CM").fr).toBe("RCCM (moins de 3 mois)");
    expect(label({ documents: [{ key: "REGISTER_EXTRACT", names: [{ countries: ["CEMAC"], label: { fr: "RCCM (moins de 3 mois)" } }] }] }, "FR").fr).toBe("Extrait K-bis ou RNE");
  });

  test("a direct debit is not offered without the IBAN it needs", () => {
    expect(shared.resolveForm({}, "DE", { sepa: true }).payment_methods).toContain("SEPA_DEBIT");
    expect(shared.resolveForm({ fields: { "payment.iban": { off: true } } }, "DE", { sepa: true }).payment_methods).not.toContain("SEPA_DEBIT");
  });

  test("before anybody says where they are, everything is there with the countries it is for", () => {
    const f = shared.resolveForm(CAMEROON, null);
    expect(f.documents.find((d) => d.key === "D_ACF001").countries).toEqual(["CM"]);
    expect(rules.countriesLabel(["CM", "OHADA"], "fr")).toBe("Cameroun, pays OHADA");
  });
});

describe("the answers follow the form", () => {
  const accept = (layout, a, v) => service.acceptAnswers(row(layout), shared.answers.parse(a), v);
  const refused = (fn) => { try { fn(); } catch (e) { return e; } return null; };

  test("a field taken off is not required, and an answer to it is not kept", () => {
    const { a } = accept(CAMEROON, answers("CM", { extra: { q_volume: "many" } }));
    expect(a.payment.iban).toBeUndefined();
    expect(a.extra).toEqual({ q_volume: "many" });
    const off = { fields: Object.fromEntries(["company.legal_form", "address.postal_code", "company.register.number", "company.tax.number", "company.legal_representative", "billing", "delivery", "invoice_email", "contacts.accounting", "contacts.operations", "payment.method", "place"].map((x) => [x, { off: true }])) };
    const least = {
      language: "en",
      company: { legal_name: "Acme", country_code: "CM", registered_address: { line1: "Rue Joss", city: "Douala", country_code: "CM" } },
      signatory: { full_name: "Awa Mbarga", role: "Gérante", email: "awa@acme.cm", is_legal_representative: true },
      consents: { accuracy: true, terms: true, privacy: true },
    };
    expect(shared.answersFor(off).safeParse(least).success).toBe(true);
    expect(shared.answersFor({}).safeParse(least).success).toBe(false);
  });

  test("the company's own question is required where it says so, on its own field", () => {
    const e = refused(() => accept(CAMEROON, answers("CM")));
    expect(e.code).toBe("VALIDATION_ERROR");
    expect(Object.keys(e.fields || e.details || {})).toContain("extra.q_volume");
    expect(refused(() => accept(CAMEROON, answers("CM", { extra: { q_volume: "nope" } })))).toBeTruthy();
  });

  test("something missing because the form changed meanwhile is said so, not called a mistake", () => {
    expect(refused(() => accept(CAMEROON, answers("CM"), 2)).code).toBe("FORM_CHANGED");
    expect(refused(() => accept(CAMEROON, answers("CM"), 3)).code).toBe("VALIDATION_ERROR");
    // Complete on the new form too: nothing to say.
    expect(refused(() => accept(CAMEROON, answers("CM", { extra: { q_volume: "few" } }), 2))).toBeNull();
  });

  test("each kind of question reads as a person would write it", () => {
    const q = (type, extra = {}) => ({ id: "q_abc123", type, ...extra });
    expect(form.readAnswer(q("DATE"), "2021-03-09").shown.en).toBe("09/03/2021");
    expect(form.readAnswer(q("DATE"), "2021-02-31").error).toBeTruthy();
    expect(form.readAnswer(q("NUMBER"), "12,5").value).toBe(12.5);
    expect(form.readAnswer(q("NUMBER"), "a lot").error).toBeTruthy();
    expect(form.readAnswer(q("YES_NO"), false).shown.fr).toBe("Non");
    expect(form.readAnswer(q("TEXT"), "   ").blank).toBe(true);
  });
});

describe("what was signed never moves", () => {
  const { a, snapshot } = service.acceptAnswers(row(CAMEROON), shared.answers.parse(answers("CM", { extra: { q_volume: "many", q_since1: "2021-03-09" } })));
  const app = {
    ref: "AO-2026-0009", revision: 1, language: "fr", supplier_name: "Smart LS SARL", country_code: "CM", entity_id: "e1",
    declaration_text: "Le signataire certifie.", payment_note_text: "Note.", answers: a, form_snapshot: JSON.parse(JSON.stringify(snapshot)), created_at: "2026-12-23",
  };

  test("the question and its answer are kept as they read, in the form's version", () => {
    expect(snapshot.version).toBe(3);
    expect(document.dataOf(app).extras.map((x) => [x.label, x.value])).toEqual([["Conteneurs par mois", "10 ou plus"], ["Trading since", "09/03/2021"]]);
  });

  test("the answers to its questions are signed for, as a digest, never in the clear", () => {
    const base = canonical.hash("ACCOUNT_OPENING", document.dataOf(app));
    const other = { ...app, form_snapshot: { ...app.form_snapshot, extras: app.form_snapshot.extras.slice(1) } };
    expect(canonical.hash("ACCOUNT_OPENING", document.dataOf(other))).not.toBe(base);
    expect(JSON.stringify(canonical.canonical("ACCOUNT_OPENING", document.dataOf(app)))).not.toContain("10 ou plus");
  });

  test("an application from before the form could be edited hashes as it always did", () => {
    const old = { ...app, form_snapshot: null };
    const payload = canonical.canonical("ACCOUNT_OPENING", document.dataOf(old));
    expect(payload.extras).toBeUndefined();
    expect(Object.keys(payload)).toEqual(["v", "type", "number", "revision", "language", "supplier", "company", "billing_address", "delivery_address", "invoice_email", "accounting", "operations", "services", "notes", "payment", "signatory", "place", "declaration", "documents"]);
  });

  test("the papers it still needs are the ones its form requires", () => {
    expect(service.missingPapers(app, [])).toEqual(["REGISTER_EXTRACT", "D_ACF001"]);
    expect(service.missingPapers(app, [{ kind: "REGISTER_EXTRACT" }, { kind: "D_ACF001" }])).toEqual([]);
  });

  test("the client's notes carry the company's own questions", () => {
    expect(service.clientData(app).notes).toContain("Monthly containers: 10 or more");
  });

  test("the sheet leaves out what was not asked, uses the company's names, and numbers its sections without a gap", () => {
    const entity = { legal_name: "Smart LS SARL", address_lines: [], identifiers: [] };
    const html = sheet.build(document.dataOf(app, [{ kind: "D_ACF001", original_name: "acf.pdf", content_hash: "" }]), k.mergeCfg({}, {}), entity, null);
    expect(html).not.toContain("IBAN");
    expect(html).toContain("Enseigne");
    expect(html).toContain("Conteneurs par mois");
    expect(html).toContain("Attestation de Conformité Fiscale (ACF)");
    expect(html).toContain("acf.pdf");
    expect(html).not.toContain("Copie de la pièce");

    const short = { fields: Object.fromEntries(form.FIELDS.filter((f) => f.step === "payment").map((f) => [f.key, { off: true }])) };
    const blank = sheet.build(sheet.blankData({ language: "en", form: document.formOnSheet(shared.resolveForm(short, null), "en") }), k.mergeCfg({}, {}), entity, null);
    expect(blank).toContain("3. Documents to attach");
    expect(blank).toContain("4. Declaration and signature");
    expect(blank).not.toContain("Commercial terms");
  });

  test("the printed blank names the countries a limited line is for, and gives room to answer", () => {
    const entity = { legal_name: "Smart LS SARL", address_lines: [], identifiers: [] };
    const html = sheet.build(sheet.blankData({ language: "en", form: document.formOnSheet(shared.resolveForm(CAMEROON, null), "en") }), k.mergeCfg({}, {}), entity, null);
    expect(html).toContain("Tax Compliance Certificate (ACF) (Cameroon)");
    expect(html).toContain("Trading since (OHADA countries)");
    expect(html).toContain("Under 10");
  });
});

describe("a client made from a short form", () => {
  test("has an email whatever the form asked, and nothing invented", () => {
    const off = { fields: Object.fromEntries(["invoice_email", "contacts.accounting", "contacts.operations", "company.legal_form", "payment.method"].map((x) => [x, { off: true }])) };
    const { a, snapshot } = service.acceptAnswers(row(off), shared.answers.parse(answers()));
    const data = service.clientData({ entity_id: "e1", ref: "AO-1", answers: a, form_snapshot: snapshot });
    expect(data.email).toBe("awa@acme.cm");
    expect(data.notes).not.toMatch(/undefined|Legal form|Payment method/);
  });
});

describe("the invitation staff send", () => {
  test("names the documents once the company changed them, and says it in a sentence otherwise", () => {
    const send = (layout, language = "fr") => mail.shareEmail({ supplier: "Smart LS", url: "https://x.example/open-account/a", language, form: shared.resolveForm(layout, null) }).text;
    expect(send({})).toContain("Munissez-vous de l'extrait du registre du commerce");
    const own = send(CAMEROON);
    expect(own).toContain("• Attestation de Conformité Fiscale (ACF) (Cameroun)");
    expect(own.match(/ACF/g)).toHaveLength(1);
    expect(own).not.toContain("Munissez-vous");
    // A company in Cameroon names them on the standard form too: its clients owe the ACF.
    const home = mail.shareEmail({ supplier: "Smart LS", url: "https://x.example/open-account/a", language: "en", form: shared.resolveForm({}, null), home: "CM" }).text;
    expect(home).toContain("• Tax Compliance Certificate (ACF) (Cameroon)");
    expect(mail.shareEmail({ supplier: "Smart LS", url: "https://x.example/open-account/a", language: "en", form: shared.resolveForm({}, null), home: "DE" }).text).not.toContain("ACF");
    expect(own).not.toMatch(/\u2014|\u2013|--/);
  });
});
