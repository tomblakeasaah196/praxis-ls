/**
 * Worker job: remind before a filed document expires (doc/DOCUMENT_LIBRARY.md
 * §10). The rules, the audiences and the ladder (60, 30, 7 days, the day) live
 * in document_vault.expiry.js; this is one tenant's morning run.
 *
 * Job data: { tenantMeta, env }.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const expiry = require("../../modules/vault/document_vault/document_vault.expiry");
const { logger } = require("../../config/logger");

module.exports = async function documentExpiry(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("document-expiry job needs tenantMeta");
  const out = await registry.withTenantConnection(tenantMeta, env, (c) => expiry.warnOn(c));
  if (out.sent) logger.info({ tenant: tenantMeta.slug, env, ...out }, "[document_vault] expiry reminders sent");
  return out;
};
