/**
 * Signature-request repository (MOD-64) — the chain, its parties, and the OTP
 * challenges they clear. doc/SIGNATURE_ENGINEERING_GUIDE.md §6.2.
 *
 * The only place with SQL for `signature_request`, `signature_party` and
 * `signature_otp`, per doc/CONVENTIONS.md. The three live in one repo because
 * they are one aggregate: a party without its request is meaningless, and a
 * challenge without its party has nothing to prove.
 *
 * Every constraint this file relies on is declared in 10781–10783. Where a rule
 * could be enforced here OR in the database, it is in the database — the Q7
 * one-override cap especially, because a validator is a thing a future import
 * path forgets to call.
 */
"use strict";

const { insertOne, updateOne, ident } = require("../../../shared/db/query-helpers");

const REQ_COLS = `request_id, entity_ref, doc_type, document_vault_id, payload_version,
  content_hash, allowed_presets, status, message, expires_at, completed_at,
  certificate_doc_id, last_reminder_at, reminder_count, requires_signatory, created_by, created_at, updated_at`;

const PARTY_COLS = `party_id, request_id, sequence_no, party_kind, source, source_ref,
  override_by_user_id, override_reason, full_name, party_role, email, language,
  allowed_presets, status, decline_reason, sign_token_hmac, sign_expires_at,
  sent_at, viewed_at, settled_at, created_at`;

const OTP_COLS = `otp_id, party_id, user_id, entity_ref, content_hash, sent_to,
  code_hash, attempts, resends, expires_at, cooldown_until, verified_at, created_at`;

/**
 * The same column list, qualified for a JOIN.
 *
 * ⚠ SPLIT ON THE COMMA, NOT ON ", ".
 *
 * The first version did `COLS.split(", ").join(", p.")`, and the lists above
 * are template literals with newlines — so every column that happened to fall
 * after a line break kept its separator as ",\n  " and never got the prefix.
 * Three of them (`override_by_user_id`, `allowed_presets`, `sent_at`) went out
 * unqualified into a query that joins two tables. That is an ambiguous-column
 * error waiting for the day one of those names is added to the other table,
 * and it is invisible to check-query-columns, which asks whether a column
 * exists rather than which relation it came from.
 */
const qualify = (cols, alias) =>
  cols.split(",").map((c) => `${alias}.${c.trim()}`).join(", ");

// ── requests ───────────────────────────────────────────────────────────────

const insertRequest = (client, data) => insertOne(client, "signature_request", data);

async function getRequest(client, id) {
  const { rows } = await client.query(
    `SELECT ${REQ_COLS} FROM signature_request WHERE request_id = $1`, [id],
  );
  return rows[0] || null;
}

/** The contents a request was made over (15950), or null for one made before they were kept. */
async function requestPayload(client, id) {
  const { rows } = await client.query("SELECT content_payload FROM signature_request WHERE request_id = $1", [id]);
  return (rows[0] && rows[0].content_payload) || null;
}

/**
 * A copy signed by hand that this party sent back from the signing page, and
 * nobody of ours has answered (SIG-27). `p` is the party in the query around it.
 */
const COPY_WAITS = `FROM signature_ingest i JOIN document_vault v ON v.doc_id = i.document_vault_id
              WHERE i.match_status = 'REVIEW' AND i.source_ref = 'signature_party:' || p.party_id`;

async function listRequests(client, { entityRef = null, status = null, limit = 200 }) {
  const where = [];
  const params = [];
  if (entityRef) { params.push(entityRef); where.push(`entity_ref = $${params.length}`); }
  if (status) { params.push(status); where.push(`status = $${params.length}`); }
  params.push(Math.min(Number(limit) || 200, 1000));
  // The same two counts `get` returns for one request. Without them every card
  // in the list read "0 / 0 signed", whoever had signed. `waiting_for` is whose
  // turn it is, so the card can say what the sender has to do.
  const { rows } = await client.query(
    `SELECT ${REQ_COLS},
            (SELECT count(*)::int FROM signature_party p
              WHERE p.request_id = signature_request.request_id AND p.status = 'SIGNED') AS signed_count,
            (SELECT count(*)::int FROM signature_party p
              WHERE p.request_id = signature_request.request_id) AS party_count,
            (SELECT jsonb_build_object('full_name', p.full_name, 'party_kind', p.party_kind, 'status', p.status)
               FROM signature_party p
              WHERE p.request_id = signature_request.request_id AND p.status IN ('PENDING','SENT','VIEWED')
              ORDER BY p.sequence_no LIMIT 1) AS waiting_for,
            (SELECT jsonb_build_object('name', p.full_name, 'ingest_id', c.ingest_id, 'files', c.files)
               FROM signature_party p
               CROSS JOIN LATERAL (
                 SELECT (array_agg(i.ingest_id ORDER BY i.created_at, i.ingest_id))[1] AS ingest_id,
                        jsonb_agg(jsonb_build_object('doc_id', v.doc_id, 'name', v.original_name, 'at', i.created_at)
                                  ORDER BY i.created_at, i.ingest_id) AS files
                   ${COPY_WAITS}) c
              WHERE p.request_id = signature_request.request_id AND p.status IN ('SENT','VIEWED') AND c.files IS NOT NULL
                AND signature_request.status IN ('SENT','PARTIALLY_SIGNED')
              ORDER BY p.sequence_no LIMIT 1) AS returned_copy
       FROM signature_request
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY created_at DESC LIMIT $${params.length}`,
    params,
  );
  return rows;
}

const updateRequest = (client, id, patch) =>
  updateOne(client, "signature_request", "request_id", id, patch, REQ_COLS);

/**
 * Move a request to a status, but only from one it is allowed to leave.
 *
 * `expected` is the guard: two concurrent completions would otherwise both see
 * PARTIALLY_SIGNED, both write COMPLETED, and both enqueue a certificate. The
 * UPDATE ... WHERE status = ANY($3) makes the second one a no-op that returns
 * no row, which the caller reads as "somebody else got there first".
 */
async function transitionRequest(client, id, status, expected, extra = {}) {
  const sets = ["status = $2"];
  const params = [id, status];
  for (const [col, value] of Object.entries(extra)) {
    params.push(value);
    // `ident()`, not raw interpolation. Every caller of `extra` is internal
    // today, but a column name concatenated into SQL is the shape of the
    // finding rather than an instance of it — and the helper that already
    // exists for this is one import away.
    sets.push(`${ident(col)} = $${params.length}`);
  }
  params.push(expected);
  const { rows } = await client.query(
    `UPDATE signature_request SET ${sets.join(", ")}
      WHERE request_id = $1 AND status = ANY($${params.length})
      RETURNING ${REQ_COLS}`,
    params,
  );
  return rows[0] || null;
}

/**
 * Serialise the chain-advance side effects for one request.
 *
 * Two parties completing at the same instant would each read "nobody is
 * pending" and each enqueue a certificate. A transaction-scoped advisory lock
 * (the idiom journal_entry.repo and document_signature.repo both use) makes the
 * second wait and then see the first's work.
 */
function lockRequest(client, requestId) {
  return client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["signature:request:" + requestId]);
}

// ── parties ────────────────────────────────────────────────────────────────

const insertParty = (client, data) => insertOne(client, "signature_party", data);

async function listParties(client, requestId) {
  const { rows } = await client.query(
    `SELECT ${PARTY_COLS} FROM signature_party WHERE request_id = $1 ORDER BY sequence_no`,
    [requestId],
  );
  return rows;
}

async function getParty(client, id) {
  const { rows } = await client.query(
    `SELECT ${PARTY_COLS} FROM signature_party WHERE party_id = $1`, [id],
  );
  return rows[0] || null;
}

/**
 * Resolve a presented signing token.
 *
 * By HMAC, over the candidate set the pepper rotation produces — one query
 * with `= ANY($1)` rather than two round-trips. The plaintext token is never
 * stored, so this is the only way in.
 */
async function getPartyByTokenHmac(client, candidates) {
  const { rows } = await client.query(
    `SELECT ${PARTY_COLS} FROM signature_party WHERE sign_token_hmac = ANY($1)`,
    [candidates],
  );
  return rows[0] || null;
}

/** The next party owed a link: lowest unsettled sequence_no. */
async function nextPendingParty(client, requestId) {
  const { rows } = await client.query(
    `SELECT ${PARTY_COLS} FROM signature_party
      WHERE request_id = $1 AND status IN ('PENDING','SENT','VIEWED')
      ORDER BY sequence_no LIMIT 1`,
    [requestId],
  );
  return rows[0] || null;
}

const updateParty = (client, id, patch) =>
  updateOne(client, "signature_party", "party_id", id, patch, PARTY_COLS);

/**
 * Settle a party, from an unsettled state only.
 *
 * Same reasoning as transitionRequest: a double-submitted signing form must
 * write one signature, not two. The second call returns no row.
 */
async function settleParty(client, id, status, extra = {}) {
  const sets = ["status = $2", "settled_at = now()"];
  const params = [id, status];
  for (const [col, value] of Object.entries(extra)) {
    params.push(value);
    sets.push(`${ident(col)} = $${params.length}`);
  }
  const { rows } = await client.query(
    `UPDATE signature_party SET ${sets.join(", ")}
      WHERE party_id = $1 AND status IN ('PENDING','SENT','VIEWED')
      RETURNING ${PARTY_COLS}`,
    params,
  );
  return rows[0] || null;
}

/** Parties still owed a nudge. Feeds the reminder scheduler (§6.8). */
async function partiesDueReminder(client, days) {
  const { rows } = await client.query(
    `SELECT ${qualify(PARTY_COLS, "p")}, r.request_id AS req_id, r.doc_type, r.entity_ref, r.reminder_count
       FROM signature_party p
       JOIN signature_request r ON r.request_id = p.request_id
      WHERE p.status IN ('SENT','VIEWED')
        AND r.status IN ('SENT','PARTIALLY_SIGNED')
        AND (r.expires_at IS NULL OR r.expires_at > now())
        AND p.sent_at < now() - ($1::int * interval '1 day')
        AND r.reminder_count < 2
        AND (r.last_reminder_at IS NULL OR r.last_reminder_at < now() - interval '1 day')
        -- They sent it back: it is our turn, not theirs.
        AND NOT EXISTS (SELECT 1 ${COPY_WAITS})
      ORDER BY p.sent_at
      LIMIT 500`,
    [days],
  );
  return rows;
}

// ── OTP challenges ─────────────────────────────────────────────────────────

const insertOtp = (client, data) => insertOne(client, "signature_otp", data);

/** The most recent challenge for a subject. `services/signatures/otp.js` decides if it is live. */
async function latestOtp(client, { partyId = null, userId = null }) {
  const column = partyId ? "party_id" : "user_id";
  const { rows } = await client.query(
    `SELECT ${OTP_COLS} FROM signature_otp WHERE ${column} = $1 ORDER BY created_at DESC LIMIT 1`,
    [partyId || userId],
  );
  return rows[0] || null;
}

/**
 * Count an attempt, atomically.
 *
 * `attempts = attempts + 1` in SQL rather than read-modify-write in JS: two
 * concurrent guesses against the same challenge would otherwise both read 4,
 * both write 5, and buy the attacker a free guess. The CHECK constraint caps
 * it at 5, so a race that would exceed the cap fails loudly instead.
 */
async function bumpOtpAttempt(client, otpId) {
  const { rows } = await client.query(
    `UPDATE signature_otp SET attempts = LEAST(attempts + 1, 5)
      WHERE otp_id = $1 RETURNING ${OTP_COLS}`,
    [otpId],
  );
  return rows[0] || null;
}

/**
 * The same challenge, a new code. `sentTo`: another person on the list may now
 * be the one signing (16670). `contentHash`: the new code may answer the other
 * question, to refuse and not to sign (SIG-30); the one it replaces is dead.
 */
async function resendOtp(client, { otpId, codeHash, expiresAt, sentTo = null, contentHash = null }) {
  const { rows } = await client.query(
    `UPDATE signature_otp
        SET code_hash = $2, expires_at = $3, sent_to = COALESCE($4, sent_to), content_hash = COALESCE($5, content_hash),
            resends = LEAST(resends + 1, 3)
      WHERE otp_id = $1 RETURNING ${OTP_COLS}`,
    [otpId, codeHash, expiresAt, sentTo, contentHash],
  );
  return rows[0] || null;
}

async function setOtpCooldown(client, otpId, until) {
  const { rows } = await client.query(
    `UPDATE signature_otp SET cooldown_until = $2 WHERE otp_id = $1 RETURNING ${OTP_COLS}`,
    [otpId, until],
  );
  return rows[0] || null;
}

/** Verify once. The WHERE clause makes a replayed verification a no-op. */
async function markOtpVerified(client, otpId) {
  const { rows } = await client.query(
    `UPDATE signature_otp SET verified_at = now()
      WHERE otp_id = $1 AND verified_at IS NULL RETURNING ${OTP_COLS}`,
    [otpId],
  );
  return rows[0] || null;
}

/** Every challenge behind a request's signatures. The certificate prints these, and not a code asked for to refuse. */
async function otpsForRequest(client, requestId) {
  const { rows } = await client.query(
    `SELECT ${qualify(OTP_COLS, "o")}, p.full_name, p.sequence_no
       FROM signature_otp o
       JOIN signature_party p ON p.party_id = o.party_id
       JOIN signature_request r ON r.request_id = p.request_id AND r.content_hash = o.content_hash
      WHERE p.request_id = $1
      ORDER BY p.sequence_no, o.created_at`,
    [requestId],
  );
  return rows;
}

/**
 * Where one of our own people is still awaited on a document's open chains.
 * They are asked by name, so the place is theirs and nobody else's.
 */
async function awaitedFromUs(client, { entityRef, userId }) {
  const { rows } = await client.query(
    `SELECT ${qualify(PARTY_COLS, "p")}, r.doc_type, r.payload_version, r.content_payload, r.content_hash
       FROM signature_party p
       JOIN signature_request r ON r.request_id = p.request_id
      WHERE r.entity_ref = $1
        AND r.status IN ('DRAFT','SENT','PARTIALLY_SIGNED')
        AND p.party_kind = 'ISSUER' AND p.source_ref = $2
        AND p.status IN ('PENDING','SENT','VIEWED')
      ORDER BY r.created_at, p.sequence_no`,
    [entityRef, `app_user:${userId}`],
  );
  return rows;
}

/** Is this person of ours the next one awaited on a document? Two requests may be open on it: either will do. */
async function isTurnOf(client, { entityRef, userId }) {
  const { rows } = await client.query(
    `SELECT 1
       FROM signature_request r
       CROSS JOIN LATERAL (
         SELECT p.party_kind, p.source_ref FROM signature_party p
          WHERE p.request_id = r.request_id AND p.status IN ('PENDING','SENT','VIEWED')
          ORDER BY p.sequence_no LIMIT 1) n
      WHERE r.entity_ref = $1 AND r.status IN ('DRAFT','SENT','PARTIALLY_SIGNED')
        -- The sweep leaves a request whose first signer is ours in DRAFT.
        AND (r.expires_at IS NULL OR r.expires_at > now())
        AND n.party_kind = 'ISSUER' AND n.source_ref = $2
      LIMIT 1`,
    [entityRef, `app_user:${userId}`],
  );
  return rows.length > 0;
}

/**
 * May this person open the paper (any one of `modules`) and sign for the
 * company? The CEO may everything. Roles are read where identity lives: in TEST
 * the unqualified tables are empty copies.
 */
async function maySignHere(client, { userId, modules }) {
  const id = await require("../../../shared/db/identity-schema").identityPrefix(client);
  const { rows } = await client.query(
    `SELECT COALESCE(bool_or(r.code = 'CEO'), false)
            OR (COALESCE(bool_or(p.module_key = 'MOD-64' AND p.can_approve), false)
                AND COALESCE(bool_or(p.module_key = ANY($2) AND p.can_read), false)) AS may
       FROM ${id}user_role ur
       JOIN ${id}role r ON r.role_id = ur.role_id
       LEFT JOIN ${id}permission p ON p.role_id = ur.role_id
      WHERE ur.user_id = $1`,
    [userId, modules],
  );
  return Boolean(rows[0] && rows[0].may);
}

/** Has this person been told already that it is their turn on this request? */
async function toldOfTurn(client, { userId, eventTypeKey, entityRef, since }) {
  const { rows } = await client.query(
    "SELECT 1 FROM notification WHERE user_id = $1 AND event_type_key = $2 AND entity_ref = $3 AND created_at >= $4 LIMIT 1",
    [userId, eventTypeKey, entityRef, since],
  );
  return rows.length > 0;
}

/** One of our people's live signatures on a document, newest first, with what each was made on. */
async function ourSignatures(client, { entityRef, userId }) {
  const { rows } = await client.query(
    `SELECT signature_id, signed_at, doc_type, assurance_level, payload_version, content_payload, content_hash
       FROM document_signature
      WHERE entity_ref = $1 AND signer_user_id = $2 AND revoked_at IS NULL
      ORDER BY signed_at DESC LIMIT 20`,
    [entityRef, userId],
  );
  return rows;
}

/** The outside party's own signature on a chain: the name they gave, and when. */
async function outsideSignature(client, requestId) {
  const { rows } = await client.query(
    `SELECT signer_name, signed_at, assurance_level = 'WET' AS by_hand FROM document_signature
      WHERE signature_request_id = $1 AND party = 'EXTERNAL' AND revoked_at IS NULL
      ORDER BY signed_at DESC LIMIT 1`,
    [requestId],
  );
  return rows[0] || null;
}

/**
 * What the outside signers wrote as they signed (15912): the words of the one
 * who wrote, or each with their name when several did.
 */
async function signerNotes(client, requestId) {
  const { rows } = await client.query(
    `SELECT full_name, signer_note FROM signature_party
      WHERE request_id = $1 AND status = 'SIGNED' AND signer_note IS NOT NULL
      ORDER BY sequence_no`,
    [requestId],
  );
  if (rows.length < 2) return rows[0] ? rows[0].signer_note : null;
  return rows.map((r) => `${r.full_name}: ${r.signer_note}`).join("\n");
}

/** The ledger trail for a request, for §6.7 item 5. */
async function ledgerForRequest(client, entityRef) {
  const { rows } = await client.query(
    `SELECT action, actor_name_snapshot, entity_ref, created_at, request_id, after_json
       FROM ledger_seen
      WHERE entity_ref = $1 AND action LIKE 'document_signature.%'
      ORDER BY created_at
      LIMIT 500`,
    [entityRef],
  );
  return rows;
}

module.exports = {
  insertRequest, getRequest, requestPayload, listRequests, updateRequest, transitionRequest, lockRequest,
  insertParty, listParties, getParty, getPartyByTokenHmac, nextPendingParty, updateParty,
  settleParty, partiesDueReminder,
  insertOtp, latestOtp, bumpOtpAttempt, resendOtp, setOtpCooldown, markOtpVerified,
  otpsForRequest, COPY_WAITS, outsideSignature, signerNotes, awaitedFromUs, isTurnOf, maySignHere, toldOfTurn, ourSignatures, ledgerForRequest,
};
