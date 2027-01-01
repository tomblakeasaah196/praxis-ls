/**
 * AI action manifest (AI_ARCHITECTURE §2) for discipline cases (MOD-71).
 *
 * The Discipline tab's own list: a query with the sanction that followed it,
 * or a sanction that stands alone, each with its stage. It answers "what is
 * waiting on HR" and "is anything waiting for the CEO" in one read. Writes are
 * on the records themselves (hr_query.ai.js, hr_sanction.ai.js), except who is
 * never asked about lateness, which belongs to the person.
 */
"use strict";

const service = require("./hr_discipline.service");
const validator = require("./hr_discipline.validator");
const { asks, word } = require("../../../services/ai/read-facts");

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
      service: (c, p) => service.summary(c, p),
      schema: asks({ q: word("Part of the employee's name or of the case's subject, every case when left out").optional() }),
      permission: { module: MOD, action: "view" },
      describe: "How many discipline cases sit at each stage (for example how many answers wait for HR's decision, and how many sanctions wait for the CEO). With q, of those it finds only.",
    },
  ],

  writes: [
    {
      key: "set_lateness_exemption",
      service: (c, { employee_id: employeeId, ...data }, actor) => service.setExemption(c, { employeeId, data, actor }),
      schema: validator.schemas.aiExemption,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Take one employee out of lateness queries (exempt: true, with a note saying why), or put them back (exempt: false). Exempting closes the lateness queries waiting on them. The person at the top of the company never gets one.",
    },
  ],
};
