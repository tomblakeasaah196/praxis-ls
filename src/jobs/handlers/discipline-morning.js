/**
 * Worker job: one company's discipline, once a day. A suspension whose last day
 * has passed is over, and nothing is left waiting on somebody who is never asked
 * about lateness. The rules are in modules/hr/hr_discipline (`morning`).
 *
 * Safe to run twice: what is already settled is not found.
 *
 * Job data: { tenantMeta, env }.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const discipline = require("../../modules/hr/hr_discipline/hr_discipline.service");
const { logger } = require("../../config/logger");

module.exports = async function disciplineMorning(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("discipline-morning job needs tenantMeta");
  const out = await registry.withTenantConnection(tenantMeta, env, (c) => discipline.morning(c));
  if (out.ended || out.queries || out.warnings) logger.info({ tenant: tenantMeta.slug, env, ...out }, "[discipline] morning run");
  return out;
};
