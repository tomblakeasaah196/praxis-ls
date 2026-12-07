"use strict";
/**
 * SQL for the help video library (migration 0135). Platform database, once for every tenant
 * (doc/HELP_CENTER.md §9, decision 13). The only place with SQL for these tables.
 */
const platformDb = require("../../services/platform/db");

const VIDEO_COLS = `v.slug, v.state, v.revision_id, v.uploaded_by, v.uploaded_at, v.published_by, v.published_at, v.updated_at`;
const REV_COLS = `r.revision_id, r.slug, r.complete_at, r.duration_ms, r.video_key, r.video_bytes, r.captions_en_key, r.captions_en_bytes,
  r.captions_fr_key, r.captions_fr_bytes, r.poster_key, r.poster_bytes, r.poster_type, r.created_by, r.created_at`;

/** Every video row with its current revision (null when it has none). */
async function listVideos(db = platformDb) {
  const { rows } = await db.query(
    `SELECT ${VIDEO_COLS}, row_to_json(cur) AS current,
            EXISTS (SELECT 1 FROM platform.help_upload u WHERE u.slug = v.slug AND u.finished_at IS NULL) AS uploading
       FROM platform.help_video v
       LEFT JOIN LATERAL (SELECT ${REV_COLS} FROM platform.help_video_revision r WHERE r.revision_id = v.revision_id) cur ON true
      ORDER BY v.slug`,
  );
  return rows;
}

async function getVideo(slug, db = platformDb) {
  const { rows } = await db.query(
    `SELECT ${VIDEO_COLS}, row_to_json(cur) AS current
       FROM platform.help_video v
       LEFT JOIN LATERAL (SELECT ${REV_COLS} FROM platform.help_video_revision r WHERE r.revision_id = v.revision_id) cur ON true
      WHERE v.slug = $1`,
    [slug],
  );
  return rows[0] || null;
}

/** The row for a slug, made if it is new. */
async function ensureVideo(slug, db = platformDb) {
  await db.query(`INSERT INTO platform.help_video (slug) VALUES ($1) ON CONFLICT (slug) DO NOTHING`, [slug]);
}

async function createRevision(slug, actorId, db = platformDb) {
  const { rows } = await db.query(
    `INSERT INTO platform.help_video_revision (slug, created_by) VALUES ($1, $2) RETURNING revision_id, slug, created_at`,
    [slug, actorId || null],
  );
  return rows[0];
}

async function getRevision(slug, revisionId, db = platformDb) {
  const { rows } = await db.query(`SELECT ${REV_COLS} FROM platform.help_video_revision r WHERE r.slug = $1 AND r.revision_id = $2`, [slug, revisionId]);
  return rows[0] || null;
}

/** Every revision of a slug but `keep`: what a replacement or a removal deletes. */
async function otherRevisions(slug, keep, db = platformDb) {
  const { rows } = await db.query(
    `SELECT ${REV_COLS} FROM platform.help_video_revision r WHERE r.slug = $1 AND ($2::uuid IS NULL OR r.revision_id <> $2::uuid)`,
    [slug, keep || null],
  );
  return rows;
}

async function deleteRevisions(ids, db = platformDb) {
  if (!ids.length) return;
  await db.query(`DELETE FROM platform.help_video_revision WHERE revision_id = ANY($1::uuid[])`, [ids]);
}

/** Record a checked file on its revision. `kind` is one of the four; the column names come from it, never from a request. */
async function setRevisionFile(revisionId, kind, { key, bytes, seconds, type }, db = platformDb) {
  const cols = {
    video: ["video_key", "video_bytes"],
    captions_en: ["captions_en_key", "captions_en_bytes"],
    captions_fr: ["captions_fr_key", "captions_fr_bytes"],
    poster: ["poster_key", "poster_bytes"],
  }[kind];
  if (!cols) throw new Error(`Unknown help video file kind ${kind}`);
  const extra = kind === "video" ? ", duration_ms = $4" : kind === "poster" ? ", poster_type = $4" : "";
  const params = [revisionId, key, bytes];
  if (kind === "video") params.push(Math.round(seconds * 1000));
  if (kind === "poster") params.push(type);
  await db.query(`UPDATE platform.help_video_revision SET ${cols[0]} = $2, ${cols[1]} = $3${extra} WHERE revision_id = $1`, params);
}

async function completeRevision(revisionId, db = platformDb) {
  await db.query(`UPDATE platform.help_video_revision SET complete_at = now() WHERE revision_id = $1`, [revisionId]);
}

/** Make a revision the slug's current one, in the same transaction as anything else the caller does. */
async function setCurrent(slug, revisionId, actorId, db = platformDb) {
  await db.query(
    `UPDATE platform.help_video SET revision_id = $2, uploaded_by = $3, uploaded_at = now(), updated_at = now() WHERE slug = $1`,
    [slug, revisionId, actorId || null],
  );
}

async function setState(slug, state, actorId, db = platformDb) {
  const published = state === "published";
  const { rows } = await db.query(
    `UPDATE platform.help_video
        SET state = $2,
            published_by = CASE WHEN $4 THEN $3 ELSE published_by END,
            published_at = CASE WHEN $4 THEN now() ELSE published_at END,
            updated_at = now()
      WHERE slug = $1 RETURNING slug`,
    [slug, state, actorId || null, published],
  );
  return rows.length > 0;
}

async function deleteVideo(slug, db = platformDb) {
  await db.query(`DELETE FROM platform.help_video WHERE slug = $1`, [slug]);
}

/* ── uploads ──────────────────────────────────────────────────────────── */

const UPLOAD_COLS = `upload_id, revision_id, slug, kind, storage_key, multipart_id, total_bytes, piece_bytes, piece_count, pieces, started_by, started_at, finished_at`;

async function uploadFor(revisionId, kind, db = platformDb) {
  const { rows } = await db.query(`SELECT ${UPLOAD_COLS} FROM platform.help_upload WHERE revision_id = $1 AND kind = $2`, [revisionId, kind]);
  return rows[0] || null;
}

async function createUpload(u, db = platformDb) {
  const { rows } = await db.query(
    `INSERT INTO platform.help_upload (revision_id, slug, kind, storage_key, multipart_id, total_bytes, piece_bytes, piece_count, started_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${UPLOAD_COLS}`,
    [u.revisionId, u.slug, u.kind, u.key, u.multipartId, u.totalBytes, u.pieceBytes, u.pieceCount, u.actorId || null],
  );
  return rows[0];
}

async function getUpload(slug, uploadId, db = platformDb) {
  const { rows } = await db.query(`SELECT ${UPLOAD_COLS} FROM platform.help_upload WHERE slug = $1 AND upload_id = $2`, [slug, uploadId]);
  return rows[0] || null;
}

async function recordPiece(uploadId, n, etag, db = platformDb) {
  await db.query(`UPDATE platform.help_upload SET pieces = pieces || jsonb_build_object($2::text, $3::text) WHERE upload_id = $1`, [uploadId, String(n), etag]);
}

async function finishUpload(uploadId, db = platformDb) {
  await db.query(`UPDATE platform.help_upload SET finished_at = now() WHERE upload_id = $1`, [uploadId]);
}

async function deleteUpload(uploadId, db = platformDb) {
  await db.query(`DELETE FROM platform.help_upload WHERE upload_id = $1`, [uploadId]);
}

/** Uploads still open after `hours`: the purge aborts them. */
async function staleUploads(hours, db = platformDb) {
  const { rows } = await db.query(
    `SELECT ${UPLOAD_COLS} FROM platform.help_upload WHERE finished_at IS NULL AND started_at < now() - make_interval(hours => $1)`,
    [hours],
  );
  return rows;
}

/** Revisions never completed after `hours`, and not any slug's current one. */
async function staleRevisions(hours, db = platformDb) {
  const { rows } = await db.query(
    `SELECT ${REV_COLS} FROM platform.help_video_revision r
      WHERE r.complete_at IS NULL AND r.created_at < now() - make_interval(hours => $1)
        AND NOT EXISTS (SELECT 1 FROM platform.help_video v WHERE v.revision_id = r.revision_id)`,
    [hours],
  );
  return rows;
}

async function audit(actorId, action, slug, payload) {
  await platformDb.query(
    "INSERT INTO platform.platform_audit (actor_id, tenant_id, action, entity_ref, payload) VALUES ($1,NULL,$2,$3,$4)",
    [actorId || null, action, `help_video:${slug}`, payload || {}],
  );
}

/** Run `fn(client)` in one transaction on the platform pool. */
async function tx(fn) {
  const client = await platformDb.getPool().connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => null);
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  listVideos,
  getVideo,
  ensureVideo,
  createRevision,
  getRevision,
  otherRevisions,
  deleteRevisions,
  setRevisionFile,
  completeRevision,
  setCurrent,
  setState,
  deleteVideo,
  uploadFor,
  createUpload,
  getUpload,
  recordPiece,
  finishUpload,
  deleteUpload,
  staleUploads,
  staleRevisions,
  audit,
  tx,
};
