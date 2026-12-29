/**
 * Worker job: keep one company's memory saying what its records say
 * (doc/AI_KNOWLEDGE.md §4). Job data: { tenantMeta, env }.
 *
 * One pass (`ingest.refreshTenantMemory`): every card lookup runs, only new and
 * changed cards are embedded, cards whose record is gone are removed. A company
 * whose memory is switched off costs one query and nothing else. A pass with
 * nothing changed costs the lookups and one comparison, and no vendor call.
 *
 * The company's own Learning texts follow (reference.learn.js): what an upload did
 * not learn, because the vendor was away or the memory was only now switched on.
 *
 * A lookup or a card that fails does not fail the job: the others are done and
 * the failure is in the log line, by name, and in the Faults list when it needs
 * a code fix (entity-cards.js). One attempt, because the next tick is the retry.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const ingest = require("../../services/ai/ingest.service");
const { learnOwn } = require("../../modules/vault/reference/reference.service");
const { logger } = require("../../config/logger");

module.exports = async function aiMemoryRefresh(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("ai-memory-refresh job needs tenantMeta");
  const out = await registry.withTenantConnection(tenantMeta, env, (c) => ingest.refreshTenantMemory(c));
  if (out.skipped) return out;
  // Its own Learning texts are part of what the company lets Praxis AI remember.
  const texts = await learnOwn((fn) => registry.withTenantConnection(tenantMeta, env, fn));

  const failedLookups = out.lookups.filter((l) => l.status === "failed").map((l) => `${l.key}: ${l.error}`);
  const capped = out.lookups.filter((l) => l.capped).map((l) => l.key);
  const summary = {
    tenant: tenantMeta.slug, env, cards: out.cards, written: out.written, unchanged: out.unchanged,
    removed: out.removed, tokens: out.tokens, not_stored: out.failed.length, learning: texts.learnt || 0, failed_lookups: failedLookups, capped,
  };
  if (failedLookups.length || out.failed.length) logger.error(summary, "[ai-memory] refreshed, with failures");
  else if (out.written || out.removed || capped.length || texts.learnt) logger.info(summary, "[ai-memory] refreshed");
  return summary;
};
