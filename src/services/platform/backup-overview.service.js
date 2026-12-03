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
      WHERE c.status = 'OK'
      ORDER BY c.place, s.set_id DESC`,
  );
  const { rows: placeRows } = await platformDb.query(
    `SELECT place, configured, last_report_at, sets_held, bytes_held, free_bytes, error, detail
       FROM platform.backup_place`,
  );
  const { rows: tests } = await platformDb.query(
    `SELECT test_id, place, set_id, ok, started_at, finished_at, databases, tables, rows_checked,
            mismatches, error
       FROM platform.backup_test
      ORDER BY finished_at DESC
      LIMIT 5`,
  );
  const { rows: docs } = await platformDb.query(
    `SELECT count(*)::int AS files, COALESCE(sum(bytes),0)::bigint AS bytes,
            (SELECT min(started_at) FROM platform.backup_set) AS first_set_at
       FROM platform.backup_document`,
  );

  const good = recentSets.find((s) => s.status === "OK" || s.status === "PARTIAL") || null;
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
    documents: { files: docs[0].files, bytes: Number(docs[0].bytes) },
    recent_sets: recentSets,
  };
  result.problems = problems(result, now);
  return result;
}

/**
 * What is wrong right now, as alerts. Pure over the overview, so the rules
 * are testable without a database.
 */
function problems(o, now = new Date()) {
  const out = [];
  const nowMs = new Date(now).getTime();
  const ageH = (t) => (t ? (nowMs - new Date(t).getTime()) / HOUR : Infinity);
  const good = o.latest_good_set;

  if (!o.key.set) {
    out.push({
      event: "backup.failed",
      subject: "Backups cannot run: no encryption key is set",
      detail: "Set it in Console → Integrations → Backup storage. Nothing is written unencrypted.",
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
    const due = ageH(good.finished_at) > LIMITS.copyHours[p.place];
    const behind = !p.last_good_set || p.last_good_set < good.set_id;
    if (due && behind) {
      out.push({
        event: "backup.stale",
        subject: `${p.label} does not have the latest backup (${good.set_id})`,
        detail: { has: p.last_good_set, latest: good.set_id, error: p.error },
      });
    }
  }

  const t = o.last_test;
  if (t && !t.ok) {
    out.push({
      event: "restore.test.failed",
      subject: `The latest restore test (backup ${t.set_id}) failed`,
      detail: { error: t.error, mismatches: (t.mismatches || []).slice(0, 10) },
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

module.exports = { overview, problems, LIMITS };
