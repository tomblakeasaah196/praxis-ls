"use strict";
/**
 * The Account Opening Form B2B (owner, 18/12/2026): a company applies to become
 * a client through a link, signs with an emailed code, and the Clients approval
 * chain decides. It replaces the paper "Kundenstammdatenblatt / Fiche
 * d'ouverture de compte client B2B" Smart LS UG used, and keeps every field of
 * it except the one the owner reworded (the payment term is a request, read
 * with a careful line, never a promise).
 *
 * One definition for the API (the public form's adapter and the staff
 * settings), and the staff screens. The public website does not depend on this
 * package (public-web/eslint.config.js, D-1): it reads the same rules from the
 * API's form config, which serves them from here, so the website and the API
 * still cannot disagree.
 *
 * ── WHAT IS NOT HERE ────────────────────────────────────────────────────────
 *
 * Which documents are on file, whether the link is open, whether a similar
 * client exists, and whether SEPA is offered (the company's creditor ID) are
 * the SERVICE's: each needs the database.
 *
 * ── SHAPE HERE, WHAT IS REQUIRED IN THE COMPANY'S FORM ──────────────────────
 *
 * Since 23/12/2026 each company edits its form (rules/account-opening-form.js):
 * it takes fields off, renames them and adds its own. So `answers` below checks
 * only what is true of every form (what each answer looks like, and the few
 * nobody can take off), and `checkAnswers` adds what THIS company asks of THIS
 * country. `answersFor(layout)` is the two together.
 */

const { z } = require("zod");
const { sort } = require("./common");
const countries = require("../data/countries");
const formRules = require("../rules/account-opening-form");

/** The form speaks English, French and German (owner, 18/12/2026). */
const LANGUAGES = ["en", "fr", "de"];

/**
 * AWAITING_SIGNATURE  the answers are saved, the code is not yet entered
 * SUBMITTED           signed, the approval chain is deciding
 * RETURNED            sent back to the applicant with a reason, to correct and sign again
 * APPROVED            the client is active and the main contact invited to the portal
 * REJECTED            declined with a reason
 */
const STATUSES = ["AWAITING_SIGNATURE", "SUBMITTED", "RETURNED", "APPROVED", "REJECTED"];
/** The statuses an applicant may still change the answers in. */
const EDITABLE = ["AWAITING_SIGNATURE", "RETURNED"];

/** Section 4 of the paper form, plus a slot for anything else they want us to have.
 *  A company adds its own beside them (`D_…`, rules/account-opening-form.js). */
const DOCUMENT_KINDS = ["REGISTER_EXTRACT", "REPRESENTATIVE_ID", "TAX_COMPLIANCE", "POWER_OF_ATTORNEY", "SEPA_MANDATE", "OTHER"];

/** Section 3. SEPA direct debit is offered only by a company with a creditor ID. */
const PAYMENT_METHODS = ["TRANSFER", "SEPA_DEBIT", "PREPAYMENT", "OTHER"];

/** The longest payment term anybody may ask for, in days. A request, not an offer. */
const MAX_TERMS_DAYS = 120;

/** One file, decoded. The website's own number for an upload (website messages). */
const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
/** What a document may be: a scan, a photo or a PDF. */
const DOCUMENT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
/** A stamp is a picture placed beside the signature on the signed copy. */
const STAMP_MAX_BYTES = 1024 * 1024;

const L = (en, fr, de) => ({ en, fr, de });

/* ── The declaration (section 5) ─────────────────────────────────────────────
 *
 * Timothee's wording, in French and German as he wrote it, and the same in
 * English. The "acting as a business for VAT" clause is what reverse charge
 * rests on inside the EU, so an EU applicant signs the full sentence and
 * anyone else the sentence without it. Both are editable per company
 * (Clients › Account Opening Form › Settings); these are the defaults.
 */
const DEFAULT_DECLARATION_EU = L(
  "The signatory confirms that the information provided is accurate, declares that they are acting as a business for VAT purposes, and accepts the supplier's General Terms and Conditions.",
  "Le signataire certifie l'exactitude des renseignements fournis, déclare agir en qualité d'assujetti professionnel pour les besoins de la prestation et accepte les Conditions Générales de Vente / de Prestation de Services (CGV / AGB) du fournisseur.",
  "Die unterzeichnende Person bestätigt die Richtigkeit der Angaben, erklärt das Handeln als Unternehmer im Sinne des Umsatzsteuerrechts und erkennt die Allgemeinen Geschäftsbedingungen (AGB) des Auftragnehmers an.",
);
const DEFAULT_DECLARATION_OTHER = L(
  "The signatory confirms that the information provided is accurate and accepts the supplier's General Terms and Conditions.",
  "Le signataire certifie l'exactitude des renseignements fournis et accepte les Conditions Générales de Vente / de Prestation de Services (CGV / AGB) du fournisseur.",
  "Die unterzeichnende Person bestätigt die Richtigkeit der Angaben und erkennt die Allgemeinen Geschäftsbedingungen (AGB) des Auftragnehmers an.",
);

/**
 * The line under "Payment terms you would like" (owner, 18/12/2026: keep the
 * request, add a careful line). It opens the door to a conversation about
 * supporting a partner's operations without saying "credit", "prefinancing" or
 * a number of days, and it says plainly that nothing is agreed until it is in
 * writing, so the field can never be read as an acceptance.
 */
const DEFAULT_PAYMENT_NOTE = L(
  "Payment terms are agreed after our credit review. For established partners, we are also open to discussing arrangements that support your operations. Any arrangement is confirmed in writing.",
  "Les conditions de paiement sont convenues après notre étude de crédit. Pour nos partenaires établis, nous sommes également ouverts à des modalités qui accompagnent vos opérations. Tout accord est confirmé par écrit.",
  "Zahlungsbedingungen werden nach unserer Bonitätsprüfung vereinbart. Mit etablierten Partnern sprechen wir gern auch über Lösungen, die Ihre Abläufe unterstützen. Jede Vereinbarung wird schriftlich bestätigt.",
);

/* ── The company register and the tax number, by country ────────────────────
 *
 * The paper form hard-coded France (SIREN/SIRET, FR + 11 characters, RCS). The
 * client's country chooses instead: France asks for SIREN/SIRET and its RCS or
 * RNE, Germany for its Handelsregister number and Registergericht, an OHADA
 * state for RCCM and NIU, the United Kingdom for its Companies House number,
 * and anywhere else for a registration number and the authority that keeps it.
 *
 * Each rule: { kind, label {en,fr,de}, regex|null, placeholder, required,
 * authority: { label, placeholder, required } | null }. `kind` is what the
 * client's registration row is filed under; `kindOf(number)` refines it where
 * the number says more (a 14-digit French number is a SIRET, nine a SIREN).
 */
const EU = new Set(countries.EU);
const OHADA = new Set(countries.OHADA);
const ohadaRule = (kind) => countries.requirementsFor("CM").find((r) => r.kind === kind);

const REGISTER = {
  FR: {
    kind: "SIRET",
    label: L("SIREN or SIRET number", "N° SIREN / SIRET", "SIREN- oder SIRET-Nummer"),
    regex: "^(\\d{9}|\\d{14})$",
    placeholder: "123456789 00012",
    digitsOnly: true,
    required: true,
    authority: { label: L("RCS or RNE, and city", "RCS / RNE et ville", "RCS oder RNE, und Ort"), placeholder: "RCS Paris", required: true },
  },
  DE: {
    kind: "HRB",
    label: L("Commercial register number", "N° au registre du commerce", "Handelsregisternummer"),
    regex: "^(HRA|HRB|GnR|PR|VR|GsR) ?\\d{1,7}( ?[A-Z]{1,2})?$",
    placeholder: "HRB 123456",
    required: true,
    authority: { label: L("Register court", "Tribunal d'enregistrement", "Registergericht"), placeholder: "Amtsgericht Mannheim", required: true },
  },
  GB: {
    kind: "CRN",
    label: L("Companies House number", "N° Companies House", "Companies-House-Nummer"),
    regex: "^[A-Za-z0-9]{8}$",
    placeholder: "01234567",
    required: true,
    authority: null,
  },
};
const RCCM = ohadaRule("RCCM");
const OHADA_REGISTER = {
  kind: "RCCM",
  label: L("RCCM (trade register)", "RCCM (registre du commerce)", "RCCM (Handelsregister)"),
  regex: RCCM ? RCCM.regex : null,
  placeholder: RCCM ? RCCM.placeholder : "RC/DLA/2020/B/1234",
  required: true,
  authority: null,
};
const OTHER_REGISTER = {
  kind: "COMPANY_REGISTRATION",
  label: L("Company registration number", "N° d'immatriculation de la société", "Registernummer des Unternehmens"),
  regex: null,
  placeholder: "",
  required: true,
  authority: { label: L("Registry or authority", "Registre ou autorité", "Register oder Behörde"), placeholder: "", required: false },
};

/** The VAT number's shape in the EU: its own country prefix (Greece is EL). */
const VAT_PATTERN = {
  FR: "^FR[0-9A-HJ-NP-Z]{2}\\d{9}$",
  DE: "^DE\\d{9}$",
  AT: "^ATU\\d{8}$",
  BE: "^BE[01]\\d{9}$",
  NL: "^NL\\d{9}B\\d{2}$",
  IT: "^IT\\d{11}$",
  ES: "^ES[0-9A-Z]\\d{7}[0-9A-Z]$",
  LU: "^LU\\d{8}$",
  GR: "^EL\\d{9}$",
};
const vatPrefix = (code) => (code === "GR" ? "EL" : code);

function taxRules(code) {
  if (EU.has(code)) {
    return [{
      kind: "VAT",
      label: L("Intra-community VAT number", "N° de TVA intracommunautaire", "USt-IdNr."),
      regex: VAT_PATTERN[code] || `^${vatPrefix(code)}[A-Z0-9]{2,12}$`,
      placeholder: code === "FR" ? "FR12345678901" : code === "DE" ? "DE123456789" : `${vatPrefix(code)}…`,
      required: true,
    }];
  }
  if (OHADA.has(code)) {
    const niu = ohadaRule("NIU");
    return [{
      kind: "NIU",
      label: L("NIU (taxpayer number)", "NIU (numéro d'identifiant unique)", "NIU (Steuernummer)"),
      regex: niu ? niu.regex : null,
      placeholder: niu ? niu.placeholder : "",
      required: true,
    }];
  }
  if (code === "GB") {
    return [{ kind: "VAT", label: L("VAT number", "N° de TVA", "USt-Nummer"), regex: "^GB(\\d{9}|\\d{12})$", placeholder: "GB123456789", required: false }];
  }
  return [{ kind: "TAX_ID", label: L("Tax identification number", "Numéro d'identification fiscale", "Steuer-Identifikationsnummer"), regex: null, placeholder: "", required: false }];
}

/** The register and tax fields a company in `country` is asked for. */
function registerRules(country) {
  const code = String(country || "").toUpperCase();
  const register = REGISTER[code] || (OHADA.has(code) ? OHADA_REGISTER : OTHER_REGISTER);
  return { country: code, eu: EU.has(code), register, tax: taxRules(code) };
}

/** Is this an EU country (the VAT clause of the declaration applies)? */
const isEu = (country) => EU.has(String(country || "").toUpperCase());

/** A number as it is compared and filed: spaces and dots out, upper case. */
function normalizeNumber(value, { digitsOnly = false } = {}) {
  const s = String(value || "").trim().toUpperCase();
  if (digitsOnly) return s.replace(/[\s.\-/]/g, "");
  return s.replace(/\s+/g, " ").replace(/\./g, "");
}

/** The registration kind a number is filed under, refined by the number itself. */
function kindOf(rule, number) {
  if (!rule) return null;
  if (rule.kind === "SIRET") return String(number).length === 9 ? "SIREN" : "SIRET";
  if (rule.kind === "HRB") {
    const m = /^(HRA|HRB|GnR|PR|VR|GsR)/.exec(String(number));
    return m ? m[1].toUpperCase() : "HRB";
  }
  return rule.kind;
}

/* ── IBAN ─────────────────────────────────────────────────────────────────── */

/** An IBAN without its spaces, upper case. */
const normalizeIban = (v) => String(v || "").replace(/\s+/g, "").toUpperCase();

/** ISO 13616 mod-97: catches a mistyped digit before Finance ever sees it. */
function ibanValid(value) {
  const iban = normalizeIban(value);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const n = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of n) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

/** A BIC: bank, country, location and an optional branch. */
const BIC_RE = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

/* ── The answers ──────────────────────────────────────────────────────────── */

const blankToUndefined = (v) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const text = (max, message) => z.string(message ? { error: message } : undefined).trim().min(1, message || "Required").max(max);
const optionalText = (max) => z.preprocess(blankToUndefined, z.string().trim().max(max).optional());
const email = z.string().trim().toLowerCase().email("Enter a full email address, like name@company.com.").max(255);
const optionalEmail = z.preprocess(blankToUndefined, email.optional());
/** A phone in international format: the website sends it with its country code. */
const phone = z.preprocess(
  (v) => (typeof v === "string" ? v.replace(/[\s().-]/g, "") : v),
  z.string().regex(/^\+?\d{7,15}$/, "Enter a phone number with its country code, like +49 179 1234567."),
);
const optionalPhone = z.preprocess((v) => (typeof v === "string" && v.replace(/[\s().-]/g, "") === "" ? undefined : v), phone.optional());
const countryCode = z.string().trim().toUpperCase().length(2, "Choose a country");

const address = z.object({
  line1: text(200, "Enter the street and number"),
  line2: optionalText(200),
  postal_code: optionalText(20),
  city: text(120, "Enter the city"),
  country_code: countryCode,
}).strict();

const contact = z.object({
  name: text(160, "Enter a name"),
  email,
  phone: optionalPhone,
}).strict();

/** An address that is either "the registered office" or its own. */
const otherAddress = z.object({
  same_as_registered: z.boolean(),
  address: address.optional(),
}).strict().superRefine((v, ctx) => {
  if (!v.same_as_registered && !v.address) ctx.addIssue({ code: "custom", path: ["address"], message: "Enter the address" });
});

const registrationAnswer = z.object({
  number: optionalText(60),
  authority: optionalText(160),
}).strict();

const answers = z.object({
  language: z.enum(LANGUAGES),
  company: z.object({
    legal_name: text(200, "Enter the company's legal name"),
    trade_name: optionalText(200),
    legal_form: optionalText(120),
    /** The ISO 20275 / OHADA reference the picker chose, when it chose one. */
    legal_form_key: optionalText(60),
    country_code: countryCode,
    registered_address: address,
    register: registrationAnswer.default({}),
    tax: registrationAnswer.default({}),
    website: optionalText(200),
    phone: optionalPhone,
    email: optionalEmail,
    legal_representative: z.object({
      first_name: text(80, "Enter the first name"),
      last_name: text(80, "Enter the last name"),
      role: text(120, "Enter their position"),
    }).strict().optional(),
  }).strict(),
  billing: otherAddress.optional(),
  delivery: otherAddress.optional(),
  invoice_email: optionalEmail,
  contacts: z.object({
    accounting: contact.optional(),
    operations: contact.optional(),
  }).strict().default({}),
  /** What they would like us to do for them: optional, it helps the desk prepare. */
  services: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
  notes: optionalText(2000),
  payment: z.object({
    method: z.enum(PAYMENT_METHODS).optional(),
    method_other: optionalText(120),
    terms_days: z.preprocess(
      (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
      z.number().int().min(0).max(MAX_TERMS_DAYS, `At most ${MAX_TERMS_DAYS} days`).optional(),
    ),
    iban: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().transform(normalizeIban).optional()),
    bic: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : String(v).replace(/\s+/g, "").toUpperCase()), z.string().optional()),
    bank_name: optionalText(160),
  }).strict().default({}),
  signatory: z.object({
    full_name: text(160, "Enter your full name"),
    role: text(120, "Enter your position"),
    email,
    phone: optionalPhone,
    /** No = a power of attorney is required (section 4). */
    is_legal_representative: z.boolean(),
  }).strict(),
  /** "Ort" of "Ort und Datum": typed. The date is the moment they sign. */
  place: optionalText(120),
  /** The company's own questions, by id. Read against the form by `checkAnswers`. */
  extra: z.record(z.string().regex(formRules.QUESTION_ID_RE), z.union([z.string().max(2000), z.number(), z.boolean()]))
    .refine((v) => Object.keys(v).length <= formRules.MAX_QUESTIONS * 2, "Too many answers").optional(),
  consents: z.object({
    accuracy: z.literal(true, { error: "Confirm the information is accurate" }),
    terms: z.literal(true, { error: "Accept the terms to continue" }),
    privacy: z.literal(true, { error: "Accept how your data is used to continue" }),
  }).strict(),
}).strict().superRefine((v, ctx) => {
  // What is wrong whatever the form asks: a number that is not one.
  const rules = registerRules(v.company.country_code);
  const check = (rule, answer, path) => {
    const number = answer && answer.number ? normalizeNumber(answer.number, { digitsOnly: rule.digitsOnly }) : "";
    if (number && rule.regex && !new RegExp(rule.regex).test(number)) {
      ctx.addIssue({ code: "custom", path: [...path, "number"], message: rule.placeholder ? `Check the format, like ${rule.placeholder}` : "Check the format" });
    }
  };
  check(rules.register, v.company.register, ["company", "register"]);
  check(rules.tax[0], v.company.tax, ["company", "tax"]);
  const p = v.payment;
  if (p.method === "OTHER" && !p.method_other) ctx.addIssue({ code: "custom", path: ["payment", "method_other"], message: "Say how you would like to pay" });
  if (p.method === "SEPA_DEBIT" && !p.iban) ctx.addIssue({ code: "custom", path: ["payment", "iban"], message: "A direct debit needs the IBAN" });
  if (p.iban && !ibanValid(p.iban)) ctx.addIssue({ code: "custom", path: ["payment", "iban"], message: "This IBAN does not check out. Look for a mistyped character." });
  if (p.bic && !BIC_RE.test(p.bic)) ctx.addIssue({ code: "custom", path: ["payment", "bic"], message: "A BIC has 8 or 11 characters, like DEUTDEFFXXX" });
});

/** The answers with the register and tax numbers as they are filed. */
function normalizeAnswers(v) {
  const rules = registerRules(v.company.country_code);
  const fix = (rule, a) => (a && a.number ? { ...a, number: normalizeNumber(a.number, { digitsOnly: rule.digitsOnly }) } : a);
  return {
    ...v,
    company: { ...v.company, register: fix(rules.register, v.company.register), tax: fix(rules.tax[0], v.company.tax) },
  };
}

/* ── What this company asks ───────────────────────────────────────────────── */

/** The form an applicant from `country` is asked (null: not known, the printed blank). */
const resolveForm = (layout, country, { sepa = false } = {}) =>
  formRules.resolve(layout, country, { rules: country ? registerRules(country) : null, sepa });

/**
 * The answers without anything the form does not ask: a draft started before a
 * field was taken off, or a browser that sent it anyway. An answer nobody asked
 * for is not kept.
 */
function pruneAnswers(form, a) {
  const on = (key) => formRules.isOn(form, key);
  const without = (o, keys) => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => !keys.includes(k) && v !== undefined));
  const addr = (x) => (x ? without(x, [...(on("address.line2") ? [] : ["line2"]), ...(on("address.postal_code") ? [] : ["postal_code"])]) : undefined);
  const place = (x) => (x ? { ...x, ...(x.address ? { address: addr(x.address) } : {}) } : undefined);
  const c = a.company;
  const company = without(c, [
    ...["trade_name", "website", "phone", "email", "legal_representative"].filter((k) => !on(`company.${k}`)),
    ...(on("company.legal_form") ? [] : ["legal_form", "legal_form_key"]),
  ]);
  company.registered_address = addr(c.registered_address);
  company.register = on("company.register.number") ? without(c.register, on("company.register.authority") ? [] : ["authority"]) : {};
  company.tax = on("company.tax.number") ? { ...c.tax } : {};
  const extra = Object.fromEntries((form.questions || []).filter((q) => a.extra && a.extra[q.id] !== undefined).map((q) => [q.id, a.extra[q.id]]));
  const out = {
    ...a,
    company,
    billing: on("billing") ? place(a.billing) : undefined,
    delivery: on("delivery") ? place(a.delivery) : undefined,
    invoice_email: on("invoice_email") ? a.invoice_email : undefined,
    contacts: without(a.contacts, ["accounting", "operations"].filter((k) => !on(`contacts.${k}`))),
    services: on("services") ? a.services : [],
    notes: on("notes") ? a.notes : undefined,
    payment: without(a.payment, [
      ...(on("payment.method") ? [] : ["method", "method_other"]),
      ...["terms_days", "iban", "bic", "bank_name"].filter((k) => !on(`payment.${k}`)),
    ]),
    signatory: without(a.signatory, on("signatory.phone") ? [] : ["phone"]),
    place: on("place") ? a.place : undefined,
    extra: Object.keys(extra).length ? extra : undefined,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

/**
 * What is missing or wrong against the company's form: `[{ path, message }]`,
 * the paths being the answers' own, so the applicant sees the mark on the field.
 */
function checkAnswers(form, a) {
  const out = [];
  const miss = (path, message = "Required") => out.push({ path, message });
  const need = (key) => formRules.isRequired(form, key);
  const blank = (v) => v === undefined || v === null || (typeof v === "string" && !v.trim());
  const c = a.company;
  for (const k of ["trade_name", "legal_form", "website", "phone", "email"]) {
    if (need(`company.${k}`) && blank(c[k])) miss(["company", k]);
  }
  if (need("company.legal_representative") && !c.legal_representative) {
    for (const k of ["first_name", "last_name", "role"]) miss(["company", "legal_representative", k]);
  }
  if (need("company.register.number") && blank(c.register && c.register.number)) miss(["company", "register", "number"]);
  if (need("company.register.authority") && blank(c.register && c.register.authority)) miss(["company", "register", "authority"]);
  if (need("company.tax.number") && blank(c.tax && c.tax.number)) miss(["company", "tax", "number"]);
  const address = (x, path) => {
    if (!x) return;
    if (need("address.postal_code") && blank(x.postal_code)) miss([...path, "postal_code"], "Enter the postal code");
    if (need("address.line2") && blank(x.line2)) miss([...path, "line2"]);
  };
  address(c.registered_address, ["company", "registered_address"]);
  for (const k of ["billing", "delivery"]) {
    if (!formRules.isOn(form, k)) continue;
    if (!a[k]) miss([k]);
    else if (!a[k].same_as_registered) address(a[k].address, [k, "address"]);
  }
  if (need("invoice_email") && blank(a.invoice_email)) miss(["invoice_email"]);
  for (const k of ["accounting", "operations"]) {
    const who = a.contacts && a.contacts[k];
    if (need(`contacts.${k}`) && !who) for (const f of ["name", "email"]) miss(["contacts", k, f]);
  }
  if (need("services") && !(a.services && a.services.length)) miss(["services"]);
  if (need("notes") && blank(a.notes)) miss(["notes"]);
  const p = a.payment || {};
  if (formRules.isOn(form, "payment.method")) {
    if (!p.method) miss(["payment", "method"], "Choose how you would like to pay");
    else if (!form.payment_methods.includes(p.method)) miss(["payment", "method"], "Choose another payment method");
  }
  for (const k of ["terms_days", "iban", "bic", "bank_name"]) if (need(`payment.${k}`) && blank(p[k])) miss(["payment", k]);
  if (need("signatory.phone") && blank(a.signatory.phone)) miss(["signatory", "phone"]);
  if (need("place") && blank(a.place)) miss(["place"], "Enter the place of signature");
  for (const q of form.questions || []) {
    const r = formRules.readAnswer(q, a.extra && a.extra[q.id]);
    if (r.error) miss(["extra", q.id], r.error);
    else if (r.blank && q.required) miss(["extra", q.id]);
  }
  return out;
}

/** One company's answers, whole: the shape, then what its form asks of the applicant's country. */
const answersFor = (layout, opts = {}) => answers.superRefine((v, ctx) => {
  const form = resolveForm(layout, v.company.country_code, opts);
  for (const i of checkAnswers(form, pruneAnswers(form, normalizeAnswers(v)))) ctx.addIssue({ code: "custom", path: i.path, message: i.message });
});

/* ── The public calls ─────────────────────────────────────────────────────── */

/** The honeypot and the timing trap every public form carries (public_intake). */
const trap = {
  website_url: z.string().max(0).optional(),
  form_started_at: z.number().int().optional(),
};

/** Save the answers (a new application, or the corrections to a returned one).
 *  `form_version` is the form they were typed on: a form edited meanwhile is told apart from a mistake. */
const submit = z.object({ answers, form_version: z.number().int().min(1).optional(), ...trap }).strict();

/** One document, as the careers uploads send it: a data URL and its name. */
const documentUpload = z.object({
  kind: z.string().refine(formRules.isDocumentKey, "Unknown document"),
  filename: z.string().trim().min(1).max(200),
  data_url: z.string().min(20).max(Math.ceil(DOCUMENT_MAX_BYTES * 1.4) + 200),
}).strict();

/** Signing, step 1: the code goes to the signatory's email. */
const signStart = z.object({}).strict();

/** Signing, step 2: the code, the mark, and the optional stamp. */
const signComplete = z.object({
  code: z.string().trim().regex(/^\d{6}$/, "Enter the six-digit code"),
  preset_code: z.enum(["STAMP", "DRAWN"]),
  mark_image_b64: z.string().max(400000).nullable().optional(),
  stamp_image_b64: z.string().max(Math.ceil(STAMP_MAX_BYTES * 1.4)).nullable().optional(),
}).strict();

/* ── The staff calls ──────────────────────────────────────────────────────── */

const langText = (max) => z.object({
  en: optionalText(max),
  fr: optionalText(max),
  de: optionalText(max),
}).strict();

/* What a company changed from the standard form (rules/account-opening-form.js). */
const known = new Set(countries.CATALOGUE.map((c) => c.code));
const countryList = z.array(z.string().trim().toUpperCase().refine((c) => Boolean(formRules.COUNTRY_GROUPS[c]) || known.has(c), "Choose a country")).max(260);
const labelText = langText(120);
const named = {
  off: z.boolean().optional(),
  required: z.boolean().optional(),
  label: labelText.optional(),
  hint: langText(300).optional(),
  /** Asked only of applicants registered here. Empty: everybody. */
  countries: countryList.optional(),
  /** Called something else in some countries. */
  names: z.array(z.object({ countries: countryList.min(1, "Choose a country"), label: labelText }).strict()).max(20).optional(),
};
const unique = (key) => (list) => new Set(list.map((x) => x[key])).size === list.length;

const formLayout = z.object({
  fields: z.partialRecord(z.enum(formRules.FIELDS.map((f) => f.key)), z.object(named).strict()).optional(),
  documents: z.array(z.object({
    key: z.string().refine(formRules.isDocumentKey, "Unknown document"),
    /** The entry of the company's document list it is filed under. */
    type_id: z.string().guid().nullable().optional(),
    ...named,
  }).strict().superRefine((d, ctx) => {
    if (!formRules.DOCUMENT_BY_KEY.has(d.key) && !formRules.text(d.label)) ctx.addIssue({ code: "custom", path: ["label"], message: "Name the document" });
  })).max(formRules.MAX_DOCUMENTS + formRules.DOCUMENTS.length, `At most ${formRules.MAX_DOCUMENTS} documents of your own`).refine(unique("key"), "A document is listed twice").optional(),
  questions: z.array(z.object({
    id: z.string().regex(formRules.QUESTION_ID_RE),
    step: z.enum(formRules.STEPS),
    type: z.enum(formRules.QUESTION_TYPES),
    options: z.array(z.object({ id: z.string().regex(/^[a-z0-9_]{1,20}$/), label: labelText.refine((v) => Boolean(formRules.text(v)), "Name the choice") }).strict())
      .max(formRules.MAX_OPTIONS).refine(unique("id"), "A choice is listed twice").optional(),
    ...named,
    label: labelText.refine((v) => Boolean(formRules.text(v)), "Write the question"),
  }).strict().superRefine((q, ctx) => {
    if (q.type === "CHOICE" && (q.options || []).length < 2) ctx.addIssue({ code: "custom", path: ["options"], message: "Give at least two choices" });
  })).max(formRules.MAX_QUESTIONS, `At most ${formRules.MAX_QUESTIONS} questions`).refine(unique("id"), "A question is listed twice").optional(),
  payment_methods: z.array(z.enum(PAYMENT_METHODS)).min(1, "Offer at least one payment method").max(PAYMENT_METHODS.length).optional(),
}).strict().superRefine((v, ctx) => {
  for (const [key, f] of Object.entries(v.fields || {})) {
    const std = formRules.FIELD_BY_KEY.get(key);
    if (std && std.locked && (f.off || f.required === false || (f.countries && f.countries.length))) {
      ctx.addIssue({ code: "custom", path: ["fields", key], message: "An account cannot be opened without this answer, so it stays on the form" });
    }
  }
});

/** Clients › Account Opening Form › Form: publish a company's form. */
const publishForm = z.object({
  layout: formLayout,
  /** The version it was edited from: two people editing at once are told, not overwritten. */
  version: z.number().int().min(1),
}).strict();

/** Clients › Account Opening Form › Settings, one company's form. */
const formSettings = z.object({
  is_enabled: z.boolean().optional(),
  declaration_eu: langText(2000).optional(),
  declaration_other: langText(2000).optional(),
  payment_note: langText(1000).optional(),
  /** Who is emailed when an application arrives, beside the approval chain. */
  notify_emails: z.array(email).max(10).optional(),
  /** Colleagues told in the app, on their phone and by email (15750). */
  notify_user_ids: z.array(z.string().guid()).max(30).optional(),
  /** SEPA direct debit is offered only with the company's creditor ID. */
  sepa_creditor_id: z.preprocess(blankToUndefined, z.string().trim().toUpperCase().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{3}[A-Z0-9]{1,28}$/, "A SEPA creditor ID looks like DE98ZZZ09999999999").nullable().optional()),
  /** The website legal page the declaration's "terms" are. */
  terms_doc_key: z.preprocess(blankToUndefined, z.string().trim().max(80).nullable().optional()),
}).strict();

/** Send an application back to the applicant to correct. */
const returnForCorrections = z.object({
  reason: text(2000, "Say what needs correcting"),
}).strict();

const listQuery = z.object({
  status: z.enum([...STATUSES, "OPEN"]).optional(),
  entity_id: z.string().guid().optional(),
  sort,
}).strict();

// Named `exports.x =` assignments, NOT `module.exports = { x }` — see index.js.
exports.LANGUAGES = LANGUAGES;
exports.STATUSES = STATUSES;
exports.EDITABLE = EDITABLE;
exports.DOCUMENT_KINDS = DOCUMENT_KINDS;
exports.PAYMENT_METHODS = PAYMENT_METHODS;
exports.MAX_TERMS_DAYS = MAX_TERMS_DAYS;
exports.DOCUMENT_MAX_BYTES = DOCUMENT_MAX_BYTES;
exports.DOCUMENT_TYPES = DOCUMENT_TYPES;
exports.STAMP_MAX_BYTES = STAMP_MAX_BYTES;
exports.DEFAULT_DECLARATION_EU = DEFAULT_DECLARATION_EU;
exports.DEFAULT_DECLARATION_OTHER = DEFAULT_DECLARATION_OTHER;
exports.DEFAULT_PAYMENT_NOTE = DEFAULT_PAYMENT_NOTE;
exports.registerRules = registerRules;
exports.isEu = isEu;
exports.normalizeNumber = normalizeNumber;
exports.kindOf = kindOf;
exports.normalizeIban = normalizeIban;
exports.ibanValid = ibanValid;
exports.answers = answers;
exports.answersFor = answersFor;
exports.normalizeAnswers = normalizeAnswers;
exports.resolveForm = resolveForm;
exports.pruneAnswers = pruneAnswers;
exports.checkAnswers = checkAnswers;
exports.formLayout = formLayout;
exports.publishForm = publishForm;
exports.form = formRules;
exports.submit = submit;
exports.documentUpload = documentUpload;
exports.signStart = signStart;
exports.signComplete = signComplete;
exports.formSettings = formSettings;
exports.returnForCorrections = returnForCorrections;
exports.listQuery = listQuery;
