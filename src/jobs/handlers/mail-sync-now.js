/**
 * Worker job: one mailbox's Sync Now, from the line every organisation shares
 * (src/modules/mail/mail/sync-now.js). Job data: { tenantMeta, env,
 * connectionId }. Concurrency 1 in workers.js: one mailbox at a time.
 *
 * Like the old in-request Sync Now, it ignores the sync brake: a person asked
 * for this mailbox now. Its answer ({ inserted, fetched } or { error }) is
 * what the screen shows as "Synced: 12 new".
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const mail = require("../../modules/mail/mail/mail.service");
const stopping = require("../stopping");

module.exports = async function mailSyncNow(job) {
  const { tenantMeta, env = "live", connectionId } = job.data || {};
  if (!tenantMeta || !connectionId) throw new Error("mail-sync-now job needs tenantMeta and connectionId");
  return registry.withTenantConnection(tenantMeta, env, (c) =>
    mail.syncConnection(c, connectionId, {
      slug: tenantMeta.slug, tenantMeta, env, stopRequested: stopping.isStopping,
    }));
};
