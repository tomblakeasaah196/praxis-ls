/**
 * Worker job: the shared reference texts' housekeeping. An upload nobody
 * finished leaves pieces in storage: gone after a day. A file whose words were
 * never read (the worker was away) is asked for again.
 */
"use strict";
const platform = require("../../modules/vault/reference/reference.platform");
const { logger } = require("../../config/logger");

module.exports = async function referenceTidy() {
  const out = await platform.tidy();
  if (out.uploads || out.unread) logger.info(out, "[reference] shared texts tidied");
  return out;
};
