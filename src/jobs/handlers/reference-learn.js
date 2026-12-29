/**
 * Worker job: Praxis AI learns the texts every company reads, once for all of
 * them (src/modules/vault/reference/reference.learn.js). An upload is learnt as
 * it is read; this picks up what was not: texts read by an earlier release, a
 * vendor that was away, a new embeddings model.
 *
 * Under its lock, so two workers booting together learn once.
 */
"use strict";
const { withCronLock } = require("../cron-lock");
const platformDb = require("../../services/platform/db");
const { included } = require("../../modules/vault/reference/reference.service");
const { logger } = require("../../config/logger");

module.exports = async function referenceLearn() {
  const out = await withCronLock("reference-learn", () => included.learn((fn) => fn(platformDb)));
  if (out && (out.cut || out.learnt)) logger.info(out, "[reference] Praxis AI learnt shared texts");
  return out || { skipped: "another worker holds the lock" };
};
