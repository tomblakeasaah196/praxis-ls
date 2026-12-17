"use strict";
const service = require("./outflow.service");
const validator = require("./outflow.validator");

/**
 * Outflows (MOD-77): the assistant reads the report. It has no write here: a
 * line's family is Finance's judgement, kept with a reason in the audit log,
 * and money is raised as a payment request (draft_cash_request), never here.
 *
 * Permission verbs mirror outflow.routes.js (view).
 */
module.exports = {
  entity: "outflow",
  module_key: "MOD-77",
  screens: ["payments_outflows"],
  ai_writes: false,
  reads: [
    {
      key: "list_outflows", service: service.list, schema: validator.schemas.aiList,
      permission: { module: "MOD-77", action: "view" },
      describe: "Money that left the company for good, one row per payment request line paid directly or per receipt that justified a cash advance: date, family (OPERATING, ADMINISTRATIVE, INVESTING, FINANCING), sub-family, payee, amount, request number, file. Filter by from/to (YYYY-MM-DD, this year to date by default), entity_id, family, sub_family, q.",
    },
    {
      key: "outflows_summary", service: service.summary, schema: validator.schemas.aiList,
      permission: { module: "MOD-77", action: "view" },
      describe: "The Outflows figures: out this month and this year, held in cash advances (not an outflow), overdue advances, approved requests waiting to be paid; totals by family and sub-family, by month, and the top payees, for a period.",
    },
    {
      key: "outflows_reconciliation", service: service.reconciliation, schema: validator.schemas.aiList,
      permission: { module: "MOD-77", action: "view" },
      describe: "Outflows against the cash-flow statement's outflow lines, section by section (operating, investing, financing) for a period, with what explains any difference (advances aged into a staff receivable, transfer fees, money paid outside payment requests).",
    },
  ],
  writes: [],
};
