"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

/** A contract is a calendar fact — an accepted timestamp would put a timezone
 *  between the agreed start date and the probation date derived from it. */
const d = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date in the form YYYY-MM-DD");

const create = z.object({
  employee_id: z.string().guid().optional(),
  kind: z.enum(["OFFER_LETTER", "EMPLOYMENT", "CONFIRMATION", "TERMINATION"]),
  effective_on: d.optional(),
  end_on: d.optional(),
  status: z.enum(["DRAFT", "ISSUED", "SIGNED", "ENDED"]).optional(),
  pdf_vault_id: z.string().guid().optional(),
  // Terms (0700). Editable directly as well as through a draft, because an HR
  // officer correcting a notice period should not have to re-run the model.
  title: z.string().max(200).optional(),
  body_md: z.string().max(60000).optional(),
  entity_id: z.string().guid().optional(),
  /* The language the contract is WRITTEN in (14402), not a rendering
   * preference: the clauses are stored in it, so changing it after drafting
   * only re-labels the letterhead. Redraft to change the text. */
  language: z.enum(["en", "fr"]).optional(),
  /* Category and echelon under the applicable collective agreement. Free text
   * because the grid belongs to the sector agreement, not to this product. */
  professional_category: z.string().max(160).optional(),
  job_title: z.string().max(160).optional(),
  gross_salary: z.number().nonnegative().optional(),
  salary_currency: z.string().length(3).optional(),
  probation_months: z.number().int().min(0).max(24).optional(),
  notice_days: z.number().int().min(0).max(365).optional(),
  working_hours: z.string().max(200).optional(),
  place_of_work: z.string().max(200).optional(),
  vacancy_id: z.string().guid().optional(),
  renews_contract_id: z.string().guid().optional(),
  signed_on: d.optional(),
  signed_by_name: z.string().max(160).optional(),
  countersigned_by_name: z.string().max(160).optional(),
});
const status = z.object({ status: z.enum(["DRAFT", "ISSUED", "SIGNED", "ENDED"]) });

/* What the drafter is TOLD. Every one of these is a term the parties agreed;
 * the model writes the prose around them and never decides one (see
 * hr_contract.draft). They are optional because a first draft is often made
 * before the salary is settled — the clause is then omitted rather than
 * invented. */
const draft = z.object({
  title: z.string().max(200).optional(),
  entity_id: z.string().guid().optional(),
  language: z.enum(["en", "fr"]).optional(),
  professional_category: z.string().max(160).optional(),
  reports_to: z.string().max(160).optional(),
  job_title: z.string().max(160).optional(),
  effective_on: d.optional(),
  end_on: d.optional(),
  gross_salary: z.number().nonnegative().optional(),
  salary_currency: z.string().length(3).optional(),
  probation_months: z.number().int().min(0).max(24).optional(),
  notice_days: z.number().int().min(0).max(365).optional(),
  working_hours: z.string().max(200).optional(),
  place_of_work: z.string().max(200).optional(),
  vacancy_id: z.string().guid().optional(),
});

/** A renewal (10708). Only the two dates a caller may override — everything
 *  else is carried from the contract being renewed, by design: a renewal
 *  continues what was agreed, it does not re-negotiate it. */
const renew = z.object({
  effective_on: d.optional(),
  end_on: d.optional(),
});

/* The terms a contract page can CLEAR. An absent key is "leave it alone", so
 * an HR officer who empties a probation period or an end date sends null, and
 * the update schema has to accept it. Every one is a nullable column (0700,
 * 14402); `update` in the service already recomputes `probation_ends_on` from
 * an explicit null. Create keeps the plain optional shape: nothing to clear. */
const clearableTerms = {
  effective_on: d.nullable().optional(),
  end_on: d.nullable().optional(),
  professional_category: z.string().max(160).nullable().optional(),
  job_title: z.string().max(160).nullable().optional(),
  gross_salary: z.number().nonnegative().nullable().optional(),
  probation_months: z.number().int().min(0).max(24).nullable().optional(),
  notice_days: z.number().int().min(0).max(365).nullable().optional(),
  working_hours: z.string().max(200).nullable().optional(),
  place_of_work: z.string().max(200).nullable().optional(),
};
const update = create.partial().extend(clearableTerms);
// AI-facing: the record id travels IN the payload — the copilot has no route param.
const aiUpdate = update.extend({ hr_contract_id: z.string().guid() });
const aiStatus = status.extend({ hr_contract_id: z.string().guid() });
const schemas = { create, update, status, draft, renew, aiUpdate, aiStatus };

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

module.exports = { create: mw("create"), update: mw("update"), status: mw("status"), draft: mw("draft"), renew: mw("renew"), schemas };
