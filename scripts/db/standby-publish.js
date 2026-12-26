#!/usr/bin/env node
/**
 * Prepare every database on this server to be copied by the live standby
 * (doc/STANDBY.md). Run by the compose `migrate` service after the
 * migrations, on every deploy. Does nothing unless STANDBY_PUBLISH=true.
 *
 *   node scripts/db/standby-publish.js
 *
 * Exits 0 even when one database could not be prepared: the deploy must not
 * fail over the copy. It is never silent though: each one is a warning in the
 * console (Monitoring, Faults), and the standby agent on the ops server reports
 * a copy that stopped updating within minutes.
 */
"use strict";

const { config } = require("../../src/config/env");

/** A warning in the console's Faults. Never throws: see the header. */
async function warn(problem, error) {
  const err = new Error(problem);
  err.name = "LiveCopyNotPrepared";
  try {
    await require("../../src/shared/observability/error-reporter").report(err, {
      origin: "server",
      severity: "warning",
      route: "deploy/standby-publish",
      extra: { error },
    });
    await require("../../src/shared/observability/shutdown-flush").flushTelemetry(3000);
  } catch (e) {
    console.error(`[standby] could not record the warning: ${e.message}`);
  }
}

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
  for (const r of out.results.filter((x) => !x.ok)) {
    await warn(`This deploy could not prepare ${r.db} for its live copy on the second server`, r.error);
  }
}

main().then(
  () => process.exit(0),
  async (err) => {
    console.error(`[standby] could not prepare the databases for the live copy: ${err.message}`);
    await warn("This deploy could not prepare the databases for their live copy on the second server", err.message);
    process.exit(0);
  },
);
