#!/usr/bin/env node
/**
 * Make a new backup encryption key (doc/OPS_PLATFORM_PLAN.md decision 1).
 *
 *   node scripts/ops/new-backup-key.js --out <file>
 *
 * Writes the key, in the format `age-keygen` uses, to <file> and nowhere else,
 * and prints only its PUBLIC half. The key never goes to the screen, a log or
 * a chat. From the file it goes to three places, and then the file is deleted:
 * the owner's Bitwarden, the ops server (/opt/praxis-ops/backups/secrets/
 * backup.key) and the main server (Console → Integrations → Backup storage).
 */
"use strict";

const fs = require("fs");
const keys = require("../../src/services/platform/backup-crypto.service");

const i = process.argv.indexOf("--out");
const out = i > -1 ? process.argv[i + 1] : null;
if (!out) {
  process.stderr.write("usage: node scripts/ops/new-backup-key.js --out <file>\n");
  process.exit(2);
}
if (fs.existsSync(out)) {
  process.stderr.write(`refusing to overwrite ${out}: a key may already be in use\n`);
  process.exit(1);
}
const k = keys.generateIdentity();
fs.writeFileSync(out, k.file, { mode: 0o600, flag: "wx" });
process.stdout.write(`key written to ${out}\npublic half: ${k.recipient}\n`);
