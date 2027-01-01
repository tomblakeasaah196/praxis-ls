"use strict";

/**
 * Every list a page of the product shows a day under and sorts: the address its
 * page asks, the call its route makes, and the names `?sort=` takes there.
 *
 *   list   what the route calls, given a connection and the query it was asked
 *   sorts  the names beside `changed_at`, which every list takes
 *   kind   what the audit trail calls its records (src/shared/records/kinds.js)
 *   whole  its page reads all of it at once, and its query rule refuses a page
 *
 * Two suites read it. `integration/register-order.test.js` runs each list on a
 * real database, once for each name; `unit/register-sort-names.test.js` reads
 * the client and refuses an order the list behind the page would not take.
 */

const at = (p) => require(`../../src/modules/${p}`);
const NOBODY = "00000000-0000-4000-8000-000000000000";
const EVERYTHING = { userId: NOBODY, canSeeFinancials: true, canSeeMargins: true };

module.exports = {
  /* ── finance ── */
  "/final-invoices": {
    kind: "invoice", sorts: ["invoice_date", "payment_due_on"],
    list: (c, q) => at("finance/final_invoice/final_invoice.service").listPaged(c, q),
  },
  "/final-invoices/by-file": {
    kind: "dossier", sorts: ["created_at"],
    list: (c, q) => at("finance/final_invoice/final_invoice.by-file").listPaged(c, q),
  },
  "/credit-notes": {
    kind: "invoice", sorts: ["invoice_date"],
    list: (c, q) => at("finance/credit_note/credit_note.service").list(c, q),
  },
  "/deposit-invoices": {
    kind: "deposit_invoice", sorts: ["issued_on", "received_on"],
    list: (c, q) => at("finance/deposit_invoice/deposit_invoice.service").listPaged(c, q),
  },
  "/receivables": {
    kind: "payment_receipt", sorts: ["received_on"],
    list: (c, q) => at("finance/smart_receivables/smart_receivables.service").listPaged(c, q),
  },
  "/journal-entries": {
    kind: "journal_entry", sorts: ["entry_date"],
    list: (c, q) => at("finance/journal_entry/journal_entry.service").listPaged(c, q),
  },
  "/assets": {
    kind: "asset", sorts: ["acquired_on"],
    list: (c, q) => at("finance/asset/asset.service").list(c, q),
  },
  "/tax/declarations": {
    kind: "tax_declaration", sorts: ["period_code", "due_on"],
    list: (c, q) => at("finance/tax_declaration/tax_declaration.service").listDeclarations(c, q),
  },
  "/financing": {
    kind: "debt_engagement", sorts: ["created_at", "due_on"],
    list: (c, q) => at("finance/debt/debt.service").list(c, q),
  },
  "/treasury-transfers": {
    kind: "treasury_transfer", sorts: ["date"],
    list: (c, q) => at("treasury/treasury_transfer/treasury_transfer.service").list(c, q),
  },
  "/treasury-accounts": {
    kind: "treasury_account", sorts: ["name"],
    list: (c, q) => at("master/treasury_account/treasury_account.service").list(c, q),
  },

  /* ── costing ── */
  "/costings": {
    kind: "costing", sorts: ["created_at"],
    list: (c, q) => at("costing/costing/costing.service").listPaged(c, q),
  },
  "/costing-requests": {
    kind: "costing_request", sorts: ["due_at", "created_at"],
    list: (c, q) => at("costing/costing_request/costing_request.service").list(c, q, EVERYTHING),
  },
  "/cash-requests": {
    kind: "cash_request", sorts: ["created_at", "due_on"],
    list: (c, q) => at("costing/cash_request/cash_request.service").list(c, q),
  },
  "/regie": {
    kind: "regie_advance", sorts: ["issued_on"],
    list: (c, q) => at("costing/regie/regie.service").list(c, q),
  },

  /* ── purchasing ── */
  "/purchase-orders": {
    kind: "purchase_order", sorts: ["created_at", "due_on"],
    list: (c, q) => at("procurement/purchase_order/purchase_order.service").list(c, q),
  },
  "/purchase-requests": {
    kind: "purchase_request", sorts: ["created_at"],
    list: (c, q) => at("procurement/purchase_request/purchase_request.service").list(c, q),
  },
  "/goods-received": {
    kind: "goods_received_note", sorts: ["received_on"],
    list: (c, q) => at("procurement/goods_received/goods_received.service").list(c, q),
  },
  "/supplier-invoices": {
    kind: "supplier_invoice", sorts: ["invoice_date", "due_on"],
    list: (c, q) => at("procurement/supplier_invoice/supplier_invoice.service").list(c, q),
  },

  /* ── sales and quotations ── */
  "/leads": {
    kind: "lead", sorts: ["created_at", "next_step_due_at", "name"],
    list: (c, q) => at("sales/lead/lead.service").list(c, q, EVERYTHING),
  },
  "/intake/enquiries": {
    kind: "contact_enquiry", sorts: ["created_at"],
    list: (c, q) => at("sales/inbound_intake/inbound_intake.service").listEnquiries(c, q),
  },
  "/success-stories": {
    kind: "success_story", sorts: ["date"],
    list: (c, q) => at("sales/success_story/success_story.service").list(c, q),
  },
  "/quotations": {
    kind: "quotation", sorts: ["created_at", "viewed_at", "valid_until", "answered_at"],
    list: (c, q) => at("commercial/quotation/quotation.service").listPage(c, q, EVERYTHING),
  },
  "/quotations/pro-formas": {
    kind: "quotation", sorts: ["answered_at"],
    list: (c, q) => at("commercial/quotation/quotation.pro-forma").listPaged(c, q),
  },
  "/extra-charge-simulations": {
    kind: "extra_charge_simulation", sorts: ["created_at", "gate_out"],
    list: (c, q) => at("commercial/extra_charge_simulation/extra_charge_simulation.service").list(c, q),
  },

  /* ── operations ── */
  "/operations": {
    kind: "dossier", sorts: ["created_at"],
    list: (c, q) => at("operations/operations_file/operations_file.service").listPaged(c, q),
  },
  "/transit-orders": {
    kind: "transit_order", sorts: ["created_at"],
    list: (c, q) => at("operations/transit_order/transit_order.service").listPaged(c, q),
  },
  "/delivery-notes": {
    kind: "delivery_note", sorts: ["delivery_date", "received_at"],
    list: (c, q) => at("operations/delivery_note/delivery_note.service").listPaged(c, q),
  },
  "/q-tickets": {
    kind: "q_ticket", sorts: ["created_at"],
    list: (c, q) => at("operations/q_ticket/q_ticket.service").list(c, q),
  },
  "/service-types": {
    kind: "service_type", sorts: ["name"],
    list: (c, q) => at("operations/service_type/service_type.service").list(c, q),
  },

  /* ── warehouse ── */
  "/inbound": {
    kind: "inbound", sorts: ["created_at"],
    list: (c, q) => at("wms/inbound/inbound.service").list(c, q),
  },
  "/locations": {
    kind: "warehouse_location", sorts: [],
    list: (c, q) => at("wms/warehouse_location/warehouse_location.service").list(c, q),
  },
  "/inventory": {
    kind: "inventory", sorts: ["created_at", "sku", "qty_on_hand"],
    list: (c, q) => at("wms/inventory/inventory.service").list(c, q),
  },
  "/outbound": {
    kind: "outbound", sorts: ["created_at", "dispatched_at"],
    list: (c, q) => at("wms/outbound/outbound.service").list(c, q),
  },
  "/equipment": {
    kind: "equipment", sorts: ["name"],
    list: (c, q) => at("wms/equipment/equipment.service").list(c, q),
  },
  "/cycle-counts": {
    kind: "cycle_count", sorts: ["created_at"],
    list: (c, q) => at("wms/cycle_count/cycle_count.service").list(c, q),
  },

  /* ── fleet ── */
  "/vehicles": {
    kind: "vehicle", sorts: ["name"],
    list: (c, q) => at("fleet/vehicle/vehicle.service").list(c, q),
  },
  "/vehicle-compliance": {
    kind: "vehicle_compliance", sorts: ["expires_on"],
    list: (c, q) => at("fleet/vehicle_compliance/vehicle_compliance.service").list(c, q),
  },
  "/work-orders": {
    kind: "work_order", sorts: ["opened_on"],
    list: (c, q) => at("fleet/work_order/work_order.service").list(c, q),
  },
  "/dispatch": {
    kind: "fleet_dispatch", sorts: ["check_out_at", "check_in_at"],
    list: (c, q) => at("fleet/fleet_dispatch/fleet_dispatch.service").list(c, q),
  },
  "/fuel": {
    kind: "fuel_log", sorts: ["created_at"],
    list: (c, q) => at("fleet/fuel_log/fuel_log.service").list(c, q),
  },
  "/drivers": {
    kind: "driver_license", sorts: ["expires_on"],
    list: (c, q) => at("fleet/driver/driver.service").list(c, q),
  },
  "/incidents": {
    kind: "incident", sorts: ["occurred_at"],
    list: (c, q) => at("fleet/incident/incident.service").list(c, q),
  },

  /* ── people ── */
  "/employees": {
    kind: "employee", sorts: ["name"],
    list: (c, q) => at("master/employees/employees.service").listPage(c, q),
  },
  "/vacancies": {
    kind: "vacancy", sorts: ["created_at", "closes_on", "name"],
    list: (c, q) => at("hr/vacancy/vacancy.service").listPage(c, q, null),
  },
  "/vacancies/talent-pool": {
    kind: "applicant", sorts: ["ai_score", "applied_at"],
    list: (c, q) => at("hr/vacancy/vacancy.service").searchPoolPage(c, q),
  },
  "/candidates": {
    kind: "applicant", sorts: ["applied_at", "next_interview_at", "ai_score", "rating", "name"],
    list: (c, query) => at("hr/candidate/candidate.service").listPage(c, { query, scopeIds: null }),
  },
  "/contracts": {
    kind: "hr_contract", sorts: ["effective_on", "ends_on"],
    list: (c, q) => at("hr/hr_contract/hr_contract.service").listPage(c, q),
  },
  "/leave": {
    kind: "leave_allowance", sorts: ["starts_on"],
    list: (c, q) => at("hr/leave_allowance/leave_allowance.service").list(c, q),
  },
  "/sops": {
    kind: "sop_document", sorts: ["name", "created_at"],
    list: (c, q) => at("hr/sop_onboarding/sop_onboarding.service").list(c, q),
  },
  "/onboarding": {
    kind: "onboarding_checklist", sorts: ["starts_on"],
    list: (c, q) => at("hr/onboarding/onboarding.service").list(c, q),
  },
  "/payroll": {
    kind: "payroll_run", sorts: ["period_code"],
    list: (c, q) => at("hr/payroll/payroll.service").listPage(c, q),
  },
  "/payroll/advances": {
    kind: "salary_advance", sorts: ["created_at"],
    list: (c, q) => at("hr/payroll/salary_advance.service").listPage(c, q),
  },
  "/trainings": {
    kind: "training", sorts: ["starts_at"],
    list: (c, q) => at("hr/training/training.service").list(c, q),
  },
  "/succession": {
    kind: "succession_plan", sorts: ["name"],
    list: (c, q) => at("hr/succession/succession.service").listPage(c, q),
  },
  "/talent-pool": {
    kind: "talent_pool", sorts: ["created_at", "last_considered_at"],
    list: (c, q) => at("hr/talent_pool/talent_pool.service").list(c, q),
  },
  "/hr/discipline": {
    // A case is a query and the sanction it led to: the day either was last changed.
    kind: "hr_query", sorts: ["created_at", "due_at"],
    list: (c, q) => at("hr/hr_discipline/hr_discipline.service").list(c, q),
  },

  /* ── master data ── */
  "/clients": {
    kind: "client", sorts: ["name"],
    list: (c, q) => at("master/client_master/client_master.service").listPaged(c, q),
  },
  "/client-applications": {
    kind: "client_application", sorts: ["submitted_at"], whole: true,
    list: (c, q) => at("master/client_application/client_application.service").list(c, q),
  },
  "/suppliers": {
    kind: "supplier", sorts: ["name"],
    list: (c, q) => at("master/supplier_master/supplier_master.service").listPaged(c, q),
  },
  "/entities": {
    kind: "corporate_entity", sorts: ["code", "name"],
    list: (c, q) => at("master/corporate_entity/corporate_entity.service").listPaged(c, q),
  },
  "/currencies": {
    kind: "currency", sorts: ["code"],
    list: (c, q) => at("master/currency/currency.service").listCurrenciesRich(c, q),
  },
  "/chart-of-accounts": {
    kind: "account", sorts: ["code"],
    list: (c, q) => at("master/chart_of_accounts/chart_of_accounts.service").list(c, q),
  },
  "/financial-dictionary": {
    kind: "dict", sorts: ["code"],
    list: (c, q) => at("master/financial_dictionary/financial_dictionary.service").listItemsPaged(c, q),
  },
  "/tax-jurisdictions": {
    kind: "tax_jurisdiction", sorts: ["country_code", "name"],
    list: (c, q) => at("master/tax_jurisdiction/tax_jurisdiction.service").list(c, q),
  },
  "/rate-providers": {
    kind: "rate_provider", sorts: ["name"],
    list: (c, q) => at("master/rate_provider/rate_provider.service").list(c, q),
  },

  /* ── library, website, accounts ── */
  "/documents": {
    kind: "document_vault", sorts: ["created_at", "trashed_at"],
    list: (c, q) => at("vault/document_vault/document_vault.service").listLibrary(c, { ceo: true, userId: NOBODY }, q),
  },
  "/insights": {
    kind: "insight_article", sorts: ["published_at"],
    list: (c, q) => at("content/insight/insight.service").listPage(c, q),
  },
  "/users": {
    kind: "app_user", sorts: ["name", "last_login_at"],
    list: (c, q) => at("security/app_user/app_user.service").listUsers(c, q),
  },
};
