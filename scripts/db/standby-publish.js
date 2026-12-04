#!/usr/bin/env node
/**
 * Prepare every database on this server to be copied by the live standby
 * (doc/STANDBY.md). Run by the compose `migrate` service after the
 * migrations, on every deploy. Does nothing unless STANDBY_PUBLISH=true.
 *
 *   node scripts/db/standby-publish.js
 *
 * Exits 0 even when one database could not be prepared: the deploy must not
 * fail over the copy, and the standby agent on the ops server reports a copy
 * that stopped updating within minutes.
 */
"use strict";

const { config } = require("../../src/config/env");

async function main() {
  if (!config.STANDBY_PUBLISH) {
    console.warn("[standby] STANDBY_PUBLISH is off: nothing to prepare");
    return;
  }
  const publisher = require("../../src/services/platform/standby/publisher");
  const out = await publisher.ensureAll();
  console.warn(
    `[standby] replication role: ${out.role.role ? "ready" : `not set up (${out.role.reason})`}; ` +
      out.results.map((r) => `${r.db} ${r.ok ? "ready" : `FAILED: ${r.error}`}`).join(", "),
  );
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(`[standby] could not prepare the databases for the live copy: ${err.message}`);
    process.exit(0);
  },
);
