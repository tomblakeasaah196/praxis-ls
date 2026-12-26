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
 * it is the owner's answer and not a guess: ask who reads the paper, then add
 * the line. A chat building a new document asks the owner before it adds one.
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
  PROPOSAL: "BUSINESS", // retired; one filed before 14542 still opens
  PROFORMA_ADVANCE: "BUSINESS",
  FINAL_INVOICE: "BUSINESS",
  CREDIT_NOTE: "BUSINESS",
  PAYMENT_RECEIPT: "BUSINESS",
  DUNNING_LETTER: "BUSINESS",
  PURCHASE_ORDER: "BUSINESS",
  TRANSIT_ORDER: "BUSINESS",
  DELIVERY_NOTE: "BUSINESS",
  ACCOUNT_OPENING: "BUSINESS",
  BANK_AUTHORISATION: "BUSINESS",
  SIGNATURE_CERTIFICATE: "BUSINESS",
  COMMS_CERTIFIED_EXPORT: "BUSINESS",
  MAIL_CERTIFIED_COPY: "BUSINESS",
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
  "src/services/documents/templates/registry.js": [],
  "src/services/documents/templates/sheet.js": [],
  "src/services/pdf-cache.js": [],
  "src/services/pdf.service.js": [],
  "src/services/print-browser.js": [],
  "src/modules/costing/dossier_reconciliation/dossier_reconciliation.statement.js": ["RECONCILIATION_STATEMENT"],
  "src/modules/hr/payroll/payroll.paylist.js": ["PAY_LIST"],
  "src/modules/mail/certified_copy/print.js": ["MAIL_CERTIFIED_COPY"],
  "src/modules/master/client_application/client_application.service.js": ["ACCOUNT_OPENING"],
  "src/modules/master/employees/employees.orgchart.js": ["ORG_CHART"],
  "src/modules/master/reconciliation/reconciliation.service.js": ["BANK_RECONCILIATION", "CASH_COUNT_SHEET"],
  "src/modules/master/treasury_account/treasury_account.service.js": ["BANK_AUTHORISATION"],
  "src/modules/portal/portal.service.js": ["CLIENT_CHAT_EXPORT"],
  "src/modules/site/site_brand/site_brand.pdf.js": ["COMPANY_PROFILE"],
  "src/modules/site/site_brand/site_brand.service.js": ["COMPANY_PROFILE"],
  "src/modules/smartcomm/smartcomm.certificate.service.js": ["COMMS_CERTIFIED_EXPORT"],
  "src/modules/vault/signature_request/signature_request.service.js": ["SIGNATURE_CERTIFICATE"],
  "src/services/documents/templates/account-opening.js": ["ACCOUNT_OPENING"],
  "src/services/documents/templates/ai-report.js": ["ai_report"],
  "src/services/documents/templates/conversation-certificate.js": ["COMMS_CERTIFIED_EXPORT"],
  "src/services/documents/templates/costing-document.js": ["COSTING"],
  "src/services/documents/templates/employment-contract.js": ["EMPLOYMENT_CONTRACT"],
  "src/services/documents/templates/mail-copy.js": ["MAIL_CERTIFIED_COPY"],
  "src/services/documents/templates/note.js": ["my_note"],
  "src/services/documents/templates/org-chart-document.js": ["ORG_CHART"],
  "src/services/documents/templates/payslip.js": ["PAYSLIP"],
  "src/services/documents/templates/salary-advance-agreement.js": ["SALARY_ADVANCE_AGREEMENT"],
});

/** The family of a document type, or null for a file that is not our paper. */
const familyOf = (docType) =>
  (typeof docType === "string" && Object.prototype.hasOwnProperty.call(PAPERS, docType) ? PAPERS[docType] : null);

module.exports = { PAPERS, OWN_WORDS, BROUGHT_IN, MAKERS, familyOf };
