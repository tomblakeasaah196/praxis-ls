"use strict";
/**
 * Editing the Account Opening Form (owner, 23/12/2026): "default is what we
 * currently have, then any tenant can reduce", rename, and add their own.
 *
 * Each company (corporate entity) has one form. What it stores is only what it
 * CHANGED from the standard form (`layout`), so an empty layout is today's form
 * and a field added to the product later appears on every form by itself.
 *
 * ── TWO THINGS DECIDE WHAT AN APPLICANT IS ASKED ────────────────────────────
 *
 *   1. the company they apply to: its layout;
 *   2. the country they are registered in: every field, document and question
 *      may be limited to some countries, and may be called something else in
 *      some of them. Smart LS Cameroon asks a Cameroonian company for its tax
 *      compliance certificate (ACF) and never asks a French one.
 *
 * `resolve(layout, country)` puts the two together, once, for everybody: the
 * website draws what it returns, the API checks against it, the signed copy
 * prints it, and the editor previews it. Nothing else decides what is asked.
 *
 * ── WHAT CANNOT BE TAKEN OFF ────────────────────────────────────────────────
 *
 * `locked` fields are the ones an account cannot exist without: who the company
 * is and where, and who signs and where their code goes. They can be renamed.
 * The declaration and its ticks are not fields at all; their wording is the
 * company's own under Settings.
 */

const countries = require("../data/countries");
const { paperOf } = require("./same-paper");

const LANGS = ["en", "fr", "de"];
const L = (en, fr, de) => ({ en, fr, de });

/** The steps a field or a question sits on. The review is not one of them. */
const STEPS = ["company", "contacts", "payment", "documents"];

/** What a company may ask of its own. */
const QUESTION_TYPES = ["TEXT", "LONG_TEXT", "NUMBER", "DATE", "YES_NO", "CHOICE"];

const MAX_QUESTIONS = 20;
const MAX_DOCUMENTS = 20;
const MAX_OPTIONS = 20;

/* ── Countries ────────────────────────────────────────────────────────────── */

/** Groups a rule may name instead of listing every country in them. */
const COUNTRY_GROUPS = {
  OHADA: countries.OHADA,
  CEMAC: countries.CEMAC,
  EU: countries.EU,
};
const upper = (v) => String(v || "").trim().toUpperCase();

/** Is `code` in a list of country codes and groups? An empty list is everybody. */
function inCountries(list, code) {
  if (!Array.isArray(list) || !list.length) return true;
  const c = upper(code);
  return list.some((x) => (COUNTRY_GROUPS[x] ? COUNTRY_GROUPS[x].includes(c) : upper(x) === c));
}

/* ── The standard form ────────────────────────────────────────────────────── */

/**
 * Every built-in field, in the order it is asked. The names are the website's
 * own words (`site.accountOpening`), held equal by a test, so the editor shows
 * exactly what the applicant reads.
 *
 *   required   true | false | "COUNTRY" (the country's own rule decides)
 *   locked     always asked and always required
 *   always     answered by a switch, so "required" means nothing for it
 */
const FIELDS = [
  { key: "company.country_code", step: "company", locked: true, label: L("Country", "Pays", "Land") },
  { key: "company.legal_name", step: "company", locked: true, label: L("Legal Name", "Raison Sociale", "Firmenname") },
  { key: "company.trade_name", step: "company", required: false, label: L("Trade Name", "Nom Commercial", "Handelsname") },
  { key: "company.legal_form", step: "company", required: true, label: L("Legal Form", "Forme Juridique", "Rechtsform") },
  { key: "company.registered_address", step: "company", locked: true, label: L("Registered Office", "Siège Social", "Firmensitz") },
  { key: "address.line2", step: "company", required: false, label: L("Address Line 2", "Complément d’Adresse", "Adresszusatz") },
  { key: "address.postal_code", step: "company", required: true, label: L("Postal Code", "Code Postal", "PLZ") },
  { key: "company.register.number", step: "company", required: "COUNTRY", label: L("Company Register Number", "N° au Registre du Commerce", "Registernummer") },
  { key: "company.register.authority", step: "company", required: "COUNTRY", label: L("Register and Place", "Registre et Ville", "Register und Ort") },
  { key: "company.tax.number", step: "company", required: "COUNTRY", label: L("Tax or VAT Number", "N° Fiscal ou de TVA", "USt-IdNr. oder Steuernummer") },
  { key: "company.website", step: "company", required: false, label: L("Website", "Site Internet", "Website") },
  { key: "company.phone", step: "company", required: false, label: L("Phone", "Téléphone", "Telefon") },
  { key: "company.email", step: "company", required: false, label: L("General Email", "E-mail Général", "Allgemeine E-Mail") },
  { key: "company.legal_representative", step: "company", required: true, label: L("Legal Representative", "Représentant Légal", "Gesetzliche Vertretung") },

  { key: "billing", step: "contacts", always: true, required: true, label: L("Billing Address", "Adresse de Facturation", "Rechnungsadresse") },
  { key: "invoice_email", step: "contacts", required: true, label: L("Email for Invoices", "E-mail pour les Factures", "E-Mail-Adresse für Rechnungen") },
  { key: "delivery", step: "contacts", always: true, required: true, label: L("Place of Performance or Delivery", "Adresse d’Exécution ou de Livraison", "Leistungs- bzw. Lieferort") },
  { key: "contacts.accounting", step: "contacts", required: true, label: L("Accounting Contact", "Contact Comptabilité", "Buchhaltung") },
  { key: "contacts.operations", step: "contacts", required: true, label: L("Operations Contact", "Contact Opérationnel", "Operativer Kontakt") },
  { key: "services", step: "contacts", required: false, label: L("Services You Need", "Prestations Souhaitées", "Gewünschte Leistungen") },
  { key: "notes", step: "contacts", required: false, label: L("Anything We Should Know", "Informations Utiles", "Weitere Hinweise") },

  { key: "payment.method", step: "payment", always: true, required: true, label: L("Preferred Payment Method", "Mode de Règlement Souhaité", "Gewünschte Zahlungsart") },
  { key: "payment.terms_days", step: "payment", required: false, label: L("Payment Terms You Would Like", "Délai de Paiement Souhaité", "Gewünschtes Zahlungsziel") },
  { key: "payment.iban", step: "payment", required: false, label: L("IBAN", "IBAN", "IBAN") },
  { key: "payment.bic", step: "payment", required: false, label: L("BIC", "BIC", "BIC") },
  { key: "payment.bank_name", step: "payment", required: false, label: L("Bank Name", "Nom de la Banque", "Name der Bank") },

  { key: "signatory.full_name", step: "documents", locked: true, label: L("Full Name", "Nom Complet", "Vollständiger Name") },
  { key: "signatory.role", step: "documents", locked: true, label: L("Position", "Fonction", "Funktion") },
  { key: "signatory.email", step: "documents", locked: true, label: L("Email", "E-mail", "E-Mail") },
  { key: "signatory.phone", step: "documents", required: false, label: L("Phone", "Téléphone", "Telefon") },
  { key: "place", step: "documents", required: true, label: L("Place of Signature", "Lieu de Signature", "Ort der Unterschrift") },
  { key: "stamp", step: "documents", always: true, required: false, label: L("Company Stamp", "Cachet de l’Entreprise", "Firmenstempel") },
];
const FIELD_BY_KEY = new Map(FIELDS.map((f) => [f.key, f]));

/** The register extract under the name its country gives it. */
const REGISTER_EXTRACT_NAMES = [
  {
    countries: ["FR"],
    label: L("K-bis or RNE Extract", "Extrait K-bis ou RNE", "K-bis- oder RNE-Auszug"),
    hint: L("Less than 3 months old.", "De moins de 3 mois.", "Nicht älter als 3 Monate."),
  },
  {
    countries: ["DE", "AT"],
    label: L("Commercial Register Extract", "Extrait du Registre du Commerce", "Handelsregisterauszug"),
    hint: L("Your Handelsregisterauszug, less than 3 months old.", "Votre Handelsregisterauszug, de moins de 3 mois.", "Nicht älter als 3 Monate."),
  },
  {
    countries: ["GB"],
    label: L("Companies House Extract", "Extrait de Companies House", "Companies-House-Auszug"),
    hint: L("Less than 3 months old.", "De moins de 3 mois.", "Nicht älter als 3 Monate."),
  },
  {
    countries: ["OHADA"],
    label: L("RCCM Extract", "Extrait RCCM", "RCCM-Auszug"),
    hint: L("Your trade register extract, less than 3 months old.", "De moins de 3 mois.", "Auszug aus dem Handelsregister, nicht älter als 3 Monate."),
  },
];

/**
 * The papers the standard form asks for. `type` is the entry of the company's
 * own document list (party_document_type) each is filed under on the client.
 * `when: "OTHER_SIGNATORY"` asks only when somebody else than the legal
 * representative signs.
 */
const DOCUMENTS = [
  {
    key: "REGISTER_EXTRACT", type: "BUSINESS_LICENSE", required: true, names: REGISTER_EXTRACT_NAMES,
    label: L("Extract From the Company Register", "Extrait du Registre du Commerce", "Handelsregisterauszug"),
    hint: L(
      "Less than 3 months old: a K-bis, a Handelsregisterauszug or an RCCM extract.",
      "De moins de 3 mois : un K-bis, un extrait RNE ou un extrait RCCM.",
      "Nicht älter als 3 Monate: Handelsregisterauszug, K-bis oder RCCM-Auszug.",
    ),
  },
  {
    key: "REPRESENTATIVE_ID", type: "IDENTIFICATION", required: true,
    label: L("Legal Representative's ID", "Pièce d’Identité du Représentant Légal", "Ausweis der gesetzlichen Vertretung"),
    hint: L("Passport or national ID card, both sides.", "Passeport ou carte d’identité, recto et verso.", "Reisepass oder Personalausweis, Vorder- und Rückseite."),
  },
  {
    // Required of a company registered in Cameroon, and of nobody else (owner,
    // 26/12/2026). A company changes that on its own form like any other line.
    key: "TAX_COMPLIANCE", type: "FISCAL_COMPLIANCE", required: true, countries: ["CM"],
    label: L("Tax Compliance Certificate (ACF)", "Attestation de Conformité Fiscale (ACF)", "Steuerliche Unbedenklichkeitsbescheinigung (ACF)"),
    hint: L("Issued by your tax office and still valid.", "Délivrée par votre centre des impôts et en cours de validité.", "Von Ihrem Finanzamt ausgestellt und noch gültig."),
  },
  {
    key: "POWER_OF_ATTORNEY", type: "POWER_OF_ATTORNEY", required: true, when: "OTHER_SIGNATORY",
    label: L("Power of Attorney", "Délégation de Pouvoir", "Vollmacht"),
    hint: L(
      "Needed because the signatory is not the legal representative.",
      "Nécessaire car le signataire n’est pas le représentant légal.",
      "Erforderlich, da die unterzeichnende Person nicht die gesetzliche Vertretung ist.",
    ),
  },
  {
    key: "OTHER", type: "OTHER", required: false, multiple: true,
    label: L("Other Documents", "Autres Documents", "Weitere Unterlagen"),
    hint: L("Anything else you would like us to have.", "Tout autre document utile.", "Alles Weitere, das wir haben sollten."),
  },
];
const DOCUMENT_BY_KEY = new Map(DOCUMENTS.map((d) => [d.key, d]));

/** The entry of the shipped document list a paper of the form is: a standard one's own, or the one a company's is another name of. */
function paperType(d) {
  const std = DOCUMENT_BY_KEY.get(d.key);
  return std ? std.type : LANGS.map((l) => paperOf(d.label && d.label[l])).find(Boolean) || null;
}

/**
 * Every paper the form asks for: those the company listed, in its order, and the
 * standard ones it says nothing about, each after the one it follows on the
 * standard form (and after the company's own that stand there). A standard paper
 * the company already asks for under a name of its own is not asked twice.
 */
function withStandard(listed) {
  const out = [...(Array.isArray(listed) ? listed : [])];
  DOCUMENTS.forEach((std, i) => {
    if (out.some((d) => paperType(d) === std.type)) return;
    const before = DOCUMENTS.slice(0, i).reverse().map((d) => out.findIndex((x) => x.key === d.key)).find((at) => at >= 0);
    let at = before === undefined ? out.length : before + 1;
    while (at < out.length && !DOCUMENT_BY_KEY.has(out[at].key)) at += 1;
    out.splice(at, 0, { key: std.key });
  });
  return out;
}

/**
 * Names, in the form's three languages, for the entries of the document list
 * Praxis ships (its own names are one language and written for staff). A
 * company's own entries start from the name it gave them.
 */
const KNOWN_DOCUMENTS = {
  FISCAL_COMPLIANCE: (({ label, hint, countries: only }) => ({ label, hint, countries: only }))(DOCUMENT_BY_KEY.get("TAX_COMPLIANCE")),
  TAXPAYER_CARD: {
    label: L("Taxpayer Card", "Carte de Contribuable", "Steuerkarte"),
    hint: L("The card or certificate that shows your tax number.", "La carte ou l’attestation qui porte votre numéro fiscal.", "Die Karte oder Bescheinigung mit Ihrer Steuernummer."),
  },
  BANK_RIB: {
    label: L("Bank Details Certificate", "Relevé d’Identité Bancaire (RIB)", "Bankverbindungsnachweis"),
    hint: L("Issued by your bank.", "Délivré par votre banque.", "Von Ihrer Bank ausgestellt."),
  },
  INSURANCE: { label: L("Insurance Certificate", "Attestation d’Assurance", "Versicherungsnachweis") },
  TAX_RESIDENCY_CERTIFICATE: { label: L("Tax Residency Certificate", "Attestation de Résidence Fiscale", "Ansässigkeitsbescheinigung") },
  CONTRACT: { label: L("Signed Contract", "Contrat Signé", "Unterschriebener Vertrag") },
};

const DOCUMENT_KEY_RE = /^D_[A-Z0-9]{6,12}$/;
const QUESTION_ID_RE = /^q_[a-z0-9]{6,12}$/;
const isDocumentKey = (k) => DOCUMENT_BY_KEY.has(k) || DOCUMENT_KEY_RE.test(String(k || ""));

/* ── Words ────────────────────────────────────────────────────────────────── */

/** `{en, fr, de}` with only the languages that say something, or null. */
function text(v) {
  if (!v || typeof v !== "object") return null;
  const out = {};
  for (const l of LANGS) if (typeof v[l] === "string" && v[l].trim()) out[l] = v[l].trim();
  return Object.keys(out).length ? out : null;
}

/** A text in one language, or in the first language it was written in. */
function say(v, lang) {
  if (!v) return "";
  return v[lang] || v.en || v.fr || v.de || "";
}

/**
 * A company's name for something the standard form has. A language it left empty
 * keeps the standard name in that language ("" here), so renaming a field in
 * French does not put French on the English form.
 */
const renamed = (v, lang) => (v && v[lang]) || "";

/** What a thing is called for a country: the country's own name, else the one for everybody. */
function nameFor(own, code) {
  const by = code && Array.isArray(own && own.names) ? own.names.find((n) => Array.isArray(n.countries) && n.countries.length && inCountries(n.countries, code)) : null;
  const here = by ? text(by.label) : null;
  const all = text(own && own.label);
  return here || all ? { ...(all || {}), ...(here || {}) } : null;
}

/* ── The form one applicant is asked ──────────────────────────────────────── */

/**
 * The form a company registered in `country` is asked, from the company's
 * layout. `country` null is "not known yet" (the printed blank): everything the
 * form could ask, each limited item carrying the countries it is for.
 *
 * `rules` is the country's register and tax rules (registerRules): a field the
 * country decides is required when the country requires it, and the register's
 * place is asked only where a country has one.
 *
 * A label is null where the company did not rename anything, so the website goes
 * on using its own words (which the company may have reworded in its site copy).
 */
function resolve(layout, country, { rules = null, sepa = false } = {}) {
  const own = layout && typeof layout === "object" ? layout : {};
  const code = country ? upper(country) : null;
  const asked = (x) => !(x && x.off) && (code === null || inCountries(x && x.countries, code));
  const limited = (x) => (code === null && x && Array.isArray(x.countries) && x.countries.length ? x.countries : null);

  const fields = {};
  for (const f of FIELDS) {
    const o = (own.fields && own.fields[f.key]) || {};
    let on = f.locked ? true : asked(o);
    let required = f.required;
    if (required === "COUNTRY") {
      const rule = !rules ? null : f.key === "company.tax.number" ? rules.tax && rules.tax[0] : f.key === "company.register.authority" ? rules.register && rules.register.authority : rules.register;
      if (rules && !rule) on = false;
      required = rule ? Boolean(rule.required) : true;
    }
    if (f.locked) required = true;
    else if (!f.always && typeof o.required === "boolean") required = o.required;
    fields[f.key] = { on, required: on && required, label: nameFor(o, code), hint: text(o.hint), ...(limited(o) ? { countries: limited(o) } : {}) };
  }
  // A register's place says nothing without the number it goes with.
  if (!fields["company.register.number"].on) fields["company.register.authority"].on = false;

  const documents = [];
  for (const d of withStandard(own.documents)) {
    const std = DOCUMENT_BY_KEY.get(d.key);
    // A standard paper may be of some countries only, until the company says
    // otherwise (an empty list is everybody).
    const o = std && std.countries && !Array.isArray(d.countries) ? { ...d, countries: std.countries } : d;
    if (!asked(o)) continue;
    if (!std && !text(o.label)) continue;
    // The standard paper's own country name, under anything the company wrote.
    const stdHere = std && std.names && code ? std.names.find((n) => inCountries(n.countries, code)) : null;
    const mine = nameFor(o, code);
    documents.push({
      key: o.key,
      type: std ? std.type : null,
      type_id: o.type_id || null,
      required: typeof o.required === "boolean" ? o.required : std ? std.required : true,
      multiple: Boolean(std && std.multiple),
      when: (std && std.when) || null,
      label: stdHere ? { ...stdHere.label, ...(mine || {}) } : mine,
      hint: text(o.hint) || (stdHere ? stdHere.hint : null),
      ...(limited(o) ? { countries: limited(o) } : {}),
    });
  }

  const questions = (Array.isArray(own.questions) ? own.questions : [])
    .filter((q) => asked(q) && text(q.label))
    .map((q) => ({
      id: q.id, step: q.step, type: q.type, required: Boolean(q.required), label: nameFor(q, code), hint: text(q.hint),
      ...(q.type === "CHOICE" ? { options: (q.options || []).filter((x) => text(x.label)).map((x) => ({ id: x.id, label: text(x.label) })) } : {}),
      ...(limited(q) ? { countries: limited(q) } : {}),
    }));

  // A direct debit is a mandate on an IBAN: without the field, it is not offered.
  const chosen = Array.isArray(own.payment_methods) && own.payment_methods.length ? own.payment_methods : null;
  const payment_methods = !fields["payment.method"].on
    ? []
    : ["TRANSFER", "SEPA_DEBIT", "PREPAYMENT", "OTHER"].filter((m) => (!chosen || chosen.includes(m)) && (m !== "SEPA_DEBIT" || (sepa && fields["payment.iban"].on)));
  // Every method this company picked is unavailable here: a transfer always is.
  if (fields["payment.method"].on && !payment_methods.length) payment_methods.push("TRANSFER");

  return { country: code, fields, documents, questions, payment_methods };
}

/** Is a field asked, on a resolved form? A form not given asks everything. */
const isOn = (form, key) => !form || !form.fields || !form.fields[key] || form.fields[key].on !== false;
const isRequired = (form, key) => Boolean(form && form.fields && form.fields[key] && form.fields[key].on && form.fields[key].required);

/** The papers this applicant is asked for: a power of attorney only when somebody else signs. */
function documentsFor(form, answers) {
  const rep = !(answers && answers.signatory && answers.signatory.is_legal_representative === false);
  return ((form && form.documents) || []).filter((d) => d.when !== "OTHER_SIGNATORY" || !rep);
}
/** The papers that must be there before the application can be signed. */
const requiredDocuments = (form, answers) => documentsFor(form, answers).filter((d) => d.required).map((d) => d.key);

/** What a step still asks. An empty step is left out of the form. */
function stepHas(form, step) {
  if (step === "company" || step === "documents") return true;
  if (FIELDS.some((f) => f.step === step && isOn(form, f.key))) return true;
  return ((form && form.questions) || []).some((q) => q.step === step);
}

/* ── The answers to a company's own questions ─────────────────────────────── */

const YES = L("Yes", "Oui", "Ja");
const NO = L("No", "Non", "Nein");
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function realDay(v) {
  const m = ISO_DAY.exec(String(v));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/**
 * One answer, read against its question: `{ blank }`, `{ error }` or
 * `{ value, shown }`, `shown` being what a person reads (day-first, the
 * option's own words), in each language where it differs.
 */
function readAnswer(q, raw) {
  if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) return { blank: true };
  if (q.type === "YES_NO") {
    if (typeof raw !== "boolean") return { error: "Choose yes or no" };
    return { value: raw, shown: raw ? YES : NO };
  }
  if (q.type === "NUMBER") {
    const n = typeof raw === "number" ? raw : Number(String(raw).replace(/\s+/g, "").replace(",", "."));
    if (!Number.isFinite(n) || Math.abs(n) > 1e15) return { error: "Enter a number" };
    return { value: n, shown: { en: String(n), fr: String(n).replace(".", ","), de: String(n).replace(".", ",") } };
  }
  if (q.type === "DATE") {
    if (!realDay(raw)) return { error: "Enter a date" };
    const [y, m, d] = String(raw).split("-");
    return { value: String(raw), shown: { en: `${d}/${m}/${y}` } };
  }
  if (q.type === "CHOICE") {
    const o = (q.options || []).find((x) => x.id === raw);
    return o ? { value: o.id, shown: o.label } : { error: "Choose one" };
  }
  const s = String(raw).trim();
  if (s.length > (q.type === "LONG_TEXT" ? 2000 : 300)) return { error: "This answer is too long" };
  return { value: s, shown: { en: s } };
}

/**
 * The answers to a company's own questions, as they are frozen on the
 * application: the question as it was asked, and the answer as it reads. A
 * question renamed or removed later must not change what was signed.
 */
function frozenAnswers(form, extra) {
  const out = [];
  for (const q of (form && form.questions) || []) {
    const r = readAnswer(q, extra && extra[q.id]);
    if (r.value === undefined) continue;
    out.push({ id: q.id, step: q.step, type: q.type, label: q.label, value: r.value, shown: r.shown });
  }
  return out;
}

exports.LANGS = LANGS;
exports.STEPS = STEPS;
exports.QUESTION_TYPES = QUESTION_TYPES;
exports.MAX_QUESTIONS = MAX_QUESTIONS;
exports.MAX_DOCUMENTS = MAX_DOCUMENTS;
exports.MAX_OPTIONS = MAX_OPTIONS;
exports.COUNTRY_GROUPS = COUNTRY_GROUPS;
exports.FIELDS = FIELDS;
exports.FIELD_BY_KEY = FIELD_BY_KEY;
exports.DOCUMENTS = DOCUMENTS;
exports.DOCUMENT_BY_KEY = DOCUMENT_BY_KEY;
exports.KNOWN_DOCUMENTS = KNOWN_DOCUMENTS;
exports.DOCUMENT_KEY_RE = DOCUMENT_KEY_RE;
exports.QUESTION_ID_RE = QUESTION_ID_RE;
exports.isDocumentKey = isDocumentKey;
exports.withStandard = withStandard;
exports.paperType = paperType;
exports.paperOf = paperOf;
exports.inCountries = inCountries;
exports.text = text;
exports.say = say;
exports.renamed = renamed;
exports.resolve = resolve;
exports.isOn = isOn;
exports.isRequired = isRequired;
exports.documentsFor = documentsFor;
exports.requiredDocuments = requiredDocuments;
exports.stepHas = stepHas;
exports.readAnswer = readAnswer;
exports.frozenAnswers = frozenAnswers;
