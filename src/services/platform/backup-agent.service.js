/**
 * The ops server's side door (OPS_PLATFORM_PLAN decision 5).
 *
 * The ops server PULLS backups from this server rather than this server
 * pushing to it. Pulling means this server holds no credential for the ops
 * server, so someone who takes this server cannot reach the copies kept there,
 * which is the whole point of having them. It also needs no new port: the ops
 * server comes in over HTTPS like any browser.
 *
 * Three calls, all authenticated with a token derived from the backup key
 * (backup-crypto.agentToken), so both servers already hold it:
 *
 *   catalogue  what this server still has on disk (sets and document chunks)
 *   file       one encrypted file, streamed, with Range support for resuming
 *   report     what the ops server and Google Drive now hold, its free disk,
 *              and the result of the weekly restore test
 *
 * Only files that a set or chunk row names can be downloaded, and every one of
 * them is encrypted with the key the caller already has. The token therefore
 * grants nothing the key did not.
 */
"use strict";

const crypto = require("crypto");
const _db = require("./db");
const platformDb = { query: (t, p) => (_db.opsQuery || _db.query)(t, p) };
const keys = require("./backup-crypto.service");
const store = require("./backup-storage.service");
const sets = require("./backup-set.service");
const { logger } = require("../../config/logger");

/** True when `presented` is this deployment's agent token. Constant time. */
async function authenticate(presented) {
  const key = await keys.resolveKey();
  if (!key) return { ok: false, reason: "no_key" };
  const expected = Buffer.from(keys.agentToken(key.identity), "utf8");
  const got = Buffer.from(String(presented || ""), "utf8");
  if (got.length !== expected.length) return { ok: false, reason: "bad_token" };
  return crypto.timingSafeEqual(got, expected) ? { ok: true, recipient: key.recipient } : { ok: false, reason: "bad_token" };
}

/**
 * Everything a puller may fetch: what is still on this server's disk, and what
 * this server has let go of but the cloud copy holds. The second half matters:
 * a document chunk leaves this disk as soon as R2 has it, and after an ops
 * outage longer than 2 nights the older sets have left too. This server then
 * streams them FROM R2, so the ops server still ends up with everything.
 */
async function catalogue() {
  const { rows: setRows } = await platformDb.query(
    `SELECT s.set_id, s.tier, s.status, s.started_at, s.finished_at, s.bytes, s.files, s.key_recipient
       FROM platform.backup_set s
      WHERE s.status IN ('OK','PARTIAL') AND ${availableSql("s.set_id", "s")}
      ORDER BY s.set_id`,
  );
  const { rows: chunkRows } = await platformDb.query(
    `SELECT d.chunk_id, d.set_id, d.path, d.files, d.bytes, d.sha256, d.created_at
       FROM platform.backup_document_chunk d
      WHERE ${availableSql("d.chunk_id", "d")}
      ORDER BY d.chunk_id`,
  );
  return { sets: setRows, documents: chunkRows };
}

/** On this disk, or held by the cloud copy. Table alias and id column are constants. */
function availableSql(idCol, alias) {
  return `(${alias}.removed_local_at IS NULL OR EXISTS (SELECT 1 FROM platform.backup_copy c
            WHERE c.item_id = ${idCol} AND c.place = 'cloud' AND c.status = 'OK'))`;
}

const SET_FILE_RE = /^sets\/(6h|daily|monthly)\/(\d{8}T\d{4}Z)\/[A-Za-z0-9._/-]+\.age$/;
const CHUNK_FILE_RE = /^documents\/(docs-\d{8}T\d{4}Z(?:-legacy)?)\.tar\.age$/;

/**
 * The absolute path of a file a puller asked for, or null. A path must match
 * the layout AND be named by a row still on local disk; a well-formed path to
 * anything else is refused the same way as a malformed one.
 */
/** `{ local: <absolute path> }` or `{ cloud: <key> }`, or null. */
async function where(rows, p) {
  if (!rows.length) return null;
  return rows[0].local ? { local: await store.localFile(p) } : { cloud: p };
}

async function resolveFile(rel) {
  const p = String(rel || "");
  if (p.includes("..") || p.includes("//")) return null;
  let m = SET_FILE_RE.exec(p);
  if (m) {
    const { rows } = await platformDb.query(
      `SELECT s.removed_local_at IS NULL AS local FROM platform.backup_set s
        WHERE s.set_id = $1 AND ${availableSql("s.set_id", "s")}
          AND s.files @> jsonb_build_array(jsonb_build_object('path', $2::text))`,
      [m[2], p],
    );
    return where(rows, p);
  }
  m = CHUNK_FILE_RE.exec(p);
  if (m) {
    const { rows } = await platformDb.query(
      `SELECT d.removed_local_at IS NULL AS local FROM platform.backup_document_chunk d
        WHERE d.chunk_id = $1 AND d.path = $2 AND ${availableSql("d.chunk_id", "d")}`,
      [m[1], p],
    );
    return where(rows, p);
  }
  return null;
}

/**
 * Bring one place's copies in line with what it says it holds.
 *
 * A list that could not be read arrives as `null`, and then NOTHING is
 * concluded from it: a failed directory or Drive listing is not the same as
 * an empty one, and treating it as empty once made every chunk look lost.
 *
 * Sets a place no longer lists were removed by its ladder (REMOVED). Chunks
 * are never laddered, so a missing chunk is a loss, but only after it has
 * been missing from 2 good reports in a row (`misses`); one odd report is a
 * wobble, not grounds for copying the whole vault again.
 */
async function syncPlace(place, held) {
  const setIds = Array.isArray(held.sets) ? held.sets.map(String) : null;
  const chunkIds = Array.isArray(held.documents) ? held.documents.map(String) : null;

  if (setIds) {
    for (const id of setIds) await sets.recordCopy(id, place, "OK");
    await platformDb.query(
      `UPDATE platform.backup_copy
          SET status = 'REMOVED', error = NULL, updated_at = now()
        WHERE place = $1 AND status = 'OK' AND item_id NOT LIKE 'docs-%'
          AND NOT (item_id = ANY($2::text[]))`,
      [place, setIds],
    );
  }
  if (chunkIds) {
    for (const id of chunkIds) await sets.recordCopy(id, place, "OK");
    await platformDb.query(
      `UPDATE platform.backup_copy
          SET misses = misses + 1,
              status = CASE WHEN misses + 1 >= $3 THEN 'FAILED' ELSE status END,
              error  = CASE WHEN misses + 1 >= $3 THEN 'no longer held by this place' ELSE error END,
              updated_at = now()
        WHERE place = $1 AND status = 'OK' AND item_id LIKE 'docs-%'
          AND NOT (item_id = ANY($2::text[]))`,
      [place, chunkIds, MISSES_BEFORE_LOST],
    );
  }
  return chunkIds ? forgetLostChunks() : { forgotten_documents: 0, lost_chunks: [] };
}

/** Good reports in a row a chunk must be missing from before it counts as lost. */
const MISSES_BEFORE_LOST = 2;

/** What a place could not list this time, as one sentence, or null. */
function listingError(held) {
  const missing = [];
  if (!Array.isArray(held.sets)) missing.push("its backup sets");
  if (!Array.isArray(held.documents)) missing.push("its document copies");
  if (!missing.length) return null;
  return `could not list ${missing.join(" or ")}${held.error ? `: ${String(held.error).slice(0, 300)}` : ""}`;
}

/**
 * A chunk that no place off this server holds any more, and that this server
 * has already let go of, has gone. Its documents are taken off the "copied"
 * list, so the next set copies the ones still in the vault again. (Documents
 * deleted from the vault since are beyond reach by then; the alert in
 * backup-overview says a chunk was lost so a person can look.)
 */
async function forgetLostChunks() {
  const { rows } = await platformDb.query(
    `DELETE FROM platform.backup_document d
      USING platform.backup_document_chunk k
      WHERE d.chunk_id = k.chunk_id
        AND k.removed_local_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM platform.backup_copy c
                         WHERE c.item_id = k.chunk_id AND c.place IN ('ops','cloud','drive') AND c.status = 'OK')
      RETURNING d.chunk_id`,
  );
  const chunks = [...new Set(rows.map((r) => r.chunk_id))];
  if (chunks.length) logger.error({ chunks, documents: rows.length }, "document chunks lost everywhere; their documents will be copied again");
  return { forgotten_documents: rows.length, lost_chunks: chunks };
}

async function upsertPlace(place, { configured, sets_held = null, bytes_held = null, free_bytes = null, error = null, detail = {} }) {
  await platformDb.query(
    `INSERT INTO platform.backup_place (place, configured, last_report_at, sets_held, bytes_held, free_bytes, error, detail)
     VALUES ($1,$2, now(), $3,$4,$5,$6,$7)
     ON CONFLICT (place) DO UPDATE
       SET configured = EXCLUDED.configured, last_report_at = now(), sets_held = EXCLUDED.sets_held,
           bytes_held = EXCLUDED.bytes_held, free_bytes = EXCLUDED.free_bytes,
           error = EXCLUDED.error, detail = EXCLUDED.detail`,
    [place, Boolean(configured), sets_held, bytes_held, free_bytes, error, JSON.stringify(detail || {})],
  );
}

/** Store a restore test once; returns true when this report recorded it. */
async function recordTest(place, t) {
  const { rows } = await platformDb.query(
    `INSERT INTO platform.backup_test
       (place, set_id, ok, started_at, finished_at, databases, tables, rows_checked, mismatches, error, detail)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (place, set_id, started_at) DO NOTHING
     RETURNING test_id`,
    [
      place,
      t.set_id,
      t.ok,
      t.started_at,
      t.finished_at,
      t.databases || 0,
      t.tables || 0,
      t.rows_checked || 0,
      JSON.stringify(t.mismatches || []),
      t.error || null,
      JSON.stringify(t.detail || {}),
    ],
  );
  return rows.length > 0;
}

/**
 * Take a report from the ops server. `body` is already validated
 * (ops.validator `agentReport`).
 */
async function recordReport(body) {
  await syncPlace("ops", body.ops);
  await upsertPlace("ops", {
    configured: true,
    sets_held: Array.isArray(body.ops.sets) ? body.ops.sets.length : null,
    bytes_held: body.ops.bytes_held ?? null,
    free_bytes: body.ops.free_bytes ?? null,
    error: body.ops.error || null,
    detail: {
      agent_version: body.agent_version || null,
      documents_held: Array.isArray(body.ops.documents) ? body.ops.documents.length : null,
      listing_error: listingError(body.ops),
    },
  });

  if (body.drive) {
    if (body.drive.configured) await syncPlace("drive", body.drive);
    await upsertPlace("drive", {
      configured: body.drive.configured,
      sets_held: body.drive.configured && Array.isArray(body.drive.sets) ? body.drive.sets.length : null,
      bytes_held: body.drive.bytes_held ?? null,
      error: body.drive.error || null,
      detail: {
        documents_held: body.drive.configured && Array.isArray(body.drive.documents) ? body.drive.documents.length : null,
        listing_error: body.drive.configured ? listingError(body.drive) : null,
        // The last daily retention: what Drive kept and removed (morning summary).
        retention: body.drive.configured ? body.drive.retention || null : null,
      },
    });
  }

  let testRecorded = false;
  if (body.test) {
    testRecorded = await recordTest("ops", body.test);
    if (testRecorded) {
      // Told through the backup alerts' memory (backup-alerts.service), now
      // rather than at the next 30-minute sweep: a failure is told once and
      // reminded once a day, and a pass sends its All Clear at once. This used
      // to raise a second, stateless email of its own for every failed test,
      // beside the sweep's.
      await require("./backup-alerts.service")
        .evaluate()
        .catch((err) => logger.error({ err }, "could not evaluate the backup alerts after a restore test"));
    }
  }

  // What went wrong on the ops server and came right before anyone had to act
  // (Drive refusing uploads for a while): the 8am summary, never an email.
  for (const r of body.recovered || []) {
    await require("./monitoring-alerts.service").note({
      event: "ops.self_recovered",
      subject: `Fixed itself on the ops server: ${r.what}`,
      detail: { from: r.from, to: r.to },
    });
  }

  // The ops server holding a set is what lets this server let go of it, so
  // apply this server's ladder now rather than waiting up to 6 hours.
  let pruned = null;
  try {
    pruned = await sets.pruneLocal();
  } catch (err) {
    logger.warn({ err }, "local backup prune after an ops report failed");
  }
  return { recorded: true, test_recorded: testRecorded, pruned_local: pruned ? pruned.removed.length : 0 };
}

/**
 * The newest capture of this server's settings (`.env` and the compose files),
 * made by every deploy and encrypted to the backup key (backup-set.service
 * copySettings). The live copy on the ops server runs with this server's
 * settings, so it fetches the capture after each deploy instead of waiting up
 * to six hours for the next backup set to carry it (doc/STANDBY.md).
 *
 * Only a capture made with the CURRENT key is offered: one made with an older
 * key is a file the caller cannot open, and handing it over would only turn a
 * clear "not captured yet" into a confusing decryption failure over there.
 */
async function settingsCapture() {
  const key = await keys.resolveKey();
  if (!key) return null;
  const path = require("path");
  const fsp = require("fs/promises");
  const root = await store.localRoot();
  let recipient;
  try {
    recipient = (await fsp.readFile(path.join(root, "host-settings.recipient"), "utf8")).trim();
  } catch {
    return null;
  }
  if (recipient !== key.recipient) return null;
  const file = path.join(root, "host-settings.tar.age");
  try {
    const st = await fsp.stat(file);
    return { file, captured_at: st.mtime.toISOString(), bytes: st.size };
  } catch {
    return null;
  }
}

module.exports = { authenticate, catalogue, resolveFile, recordReport, syncPlace, listingError, settingsCapture, MISSES_BEFORE_LOST };
