/**
 * Worker job: the purge console's housekeeping (PRG-01 to PRG-04), every six hours.
 *
 *   - files of a purge kept 30 days in quarantine are destroyed after that;
 *   - an Approve link nobody answered in 72 hours is marked expired;
 *   - a purge whose platform log copy failed is copied again from the
 *     tenant's own purge_log, which holds every byte of it.
 *
 * Platform-wide: one pass covers every tenant.
 */
"use strict";

const service = require("../../services/platform/purge/purge.service");
const { logger } = require("../../config/logger");

module.exports = async function purgeSweep() {
  const out = await service.sweep();
  if (out.destroyed || out.expired || out.mirrored) logger.info(out, "[purge] sweep");
  return out;
};
