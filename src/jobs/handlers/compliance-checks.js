/**
 * Worker job: one tenant's morning compliance run. Exactly what Run Checks on
 * Control › Compliance Flags does: the batch rules, then every client,
 * supplier and employee rechecked, so a paper that expired overnight on a
 * record nobody opened is on the screen in the morning. The rules are in
 * modules/vault/compliance_flag/compliance_flag.service (`run`).
 *
 * Job data: { tenantMeta, env }.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const compliance = require("../../modules/vault/compliance_flag/compliance_flag.service");
const { logger } = require("../../config/logger");

module.exports = async function complianceChecks(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("compliance-checks job needs tenantMeta");
  const out = await registry.withTenantConnection(tenantMeta, env, (c) => compliance.run(c, { everyone: true }));
  const result = { raised: out.flags.length, ...(out.rechecked || {}) };
  if (result.party_failures) logger.warn({ tenant: tenantMeta.slug, env, ...result }, "[compliance] morning run: some parties not rechecked");
  else logger.info({ tenant: tenantMeta.slug, env, ...result }, "[compliance] morning run");
  return result;
};
