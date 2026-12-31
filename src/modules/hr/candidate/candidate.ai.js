/** AI action manifest (AI_READINESS Rule 1) for the candidate page.
 *
 * Reads only. The page's writes are either already the vacancy manifest's
 * (`set_applicant_status`) or acts a model should not perform on a person's
 * behalf without them reading it first: a note that @mentions a colleague
 * grants that colleague access, and an interview books other people's time. */
"use strict";

const service = require("./candidate.service");
const { asks, idFrom } = require("../../../services/ai/read-facts");

module.exports = {
  entity: "applicant",
  module_key: "MOD-11",
  screens: ["candidate"],

  reads: [
    {
      key: "list_candidates",
      service: (c, p = {}) => service.list(c, { query: { vacancy_id: p.vacancy_id, status: p.status, q: p.q, limit: p.limit } }),
      permission: { module: "MOD-11", action: "view" },
      describe: "List everyone who applied, across every vacancy. Filter by vacancy_id (or \"none\" for open applications), status (APPLIED, SHORTLISTED, INTERVIEWED, HIRED, REJECTED, TALENT_POOL) or q (name, email, phone, skill, role).",
    },
    {
      key: "get_candidate",
      service: (c, id) => service.get(c, { id }),
      permission: { module: "MOD-11", action: "view" },
      describe: "One candidate by applicant_id: contact details, stage, AI score, interviewer rating, and their other applications.",
    },
    {
      key: "candidate_timeline",
      service: (c, p) => service.timeline(c, { id: p.applicant_id }),
      schema: asks({ applicant_id: idFrom("list_candidates") }),
      permission: { module: "MOD-11", action: "view" },
      describe: "What has happened to one candidate, newest first: applied, stage moves, notes, interviews, feedback, documents.",
    },
    {
      key: "candidate_interviews",
      service: (c, p) => service.listInterviews(c, { id: p.applicant_id }),
      schema: asks({ applicant_id: idFrom("list_candidates") }),
      permission: { module: "MOD-11", action: "view" },
      describe: "A candidate's interviews and each panelist's verdict, rating and remarks.",
    },
  ],

  writes: [],
};
