/**
 * What a refused database rule means, in words a person can act on.
 *
 * "A value violates a domain constraint" is what somebody read when a training
 * ended before it started (Empower QA HIR-47). The rule was right and the words
 * were for nobody. Each form should catch its own mistake first, with the box
 * marked; this is the last line of defence, for the ones that do not yet.
 *
 * Postgres names the table and the constraint on a 23514, and a CHECK that
 * compares two columns is nearly always "this one comes after that one". So
 * those are listed here with the box to mark, and
 * `tests/unit/constraint-messages.test.js` reads the migrations and fails when
 * a new one is added without its sentence. A CHECK on a single column is
 * answered with the column's own name; the value is never repeated.
 */
"use strict";

const AFTER = "The end must be after the start.";
const NOT_BEFORE = "The end cannot be before the start.";
const EXPIRES = "The expiry date cannot be before the issue date.";
const TOO_MUCH = "The amount used cannot be more than the amount given.";

/** constraint name -> [sentence, the column to mark]. A CHECK nobody named is
 *  `<table>_check` in Postgres when it reads more than one column. */
const MESSAGES = {
  tax_code_check: [NOT_BEFORE, "effective_to"],
  chk_expense_rate_window: [NOT_BEFORE, "effective_to"],
  chk_advance_applied_within_amount: [TOO_MUCH, "applied_amount"],
  invoice_advance_check: ["The VAT cannot be more than the deposit it is part of.", "vat_amount"],
  chk_regie_advance_consumed_within_amount: ["What was justified and returned cannot be more than the advance.", "justified_amount"],
  entity_establishment_check: ["The closing date cannot be before the opening date.", "closed_on"],
  entity_person_check: [NOT_BEFORE, "effective_to"],
  entity_document_check: [EXPIRES, "expires_on"],
  entity_tax_registration_check: ["The end of the registration cannot be before its start.", "deregistered_on"],
  ck_vacancy_salary_range: ["The highest salary cannot be below the lowest.", "salary_max"],
  working_calendar_day_check: ["The closing time must be after the opening time.", "closes_at"],
  chk_itinerary_leg_actual_order: ["The arrival cannot be before the departure.", "actual_arrival"],
  ck_marketing_campaign_actuals_coherent: ["Deals won and opportunities cannot be more than the leads.", "actual_leads"],
  ck_leave_request_range: ["The last day cannot be before the first day.", "ends_on"],
  ck_employee_suspension_days: ["The last day cannot be before the first day.", "ends_on"],
  ck_hr_contract_term: ["The contract cannot end before it starts.", "end_on"],
  ck_appraisal_cycle_range: [NOT_BEFORE, "ends_on"],
  ck_training_window: [AFTER, "ends_at"],
  ck_training_actual_window: [NOT_BEFORE, "closed_at"],
  ck_training_attendance_presence: ["Somebody cannot leave before they join.", "left_at"],
  chk_statement_period_order: [NOT_BEFORE, "period_end"],
  chk_recon_period_order: [NOT_BEFORE, "period_end"],
  chk_supplier_invoice_paid_within_total: ["The amount paid cannot be more than the invoice total.", "amount_paid"],
  ck_employee_id_doc_dates: [EXPIRES, "id_document_expires_on"],
  employee_document_check: [EXPIRES, "expires_on"],
  employee_allowance_check: [NOT_BEFORE, "ends_on"],
  ck_site_credential_dates: [EXPIRES, "expires_on"],
  calendar_event_range: [NOT_BEFORE, "end_at"],
  treasury_account_document_check: [EXPIRES, "expiry_date"],
  treasury_account_signatory_check: [NOT_BEFORE, "effective_to"],
  task_blockage_resolve_after_raise: ["It cannot be resolved before it was raised.", "resolved_at"],
  candidate_view_grant_window: [AFTER, "expires_at"],
  candidate_interview_range: [AFTER, "ends_at"],
  reading_request_pages: ["The last page comes after the first.", "page_to"],
};

/** "certificate_expires_on" -> "Certificate expires on". */
const words = (column) => {
  const s = String(column).replace(/_(id|at)$/, "").replace(/_/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
};

/** The column of `<table>_<column>_check`, Postgres' own name for a rule on one
 *  column, or null when the constraint was named by hand. */
function columnOf({ table, constraint }) {
  const t = String(table || "");
  const m = /^(.+)_check\d*$/.exec(String(constraint || ""));
  if (!t || !m || !m[1].startsWith(`${t}_`)) return null;
  return m[1].slice(t.length + 1) || null;
}

/**
 * @returns {{ message: string, fields: object|null }} always something readable.
 */
function explain(err = {}) {
  const hit = Object.prototype.hasOwnProperty.call(MESSAGES, String(err.constraint)) ? MESSAGES[err.constraint] : null;
  if (hit) return { message: hit[0], fields: { [hit[1]]: [hit[0]] } };
  const column = err.column || columnOf(err);
  if (column) {
    const message = `The value given for "${words(column)}" is not accepted. Check it and try again.`;
    return { message, fields: { [column]: [message] } };
  }
  return { message: "One of the values on this form is not accepted. Check them and try again.", fields: null };
}

module.exports = { explain, MESSAGES };
