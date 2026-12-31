/** Q-ticket repository (table `q_ticket`, migration 0310). */
"use strict";
const { insertOne, getById, page } = require("../../../shared/db/query-helpers");
const { asRead } = require("../../../shared/db/wall-words");
const { sortable } = require("../../../shared/records/changed-at");

const insert = (client, data) => insertOne(client, "q_ticket", data);
const get = (client, id) => getById(client, "q_ticket", "q_ticket_id", id);

/** A ticket with its file and its stage in both languages (OUT-3): the screen
 *  picks the reader's. A stage taken off the file since keeps its name (15920). */
const named = (more = "") =>
  `SELECT t.*, ${more}d.ref AS dossier_ref, COALESCE(mi.label, o.label) AS milestone_label, ` +
  "       CASE WHEN mi.milestone_instance_id IS NULL THEN o.label_en ELSE mi.label_en END AS milestone_label_en, " +
  "       COALESCE(mi.code, t.milestone_code) AS milestone_code " +
  "  FROM q_ticket t " +
  "  LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id " +
  "  LEFT JOIN milestone_instance mi ON mi.milestone_instance_id = t.milestone_instance_id " +
  "  LEFT JOIN milestone_taken_off o ON o.dossier_id = t.dossier_id AND o.links->'q_ticket' ? t.q_ticket_id::text ";

/** `?include_resolved=false` is a string, and a string is true. */
const wantsResolved = (q) => q.include_resolved === true || q.include_resolved === "true";

const ORDER = sortable("q_ticket", "t", { created_at: "t.created_at" });

/**
 * Tickets with the milestone they were raised against, so a queue row reads as
 * "SLAS-2026-0041 · Customs clearance · Why is this still pending?" rather than
 * a subject line with no context.
 */
async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.dossier_id) { params.push(q.dossier_id); wh.push("t.dossier_id = $" + params.length); }
  if (q.status) { params.push(q.status); wh.push("t.status = $" + params.length); }
  // The queue's default is "what still needs us" — a resolved ticket is history.
  if (!q.status && !wantsResolved(q)) wh.push("t.status <> 'RESOLVED'");

  const { rows } = await client.query(
    named(ORDER.changed + ", ") +
      (wh.length ? " WHERE " + wh.join(" AND ") : "") +
      // What still waits for an answer first, whatever its age.
      ` ORDER BY ${ORDER.by(q, "(t.status = 'RESOLVED'), t.created_at DESC")}, t.q_ticket_id LIMIT $1 OFFSET $2`,
    params,
  );
  return rows;
}

/**
 * What a client asked about a stage from the portal (meeting of 26/12/2026). The
 * portal sends it as a message of the shipment's conversation that names the stage,
 * so it is read there and never copied: one row for each stage somebody asked about,
 * with the client's last words on it. A stage taken off the file, or gone with an
 * earlier list of stages, keeps its questions.
 *
 * ANSWERED means the team has written in that shipment's conversation since, whether
 * or not it named the stage: the client reads one conversation, and the Client Inbox
 * calls it answered by the same rule.
 */
async function stageQuestions(client, { dossierId = null, milestoneId = null, answered = true } = {}) {
  const { rows } = await client.query(
    `SELECT q.*
       FROM (
         SELECT DISTINCT ON (m.dossier_id, m.milestone_instance_id)
                m.dossier_id, m.milestone_instance_id, m.client_id, m.message_id, m.body, m.created_at,
                m.author_email AS raised_by_email, d.ref AS dossier_ref,
                COALESCE(mi.label, o.label) AS milestone_label,
                CASE WHEN mi.milestone_instance_id IS NULL THEN o.label_en ELSE mi.label_en END AS milestone_label_en,
                COALESCE(mi.code, o.code) AS milestone_code,
                mi.milestone_instance_id IS NULL AS stage_off,
                EXISTS (SELECT 1 FROM client_message s
                         WHERE s.client_id = m.client_id AND s.dossier_id = m.dossier_id
                           AND s.direction = 'STAFF' AND s.created_at >= m.created_at) AS answered
           FROM client_message m
           JOIN dossier_visible d ON d.dossier_id = m.dossier_id AND d.client_id = m.client_id
           LEFT JOIN milestone_instance mi ON mi.milestone_instance_id = m.milestone_instance_id
           LEFT JOIN milestone_taken_off o ON o.milestone_instance_id = m.milestone_instance_id
          WHERE m.direction = 'CLIENT' AND m.milestone_instance_id IS NOT NULL
            AND ($1::uuid IS NULL OR m.dossier_id = $1::uuid)
            AND ($2::uuid IS NULL OR m.milestone_instance_id = $2::uuid)
          ORDER BY m.dossier_id, m.milestone_instance_id, m.created_at DESC
       ) q
      WHERE $3::boolean OR NOT q.answered
      ORDER BY q.answered, q.created_at DESC
      LIMIT 200`,
    [dossierId, milestoneId, answered],
  );
  return rows;
}

/** How many queries a file has, and how many still wait for us: both kinds together. */
async function countOn(client, dossierId) {
  const { rows } = await client.query(
    "SELECT COUNT(*)::int AS count, COUNT(*) FILTER (WHERE status <> 'RESOLVED')::int AS open FROM q_ticket WHERE dossier_id = $1",
    [dossierId],
  );
  const asked = await stageQuestions(client, { dossierId });
  const { count, open } = rows[0] || { count: 0, open: 0 };
  return { count: count + asked.length, open: open + asked.filter((a) => !a.answered).length };
}

/** One ticket as a person reads it: with its file and the stage it is about. */
async function getNamed(client, id) {
  const { rows } = await client.query(named() + " WHERE t.q_ticket_id = $1", [id]);
  return rows[0] || null;
}

/** A ticket's thread, oldest first — the conversation, not just the question.
 *  `author_name` is the colleague who wrote it, for our side of the desk only:
 *  the portal's read drops it (service.detail). */
async function replies(client, ticketId) {
  const { rows } = await client.query(
    "SELECT r.*, u.full_name AS author_name FROM q_ticket_reply r " +
      "  LEFT JOIN person_seen u ON u.user_id = r.author_user_id " +
      " WHERE r.q_ticket_id = $1 ORDER BY r.created_at ASC",
    [ticketId],
  );
  return asRead(client, rows, ["author_label"]);
}

/** Our people on a query: whoever is in charge of its file, whoever it is given to, and whoever answered on it. */
async function peopleOn(client, ticketId) {
  const { rows } = await client.query(
    `SELECT d.owner_ops_id AS user_id FROM q_ticket t JOIN dossier_visible d ON d.dossier_id = t.dossier_id WHERE t.q_ticket_id = $1
      UNION SELECT t.assigned_to FROM q_ticket t WHERE t.q_ticket_id = $1
      UNION SELECT r.author_user_id FROM q_ticket_reply r WHERE r.q_ticket_id = $1`,
    [ticketId],
  );
  return rows.map((r) => r.user_id).filter(Boolean);
}

/** Whose file it is. */
async function clientOf(client, dossierId) {
  const { rows } = await client.query("SELECT client_id FROM dossier_visible WHERE dossier_id = $1", [dossierId]);
  return rows[0] ? rows[0].client_id : null;
}

const insertReply = (client, data) => insertOne(client, "q_ticket_reply", data);

async function setStatus(client, id, status) {
  const { rows } = await client.query(
    "UPDATE q_ticket SET status = $2 WHERE q_ticket_id = $1 RETURNING *",
    [id, status],
  );
  return rows[0] || null;
}

/** Scoped to the client's own files — the portal must never widen this. */
async function listForClient(client, clientId) {
  const { rows } = await client.query(
    "SELECT t.q_ticket_id, t.subject, t.body, t.status, t.created_at, d.ref AS dossier_ref, mi.label AS milestone_label, mi.label_en AS milestone_label_en " +
      "  FROM q_ticket t JOIN dossier_visible d ON d.dossier_id = t.dossier_id " +
      "  LEFT JOIN milestone_instance mi ON mi.milestone_instance_id = t.milestone_instance_id " +
      " WHERE d.client_id = $1 ORDER BY t.created_at DESC LIMIT 100",
    [clientId],
  );
  return rows;
}

/** Does this dossier belong to this client? The portal's only authorisation. */
async function dossierBelongsTo(client, { dossierId, clientId }) {
  const { rows } = await client.query(
    "SELECT 1 FROM dossier_visible WHERE dossier_id = $1 AND client_id = $2",
    [dossierId, clientId],
  );
  return rows.length > 0;
}

module.exports = { insert, get, getNamed, list, stageQuestions, countOn, replies, peopleOn, clientOf, insertReply, setStatus, listForClient, dossierBelongsTo };
