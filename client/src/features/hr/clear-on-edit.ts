/**
 * What each HR edit form may clear. The mechanism is `withClears` in
 * `@/lib/clear-on-edit`.
 */

/* ── What each HR edit form may clear ───────────────────────────────────────
 * Every key here maps to a nullable column. A required field, a NOT NULL
 * column (a vacancy's headcount) and a select with no blank option (a
 * contract's currency) are left out on purpose. */

/** A deduction's schedule and its authority (`salary_advance`, 14790). The
 *  reason is not here: a damage recovery with its reason wiped is a deduction
 *  nobody can explain, so the reason is edited, never emptied. */
export const ADVANCE_CLEARABLE = ["note", "incident_on", "legal_ref", "legal_verified_on"] as const;

/** The terms on a contract page. `title` is the contract's name and the
 *  currency is a select with no blank, so neither is here. */
export const CONTRACT_TERMS_CLEARABLE = [
  "professional_category",
  "job_title",
  "effective_on",
  "end_on",
  "gross_salary",
  "probation_months",
  "notice_days",
  "working_hours",
  "place_of_work",
] as const;

/** A house rule's editor (`hr_rule.description`). */
export const HR_RULE_CLEARABLE = ["description"] as const;

/** The vacancy editor. The 0684 advert fields already send null; these are
 *  the older ones that still went absent. `headcount` is NOT NULL DEFAULT 1. */
export const VACANCY_CLEARABLE = [
  "description",
  "employment_type",
  "location",
  "experience_years_min",
  "salary_min",
  "salary_max",
  "closes_on",
] as const;
