/**
 * The kinds of record that have a register, or a page of their own, by the name
 * the audit trail gives them (`client:<id>`, `leave_allowance:<id>`).
 *
 *   module      whose `view` opens its register, and whose `approve` opens the
 *               details of its page. From the list the pages read as well
 *               (packages/shared/data/record-modules.js)
 *   table, pk   where it is kept, and the column its name in the trail carries
 *   undated     true where the table keeps no `created_at`
 *   fromLive    true where TEST shows a copy of the LIVE record, renewed as LIVE
 *               changes (migrations 14250 and 15753)
 *
 * Three readers, so one list. The audit writer keeps the day of the last change
 * of these and of nothing else (`records/change.js`), the registers show that
 * day and sort by it (`records/changed-at.js`), and the 360s say who was behind
 * it. A new kind of record with a register gets its line here in the same
 * change: `tests/unit/record-kinds.test.js` checks every table, key and module.
 */
"use strict";

const { RECORD_MODULES } = require("@praxis/shared").recordModules;

const kind = (table, pk, more = {}) => ({ table, pk, ...more });

const KEPT = {
  /* ── master data ── */
  client: kind("client_master", "client_id"),
  client_application: kind("client_application", "client_application_id"),
  supplier: kind("supplier_master", "supplier_id"),
  corporate_entity: kind("corporate_entity", "entity_id", { fromLive: true }),
  employee: kind("employee", "employee_id", { fromLive: true }),
  treasury_account: kind("treasury_account", "treasury_account_id"),
  treasury_category: kind("treasury_category", "treasury_category_id"),
  account: kind("chart_of_accounts", "code"),
  currency: kind("currency", "code"),
  dict: kind("dictionary_item", "code"),
  expense_rate: kind("expense_rate", "expense_rate_id"),
  tax_jurisdiction: kind("tax_jurisdiction", "jurisdiction_id"),
  service_type: kind("service_type", "service_type_id", { fromLive: true }),
  rate_provider: kind("rate_provider", "rate_provider_id"),

  /* ── sales and quotations ── */
  lead: kind("lead", "lead_id"),
  meeting: kind("meeting", "meeting_id"),
  quote_request: kind("quote_request", "quote_request_id"),
  contact_enquiry: kind("contact_enquiry", "contact_enquiry_id"),
  success_story: kind("success_story", "success_story_id"),
  quotation: kind("quotation", "quotation_id"),
  extra_charge_simulation: kind("extra_charge_simulation", "extra_charge_simulation_id"),

  /* ── operations ── */
  dossier: kind("dossier", "dossier_id"),
  transit_order: kind("transit_order", "transit_order_id"),
  delivery_note: kind("delivery_note", "delivery_note_id"),
  q_ticket: kind("q_ticket", "q_ticket_id"),

  /* ── costing and cash ── */
  costing: kind("costing", "costing_id"),
  costing_request: kind("costing_request", "costing_request_id"),
  dossier_reconciliation: kind("dossier_reconciliation", "reconciliation_id"),
  cash_request: kind("cash_request", "cash_request_id"),
  regie_advance: kind("regie_advance", "regie_advance_id"),

  /* ── finance ── */
  invoice: kind("invoice", "invoice_id"),
  deposit_invoice: kind("deposit_invoice", "deposit_invoice_id"),
  advance: kind("advance", "advance_id"),
  payment_receipt: kind("payment_receipt", "receipt_id"),
  asset: kind("asset", "asset_id"),
  journal_entry: kind("journal_entry", "entry_id"),
  debt_engagement: kind("debt_engagement", "debt_engagement_id"),
  tax_declaration: kind("tax_declaration", "tax_declaration_id"),
  treasury_transfer: kind("treasury_transfer", "treasury_transfer_id"),

  /* ── procurement ── */
  purchase_request: kind("purchase_request", "pr_id"),
  purchase_order: kind("purchase_order", "po_id"),
  goods_received_note: kind("goods_received_note", "grn_id"),
  supplier_invoice: kind("supplier_invoice", "supplier_invoice_id"),

  /* ── warehouse ── */
  inbound: kind("grn_inbound", "grn_inbound_id"),
  warehouse_location: kind("warehouse_location", "location_id", { undated: true }),
  inventory: kind("inventory_item", "inventory_item_id"),
  outbound: kind("outbound_order", "outbound_order_id"),
  equipment: kind("wms_equipment", "wms_equipment_id"),
  cycle_count: kind("cycle_count", "cycle_count_id"),

  /* ── fleet ── */
  vehicle: kind("vehicle", "vehicle_id"),
  vehicle_compliance: kind("vehicle_compliance", "compliance_id"),
  work_order: kind("work_order", "work_order_id"),
  fleet_dispatch: kind("fleet_dispatch", "fleet_dispatch_id"),
  fuel_log: kind("fuel_log", "fuel_log_id"),
  driver_license: kind("driver_license", "driver_license_id"),
  incident: kind("fleet_incident", "fleet_incident_id"),

  /* ── people ── */
  vacancy: kind("vacancy", "vacancy_id"),
  applicant: kind("job_applicant", "applicant_id"),
  hr_contract: kind("hr_contract", "hr_contract_id"),
  appraisal_review: kind("appraisal_review", "appraisal_review_id"),
  leave_allowance: kind("leave_request", "leave_request_id"),
  sop_document: kind("sop_document", "sop_document_id"),
  onboarding_checklist: kind("onboarding_checklist", "onboarding_checklist_id"),
  payroll_run: kind("payroll_run", "payroll_run_id"),
  salary_advance: kind("salary_advance", "salary_advance_id"),
  salary_advance_request: kind("salary_advance_request", "salary_advance_request_id"),
  training: kind("training", "training_id"),
  succession_plan: kind("succession_plan", "succession_plan_id"),
  talent_pool: kind("talent_pool", "talent_pool_id"),
  hr_query: kind("hr_query", "hr_query_id"),
  hr_sanction: kind("hr_sanction", "hr_sanction_id"),

  /* ── library, website, accounts ── */
  document_vault: kind("document_vault", "doc_id"),
  insight_article: kind("insight_article", "insight_article_id"),
  app_user: kind("app_user", "user_id"),
};

const KINDS = Object.freeze(Object.fromEntries(
  Object.entries(KEPT).map(([name, where]) => [name, Object.freeze({ module: RECORD_MODULES[name], ...where })]),
));

/** Is this a kind of record that has a register or a page? */
const isKind = (name) => Object.prototype.hasOwnProperty.call(KINDS, name);

module.exports = { KINDS, isKind };
