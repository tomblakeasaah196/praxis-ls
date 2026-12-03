#!/usr/bin/env node
/**
 * Print the backup key's PUBLIC half and the backup folder, on one line:
 *
 *   age1… /app/data/backups
 *
 * Used by scripts/deploy.sh to capture the server settings into the backups
 * (doc/OPS_PLATFORM_PLAN.md decision 3), run inside the worker container
 * where the platform vault is reachable. Prints nothing when no key is set.
 * The key itself is never printed: only its public half, which is public by
 * design (it can encrypt, never decrypt).
 */
"use strict";

async function main() {
  const keys = require("../../src/services/platform/backup-crypto.service");
  const store = require("../../src/services/platform/backup-storage.service");
  const key = await keys.resolveKey();
  if (!key) return;
  process.stdout.write(`${key.recipient} ${await store.localRoot()}\n`);
}

main()
  .catch((err) => process.stderr.write(`backup-recipient: ${err.message}\n`))
  .finally(async () => {
    try {
      await require("../../src/services/platform/db").close();
    } catch {
      /* @silent:teardown — the pool may never have opened; exiting is all that is left. */
    }
    process.exit(0);
  });
