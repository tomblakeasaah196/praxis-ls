#!/usr/bin/env node
/**
 * Record how a deploy ended in platform.deploy_event (audit of 08/12/2026,
 * Infra 3: "Deploy and migration failures send no email and leave no database
 * record").
 *
 *   tail -40 "$DEPLOY_OUT" | docker compose exec -T api \
 *     node scripts/ops/deploy-event.js --sha=… --previous=… --deployer=… \
 *       --ref=main --host=… --outcome=failed --step="running migrations" --rc=1
 *
 * Called by scripts/deploy.sh at its end, on success and from its EXIT trap on
 * failure. stdin is the last lines of the deploy's own output: for a failed
 * migration that is Postgres's error, which the `--rm` migrate container used
 * to take with it. It is scrubbed before it is stored.
 *
 * A failure at the migration step is also recorded in Faults at `notice` (a
 * migration that does not apply is a code fault; the deploy's own email has
 * already said so, so it is not emailed twice).
 *
 * Exits 0 in every case: a record must never be the thing that fails a deploy.
 */
"use strict";

const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const OUTCOMES = new Set(["succeeded", "failed", "rolled_back"]);
const MAX_DETAIL = 8000;

function arg(argv, name) {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

/** The row deploy.sh asked for, from its arguments and its output's tail. */
function parse(argv, stdin) {
  const { scrub } = require("../../src/shared/observability/scrub");
  const outcome = arg(argv, "outcome");
  if (!OUTCOMES.has(outcome)) throw new Error(`unknown outcome: ${outcome}`);
  const rc = Number.parseInt(arg(argv, "rc") || "", 10);
  const detail = String(stdin || "").trim();
  return {
    build_sha: arg(argv, "sha") || "unknown",
    previous_sha: arg(argv, "previous") || null,
    deployer: arg(argv, "deployer") || null,
    ref: arg(argv, "ref") || null,
    host: arg(argv, "host") || null,
    outcome,
    step: arg(argv, "step") || null,
    exit_code: Number.isInteger(rc) ? rc : null,
    detail: detail ? scrub(detail, { max: MAX_DETAIL }) : null,
  };
}

const INSERT = `
  INSERT INTO platform.deploy_event
    (build_sha, previous_sha, deployer, ref, host, outcome, step, exit_code, detail)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
  RETURNING deploy_event_id`;

/** Write the row; a failed migration is also a fault. */
async function record(row, { query, report } = {}) {
  const r = await query(INSERT, [
    row.build_sha, row.previous_sha, row.deployer, row.ref, row.host,
    row.outcome, row.step, row.exit_code, row.detail,
  ]);
  if (row.outcome !== "succeeded" && /migrat/i.test(row.step || "")) {
    const err = new Error(`Deploy of ${row.build_sha.slice(0, 8)} failed while running migrations`);
    err.name = "MigrationFailed";
    await report(err, {
      origin: "server",
      severity: "notice",
      route: "deploy/migrate",
      extra: { build_sha: row.build_sha, exit_code: row.exit_code, last_lines: row.detail },
    });
  }
  return r.rows[0] && r.rows[0].deploy_event_id;
}

function readStdin() {
  if (process.stdin.isTTY) return Promise.resolve("");
  return new Promise((resolve) => {
    let text = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => {
      text += c;
    });
    process.stdin.on("end", () => resolve(text));
    process.stdin.on("error", () => resolve(text));
  });
}

async function main() {
  const row = parse(process.argv.slice(2), await readStdin());
  const db = require("../../src/services/platform/db");
  const { report } = require("../../src/shared/observability/error-reporter");
  const id = await record(row, { query: db.opsQuery || db.query, report });
  await require("../../src/shared/observability/shutdown-flush").flushTelemetry(3000);
  process.stdout.write(`deploy-event: recorded ${row.outcome} (${id})\n`);
}

if (require.main === module) {
  main()
    .catch((err) => process.stderr.write(`deploy-event: ${err.message}\n`))
    .finally(async () => {
      try {
        await require("../../src/services/platform/db").close();
      } catch {
        /* @silent:teardown — the pool may never have opened; exiting is all that is left. */
      }
      process.exit(0);
    });
}

module.exports = { parse, record };
