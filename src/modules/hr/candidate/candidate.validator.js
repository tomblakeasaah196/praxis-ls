"use strict";
/**
 * Request shapes for the candidate page. Every free-text field is bounded:
 * notes and remarks are HTML from the rich editor and are sanitised again in
 * the service, so the bound here is about size, not about safety.
 */
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

const STAGES = ["APPLIED", "SHORTLISTED", "INTERVIEWED", "HIRED", "REJECTED", "TALENT_POOL"];
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");

const listQuery = z.object({
  vacancy_id: z.union([z.string().guid(), z.literal("none")]).optional(),
  status: z.enum(STAGES).optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(2000).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  // Which names it takes is the list's own to say (candidate.repo.js).
  sort: z.string().trim().max(64).optional(),
});

const stageCountsQuery = z.object({
  vacancy_id: z.union([z.string().guid(), z.literal("none")]).optional(),
});

const status = z.object({
  status: z.enum(STAGES),
  // The move into Hired makes the employee record from these (vacancy.hire).
  starts_on: isoDate.nullable().optional(),
  entity_id: z.string().guid().nullable().optional(),
  job_title: z.string().trim().max(200).nullable().optional(),
  employment_type: z.string().trim().max(40).nullable().optional(),
}).strict();

const bulkStatus = z.object({
  applicant_ids: z.array(z.string().guid()).min(1).max(200),
  status: z.enum(STAGES),
}).strict();

const details = z.object({
  full_name: z.string().trim().min(1).max(200).optional(),
  email: z.string().trim().email().max(200).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
}).strict();

const note = z.object({
  body_html: z.string().min(1).max(60000),
  pinned: z.boolean().optional(),
  mention_user_ids: z.array(z.string().guid()).max(20).optional(),
}).strict();

const notePatch = z.object({
  body_html: z.string().min(1).max(60000).optional(),
  pinned: z.boolean().optional(),
}).strict().refine((v) => v.body_html !== undefined || v.pinned !== undefined, { message: "nothing to change" });

const interview = z.object({
  title: z.string().trim().max(200).optional(),
  starts_at: z.string().datetime({ offset: true }),
  duration_minutes: z.coerce.number().int().min(10).max(480).optional(),
  format: z.enum(["IN_PERSON", "PHONE", "VIDEO"]),
  location: z.string().trim().max(300).nullable().optional(),
  meeting_url: z.string().trim().url().max(1000).nullable().optional(),
  panel_user_ids: z.array(z.string().guid()).max(12).optional(),
}).strict();

const interviewPatch = z.object({
  status: z.enum(["SCHEDULED", "DONE", "CANCELLED"]).optional(),
  invite_sent: z.boolean().optional(),
  // Reschedule: any of these moves the interview, its calendar entry and its
  // reminder, and tells the panel (HIR-17).
  starts_at: z.string().datetime({ offset: true }).optional(),
  duration_minutes: z.number().int().min(10).max(480).optional(),
  format: z.enum(["IN_PERSON", "PHONE", "VIDEO"]).optional(),
  location: z.string().trim().max(300).nullable().optional(),
  meeting_url: z.string().trim().url().max(1000).nullable().optional(),
}).strict();

const feedback = z.object({
  rating: z.number().min(1).max(5).multipleOf(0.5).nullable().optional(),
  verdict: z.enum(["HIRE", "NO_HIRE", "UNSURE"]).nullable().optional(),
  remarks_html: z.string().max(60000).nullable().optional(),
}).strict();

const document = z.object({
  label: z.string().trim().min(1).max(160),
  data_url: z.string().min(1).max(12_000_000),
  filename: z.string().trim().max(200).optional(),
}).strict();

const request = z.object({
  items: z.array(z.string().trim().min(1).max(160)).min(1).max(15),
  due_on: isoDate.nullable().optional(),
  message: z.string().trim().max(2000).nullable().optional(),
  language: z.enum(["en", "fr"]).optional(),
}).strict();

const followup = z.object({
  due_on: isoDate,
  note: z.string().trim().min(1).max(300),
}).strict();

const render = z.object({
  key: z.string().trim().min(1).max(40),
  language: z.enum(["en", "fr"]).optional(),
  interview_id: z.string().guid().nullable().optional(),
}).strict();

const template = z.object({
  subject: z.string().trim().min(1).max(300),
  body_html: z.string().min(1).max(60000),
}).strict();

const schemas = {
  listQuery, stageCountsQuery, status, bulkStatus, details, note, notePatch, interview, interviewPatch, feedback,
  document, request, followup, render, template,
};

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};
const qmw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  req.validatedQuery = p.data;
  return next();
};

module.exports = {
  listQuery: qmw("listQuery"),
  stageCountsQuery: qmw("stageCountsQuery"),
  status: mw("status"),
  bulkStatus: mw("bulkStatus"),
  note: mw("note"),
  notePatch: mw("notePatch"),
  interview: mw("interview"),
  details: mw("details"),
  interviewPatch: mw("interviewPatch"),
  feedback: mw("feedback"),
  document: mw("document"),
  request: mw("request"),
  followup: mw("followup"),
  render: mw("render"),
  template: mw("template"),
  schemas,
};
