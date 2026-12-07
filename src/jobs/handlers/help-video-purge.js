/**
 * Worker job: the help video library's housekeeping (doc/HELP_CENTER.md §7.1). An upload that was
 * started and never finished (a closed tab, a dropped connection) leaves pieces in storage; after a
 * day they are aborted and removed, with any revision that never became whole. Platform-wide, one
 * pass for every tenant: the videos are shared.
 */
"use strict";

const service = require("../../modules/help/help-video.service");
const { logger } = require("../../config/logger");

module.exports = async function helpVideoPurge() {
  const out = await service.purge();
  if (out.uploads || out.revisions) logger.info(out, "[help-video] unfinished uploads removed");
  return out;
};
