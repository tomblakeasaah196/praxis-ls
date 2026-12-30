/**
 * The module each kind of record belongs to, by the name the audit trail gives
 * the kind (`client:<id>`, `leave_allowance:<id>`). `view` there opens its
 * register. `approve` there opens the details of its page: who created it, who
 * changed it last (owner, 30/12/2026).
 *
 * One list for both sides. The route asks for this module's right
 * (src/modules/record_details), and the page asks the route only when the reader
 * holds it (client/src/lib/record-details.ts), so the two cannot disagree. Where
 * each kind is kept is the server's own business: src/shared/records/kinds.js,
 * where a new kind gets its line in the same change.
 */
"use strict";

const RECORD_MODULES = Object.freeze({
  /* ── master data ── */
  client: "MOD-03",
  client_application: "MOD-03",
  supplier: "MOD-04",
  corporate_entity: "MOD-01",
  employee: "MOD-02",
  treasury_account: "MOD-09",
  treasury_category: "MOD-09",
  account: "MOD-06",
  currency: "MOD-08",
  dict: "MOD-05",
  expense_rate: "MOD-10",
  tax_jurisdiction: "MOD-07",
  service_type: "MOD-79",
  rate_provider: "MOD-84",

  /* ── sales and quotations ── */
  lead: "MOD-20",
  meeting: "MOD-21",
  quote_request: "MOD-20",
  contact_enquiry: "MOD-25",
  success_story: "MOD-26",
  quotation: "MOD-27",
  extra_charge_simulation: "MOD-28",

  /* ── operations ── */
  dossier: "MOD-29",
  transit_order: "MOD-30",
  delivery_note: "MOD-32",
  q_ticket: "MOD-31",

  /* ── costing and cash ── */
  costing: "MOD-46",
  costing_request: "MOD-46",
  dossier_reconciliation: "MOD-76",
  cash_request: "MOD-49",
  regie_advance: "MOD-49",

  /* ── finance ── */
  invoice: "MOD-51",
  deposit_invoice: "MOD-50",
  advance: "MOD-50",
  payment_receipt: "MOD-52",
  asset: "MOD-54",
  journal_entry: "MOD-55",
  debt_engagement: "MOD-53",
  tax_declaration: "MOD-07",
  treasury_transfer: "MOD-82",

  /* ── procurement ── */
  purchase_request: "MOD-62",
  purchase_order: "MOD-60",
  goods_received_note: "MOD-61",
  supplier_invoice: "MOD-61",

  /* ── warehouse ── */
  inbound: "MOD-33",
  warehouse_location: "MOD-34",
  inventory: "MOD-35",
  outbound: "MOD-36",
  equipment: "MOD-37",
  cycle_count: "MOD-38",

  /* ── fleet ── */
  vehicle: "MOD-39",
  vehicle_compliance: "MOD-40",
  work_order: "MOD-41",
  fleet_dispatch: "MOD-42",
  fuel_log: "MOD-43",
  driver_license: "MOD-44",
  incident: "MOD-45",

  /* ── people ── */
  vacancy: "MOD-11",
  applicant: "MOD-11",
  hr_contract: "MOD-12",
  appraisal_review: "MOD-13",
  leave_allowance: "MOD-15",
  sop_document: "MOD-16",
  onboarding_checklist: "MOD-16",
  payroll_run: "MOD-17",
  salary_advance: "MOD-17",
  salary_advance_request: "MOD-17",
  training: "MOD-18",
  succession_plan: "MOD-19",
  talent_pool: "MOD-19",
  hr_query: "MOD-71",
  hr_sanction: "MOD-71",

  /* ── library, website, accounts ── */
  document_vault: "MOD-64",
  insight_article: "MOD-80",
  app_user: "MOD-67",
});

module.exports = { RECORD_MODULES };
