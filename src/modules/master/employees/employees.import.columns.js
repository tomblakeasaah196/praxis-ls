/**
 * Employee bulk import: THE column list.
 *
 * One definition feeds three artefacts: the template HR downloads (its Rules
 * sheet and its Employees sheet), the parser that reads the filled file back,
 * and the preview that shows what will change. A column that exists in one and
 * not the others is the bug this file exists to make impossible, which is why
 * the Rules sheet's column dictionary is GENERATED from here rather than typed.
 *
 * `header` is what row 1 of the Employees sheet says, and it is the parser's
 * contract: renaming a header breaks every file already handed out, so a
 * rename keeps the old spelling in `aliases`.
 *
 * `required` means "required to CREATE somebody". An existing employee is
 * matched and only the cells that are filled are compared, so a row that only
 * carries a Matricule and a CNPS number is a valid update.
 *
 * `type` decides how a cell is read:
 *   text   trimmed string
 *   upper  trimmed, uppercased (codes printed in capitals on the card)
 *   date   a real Excel date, or dd/mm/yyyy typed as text, or ISO
 *   int    whole number
 *   money  number, spaces and thousands separators tolerated
 *   enum   one of `list` (case-insensitive, French spellings accepted via `synonyms`)
 *   bool   Yes / No (Oui / Non accepted)
 *   ref    resolved against the tenant's records (entity, department, manager)
 *
 * `target` says where the value lands: `employee` (a column on the employee
 * row), `bank` (a key in employee.bank_block), `licence` (the driving-licence
 * document row) or `leave` (the opening annual-leave balance).
 */
"use strict";

const CIVILITIES = ["MR", "MRS", "MS", "DR", "PROF"];
const GENDERS = ["MALE", "FEMALE"];
const MARITAL_STATUSES = ["SINGLE", "MARRIED", "DIVORCED", "WIDOWED", "SEPARATED", "COHABITING"];
const ID_DOCUMENT_TYPES = ["CNI", "PASSPORT", "RESIDENCE_PERMIT", "OTHER"];
const EMPLOYMENT_TYPES = ["CDI", "CDD", "STAGE", "INTERIM", "CONSULTANT", "TEMPORARY"];
const PAYMENT_METHODS = ["BANK_TRANSFER", "MOBILE_MONEY", "CASH", "CHEQUE"];
const MOBILE_MONEY_OPERATORS = ["MTN", "ORANGE", "OTHER"];
const YES_NO = ["YES", "NO"];

/** What people actually type for an enum value, folded (lowercase, no accents). */
const SYNONYMS = {
  civility: { m: "MR", monsieur: "MR", mr: "MR", mme: "MRS", madame: "MRS", mrs: "MRS", mlle: "MS", mademoiselle: "MS", ms: "MS", miss: "MS", dr: "DR", docteur: "DR", pr: "PROF", professeur: "PROF" },
  gender: { m: "MALE", male: "MALE", masculin: "MALE", homme: "MALE", h: "MALE", f: "FEMALE", female: "FEMALE", feminin: "FEMALE", femme: "FEMALE" },
  marital_status: { celibataire: "SINGLE", marie: "MARRIED", mariee: "MARRIED", divorce: "DIVORCED", divorcee: "DIVORCED", veuf: "WIDOWED", veuve: "WIDOWED", separe: "SEPARATED", separee: "SEPARATED", concubinage: "COHABITING" },
  id_document_type: { "carte nationale d'identite": "CNI", "national id card": "CNI", "id card": "CNI", passeport: "PASSPORT", "carte de sejour": "RESIDENCE_PERMIT", "titre de sejour": "RESIDENCE_PERMIT", autre: "OTHER" },
  payment_method: { virement: "BANK_TRANSFER", "bank transfer": "BANK_TRANSFER", bank: "BANK_TRANSFER", "mobile money": "MOBILE_MONEY", momo: "MOBILE_MONEY", "om": "MOBILE_MONEY", "orange money": "MOBILE_MONEY", especes: "CASH", cash: "CASH", cheque: "CHEQUE" },
  mobile_money_operator: { mtn: "MTN", "mtn momo": "MTN", "mtn mobile money": "MTN", orange: "ORANGE", "orange money": "ORANGE", om: "ORANGE", autre: "OTHER" },
  yes_no: { yes: "YES", y: "YES", oui: "YES", o: "YES", true: "YES", 1: "YES", no: "NO", n: "NO", non: "NO", false: "NO", 0: "NO" },
};

/**
 * Sections group the columns on the sheet and in the Rules dictionary, in the
 * order HR will find the facts: the ID card first, then the contract, then
 * how they are paid.
 */
const SECTIONS = [
  { key: "identity", title: "Identity" },
  { key: "contact", title: "Contact" },
  { key: "employment", title: "Employment" },
  { key: "bank", title: "Bank Account" },
  { key: "momo", title: "Mobile Money" },
  { key: "licence", title: "Driving Licence" },
  { key: "leave", title: "Leave" },
];

/* eslint-disable max-len */
const IMPORT_COLUMNS = [
  // ── Identity ─────────────────────────────────────────────────────────────
  { key: "staff_no", header: "Matricule", section: "identity", type: "upper", target: "employee", width: 14,
    help: "The employee number, such as SLAS-004. Leave blank for a new hire and the system allocates the next one. Fill it to update somebody already in the system.",
    example: "" },
  { key: "full_name", header: "Full name", section: "identity", type: "text", target: "employee", required: true, width: 30, max: 160,
    help: "SURNAME then given names, exactly as on the ID card.", example: "MBARGA ATANGANA Paul" },
  { key: "civility", header: "Civility", section: "identity", type: "enum", list: CIVILITIES, target: "employee", required: true, width: 10,
    help: "MR, MRS, MS, DR or PROF.", example: "MR" },
  { key: "gender", header: "Gender", section: "identity", type: "enum", list: GENDERS, target: "employee", required: true, width: 10,
    help: "MALE or FEMALE.", example: "MALE" },
  { key: "maiden_name", header: "Maiden name", section: "identity", type: "text", target: "employee", width: 20, max: 160,
    help: "Birth surname, for a married woman whose name in use differs.", example: "" },
  { key: "date_of_birth", header: "Date of birth", section: "identity", type: "date", target: "employee", required: true, width: 14,
    help: "dd/mm/yyyy.", example: "14/03/1988" },
  { key: "place_of_birth", header: "Place of birth", section: "identity", type: "text", target: "employee", required: true, width: 18, max: 160,
    help: "Town as written on the ID card.", example: "Yaoundé" },
  { key: "father_name", header: "Father's name", section: "identity", type: "text", target: "employee", required: true, width: 24, max: 160,
    help: "As on the birth certificate.", example: "ATANGANA Joseph" },
  { key: "mother_name", header: "Mother's name", section: "identity", type: "text", target: "employee", required: true, width: 24, max: 160,
    help: "As on the birth certificate.", example: "NGO BIYONG Marie" },
  { key: "nationality", header: "Nationality", section: "identity", type: "upper", target: "employee", required: true, width: 11, length: 2,
    help: "Two-letter country code: CM for Cameroon, GA Gabon, TD Chad, CF Central African Republic, CG Congo, GQ Equatorial Guinea, NG Nigeria, FR France.", example: "CM" },
  { key: "marital_status", header: "Marital status", section: "identity", type: "enum", list: MARITAL_STATUSES, target: "employee", width: 14,
    help: "SINGLE, MARRIED, DIVORCED, WIDOWED, SEPARATED or COHABITING.", example: "MARRIED" },
  { key: "dependent_children", header: "Dependent children", section: "identity", type: "int", min: 0, max: 40, target: "employee", width: 10,
    help: "Number of children the employee supports. 0 if none.", example: "2" },
  { key: "id_document_type", header: "ID document type", section: "identity", type: "enum", list: ID_DOCUMENT_TYPES, target: "employee", width: 16,
    help: "CNI, PASSPORT, RESIDENCE_PERMIT or OTHER.", example: "CNI" },
  { key: "id_document_number", header: "ID document number", section: "identity", type: "text", target: "employee", required: true, width: 18, max: 60,
    help: "Number printed on the ID card or passport.", example: "112233445" },
  { key: "id_document_issued_on", header: "ID issued on", section: "identity", type: "date", target: "employee", required: true, width: 13,
    help: "dd/mm/yyyy.", example: "02/05/2019" },
  { key: "id_document_issued_at", header: "ID issued at", section: "identity", type: "text", target: "employee", required: true, width: 16, max: 120,
    help: "Town where the card was issued.", example: "Douala" },
  { key: "id_document_expires_on", header: "ID expires on", section: "identity", type: "date", target: "employee", width: 13,
    help: "dd/mm/yyyy.", example: "02/05/2029" },

  // ── Contact ──────────────────────────────────────────────────────────────
  { key: "residence_address", header: "Residence", section: "contact", type: "text", target: "employee", required: true, width: 26, max: 400,
    help: "Neighbourhood and landmark, as the contract should print it.", example: "Bonamoussadi, near Carrefour Kotto" },
  { key: "residence_city", header: "City", section: "contact", type: "text", target: "employee", width: 14, max: 120,
    help: "", example: "Douala" },
  { key: "phone_mobile", header: "Mobile phone", section: "contact", type: "phone", target: "employee", width: 16, max: 40,
    help: "Add the country code only for a number outside Cameroon.", example: "677 12 34 56" },
  { key: "phone_whatsapp", header: "WhatsApp", section: "contact", type: "phone", target: "employee", width: 16, max: 40,
    help: "Only if different from the mobile phone.", example: "" },
  { key: "personal_email", header: "Personal email", section: "contact", type: "email", target: "employee", width: 24,
    help: "", example: "paul.mbarga@example.com" },
  { key: "email", header: "Work email", section: "contact", type: "email", target: "employee", width: 24,
    help: "The company address. Also the login, if they get one later.", example: "" },
  { key: "emergency_contact_name", header: "Emergency contact name", section: "contact", type: "text", target: "employee", width: 22, max: 160,
    help: "", example: "MBARGA Alice" },
  { key: "emergency_contact_relationship", header: "Emergency contact relationship", section: "contact", type: "text", target: "employee", width: 16, max: 60,
    help: "Spouse, brother, mother...", example: "Spouse" },
  { key: "emergency_contact_phone", header: "Emergency contact phone", section: "contact", type: "phone", target: "employee", width: 16, max: 40,
    help: "", example: "699 00 11 22" },

  // ── Employment ───────────────────────────────────────────────────────────
  { key: "entity_id", header: "Employer entity", section: "employment", type: "ref", ref: "entity", target: "employee", required: true, width: 26,
    help: "Code or legal name of the company that signs the contract. May be left blank when there is only one company.", example: "SLAS" },
  { key: "job_title", header: "Job title", section: "employment", type: "text", target: "employee", required: true, width: 22, max: 120,
    help: "As the contract should print it.", example: "Transit Agent" },
  { key: "scope_id", header: "Department", section: "employment", type: "ref", ref: "department", target: "employee", width: 18,
    help: "Department code or name, as set up in Praxis.", example: "OPS" },
  { key: "reports_to", header: "Line manager", section: "employment", type: "ref", ref: "manager", target: "employee", width: 22,
    help: "The manager's Matricule (best) or full name. The manager may be another row of this same sheet.", example: "SLAS-003" },
  { key: "employment_type", header: "Contract type", section: "employment", type: "enum", list: EMPLOYMENT_TYPES, target: "employee", required: true, width: 12,
    help: "CDI, CDD, STAGE, INTERIM, CONSULTANT or TEMPORARY.", example: "CDI" },
  { key: "hired_on", header: "Start date", section: "employment", type: "date", target: "employee", required: true, width: 13,
    help: "First day of service, dd/mm/yyyy. Leave accrues from this date.", example: "01/02/2024" },
  { key: "probation_months", header: "Probation (months)", section: "employment", type: "int", min: 0, max: 24, target: "employee", width: 10,
    help: "0 if none.", example: "3" },
  { key: "base_salary", header: "Base salary", section: "employment", type: "money", target: "employee", required: true, width: 14,
    help: "Monthly gross base, in the salary currency, digits only.", example: "250000" },
  { key: "salary_currency", header: "Salary currency", section: "employment", type: "upper", length: 3, target: "employee", width: 10,
    help: "Three-letter code. Blank means XAF.", example: "XAF" },
  { key: "place_of_work", header: "Place of work", section: "employment", type: "text", target: "employee", required: true, width: 20, max: 200,
    help: "Office or site where the work is done.", example: "Douala, Port Office" },
  { key: "working_hours", header: "Working hours", section: "employment", type: "text", target: "employee", required: true, width: 22, max: 200,
    help: "As the contract should print it.", example: "Monday to Friday, 08:00 to 17:00" },
  { key: "payment_method", header: "Payment method", section: "employment", type: "enum", list: PAYMENT_METHODS, target: "employee", required: true, width: 16,
    help: "BANK_TRANSFER, MOBILE_MONEY, CASH or CHEQUE. Fill the matching Bank or Mobile Money columns.", example: "BANK_TRANSFER" },
  { key: "cnps_number", header: "CNPS number", section: "employment", type: "text", target: "employee", width: 16, max: 40,
    help: "Social security number.", example: "123456789" },
  { key: "niu", header: "NIU (tax number)", section: "employment", type: "upper", target: "employee", width: 18, max: 40,
    help: "Numéro d'Identifiant Unique from the DGI.", example: "P012345678901A" },

  // ── Bank ─────────────────────────────────────────────────────────────────
  { key: "bank_name", header: "Bank", section: "bank", type: "text", target: "bank", width: 16, max: 120,
    help: "", example: "Afriland First Bank" },
  { key: "branch", header: "Bank branch", section: "bank", type: "text", target: "bank", width: 16, max: 120,
    help: "", example: "Douala Akwa" },
  { key: "account_name", header: "Account holder", section: "bank", type: "text", target: "bank", width: 22, max: 160,
    help: "Name on the account, if not the employee's own.", example: "" },
  { key: "account_number", header: "Account number (RIB)", section: "bank", type: "text", target: "bank", width: 28, max: 60,
    help: "Full RIB: bank code, branch code, account number and key. Type it as text so Excel keeps the leading zeros.", example: "10005 00001 01234567890 12" },
  { key: "iban", header: "IBAN", section: "bank", type: "upper", target: "bank", width: 30, max: 60,
    help: "", example: "" },
  { key: "swift", header: "SWIFT", section: "bank", type: "upper", target: "bank", width: 12, max: 20,
    help: "", example: "" },

  // ── Mobile money ─────────────────────────────────────────────────────────
  { key: "mobile_money_operator", header: "Mobile money operator", section: "momo", type: "enum", list: MOBILE_MONEY_OPERATORS, target: "bank", width: 12,
    help: "MTN, ORANGE or OTHER.", example: "" },
  { key: "mobile_money_number", header: "Mobile money number", section: "momo", type: "phone", target: "bank", width: 16, max: 40,
    help: "The wallet the salary is sent to.", example: "" },
  { key: "mobile_money_name", header: "Mobile money holder", section: "momo", type: "text", target: "bank", width: 22, max: 160,
    help: "Name the wallet is registered under, if not the employee's own.", example: "" },

  // ── Driving licence ──────────────────────────────────────────────────────
  { key: "is_driver", header: "Is driver", section: "licence", type: "enum", list: YES_NO, synonyms: "yes_no", target: "employee", width: 9,
    help: "YES for somebody who drives for the company. A driver must have the four licence columns filled.", example: "NO" },
  { key: "licence_number", header: "Licence number", section: "licence", type: "text", target: "licence", width: 16, max: 120,
    help: "", example: "" },
  { key: "licence_category", header: "Licence category", section: "licence", type: "upper", target: "licence", width: 10, max: 40,
    help: "B, C, D, E... Several are separated by commas.", example: "" },
  { key: "licence_issued_on", header: "Licence issued on", section: "licence", type: "date", target: "licence", width: 13,
    help: "dd/mm/yyyy.", example: "" },
  { key: "licence_expires_on", header: "Licence expires on", section: "licence", type: "date", target: "licence", width: 13,
    help: "dd/mm/yyyy.", example: "" },

  // ── Leave ────────────────────────────────────────────────────────────────
  { key: "annual_leave_balance", header: "Annual leave balance (days)", section: "leave", type: "number", min: -60, max: 365, target: "leave", width: 12,
    help: "Days earned and not yet taken, as of today. Blank means 0 for a new hire and no change for somebody already in the system.", example: "12.5" },
];
/* eslint-enable max-len */

/** The workbook's sheet names. The data sheet is found BY NAME, not position. */
const SHEET_DATA = "Employees";
const SHEET_RULES = "Rules";

/** Typed in a cell to empty a field that already has a value. */
const CLEAR_MARKER = "#CLEAR";

/** Ceiling on data rows in one file. Generous against any real headcount. */
const MAX_ROWS = 2000;

/** Bumped when a header is renamed or a column removed, printed on the Rules sheet. */
const TEMPLATE_VERSION = "2026-12";

/**
 * The Rules sheet, as data. Plain sentences, each one a rule HR can check
 * themselves against before sending the file back. No dashes as punctuation
 * (the tenant reads this file).
 */
const RULES = [
  {
    heading: "How to fill this file",
    lines: [
      "Fill one row per employee on the Employees sheet. Start on row 2. Do not change, move or rename the headers in row 1.",
      "Row 2 is a worked example in grey. Overwrite it with a real person or delete it before you send the file.",
      "Columns marked * are the facts a work contract needs. Only Full name is strictly needed to load a new employee; one loaded without the other * columns shows as Not contract-ready until they are filled.",
      "Hover over a header to see what goes in it. The full list of columns is at the bottom of this sheet.",
      "Do not merge cells, add colour codes, formulas or extra sheets. Anything outside the Employees sheet is ignored.",
    ],
  },
  {
    heading: "Formats",
    lines: [
      "Dates are day first: dd/mm/yyyy. 03/07/1990 is the 3rd of July 1990.",
      "Amounts are digits only, no currency sign and no spaces: 250000, not 250 000 FCFA.",
      "Long numbers (RIB, CNPS, NIU, ID number, phone) should be typed as text so Excel keeps the leading zeros. Start them with an apostrophe if Excel changes them.",
      "Lists (Civility, Gender, Contract type, Payment method...) have a dropdown. Pick from it rather than typing.",
      "Nationality is a two letter country code: CM for Cameroon.",
      "Employer entity and Department are matched by code or by name. When this file is downloaded from Praxis, the Reference sheet lists the accepted values.",
    ],
  },
  {
    heading: "How the import decides who is who",
    lines: [
      "A row with a Matricule is matched to the employee with that Matricule.",
      "A row without a Matricule is matched by full name. Capitals, accents and word order are ignored, so TCHEUGOUE NANA Luc Marcel and Luc Marcel Tcheugoue Nana are the same person.",
      "If two people in the system share that name, the row is held back in the preview and you choose. Nothing is merged on a guess.",
      "A row that matches nobody creates a new employee, and the system gives them the next Matricule.",
      "The same person twice in this file is flagged in the preview. Keep one row per person.",
    ],
  },
  {
    heading: "How updates work",
    lines: [
      "For somebody already in the system, only the cells that are filled AND different from what is recorded are changed. Everything else is left exactly as it is.",
      "An empty cell means no change. It never erases what is already recorded.",
      "To erase a value on purpose, type #CLEAR in the cell.",
      "Before anything is saved, the preview lists every new employee and every changed field with its old and new value. Nothing is written until you press Load.",
    ],
  },
  {
    heading: "Payment, driving and leave",
    lines: [
      "Payment method BANK_TRANSFER needs the Bank and Account number (RIB) columns. MOBILE_MONEY needs the Mobile money operator and number.",
      "Is driver YES needs Licence number, Licence category, Licence issued on and Licence expires on. A driver cannot be loaded without them.",
      "Annual leave balance is the days earned and not yet taken today. Blank is 0 for a new hire. For somebody already in the system, the import records only the difference from the balance the system holds.",
    ],
  },
];

const sectionTitle = (key) => (SECTIONS.find((s) => s.key === key) || {}).title || key;

module.exports = {
  IMPORT_COLUMNS,
  SECTIONS,
  SYNONYMS,
  RULES,
  SHEET_DATA,
  SHEET_RULES,
  CLEAR_MARKER,
  MAX_ROWS,
  TEMPLATE_VERSION,
  sectionTitle,
  CIVILITIES,
  GENDERS,
  MARITAL_STATUSES,
  ID_DOCUMENT_TYPES,
  EMPLOYMENT_TYPES,
  PAYMENT_METHODS,
  MOBILE_MONEY_OPERATORS,
  YES_NO,
};
