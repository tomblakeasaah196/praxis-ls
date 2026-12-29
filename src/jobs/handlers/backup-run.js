/**
 * Backup jobs (INFRASTRUCTURE_PLAN §3.2, WS-B1 / WS-B3).
 *
 * One queue, several behaviours, matching the shape error-maintenance and
 * health-collect already use:
 *
 *   "fleet" — pg_dump every LIVE tenant to offsite storage, one row per attempt
 *             in platform.backup_run. Nightly, BACKUP_CRON.
 *   "prune" — apply D4's retention (30 daily, 12 weekly). Runs after "fleet" so
 *             a night that failed to produce a new dump does not delete the old
 *             one it was supposed to replace.
 *   "drill" — restore the least-recently-drilled tenant into a scratch database,
 *             verify it, record the measured RTO, drop the scratch. Monthly,
 *             RESTORE_DRILL_CRON.
 *
 * WHY THE DRILL IS A JOB AND NOT A RUNBOOK STEP
 *
 *   Because a runbook step is a thing someone means to do. §3.2's whole finding
 *   is that a backup nobody has restored is not a backup, and the only way that
 *   stops being true is if the restore happens on a schedule without anyone
 *   deciding to run it. A drill that requires a human to remember it inherits
 *   exactly the failure mode it exists to remove.
 *
 * THIS HANDLER THROWS ON FAILURE, DELIBERATELY — unlike health-collect, which
 * never throws because a failed probe IS its data. Here a failed backup or a
 * failed drill is a terminal failure that must reach the error reporter and the
 * alert channel: workers.js wraps every handler with duration, request-id and
 * terminal-failure reporting, and this is precisely the job class that should
 * page someone. A silent backup failure is the exact condition that turns a
 * recoverable incident into an unrecoverable one.
 *
 * A RELEASE IS NOT A FAILURE (fault 10197f7c, 27/12/2026). It restarts this
 * worker and waits 2 minutes at most, and a full set takes 4 to 7. So every
 * long behaviour here is given the worker's stop signal: "set", "fleet",
 * "objects", "scan" and "drill" end within seconds, leave nothing half made,
 * and the job is put back on the queue to run after the restart. "prune" and
 * "wal" take seconds and simply finish. Any other death (out of memory, a
 * crash, a stop that ran out of time) still reaches the error reporter.
 */
"use strict";

const { DelayedError } = require("bullmq");
const { logger } = require("../../config/logger");
const { capture } = require("../../shared/observability/capture");
const backup = require("../../services/platform/backup.service");
const restore = require("../../services/platform/restore.service");
const store = require("../../services/platform/backup-storage.service");
const objects = require("../../services/platform/object-backup.service");
const { isInterrupted } = require("../../services/platform/backup-stop");
const stopping = require("../stopping");

/** How long a stopped backup waits: the restart, and the busy minute after it. */
const PUT_BACK_MS = 120_000;

/**
 * Put this very job back, to run again after the restart. `resume` is what was
 * already finished; it names the job it belongs to, because the queue copies a
 * repeating job's data on to its next occurrence, which must start afresh.
 */
async function putBack(job, token, resume) {
  const data = { ...job.data };
  delete data.resume;
  if (resume) data.resume = { ...resume, job_id: String(job.id) };
  await job.updateData(data);
  await job.moveToDelayed(Date.now() + PUT_BACK_MS, token);
  logger.info({ kind: job.name, id: job.id }, "a backup job was stopped for a restart and runs again after it");
  throw new DelayedError();
}

module.exports = async function backupRun(job, token) {
  try {
    return await runKind(job, stopping.signal());
  } catch (err) {
    if (!isInterrupted(err)) throw err;
    return putBack(job, token, err.resume);
  }
};

async function runKind(job, signal) {
  const kind = job.name || "fleet";

  if (kind === "set") {
    // doc/OPS_PLATFORM_PLAN.md, PR 1: the 6-hourly encrypted set, its cloud
    // copy and the ladder. backup.failed is raised INSIDE the cycle with the
    // reason in plain words; throwing here as well puts a FAILED set on the
    // terminal-failure path, where the error reporter keeps the record.
    const kept = job.data && job.data.resume;
    const resume = kept && kept.job_id === String(job.id) ? kept : null;
    const r = await require("../../services/platform/backup-set.service").runCycle({ signal, resume });
    if (r.skipped) return { skipped: r.skipped };
    // Look at the alerts now, not at the next 30-minute sweep: a good set that
    // ends a problem should send its All Clear straight away.
    await require("../../services/platform/backup-alerts.service").evaluate();
    if (r.set.status === "FAILED") throw new Error(`backup set ${r.set.set_id} FAILED: ${r.set.error}`);
    return {
      set_id: r.set.set_id,
      status: r.set.status,
      tier: r.set.tier,
      bytes: r.set.bytes,
      cloud_copied: r.cloud.copied || 0,
      removed_local: r.prune.local && r.prune.local.removed ? r.prune.local.removed.length : 0,
    };
  }

  if (kind === "objects") {
    const r = await objects.syncFleetObjects({ signal });
    if (r.failed > 0) {
      throw new Error(`object sync: ${r.failed}/${r.total} tenant(s) failed — ${r.failed_slugs.join(", ")}`);
    }
    // Objects the database references but storage does not have are a data-loss
    // finding, not a job failure — the sync did its job. Surfaced loudly so it
    // reaches the alert channel without masking a genuine sync failure.
    if (r.missing > 0) {
      logger.error({ missing: r.missing }, "object sync found documents referenced by the database but absent from storage");
      // Audit 08/12: a data-loss finding that lived in a log line only.
      const lost = new Error("Documents the database refers to are missing from storage");
      lost.name = "DocumentsMissing";
      capture(lost, { origin: "worker", route: "job/backup-run/objects", extra: { missing: r.missing } });
    }
    return { total: r.total, copied: r.copied, missing: r.missing };
  }

  if (kind === "scan") {
    const r = await objects.scanFleetIntegrity({ signal });
    if (r.missing > 0 || r.corrupt > 0) {
      throw new Error(
        `integrity scan: ${r.missing} missing, ${r.corrupt} corrupt object(s) across ${r.total} tenant(s)`,
      );
    }
    return { total: r.total, clean: r.clean };
  }

  if (kind === "wal") {
    // WS-B1 layer 2. archive_command deliberately writes no bookkeeping — it
    // runs on the Postgres host's critical path once per segment — so this is
    // the only thing that notices a dead archiver. Throwing on a stale archive
    // is the point: a broken archiver silently downgrades the recovery
    // objective from minutes to a full day, and nothing else would say so.
    const status = await backup.recordWalStatus();
    if (status.enabled && !status.healthy) {
      throw new Error(status.error || "WAL archive is not healthy");
    }
    return { enabled: status.enabled, lag_minutes: status.lag_minutes ?? null, rpo_minutes: status.rpo_minutes };
  }

  if (kind === "prune") {
    const r = await store.pruneBackups();
    logger.info(
      { dumps: r.dumps.removed.length, wal: r.wal.removed.length, kept: r.kept },
      "backup retention applied",
    );
    return { removed: r.removed, kept: r.kept };
  }

  if (kind === "drill") {
    const result = await restore.runScheduledDrill({ signal });
    if (!result) return { skipped: "no live tenants" };
    if (!result.ok) {
      // Throwing puts this on the terminal-failure path, which is the point: a
      // drill that fails means the backups cannot be trusted, and that is not a
      // log line to be found later.
      throw new Error(
        `restore drill FAILED for ${result.slug}: ${result.error || "integrity probes did not pass"}`,
      );
    }
    if (!result.within_rto_target) {
      logger.warn(
        { slug: result.slug, rto_seconds: result.rto_seconds, target: result.rto_target_seconds },
        "restore drill passed but exceeded the RTO target",
      );
    }
    return { slug: result.slug, ok: true, rto_seconds: result.rto_seconds };
  }

  const summary = await backup.backupFleet({ signal });
  if (summary.failed > 0) {
    throw new Error(
      `fleet backup: ${summary.failed}/${summary.total} tenant(s) failed — ${summary.failed_slugs.join(", ")}`,
    );
  }
  return { total: summary.total, ok: summary.ok, duration_ms: summary.duration_ms };
}
