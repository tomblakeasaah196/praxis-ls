/**
 * Worker job: email each employee their sealed payslip once the run is marked
 * Paid (14820). See modules/hr/payroll/payslip.mail for what each email is and
 * why it never sends one twice.
 *
 * In the environment the run was paid in: a TEST run's emails are suppressed
 * by the email service itself, exactly as every other sandbox send is.
 *
 * Job data: { tenantMeta, env, runId, origin }.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const mail = require("../../modules/hr/payroll/payslip.mail");

module.exports = async function payslipMail(job) {
  const { tenantMeta, env = "live", runId, origin = null } = job.data || {};
  if (!tenantMeta || !runId) throw new Error("payslip-mail needs tenantMeta and runId");
  return registry.withTenantConnection(tenantMeta, env, (c) => mail.deliverRun(c, { runId, origin, env }));
};
