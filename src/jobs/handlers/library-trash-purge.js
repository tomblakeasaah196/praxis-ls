/**
 * Worker job: delete for good what has been in the Library Trash for 30 days
 * (DOC-15). The rule, and what a file still in use does, live in
 * document_vault.trash.js; this is one tenant's nightly run. With it go the
 * heavy originals behind lighter PDFs whose 30 days are over
 * (document_vault.originals.js), and the company's own reference documents
 * removed 30 days ago (reference.service.js).
 *
 * Job data: { tenantMeta, env }.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const trash = require("../../modules/vault/document_vault/document_vault.trash");
const originals = require("../../modules/vault/document_vault/document_vault.originals");
const reference = require("../../modules/vault/reference/reference.service");
const { logger } = require("../../config/logger");

module.exports = async function libraryTrashPurge(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("library-trash-purge job needs tenantMeta");
  const out = await registry.withTenantConnection(tenantMeta, env, async (c) => ({
    ...(await trash.purgeExpired(c)),
    ...(await originals.purgeExpired(c)),
    ...(await reference.tidy(c, { tenantMeta, env })),
  }));
  if (Object.values(out).some(Boolean)) logger.info({ tenant: tenantMeta.slug, env, ...out }, "[document_vault] trash purge");
  return out;
};
