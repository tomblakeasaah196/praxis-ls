"use strict";
module.exports = {
  MODULE: "MOD-17",
  RUN_CREATED: "payroll.run_created",
  // A rejected month started again (14790): audited, not a workflow event.
  RUN_REOPENED: "payroll.run_reopened",
  COMPUTED: "payroll.computed",
  STATUS_CHANGED: "payroll.status_changed",
  // The payroll approval chain's event (15110, APR-02): once per submission.
  SUBMITTED: "payroll.submitted",
  POSTED: "payroll.posted",
};
