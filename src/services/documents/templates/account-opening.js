/**
 * The Account Opening Form B2B (15620), as a sheet: the BLANK form for anyone
 * who insists on paper, and the FILLED copy of an application, which carries
 * the applicant's seal once they have signed with their emailed code.
 *
 * ── WHAT IT REPLACES ──────────────────────────────────────────────────────
 *
 * The paper "Kundenstammdatenblatt (B2B) / Fiche d'ouverture de compte client
 * B2B" a company sent its new clients, section for section: the company and its registrations, the
 * addresses and contacts, the commercial terms and payment, the papers to
 * attach, the declaration and the signature with the company stamp. Two
 * differences, both the owner's (18/12/2026):
 *
 *   · the registrations follow the client's country instead of being French
 *     whatever the client is (SIREN/SIRET and RCS for France, HRB and the
 *     Registergericht for Germany, RCCM and NIU in OHADA, and so on);
 *   · the payment term is printed as what it is, a REQUEST, with the careful
 *     line under it that says terms are agreed after review and confirmed in
 *     writing, so the sheet can never be read as an offer to finance anyone.
 *
 * ── ONE LANGUAGE, OF THREE ────────────────────────────────────────────────
 *
 * English, French or German, never two at once (LNG-01,
 * tests/unit/no-bilingual-documents.test.js). The paper form was German and
 * French side by side; this sheet is the one language the applicant chose,
 * and a blank form is printed in the language asked for. The sheet speaks only
 * English and French, so every word here comes from this file's own WORDS and
 * reaches it already resolved.
 *
 * ── ONE PAGE, FILLED OR BLANK ─────────────────────────────────────────────
 *
 * The approved payslip's look (`sheet.js`). The blank form keeps its writing
 * room in millimetres (PEN) while the type tightens around it. A company that
 * adds many questions of its own gets a second page, cut between sections, and
 * the declaration stays with the boxes it is signed in.
 */
"use strict";
const k = require("./kit");
const s = require("./sheet");
const { COMPANY } = require("./sample-records");

/*
 * ── THE COMPANY'S OWN FORM (15750) ────────────────────────────────────────
 *
 * `d.form` (client_application.document.js formOnSheet) is what the company
 * changed: `off` fields are left out, `labels` replace this file's words,
 * `only` says which countries a line is for (the blank form alone, printed
 * before anybody has said where they are), `documents` is the list it asks for
 * and `questions` its own. Null prints the standard sheet, as every application
 * from before 15750 does. The sections number themselves, so one left out
 * leaves no gap.
 */

const L = (en, fr, de) => ({ en, fr, de });

const TITLE = L("Account Opening Form (B2B)", "Fiche d'ouverture de compte client (B2B)", "Kundenstammdatenblatt (B2B)");

const WORDS = {
  date: L("Date", "Date", "Datum"),
  revision: L("Revision", "Révision", "Revision"),
  intro: L(
    "Please complete this form in capital letters, sign it, stamp it and return it to us with the supporting documents.",
    "Merci de compléter cette fiche en lettres capitales, de la signer, d'y apposer votre cachet et de nous la retourner avec les pièces justificatives.",
    "Bitte füllen Sie dieses Formular in Druckbuchstaben aus, unterschreiben und stempeln Sie es und senden Sie es uns mit den Nachweisen zurück.",
  ),
  online: L("You can also complete it online:", "Vous pouvez aussi la compléter en ligne :", "Sie können es auch online ausfüllen:"),
  s1: L("1. Client company", "1. Identité juridique du client", "1. Angaben zum Kundenunternehmen"),
  legalName: L("Legal name", "Raison sociale", "Firmenname"),
  tradeName: L("Trade name", "Nom commercial", "Handelsname"),
  legalForm: L("Legal form", "Forme juridique", "Rechtsform"),
  country: L("Country", "Pays", "Land"),
  office: L("Registered office", "Adresse du siège social", "Firmensitz"),
  register: L("Company register number", "N° d'immatriculation", "Handels- / Unternehmensregisternummer"),
  registerAuthority: L("Register and place", "Registre et lieu", "Register und Ort der Eintragung"),
  tax: L("VAT or tax number", "N° de TVA ou d'identification fiscale", "USt-IdNr. oder Steuernummer"),
  website: L("Website", "Site internet", "Website"),
  phone: L("Phone", "Téléphone", "Telefon"),
  email: L("Email", "E-mail", "E-Mail"),
  representative: L("Legal representative (name, position)", "Représentant légal (nom, fonction)", "Gesetzliche Vertretung (Name, Funktion)"),
  s2: L("2. Addresses and contacts", "2. Adresses et contacts", "2. Rechnungs- und Ansprechpartner"),
  billing: L("Billing address (if different)", "Adresse de facturation (si différente)", "Rechnungsadresse (falls abweichend)"),
  delivery: L("Place of performance or delivery", "Adresse d'exécution / livraison", "Leistungs- bzw. Lieferort"),
  sameOffice: L("Same as the registered office", "Identique au siège social", "Wie Firmensitz"),
  invoiceEmail: L("Email for invoices", "E-mail dédié aux factures", "E-Mail-Adresse für Rechnungen"),
  accounting: L("Accounting contact (name, phone, email)", "Contact comptabilité (nom, tél., e-mail)", "Buchhaltung (Name, Tel., E-Mail)"),
  operations: L("Operations contact (name, phone, email)", "Contact opérationnel / commande", "Operativer Kontakt (Name, Tel., E-Mail)"),
  s3: L("3. Commercial terms and payment", "3. Conditions commerciales et règlement", "3. Zahlungskonditionen"),
  method: L("Preferred payment method", "Mode de règlement souhaité", "Gewünschte Zahlungsart"),
  TRANSFER: L("Bank transfer", "Virement", "Überweisung"),
  SEPA_DEBIT: L("SEPA direct debit", "Prélèvement SEPA", "SEPA-Lastschrift"),
  PREPAYMENT: L("Prepayment", "Paiement d'avance", "Vorkasse"),
  OTHER: L("Other", "Autre", "Sonstiges"),
  terms: L("Payment terms you would like", "Délai de paiement souhaité", "Gewünschtes Zahlungsziel"),
  days: L("days", "jours", "Tage"),
  iban: L("IBAN (for a direct debit or a refund)", "IBAN (si prélèvement SEPA ou remboursement)", "IBAN (für Lastschrift oder Erstattung)"),
  bic: L("BIC and bank", "BIC / Banque", "BIC / Bankname"),
  bicAlone: L("BIC", "BIC", "BIC"),
  bankAlone: L("Bank name", "Nom de la banque", "Name der Bank"),
  yes: L("Yes", "Oui", "Ja"),
  no: L("No", "Non", "Nein"),
  extras: L("Services and notes", "Prestations et remarques", "Leistungen und Hinweise"),
  services: L("Services you need", "Prestations souhaitées", "Gewünschte Leistungen"),
  notes: L("Anything we should know", "Informations utiles", "Weitere Hinweise"),
  s4: L("4. Documents to attach", "4. Pièces jointes à fournir", "4. Beigefügte Unterlagen"),
  REGISTER_EXTRACT: L(
    "Recent extract from the company register (less than 3 months old)",
    "Extrait Kbis ou extrait RNE récent (moins de 3 mois)",
    "Aktueller Handelsregisterauszug (nicht älter als 3 Monate)",
  ),
  REPRESENTATIVE_ID: L(
    "Copy of the legal representative's ID",
    "Copie de la pièce d'identité du représentant légal",
    "Ausweiskopie der gesetzlichen Vertretung",
  ),
  TAX_COMPLIANCE: L(
    "Tax compliance certificate (ACF), still valid",
    "Attestation de conformité fiscale (ACF) en cours de validité",
    "Steuerliche Unbedenklichkeitsbescheinigung (ACF), noch gültig",
  ),
  POWER_OF_ATTORNEY: L(
    "Power of attorney (if the signatory is not the legal representative)",
    "Justificatif de délégation de pouvoir (si signataire ≠ dirigeant)",
    "Vollmacht (falls abweichend von der gesetzlichen Vertretung)",
  ),
  SEPA_MANDATE: L(
    "Signed SEPA direct debit mandate (if applicable)",
    "Mandat de prélèvement SEPA signé (le cas échéant)",
    "Unterschriebenes SEPA-Lastschriftmandat (falls zutreffend)",
  ),
  s5: L("5. Declaration and signature", "5. Déclaration et signature", "5. Erklärung und Unterschrift"),
  accuracy: L("The information above is accurate.", "Les informations ci-dessus sont exactes.", "Die obigen Angaben sind richtig."),
  acceptTerms: L("I accept the general terms and conditions.", "J'accepte les conditions générales.", "Ich erkenne die AGB an."),
  privacy: L("I accept how our data is processed to open and run the account.", "J'accepte le traitement de nos données pour l'ouverture et la gestion du compte.", "Ich stimme der Verarbeitung unserer Daten zur Eröffnung und Führung des Kontos zu."),
  placeDate: L("Place and date", "Lieu et date", "Ort und Datum"),
  nameRole: L("Signatory's name and position", "Nom et fonction du signataire", "Name und Funktion"),
  signature: L("Authorised signature", "Signature autorisée", "Rechtsverbindliche Unterschrift"),
  stamp: L("Company stamp", "Cachet de l'entreprise", "Firmenstempel"),
  signedLine: L(
    "Signed electronically with a code sent to the signatory's email address.",
    "Signée électroniquement avec un code envoyé à l'adresse e-mail du signataire.",
    "Elektronisch unterschrieben mit einem an die E-Mail-Adresse der unterzeichnenden Person gesendeten Code.",
  ),
  page: L("Page", "Page", "Seite"),
  verifyAt: L("Verify at", "Vérifiez sur", "Prüfen unter"),
};

const LANGS = ["en", "fr", "de"];
/** The sheet's language: the application's own, else the one the kit was asked for. */
const langOf = (d, cfg) => (LANGS.includes(d && d.language) ? d.language : cfg && cfg.language === "fr" ? "fr" : "en");
/*
 * The blank form is filled in with a pen, and a pen does not shrink with the
 * type: these are the millimetres a line keeps, whatever the page is set at.
 */
const PEN = { line: 6.5, long: 13, sign: 27 };

const STANDARD_PAPERS = ["REGISTER_EXTRACT", "REPRESENTATIVE_ID", "POWER_OF_ATTORNEY", "SEPA_MANDATE"];

/** The papers listed: the company's own list, else the standard one. A SEPA mandate only where a direct debit is offered. */
function papersOf(d, lang) {
  if (!d.form) return STANDARD_PAPERS.map((kind) => ({ kind, label: WORDS[kind][lang] }));
  const own = d.form.documents.filter((x) => x.kind !== "OTHER")
    .map((x) => ({ kind: x.kind, label: `${x.label || (WORDS[x.kind] || WORDS.OTHER)[lang]}${x.only ? ` (${x.only})` : ""}` }));
  const debit = (d.payment && d.payment.method === "SEPA_DEBIT") || (d.blank === true && (d.methods || []).includes("SEPA_DEBIT"));
  return debit ? [...own, { kind: "SEPA_MANDATE", label: WORDS.SEPA_MANDATE[lang] }] : own;
}

/** The checklist of papers: ticked, with the file's name, when it was sent. */
function paperTicks(d, lang, blank) {
  const sent = Array.isArray(d.documents) && !blank ? d.documents : [];
  const byKind = new Map(sent.map((x) => [x.kind, x]));
  return [
    ...papersOf(d, lang).map(({ kind, label }) => {
      const paper = byKind.get(kind);
      return { on: Boolean(paper), label: paper && paper.name ? `${label} (${paper.name})` : label };
    }),
    ...sent.filter((x) => x.kind === "OTHER").map((x) => ({ on: true, label: x.name || WORDS.OTHER[lang] })),
  ];
}

/** The company's own questions on one step, as cells: the answer, or somewhere to write it. */
function questionCells(d, lang, blank, step) {
  if (!blank) return (Array.isArray(d.extras) ? d.extras : []).filter((x) => x.step === step).map((x) => [x.label, x.value, { span: 2 }]);
  return ((d.form && d.form.questions) || []).filter((q) => q.step === step).map((q) => {
    const label = `${q.label}${q.only ? ` (${q.only})` : ""}`;
    const choices = q.type === "YES_NO" ? [WORDS.yes[lang], WORDS.no[lang]] : q.type === "CHOICE" ? q.options : [];
    if (choices.length) return [label, "", { span: choices.length > 3 ? 4 : 2, choices: choices.map((c) => ({ on: false, label: c })) }];
    return q.type === "LONG_TEXT" ? [label, "", { span: 4, write: PEN.long }] : [label, "", { span: 2, write: PEN.line }];
  });
}

function build(d, cfg, entity, verify) {
  const lang = langOf(d, cfg);
  const w = (key) => WORDS[key][lang];
  const blank = d.blank === true;
  const own = d.form || null;
  const off = new Set((own && own.off) || []);
  const on = (key) => !off.has(key);
  /** A field's name: the company's, else `word`; on the blank form, with the countries it is for. */
  const name = (key, word) => {
    const label = (own && own.labels && own.labels[key]) || word;
    const only = blank && own && own.only && own.only[key];
    return only ? `${label} (${only})` : label;
  };
  let section = 0;
  /** A section's heading under its own number: one left out leaves no gap. */
  const heading = (key) => { section += 1; return w(key).replace(/^\d+\./, `${section}.`); };
  const c = d.company || {};
  const pay = d.payment || {};
  const sig = d.signatory || {};
  const seals = (Array.isArray(d.seals) ? d.seals : []).filter(Boolean);
  const labels = d.labels || {};

  /** One line of the form: its answer, none if none was given, or the room to write it. */
  const cell = (label, value, span) => (blank ? [label, "", { span, write: PEN.line }] : [label, value, { span, keep: true }]);
  /** The same for a field the company may have renamed or left out. */
  const field = (key, word, value, span = 1) => (on(key) ? cell(name(key, word), value, span) : null);
  const any = (cells) => cells.some(Boolean);

  const s1 = s.facts([
    field("company.legal_name", w("legalName"), c.legal_name, 2),
    field("company.trade_name", w("tradeName"), c.trade_name),
    field("company.legal_form", w("legalForm"), c.legal_form),
    field("company.registered_address", w("office"), c.address, 3),
    field("company.country_code", w("country"), c.country_name || c.country),
    field("company.register.number", labels.register || w("register"), c.register),
    field("company.register.authority", labels.register_authority || w("registerAuthority"), c.register_authority),
    field("company.tax.number", labels.tax || w("tax"), c.tax),
    field("company.phone", w("phone"), c.phone),
    field("company.email", w("email"), c.email, 2),
    field("company.website", w("website"), c.website, 2),
    field("company.legal_representative", w("representative"), c.representative, 2),
    ...questionCells(d, lang, blank, "company"),
  ], { label: heading("s1") });

  const sameOr = (v) => (v === "SAME" ? w("sameOffice") : v);
  const contacts = [
    field("billing", w("billing"), sameOr(d.billing_address), 2),
    field("delivery", w("delivery"), sameOr(d.delivery_address), 2),
    field("invoice_email", w("invoiceEmail"), d.invoice_email, 2),
    field("contacts.accounting", w("accounting"), d.accounting, 2),
    field("contacts.operations", w("operations"), d.operations, 2),
    ...questionCells(d, lang, blank, "contacts"),
  ];
  const s2 = any(contacts) ? s.facts(contacts, { label: heading("s2") }) : null;

  // Every way of paying is printed, the one asked for ticked.
  const methods = (d.methods && d.methods.length ? d.methods : ["TRANSFER", "SEPA_DEBIT", "PREPAYMENT", "OTHER"]).map((m) => {
    const chosen = !blank && pay.method === m;
    return { on: chosen, label: `${WORDS[m][lang]}${chosen && m === "OTHER" && pay.method_other ? `${s.colon(lang)} ${pay.method_other}` : ""}` };
  });
  const terms = pay.terms_days !== null && pay.terms_days !== undefined && pay.terms_days !== "" ? `${pay.terms_days} ${w("days")}` : "";
  const oneBank = on("payment.bic") && on("payment.bank_name") && !(own && own.labels && (own.labels["payment.bic"] || own.labels["payment.bank_name"]));
  const payment = [
    on("payment.method") ? [name("payment.method", w("method")), "", { span: 4, choices: methods }] : null,
    // Blank, the line is for a number of days, as on the paper sheet ("____ Tage").
    !on("payment.terms_days") ? null
      : blank ? [name("payment.terms_days", w("terms")), w("days"), { write: PEN.line }] : [name("payment.terms_days", w("terms")), terms, { keep: true }],
    field("payment.iban", w("iban"), pay.iban_display, 2),
    ...(oneBank
      ? [cell(w("bic"), [pay.bic, pay.bank_name].filter(Boolean).join(", "), 1)]
      : [field("payment.bic", w("bicAlone"), pay.bic), field("payment.bank_name", w("bankAlone"), pay.bank_name)]),
    ...questionCells(d, lang, blank, "payment"),
  ];
  const s3 = any(payment) ? s.facts(payment, { label: heading("s3"), note: on("payment.terms_days") ? d.payment_note : null }) : null;

  const extras = blank ? null : s.facts([
    on("services") ? [name("services", w("services")), (d.services || []).join(", "), { span: 4 }] : null,
    [name("notes", w("notes")), d.notes, { span: 4 }],
  ], { label: w("extras") });

  const papers = paperTicks(d, lang, blank);
  const paperQuestions = questionCells(d, lang, blank, "documents");
  const s4 = papers.length ? s.ticks(heading("s4"), papers, { cols: 2, open: blank }) : null;
  const s4More = any(paperQuestions) ? s.facts(paperQuestions, { label: s4 ? null : heading("s4") }) : null;

  const agree = (text, link = "") => ({ html: `${k.tick(!blank)}${k.esc(text)}${link ? ` <span class="muted">${k.esc(link)}</span>` : ""}` });
  const stamp = d.stamp_image || on("stamp");
  const reserve = blank ? PEN.sign : null;
  return s.print({
    title: TITLE[lang],
    number: blank ? "" : d.number,
    docTitle: `${TITLE[lang]} ${blank ? "" : d.number || ""}`.trim(),
    blocks: [
      blank ? s.text(null, [{ html: `${k.esc(w("intro"))}${d.link ? ` ${k.esc(w("online"))} <b>${k.esc(d.link)}</b>` : ""}` }])
        : s.facts([[w("date"), k.dateFmt(d.date)], [w("revision"), d.revision > 1 ? String(d.revision) : null]]),
      s1, s2, s3, extras, s4, s4More,
      s.text(heading("s5"), [
        { text: d.declaration },
        agree(w("accuracy")),
        agree(w("acceptTerms"), d.terms_url),
        agree(w("privacy")),
      ]),
      s.facts([
        cell(w("placeDate"), [d.place, k.dateFmt(d.signed_on || d.date)].filter(Boolean).join(", "), 2),
        cell(w("nameRole"), [sig.name, sig.role].filter(Boolean).join(", "), 2),
      ]),
      /* The signature and the stamp, side by side, as on the paper form. Signed,
       * the seal fills the first box; until then both are empty, so a printed
       * blank and an unsigned preview show where each goes. */
      s.sign([
        { title: w("signature"), seals: seals.map((x) => ({ ...x, reason: null })), hint: seals.length ? w("signedLine") : null, reserve },
        stamp ? { title: w("stamp"), image: d.stamp_image || null, reserve } : null,
      ]),
    ],
    foot: { verify, signed: seals.length > 0 },
    words: { page: w("page"), verifyAt: w("verifyAt") },
  }, cfg, entity);
}

const sampleData = {
  number: "AO-2026-0001", revision: 1, language: "en", date: "2026-12-18", supplier: COMPANY,
  company: {
    legal_name: "Exemple Transports SAS", trade_name: "Exemple", legal_form: "SAS", country: "FR", country_name: "France",
    address: "12 rue du Port, 13002 Marseille, France", register: "12345678900012", register_authority: "RCS Marseille",
    tax: "FR12345678901", website: "www.example.com", phone: "+33 4 91 00 00 00", email: "contact@example.com",
    representative: "Claire Martin, Présidente",
  },
  labels: { register: "SIREN or SIRET number", register_authority: "RCS or RNE, and city", tax: "Intra-community VAT number" },
  billing_address: "SAME",
  delivery_address: "Quai 4, 13002 Marseille, France",
  invoice_email: "factures@example.com",
  accounting: "Paul Petit, +33 4 91 00 00 01, paul@example.com",
  operations: "Lina Roy, lina@example.com",
  services: ["Sea freight", "Customs clearance"],
  notes: "",
  payment: { method: "TRANSFER", method_other: "", terms_days: 30, iban_display: "FR76 •••• •••• 0189", bic: "EXMPFRPPXXX", bank_name: "Banque Exemple" },
  payment_note: "Payment terms are agreed after our credit review. For established partners, we are also open to discussing arrangements that support your operations. Any arrangement is confirmed in writing.",
  signatory: { name: "Claire Martin", role: "Présidente", email: "claire@example.com", legal_representative: true },
  place: "Marseille", signed_on: "2026-12-18",
  declaration: "The signatory confirms that the information provided is accurate, declares that they are acting as a business for VAT purposes, and accepts the supplier's General Terms and Conditions.",
  documents: [{ kind: "REGISTER_EXTRACT", name: "kbis.pdf" }, { kind: "REPRESENTATIVE_ID", name: "id.pdf" }],
  seals: [],
};

/** The blank form, for printing: the same sheet with nothing filled in. */
function blankData({ language = "en", link = null, paymentNote = null, declaration = null, methods = null, form = null } = {}) {
  return {
    blank: true,
    language: LANGS.includes(language) ? language : "en",
    link,
    payment_note: paymentNote,
    declaration,
    methods,
    form,
    seals: [],
  };
}

const ACCOUNT_OPENING = {
  docType: "ACCOUNT_OPENING",
  title: { fr: TITLE.fr, en: TITLE.en },
  module: "master/client_application",
  fields: ["registrations by country", "payment request with its careful line", "documents checklist", "signature and stamp"],
  build,
  sampleData,
};

module.exports = { ACCOUNT_OPENING, TITLE, WORDS, build, sampleData, blankData, langOf };
