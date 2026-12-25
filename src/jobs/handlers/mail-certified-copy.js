/**
 * Worker job: prepare one certified copy of emails
 * (src/modules/mail/certified_copy). Job data: { tenantMeta, env, copyId }.
 *
 * A connection is borrowed for each step and given back: reading a hundred
 * originals from a mail server, then printing them, is minutes a connection
 * must not be held for. A copy that cannot be prepared is marked so, and the
 * person asks for it again; it is never retried by itself.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const copies = require("../../modules/mail/certified_copy/certified_copy.service");

module.exports = async function mailCertifiedCopy(job) {
  const { tenantMeta, env = "live", copyId } = job.data || {};
  if (!tenantMeta || !copyId) throw new Error("mail-certified-copy job needs tenantMeta and copyId");
  const row = await copies.prepare(copyId, {
    slug: tenantMeta.slug,
    run: (fn) => registry.withTenantConnection(tenantMeta, env, fn),
  });
  return { ready: Boolean(row) };
};
