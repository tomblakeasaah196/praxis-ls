/** SQL for wet-signature print jobs and ingest queue (MOD-64). */
"use strict";

const { insertOne, listComplete } = require("../../../shared/db/query-helpers");

const JOB_COLS = "print_job_id, request_id, party_id, entity_ref, doc_type, document_vault_id, content_hash, payload_version, content_payload, print_code, reprint_of, reprint_no, status, printed_at, reconciled_at, reconciled_by, scan_vault_id, created_at, updated_at";
const INGEST_COLS = "ingest_id, source, source_ref, document_vault_id, decoded_code, decode_status, print_job_id, match_status, match_notes, processed_at, created_at, updated_at";

const insertJob = (client, data) => insertOne(client, "signature_print_job", data);
const insertIngest = (client, data) => insertOne(client, "signature_ingest", data);

function lockIngest(client, ingestId) {
  return client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["signature:ingest:" + ingestId]);
}

function lockJob(client, jobId) {
  return client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["signature:print-job:" + jobId]);
}

async function getJob(client, id) {
  const { rows } = await client.query(`SELECT ${JOB_COLS} FROM signature_print_job WHERE print_job_id = $1`, [id]);
  return rows[0] || null;
}

async function getJobByCode(client, code) {
  const { rows } = await client.query(`SELECT ${JOB_COLS} FROM signature_print_job WHERE print_code = $1`, [code]);
  return rows[0] || null;
}

async function openJobForParty(client, partyId) {
  if (!partyId) return null;
  const { rows } = await client.query(
    `SELECT ${JOB_COLS} FROM signature_print_job
      WHERE party_id = $1 AND status IN ('ISSUED','PRINTED','REVIEW')
      ORDER BY created_at DESC LIMIT 1`,
    [partyId],
  );
  return rows[0] || null;
}

async function openJobForEntity(client, entityRef) {
  if (!entityRef) return null;
  const { rows } = await client.query(
    `SELECT ${JOB_COLS} FROM signature_print_job
      WHERE entity_ref = $1 AND status IN ('ISSUED','PRINTED')
      ORDER BY created_at DESC LIMIT 1`,
    [entityRef],
  );
  return rows[0] || null;
}

async function latestReprintNo(client, rootId) {
  const { rows } = await client.query(
    "SELECT COALESCE(max(reprint_no), 0)::int AS n FROM signature_print_job WHERE print_job_id = $1 OR reprint_of = $1",
    [rootId],
  );
  return rows[0].n;
}

async function markPrinted(client, id) {
  const { rows } = await client.query(
    `UPDATE signature_print_job
        SET status = CASE WHEN status = 'ISSUED' THEN 'PRINTED' ELSE status END,
            printed_at = COALESCE(printed_at, now()), updated_at = now()
      WHERE print_job_id = $1
      RETURNING ${JOB_COLS}`,
    [id],
  );
  return rows[0] || null;
}

async function transitionJob(client, id, status, expected, extra = {}) {
  const fields = ["status = $2", "updated_at = now()"];
  const values = [id, status];
  if (extra.scan_vault_id !== undefined) {
    values.push(extra.scan_vault_id);
    fields.push(status === "RECONCILED"
      ? `scan_vault_id = $${values.length}`
      : `scan_vault_id = COALESCE(scan_vault_id, $${values.length})`);
  }
  if (extra.reconciled_by !== undefined) { values.push(extra.reconciled_by); fields.push(`reconciled_by = $${values.length}`); }
  if (status === "RECONCILED") fields.push("reconciled_at = COALESCE(reconciled_at, now())");
  values.push(expected);
  const { rows } = await client.query(
    `UPDATE signature_print_job SET ${fields.join(", ")}
      WHERE print_job_id = $1 AND status = ANY($${values.length})
      RETURNING ${JOB_COLS}`,
    values,
  );
  return rows[0] || null;
}

async function updateIngest(client, id, patch) {
  const allowed = ["decoded_code", "decode_status", "print_job_id", "match_status", "match_notes", "processed_at"];
  const sets = [];
  const values = [id];
  for (const key of allowed) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    values.push(patch[key]);
    sets.push(`${key} = $${values.length}`);
  }
  if (!sets.length) return getIngest(client, id);
  sets.push("updated_at = now()");
  const { rows } = await client.query(
    `UPDATE signature_ingest SET ${sets.join(", ")} WHERE ingest_id = $1 RETURNING ${INGEST_COLS}`,
    values,
  );
  return rows[0] || null;
}

async function getIngest(client, id) {
  const { rows } = await client.query(`SELECT ${INGEST_COLS} FROM signature_ingest WHERE ingest_id = $1`, [id]);
  return rows[0] || null;
}

async function listQueue(client, { limit = 100 } = {}) {
  const { rows } = await listComplete(
    client,
    `SELECT i.${INGEST_COLS.split(", ").join(", i.")}, j.entity_ref, j.doc_type, j.print_code
       FROM signature_ingest i
       LEFT JOIN signature_print_job j ON j.print_job_id = i.print_job_id
      WHERE i.match_status IN ('PENDING','REVIEW')
      ORDER BY i.created_at ASC`,
    [],
    { label: "Signature ingest queue", ceiling: Math.min(Number(limit) || 100, 500) },
  );
  return rows;
}

/**
 * A copy its signer sent back from the signing page (SIG-27) names who sent it.
 * One of ours that brought a scan in does not.
 */
const FROM_SIGNER = "signature_party:";
const fromSigner = (partyId) => `${FROM_SIGNER}${partyId}`;
const signerOf = (row) => (row && String(row.source_ref || "").startsWith(FROM_SIGNER) ? row.source_ref.slice(FROM_SIGNER.length) : null);

/** The files of one printed copy, sent back by its signer and not answered yet. */
async function waitingCopies(client, jobId) {
  const { rows } = await client.query(
    `SELECT ${INGEST_COLS} FROM signature_ingest
      WHERE print_job_id = $1 AND match_status = 'REVIEW' AND source_ref LIKE '${FROM_SIGNER}%'
      ORDER BY created_at, ingest_id`,
    [jobId],
  );
  return rows;
}

/** The last file this signer sent back, whatever became of it. */
async function lastCopy(client, partyId) {
  const { rows } = await client.query(
    `SELECT ${INGEST_COLS} FROM signature_ingest WHERE source_ref = $1 ORDER BY (match_status = 'REVIEW') DESC, created_at DESC LIMIT 1`,
    [fromSigner(partyId)],
  );
  return rows[0] || null;
}

/** What we made of the files of a copy, on the files themselves. */
async function reviewFiles(client, docIds, { status, by = null }) {
  await client.query(
    "UPDATE document_vault SET status = $2, verified_by = $3, updated_at = now() WHERE doc_id = ANY($1::uuid[])",
    [docIds, status, status === "VERIFIED" ? by : null],
  );
}

/** The papers that belong to an operations file. Any other is filed on itself. */
const ON_A_FILE = new Map([["transit_order", "transit_order_id"], ["delivery_note", "delivery_note_id"], ["invoice", "invoice_id"]]);
async function fileOfPaper(client, entityRef) {
  const [table, id] = String(entityRef || "").split(":");
  if (!ON_A_FILE.has(table)) return null;
  const { rows } = await client.query(`SELECT dossier_id FROM ${table} WHERE ${ON_A_FILE.get(table)} = $1`, [id]);
  return rows[0] ? rows[0].dossier_id : null;
}

async function hasReconciledScan(client, jobId) {
  // The signature arm is intentionally request-wide. Reprints share the same
  // signing party/request; if one copy has already been reconciled, another
  // returned copy must go to review rather than silently becoming a second wet
  // signature. Both copies remain attributable through signature_print_job, but
  // check 4 treats the second return as an operator decision.
  const { rows } = await client.query(
    `SELECT 1
       FROM signature_ingest i
      WHERE i.print_job_id = $1 AND i.match_status IN ('AUTO','MANUAL')
      UNION ALL
     SELECT 1
       FROM document_signature s
       JOIN signature_print_job j ON j.request_id = s.signature_request_id
      WHERE j.print_job_id = $1
        AND s.assurance_level = 'WET'
        AND s.visual_mark = 'INK'
      LIMIT 1`,
    [jobId],
  );
  return Boolean(rows[0]);
}

async function unreconciled(client, days) {
  const { rows } = await listComplete(
    client,
    `SELECT ${JOB_COLS}
       FROM signature_print_job
      WHERE status IN ('ISSUED','PRINTED')
        AND created_at < now() - ($1::int * interval '1 day')
      ORDER BY created_at`,
    [days],
    { label: "Unreconciled wet-signature print jobs", ceiling: 5000 },
  );
  return rows;
}

module.exports = {
  insertJob, getJob, getJobByCode, openJobForParty, openJobForEntity, latestReprintNo, markPrinted, transitionJob,
  insertIngest, lockIngest, lockJob, getIngest, updateIngest, listQueue, hasReconciledScan,
  fromSigner, signerOf, waitingCopies, lastCopy, reviewFiles, fileOfPaper,
  unreconciled,
};
