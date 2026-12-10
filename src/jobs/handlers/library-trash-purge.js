/**
 * Worker job: delete for good what has been in the Library Trash for 30 days
 * (DOC-15). The rule, and what a file still in use does, live in
 * document_vault.trash.js; this is one tenant's nightly run.
 *
 * Job data: { tenantMeta, env }.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const trash = require("../../modules/vault/document_vault/document_vault.trash");
const { logger } = require("../../config/logger");

module.exports = async function libraryTrashPurge(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("library-trash-purge job needs tenantMeta");
  const out = await registry.withTenantConnection(tenantMeta, env, (c) => trash.purgeExpired(c));
  if (out.deleted || out.kept || out.failed) logger.info({ tenant: tenantMeta.slug, env, ...out }, "[document_vault] trash purge");
  return out;
};
