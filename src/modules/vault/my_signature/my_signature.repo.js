/**
 * My Signature repository (14800). The only place with SQL for
 * signature_mark, company_seal, company_seal_holder.
 *
 * Runs on the IDENTITY connection (the LIVE schema): a person's signature is
 * the same person in TEST, the way a passkey is. Rows are never updated in
 * place except to stamp `replaced_at` / `revoked_at` (and `normalized_at`,
 * which records a check, not a change): "what did my signature look like in
 * March" stays answerable.
 */
"use strict";

const MARK_COLS = "mark_id, user_id, kind, source, image_ref, storage_key, content_hash, proof_method, set_at, set_ip, set_user_agent, replaced_at, normalized_at";
const SEAL_COLS = "seal_id, entity_id, image_ref, storage_key, content_hash, source, uploaded_by, uploaded_at, replaced_at";

/** The person's live marks (at most one per kind). */
async function liveMarks(client, userId) {
  const { rows } = await client.query(
    `SELECT ${MARK_COLS} FROM signature_mark WHERE user_id = $1 AND replaced_at IS NULL`,
    [userId],
  );
  return rows;
}

/** Retire the live mark of one kind and write its successor, in one transaction. */
async function replaceMark(client, { userId, kind, source, imageRef, storageKey, contentHash, proofMethod, ip, userAgent, normalized = false }) {
  await client.query("BEGIN");
  try {
    await client.query(
      "UPDATE signature_mark SET replaced_at = now() WHERE user_id = $1 AND kind = $2 AND replaced_at IS NULL",
      [userId, kind],
    );
    const { rows } = await client.query(
      `INSERT INTO signature_mark (user_id, kind, source, image_ref, storage_key, content_hash, proof_method, set_ip, set_user_agent, normalized_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $10::boolean THEN now() END)
       RETURNING ${MARK_COLS}`,
      [userId, kind, source, imageRef, storageKey || null, contentHash || null, proofMethod, ip || null, userAgent || null, Boolean(normalized)],
    );
    await client.query("COMMIT");
    return rows[0];
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

/**
 * The one-time trim of a signature saved before 14920: retire `mark` and write
 * its trimmed successor, carrying over how and when it was set. Returns the
 * new row, or null when `mark` is no longer the live one (another request got
 * there first, or the person changed it meanwhile): nothing is written then.
 */
async function writeNormalized(client, mark, { imageRef, storageKey, contentHash }) {
  await client.query("BEGIN");
  try {
    const { rowCount } = await client.query(
      "UPDATE signature_mark SET replaced_at = now() WHERE mark_id = $1 AND replaced_at IS NULL",
      [mark.mark_id],
    );
    if (!rowCount) {
      await client.query("ROLLBACK");
      return null;
    }
    const { rows } = await client.query(
      `INSERT INTO signature_mark (user_id, kind, source, image_ref, storage_key, content_hash, proof_method,
                                   set_at, set_ip, set_user_agent, normalized_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
       RETURNING ${MARK_COLS}`,
      [mark.user_id, mark.kind, mark.source, imageRef, storageKey || null, contentHash || null, mark.proof_method,
        mark.set_at, mark.set_ip || null, mark.set_user_agent || null],
    );
    await client.query("COMMIT");
    return rows[0];
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

/**
 * A signature the trim could not improve keeps its image and is stamped as
 * checked, so it is not tried again on every signing. The image is untouched.
 */
async function stampNormalized(client, markId) {
  await client.query(
    "UPDATE signature_mark SET normalized_at = now() WHERE mark_id = $1 AND normalized_at IS NULL",
    [markId],
  );
}

async function retireMark(client, { userId, kind }) {
  const { rows } = await client.query(
    `UPDATE signature_mark SET replaced_at = now()
      WHERE user_id = $1 AND kind = $2 AND replaced_at IS NULL
      RETURNING ${MARK_COLS}`,
    [userId, kind],
  );
  return rows[0] || null;
}

/** The seals one person may apply, with their company's name. */
async function sealsHeldBy(client, userId) {
  const { rows } = await client.query(
    `SELECT s.seal_id, s.entity_id, s.image_ref, ce.legal_name
       FROM company_seal_holder h
       JOIN company_seal s ON s.entity_id = h.entity_id AND s.replaced_at IS NULL
       LEFT JOIN corporate_entity ce ON ce.entity_id = h.entity_id
      WHERE h.user_id = $1 AND h.revoked_at IS NULL
      ORDER BY ce.legal_name NULLS LAST`,
    [userId],
  );
  return rows;
}

/** Every company with its live seal (or none) and who holds it. Administrators only. */
async function sealBoard(client) {
  const { rows: entities } = await client.query(
    `SELECT ce.entity_id, ce.legal_name, ce.code,
            s.seal_id, s.image_ref, s.source, s.uploaded_at, s.uploaded_by
       FROM corporate_entity ce
       LEFT JOIN company_seal s ON s.entity_id = ce.entity_id AND s.replaced_at IS NULL
      WHERE COALESCE(ce.is_active, true) = true
      ORDER BY ce.legal_name`,
  );
  const { rows: holders } = await client.query(
    `SELECT h.entity_id, h.user_id, u.full_name, u.email
       FROM company_seal_holder h
       JOIN app_user u ON u.user_id = h.user_id
      WHERE h.revoked_at IS NULL
      ORDER BY u.full_name`,
  );
  return { entities, holders };
}

/** The people a seal can be given to: active users. */
async function activeUsers(client) {
  const { rows } = await client.query(
    "SELECT user_id, full_name, email FROM app_user WHERE status = 'ACTIVE' ORDER BY full_name",
  );
  return rows;
}

async function entityExists(client, entityId) {
  const { rows } = await client.query("SELECT legal_name FROM corporate_entity WHERE entity_id = $1", [entityId]);
  return rows[0] || null;
}

async function replaceSeal(client, { entityId, imageRef, storageKey, contentHash, uploadedBy }) {
  await client.query("BEGIN");
  try {
    await client.query(
      "UPDATE company_seal SET replaced_at = now() WHERE entity_id = $1 AND replaced_at IS NULL",
      [entityId],
    );
    const { rows } = await client.query(
      `INSERT INTO company_seal (entity_id, image_ref, storage_key, content_hash, source, uploaded_by)
       VALUES ($1, $2, $3, $4, 'UPLOADED', $5)
       RETURNING ${SEAL_COLS}`,
      [entityId, imageRef, storageKey || null, contentHash || null, uploadedBy || null],
    );
    await client.query("COMMIT");
    return rows[0];
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

/**
 * Make the holders of one company's seal exactly `userIds`. Returns who was
 * added and who was removed, for the audit entry.
 */
async function setHolders(client, { entityId, userIds, actorUserId }) {
  const wanted = [...new Set((userIds || []).map(String))];
  await client.query("BEGIN");
  try {
    const { rows: removed } = await client.query(
      `UPDATE company_seal_holder SET revoked_at = now(), revoked_by = $3
        WHERE entity_id = $1 AND revoked_at IS NULL AND NOT (user_id = ANY($2::uuid[]))
          -- a holder the reader is not shown (the company wall) was not taken off by them
          AND EXISTS (SELECT 1 FROM app_user u WHERE u.user_id = company_seal_holder.user_id)
        RETURNING user_id`,
      [entityId, wanted, actorUserId || null],
    );
    const { rows: added } = await client.query(
      `INSERT INTO company_seal_holder (entity_id, user_id, granted_by)
       SELECT $1, u.user_id, $3 FROM app_user u
        WHERE u.user_id = ANY($2::uuid[])
          AND NOT EXISTS (SELECT 1 FROM company_seal_holder h
                           WHERE h.entity_id = $1 AND h.user_id = u.user_id AND h.revoked_at IS NULL)
       RETURNING user_id`,
      [entityId, wanted, actorUserId || null],
    );
    await client.query("COMMIT");
    return { added: added.map((r) => r.user_id), removed: removed.map((r) => r.user_id) };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

async function userContact(client, userId) {
  const { rows } = await client.query(
    "SELECT user_id, full_name, email, status FROM app_user WHERE user_id = $1",
    [userId],
  );
  return rows[0] || null;
}

module.exports = {
  liveMarks, replaceMark, writeNormalized, stampNormalized, retireMark, sealsHeldBy, sealBoard, activeUsers, entityExists, replaceSeal, setHolders, userContact,
};
