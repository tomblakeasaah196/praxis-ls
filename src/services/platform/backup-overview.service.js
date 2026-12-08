/**
 * "Where are my backups, and are they any good?" in one answer
 * (doc/OPS_PLATFORM_PLAN.md decisions 5 and 6).
 *
 * One function feeds both the console's Backups screen and the alert sweep, so
 * the screen can never show a place as fine while the alerts say it is late,
 * or the other way round.
 */
"use strict";

const _db = require("./db");
const platformDb = { query: (t, p) => (_db.opsQuery || _db.query)(t, p) };
const keys = require("./backup-crypto.service");
const store = require("./backup-storage.service");
const { config } = require("../../config/env");

const HOUR = 3_600_000;

/** How late each thing may be before it is called late. */
const LIMITS = {
  // A set is due every 6 hours; 2 more for a slow run.
  setHours: 8,
  // The ops server pulls every 30 minutes; three missed pulls is a problem.
  opsReportHours: 3,
  // How long after a set is made each place should have it.
  copyHours: { cloud: 2, ops: 3, drive: 4 },
  // The restore test runs every Sunday; a missed Sunday is a problem.
  testDays: 8,
  // A copy that is late may catch up by itself (Drive slow, R2 retrying, the
  // ops server between pulls). It is told only once it has stayed behind this
  // much longer; one that catches up first goes to the 8am summary as fixed
  // itself (owner, 8 Dec 2026), never to the inbox or the bell.
  catchUpHoldHours: 4,
};

const PLACES = [
  { place: "main", label: "This server" },
  { place: "ops", label: "Ops server" },
  { place: "cloud", label: "Cloudflare R2" },
  { place: "drive", label: "Google Drive" },
];

async function overview({ now = new Date(), recent = 20 } = {}) {
  const key = await keys.resolveKey();
  const cloud = await store.cloud.describe();

  const { rows: recentSets } = await platformDb.query(
    `SELECT s.set_id, s.tier, s.status, s.started_at, s.finished_at, s.bytes,
            s.databases_ok, s.databases_failed, s.documents_pending, s.warnings, s.error,
            COALESCE(jsonb_object_agg(c.place, c.status) FILTER (WHERE c.place IS NOT NULL), '{}'::jsonb) AS copies
       FROM platform.backup_set s
       LEFT JOIN platform.backup_copy c ON c.item_id = s.set_id
      GROUP BY s.set_id
      ORDER BY s.set_id DESC
      LIMIT $1`,
    [recent],
  );

  // The newest set each place holds right now.
  const { rows: lastGood } = await platformDb.query(
    `SELECT DISTINCT ON (c.place) c.place, s.set_id, s.finished_at
       FROM platform.backup_copy c
       JOIN platform.backup_set s ON s.set_id = c.item_id
      WHERE c.status = 'OK' AND s.status = 'OK'
      ORDER BY c.place, s.set_id DESC`,
  );
  // Asked directly, not read off the recent list: after twenty failed sets in
  // a row the list holds no good one, and "never" would be the wrong word.
  const { rows: goodRows } = await platformDb.query(
    `SELECT set_id, tier, status, started_at, finished_at, bytes
       FROM platform.backup_set WHERE status = 'OK'
      ORDER BY set_id DESC LIMIT 1`,
  );
  // Document chunks a place says it no longer holds, or never received.
  const { rows: lostRows } = await platformDb.query(
    `SELECT place, count(*)::int AS n
       FROM platform.backup_copy
      WHERE item_id LIKE 'docs-%' AND status = 'FAILED'
      GROUP BY place`,
  );
  // Sets the cloud refused (a FAILED copy row the next cycle has not yet
  // replaced with an OK one). Sets only: a document chunk the cloud lost is
  // counted above, with the other places.
  const { rows: cloudFailed } = await platformDb.query(
    `SELECT c.item_id AS set_id, c.error
       FROM platform.backup_copy c
       JOIN platform.backup_set s ON s.set_id = c.item_id
      WHERE c.place = 'cloud' AND c.status = 'FAILED'
        AND s.status IN ('OK','PARTIAL') AND s.removed_local_at IS NULL
      ORDER BY c.item_id DESC
      LIMIT 5`,
  );
  const { rows: placeRows } = await platformDb.query(
    `SELECT place, configured, last_report_at, sets_held, bytes_held, free_bytes, error, detail
       FROM platform.backup_place`,
  );
  const { rows: tests } = await platformDb.query(
    `SELECT test_id, place, set_id, ok, started_at, finished_at, databases, tables, rows_checked,
            mismatches, error, detail
       FROM platform.backup_test
      ORDER BY finished_at DESC
      LIMIT 5`,
  );
  const { rows: docs } = await platformDb.query(
    `SELECT count(*)::int AS files, COALESCE(sum(bytes),0)::bigint AS bytes,
            (SELECT min(started_at) FROM platform.backup_set) AS first_set_at
       FROM platform.backup_document`,
  );

  // Company names, so an alert about a database says whose it is.
  const { rows: names } = await platformDb
    .query(`SELECT slug, display_name FROM platform.tenant`)
    .catch(() => ({ rows: [] }));

  const good = goodRows[0] || null;
  const mainDetail = (placeRows.find((r) => r.place === "main") || {}).detail || {};
  const byPlace = new Map(placeRows.map((p) => [p.place, p]));
  const goodBy = new Map(lastGood.map((g) => [g.place, g]));

  const places = PLACES.map(({ place, label }) => {
    const row = byPlace.get(place) || {};
    let configured;
    if (place === "main") configured = true;
    else if (place === "cloud") configured = cloud.configured;
    else configured = Boolean(row.configured);
    const g = goodBy.get(place);
    return {
      place,
      label,
      configured,
      where: place === "cloud" ? cloud.bucket : null,
      last_good_set: g ? g.set_id : null,
      last_good_at: g ? g.finished_at : null,
      last_report_at: row.last_report_at || null,
      sets_held: row.sets_held ?? null,
      bytes_held: row.bytes_held ?? null,
      free_bytes: row.free_bytes ?? null,
      error: row.error || null,
      listing_error: (row.detail && row.detail.listing_error) || null,
      keeps: place === "main" ? `last ${Number(config.BACKUP_MAIN_KEEP_HOURS)} hours` : "the whole ladder",
    };
  });

  const result = {
    key: key ? { set: true, recipient: key.recipient, source: key.source } : { set: false },
    schedule: config.BACKUP_SET_CRON || null,
    latest_set: recentSets[0] || null,
    latest_good_set: good,
    places,
    last_test: tests[0] || null,
    tests,
    first_set_at: docs[0].first_set_at || null,
    settings_captured_at: mainDetail.settings_captured_at || null,
    legacy: mainDetail.legacy || null,
    lost_document_chunks: Object.fromEntries(lostRows.map((r) => [r.place, r.n])),
    // Databases whose biggest index needs more restore memory than the cap
    // (restore-memory.js), from the newest set that dumped any.
    restore_memory_over: Array.isArray(mainDetail.restore_memory_over) ? mainDetail.restore_memory_over : [],
    company_names: Object.fromEntries(names.map((r) => [r.slug, r.display_name || r.slug])),
    cloud_copy_failures: cloudFailed,
    documents: { files: docs[0].files, bytes: Number(docs[0].bytes) },
    recent_sets: recentSets,
  };
  result.problems = problems(result, now);
  return result;
}

/**
 * What is wrong right now, as alerts. Pure over the overview, so the rules
 * are testable without a database.
 *
 * Every alert is a CONDITION that holds or does not, because the sweep keeps
 * each one's state (backup-alerts.service.js): told once, repeated hourly,
 * and closed with an All Clear when it stops holding. `id` names a condition
 * whose words change from one sweep to the next ("failed" or "incomplete");
 * the others are told apart by their subject, numbers ignored.
 */
function problems(o, now = new Date()) {
  const out = [];
  const nowMs = new Date(now).getTime();
  const ageH = (t) => (t ? (nowMs - new Date(t).getTime()) / HOUR : Infinity);
  const good = o.latest_good_set;

  // The newest set that has finished. While it is FAILED or PARTIAL the last
  // thing the server did was go wrong; the next complete set ends that.
  const lastDone = (o.recent_sets || []).find((s) => s.status !== "RUNNING");
  if (lastDone && lastDone.status === "FAILED") {
    out.push({
      event: "backup.failed",
      id: "set-failed",
      subject: `Backup ${lastDone.set_id} failed`,
      detail: lastDone.error || null,
    });
  } else if (lastDone && lastDone.status === "PARTIAL") {
    const warnings = Array.isArray(lastDone.warnings) ? lastDone.warnings : [];
    out.push({
      event: "backup.failed",
      id: "set-failed",
      subject: `Backup ${lastDone.set_id} is incomplete`,
      detail: warnings.join("\n") || null,
    });
  }
  const cloudFailed = (o.cloud_copy_failures || [])[0];
  if (cloudFailed) {
    out.push({
      event: "backup.failed",
      id: "cloud-copy-failed",
      subject: `Backup ${cloudFailed.set_id} was not copied to the cloud`,
      detail: cloudFailed.error || null,
    });
  }

  // QUIET problems are shown on the Backups screen and never emailed. "Not
  // set up yet" is a state the owner is working through, not an incident, and
  // three inboxes told so every hour learn to ignore the sender.
  if (!o.key.set) {
    out.push({
      event: "backup.failed",
      quiet: true,
      subject: "Backups cannot run until the encryption key is entered",
      detail: "Console → Integrations → Backup Storage. Nothing is written unencrypted.",
    });
    if (!good) return out;
  }
  if (good && !o.settings_captured_at) {
    out.push({
      event: "backup.stale",
      quiet: true,
      subject: "The server settings are not in the backups yet; the next deploy captures them",
      detail: null,
    });
  }
  for (const [place, n] of Object.entries(o.lost_document_chunks || {})) {
    const label = (o.places.find((p) => p.place === place) || {}).label || place;
    out.push({
      event: "backup.stale",
      subject: `${label} has lost or never received ${n} document copies`,
      detail: "Documents still in the vault are copied again by the next sets; check the place.",
    });
  }
  if (!good || ageH(good.finished_at) > LIMITS.setHours) {
    out.push({
      event: "backup.stale",
      subject: good
        ? `No backup has been made for ${Math.floor(ageH(good.finished_at))} hours`
        : "No backup set has ever been made",
      detail: good ? { last_good_set: good.set_id, finished_at: good.finished_at } : null,
    });
  }

  for (const p of o.places) {
    if (p.place === "main" || !p.configured || !good) continue;
    if (p.place === "ops" && ageH(p.last_report_at) > LIMITS.opsReportHours) {
      out.push({
        event: "backup.stale",
        subject: `The ops server has not collected backups for ${Number.isFinite(ageH(p.last_report_at)) ? Math.floor(ageH(p.last_report_at)) + " hours" : "a long time"}`,
        detail: { last_report_at: p.last_report_at },
      });
      continue;
    }
    // Said as what it is: the place could not be checked. Not "lost copies",
    // which nothing in a failed listing shows.
    if (p.listing_error) {
      out.push({
        event: "backup.stale",
        subject: `${p.label} could not be checked`,
        detail: p.listing_error,
        holdHours: LIMITS.catchUpHoldHours,
      });
    }
    const due = ageH(good.finished_at) > LIMITS.copyHours[p.place];
    const behind = !p.last_good_set || p.last_good_set < good.set_id;
    if (due && behind) {
      out.push({
        event: "backup.stale",
        subject: `${p.label} does not have the latest backup (${good.set_id})`,
        detail: { has: p.last_good_set, latest: good.set_id, error: p.error },
        holdHours: LIMITS.catchUpHoldHours,
      });
    }
  }

  // A company that will need more restore memory than the cap: said BEFORE
  // the restore test meets it, by name, rather than found when it fails.
  for (const over of o.restore_memory_over || []) {
    const who = companyOf(over.database, o.company_names);
    out.push({
      event: "restore.memory",
      id: `over-cap:${over.database}`,
      subject: `${who} needs more restore memory than the ops server gives`,
      detail: {
        company: who,
        database: over.database,
        table: over.table,
        index: over.index,
        needs: `${Math.ceil(over.need_mb / 1024)} GB to rebuild this index`,
        cap: `${Math.round(over.cap_mb / 1024)} GB, so the live copy beside it is never starved`,
      },
    });
  }

  const t = o.last_test;
  if (t && !t.ok) {
    out.push({
      event: "restore.test.failed",
      subject: `The latest restore test (backup ${t.set_id}) failed`,
      detail: testFailure(t, o.company_names),
    });
  } else {
    const ops = o.places.find((p) => p.place === "ops");
    // Only once the ops server has been running long enough to owe a test.
    const owed = ops && ops.configured && o.first_set_at && ageH(o.first_set_at) > LIMITS.testDays * 24;
    if (owed && (!t || ageH(t.finished_at) > LIMITS.testDays * 24)) {
      out.push({
        event: "restore.test.failed",
        subject: t ? `No restore test has run for ${Math.floor(ageH(t.finished_at) / 24)} days` : "No restore test has ever run",
        detail: null,
      });
    }
  }
  return out;
}

/** "SmartLS" for the database "smartls"; the platform's own database by its role. */
function companyOf(database, names = {}) {
  if (database === "platform") return "The platform database";
  return (names && names[database]) || database;
}

/**
 * What a failed restore test says: which company, which table, and why, in
 * that order, from the first thing that went wrong (the agent pairs each
 * pg_restore error with the command it ran, so the table is known).
 */
function testFailure(t, names = {}) {
  const d = t.detail || {};
  const first = (Array.isArray(d.restore_errors) && d.restore_errors[0]) || null;
  const mismatch = (t.mismatches || [])[0] || null;
  const where = first || mismatch;
  return {
    ...(where && where.database ? { company: companyOf(where.database, names), database: where.database } : {}),
    ...(where && where.table ? { table: where.table } : {}),
    cause: first ? first.error : t.error || "the restore did not complete",
    ...(d.memory ? { memory: d.memory } : {}),
    mismatches: (t.mismatches || []).slice(0, 10),
  };
}

module.exports = { overview, problems, LIMITS, companyOf, testFailure };
