/**
 * Secure ephemeral links (§9.4) — minting, listing, revoking, and SERVING.
 *
 * ── WHAT WAS MISSING ────────────────────────────────────────────────────────
 *
 * `GET /public/secure/:token` returned `{ label, target_kind, expires_at }`.
 * It never returned the document. It never wrote `secure_link_view`, so the IP
 * and user-agent columns migration 10758 created were dead, `view_count`
 * incremented with nothing behind it, and nothing reached the CRM timeline.
 *
 * That last part is the one that matters commercially. §9.4: link views are
 * "the ONLY open signal in the product, and it is precise, first-party and
 * unaffected by image blocking. It is the reason Q32's answer costs you nothing
 * commercially." Q32 removed open tracking on the strength of this existing.
 *
 * ── THE TOKEN IS NEVER STORED ───────────────────────────────────────────────
 *
 * Only its SHA-256. A lookup hashes the presented token and matches on the
 * hash, so a dump of `secure_link` yields nothing usable — the same discipline
 * `proposal.share()` already proved, which is what §9.4 says to model this on.
 */
"use strict";

const { AppError } = require("../../../utils/errors");
const { emitEvent } = require("../../../shared/events/emit");
const { contentTypeForPath } = require("../../vault/document_vault/document_vault.mime");
const { logger } = require("../../../config/logger");
const token = require("./secure-link");

/* ── Minting and administration ───────────────────────────────────────────── */

async function mint(client, { targetKind, targetRef, entityRef = null, label = null, days = 7 }, actor = {}) {
  // A secure link is an external delegation of access, not merely metadata.
  // Requiring MOD-72 create at the HTTP layer is insufficient: without the
  // vault's own read rule a mail user could mint a public bearer token for any
  // document UUID in the tenant — the C-2 exfiltration path in a second form.
  if (targetKind === "VAULT_DOC") {
    const vault = require("../../vault/document_vault/document_vault.service");
    const doc = await vault.assertDocumentAccess(client, client, targetRef, actor, "view");
    if (!doc) throw new AppError("NOT_FOUND", "document not found", 404);
  }
  const raw = token.mintToken();
  const { rows } = await client.query(
    `INSERT INTO secure_link (token_hash, target_kind, target_ref, entity_ref, label, created_by, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 || ' days')::interval)
     RETURNING *`,
    [token.hashToken(raw), targetKind, targetRef, entityRef, label, actor.user_id || null, days],
  );
  // The only moment the plaintext token exists. It is returned once and never
  // recoverable — a "resend the link" flow mints a new one.
  return { ...rows[0], token: raw, path: `/public/secure/${raw}` };
}

async function list(client, { entityRef = null, includeExpired = false } = {}, actor = {}) {
  const rows = await client.query(
    `SELECT l.secure_link_id, l.target_kind, l.target_ref, l.entity_ref, l.label,
            l.created_by, l.created_at, l.expires_at, l.revoked_at,
            l.first_viewed_at, l.view_count,
            u.full_name AS created_by_name,
            (l.revoked_at IS NULL AND l.expires_at > now()) AS is_live
       FROM secure_link l
       LEFT JOIN person_seen u ON u.user_id = l.created_by
      WHERE ($1::text IS NULL OR l.entity_ref = $1)
        AND ($2::boolean OR (l.revoked_at IS NULL AND l.expires_at > now()))
      ORDER BY l.created_at DESC
      LIMIT 200`,
    [entityRef, includeExpired === true],
  ).then((r) => r.rows);

  // The list is metadata, but metadata includes document labels, entity refs
  // and whether an external recipient opened it. Do not use the list as a
  // side-channel around the same vault rule enforced by mint/view/revoke.
  const visible = [];
  for (const row of rows) {
    try {
      if (row.target_kind !== "VAULT_DOC") {
        // Legacy target kinds have no callable access rule. Fail closed except
        // for their creator or the CEO until a target-specific predicate exists.
        if (actor.is_ceo === true || row.created_by === actor.user_id) visible.push(row);
        continue;
      }
      const vault = require("../../vault/document_vault/document_vault.service");
      const doc = await vault.assertDocumentAccess(client, client, row.target_ref, actor, "view");
      if (doc) visible.push(row);
    } catch (err) {
      // Permission and storage errors both omit the row: a list must never
      // reveal which protected target happened to exist. Keep an operational
      // trace, however, so a vault outage is not indistinguishable from a
      // normal permission narrowing.
      logger.debug({ err, secureLinkId: row.secure_link_id }, "[mail] secure link omitted from authorised list");
    }
  }
  return visible;
}

/**
 * Who opened it, when, and from where.
 *
 * The audit trail §9.4 asks for, and the reason a link is safe to send: an
 * operator can answer "did they get it?" without a read receipt and without
 * guessing from an image pixel that most clients block anyway.
 */
const views = (client, secureLinkId) =>
  client.query(
    `SELECT viewed_at, ip::text AS ip, user_agent
       FROM secure_link_view WHERE secure_link_id = $1
      ORDER BY viewed_at DESC LIMIT 200`,
    [secureLinkId],
  ).then((r) => r.rows);

/** Resolve a link administration handle through the access rule of its target.
 * Link metadata includes recipient activity and a bearer token can be revoked,
 * so merely having Mail permission is not authority over another module's
 * document.  Keep this beside minting so every authenticated secure-link path
 * uses the same delegation rule. */
async function assertLinkAccess(client, id, actor = {}) {
  const row = await client.query(
    `SELECT * FROM secure_link WHERE secure_link_id = $1`, [id],
  ).then((r) => r.rows[0] || null);
  if (!row) throw new AppError("NOT_FOUND", "link not found", 404);
  if (row.target_kind === "VAULT_DOC") {
    const vault = require("../../vault/document_vault/document_vault.service");
    const doc = await vault.assertDocumentAccess(client, client, row.target_ref, actor, "view");
    if (!doc) throw new AppError("NOT_FOUND", "link not found", 404);
  }
  return row;
}

const revoke = (client, id) =>
  client.query(
    `UPDATE secure_link SET revoked_at = now() WHERE secure_link_id = $1 AND revoked_at IS NULL
     RETURNING *`,
    [id],
  ).then((r) => r.rows[0] || null);

/* ── Serving ──────────────────────────────────────────────────────────────── */

/**
 * Resolve a presented token to the row, or refuse.
 *
 * Expiry and revocation both answer 404 rather than 410 or 403, deliberately:
 * an unauthenticated caller learning the difference between "never existed",
 * "expired" and "revoked" is being told whether a document was ever there. The
 * message is the same in all three cases for the same reason.
 */
async function resolve(client, presented) {
  const row = await client.query(
    `SELECT * FROM secure_link WHERE token_hash = $1`,
    [token.hashToken(presented)],
  ).then((r) => r.rows[0] || null);

  if (!token.isUsable(row)) {
    throw new AppError("NOT_FOUND", "This link has expired or been revoked.", 404);
  }
  return row;
}

/**
 * Record the view, then hand back the document.
 *
 * The view row is written BEFORE the bytes are served, so a download that dies
 * mid-transfer still counts as an open — the interesting signal is that the
 * recipient reached it, not that they finished reading. `first_viewed_at` uses
 * COALESCE so it keeps the FIRST open rather than tracking the latest.
 */
async function open(client, row, { ip = null, userAgent = null } = {}) {
  await client.query(
    `INSERT INTO secure_link_view (secure_link_id, ip, user_agent) VALUES ($1, $2::inet, $3)`,
    [row.secure_link_id, ip || null, (userAgent || "").slice(0, 500) || null],
  ).catch((err) => logger.debug({ err }, "[mail] secure link view not recorded"));

  await client.query(
    `UPDATE secure_link
        SET view_count = view_count + 1,
            first_viewed_at = COALESCE(first_viewed_at, now())
      WHERE secure_link_id = $1`,
    [row.secure_link_id],
  );

  // The CRM timeline entry — §9.4's "only open signal in the product". Emitted
  // rather than written directly so it lands on the client's timeline through
  // the same path every other interaction does.
  if (row.entity_ref) {
    await emitEvent(client, {
      eventTypeKey: "mail.secure_link.viewed",
      moduleKey: "MOD-72",
      entityRef: row.entity_ref,
      actorUserId: null,
      payload: {
        secure_link_id: row.secure_link_id,
        label: row.label,
        target_kind: row.target_kind,
        // No IP on the timeline. The operator needs to know it was opened, not
        // where the recipient was sitting.
        view_count: row.view_count + 1,
      },
    }).catch(() => { /* @silent:storage the view row is the record */ });
  }

  return fetchTarget(client, row);
}

/**
 * The bytes.
 *
 * VAULT_DOC resolves through the vault service so its own permissions, storage
 * backend and retention apply — a secure link is a delegation of the sender's
 * access, not a second way into storage.
 */
async function fetchTarget(client, row) {
  if (row.target_kind === "VAULT_DOC") {
    const vault = require("../../vault/document_vault/document_vault.service");
    // `fetchBytes` refuses a document that is not rendered yet (409) and throws
    // 404 for one that does not exist. Both are re-thrown as the same opaque
    // 404 by the caller, so an anonymous viewer cannot probe.
    const { doc, buffer } = await vault.fetchBytes(client, row.target_ref);
    return {
      kind: "VAULT_DOC",
      filename: doc.original_name || doc.filename || row.label || "document",
      // From the STORAGE KEY's extension, which is the extension the upload
      // service itself chose — not from `doc.content_type`, which this line
      // used to read. `document_vault` has no `content_type` column (0340
      // creates the table without one and no later migration adds it), so that
      // expression was `undefined || "application/octet-stream"` on every row
      // in the product: every secure-link recipient has been told the file is
      // an unnamed binary, whatever it actually was. Shared with the vault's
      // own download route so the two can never drift again.
      content_type: contentTypeForPath(doc.storage_path),
      size_bytes: doc.size_bytes || (buffer && buffer.length) || null,
      buffer,
      doc_id: doc.doc_id,
    };
  }
  if (row.target_kind === "GENERATED_PDF") {
    // Generated documents are re-rendered on demand rather than stored, so the
    // link stays valid across a re-issue of the underlying record.
    return { kind: "GENERATED_PDF", target_ref: row.target_ref, label: row.label };
  }
  throw new AppError("NOT_FOUND", "This link has expired or been revoked.", 404);
}

module.exports = { mint, list, views, revoke, assertLinkAccess, resolve, open, fetchTarget };
