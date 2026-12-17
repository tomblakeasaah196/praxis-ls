/** AI action manifest (AI_READINESS Rule 1) for appraisals. */
"use strict";

const service = require("./appraisal.service");
const validator = require("./appraisal.validator");
const review = require("./appraisal.review");
const round = require("./appraisal.round");
const templates = require("./appraisal.template");

module.exports = {
  entity: "appraisal",
  module_key: "MOD-13",
  screens: ["appraisals"],

  reads: [
    { key: "list_appraisals", service: service.list, permission: { module: "MOD-13", action: "view" }, describe: "List performance appraisals." },
    { key: "get_appraisal", service: service.get, permission: { module: "MOD-13", action: "view" }, describe: "Get one appraisal by id." },
    { key: "list_appraisal_cycles", service: (c) => review.listCycles(c), permission: { module: "MOD-13", action: "view" }, describe: "List appraisal rounds (Open, Scoring, Released, Closed) with how many reviews and self-assessments each has." },
    { key: "list_appraisal_reviews", service: (c, q) => review.listReviews(c, q), permission: { module: "MOD-13", action: "view" }, describe: "List the reviews in an appraisal round (pass cycle_id): employee, status, overall score and band." },
    { key: "list_kpi_templates", service: (c) => templates.list(c), permission: { module: "MOD-13", action: "view" }, describe: "List the KPI templates that start an appraisal round: one per job title, plus the company default. Each KPI is numeric (a target in a unit such as percent or hours, perhaps scored from evidence) or text (what good looks like, rated by hand), with a weight; a template's weights add up to 100." },
    { key: "list_roles_without_kpi_template", service: (c) => templates.missingRoles(c), permission: { module: "MOD-13", action: "view" }, describe: "List the job titles held by active staff that have no KPI template yet. Starting a round fills them from the shared role library." },
  ],

  writes: [
    {
      key: "start_appraisal_cycle",
      service: (c, p, actor) => round.createRound(c, { data: p, actor }),
      schema: validator.schemas.cycle,
      permission: { module: "MOD-13", action: "approve" },
      confirm: true,
      describe: "Start an appraisal round: name, the period, and who is in it (everyone, some departments or picked people). A role with no KPI template is first given one from the shared role library; each person's KPI targets are copied from the template for their job title (or the company default), and each person is told to rate themselves.",
    },
    {
      key: "create_kpi_template",
      service: (c, p, actor) => templates.create(c, { data: p, actor }),
      schema: validator.schemas.template,
      permission: { module: "MOD-13", action: "edit" },
      confirm: true,
      describe: "Save a KPI template for a job title: a name, the job title, and its KPIs. Each KPI is numeric (metric, target_value, target_unit: percent, minutes, hours, days, count, XAF or EUR, optional auto_source) or text (metric and target_text, what good looks like), each with a weight; the weights must add up to 100.",
    },
    {
      key: "create_appraisal",
      service: (c, p, actor) => service.create(c, { data: p, actor }),
      schema: validator.schemas.create,
      permission: { module: "MOD-13", action: "create" },
      confirm: true,
      describe: "Record an appraisal against a KPI target for a period.",
    },
    {
      key: "update_appraisal",
      service: (c, p, actor) => (({ appraisal_id, ...patch }) => service.update(c, { id: appraisal_id, patch, actor }))(p),
      schema: validator.schemas.aiUpdate,
      permission: { module: "MOD-13", action: "edit" },
      confirm: true,
      describe: "Update an appraisal (actual value, rating, comments).",
    },
  ],
};
