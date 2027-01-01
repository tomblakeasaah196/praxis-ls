/**
 * Doc-type registry (GAP_FIXES_PLAN §5.2). The single source of truth for the
 * `doc_type` a document is captured under. Issuing modules used to pass
 * hand-written string literals into document_vault.capture(); those strings are
 * also the keys of the `document_template` setting (§1.1), so a typo silently
 * severed a document from its template with nothing to catch it.
 *
 * Every value a caller may pass as `docType` lives here. `label` is for humans;
 * `module` records the issuer so the registry and the template keys stay joined.
 * A tenant's document_template settings SHOULD be keyed by one of these codes.
 */
"use strict";
const { AppError } = require("../../../utils/errors");
const { eachPaper } = require("../../../services/signatures/record-papers");

/**
 * `moduleKey` added 2026-08-02: the MOD-xx whose `view` grant should govern
 * READING a document of this type.
 *
 * Why it was needed: the document viewer (`DocumentPage`, the View button on
 * every finance / procurement / HR / fleet / WMS / operations record) renders
 * through `POST /document-templates/:docType/preview`, and that router is gated
 * on **MOD-70 (Settings)** because it began life as the template Studio — an
 * admin configuration screen. So opening your own purchase request required the
 * Settings permission, and every non-admin got "You don't have permission to do
 * this" on a document they had just created.
 *
 * Reading a document now follows the module that owns the record; only the
 * template CONFIG routes stay on MOD-70, which is what that grant is actually
 * for. Same reasoning as approval_task.module_key (0488).
 *
 * `module` (the path) stays as-is — it documents the issuer and is used to keep
 * the template keys joined to the registry.
 */
const DOC_TYPES = {
  FINAL_INVOICE:         { label: "Final invoice",            module: "finance/final_invoice",         moduleKey: "MOD-51" },
  // Finance and Sales both ask for a deposit (owner, 28/12/2026), so both read the paper.
  DEPOSIT_INVOICE:       { label: "Deposit invoice",          module: "finance/deposit_invoice",       moduleKey: "MOD-50", alsoRead: ["MOD-27"] },
  PROFORMA_ADVANCE:      { label: "Advance receipt",          module: "finance/proforma",              moduleKey: "MOD-50" },
  CREDIT_NOTE:           { label: "Credit note",              module: "finance/credit_note",           moduleKey: "MOD-51" },
  PAYMENT_RECEIPT:       { label: "Payment receipt",          module: "finance/smart_receivables",     moduleKey: "MOD-52" },
  QUOTATION:             { label: "Quotation",                module: "commercial/quotation",          moduleKey: "MOD-27" },
  // The accepted quotation, for the client to pay on (BIL-01).
  PRO_FORMA:             { label: "Pro forma invoice",        module: "commercial/quotation",          moduleKey: "MOD-27" },
  // What proves the client accepted it (QUO-8), read with the quotation.
  QUOTATION_ACCEPTANCE_EMAIL: { label: "Acceptance email",    module: "commercial/quotation",          moduleKey: "MOD-27" },
  QUOTATION_SIGNED:      { label: "Signed quotation",         module: "commercial/quotation",          moduleKey: "MOD-27" },
  CLIENT_PURCHASE_ORDER: { label: "Client's purchase order",  module: "commercial/quotation",          moduleKey: "MOD-27" },
  /*
   * The Account Opening Form B2B (15620): the answers a company signed to
   * become a client, and the papers it sent with them. Read under Clients.
   */
  ACCOUNT_OPENING:          { label: "Account opening form",     module: "master/client_application",     moduleKey: "MOD-03" },
  ACCOUNT_OPENING_DOCUMENT: { label: "Account opening document", module: "master/client_application",     moduleKey: "MOD-03" },
  /*
   * Proposals became quotations in the Sales lean revamp (14542) and MOD-23
   * was retired (PR 7). The type stays so a proposal PDF filed or signed
   * before then still renders and verifies, under the quotation's module: a
   * retired MOD-23 would leave it readable by nobody.
   */
  PROPOSAL:              { label: "Proposal",                 module: "sales/proposal",                moduleKey: "MOD-27" },
  PURCHASE_ORDER:        { label: "Purchase order",           module: "procurement/purchase_order",    moduleKey: "MOD-60" },
  PURCHASE_REQUEST:      { label: "Purchase request",         module: "procurement/purchase_request",  moduleKey: "MOD-62" },
  SUPPLIER_INVOICE:      { label: "Supplier invoice",         module: "procurement/supplier_invoice",  moduleKey: "MOD-61" },
  /*
   * The procurement goods-received note (MOD-61) — issued by the
   * procurement/goods_received module. Distinct from the WMS inbound GRN
   * (grn_inbound, below); registering this code means the vault row, the
   * template registry entry and the RBAC gate all agree, and
   * `moduleKeyForDocType` does not fall back to MOD-70 for it.
   */
  GOODS_RECEIVED:        { label: "Goods received note",      module: "procurement/goods_received",    moduleKey: "MOD-61" },
  /*
   * What a sea import's containers cost when they stay too long, as sent to the
   * client: a file's, read with the file, and a saved simulation's, read where
   * simulations are.
   */
  EXTRA_CHARGES:           { label: "Extra charges estimate",  module: "commercial/extra_charge_simulation", moduleKey: "MOD-29" },
  EXTRA_CHARGE_SIMULATION: { label: "Extra-charge simulation", module: "commercial/extra_charge_simulation", moduleKey: "MOD-28" },
  DELIVERY_NOTE:         { label: "Delivery note",            module: "operations/delivery_note",      moduleKey: "MOD-32" },
  /** The invoice, the list of its bills and the bills, in one file, as the client was sent it (BIL-05). */
  INVOICE_PACKAGE:       { label: "Invoice with its supporting bills", module: "finance/invoice_package", moduleKey: "MOD-51" },
  DELIVERY_SUMMARY:      { label: "Delivery summary",         module: "operations/delivery_note",      moduleKey: "MOD-32" },
  TRANSIT_ORDER:         { label: "Transit order",            module: "operations/transit_order",      moduleKey: "MOD-30" },
  CASH_REQUEST:          { label: "Payment request",             module: "costing/cash_request",          moduleKey: "MOD-49" },
  /*
   * The receipt for ONE instalment of a cash request (owner decision Q16 C).
   *
   * A separate doc type rather than a variant of CASH_REQUEST, because it is a
   * different document about a different fact. The voucher says what was
   * asked for and approved; the receipt says what was actually handed over, on
   * a date, by one named person to another — and a request paid in three
   * tranches produces three of them, each with its own balance still to run.
   * One `entity_ref` per document is what the vault, the seals and the
   * verification portal are all keyed on, so three receipts need three refs:
   * `cash_request_payment:<id>`.
   *
   * MOD-49 with its parent: whoever may read the request may read the receipts
   * raised against it.
   */
  CASH_PAYMENT_RECEIPT:  { label: "Cash payment receipt",     module: "costing/cash_request",          moduleKey: "MOD-49" },
  // 13801 — the invoice or receipt proving what a BUDGET LINE was actually spent
  // on. Read under MOD-76, because the person who needs to open it is the one
  // reconciling the file, not whoever happens to hold a Settings grant.
  COST_PROOF:            { label: "Cost proof",                module: "costing/dossier_reconciliation", moduleKey: "MOD-76" },

  // The closed conversation itself (Q19, PR 3): rendered by the statement
  // generator, vault-captured under a stable entity_ref, and what the
  // settlement row's statement_doc_id points at.
  RECONCILIATION_STATEMENT: { label: "Reconciliation statement", module: "costing/dossier_reconciliation", moduleKey: "MOD-76" },
  /*
   * The costing worksheet (12766). It has had a TEMPLATE since documents
   * shipped and a `loadRecord` branch to build its payload — but it was never
   * registered HERE, and `assertDocType` throws 422 UNKNOWN_DOC_TYPE on
   * anything unregistered. So `document_vault.capture()` refused the one
   * document the module produces: the sheet could be previewed and printed
   * from the browser and could never be FILED, which is why no approved
   * costing in any tenant has a vault copy of what was approved.
   *
   * MOD-46 rather than the MOD-49 its two neighbours carry: a costing is the
   * operations officer's budget, and cash requests and régie advances are the
   * finance officer's disbursements. Reading follows the module that owns the
   * record, and these are two different desks.
   */
  COSTING:               { label: "Costing",                   module: "costing/costing",               moduleKey: "MOD-46" },
  /*
   * The etat de rapprochement bancaire (MOD-09) and the petty-cash count sheet
   * that stands in for it where no institution issues a statement. Both are
   * signed control documents an auditor asks for by name, so both are captured
   * rather than re-rendered on demand: the figures in the vault copy are the
   * ones the treasurer signed, not whatever the ledger says today.
   */
  BANK_RECONCILIATION:   { label: "Bank reconciliation",       module: "master/reconciliation",         moduleKey: "MOD-09" },
  CASH_COUNT_SHEET:      { label: "Cash count sheet",          module: "master/reconciliation",         moduleKey: "MOD-09" },
  REGIE_ADVANCE:         { label: "Cash advance",             module: "costing/regie",                 moduleKey: "MOD-49" },
  COMMS_CERTIFIED_EXPORT:{ label: "Certified conversation",   module: "smartcomm",                     moduleKey: "MOD-64" },
  // Emails taken out of a mailbox as evidence (15785). Read like the mail it
  // copies: by whoever may read the conversation (document_vault.library.js).
  MAIL_CERTIFIED_COPY:   { label: "Certified copy of emails", module: "mail/certified_copy",           moduleKey: "MOD-72" },
  /*
   * The Certificate of Completion (SIGNATURE_ENGINEERING_GUIDE §6.7).
   *
   * A doc type rather than a report, because with no PAdES seal this document
   * plus the immutable_ledger trail is the ENTIRE evidentiary case — so it
   * goes through the same pipeline as everything else: rendered by the
   * template registry, captured into document_vault, hashed like any artifact,
   * downloadable through the same gated route. An evidence document living
   * outside the vault would be the one document in the system with no content
   * hash and no audit trail of its own.
   *
   * It is NOT in SIGNATURE_CEILING below: a certificate is the output of
   * signing, and a certificate that could itself be signed is a loop.
   */
  SIGNATURE_CERTIFICATE:{ label: "Certificate of completion", module: "vault/signature_request",       moduleKey: "MOD-64" },
  /*
   * The text of a discovery dictation (MOD-21). Registered for the same reason
   * the master-data scans below are: `moduleKeyForDocType` falls back to MOD-70
   * for an unregistered type, so without this row the salesperson who just
   * dictated the section could not read their own transcript back unless they
   * also administered the application — while anyone holding Settings could
   * read every client conversation in the tenant.
   */
  MEETING_TRANSCRIPT:    { label: "Meeting transcript",       module: "sales/meeting",                  moduleKey: "MOD-21" },
  /*
   * An enquiry attachment (MOD-20, F6) — a packing list, a cargo photo, a spec
   * sheet the requester sent with their quote request. Registered for the same
   * reason as MEETING_TRANSCRIPT above: `moduleKeyForDocType` falls back to
   * MOD-70 for an unregistered type, so without this row the salesperson
   * working the enquiry could not open the file attached to it unless they also
   * administered the application.
   */
  QUOTE_REQUEST_ATTACHMENT: { label: "Quote request attachment", module: "sales/quote_request",          moduleKey: "MOD-20" },
  /*
   * The applicant's own company profile, uploaded with a partnership or vendor
   * application (MOD-25, F10). The application register was removed in the
   * Sales lean revamp (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md, D10), but files
   * already vaulted under this type stay readable, so the row stays.
   * Registered for the same reason as the two above:
   * `moduleKeyForDocType` falls back to MOD-70 for an unregistered type, so
   * without this row the person vetting the application could not open the
   * prospectus it turns on unless they also administered the application, while
   * anyone holding Settings could read every applicant's file in the tenant.
   */
  PARTNERSHIP_PROFILE:   { label: "Partnership corporate profile", module: "sales/partnership_request", moduleKey: "MOD-25" },
  SUCCESS_STORY_MEDIA:   { label: "Success story public image", module: "sales/success_story", moduleKey: "MOD-26" },
  /*
   * The two public-site media types, and they were BOTH missing.
   *
   * `SUCCESS_STORY_MEDIA` above has been here since its upload shipped;
   * `INSIGHT_MEDIA` (12757 / 13773) and `SERVICE_TYPE_MEDIA` (12755) never
   * were, though all three are the same thing — bytes a tenant uploads to put
   * on their own public page. `createDocument` does not call `assertDocType`
   * (only `capture` did), so an unregistered type passed silently and
   * `moduleKeyForDocType` fell back to MOD-70.
   *
   * That fallback is the harm, and it is the same one PARTNERSHIP_PROFILE and
   * EMPLOYMENT_CONTRACT above were registered to end: reading a vault document
   * is gated on the owning module's grant, so an article cover and a service
   * photograph have been gated on SETTINGS. The marketing writer who just
   * uploaded the cover could not open it back unless they also administered the
   * workspace, and anyone holding Settings could read both.
   *
   * Both are MOD-80, the website's permission, which `service_type_web.events`
   * and `insight.events` state.
   */
  INSIGHT_MEDIA:         { label: "Insight article public image", module: "content/insight", moduleKey: "MOD-80" },
  SERVICE_TYPE_MEDIA:    { label: "Service profile public image", module: "operations/service_type_web", moduleKey: "MOD-80" },
  /*
   * Master-data scans — the file behind a register entry, not a document this
   * system issues. There is no template for these three and there never will
   * be: nobody prints a client's tax clearance from here, they photograph the
   * one the authority gave them.
   *
   * They are registered anyway because `moduleKeyForDocType` is what decides
   * who may OPEN an uploaded file, and its fallback for an unregistered type is
   * MOD-70 — the Settings grant. Without these rows, the operator who has just
   * attached a scan to a client they administer could not read it back unless
   * they also administered the application, while anyone holding Settings could
   * read every ID document in the tenant. Reading follows the register the
   * document belongs to: entities MOD-01, clients MOD-03, suppliers MOD-04.
   */
  /*
   * The employment contract. The doc type has existed in the TEMPLATE registry
   * since documents/templates shipped, and the contracts screen has always
   * uploaded signed copies under it — but it was never registered HERE, and
   * `moduleKeyForDocType` falls back to MOD-70 for anything unregistered. So a
   * signed employment contract has been gated on the SETTINGS grant: the HR
   * officer who filed it could not open it unless they also administered the
   * application, while anyone holding Settings could read every employment
   * agreement in the company. It is the most sensitive document here after a
   * payslip (0700).
   */
  EMPLOYMENT_CONTRACT:   { label: "Employment contract",      module: "hr/hr_contract",                moduleKey: "MOD-12" },
  /*
   * Session minutes filed at the close of a training (0702). Same reasoning as
   * MEETING_TRANSCRIPT: unregistered types fall back to MOD-70, so without this
   * row the facilitator who ran the session could not read back the minutes it
   * produced unless they also administered the application.
   */
  TRAINING_MINUTES:      { label: "Training session minutes",  module: "hr/training",                   moduleKey: "MOD-18" },
  /*
   * The PDF rendered from an SOP's body (0704). Registered for the same reason
   * as the two above: an unregistered type falls back to MOD-70, so the HR
   * manager who wrote the procedure could not read back the document it
   * produced unless they also administered the application — and an SOP is the
   * one document in this module that is meant to be READ by everybody it binds.
   */
  SOP_DOCUMENT:          { label: "Standard operating procedure", module: "hr/sop_onboarding",           moduleKey: "MOD-16" },
  /*
   * The payslip and the evidence behind a deduction from it (14790). The
   * payslip template has existed since documents/templates shipped and was
   * never registered here, so rendering or reopening one was gated on SETTINGS:
   * the payroll officer who ran the month could not download the payslips it
   * produced unless they also administered the application, while anyone
   * holding Settings could read every employee's pay. Reading follows Payroll.
   */
  PAYSLIP:               { label: "Payslip",                  module: "hr/payroll",                    moduleKey: "MOD-17" },
  PAYROLL_DEDUCTION_EVIDENCE: { label: "Payroll deduction evidence", module: "hr/payroll",            moduleKey: "MOD-17" },
  /*
   * The document a leave type asks for (a medical certificate for maternity
   * leave, tracker APR-03). Filed on the EMPLOYEE, because it is theirs and is
   * read on their file; reading follows Leave.
   */
  LEAVE_EVIDENCE:        { label: "Leave evidence",           module: "hr/leave_allowance",            moduleKey: "MOD-15" },
  /*
   * The agreement an employee signs when they ask for an advance (14810): the
   * voluntary assignment Code du travail art. 75(1)(c) requires before an
   * advance may be taken back from pay. Reading it follows Payroll, like the
   * deduction it becomes; the employee reads their own copy through
   * /payroll/advance-requests/mine/:id/agreement, which checks ownership.
   */
  SALARY_ADVANCE_AGREEMENT: { label: "Salary advance agreement", module: "hr/payroll",            moduleKey: "MOD-17" },
  ENTITY_DOCUMENT:       { label: "Entity document scan",     module: "master/corporate_entity",       moduleKey: "MOD-01" },
  CLIENT_DOCUMENT:       { label: "Client KYC scan",          module: "master/client_master",          moduleKey: "MOD-03" },
  SUPPLIER_DOCUMENT:     { label: "Supplier KYC scan",        module: "master/supplier_master",        moduleKey: "MOD-04" },
  /*
   * A bank RIB, mandate or signature card behind a treasury account (meeting
   * 5, 21 Sep 2026 — the document form had no way to attach the file at all).
   * Registered so reading it back follows Treasury (MOD-09), the register it
   * belongs to, instead of falling back to the Settings grant.
   */
  TREASURY_DOCUMENT:     { label: "Treasury account document", module: "master/treasury_account",      moduleKey: "MOD-09" },
  /*
   * A report printed as a PDF (`POST /reports/run/:key/pdf`), filed under its
   * own key and read with the reports. None was registered, so that route
   * refused every report with UNKNOWN_DOC_TYPE. A print of the day, not a
   * record: the library's filter leaves them out (OTHER_TYPES). `margin` marks
   * those that say what was earned: a print holds what its author may see.
   */
  income_statement:         { label: "Income statement",         module: "vault/report", moduleKey: "MOD-63", margin: true },
  balance_sheet:            { label: "Balance sheet",            module: "vault/report", moduleKey: "MOD-63", margin: true },
  trial_balance:            { label: "Trial balance",            module: "vault/report", moduleKey: "MOD-63" },
  cash_flow:                { label: "Cash flow statement",      module: "vault/report", moduleKey: "MOD-63" },
  receivables_ageing:       { label: "Receivables ageing",       module: "vault/report", moduleKey: "MOD-63" },
  receivables_reminders:    { label: "Client reminders",         module: "vault/report", moduleKey: "MOD-63" },
  dossier_360:              { label: "Operations file summary",  module: "vault/report", moduleKey: "MOD-63", margin: true },
  cash_position:            { label: "Cash position",            module: "vault/report", moduleKey: "MOD-63" },
  procurement_spend:        { label: "Procurement spend",        module: "vault/report", moduleKey: "MOD-63" },
  dossier_margin_portfolio: { label: "Margin by file",           module: "vault/report", moduleKey: "MOD-63", margin: true },
  // The generated signatory letter to a bank — same register, same reader.
  BANK_AUTHORISATION:    { label: "Signatory authorisation letter", module: "master/treasury_account", moduleKey: "MOD-09" },
  /*
   * Nine papers with a template that were never registered. The first four have
   * a View button on their own screen: whoever runs the warehouse or the fleet
   * was refused their own document unless they also held Settings, while every
   * Settings holder could open it, and filing or emailing one failed for
   * everybody. `vault-doc-type-permissions.test.js` now asks a row of every
   * template.
   */
  GRN:                   { label: "Warehouse goods receipt",  module: "wms/inbound",                   moduleKey: "MOD-33" },
  CYCLE_COUNT_SHEET:     { label: "Count sheet",              module: "wms/cycle_count",               moduleKey: "MOD-38" },
  WORK_ORDER:            { label: "Work order",               module: "fleet/work_order",              moduleKey: "MOD-41" },
  TRIP_SHEET:            { label: "Trip sheet",               module: "fleet/fleet_dispatch",          moduleKey: "MOD-42" },
  DUNNING_LETTER:        { label: "Payment reminder",         module: "finance/smart_receivables",     moduleKey: "MOD-52" },
  VAT_RETURN:            { label: "VAT return",               module: "finance/tax_declaration",       moduleKey: "MOD-07" },
  DSF:                   { label: "Statistical and tax return (DSF)", module: "finance/tax_declaration", moduleKey: "MOD-07" },
  CNPS_DECLARATION:      { label: "CNPS declaration (DIPE)",  module: "finance/tax_declaration",       moduleKey: "MOD-07" },
  ORG_CHART:             { label: "Organisation chart",       module: "master/employees",              moduleKey: "MOD-02" },
};

/**
 * The signature CEILING per doc type — level 1 of the eligibility funnel
 * (doc/SIGNATURE_ENGINEERING_GUIDE.md §3.4). Code, deliberately: a tenant may
 * narrow this but must never widen it.
 *
 *   signable   can this doc type be signed at all?
 *   allowsWet  may it be printed and signed in ink? A payslip must not be — it
 *              would put a salary on paper travelling through an office — while
 *              a delivery note is signed on paper more often than not.
 *
 * Anything unlisted is NOT signable. That is the conservative default: a new
 * doc type appearing in a signing menu because somebody forgot to think about
 * it is the failure this table exists to prevent.
 */
/*
 * Null-prototype: docType reaches this map from a request body, and a plain
 * literal would resolve SIGNATURE_CEILING["constructor"] to `Object` — truthy,
 * so the `|| NOT_SIGNABLE` fallback never fired and this function returned a
 * FUNCTION where its contract promises an object. Nothing broke, because every
 * property read off it came back undefined and read as "not allowed", but that
 * is luck rather than design. Same class as the canonical.js CodeQL finding.
 */
const SIGNATURE_CEILING = Object.assign(Object.create(null), {
  FINAL_INVOICE:       { signable: true, allowsWet: true },
  PROFORMA_ADVANCE:    { signable: true, allowsWet: true },
  QUOTATION:           { signable: true, allowsWet: true },
  PROPOSAL:            { signable: true, allowsWet: true },
  PURCHASE_ORDER:      { signable: true, allowsWet: true },
  // Not wet: it never leaves the company, and its approver signs it by approving.
  PURCHASE_REQUEST:    { signable: true, allowsWet: false },
  CREDIT_NOTE:         { signable: true, allowsWet: false },
  BANK_AUTHORISATION:  { signable: true, allowsWet: false },
  DUNNING_LETTER:      { signable: true, allowsWet: false },
  DEPOSIT_INVOICE:     { signable: true, allowsWet: false },
  REGIE_ADVANCE:       { signable: true, allowsWet: false },
  SOP_DOCUMENT:        { signable: true, allowsWet: false },
  // Signed by whoever approves them, once what they record has happened (fact-papers.js).
  PAYMENT_RECEIPT:     { signable: true, allowsWet: false },
  GOODS_RECEIVED:      { signable: true, allowsWet: false },
  GRN:                 { signable: true, allowsWet: false },
  CYCLE_COUNT_SHEET:   { signable: true, allowsWet: false },
  TRIP_SHEET:          { signable: true, allowsWet: false },
  WORK_ORDER:          { signable: true, allowsWet: false },
  DELIVERY_NOTE:       { signable: true, allowsWet: true },
  TRANSIT_ORDER:       { signable: true, allowsWet: true },
  /*
   * The one type that may NOT be wet-signed. An employment contract carries a
   * salary, and the wet path prints it, hands it to a courier and posts the
   * scan back through a shared mailbox. It is also the type most likely to be
   * disputed years later.
   */
  EMPLOYMENT_CONTRACT: { signable: true, allowsWet: false },
  /*
   * The costing worksheet: signable, but not wet-signable.
   *
   * NOT WET. The three seals exist to record WHO decided, and the wet path
   * prints the page, collects an ink signature and scans it back — at which
   * point the record says a scan was uploaded, not that the named validator
   * decided. It also cannot be automatic, and these seals are applied by the
   * transition itself so that no approval can be recorded without one.
   */
  COSTING:             { signable: true, allowsWet: false },
  /*
   * The cash request and its per-instalment receipt (owner decisions Q12, Q16).
   *
   * WET, where the costing is not. A costing never leaves the building — it is
   * the operations officer's budget, read by two colleagues. These two do:
   * money changes hands at a cash window, sometimes at 06:00 against a paper
   * voucher, and the person taking it is not always at a screen. Refusing the
   * paper path would not make the cash stay put; it would make the record of
   * it live in a drawer.
   */
  CASH_REQUEST:         { signable: true, allowsWet: true },
  CASH_PAYMENT_RECEIPT: { signable: true, allowsWet: true },
  /*
   * The payslip (14820): sealed by whoever validates the run, then
   * acknowledged by the employee. The employer's own seal is what a bank or a
   * landlord checks, through the QR.
   *
   * NOT WET: the wet path prints a salary, hands it to a courier and posts the
   * scan back through a shared mailbox, which is the EMPLOYMENT_CONTRACT
   * argument exactly. The employee acknowledges with their own signature.
   */
  PAYSLIP:              { signable: true, allowsWet: false },
  /*
   * The employee's own salary advance agreement (14810).
   *
   * NOT WET. The point of the signature is that the employee gave it
   * themselves, from their own session and with their own fingerprint or face.
   * A paper copy signed in ink and scanned back by HR would record that HR
   * uploaded a scan, which is the one thing art. 75 does not accept.
   */
  SALARY_ADVANCE_AGREEMENT: { signable: true, allowsWet: false },
  /*
   * The Account Opening Form B2B (15620), signed by the applicant with a code
   * sent to their email.
   *
   * NOT WET. Somebody who insists on paper prints the BLANK form (Clients ›
   * Account Opening Form › Print), and the desk enters it; a scan posted back
   * would record that a scan was uploaded, not that the signatory confirmed
   * their own email, which is the evidence this form exists to collect.
   */
  ACCOUNT_OPENING:      { signable: true, allowsWet: false },
  /* The papers of our own books and stores: each says whether it is also signed by hand (record-papers.js). */
  ...eachPaper((paper) => ({ signable: true, allowsWet: paper.wet === true })),
});

const NOT_SIGNABLE = Object.freeze({ signable: false, allowsWet: false });

/** The ceiling for a doc type. Unregistered types are not signable. */
const signaturePolicyFor = (docType) =>
  (typeof docType === "string" && Object.prototype.hasOwnProperty.call(SIGNATURE_CEILING, docType)
    ? SIGNATURE_CEILING[docType]
    : NOT_SIGNABLE);

/** Doc types that can carry a signature at all. */
const signableDocTypes = () => Object.keys(SIGNATURE_CEILING);

/**
 * The module whose grant governs reading this doc type. Falls back to MOD-70
 * (the historical gate) for anything unregistered, so an unknown type is gated
 * conservatively rather than left open.
 */
const moduleKeyForDocType = (docType) =>
  (isDocType(docType) && DOC_TYPES[docType].moduleKey) || "MOD-70";

/** The others whose grant opens it as well: a deposit invoice is Finance's and Sales'. */
const alsoReadDocType = (docType) => (isDocType(docType) && DOC_TYPES[docType].alsoRead) || [];

const isDocType = (docType) => Object.prototype.hasOwnProperty.call(DOC_TYPES, docType);

/**
 * Validate a docType against the registry. `null`/`undefined` is allowed —
 * capture() may create a placeholder row before the type is known — but any
 * non-null value must be a registered code, so a typo is rejected at write time.
 * Returns the docType unchanged for convenient inline use.
 */
function assertDocType(docType) {
  if (docType === null || docType === undefined) return docType;
  if (!isDocType(docType)) {
    throw new AppError(
      "UNKNOWN_DOC_TYPE",
      "Unknown doc_type '" + docType + "'. Register it in document_vault.types.",
      422,
    );
  }
  return docType;
}

/**
 * What a cost proof may be (13801, owner Q8): whatever the supplier sent. Read
 * by the vault's own upload and by a cash advance holder's receipt upload
 * (regie /mine/:id/proof), so the two accept the same files.
 */
const COST_PROOF_TYPES = [
  "application/pdf", "image/png", "image/jpeg", "image/jpg", "image/webp",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];
const COST_PROOF_MAX_BYTES = 15 * 1024 * 1024;

module.exports = {
  COST_PROOF_TYPES, COST_PROOF_MAX_BYTES,
  DOC_TYPES, isDocType, assertDocType, moduleKeyForDocType, alsoReadDocType,
  SIGNATURE_CEILING, signaturePolicyFor, signableDocTypes,
};
