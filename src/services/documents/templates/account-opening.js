/**
 * The Account Opening Form B2B (15620), as a sheet: the BLANK form for anyone
 * who insists on paper, and the FILLED copy of an application, which carries
 * the applicant's seal once they have signed with their emailed code.
 *
 * ── WHAT IT REPLACES ──────────────────────────────────────────────────────
 *
 * Smart LS UG's "Kundenstammdatenblatt (B2B) / Fiche d'ouverture de compte
 * client B2B", section for section: the company and its registrations, the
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
 * and a blank form is printed in the language asked for. The kit speaks only
 * English and French, so every word here comes from this file's own WORDS and
 * reaches the kit already resolved.
 */
"use strict";
const k = require("./kit");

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
  returnLine: L(
    "Please return this form completed and signed, with the supporting documents.",
    "Merci de retourner cette fiche dûment complétée et signée avec les pièces justificatives.",
    "Bitte senden Sie dieses Formular ausgefüllt und unterschrieben mit den Nachweisen zurück.",
  ),
  signedLine: L(
    "Signed electronically with a code sent to the signatory's email address.",
    "Signée électroniquement avec un code envoyé à l'adresse e-mail du signataire.",
    "Elektronisch unterschrieben mit einem an die E-Mail-Adresse der unterzeichnenden Person gesendeten Code.",
  ),
};

const LANGS = ["en", "fr", "de"];
/** The sheet's language: the application's own, else the one the kit was asked for. */
const langOf = (d, cfg) => (LANGS.includes(d && d.language) ? d.language : cfg && cfg.language === "fr" ? "fr" : "en");
/** A word as the kit takes it: both keys the same string, so the kit prints it whatever it thinks the language is. */
const as = (s) => ({ en: s, fr: s });

/** A ruled empty line to write on, for the blank form. */
const writeLine = '<div style="height:7mm"></div>';

function filledOrBlank(blank, value) {
  if (blank) return [writeLine, { html: true }];
  return [value === null || value === undefined || value === "" ? "" : String(value)];
}

/** One row of the facts grid: [label, value, opts]. */
const row = (w, blank, value) => {
  const [v, opt] = filledOrBlank(blank, value);
  return opt ? [as(w), v, opt] : [as(w), v];
};

/** The payment method, ticked: every choice on paper, the chosen one when filled. */
function methodHtml(d, lang, blank) {
  const methods = d.methods && d.methods.length ? d.methods : ["TRANSFER", "SEPA_DEBIT", "PREPAYMENT", "OTHER"];
  const chosen = d.payment && d.payment.method;
  return methods.map((m) => {
    const label = WORDS[m][lang] + (m === "OTHER" && !blank && chosen === "OTHER" && d.payment.method_other ? `: ${d.payment.method_other}` : "");
    return `<span style="margin-right:5mm">${k.tick(!blank && chosen === m)} ${k.esc(label)}</span>`;
  }).join("");
}

function documentsHtml(d, lang, blank) {
  const kinds = ["REGISTER_EXTRACT", "REPRESENTATIVE_ID", "POWER_OF_ATTORNEY", "SEPA_MANDATE"];
  const sent = new Map((Array.isArray(d.documents) ? d.documents : []).map((x) => [x.kind, x]));
  const lines = kinds.map((kind) => {
    const on = !blank && sent.has(kind);
    const name = on && sent.get(kind).name ? ` <span class="muted">(${k.esc(sent.get(kind).name)})</span>` : "";
    return `<div class="clause">${k.tick(on)}<span class="tx">${k.esc(WORDS[kind][lang])}${name}</span></div>`;
  });
  const others = !blank ? (Array.isArray(d.documents) ? d.documents : []).filter((x) => x.kind === "OTHER") : [];
  for (const o of others) lines.push(`<div class="clause">${k.tick(true)}<span class="tx">${k.esc(o.name || WORDS.OTHER[lang])}</span></div>`);
  return lines.join("");
}

function build(d, cfg, entity, verify) {
  const lang = langOf(d, cfg);
  const w = (key) => WORDS[key][lang];
  const blank = d.blank === true;
  const c = d.company || {};
  const pay = d.payment || {};
  const sig = d.signatory || {};
  const seals = Array.isArray(d.seals) ? d.seals : [];
  const title = TITLE[lang];
  const labels = d.labels || {};

  const meta = blank ? [] : [[as(w("date")), k.dateFmt(d.date)], d.revision > 1 ? [as(w("revision")), String(d.revision)] : null];

  const intro = blank
    ? `<p class="muted">${k.esc(w("intro"))}${d.link ? ` ${k.esc(w("online"))} <b>${k.esc(d.link)}</b>` : ""}</p>`
    : "";

  const s1 = k.section(as(w("s1")), k.factsGrid([
    row(w("legalName"), blank, c.legal_name),
    row(w("tradeName"), blank, c.trade_name),
    row(w("legalForm"), blank, c.legal_form),
    row(w("country"), blank, c.country_name || c.country),
    row(w("office"), blank, c.address),
    row(labels.register || w("register"), blank, c.register),
    row(labels.register_authority || w("registerAuthority"), blank, c.register_authority),
    row(labels.tax || w("tax"), blank, c.tax),
    row(w("website"), blank, c.website),
    row(w("phone"), blank, c.phone),
    row(w("email"), blank, c.email),
    row(w("representative"), blank, c.representative),
  ], { language: "en" }), cfg);

  const sameOr = (v) => (v === "SAME" ? w("sameOffice") : v);
  const s2 = k.section(as(w("s2")), k.factsGrid([
    row(w("billing"), blank, sameOr(d.billing_address)),
    row(w("delivery"), blank, sameOr(d.delivery_address)),
    row(w("invoiceEmail"), blank, d.invoice_email),
    row(w("accounting"), blank, d.accounting),
    row(w("operations"), blank, d.operations),
  ], { language: "en" }), cfg);

  const termsValue = blank ? null : (pay.terms_days !== null && pay.terms_days !== undefined && pay.terms_days !== "" ? `${pay.terms_days} ${w("days")}` : "");
  const note = d.payment_note ? `<p class="muted" style="margin-top:2mm">${k.esc(d.payment_note)}</p>` : "";
  const s3 = k.section(as(w("s3")), [
    `<div class="box">${methodHtml(d, lang, blank)}</div>`,
    k.factsGrid([
      // Blank, the line is for a number of days, as on the paper sheet ("____ Tage").
      blank ? [as(w("terms")), `<div class="muted" style="height:7mm;display:flex;align-items:flex-end;justify-content:flex-end">${k.esc(w("days"))}</div>`, { html: true }] : [as(w("terms")), termsValue],
      row(w("iban"), blank, pay.iban_display),
      row(w("bic"), blank, [pay.bic, pay.bank_name].filter(Boolean).join(", ")),
    ], { language: "en" }),
    note,
  ].join(""), cfg);

  const extras = !blank && ((Array.isArray(d.services) && d.services.length) || d.notes)
    ? k.section(as(w("extras")), k.factsGrid([
      [as(w("services")), (d.services || []).join(", ")],
      d.notes ? [as(w("notes")), d.notes] : null,
    ], { language: "en" }), cfg)
    : "";

  const s4 = k.section(as(w("s4")), `<div class="box">${documentsHtml(d, lang, blank)}</div>`, cfg);

  const ticks = [
    `<div class="clause">${k.tick(!blank)}<span class="tx">${k.esc(w("accuracy"))}</span></div>`,
    `<div class="clause">${k.tick(!blank)}<span class="tx">${k.esc(w("acceptTerms"))}${d.terms_url ? ` <span class="muted">${k.esc(d.terms_url)}</span>` : ""}</span></div>`,
    `<div class="clause">${k.tick(!blank)}<span class="tx">${k.esc(w("privacy"))}</span></div>`,
  ].join("");
  const declaration = d.declaration ? `<p>${k.esc(d.declaration)}</p>` : "";
  const placeDate = blank ? "" : [d.place, k.dateFmt(d.signed_on || d.date)].filter(Boolean).join(", ");
  const nameRole = blank ? "" : [sig.name, sig.role].filter(Boolean).join(", ");
  const s5 = k.section(as(w("s5")), [
    `<div class="box">${declaration}${ticks}</div>`,
    k.factsGrid([
      row(w("placeDate"), blank, placeDate),
      row(w("nameRole"), blank, nameRole),
    ], { language: "en" }),
  ].join(""), cfg);

  /* The signature and the stamp, side by side, as on the paper form. Signed,
   * the seal fills the first box; until then both are ruled, empty wells, so a
   * printed blank and an unsigned preview show where each goes. */
  const sigBox = seals.length
    ? k.signStrip(seals.map((s) => ({ title: as(w("signature")), html: k.sealBlock({ ...s, reason: null }, cfg, { titled: true }) })), cfg)
    : `<div class="sig"><div class="b"><div class="ln">${k.esc(w("signature").toUpperCase())}</div></div>`
      + `<div class="b">${d.stamp_image ? `<img src="${k.esc(d.stamp_image)}" alt="" style="max-height:24mm;max-width:60mm">` : ""}<div class="ln">${k.esc(w("stamp").toUpperCase())}</div></div></div>`;
  const stampAfterSeal = seals.length && d.stamp_image
    ? `<div class="sig"><div class="b"><img src="${k.esc(d.stamp_image)}" alt="" style="max-height:24mm;max-width:60mm"><div class="ln">${k.esc(w("stamp").toUpperCase())}</div></div></div>`
    : "";

  const closing = `<p class="muted">${k.esc(blank ? w("returnLine") : seals.length ? w("signedLine") : "")}</p>`;

  const html = [
    k.standardHead(entity, cfg, { title: as(title), number: blank ? "" : d.number, meta }),
    // A section is not cut in two at a page's foot (QA 18/12/2026: the papers
    // list began on page 1 and ended on page 2); the next page takes it whole.
    intro, s1, ...[s2, s3, extras, s4].map((x) => (x ? `<div style="break-inside:avoid;page-break-inside:avoid">${x}</div>` : "")),
    // The declaration and the boxes it is signed in stay on one sheet: a
    // heading at the foot of page 1 and its signature on page 2 is the page
    // that gets separated from the rest.
    `<div style="break-inside:avoid;page-break-inside:avoid">${s5}${sigBox}${stampAfterSeal}${closing}</div>`,
    // One QR per page (§3.12a): the seal carries it once the applicant signs.
    k.standardFoot(entity, cfg, seals.length ? null : verify, { provenance: title }),
  ].join("");
  return k.shell(`${title} ${blank ? "" : d.number || ""}`.trim(), html, cfg);
}

const sampleData = {
  number: "AO-2026-0001", revision: 1, language: "en", date: "2026-12-18", supplier: "Smart Logistics & Services UG",
  company: {
    legal_name: "Acme Transports SAS", trade_name: "Acme", legal_form: "SAS", country: "FR", country_name: "France",
    address: "12 rue du Port, 13002 Marseille, France", register: "12345678900012", register_authority: "RCS Marseille",
    tax: "FR12345678901", website: "www.acme.fr", phone: "+33 4 91 00 00 00", email: "contact@acme.fr",
    representative: "Claire Martin, Présidente",
  },
  labels: { register: "SIREN or SIRET number", register_authority: "RCS or RNE, and city", tax: "Intra-community VAT number" },
  billing_address: "SAME",
  delivery_address: "Quai 4, 13002 Marseille, France",
  invoice_email: "factures@acme.fr",
  accounting: "Paul Petit, +33 4 91 00 00 01, paul@acme.fr",
  operations: "Lina Roy, lina@acme.fr",
  services: ["Sea freight", "Customs clearance"],
  notes: "",
  payment: { method: "TRANSFER", method_other: "", terms_days: 30, iban_display: "FR76 •••• •••• 0189", bic: "BNPAFRPPXXX", bank_name: "BNP Paribas" },
  payment_note: "Payment terms are agreed after our credit review. For established partners, we are also open to discussing arrangements that support your operations. Any arrangement is confirmed in writing.",
  signatory: { name: "Claire Martin", role: "Présidente", email: "claire@acme.fr", legal_representative: true },
  place: "Marseille", signed_on: "2026-12-18",
  declaration: "The signatory confirms that the information provided is accurate, declares that they are acting as a business for VAT purposes, and accepts the supplier's General Terms and Conditions.",
  documents: [{ kind: "REGISTER_EXTRACT", name: "kbis.pdf" }, { kind: "REPRESENTATIVE_ID", name: "id.pdf" }],
  seals: [],
};

/** The blank form, for printing: the same sheet with nothing filled in. */
function blankData({ language = "en", link = null, paymentNote = null, declaration = null, methods = null } = {}) {
  return {
    blank: true,
    language: LANGS.includes(language) ? language : "en",
    link,
    payment_note: paymentNote,
    declaration,
    methods,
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
