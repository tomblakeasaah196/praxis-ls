/**
 * Which family every document type belongs to (LAN-01; owner decision D6).
 *
 * A company is allowed English, French or both for each of four families, set
 * in the admin console. This file says which family a paper is in; the company's
 * choice is read by services/documents/paper-language.js, and
 * template.service.resolveDocLanguage prints by it.
 *
 *   OFFICIAL  an authority asks for it: financial statements, tax returns,
 *             social security returns.
 *   STAFF     an employee signs it or receives it.
 *   BUSINESS  somebody outside reads it: a client, a supplier, a bank, a judge.
 *   INTERNAL  only the company's own people read it.
 *
 * ── ADDING A DOCUMENT TYPE ─────────────────────────────────────────────────
 *
 * `npm run check:families` (CI and the push check) fails until a new type has
 * its family here. The family decides which language a real person receives, so
 * ask who reads the paper. A client, a supplier or a bank: BUSINESS. Only the
 * company's own people: INTERNAL. A chat adds such a line itself, and asks the
 * owner when neither clearly fits, or when the paper is OFFICIAL or STAFF
 * (owner, 27/12/2026).
 *
 * ── WHY IT IS A FILE OF ITS OWN ────────────────────────────────────────────
 *
 * registry.js needs every builder to load. The signing chain, the mails and the
 * gate need only the family, and this file requires nothing.
 */
"use strict";

const PAPERS = Object.freeze({
  // ── OFFICIAL ──────────────────────────────────────────────────────────────
  income_statement: "OFFICIAL",
  balance_sheet: "OFFICIAL",
  cash_flow: "OFFICIAL",
  VAT_RETURN: "OFFICIAL",
  DSF: "OFFICIAL",
  CNPS_DECLARATION: "OFFICIAL",

  // ── STAFF ─────────────────────────────────────────────────────────────────
  EMPLOYMENT_CONTRACT: "STAFF",
  PAYSLIP: "STAFF",
  SALARY_ADVANCE_AGREEMENT: "STAFF",

  // ── BUSINESS ──────────────────────────────────────────────────────────────
  QUOTATION: "BUSINESS",
  PRO_FORMA: "BUSINESS", // the accepted quotation, for the client to pay on
  EXTRA_CHARGES: "BUSINESS",
  EXTRA_CHARGE_SIMULATION: "BUSINESS",
  FILE_REPORT: "BUSINESS", // made on demand for the client, filed nowhere
  PROPOSAL: "BUSINESS", // retired; one filed before 14542 still opens
  DEPOSIT_INVOICE: "BUSINESS", // asks a client for a deposit, before the money
  PROFORMA_ADVANCE: "BUSINESS",
  FINAL_INVOICE: "BUSINESS",
  INVOICE_PACKAGE: "BUSINESS", // the list of an invoice's bills, and the file the client is sent
  CREDIT_NOTE: "BUSINESS",
  PAYMENT_RECEIPT: "BUSINESS",
  DUNNING_LETTER: "BUSINESS",
  PURCHASE_ORDER: "BUSINESS",
  TRANSIT_ORDER: "BUSINESS",
  DELIVERY_NOTE: "BUSINESS",
  DELIVERY_SUMMARY: "BUSINESS",
  ACCOUNT_OPENING: "BUSINESS",
  BANK_AUTHORISATION: "BUSINESS",
  SIGNATURE_CERTIFICATE: "BUSINESS",
  COMMS_CERTIFIED_EXPORT: "BUSINESS",
  MAIL_CERTIFIED_COPY: "BUSINESS",
  QUOTATION_ACCEPTANCE_EMAIL: "BUSINESS", // the client's own email, printed under the quotation's language
  CLIENT_CHAT_EXPORT: "BUSINESS", // filed without a type (portal.service)
  COMPANY_PROFILE: "BUSINESS", // the look the policy and legal PDFs print in

  // ── INTERNAL ──────────────────────────────────────────────────────────────
  COSTING: "INTERNAL",
  CASH_REQUEST: "INTERNAL",
  CASH_PAYMENT_RECEIPT: "INTERNAL",
  REGIE_ADVANCE: "INTERNAL",
  RECONCILIATION_STATEMENT: "INTERNAL",
  BANK_RECONCILIATION: "INTERNAL",
  CASH_COUNT_SHEET: "INTERNAL",
  PURCHASE_REQUEST: "INTERNAL",
  SUPPLIER_INVOICE: "INTERNAL",
  GOODS_RECEIVED: "INTERNAL",
  GRN: "INTERNAL",
  WORK_ORDER: "INTERNAL",
  TRIP_SHEET: "INTERNAL",
  CYCLE_COUNT_SHEET: "INTERNAL",
  SOP_DOCUMENT: "INTERNAL",
  ORG_CHART: "INTERNAL",
  FILE_REPORT_INTERNAL: "INTERNAL", // the same report with our own notes
  PAY_LIST: "INTERNAL", // printed on the payslip's look, filed nowhere
  trial_balance: "INTERNAL",
  receivables_ageing: "INTERNAL",
  receivables_reminders: "INTERNAL",
  dossier_360: "INTERNAL",
  cash_position: "INTERNAL",
  procurement_spend: "INTERNAL",
  dossier_margin_portfolio: "INTERNAL",
  ai_report: "INTERNAL",
  my_note: "INTERNAL",
});

/**
 * Papers whose words somebody wrote, in the language they wrote them: a private
 * note, an answer of the assistant, a policy of the company. The page around the
 * words follows the words, whatever is allowed, because English headings over a
 * French text is the mixed page LNG-01 took out.
 */
const OWN_WORDS = Object.freeze(new Set(["ai_report", "my_note", "COMPANY_PROFILE"]));

/** Vault types that are files people bring in, not papers this app writes. */
const BROUGHT_IN = Object.freeze(new Set([
  "ACCOUNT_OPENING_DOCUMENT", "COST_PROOF", "MEETING_TRANSCRIPT", "TRAINING_MINUTES",
  "QUOTE_REQUEST_ATTACHMENT", "PARTNERSHIP_PROFILE", "SUCCESS_STORY_MEDIA", "INSIGHT_MEDIA", "SERVICE_TYPE_MEDIA",
  "QUOTATION_SIGNED", "CLIENT_PURCHASE_ORDER",
  "PAYROLL_DEDUCTION_EVIDENCE", "LEAVE_EVIDENCE",
  "ENTITY_DOCUMENT", "CLIENT_DOCUMENT", "SUPPLIER_DOCUMENT", "TREASURY_DOCUMENT",
]));

/**
 * The files that print a page, and what each prints. The gate reads it, so a
 * paper made outside the template registry cannot slip in without a family.
 * An empty list is the machinery every type goes through.
 */
const MAKERS = Object.freeze({
  "src/jobs/handlers/pdf-render.js": [],
  "src/modules/documents/template/template.service.js": [],
  "src/modules/vault/report/report.controller.js": [],
  "src/services/documents/templates/sheet.js": [],
  "src/services/pdf-cache.js": [],
  "src/services/pdf.service.js": [],
  "src/services/print-browser.js": [],
  "src/modules/costing/dossier_reconciliation/dossier_reconciliation.statement.js": ["RECONCILIATION_STATEMENT"],
  "src/modules/finance/invoice_package/invoice_package.pdf.js": ["INVOICE_PACKAGE"],
  "src/modules/hr/payroll/payroll.paylist.js": ["PAY_LIST"],
  "src/modules/mail/certified_copy/print.js": ["MAIL_CERTIFIED_COPY"],
  "src/modules/master/client_application/client_application.service.js": ["ACCOUNT_OPENING"],
  "src/modules/master/employees/employees.orgchart.js": ["ORG_CHART"],
  "src/modules/master/reconciliation/reconciliation.service.js": ["BANK_RECONCILIATION", "CASH_COUNT_SHEET"],
  "src/modules/master/treasury_account/treasury_account.service.js": ["BANK_AUTHORISATION"],
  "src/modules/operations/operations_file/operations_file.controller.js": ["FILE_REPORT", "FILE_REPORT_INTERNAL"],
  "src/modules/portal/portal.service.js": ["CLIENT_CHAT_EXPORT"],
  "src/modules/site/site_brand/site_brand.service.js": ["COMPANY_PROFILE"],
  "src/modules/smartcomm/smartcomm.certificate.service.js": ["COMMS_CERTIFIED_EXPORT"],
  "src/modules/vault/signature_request/signature_request.service.js": ["SIGNATURE_CERTIFICATE"],
  "src/services/documents/templates/ai-report.js": ["ai_report"],
  "src/services/documents/templates/conversation-certificate.js": ["COMMS_CERTIFIED_EXPORT"],
  "src/services/documents/templates/mail-copy.js": ["MAIL_CERTIFIED_COPY"],
  "src/services/documents/templates/note.js": ["my_note"],
  "src/services/documents/templates/payslip.js": ["PAYSLIP"],
});

/** The family of a document type, or null for a file that is not our paper. */
const familyOf = (docType) =>
  (typeof docType === "string" && Object.prototype.hasOwnProperty.call(PAPERS, docType) ? PAPERS[docType] : null);

module.exports = { PAPERS, OWN_WORDS, BROUGHT_IN, MAKERS, familyOf };
