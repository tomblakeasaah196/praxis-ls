"use strict";

/**
 * The dynamic fields a contract's wording can name, and where each one's value
 * comes from.
 *
 * ── ONE VALUE, THREE PLACES IT CAN COME FROM ───────────────────────────────
 *
 * A field resolves, first match wins, from:
 *
 *   1. what was typed on THIS contract (`hr_contract.fields`, or the contract's
 *      own column for the terms other screens read: job title, salary, dates,
 *      place of work, classification, notice, probation);
 *   2. the record it naturally belongs to: the employee file, the corporate
 *      entity, its legal representative, the tenant's contract defaults;
 *   3. a default, for the few fields that have a sensible one (40 hours, a day
 *      and a half of leave, twelve months of non-compete).
 *
 * Typing a value on a contract never writes it back to the employee file. A
 * contract records what was agreed; the employee file records what is true now,
 * and the two are allowed to differ (a renewal at a new salary is drafted
 * before the raise reaches payroll).
 *
 * ── AND THEN IT STOPS MOVING ───────────────────────────────────────────────
 *
 * At ISSUE every value is resolved one last time and frozen into
 * `hr_contract.fields` (`fields_frozen_at`). From then on the document is
 * rendered from that snapshot alone, so correcting a typo in an employee's
 * address next year does not rewrite a contract both parties signed.
 *
 * ── DISPLAY ────────────────────────────────────────────────────────────────
 *
 * Every value is printed for a person: dates long and day first ("16 June
 * 2025", "1er juin 2025"), money grouped with spaces like every other paper
 * ("250 000 XAF") with its amount in words beside it, a decimal comma in
 * French. Never ISO, never a raw code.
 */

const NBSP = " ";

const MONTHS = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  fr: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
};

/** `2025-06-16` → `16 June 2025` / `16 juin 2025`; the first is `1er` in French. */
function longDate(iso, lang) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoOf(iso) || "");
  if (!m) return null;
  const day = Number(m[3]);
  const month = MONTHS[lang === "fr" ? "fr" : "en"][Number(m[2]) - 1];
  const d = lang === "fr" && day === 1 ? "1er" : String(day);
  return `${d}${NBSP}${month}${NBSP}${m[1]}`;
}

/** A Date, a `YYYY-MM-DD` string or a timestamp string, as `YYYY-MM-DD`. */
function isoOf(v) {
  if (!v) return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const pad = (n) => String(n).padStart(2, "0");
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  }
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v));
  return m ? m[1] : null;
}

/**
 * The mark a contract carries among its frozen values once its figures are
 * grouped with spaces.
 *
 * What is frozen is raw, and the wording is merged again every time the
 * contract is printed or a signature on it is checked: what was signed has to
 * read the same for ever, down to a comma. English contracts grouped thousands
 * with one until every paper took the space (26/12/2026). So one issued without
 * this mark keeps its comma, and no release date is ever compared.
 */
const SPACED = "_spaced_figures";
const separatorOf = (contract, lang) =>
  (lang === "en" && contract && contract.fields_frozen_at && !(contract.fields || {})[SPACED] ? "," : NBSP);

/** `250000` → `250 000` in both languages, as every paper prints it (non-breaking, so a figure never wraps). */
function grouped(value, lang, separator = NBSP) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const whole = Math.trunc(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, separator);
  const frac = Math.abs(n) % 1 ? (lang === "fr" ? "," : ".") + String(Math.round((Math.abs(n) % 1) * 100)).padStart(2, "0") : "";
  return `${n < 0 ? "-" : ""}${whole}${frac}`;
}

/** `1.5` → `1,5` in French. */
const decimal = (n, lang) => (lang === "fr" ? String(n).replace(".", ",") : String(n));

const CFA = { en: ["CFA franc", "CFA francs"], fr: ["franc CFA", "francs CFA"] };
/** One of it, and several. */
const CURRENCY_WORDS = {
  XAF: CFA,
  XOF: CFA,
  EUR: { en: ["euro", "euros"], fr: ["euro", "euros"] },
  USD: { en: ["US dollar", "US dollars"], fr: ["dollar américain", "dollars américains"] },
};

/** `250000, XAF` → `two hundred fifty thousand CFA francs`. */
function amountInWords(value, currency, lang) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  // The kit is the one implementation of numbers in words the invoices and
  // POs print, so the contract and the payslip can never spell a figure two
  // ways. Required lazily: nothing else in this module needs the kit.
  const { words, wordsWithUnit, unitFor } = require("../../../../services/documents/templates/kit");
  const l = lang === "fr" ? "fr" : "en";
  const body = words(Math.round(n), l, 0).toLowerCase();
  const unit = unitFor(n, (CURRENCY_WORDS[currency] || {})[l] || currency || "", l);
  return wordsWithUnit(body, unit, l).trim();
}

/** A count with its unit: `90 days`, `1 month`, `3 mois`. */
function duration(amount, unit, lang) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return null;
  const units = {
    days: { en: ["day", "days"], fr: ["jour", "jours"] },
    months: { en: ["month", "months"], fr: ["mois", "mois"] },
  };
  const u = (units[unit] || units.days)[lang === "fr" ? "fr" : "en"];
  return `${decimal(n, lang)}${NBSP}${n === 1 ? u[0] : u[1]}`;
}

/**
 * Whole months between two ISO dates, or null when the term is not a whole
 * number of months. The end date is the LAST day worked, so "1 July to 30 June"
 * is twelve months: the day after the end is the anniversary of the start.
 */
function wholeMonths(fromIso, toIso) {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoOf(fromIso) || "");
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoOf(toIso) || "");
  if (!a || !b) return null;
  const next = new Date(Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]) + 1));
  const months = (next.getUTCFullYear() - Number(a[1])) * 12 + (next.getUTCMonth() - (Number(a[2]) - 1));
  if (months <= 0) return null;
  const anniversary = new Date(Date.UTC(Number(a[1]), Number(a[2]) - 1 + months, Number(a[3])));
  return anniversary.getTime() === next.getTime() ? months : null;
}

function daysBetween(fromIso, toIso) {
  const a = isoOf(fromIso);
  const b = isoOf(toIso);
  if (!a || !b) return null;
  const d = (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000;
  return Number.isFinite(d) ? d + 1 : null;
}

const MARITAL = {
  SINGLE: { en: "Single", fr: ["Célibataire", "Célibataire"] },
  MARRIED: { en: "Married", fr: ["Marié", "Mariée"] },
  DIVORCED: { en: "Divorced", fr: ["Divorcé", "Divorcée"] },
  WIDOWED: { en: "Widowed", fr: ["Veuf", "Veuve"] },
  SEPARATED: { en: "Separated", fr: ["Séparé", "Séparée"] },
  COHABITING: { en: "Living with a partner", fr: ["En concubinage", "En concubinage"] },
};

const SMALL = {
  en: ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"],
  fr: ["aucun", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix"],
};

function familyStatus(e, lang) {
  const m = MARITAL[String(e.marital_status || "").toUpperCase()];
  const female = String(e.gender || "").toUpperCase() === "FEMALE";
  const status = m ? (lang === "fr" ? m.fr[female ? 1 : 0] : m.en) : null;
  const n = e.dependent_children === null || e.dependent_children === undefined ? null : Number(e.dependent_children);
  let kids = null;
  if (n !== null && Number.isFinite(n) && n > 0) {
    const word = SMALL[lang === "fr" ? "fr" : "en"][n] || String(n);
    kids = lang === "fr" ? `${word} enfant${n > 1 ? "s" : ""}` : `${word} ${n > 1 ? "children" : "child"}`;
  }
  if (status && kids) return lang === "fr" ? `${status}, ${kids}` : `${status} with ${kids}`;
  if (status) return status;
  if (kids) return lang === "fr" ? `${kids[0].toUpperCase()}${kids.slice(1)}` : `${kids[0].toUpperCase()}${kids.slice(1)}`;
  return null;
}

const NATIONALITY = {
  CM: { en: "Cameroonian", fr: "Camerounaise" },
  GA: { en: "Gabonese", fr: "Gabonaise" },
  CG: { en: "Congolese", fr: "Congolaise" },
  CD: { en: "Congolese", fr: "Congolaise" },
  TD: { en: "Chadian", fr: "Tchadienne" },
  CF: { en: "Central African", fr: "Centrafricaine" },
  GQ: { en: "Equatorial Guinean", fr: "Équato-guinéenne" },
  NG: { en: "Nigerian", fr: "Nigériane" },
  FR: { en: "French", fr: "Française" },
  GB: { en: "British", fr: "Britannique" },
  US: { en: "American", fr: "Américaine" },
  CI: { en: "Ivorian", fr: "Ivoirienne" },
  SN: { en: "Senegalese", fr: "Sénégalaise" },
};

function nationality(v, lang) {
  if (!v) return null;
  const code = String(v).trim().toUpperCase();
  const hit = NATIONALITY[code];
  return hit ? hit[lang === "fr" ? "fr" : "en"] : String(v).trim();
}

const ID_TYPES = {
  CNI: { en: "National ID card", fr: "CNI" },
  NATIONAL_ID: { en: "National ID card", fr: "CNI" },
  PASSPORT: { en: "Passport", fr: "Passeport" },
  RESIDENCE_PERMIT: { en: "Residence permit", fr: "Carte de séjour" },
  OTHER: { en: "Identity document", fr: "Pièce d'identité" },
};

function idDocument(e, lang) {
  if (!e.id_document_number) return null;
  const t = ID_TYPES[String(e.id_document_type || "").trim().toUpperCase().replace(/\s+/g, "_")];
  const label = t ? t[lang === "fr" ? "fr" : "en"] : (e.id_document_type || (lang === "fr" ? "Pièce d'identité" : "Identity document"));
  return `${label} ${lang === "fr" ? "n°" : "No."}${NBSP}${e.id_document_number}`;
}

/** `CM` in the contract's own language: Cameroon, Cameroun. Null for what is not a country code. */
function countryName(code, lang) {
  const c = String(code || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return null;
  try {
    return new Intl.DisplayNames([lang === "fr" ? "fr" : "en"], { type: "region" }).of(c) || null;
  } catch {
    /* @silent:expected: a code Intl does not know is printed as it is stored. */
    return null;
  }
}

/** The registered office on one line, its country in words; the plain line when there is no address row. */
function registeredOffice(entity, lang) {
  const { addressLine } = require("../../../master/entity-letterhead.service");
  return addressLine(entity.registered_office, { countryName, language: lang }) || entity.address;
}

/** The last four characters of an account: a contract travels by email. */
function maskedBank(e) {
  const b = (e && e.bank_block) || {};
  const n = String(b.account_number || b.iban || b.account || "").replace(/\s+/g, "");
  const bank = b.bank_name || b.bank || null;
  if (!n) return bank;
  return [bank, n.length > 4 ? `····${NBSP}${n.slice(-4)}` : n].filter(Boolean).join(" ");
}

const SALUTATION = { MR: "Monsieur", MRS: "Madame", MS: "Madame", DR: "Docteur", PROF: "Professeur" };

function salutation(e) {
  const c = SALUTATION[String(e.civility || "").toUpperCase()];
  if (c) return c;
  const g = String(e.gender || "").toUpperCase();
  if (g === "MALE") return "Monsieur";
  if (g === "FEMALE") return "Madame";
  return "Madame, Monsieur";
}

/** A per-language setting: either one string or `{ en, fr }`. */
function perLang(v, lang) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "object") return v[lang] || v.en || v.fr || null;
  return String(v);
}

const FEE_BASIS = {
  MONTH: { en: "per month", fr: "par mois" },
  DAY: { en: "per day worked", fr: "par jour travaillé" },
  TOTAL: { en: "for the whole engagement", fr: "pour l'ensemble de la mission" },
};

/* ── the catalog ─────────────────────────────────────────────────────────────
 *
 * `column`  the hr_contract column that holds the value typed on a contract,
 *           for the terms other screens read (lapsing, renewal, payroll).
 *           Everything else is typed into `hr_contract.fields`.
 * `from`    the value on its home record, `(ctx, lang) => raw`.
 * `fallback` the default when neither has one.
 * `computed` derived from other fields; never typed.
 * `format`  raw → the words printed, `(raw, lang, ctx) => string`.
 */

const L = (en, fr) => ({ en, fr });

const FIELDS = [
  /* the company */
  { key: "company_name", group: "company", type: "text", label: L("Company Name", "Raison sociale"), from: (c) => c.entity.legal_name },
  { key: "company_legal_form", group: "company", type: "text", label: L("Legal Form", "Forme juridique"), from: (c) => c.entity.legal_form },
  { key: "company_rccm", group: "company", type: "text", label: L("Trade Register (RCCM)", "RCCM"), from: (c) => c.entity.rccm },
  { key: "company_niu", group: "company", type: "text", label: L("Taxpayer Number (NIU)", "NIU"), from: (c) => c.entity.niu },
  { key: "company_address", group: "company", type: "text", label: L("Registered Office", "Siège social"), from: (c, lang) => registeredOffice(c.entity, lang) },
  { key: "company_cnps", group: "company", type: "text", label: L("Employer CNPS Number", "N° employeur CNPS"), from: (c) => c.entity.cnps },
  { key: "representative_name", group: "company", type: "text", label: L("Signing For the Company", "Signataire pour la société"), from: (c) => c.representative && c.representative.full_name },
  { key: "representative_title", group: "company", type: "text", label: L("Signatory's Title", "Qualité du signataire"), from: (c) => c.representative && c.representative.title, fallback: (lang) => (lang === "fr" ? "Représentant légal" : "Legal Representative") },
  { key: "collective_agreement", group: "company", type: "text", label: L("Collective Agreement", "Convention collective"), from: (c, lang) => perLang(c.config.collective_agreement, lang), fallback: (lang) => (lang === "fr" ? "la convention collective applicable" : "the applicable collective agreement") },
  { key: "signing_place", group: "company", type: "text", label: L("Place of Signature", "Lieu de signature"), from: (c) => c.entity.registered_city },

  /* the employee */
  { key: "employee_name", group: "employee", type: "text", label: L("Full Name", "Nom complet"), from: (c) => c.employee.full_name },
  { key: "birth_date", group: "employee", type: "date", label: L("Date of Birth", "Date de naissance"), from: (c) => isoOf(c.employee.date_of_birth) },
  { key: "birth_place", group: "employee", type: "text", label: L("Place of Birth", "Lieu de naissance"), from: (c) => c.employee.place_of_birth },
  { key: "nationality", group: "employee", type: "text", label: L("Nationality", "Nationalité"), from: (c, lang) => nationality(c.employee.nationality, lang) },
  { key: "residence", group: "employee", type: "text", label: L("Residing At", "Domicile"), from: (c) => [c.employee.residence_address, c.employee.residence_city].filter(Boolean).join(", ") || null },
  { key: "id_number", group: "employee", type: "text", label: L("Identity Document", "Pièce d'identité"), from: (c, lang) => idDocument(c.employee, lang) },
  { key: "family_status", group: "employee", type: "text", label: L("Family Status", "Situation de famille"), from: (c, lang) => familyStatus(c.employee, lang) },
  { key: "employee_phone", group: "employee", type: "text", label: L("Phone Number", "Téléphone"), from: (c) => c.employee.phone_mobile },
  { key: "employee_email", group: "employee", type: "text", label: L("Email Address", "Adresse électronique"), from: (c) => c.employee.email || c.employee.personal_email },
  { key: "bank_account", group: "employee", type: "text", label: L("Bank Account", "Compte bancaire"), from: (c) => maskedBank(c.employee) },
  { key: "employee_cnps", group: "employee", type: "text", label: L("CNPS Number", "N° CNPS"), from: (c) => c.employee.cnps_number },
  { key: "staff_no", group: "employee", type: "text", label: L("Staff Number", "Matricule"), from: (c) => c.employee.staff_no },
  { key: "employee_salutation", group: "employee", type: "text", label: L("Salutation", "Formule d'appel"), from: (c) => salutation(c.employee) },

  /* the position */
  { key: "job_title", group: "position", type: "text", column: "job_title", label: L("Job Title", "Poste"), from: (c) => c.employee.job_title },
  { key: "department", group: "position", type: "text", label: L("Department", "Service"), from: (c) => c.employee.department },
  { key: "reports_to", group: "position", type: "text", label: L("Reports To", "Rattachement"), from: (c) => c.employee.manager_job_title },
  { key: "place_of_work", group: "position", type: "text", column: "place_of_work", label: L("Place of Work", "Lieu de travail"), from: (c) => c.employee.place_of_work },
  { key: "professional_category", group: "position", type: "text", column: "professional_category", label: L("Classification", "Classification") },
  { key: "duties", group: "position", type: "markdown", label: L("Main Duties", "Missions principales") },

  /* the term */
  { key: "effective_on", group: "term", type: "date", column: "effective_on", label: L("Start Date", "Date d'effet") },
  { key: "end_on", group: "term", type: "date", column: "end_on", label: L("End Date", "Date de fin") },
  { key: "term_length", group: "term", type: "text", computed: true, label: L("Length of Term", "Durée du contrat"), compute: (v, lang) => {
    if (!v.effective_on || !v.end_on) return null;
    const months = wholeMonths(v.effective_on, v.end_on);
    if (months) return duration(months, "months", lang);
    return duration(daysBetween(v.effective_on, v.end_on), "days", lang);
  } },
  { key: "probation", group: "term", type: "probation", column: "probation", label: L("Probationary Period", "Période d'essai"), from: (c) => (c.employee.probation_months ? { amount: Number(c.employee.probation_months), unit: "months" } : null) },
  { key: "notice", group: "term", type: "days", column: "notice_days", label: L("Notice Period", "Préavis") },
  { key: "contract_date", group: "term", type: "date", computed: true, label: L("Date of Signature", "Date de signature"), compute: (v, _lang, c) => c.issued_on || c.today },

  /* the pay */
  { key: "gross_salary", group: "pay", type: "money", column: "gross_salary", label: L("Gross Monthly Salary", "Salaire mensuel brut"), from: (c) => (c.employee.base_salary === null || c.employee.base_salary === undefined ? null : Number(c.employee.base_salary)) },
  { key: "gross_salary_words", group: "pay", type: "text", computed: true, label: L("Salary in Words", "Salaire en lettres"), compute: (v, lang, c) => (v.gross_salary === null || v.gross_salary === undefined ? null : amountInWords(v.gross_salary, c.currency, lang)) },
  { key: "weekly_hours", group: "pay", type: "decimal", label: L("Hours per Week", "Heures par semaine"), from: (c) => c.config.weekly_hours, fallback: () => 40 },
  { key: "leave_days_per_month", group: "pay", type: "decimal", label: L("Leave Days per Month", "Jours de congé par mois"), from: (c) => c.config.leave_days_per_month, fallback: () => 1.5 },

  /* protective terms */
  { key: "non_compete_months", group: "other", type: "integer", label: L("Non-Compete Months", "Durée de non-concurrence (mois)"), fallback: () => 12 },
  { key: "non_compete_area", group: "other", type: "text", label: L("Non-Compete Area", "Zone de non-concurrence"), fallback: (lang) => (lang === "fr" ? "la ville où le Salarié a exercé en dernier lieu" : "the city where the Employee last worked") },

  /* internship */
  { key: "school_name", group: "internship", type: "text", label: L("School or University", "Établissement"), fallback: (lang) => (lang === "fr" ? "son établissement d'enseignement" : "their place of study") },
  { key: "supervisor", group: "internship", type: "text", label: L("Internship Supervisor", "Maître de stage"), from: (c) => c.employee.manager_name },
  { key: "objectives", group: "internship", type: "markdown", label: L("Internship Objectives", "Objectifs du stage") },

  /* consultancy */
  { key: "scope", group: "consultancy", type: "markdown", label: L("Services", "Prestations") },
  { key: "fee_basis", group: "consultancy", type: "select", options: Object.keys(FEE_BASIS), optionLabels: FEE_BASIS, label: L("Fee Basis", "Base des honoraires"), fallback: () => "MONTH" },
  { key: "payment_days", group: "consultancy", type: "integer", label: L("Payment Terms (Days)", "Délai de paiement (jours)"), fallback: () => 30 },

  /* amendment */
  { key: "amended_contract_number", group: "amendment", type: "text", computed: true, label: L("Contract Amended", "Contrat modifié"), compute: (_v, _l, c) => (c.amended && (c.amended.doc_number || null)) },
  { key: "amended_contract_date", group: "amendment", type: "date", computed: true, label: L("Date of That Contract", "Date de ce contrat"), compute: (_v, _l, c) => (c.amended && isoOf(c.amended.signed_on || c.amended.effective_on)) },
  { key: "new_end_on", group: "amendment", type: "date", label: L("New End Date", "Nouvelle date de fin") },
  { key: "other_changes", group: "amendment", type: "markdown", label: L("Other Changes", "Autres modifications") },
  { key: "changes", group: "amendment", type: "markdown", computed: true, label: L("Changes", "Modifications"), compute: (v, lang, c) => amendmentChanges(v, lang, c) },

  /* letters */
  { key: "offer_valid_until", group: "letter", type: "date", label: L("Offer Valid Until", "Offre valable jusqu'au"), fallback: (_l, c) => addDaysIso(c.today, 14) },
  { key: "termination_reason", group: "letter", type: "markdown", label: L("Reason for Termination", "Motif de la rupture") },
];

const BY_KEY = new Map(FIELDS.map((f) => [f.key, f]));

function addDaysIso(iso, days) {
  const d = isoOf(iso);
  if (!d) return null;
  const t = new Date(Date.parse(`${d}T00:00:00Z`) + days * 86400000);
  return t.toISOString().slice(0, 10);
}

/**
 * What an amendment changes, as a bullet list, computed rather than typed.
 *
 * Compares the terms on the amendment with the contract it amends. Typing the
 * list by hand is how an avenant comes to announce a raise its own salary line
 * does not contain.
 */
const CHANGE_LABEL = {
  job_title: L("Position", "Poste"),
  gross_salary: L("Gross monthly salary", "Salaire mensuel brut"),
  place_of_work: L("Place of work", "Lieu de travail"),
  professional_category: L("Classification", "Classification"),
  notice: L("Notice period", "Préavis"),
  new_end_on: L("End date", "Date de fin"),
};

function amendmentChanges(v, lang, c) {
  const a = c.amended;
  const lines = [];
  const l = lang === "fr" ? "fr" : "en";
  const was = l === "fr" ? "auparavant" : "previously";
  const colon = l === "fr" ? `${NBSP}:` : ":";
  if (a) {
    const pairs = [
      ["job_title", v.job_title, a.job_title, (x) => x],
      ["gross_salary", v.gross_salary, a.gross_salary === null || a.gross_salary === undefined ? null : Number(a.gross_salary), (x) => `${grouped(x, l)}${NBSP}${c.currency}`],
      ["place_of_work", v.place_of_work, a.place_of_work, (x) => x],
      ["professional_category", v.professional_category, a.professional_category, (x) => x],
      ["notice", v.notice, a.notice_days, (x) => duration(x, "days", l)],
      ["new_end_on", v.new_end_on, isoOf(a.end_on), (x) => longDate(x, l)],
    ];
    for (const [key, now, before, fmt] of pairs) {
      if (now === null || now === undefined || now === "") continue;
      if (String(now) === String(before ?? "")) continue;
      const head = `**${CHANGE_LABEL[key][l]}**${colon} ${fmt(now)}`;
      lines.push(before === null || before === undefined || before === "" ? `- ${head}` : `- ${head} (${was} ${fmt(before)})`);
    }
  }
  const other = v.other_changes ? String(v.other_changes).trim() : "";
  if (!lines.length && !other) return null;
  return [lines.join("\n"), other].filter(Boolean).join("\n\n");
}

/** How a raw value of this field is printed. */
function format(field, raw, lang, ctx) {
  if (raw === null || raw === undefined || raw === "") return null;
  const l = lang === "fr" ? "fr" : "en";
  switch (field.type) {
    case "date": return longDate(raw, l);
    case "money": {
      const g = grouped(raw, l, separatorOf(ctx && ctx.contract, l));
      return g === null ? null : `${g}${NBSP}${(ctx && ctx.currency) || "XAF"}`;
    }
    case "decimal": return decimal(raw, l);
    case "integer": return String(Math.trunc(Number(raw)));
    case "days": return duration(raw, "days", l);
    case "probation": return raw && typeof raw === "object" ? duration(raw.amount, raw.unit, l) : null;
    case "select": return (field.optionLabels && field.optionLabels[raw] && field.optionLabels[raw][l]) || String(raw);
    default: return String(raw).trim() || null;
  }
}

/** A contract's column value for a column-backed field, in the field's raw shape. */
function columnValue(field, contract) {
  if (field.column === "probation") {
    if (contract.probation_days) return { amount: Number(contract.probation_days), unit: "days" };
    if (contract.probation_months) return { amount: Number(contract.probation_months), unit: "months" };
    return null;
  }
  const v = contract[field.column];
  if (v === null || v === undefined || v === "") return null;
  if (field.type === "date") return isoOf(v);
  if (field.type === "money" || field.type === "days" || field.type === "integer" || field.type === "decimal") return Number(v);
  return v;
}

/** Where a field's value lives when it was not typed on the contract. */
const SETTINGS_KEYS = new Set(["collective_agreement", "weekly_hours", "leave_days_per_month"]);
function homeOf(f) {
  if (SETTINGS_KEYS.has(f.key)) return "settings";
  if (f.group === "company") return "company";
  return "employee";
}

const blank = (v) => v === null || v === undefined || (typeof v === "string" && !v.trim());

/**
 * Every field's value for this contract, in one language.
 *
 * `ctx` is what `hr_contract.repo.engineContext` loads: `{ contract, employee,
 * entity, representative, config, amended, today, issued_on, currency }`.
 *
 * Returns `{ [key]: { raw, text, source, editable } }` where `source` is one of
 * `contract` (typed on this contract), `employee`, `company`, `settings`,
 * `default`, `computed` or `frozen`, and `text` is what the document prints,
 * null when there is nothing to print.
 */
function resolve(ctx, lang) {
  const l = lang === "fr" ? "fr" : "en";
  const contract = ctx.contract || {};
  const typed = (contract.fields && typeof contract.fields === "object") ? contract.fields : {};
  const frozen = Boolean(contract.fields_frozen_at);
  const out = {};
  const raw = {};

  for (const f of FIELDS) {
    if (f.computed) continue;
    let value = null;
    let source = null;
    if (frozen && Object.prototype.hasOwnProperty.call(typed, f.key)) {
      value = typed[f.key];
      source = "frozen";
    } else if (f.column) {
      value = columnValue(f, contract);
      if (!blank(value)) source = "contract";
    } else if (!blank(typed[f.key])) {
      value = typed[f.key];
      source = "contract";
    }
    if (blank(value) && !frozen && f.from) {
      try {
        value = f.from(ctx, l);
      } catch {
        /* @silent:expected: a field reads optional facts off records that may
           not be loaded (a contract with no employee yet). The field is then
           simply unfilled, which the review reports as missing. */
        value = null;
      }
      if (!blank(value)) source = homeOf(f);
    }
    if (blank(value) && !frozen && f.fallback) {
      value = f.fallback(l, ctx);
      if (!blank(value)) source = "default";
    }
    raw[f.key] = blank(value) ? null : value;
    out[f.key] = { raw: raw[f.key], text: null, source: blank(value) ? null : source, editable: true };
  }

  for (const f of FIELDS) {
    if (!f.computed) continue;
    let value = null;
    if (frozen && Object.prototype.hasOwnProperty.call(typed, f.key)) value = typed[f.key];
    else value = f.compute(raw, l, ctx);
    raw[f.key] = blank(value) ? null : value;
    out[f.key] = { raw: raw[f.key], text: null, source: blank(value) ? null : (frozen ? "frozen" : "computed"), editable: false };
  }

  for (const f of FIELDS) {
    const r = out[f.key];
    r.text = f.type === "markdown" ? (blank(r.raw) ? null : String(r.raw).trim()) : format(f, r.raw, l, ctx);
  }
  return out;
}

/** The snapshot frozen into `hr_contract.fields` at ISSUE: every raw value, and how its figures read. */
function snapshot(resolved) {
  const out = { [SPACED]: true };
  for (const [k, v] of Object.entries(resolved)) if (v.raw !== null && v.raw !== undefined) out[k] = v.raw;
  return out;
}

/** The catalog as the editor needs it: no functions, labels in both languages. */
function catalog() {
  return FIELDS.map((f) => ({
    key: f.key,
    group: f.group,
    type: f.type,
    label: f.label,
    column: f.column || null,
    computed: Boolean(f.computed),
    options: f.options ? f.options.map((o) => ({ value: o, label: f.optionLabels[o] })) : undefined,
  }));
}

module.exports = {
  FIELDS,
  BY_KEY,
  resolve,
  snapshot,
  SPACED,
  catalog,
  format,
  longDate,
  isoOf,
  grouped,
  amountInWords,
  duration,
  wholeMonths,
  familyStatus,
  salutation,
  NBSP,
};
