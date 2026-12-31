/**
 * Worker job: read the next few pages of a scan in Learning, so it can be
 * searched (src/modules/vault/reference/reference.scan.js). Job data is
 * reference-words' own: { scope, fileId } or, for a company's document,
 * { scope: "own", fileId, tenantMeta, env }.
 *
 * One queue, one job at a time (SCAN_PAGES_AT_ONCE in workers.js): a scan is read in
 * the spare time of the server, and several take turns, a few pages each, those people
 * already read before the drafts. Storage or a database that does not
 * answer fails the job, which tries again; every page read so far is kept.
 */
"use strict";
const stopping = require("../stopping");
const registry = require("../../services/tenant/registry.service");
const platformDb = require("../../services/platform/db");
const service = require("../../modules/vault/reference/reference.service");
const platform = require("../../modules/vault/reference/reference.platform");
const readers = require("../../modules/vault/reference/reference.praxis");

module.exports = async function referenceScan(job) {
  const { scope, fileId, tenantMeta, env = "live" } = job.data || {};
  if (!fileId) throw new Error("reference-scan job needs fileId");
  const ours = scope === "included";
  if (!ours && !tenantMeta) throw new Error("reference-scan job needs tenantMeta for a company's own document");
  const withDb = ours ? (fn) => fn(platformDb) : (fn) => registry.withTenantConnection(tenantMeta, env, fn);
  const out = await (ours ? service.included : service.own).readScan(withDb, fileId, {
    ask: ours ? readers.forEveryone : (picture) => readers.forCompany(withDb, picture),
    done: ours ? platform.tellScanned : service.tellScanned,
    stopping: stopping.isStopping,
  });
  if (out.more) await service.queueScan(scope, fileId, { from: out.from, live: out.live }, ours ? {} : { tenantMeta, env });
  else await (ours ? service.included.learn : service.learnOwn)(withDb, { fileId });
  return out;
};
