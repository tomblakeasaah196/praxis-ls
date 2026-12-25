/**
 * What a certified conversation is made of, read from the database
 * (migration 15800). The rules are in smartcomm.certificate.service.js; this
 * file only knows where each fact lives.
 *
 * TWO SURFACES, ONE SHAPE. A staff conversation is a `comms_group`; a client's
 * is a client and a thread (a shipment, or General). Every function here takes
 * a `source` built by `chatSource` or `clientSource` and answers in the same
 * columns, so the check, the template and the picker are written once.
 *
 * TIMES ARE COMPARED IN SQL, AS TEXT, TO THE MICROSECOND. A JavaScript Date
 * keeps milliseconds, so a message moved by 400 microseconds would compare
 * equal to where it was. `*_us` is the instant written out in UTC.
 */
"use strict";
const { insertOne } = require("../../shared/db/query-helpers");
const { identityPrefix } = require("../../shared/db/identity-schema");

const US = (col) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')`;

const chatSource = (groupId) => ({ surface: "CHAT", key: String(groupId), groupId });
const clientSource = (clientId, dossierId) => ({
  surface: "CLIENT", key: `${clientId}:${dossierId || "general"}`, clientId, dossierId: dossierId || null,
});

/** The live table behind a source: its name, its scope and the facts function that describes a row. */
function live(source) {
  return source.surface === "CHAT"
    ? { table: "comms_message", scope: "m.group_id = $1::uuid", facts: "comms_message_facts(m)" }
    : {
      table: "client_message", facts: "client_message_facts(m)",
      // By its columns, so the index on them serves a client with years of messages.
      scope: "(m.client_id = split_part($1, ':', 1)::uuid AND m.dossier_id IS NOT DISTINCT FROM NULLIF(split_part($1, ':', 2), 'general')::uuid)",
    };
}

/** One message of this conversation, or null: the two ends a person picked. */
async function endOf(client, source, messageId) {
  const t = live(source);
  const { rows } = await client.query(
    `SELECT m.message_id, m.created_at, ${US("m.created_at")} AS at_us FROM ${t.table} m WHERE ${t.scope} AND m.message_id = $2`,
    [source.key, messageId],
  );
  return rows[0] || null;
}

/** The messages of a stretch of time, for picking a start or an end. */
async function messagesBetween(client, source, { since, until, limit }) {
  const t = live(source);
  const chat = source.surface === "CHAT";
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT m.message_id, m.created_at, m.body,
            ${chat ? "m.deleted_at, m.sender_user_id" : "NULL::timestamptz AS deleted_at, m.author_user_id AS sender_user_id"},
            ${chat ? "m.sender_portal_access_id, NULL::text AS direction, NULL::uuid AS portal_user_id, NULL::text AS author_email"
    : "NULL::uuid AS sender_portal_access_id, m.direction, m.portal_user_id, m.author_email::text AS author_email"},
            u.full_name AS sender_name,
            ${chat ? "NULL::text AS portal_name" : "p.full_name AS portal_name"},
            ${chat
    ? `(SELECT jsonb_agg(jsonb_build_object('type', a.attachment_kind, 'name', a.filename, 'voice', COALESCE(x.is_voice_note, false), 'kind', x.kind) ORDER BY a.created_at)
                FROM comms_attachment a LEFT JOIN comms_media x ON x.media_id = a.media_id WHERE a.message_id = m.message_id)`
    : `(SELECT jsonb_agg(jsonb_build_object('type', a.kind, 'name', a.file_name, 'voice', a.kind = 'VOICE', 'kind', a.kind) ORDER BY a.position)
                FROM client_message_attachment a WHERE a.message_id = m.message_id)`} AS files,
            ${chat ? "FALSE" : "(m.location_lat IS NOT NULL)"} AS has_location
       FROM ${t.table} m
       LEFT JOIN ${id}app_user u ON u.user_id = ${chat ? "m.sender_user_id" : "m.author_user_id"}
       ${chat ? "" : `LEFT JOIN ${id}portal_user p ON p.portal_user_id = m.portal_user_id
                 OR (m.portal_user_id IS NULL AND lower(p.email::text) = lower(m.author_email::text))`}
      WHERE ${t.scope} AND m.created_at >= $2::timestamptz AND m.created_at < $3::timestamptz
      ORDER BY m.created_at, m.message_id
      LIMIT $4`,
    [source.key, since, until, limit + 1],
  );
  return { rows: rows.slice(0, limit), more: rows.length > limit };
}

/**
 * Of the days either side of an empty one, the nearest that holds a message:
 * a person who opens the picker on a quiet day is told where to look.
 */
async function nearestDays(client, source, { since, until }) {
  const t = live(source);
  const { rows } = await client.query(
    `SELECT (SELECT max(m.created_at) FROM ${t.table} m WHERE ${t.scope} AND m.created_at < $2::timestamptz) AS before,
            (SELECT min(m.created_at) FROM ${t.table} m WHERE ${t.scope} AND m.created_at >= $3::timestamptz) AS after`,
    [source.key, since, until],
  );
  return rows[0];
}

/** `m` lies between the two ends, both included, in the order the thread reads. */
const BETWEEN = (at, id) => `(${at}, ${id}) >= ($2::timestamptz, $3::uuid) AND (${at}, ${id}) <= ($4::timestamptz, $5::uuid)`;
/*
 * The two ends as parameters. Their instants go in as the microsecond text
 * read back out of the row, never as a Date: rounded to the millisecond, the
 * first message would fall before its own start.
 */
const ends = (source, from, to) => [source.key, `${from.at_us}Z`, from.message_id, `${to.at_us}Z`, to.message_id];

async function countBetween(client, source, from, to) {
  const t = live(source);
  const { rows } = await client.query(
    `SELECT count(*)::int AS n FROM ${t.table} m WHERE ${t.scope} AND ${BETWEEN("m.created_at", "m.message_id")}`,
    ends(source, from, to),
  );
  return rows[0].n;
}

/** Every message between the two ends, as it stands now, with the facts its history is held against. */
async function liveMessages(client, source, from, to) {
  const t = live(source);
  const chat = source.surface === "CHAT";
  const { rows } = await client.query(
    `SELECT m.message_id, m.created_at, ${US("m.created_at")} AS at_us, m.body, ${t.facts} AS facts,
            ${chat
    ? `m.group_id, m.sender_user_id, m.sender_portal_access_id, m.reply_to_message_id, m.edited_at, ${US("m.edited_at")} AS edited_us,
               m.deleted_at, ${US("m.deleted_at")} AS deleted_us, m.acknowledged_at, m.acknowledged_by, m.media_vault_id`
    : `m.direction, m.author_user_id, m.portal_user_id, m.author_email::text AS author_email, m.staff_read_at,
               m.location_lat, m.location_lng, m.location_label, m.ref_entity, m.milestone_instance_id,
               NULL::text AS edited_us, NULL::text AS deleted_us`}
       FROM ${t.table} m
      WHERE ${t.scope} AND ${BETWEEN("m.created_at", "m.message_id")}
      ORDER BY m.created_at, m.message_id`,
    ends(source, from, to),
  );
  return rows;
}

/** The files of those messages as they are now: the locked facts, plus where the bytes are. */
async function liveFiles(client, source, messageIds) {
  if (!messageIds.length) return [];
  const { rows } = source.surface === "CHAT"
    ? await client.query(
      `SELECT a.message_id, comms_attachment_facts(a) AS facts, a.attachment_kind,
              x.kind AS media_kind, x.is_voice_note, x.duration_ms, x.transcript, x.transcript_status, x.media_id,
              x.width, x.height, x.original_name AS media_name,
              COALESCE(x.storage_path, v.storage_path) AS storage_path, v.original_name AS vault_name
         FROM comms_attachment a
         LEFT JOIN comms_media x ON x.media_id = a.media_id
         LEFT JOIN document_vault v ON v.doc_id = a.vault_id
        WHERE a.message_id = ANY($1::uuid[])
        ORDER BY a.created_at, a.attachment_id`, [messageIds])
    : await client.query(
      `SELECT a.message_id, client_attachment_facts(a) AS facts, a.kind AS attachment_kind,
              a.kind AS media_kind, (a.kind = 'VOICE') AS is_voice_note, a.duration_ms, NULL::text AS transcript,
              NULL::text AS transcript_status, NULL::uuid AS media_id, a.width, a.height, NULL::text AS media_name,
              v.storage_path, v.original_name AS vault_name
         FROM client_message_attachment a
         LEFT JOIN document_vault v ON v.doc_id = a.doc_id
        WHERE a.message_id = ANY($1::uuid[])
        ORDER BY a.position, a.attachment_id`, [messageIds]);
  return rows;
}

/** A row's own fingerprint recomputed, and whether the row it names before it is still there. */
const SOUND = `(h.row_hash = comms_history_hash(h.surface, h.conversation_key, h.message_id, h.kind, h.body, h.happened_at, h.detail, h.prev_hash)
    AND CASE WHEN h.prev_hash IS NULL
             THEN NOT EXISTS (SELECT 1 FROM comms_history e WHERE e.surface = h.surface AND e.conversation_key = h.conversation_key
                               AND e.history_id < h.history_id AND e.recorded_at < h.recorded_at - interval '1 minute')
             ELSE EXISTS (SELECT 1 FROM comms_history e WHERE e.row_hash = h.prev_hash AND e.surface = h.surface
                            AND e.conversation_key = h.conversation_key) END)`;

/**
 * The locked history of a period: every row about a message that was sent in
 * it, whether or not the message is still there. `extra` are the messages the
 * live table has, so one the history places elsewhere is read too.
 */
async function historyOf(client, source, from, to, extra) {
  const { rows } = await client.query(
    `SELECT h.history_id, h.message_id, h.kind, h.body, h.happened_at, ${US("h.happened_at")} AS at_us, h.detail, h.row_hash,
            ${US("(h.detail->>'edited_at')::timestamptz")} AS base_edited_us,
            ${US("(h.detail->>'deleted_at')::timestamptz")} AS base_deleted_us,
            ${SOUND} AS sound
       FROM comms_history h
      WHERE h.surface = '${source.surface}'
        AND h.message_id IN (
          SELECT s.message_id FROM comms_history s
           WHERE s.surface = '${source.surface}' AND s.conversation_key = $1 AND s.kind IN ('SENT', 'BASELINE')
             AND ${BETWEEN("s.happened_at", "s.message_id")}
          UNION SELECT unnest($6::uuid[]))
      ORDER BY h.history_id`,
    [...ends(source, from, to), extra],
  );
  return rows;
}

/** The newest history row of a conversation: what a certificate says it was checked against. */
async function lastHistory(client, source) {
  const { rows } = await client.query(
    "SELECT history_id, row_hash FROM comms_history WHERE surface = $1 AND conversation_key = $2 ORDER BY history_id DESC LIMIT 1",
    [source.surface, source.key],
  );
  return rows[0] || null;
}

/** The history rows a certificate covered, read again later: their order and fingerprints, recomputed. */
async function coveredRows(client, cert) {
  const { rows } = await client.query(
    `WITH last AS (
       SELECT max(history_id) AS id FROM comms_history WHERE surface = $1 AND conversation_key = $2 AND row_hash = $5
     ), ends AS (
       SELECT (SELECT ROW(happened_at, message_id) FROM comms_history WHERE message_id = $3 AND kind IN ('SENT', 'BASELINE') ORDER BY history_id LIMIT 1) AS a,
              (SELECT ROW(happened_at, message_id) FROM comms_history WHERE message_id = $4 AND kind IN ('SENT', 'BASELINE') ORDER BY history_id LIMIT 1) AS b
     )
     SELECT h.row_hash, ${SOUND} AS sound
       FROM comms_history h
      WHERE h.surface = $1 AND h.history_id <= (SELECT id FROM last)
        AND h.message_id IN (
          SELECT s.message_id FROM comms_history s, ends
           WHERE s.surface = $1 AND s.conversation_key = $2 AND s.kind IN ('SENT', 'BASELINE')
             AND ROW(s.happened_at, s.message_id) >= ends.a AND ROW(s.happened_at, s.message_id) <= ends.b)
      ORDER BY h.history_id`,
    [cert.surface, cert.conversation_key, cert.from_message_id, cert.to_message_id, cert.history_hash],
  );
  return rows;
}

/** When this organisation's history began: messages before it are certified as they stood then. */
async function historySince(client) {
  const { rows } = await client.query(
    "SELECT recorded_at FROM comms_history WHERE kind = 'BASELINE' ORDER BY history_id LIMIT 1",
  );
  return rows[0] ? rows[0].recorded_at : null;
}

// ── Who, and the rest of what the page says ─────────────────────────────────

/** Staff by id: their name, their job, from the schema people sign in from. */
async function staffPeople(client, ids) {
  const list = [...new Set((ids || []).filter(Boolean))];
  if (!list.length) return [];
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT u.user_id, u.full_name, u.email::text AS email, e.job_title
       FROM ${id}app_user u LEFT JOIN ${id}employee e ON e.employee_id = u.employee_id
      WHERE u.user_id = ANY($1::uuid[])`, [list]);
  return rows;
}

/** People at a client by login id or, on older messages, by email. */
async function clientPeople(client, { ids, emails }) {
  const byId = [...new Set((ids || []).filter(Boolean))];
  const byEmail = [...new Set((emails || []).filter(Boolean).map((e) => String(e).toLowerCase()))];
  if (!byId.length && !byEmail.length) return [];
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT portal_user_id, email::text AS email, full_name FROM ${id}portal_user
      WHERE portal_user_id = ANY($1::uuid[]) OR lower(email::text) = ANY($2::text[])`, [byId, byEmail]);
  return rows;
}

/** A staff conversation: its name and kind, who is in it and since when, and the outside auditor if it is one of theirs. */
async function chatFacts(client, groupId) {
  const group = (await client.query(
    `SELECT g.group_id, g.name, g.kind, g.created_at, d.ref AS dossier_ref, t.auditor_name
       FROM comms_group g
       LEFT JOIN dossier_visible d ON d.dossier_id = g.dossier_id
       LEFT JOIN comms_auditor_thread t ON t.group_id = g.group_id
      WHERE g.group_id = $1`, [groupId])).rows[0] || null;
  const members = (await client.query(
    "SELECT user_id, member_role, joined_at, last_read_at, last_delivered_at FROM comms_member WHERE group_id = $1", [groupId])).rows;
  return { group, members };
}

/** The moments each member's reading passed a message, from the start of the period on. */
async function receiptMarks(client, groupId, since) {
  const { rows } = await client.query(
    "SELECT user_id, kind, at FROM comms_receipt_mark WHERE group_id = $1 AND at >= $2 ORDER BY at", [groupId, since]);
  return rows;
}

/** Messages of this conversation quoted by one in the period but sent outside it: who and when, for the reply line. */
async function quotedMessages(client, groupId, ids) {
  if (!ids.length) return [];
  const { rows } = await client.query(
    "SELECT message_id, created_at, deleted_at, sender_user_id, sender_portal_access_id FROM comms_message WHERE group_id = $1 AND message_id = ANY($2::uuid[])",
    [groupId, ids]);
  return rows;
}

/**
 * A file sent before attachments had a table of their own (`media_vault_id`),
 * in the shape `liveFiles` answers. The history holds which file it was; its
 * fingerprint is the one the Vault took.
 */
async function legacyFiles(client, messages) {
  const ids = [...new Set(messages.map((m) => m.media_vault_id).filter(Boolean))];
  if (!ids.length) return [];
  const { rows } = await client.query(
    "SELECT doc_id, original_name, content_hash, storage_path FROM document_vault WHERE doc_id = ANY($1::uuid[])", [ids]);
  const byId = new Map(rows.map((r) => [r.doc_id, r]));
  return messages.filter((m) => byId.has(m.media_vault_id)).map((m) => {
    const v = byId.get(m.media_vault_id);
    return {
      message_id: m.message_id, attachment_kind: "VAULT", storage_path: v.storage_path, vault_name: v.original_name,
      facts: { attachment_id: null, name: v.original_name }, recorded: { sha256: v.content_hash },
    };
  });
}

/** How far each person at the client has read this thread. */
async function clientCursors(client, { clientId, dossierId }) {
  const { rows } = await client.query(
    "SELECT portal_user_id, last_read_at FROM client_message_cursor WHERE client_id = $1 AND thread_key = $2",
    [clientId, dossierId || "general"]);
  return rows;
}

/** The client's name and, for a shipment's thread, its reference. */
async function clientFacts(client, { clientId, dossierId }) {
  const { rows } = await client.query(
    `SELECT COALESCE(cm.name, cm.legal_name) AS name,
            (SELECT d.ref FROM dossier_visible d WHERE d.dossier_id = $2) AS dossier_ref
       FROM client_master cm WHERE cm.client_id = $1`, [clientId, dossierId]);
  return rows[0] || null;
}

/** The stages and quotations the messages name, by id. */
async function clientReferences(client, { milestoneIds, quotationIds }) {
  const stages = milestoneIds.length
    ? (await client.query(
      "SELECT milestone_instance_id AS id, label, label_en FROM milestone_instance WHERE milestone_instance_id = ANY($1::uuid[])", [milestoneIds])).rows
    : [];
  const quotations = quotationIds.length
    ? (await client.query("SELECT quotation_id AS id, doc_number FROM quotation WHERE quotation_id = ANY($1::uuid[])", [quotationIds])).rows
    : [];
  return { stages, quotations };
}

// ── The certificate itself ──────────────────────────────────────────────────

const insertCertificate = (client, row) => insertOne(client, "comms_certificate", {
  ...row, counts: JSON.stringify(row.counts), participants: JSON.stringify(row.participants),
});

async function getCertificate(client, id) {
  return (await client.query("SELECT * FROM comms_certificate WHERE certificate_id = $1", [id])).rows[0] || null;
}

async function certificateByCode(client, code) {
  return (await client.query("SELECT * FROM comms_certificate WHERE verify_code = $1", [code])).rows[0] || null;
}

/** What one person has certified of one conversation, newest first. */
async function certificatesOf(client, source, userId, limit = 20) {
  const { rows } = await client.query(
    `SELECT certificate_id, number, conversation_name, language, period_from, period_to, message_count, created_at
       FROM comms_certificate WHERE surface = $1 AND conversation_key = $2 AND requested_by = $3
      ORDER BY created_at DESC LIMIT $4`, [source.surface, source.key, userId, limit]);
  return rows;
}

/** The companies a certificate can be printed for, the one it prints for by default first. */
async function letterheads(client) {
  const { rows } = await client.query(
    "SELECT entity_id, COALESCE(NULLIF(trading_name, ''), legal_name) AS name FROM corporate_entity WHERE is_active ORDER BY created_at");
  return rows;
}

/** Everything the history holds about one message, oldest first. */
async function messageHistory(client, messageId) {
  const { rows } = await client.query(
    `SELECT h.history_id, h.kind, h.body, h.happened_at, h.detail, ${SOUND} AS sound
       FROM comms_history h WHERE h.message_id = $1 ORDER BY h.history_id`, [messageId]);
  return rows;
}

module.exports = {
  chatSource, clientSource, endOf, messagesBetween, nearestDays, countBetween, liveMessages, liveFiles,
  historyOf, lastHistory, coveredRows, historySince, staffPeople, clientPeople, chatFacts, receiptMarks,
  quotedMessages, legacyFiles, clientCursors, clientFacts, clientReferences, insertCertificate, getCertificate, certificateByCode, certificatesOf, letterheads, messageHistory,
};
