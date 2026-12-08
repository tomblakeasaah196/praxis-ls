#!/usr/bin/env node
/**
 * Email a deploy announcement to the alert recipients.
 *
 *   printf '%s' "$text" | node scripts/ops/announce.js --event deploy.failed
 *
 * Called by `announce` in scripts/deploy.sh, inside the running api container
 * (`docker compose exec -T api …`), because that is where the mail settings
 * and the platform vault are. deploy.sh posts to the webhook itself; this adds
 * the email, which until 3 Dec 2026 a failed deploy never sent
 * (doc/OPS_PLATFORM_PLAN.md, "Why").
 *
 * The first line of the text is the subject, the rest the body. Exits 0 in
 * every case: an announcement must never be the thing that fails a deploy.
 */
"use strict";

async function main() {
  const i = process.argv.indexOf("--event");
  const event = i > -1 ? process.argv[i + 1] : "deploy.failed";

  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  text = text.trim();
  if (!text) return;

  const [first, ...rest] = text.split("\n");
  const alerts = require("../../src/services/platform/alert-routing.service");
  // A failure's body carries the deploy's last lines of output (EXIT trap in
  // deploy.sh), which can quote a connection string or a token.
  const { scrub } = require("../../src/shared/observability/scrub");
  const r = await alerts.raise({
    event,
    subject: first.slice(0, 200),
    detail: scrub(rest.join("\n").trim(), { max: 4000 }) || null,
    only: ["email"],
  });
  process.stdout.write(`announce: ${r.delivered ? "emailed" : `not emailed (${r.reason || "no recipient"})`}\n`);
}

main()
  .catch((err) => process.stderr.write(`announce: ${err.message}\n`))
  .finally(async () => {
    try {
      await require("../../src/services/platform/db").close();
    } catch {
      /* @silent:teardown — the pool may never have opened; exiting is all that is left. */
    }
    process.exit(0);
  });
