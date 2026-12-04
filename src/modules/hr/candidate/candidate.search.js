/**
 * ⌘K search provider: candidates by name, email or phone (MOD-11).
 *
 * Gated on the recruitment `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract). Opens the candidate's
 * own page, so a name typed into the palette lands on the CV, the notes and
 * the interviews in one step.
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "applicant",
  module: "MOD-11",
  label: { en: "Candidates", fr: "Candidats" },
  route: "/hr/recruitment",
  from: "job_applicant a LEFT JOIN vacancy v ON v.vacancy_id = a.vacancy_id",
  columns: ["a.full_name", "a.email", "a.phone"],
  select: "a.applicant_id AS id, NULL::text AS ref, a.full_name AS title, NULLIF(concat_ws(' · ', v.title, initcap(replace(a.status, '_', ' '))), '') AS sub, a.status AS status, a.applied_at AS date",
  order: "a.applied_at DESC NULLS LAST",
  url: (r) => `/hr/candidates/${encodeURIComponent(r.id)}`,
});
