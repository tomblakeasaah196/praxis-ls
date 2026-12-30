/**
 * The kinds of record that have a register, or a page of their own, by the name
 * the audit trail gives them (`client:<id>`, `leave_allowance:<id>`).
 *
 *   module      whose `view` opens its register, and whose `approve` opens the
 *               details of its page: who created it, who changed it last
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

const kind = (module, table, pk, more = {}) => Object.freeze({ module, table, pk, ...more });

const KINDS = Object.freeze({
  /* ── master data ── */
  client: kind("MOD-03", "client_master", "client_id"),
  client_application: kind("MOD-03", "client_application", "client_application_id"),
  supplier: kind("MOD-04", "supplier_master", "supplier_id"),
  corporate_entity: kind("MOD-01", "corporate_entity", "entity_id", { fromLive: true }),
  employee: kind("MOD-02", "employee", "employee_id", { fromLive: true }),
  treasury_account: kind("MOD-09", "treasury_account", "treasury_account_id"),
  treasury_category: kind("MOD-09", "treasury_category", "treasury_category_id"),
  account: kind("MOD-06", "chart_of_accounts", "code"),
  currency: kind("MOD-08", "currency", "code"),
  dict: kind("MOD-05", "dictionary_item", "code"),
  expense_rate: kind("MOD-10", "expense_rate", "expense_rate_id"),
  tax_jurisdiction: kind("MOD-07", "tax_jurisdiction", "jurisdiction_id"),
  service_type: kind("MOD-79", "service_type", "service_type_id", { fromLive: true }),
  rate_provider: kind("MOD-84", "rate_provider", "rate_provider_id"),

  /* ── sales and quotations ── */
  lead: kind("MOD-20", "lead", "lead_id"),
  meeting: kind("MOD-21", "meeting", "meeting_id"),
  quote_request: kind("MOD-20", "quote_request", "quote_request_id"),
  contact_enquiry: kind("MOD-25", "contact_enquiry", "contact_enquiry_id"),
  success_story: kind("MOD-26", "success_story", "success_story_id"),
  quotation: kind("MOD-27", "quotation", "quotation_id"),
  extra_charge_simulation: kind("MOD-28", "extra_charge_simulation", "extra_charge_simulation_id"),

  /* ── operations ── */
  dossier: kind("MOD-29", "dossier", "dossier_id"),
  transit_order: kind("MOD-30", "transit_order", "transit_order_id"),
  delivery_note: kind("MOD-32", "delivery_note", "delivery_note_id"),
  q_ticket: kind("MOD-31", "q_ticket", "q_ticket_id"),

  /* ── costing and cash ── */
  costing: kind("MOD-46", "costing", "costing_id"),
  costing_request: kind("MOD-46", "costing_request", "costing_request_id"),
  dossier_reconciliation: kind("MOD-76", "dossier_reconciliation", "reconciliation_id"),
  cash_request: kind("MOD-49", "cash_request", "cash_request_id"),
  regie_advance: kind("MOD-49", "regie_advance", "regie_advance_id"),

  /* ── finance ── */
  invoice: kind("MOD-51", "invoice", "invoice_id"),
  deposit_invoice: kind("MOD-50", "deposit_invoice", "deposit_invoice_id"),
  advance: kind("MOD-50", "advance", "advance_id"),
  payment_receipt: kind("MOD-52", "payment_receipt", "receipt_id"),
  asset: kind("MOD-54", "asset", "asset_id"),
  journal_entry: kind("MOD-55", "journal_entry", "entry_id"),
  debt_engagement: kind("MOD-53", "debt_engagement", "debt_engagement_id"),
  tax_declaration: kind("MOD-07", "tax_declaration", "tax_declaration_id"),
  treasury_transfer: kind("MOD-82", "treasury_transfer", "treasury_transfer_id"),

  /* ── procurement ── */
  purchase_request: kind("MOD-62", "purchase_request", "pr_id"),
  purchase_order: kind("MOD-60", "purchase_order", "po_id"),
  goods_received_note: kind("MOD-61", "goods_received_note", "grn_id"),
  supplier_invoice: kind("MOD-61", "supplier_invoice", "supplier_invoice_id"),

  /* ── warehouse ── */
  inbound: kind("MOD-33", "grn_inbound", "grn_inbound_id"),
  warehouse_location: kind("MOD-34", "warehouse_location", "location_id", { undated: true }),
  inventory: kind("MOD-35", "inventory_item", "inventory_item_id"),
  outbound: kind("MOD-36", "outbound_order", "outbound_order_id"),
  equipment: kind("MOD-37", "wms_equipment", "wms_equipment_id"),
  cycle_count: kind("MOD-38", "cycle_count", "cycle_count_id"),

  /* ── fleet ── */
  vehicle: kind("MOD-39", "vehicle", "vehicle_id"),
  vehicle_compliance: kind("MOD-40", "vehicle_compliance", "compliance_id"),
  work_order: kind("MOD-41", "work_order", "work_order_id"),
  fleet_dispatch: kind("MOD-42", "fleet_dispatch", "fleet_dispatch_id"),
  fuel_log: kind("MOD-43", "fuel_log", "fuel_log_id"),
  driver_license: kind("MOD-44", "driver_license", "driver_license_id"),
  incident: kind("MOD-45", "fleet_incident", "fleet_incident_id"),

  /* ── people ── */
  vacancy: kind("MOD-11", "vacancy", "vacancy_id"),
  applicant: kind("MOD-11", "job_applicant", "applicant_id"),
  hr_contract: kind("MOD-12", "hr_contract", "hr_contract_id"),
  appraisal_review: kind("MOD-13", "appraisal_review", "appraisal_review_id"),
  leave_allowance: kind("MOD-15", "leave_request", "leave_request_id"),
  sop_document: kind("MOD-16", "sop_document", "sop_document_id"),
  onboarding_checklist: kind("MOD-16", "onboarding_checklist", "onboarding_checklist_id"),
  payroll_run: kind("MOD-17", "payroll_run", "payroll_run_id"),
  salary_advance: kind("MOD-17", "salary_advance", "salary_advance_id"),
  salary_advance_request: kind("MOD-17", "salary_advance_request", "salary_advance_request_id"),
  training: kind("MOD-18", "training", "training_id"),
  succession_plan: kind("MOD-19", "succession_plan", "succession_plan_id"),
  talent_pool: kind("MOD-19", "talent_pool", "talent_pool_id"),
  hr_query: kind("MOD-71", "hr_query", "hr_query_id"),
  hr_sanction: kind("MOD-71", "hr_sanction", "hr_sanction_id"),

  /* ── library, website, accounts ── */
  document_vault: kind("MOD-64", "document_vault", "doc_id"),
  insight_article: kind("MOD-80", "insight_article", "insight_article_id"),
  app_user: kind("MOD-67", "app_user", "user_id"),
});

/** Is this a kind of record that has a register or a page? */
const isKind = (name) => Object.prototype.hasOwnProperty.call(KINDS, name);

module.exports = { KINDS, isKind };
