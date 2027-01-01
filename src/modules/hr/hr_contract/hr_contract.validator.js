"use strict";
const { z } = require("zod");
const { emailWindow } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

/** A contract is a calendar fact — an accepted timestamp would put a timezone
 *  between the agreed start date and the probation date derived from it. */
const d = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date in the form YYYY-MM-DD");

/* The kinds (14830 widened 0360's four to seven). The list is the library's,
 * so the validator, the wording and the PDF cannot disagree about it. */
const { KIND_KEYS } = require("./library");
const kind = z.enum(KIND_KEYS);

/* A clause as the editor and the Configure page send it. Only the editable
 * parts: whether it is statutory, which term it is for and what it requires
 * come back from the standard on read (library/index.js normalise), so a
 * client cannot declare a statutory clause optional by saying so. */
const clause = z.object({
  key: z.string().regex(/^[a-z0-9_]{1,64}$/, "A clause key is lower case letters, digits and underscores"),
  title: z.string().max(200),
  body: z.string().max(20000),
  enabled: z.boolean().optional(),
  term: z.enum(["any", "fixed", "indefinite"]).optional(),
});
const clauses = z.array(clause).max(80);

/* The values typed on a contract, by field key (library/fields.js). Bounded
 * rather than enumerated: an unknown key is harmless (nothing reads it) and
 * the catalog grows faster than a validator is edited. */
const fields = z.record(
  z.string().regex(/^[a-z0-9_]{1,48}$/),
  z.union([z.string().max(20000), z.number(), z.boolean(), z.null()]),
);

const create = z.object({
  employee_id: z.string().guid().optional(),
  kind,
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
  // The engine (14830): wording, typed values, and what an amendment amends.
  clauses: clauses.optional(),
  acceptance: z.string().max(2000).optional(),
  fields: fields.optional(),
  probation_days: z.number().int().min(0).max(365).optional(),
  amends_contract_id: z.string().guid().optional(),
  signed_on: d.optional(),
  signed_by_name: z.string().max(160).optional(),
  countersigned_by_name: z.string().max(160).optional(),
});
const status = z.object({ status: z.enum(["DRAFT", "ISSUED", "SIGNED", "ENDED"]) });

/* What the drafter is asked for (14830): one field, and optionally what the
 * operator has written in it so far, which the model improves rather than
 * replaces. The terms it writes around are read from the contract itself. */
const draft = z.object({
  field: z.enum(["duties", "objectives", "scope"]).optional(),
  current: z.string().max(4000).optional(),
});

/* The editor's unsaved state, for the live preview: the same shape a PATCH
 * carries, never written. */
const preview = z.object({
  fields: fields.optional(),
  clauses: clauses.optional(),
  acceptance: z.string().max(2000).nullable().optional(),
  language: z.enum(["en", "fr"]).optional(),
  job_title: z.string().max(160).nullable().optional(),
  gross_salary: z.number().nonnegative().nullable().optional(),
  salary_currency: z.string().length(3).optional(),
  effective_on: d.nullable().optional(),
  end_on: d.nullable().optional(),
  place_of_work: z.string().max(200).nullable().optional(),
  professional_category: z.string().max(160).nullable().optional(),
  notice_days: z.number().int().min(0).max(365).nullable().optional(),
  probation_months: z.number().int().min(0).max(24).nullable().optional(),
  probation_days: z.number().int().min(0).max(365).nullable().optional(),
});

/* A tenant template (Contracts › Configure). The kind and language travel in
 * the URL; the body is the wording. */
const template = z.object({
  clauses: clauses.min(1),
  acceptance: z.string().max(2000).nullable().optional(),
});
const templatePreview = template.extend({ clauses });

/* The tenant's contract defaults, edited on the same page. */
const pair = z.object({ en: z.string().max(300).optional(), fr: z.string().max(300).optional() });
const config = z.object({
  entities: z.array(z.object({
    entity_id: z.string().uuid(),
    collective_agreement: pair.optional(),
  })).max(50).optional(),
  weekly_hours: z.number().positive().max(60).nullable().optional(),
  leave_days_per_month: z.number().positive().max(5).nullable().optional(),
});

/* Signing (14830). `proof` is the passkey, password or emailed code, read and
 * verified by signing-proof.fromRequest (so it must survive this schema, which
 * strips unknown keys). `mark_image_b64` is a signature drawn on the spot by an
 * employee who has no My Signature yet; without it their own is applied. */
const sign = z.object({
  proof: z.unknown().optional(),
  mark_image_b64: z.string().max(600000).optional(),
});

/** Sending the contract to the person to sign by email (EMP-04): which of their addresses, and an optional note. */
const sendToSign = z.object({
  // One of the addresses the contract or the staff file holds; the service refuses any other.
  email: z.string().trim().max(320).optional().nullable(),
  message: z.string().trim().max(500).optional().nullable(),
  // What was chosen at the top of the email window: From, the copies, the conversation.
  mail: emailWindow.choice.optional(),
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
  probation_days: z.number().int().min(0).max(365).nullable().optional(),
  acceptance: z.string().max(2000).nullable().optional(),
};
const update = create.partial().extend(clearableTerms);
// AI-facing: the record id travels IN the payload — the copilot has no route param.
const aiUpdate = update.extend({ hr_contract_id: z.string().guid() });
/* Two actions, because they ask for two grants (PEO-19): advancing is `edit`,
 * signing off or ending is `approve`, exactly as on the screen. */
const aiIssue = z.object({ hr_contract_id: z.string().guid() });
const aiDecide = z.object({ hr_contract_id: z.string().guid(), status: z.enum(["SIGNED", "ENDED"]) });
const schemas = { create, update, status, draft, renew, preview, template, templatePreview, config, sign, sendToSign, aiUpdate, aiIssue, aiDecide };

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

module.exports = {
  create: mw("create"), update: mw("update"), status: mw("status"), draft: mw("draft"), renew: mw("renew"),
  preview: mw("preview"), template: mw("template"), templatePreview: mw("templatePreview"), config: mw("config"), sign: mw("sign"),
  sendToSign: mw("sendToSign"),
  schemas,
};
