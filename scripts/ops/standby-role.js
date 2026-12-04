#!/usr/bin/env node
/**
 * Which server is in charge, as this server sees it (doc/STANDBY_RUNBOOK.md).
 *
 *   node scripts/ops/standby-role.js                  show it
 *   node scripts/ops/standby-role.js --require-active exit 1 while the standby
 *                                                     is in charge (the compose
 *                                                     `migrate` service runs it
 *                                                     first, so a deploy cannot
 *                                                     migrate a dormant server)
 *   node scripts/ops/standby-role.js --take-over      EMERGENCY ONLY: the ops
 *                                                     server is gone for good
 *                                                     and this server must serve
 *                                                     again. Writes a note one
 *                                                     epoch past the newest one
 *                                                     known, signed here. Then
 *                                                     restart the app. Never
 *                                                     while the standby serves
 *                                                     users: two servers would
 *                                                     take writes.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { config } = require("../../src/config/env");
const guard = require("../../src/services/platform/standby/role-guard");
const role = require("../../src/services/platform/standby/role");

async function main() {
  const args = process.argv.slice(2);
  if (!config.STANDBY_ROLE_URL) {
    console.warn("[standby-role] STANDBY_ROLE_URL is not set: this server is always active");
    return 0;
  }
  const r = await guard.current();
  if (args.includes("--take-over")) {
    const note = role.sign(config.ENCRYPTION_KEY, { active: "main", epoch: r.epoch + 1 });
    fs.mkdirSync(path.dirname(config.STANDBY_ROLE_CACHE), { recursive: true });
    fs.writeFileSync(config.STANDBY_ROLE_CACHE, JSON.stringify(note));
    console.warn(`[standby-role] this server is now active (epoch ${note.epoch}); restart its app. Tell the ops server before it comes back.`);
    return 0;
  }
  console.warn(`[standby-role] active: ${r.active === "main" ? "this server" : "the standby server"} (epoch ${r.epoch}, from ${r.source})`);
  if (args.includes("--require-active") && r.active === "standby") {
    console.error("[standby-role] the standby server is in charge: this server's databases are out of date or being rebuilt, so nothing is migrated. Deploy again after the switch back.");
    return 1;
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`[standby-role] ${err.message}`);
    process.exit(1);
  },
);
