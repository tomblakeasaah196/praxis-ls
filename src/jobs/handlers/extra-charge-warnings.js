/**
 * Worker job: warn before the containers of a sea import start to cost extra, and
 * when they have. The rules, the audiences and the words live in
 * extra_charge_simulation.warnings.js; this is one tenant's morning run.
 *
 * Job data: { tenantMeta, env }.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const warnings = require("../../modules/commercial/extra_charge_simulation/extra_charge_simulation.warnings");
const { logger } = require("../../config/logger");

module.exports = async function extraChargeWarnings(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("extra-charge-warnings job needs tenantMeta");
  const out = await registry.withTenantConnection(tenantMeta, env, (c) => warnings.tell(c, { ctx: { tenantMeta, env } }));
  if (out.news || out.failed) logger.info({ tenant: tenantMeta.slug, env, ...out }, "[extra_charges] morning warnings");
  return out;
};
