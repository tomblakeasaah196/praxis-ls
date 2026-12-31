/** AI action manifest (AI_READINESS Rule 1) for vacancies / recruitment. */
"use strict";

const service = require("./vacancy.service");
const { scopedList } = require("../../../services/ai/caller-scope");
const validator = require("./vacancy.validator");
const careersLink = require("../careers/careers.link");
const { asks, idFrom } = require("../../../services/ai/read-facts");

module.exports = {
  entity: "vacancy",
  module_key: "MOD-11",
  screens: ["recruitment"],

  reads: [
    { key: "list_vacancies", service: scopedList(service.list), permission: { module: "MOD-11", action: "view" }, describe: "List job vacancies." },
    { key: "get_vacancy", service: service.get, permission: { module: "MOD-11", action: "view" }, describe: "Get one vacancy by id." },
    { key: "list_applicants", service: (c, p) => service.listApplicants(c, p.vacancy_id), schema: asks({ vacancy_id: idFrom("list_vacancies") }), permission: { module: "MOD-11", action: "view" }, describe: "List applicants for a vacancy." },
    /* No `origin` to pass — there is no request here — which is exactly why the
       resolver reads the registry first rather than trusting a caller's host:
       the assistant must not answer "where is our careers page?" with the ERP's
       own hostname. */
    {
      key: "careers_link",
      service: async (c) => {
        const base = await careersLink.careersBase(c);
        return { base, url: careersLink.careersIndexUrl(base) };
      },
      permission: { module: "MOD-11", action: "view" },
      describe: "Where this tenant's public careers page is published.",
    },
  ],

  /* The careers photograph (14720, `POST /:id/cover`) is deliberately not a
     write here: it is an image picked from a device and sent through the
     website-media pipeline, which a chat turn has no bytes for. `get_vacancy`
     returns `cover_vault_id`, so the assistant can still say whether a role
     has one. */
  writes: [
    {
      key: "create_vacancy",
      service: (c, p, actor) => service.create(c, { data: p, actor }),
      schema: validator.schemas.create,
      permission: { module: "MOD-11", action: "create" },
      confirm: true,
      describe: "Create a job vacancy. It starts as a draft; set_vacancy_status opens it. entity_id names the hiring company and is required when there are several.",
    },
    {
      key: "update_vacancy",
      service: (c, p, actor) => (({ vacancy_id, ...patch }) => service.update(c, { id: vacancy_id, patch, actor }))(p),
      schema: validator.schemas.aiUpdate,
      permission: { module: "MOD-11", action: "edit" },
      confirm: true,
      describe: "Update a vacancy (description, department).",
    },
    {
      key: "set_vacancy_status",
      service: (c, p, actor) => service.setStatus(c, { id: p.vacancy_id, status: p.status, actor }),
      schema: validator.schemas.aiStatus,
      permission: { module: "MOD-11", action: "edit" },
      confirm: true,
      describe: "Move a vacancy: DRAFT to OPEN, OPEN to PAUSED and back, OPEN or PAUSED to CLOSED. A closed vacancy cannot be reopened.",
    },
    {
      key: "delete_vacancy_permanently",
      service: (c, p, actor) => service.deletePermanently(c, { id: p.vacancy_id, actor }),
      schema: validator.schemas.aiDelete,
      permission: { module: "MOD-11", action: "delete" },
      confirm: true,
      describe: "Delete a vacancy for good. Only a DRAFT, or a vacancy nobody applied to; anything else must be closed instead.",
    },
    {
      key: "add_applicant",
      service: (c, p, actor) => (({ vacancy_id, ...data }) => service.addApplicant(c, { vacancyId: vacancy_id, data, actor }))(p),
      schema: validator.schemas.aiApplicant,
      permission: { module: "MOD-11", action: "edit" },
      confirm: true,
      describe: "Add an applicant to a vacancy.",
    },
    {
      key: "set_applicant_status",
      service: (c, p, actor) => service.setApplicantStatus(c, { vacancyId: p.vacancy_id, applicantId: p.applicant_id, status: p.status, startsOn: p.starts_on || null, entityId: p.entity_id || null, jobTitle: p.job_title || null, employmentType: p.employment_type || null, actor }),
      schema: validator.schemas.aiApplicantStatus,
      permission: { module: "MOD-11", action: "edit" },
      confirm: true,
      describe: "Move an applicant through the pipeline (SHORTLISTED, INTERVIEWED, HIRED, REJECTED, TALENT_POOL). HIRED creates the employee record and needs starts_on (YYYY-MM-DD).",
    },
  ],
};
