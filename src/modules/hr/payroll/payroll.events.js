"use strict";
module.exports = {
  MODULE: "MOD-17",
  RUN_CREATED: "payroll.run_created",
  // A rejected month started again (14790): audited, not a workflow event.
  RUN_REOPENED: "payroll.run_reopened",
  COMPUTED: "payroll.computed",
  STATUS_CHANGED: "payroll.status_changed",
  // The payroll approval chain's event (15130, APR-02): once per submission.
  SUBMITTED: "payroll.submitted",
  POSTED: "payroll.posted",
  // A validated run cancelled before it was paid, with its reversing entry (PAY-12).
  CANCELLED: "payroll.cancelled",
  // A run started by mistake, removed before it was submitted (PAY-16).
  DISCARDED: "payroll.discarded",
  // Money owed for a paid month, waiting for the next payslip: audited only.
  ARREARS: "payroll.arrears_recorded",
  ARREARS_WITHDRAWN: "payroll.arrears_withdrawn",
  // Bank details left Praxis in a file: audited only.
  PAY_LIST_EXPORTED: "payroll.pay_list_exported",
};
