/**
 * Worker job: read the words of one reference document's PDF, page by page
 * (src/modules/vault/reference). Job data: { scope, fileId } for a text every
 * company reads; { scope: "own", fileId, tenantMeta, env } for a company's own.
 *
 * A connection is borrowed to look and to save, never while the PDF is read. A
 * file that cannot be read is marked so (locked, or failed); only a database or
 * storage that does not answer fails the job, which is what a retry can fix.
 *
 * A page with no words is a picture of one: those are read next, by reference-scan.
 *
 * Then Praxis AI learns it, while it is still a draft (reference.learn.js). What it
 * could not learn waits for the next tick: reference-learn for the shared texts,
 * ai-memory-refresh for a company's own.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const platformDb = require("../../services/platform/db");
const { included, learnOwn, own, queueScan } = require("../../modules/vault/reference/reference.service");

module.exports = async function referenceWords(job) {
  const { scope, fileId, tenantMeta, env = "live" } = job.data || {};
  if (!fileId) throw new Error("reference-words job needs fileId");
  if (scope === "included") {
    const out = await included.readWords((fn) => fn(platformDb), fileId);
    if (out.scan) await queueScan(scope, fileId, { from: 0, live: out.live });
    await included.learn((fn) => fn(platformDb), { fileId });
    return out;
  }
  if (!tenantMeta) throw new Error("reference-words job needs tenantMeta for a company's own document");
  const withDb = (fn) => registry.withTenantConnection(tenantMeta, env, fn);
  const out = await own.readWords(withDb, fileId);
  if (out.scan) await queueScan("own", fileId, { from: 0, live: out.live }, { tenantMeta, env });
  await learnOwn(withDb, { fileId });
  return out;
};
