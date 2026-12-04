/**
 * ⌘K search provider: training sessions by title, location or facilitator
 * (MOD-18).
 *
 * Trainings opted out of search while a session was a row in a side panel
 * ("a short catalogue on HR › Trainings"). Since 4 Dec 2026 each session has
 * its own page with its details and every participant, so a session typed into
 * the palette opens that page directly.
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "training",
  module: "MOD-18",
  label: { en: "Training sessions", fr: "Séances de formation" },
  route: "/hr/training",
  from: "training t",
  columns: ["t.title", "t.location", "t.facilitator"],
  select:
    "t.training_id AS id, NULL::text AS ref, t.title AS title, NULLIF(concat_ws(' · ', initcap(replace(t.status, '_', ' ')), t.location), '') AS sub, t.status AS status, COALESCE(t.starts_at::date, t.scheduled_on) AS date",
  order: "t.starts_at DESC NULLS LAST",
  url: (r) => `/hr/training/sessions/${encodeURIComponent(r.id)}`,
});
