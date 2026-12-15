/**
 * Client and supplier bulk import: THE column lists.
 *
 * One definition per register feeds three artefacts, as the employees' import
 * does (employees.import.columns.js): the template the company downloads (its
 * Rules sheet and its data sheet), the parser that reads the filled file back,
 * and the preview that shows what will happen. The Rules sheet's column
 * dictionary is GENERATED from here, so a column cannot exist in one and not
 * the others.
 *
 * `header` is what row 1 of the data sheet says and is the parser's contract:
 * a rename keeps the old spelling in `aliases`.
 *
 * `required` means "required to CREATE". A row that matches a record already
 * on file only FILLS what that record leaves empty (owner decision, 14/12/2026:
 * "only if empty"), so a matched row needs no required column at all.
 *
 * `type` decides how a cell is read (the readers are shared with the
 * employees' import, so a date or an amount is read the same way everywhere):
 *   text     trimmed string
 *   upper    trimmed, uppercased
 *   email    lowercased, checked
 *   int      whole number
 *   money    number, spaces and separators tolerated, never negative
 *   number   number
 *   date     an Excel date, dd/mm/yyyy typed as text, or ISO
 *   enum     one of `list` (French spellings through `synonyms`)
 *   bool     Yes / No (Oui / Non accepted)
 *   methods  a comma-separated list of `list` values
 *   ref      resolved against the company's records (`ref`: entity, category,
 *            country, doctype)
 *
 * `target` says where the value lands, and so which service writes it:
 *   master        a column of client_master / supplier_master (`field`)
 *   registration  a party_registration row of kind `field` (NIU, RCCM), with
 *                 the OHADA mirror onto the master column the service keeps
 *   contact       the primary contact (`field`)
 *   address       the primary address (`field`)
 *   doc1 / doc2   a document reference (`field`), paper only, scan to follow
 *   bank          the supplier's bank account (`field`)
 */
"use strict";

const YES_NO = ["YES", "NO"];
const PAYMENT_METHODS = ["BANK", "MOBILE_MONEY", "CASH", "CHEQUE"];
const MOMO_NETWORKS = ["MTN", "ORANGE", "OTHER"];

/** What people type for a list value, folded (lowercase, no accents). */
const SYNONYMS = {
  yes_no: { yes: "YES", y: "YES", oui: "YES", o: "YES", true: "YES", 1: "YES", x: "YES", no: "NO", n: "NO", non: "NO", false: "NO", 0: "NO" },
  payment_methods: {
    bank: "BANK", "bank transfer": "BANK", bank_transfer: "BANK", virement: "BANK", transfer: "BANK",
    "mobile money": "MOBILE_MONEY", momo: "MOBILE_MONEY", "orange money": "MOBILE_MONEY", om: "MOBILE_MONEY",
    cash: "CASH", especes: "CASH", cheque: "CHEQUE", check: "CHEQUE",
  },
  momo_network: { mtn: "MTN", "mtn momo": "MTN", "mtn mobile money": "MTN", orange: "ORANGE", "orange money": "ORANGE", om: "ORANGE", autre: "OTHER", other: "OTHER" },
};

const SECTIONS = [
  { key: "identity", title: "Identity" },
  { key: "tax", title: "Tax Registration" },
  { key: "contact", title: "Contact" },
  { key: "person", title: "Primary Contact" },
  { key: "terms", title: "Terms" },
  { key: "momo", title: "Mobile Money" },
  { key: "bank", title: "Bank Account" },
  { key: "doc1", title: "Document 1" },
  { key: "doc2", title: "Document 2" },
];

/** The register's own words, so one list serves both. */
const KIND = {
  client: {
    label: "client", plural: "clients", Title: "Client", Titles: "Clients",
    sheet: "Clients", moduleKey: "MOD-03", table: "client_master", pk: "client_id",
    typeTable: "client_type", typePk: "client_type_id", appliesTo: "CLIENT",
  },
  supplier: {
    label: "supplier", plural: "suppliers", Title: "Supplier", Titles: "Suppliers",
    sheet: "Suppliers", moduleKey: "MOD-04", table: "supplier_master", pk: "supplier_id",
    typeTable: "supplier_type", typePk: "supplier_type_id", appliesTo: "SUPPLIER",
  },
};

function documentColumns(n) {
  const s = `doc${n}`;
  return [
    { key: `doc${n}_type`, header: `Document ${n} type`, section: s, type: "ref", ref: "doctype", target: s, field: "document_type_id", width: 22,
      help: "Code or name of the document type, from the Reference sheet. The row's other Document " + n + " cells need it.", example: n === 1 ? "BUSINESS_LICENSE" : "" },
    { key: `doc${n}_reference`, header: `Document ${n} reference`, section: s, type: "text", target: s, field: "physical_ref", width: 18, max: 120,
      help: "The number printed on the paper, or where the paper is filed. The scan is added later on the record's Documents tab.", example: "" },
    { key: `doc${n}_issued_by`, header: `Document ${n} issued by`, section: s, type: "text", target: s, field: "issuing_authority", width: 18, max: 160,
      help: "The authority that issued it, when the document type asks for one.", example: "" },
    { key: `doc${n}_issued_on`, header: `Document ${n} issued on`, section: s, type: "date", target: s, field: "issued_on", width: 13,
      help: "dd/mm/yyyy.", example: "" },
    { key: `doc${n}_expires_on`, header: `Document ${n} expires on`, section: s, type: "date", target: s, field: "expires_on", width: 13,
      help: "dd/mm/yyyy. Compliance warns before this date.", example: "" },
  ];
}

/** The columns of one register's template, in sheet order. */
function columnsFor(kind) {
  const k = KIND[kind];
  if (!k) throw new Error(`unknown party kind "${kind}"`);
  const client = kind === "client";
  const cols = [
    // ── Identity ───────────────────────────────────────────────────────────
    { key: "legal_name", header: "Legal name", section: "identity", type: "text", target: "master", field: "legal_name", required: true, width: 30, max: 200,
      help: `The registered name, as on the RCCM. Needed for a new ${k.label}, unless Trading name is filled.`, example: client ? "ACME TRADING SARL" : "ACME FREIGHT SA" },
    { key: "trading_name", header: "Trading name", section: "identity", type: "text", target: "master", field: "trading_name", width: 22, max: 200,
      help: "The name people use, if it differs.", example: "Acme" },
    { key: "entity", header: "Corporate entity", section: "identity", type: "ref", ref: "entity", target: "master", field: "entity_id", width: 24,
      help: `Code or legal name of your company that deals with this ${k.label}. May be left blank when you have only one company.`, example: "" },
    { key: "category", header: "Category", section: "identity", type: "ref", ref: "category", target: "master", field: k.typePk, width: 20,
      help: `Code or name of a ${k.label} category set up in Master Data Settings.`, example: "" },
    { key: "country", header: "Country", section: "identity", type: "ref", ref: "country", target: "master", field: "country_code", required: true, width: 12,
      help: "Two-letter country code (CM for Cameroon) or the country's name. Blank means the country of the corporate entity. It decides which tax numbers are expected.", example: "CM" },
    { key: "industry", header: "Industry", section: "identity", type: "text", target: "master", field: "industry", width: 18, max: 120,
      help: "", example: "" },
    { key: "website", header: "Website", section: "identity", type: "text", target: "master", field: "website", width: 22, max: 200,
      help: "", example: "" },

    // ── Tax registration ───────────────────────────────────────────────────
    { key: "niu", header: "NIU", section: "tax", type: "upper", target: "registration", field: "NIU", width: 18, max: 40,
      help: "Taxpayer number (Numéro d'Identifiant Unique). Checked against the country's format.", example: "M012345678901A" },
    ...(client ? [
      { key: "no_niu", header: "No NIU", section: "tax", type: "bool", list: YES_NO, synonyms: "yes_no", target: "master", field: "no_niu", width: 9,
        help: "YES for a client that has no taxpayer number. Leave NIU blank then.", example: "" },
    ] : []),
    { key: "rccm", header: "RCCM", section: "tax", type: "upper", target: "registration", field: "RCCM", width: 22, max: 60,
      help: "Trade register number. Checked against the country's format.", example: "RC/DLA/2020/B/1234" },

    // ── Company contact ────────────────────────────────────────────────────
    ...(client ? [
      { key: "phone", header: "Phone", section: "contact", type: "text", target: "master", field: "phone", width: 16, max: 40,
        help: "The company's own number. Add the country code for a number abroad.", example: "+237 677 12 34 56" },
    ] : []),
    { key: "email", header: "Email", section: "contact", type: "email", target: "master", field: "email", width: 24,
      help: client ? "Where invoices and receipts are sent." : "", example: client ? "accounts@acme.example" : "" },
    { key: "address", header: "Address", section: "contact", type: "text", target: "address", field: "line1", width: 26, max: 400,
      help: "Street, neighbourhood and landmark. Becomes the registered address.", example: "Rue Joss, Bonanjo" },
    { key: "city", header: "City", section: "contact", type: "text", target: "address", field: "city", width: 14, max: 120,
      help: "", example: "Douala" },

    // ── Primary contact person ─────────────────────────────────────────────
    { key: "contact_name", header: "Contact name", section: "person", type: "text", target: "contact", field: "name", width: 22, max: 160,
      help: "The person you deal with. The other contact cells need it.", example: "NGO BIYONG Marie" },
    { key: "contact_title", header: "Contact job title", section: "person", type: "text", target: "contact", field: "title", width: 18, max: 120,
      help: "", example: "Chief Accountant" },
    { key: "contact_email", header: "Contact email", section: "person", type: "email", target: "contact", field: "email", width: 24,
      help: "", example: "" },
    { key: "contact_phone", header: "Contact phone", section: "person", type: "text", target: "contact", field: "phone", width: 16, max: 40,
      help: "", example: "" },

    // ── Terms ──────────────────────────────────────────────────────────────
    { key: "currency", header: "Currency", section: "terms", type: "upper", length: 3, target: "master", field: "default_currency", width: 10,
      help: "Three-letter code. Blank means your company's currency.", example: "" },
    ...(client ? [
      { key: "payment_terms_days", header: "Payment terms (days)", section: "terms", type: "int", min: 0, max: 365, target: "master", field: "payment_terms_days", width: 10,
        help: "Days the client has to pay an invoice. 0 for cash.", example: "30" },
      { key: "credit_limit", header: "Credit limit", section: "terms", type: "money", target: "master", field: "credit_limit", width: 14,
        help: "Digits only, in your company's currency. Blank means no limit.", example: "" },
      { key: "is_withholding_agent", header: "Withholding agent", section: "terms", type: "bool", list: YES_NO, synonyms: "yes_no", target: "master", field: "is_withholding_agent", width: 10,
        help: "YES when the client withholds tax at source on what it pays you.", example: "NO" },
    ] : [
      { key: "payment_methods", header: "Payment methods", section: "terms", type: "methods", list: PAYMENT_METHODS, synonyms: "payment_methods", target: "master", field: "payment_methods", width: 18,
        help: "BANK, MOBILE_MONEY, CASH or CHEQUE. Several are separated by commas, the usual one first.", example: "BANK" },
      { key: "withholding_rate", header: "Withholding rate (%)", section: "terms", type: "number", min: 0, max: 100, target: "master", field: "withholding_rate", width: 10,
        help: "The rate you withhold on what you pay this supplier, if any.", example: "" },
      { key: "is_non_resident", header: "Non-resident", section: "terms", type: "bool", list: YES_NO, synonyms: "yes_no", target: "master", field: "is_non_resident", width: 10,
        help: "YES for a supplier with no establishment in your country.", example: "NO" },
      { key: "rating", header: "Rating", section: "terms", type: "int", min: 1, max: 5, target: "master", field: "rating", width: 8,
        help: "1 to 5.", example: "" },
      { key: "momo_network", header: "Mobile money network", section: "momo", type: "enum", list: MOMO_NETWORKS, synonyms: "momo_network", target: "master", field: "momo_network", width: 12,
        help: "MTN, ORANGE or OTHER.", example: "" },
      { key: "momo_number", header: "Mobile money number", section: "momo", type: "text", target: "master", field: "momo_number", width: 16, max: 40,
        help: "The wallet payments are sent to.", example: "" },
      { key: "bank_name", header: "Bank", section: "bank", type: "text", target: "bank", field: "bank_name", width: 18, max: 120,
        help: "The bank account cells add one account. In a live company it waits for approval, like one added on the record.", example: "" },
      { key: "bank_branch", header: "Bank branch", section: "bank", type: "text", target: "bank", field: "branch", width: 16, max: 120,
        help: "", example: "" },
      { key: "bank_holder", header: "Account holder", section: "bank", type: "text", target: "bank", field: "beneficiary_name", width: 22, max: 160,
        help: "Name on the account, if not the supplier's own.", example: "" },
      { key: "bank_account", header: "Account number (RIB)", section: "bank", type: "text", target: "bank", field: "account_number", width: 28, max: 60,
        help: "Full RIB. Type it as text so Excel keeps the leading zeros.", example: "" },
      { key: "bank_iban", header: "IBAN", section: "bank", type: "upper", target: "bank", field: "iban", width: 30, max: 60,
        help: "", example: "" },
      { key: "bank_swift", header: "SWIFT", section: "bank", type: "upper", target: "bank", field: "swift_bic", width: 12, max: 20,
        help: "", example: "" },
    ]),

    // ── Documents ──────────────────────────────────────────────────────────
    ...documentColumns(1),
    ...documentColumns(2),
  ];
  return cols;
}

/** Ceiling on data rows in one file. */
const MAX_ROWS = 2000;

/** Bumped when a header is renamed or a column removed; printed on the Rules sheet. */
const TEMPLATE_VERSION = "2026-12";

/** The Rules sheet, as data. Plain sentences, no dash as punctuation. */
function rulesFor(kind) {
  const k = KIND[kind];
  const lines = [
    {
      heading: "How to fill this file",
      lines: [
        `Fill one row per ${k.label} on the ${k.sheet} sheet. Start on row 2. Do not change, move or rename the headers in row 1.`,
        "Row 2 is a worked example. Overwrite it or delete it before you send the file.",
        `Columns marked * are needed to create a new ${k.label}: a Legal name (or a Trading name) and a Country, which may be left blank to use the corporate entity's.`,
        "Hover over a header to see what goes in it. The full list of columns is at the bottom of this sheet.",
        `Anything outside the ${k.sheet} sheet is ignored. Do not merge cells or add formulas.`,
      ],
    },
    {
      heading: "Formats",
      lines: [
        "Dates are day first: dd/mm/yyyy. 03/07/2026 is the 3rd of July 2026.",
        "Amounts are digits only, no currency sign: 5000000, not 5 000 000 FCFA.",
        "NIU, RCCM, phone and account numbers should be typed as text so Excel keeps the leading zeros. Start them with an apostrophe if Excel changes them.",
        "Corporate entity, Category, Country and Document type are matched by code or by name. The Reference sheet lists the accepted values.",
        "Yes and No columns accept YES, NO, OUI or NON.",
      ],
    },
    {
      heading: `How the import decides whether a ${k.label} is new`,
      lines: [
        `Every row is compared with the ${k.plural} already in Praxis, with the same duplicate check the New ${k.Title} form uses.`,
        `The same NIU or RCCM, or the same legal name (capitals and spacing ignored), is the same ${k.label}. The row is matched to it.`,
        `A weaker likeness (a similar name, the same email or phone) is held back in the preview and you choose: that ${k.label}, or a new one. Nothing is merged on a guess.`,
        `A row that matches nobody creates a new ${k.label}, as a Draft, exactly as the form does.`,
        `The same ${k.label} twice in this file is flagged in the preview. Keep one row.`,
      ],
    },
    {
      heading: `What happens to a ${k.label} already in Praxis`,
      lines: [
        "Only what the record leaves EMPTY is filled. A value already recorded is never changed by this file, even when the file says something else; the preview shows those differences so you can correct them on the record.",
        "A contact, an address, a bank account or a document is added only when the record has none of that kind yet.",
        "In a live company, a legal name, a credit limit, a tax number or a bank account waits for approval, as it does when entered by hand.",
        "Uploading the same file twice changes nothing the second time.",
        "Before anything is saved, the preview lists every new record and every field that will be filled. Nothing is written until you press Load.",
      ],
    },
  ];
  return lines;
}

const sectionTitle = (key) => (SECTIONS.find((s) => s.key === key) || {}).title || key;

module.exports = {
  KIND, SECTIONS, SYNONYMS, YES_NO, PAYMENT_METHODS, MOMO_NETWORKS,
  MAX_ROWS, TEMPLATE_VERSION, columnsFor, rulesFor, sectionTitle,
};
