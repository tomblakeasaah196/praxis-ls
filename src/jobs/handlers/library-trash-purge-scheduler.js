/**
 * Worker job: the Library Trash purge fan-out (DOC-15). One job per tenant and
 * per data environment: a file removed in TEST waits its 30 days and goes too,
 * so the rehearsal copy does not keep files forever.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { enqueue } = require("../queue-producer");
const { logger } = require("../../config/logger");

module.exports = async function libraryTrashPurgeScheduler() {
  const tenants = await registry.listActiveTenants();
  let enqueued = 0;
  for (const meta of tenants) {
    for (const env of meta.sandbox_schema ? ["live", "sandbox"] : ["live"]) {
      await enqueue(
        "library-trash-purge",
        "purge",
        { tenantMeta: meta, env },
        { jobId: `trashpurge:${meta.db_name}:${env}`, attempts: 2, removeOnComplete: true, removeOnFail: true },
      );
      enqueued += 1;
    }
  }
  logger.debug({ tenants: tenants.length, enqueued }, "[document_vault] trash purge scheduler tick");
  return { tenants: tenants.length, enqueued };
};
