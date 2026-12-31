/**
 * SQL for the life of a signed paper (15950): is it signed or out for
 * signature, which version is it, and which file in the Library is the signed
 * one. The signatures' own rows are document_signature.repo's.
 */
"use strict";

const { insertOne, ident } = require("../../../shared/db/query-helpers");
const { DRAWN_HERE } = require("../document_vault/document_vault.repo");

/** A request somebody can still sign. An amended or an expired one is not. */
const LIVE_REQUEST = "status IN ('DRAFT', 'SENT', 'PARTIALLY_SIGNED') AND (expires_at IS NULL OR expires_at > now())";

/** One paper at a time: filing, replacing and correcting it wait for each other. */
function lock(client, entityRef) {
  return client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["signature:paper:" + entityRef]);
}

/** Is it signed, or out for signature? The one question every edit asks. */
async function held(client, entityRef) {
  const { rows } = await client.query(
    `SELECT EXISTS (SELECT 1 FROM document_signature WHERE entity_ref = $1 AND revoked_at IS NULL) AS signed,
            EXISTS (SELECT 1 FROM signature_request WHERE entity_ref = $1 AND ${LIVE_REQUEST}) AS asked`,
    [entityRef],
  );
  return { signed: Boolean(rows[0] && rows[0].signed), asked: Boolean(rows[0] && rows[0].asked) };
}

/** The signatures in force, with what the check of each needs. */
async function signatures(client, entityRef) {
  const { rows } = await client.query(
    `SELECT signature_id, doc_type, party, assurance_level, payload_version, content_hash, content_payload,
            artifact_hash, document_vault_id, sign_reason, signed_at
       FROM document_signature
      WHERE entity_ref = $1 AND revoked_at IS NULL
      ORDER BY signed_at, signature_id`,
    [entityRef],
  );
  return rows;
}

/** The person outside who signed it, as the request that asked them holds them; the latest, or null. */
async function signedBy(client, entityRef) {
  const { rows } = await client.query(
    `SELECT p.source_ref, p.language
       FROM signature_party p JOIN signature_request r ON r.request_id = p.request_id
      WHERE r.entity_ref = $1 AND p.status = 'SIGNED' AND p.party_kind <> 'ISSUER'
      ORDER BY p.settled_at DESC NULLS LAST LIMIT 1`,
    [entityRef],
  );
  return rows[0] || null;
}

/** One column of the paper's own record (paper-rules `record`). */
async function ofRecord(client, [table, pk], recordId, column) {
  const { rows } = await client.query(`SELECT ${ident(column)} AS value FROM ${ident(table)} WHERE ${ident(pk)} = $1`, [recordId]);
  return rows[0] ? rows[0].value : null;
}

/** Has the paper's own record reached its last state (paper-rules `until`)? */
async function reached(client, { record, until }, recordId) {
  if (!until) return true;
  const value = await ofRecord(client, record, recordId, until.column);
  return until.states ? until.states.includes(value) : Boolean(value);
}

/** Is the paper's record still a draft (paper-rules `draft`), one its approval has not fixed (`approved`)? */
async function isDraft(client, rule, recordId) {
  if (!rule || !rule.draft || (await ofRecord(client, rule.record, recordId, "status")) !== "DRAFT") return false;
  return !(rule.approved && (await ofRecord(client, rule.record, recordId, "approval_state")) === "APPROVED"
    && Boolean(await ofRecord(client, rule.record, recordId, "doc_number")));
}

/** The paper's file in force: never one a correction took out of force, nor the scan somebody uploaded beside it. */
async function fileOf(client, entityRef) {
  const { rows } = await client.query(
    `SELECT doc_id, entity_ref, doc_type, storage_path, content_hash, sealed_at, updated_at
       FROM document_vault
      WHERE entity_ref = $1 AND replaced_at IS NULL AND ${DRAWN_HERE}
      ORDER BY created_at LIMIT 1`,
    [entityRef],
  );
  return rows[0] || null;
}

/**
 * File the signed bytes on this row, for good (trg_document_vault_sealed). It
 * names the version before it: the row may have been waiting, empty, since the
 * corrected paper was issued again.
 */
async function seal(client, docId, { storagePath = null, contentHash = null } = {}) {
  const { rows } = await client.query(
    `UPDATE document_vault
        SET storage_path = COALESCE($2, storage_path), content_hash = COALESCE($3, content_hash),
            status = 'VERIFIED', sealed_at = now(), updated_at = now(),
            replaces_doc_id = COALESCE(replaces_doc_id, (
              SELECT p.doc_id FROM document_vault p
               WHERE p.entity_ref = document_vault.entity_ref AND p.replaced_at IS NOT NULL
               ORDER BY p.replaced_at DESC LIMIT 1)),
            version_no = version_no + CASE WHEN $2::text IS NULL THEN 0 ELSE 1 END
      WHERE doc_id = $1 AND sealed_at IS NULL
      RETURNING doc_id, storage_path, content_hash, sealed_at`,
    [docId, storagePath, contentHash],
  );
  return rows[0] || null;
}

/** Take a file out of force. The file stays: the next one names it in `replaces_doc_id`. */
async function retire(client, docId) {
  await client.query("UPDATE document_vault SET replaced_at = now() WHERE doc_id = $1 AND replaced_at IS NULL", [docId]);
}

/** Was this file opened through a signing link? The request then names it, and shows it for good. */
async function wasSent(client, docId) {
  const { rows } = await client.query("SELECT 1 FROM signature_request WHERE document_vault_id = $1 LIMIT 1", [docId]);
  return rows.length > 0;
}

/** The signatures left on a paper after one was withdrawn are on no file until it is filed again. */
async function unname(client, entityRef) {
  await client.query(
    "UPDATE document_signature SET artifact_hash = NULL WHERE entity_ref = $1 AND revoked_at IS NULL AND assurance_level <> 'WET'",
    [entityRef],
  );
}

/** Every one of these signatures is on that file. */
async function nameFile(client, signatureIds, { docId, contentHash }) {
  await client.query(
    "UPDATE document_signature SET document_vault_id = $2, artifact_hash = $3 WHERE signature_id = ANY($1::uuid[])",
    [signatureIds, docId, contentHash],
  );
}

/** Requests that a correction closes: every one not yet over, an amended one included. */
async function openRequests(client, entityRef) {
  const { rows } = await client.query(
    `SELECT request_id FROM signature_request
      WHERE entity_ref = $1 AND status IN ('DRAFT', 'SENT', 'PARTIALLY_SIGNED', 'AMENDED')
      ORDER BY created_at`,
    [entityRef],
  );
  return rows.map((r) => r.request_id);
}

/**
 * The version in force: one more than the last one a correction ended, whether
 * that was this record (back to draft) or the one it replaced (a revised
 * quotation is a record of its own).
 */
async function version(client, entityRef) {
  const { rows } = await client.query(
    `SELECT COALESCE((SELECT max(version_no) FROM paper_version WHERE entity_ref = $1),
                     (SELECT max(version_no) FROM paper_version WHERE next_ref = $1), 0) + 1 AS version`,
    [entityRef],
  );
  return Number(rows[0] && rows[0].version) || 1;
}

const endVersion = (client, data) => insertOne(client, "paper_version", data);

/** Did a correction end this paper's version since that moment? */
async function endedSince(client, entityRef, at) {
  const { rows } = await client.query("SELECT 1 FROM paper_version WHERE entity_ref = $1 AND replaced_at > $2 LIMIT 1", [entityRef, at]);
  return rows.length > 0;
}

/** The versions before this one, newest first. */
async function earlier(client, entityRef) {
  const { rows } = await client.query(
    `SELECT v.version_no, v.replaced_at, v.reason, v.doc_id, v.entity_ref,
            (SELECT u.full_name FROM person_seen u WHERE u.user_id = v.replaced_by) AS replaced_by_name
       FROM paper_version v
      WHERE v.entity_ref = $1 OR v.next_ref = $1
      ORDER BY v.version_no DESC LIMIT 50`,
    [entityRef],
  );
  return rows;
}

module.exports = {
  lock, held, signatures, signedBy, reached, isDraft, fileOf, seal, retire, wasSent, unname, nameFile, openRequests, version, endVersion, endedSince, earlier,
};
