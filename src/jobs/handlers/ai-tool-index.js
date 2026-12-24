/**
 * Worker job: Praxis AI's tools, by meaning (doc/AI_KNOWLEDGE.md §7). What
 * each tool of the catalogue is, in English and French, is embedded ONCE, on
 * the current embeddings model, into `platform.ai_tool_passage`; vectors no
 * tool of this release says any more are dropped. A tick with nothing new
 * costs two queries and no vendor call.
 *
 * Platform-wide, one pass for every tenant: the tools are the same for all of
 * them. Every fifteen minutes and at boot, under its lock, so two workers
 * booting together embed once. No embeddings vendor: nothing to do, and the
 * tools are chosen by words alone.
 */
"use strict";

const { withCronLock } = require("../cron-lock");
const toolMeaning = require("../../services/ai/tool-meaning");
const { logger } = require("../../config/logger");

module.exports = async function aiToolIndex() {
  const out = await withCronLock("ai-tool-index", () => toolMeaning.refresh());
  if (out && (out.embedded || out.dropped || out.missing)) logger.info(out, "[ai] tools-by-meaning index refreshed");
  return out || { skipped: "another worker holds the lock" };
};
