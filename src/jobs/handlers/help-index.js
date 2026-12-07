/**
 * Worker job: the Help Center's meaning index (doc/HELP_CENTER.md §8.3). Every
 * passage of the guide and every line, chapter and title of the shipped videos
 * is embedded ONCE, on the current embeddings model, into
 * `platform.help_passage`; vectors nothing in this release says any more are
 * dropped. A tick with nothing new costs two queries and no vendor call.
 *
 * Platform-wide, one pass for every tenant: the guide and the videos are the
 * same for all of them. Every fifteen minutes and at boot, under its lock, so
 * two workers booting together embed once. No embeddings vendor: nothing to do,
 * and Help's search answers by words alone.
 */
"use strict";

const { withCronLock } = require("../cron-lock");
const help = require("../../modules/help/help.service");
const meaning = require("../../modules/help/help-meaning");
const { logger } = require("../../config/logger");

module.exports = async function helpIndex() {
  const out = await withCronLock("help-index", () => meaning.refresh(help.units()));
  if (out && (out.embedded || out.dropped || out.missing)) logger.info(out, "[help] meaning index refreshed");
  return out || { skipped: "another worker holds the lock" };
};
