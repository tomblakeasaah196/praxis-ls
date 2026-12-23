/**
 * Worker job: the 24-hour reminders and 48-hour escalations for one tenant
 * environment. The work is `approval-reminders.sweep`; this is the connection
 * and the logging around it.
 *
 * `attempts: 1` on purpose: every reminder is claimed in the database before
 * it is sent, so a retry would find nothing to do, and the next sweep is a
 * quarter of an hour away.
 *
 * Account Opening Form applications left unsigned for a day or undecided for
 * two ride the same tick (client_application.alerts.js): the same kind of wait,
 * claimed the same way. Its failure is its own and costs the approvals nothing.
 *
 * Job data: { tenantMeta, env }.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const reminders = require("../../services/workflow/approval-reminders");
const { logger } = require("../../config/logger");

module.exports = async function approvalReminder(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("approval-reminder job needs tenantMeta");
  if (env !== "live" && env !== "sandbox") throw new Error(`approval-reminder: unknown env ${env}`);
  const out = await registry.withTenantConnection(tenantMeta, env, (c) => reminders.sweep(c));
  try {
    const applications = await registry.withTenantConnection(tenantMeta, env, (c) =>
      require("../../modules/master/client_application/client_application.alerts").sweep(c));
    if (applications.unsigned || applications.undecided) {
      logger.info({ tenant: tenantMeta.slug, env, ...applications }, "[account-opening] waiting applications followed up");
    }
    out.applications = applications;
  } catch (err) {
    logger.error({ err, tenant: tenantMeta.slug, env }, "[account-opening] waiting applications could not be followed up");
  }
  if (out.reminded || out.escalated) {
    logger.info({ tenant: tenantMeta.slug, env, ...out }, "[approvals] reminders sent");
  }
  return out;
};
