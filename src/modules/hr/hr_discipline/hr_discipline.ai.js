/**
 * AI action manifest (AI_ARCHITECTURE §2) for discipline cases (MOD-71).
 *
 * The Discipline tab's own list: a query with the sanction that followed it,
 * or a sanction that stands alone, each with its stage. It answers "what is
 * waiting on HR" and "is anything waiting for the CEO" in one read. Writes are
 * on the records themselves (hr_query.ai.js, hr_sanction.ai.js).
 */
"use strict";

const service = require("./hr_discipline.service");

const MOD = "MOD-71";

module.exports = {
  entity: "hr_discipline",
  module_key: MOD,
  screens: [],

  reads: [
    {
      key: "list_discipline_cases",
      service: service.list,
      permission: { module: MOD, action: "view" },
      describe: "List discipline cases (a query and the sanction that followed it, or a sanction alone) with their stage: TO_DECIDE, OVERDUE, AWAITING_APPROVAL, AWAITING_ANSWER, SANCTIONED, LIFTED, CLOSED or REJECTED. Filter with view (open, closed, all), stage, employee_id or q.",
    },
    {
      key: "discipline_summary",
      service: service.summary,
      permission: { module: MOD, action: "view" },
      describe: "How many discipline cases sit at each stage (for example how many answers wait for HR's decision, and how many sanctions wait for the CEO).",
    },
  ],

  writes: [],
};
