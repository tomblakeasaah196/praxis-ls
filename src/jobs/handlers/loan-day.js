/**
 * Worker job: what the loans of one company do by themselves (MOD-53). The
 * month's interest enters the books on each loan's day, and the people picked
 * for a loan are reminded of what is due. It pays nobody.
 *
 * Safe to run as often as wanted: a month is charged once and a reminder
 * claimed once (debt.interest.js, debt.reminders.js). A loan that cannot be
 * recorded is set aside, said to the people picked for it, and does not stop
 * the others.
 *
 * Job data: { tenantMeta, env }.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const daily = require("../../modules/finance/debt/debt.daily");
const { logger } = require("../../config/logger");

module.exports = async function loanDay(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("loan-day job needs tenantMeta");
  const out = await registry.withTenantConnection(tenantMeta, env, (c) => daily.run(c));
  if (out.booked || out.reminded || out.failed.length) {
    logger.info({ tenant: tenantMeta.slug, env, booked: out.booked, reminded: out.reminded, failed: out.failed }, "[loans] interest and reminders");
  }
  return out;
};
