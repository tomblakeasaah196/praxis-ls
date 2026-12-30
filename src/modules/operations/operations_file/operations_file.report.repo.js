"use strict";
/** What the report of an operations file prints (OPS-3), beside its milestones and its shipment. */

const read = (client, sql, params) => client.query(sql, params).then((r) => r.rows);

/** The file as the head of its report names it. From the table and not `dossier_visible`, whose columns stopped before a file kept its closing (15758). */
const head = async (client, dossierId) => (await read(client,
  "SELECT d.dossier_id, d.ref, d.title, d.status, d.created_at, d.closed_at, d.closing_reason, d.promised_delivery_date, d.entity_id, d.client_id, " +
    "       c.name AS client_name, c.preferred_language, s.name_fr AS service_fr, s.name_en AS service_en, u.full_name AS in_charge " +
    "  FROM dossier d " +
    "  LEFT JOIN client_master c ON c.client_id = d.client_id " +
    "  LEFT JOIN service_type s ON s.service_type_id = d.service_type_id " +
    "  LEFT JOIN person_seen u ON u.user_id = d.owner_ops_id " +
    " WHERE d.dossier_id = $1 AND d.status <> 'DRAFT'", [dossierId]))[0] || null;

/** The logged queries of the file, the oldest first, each with everything said on it. */
async function queries(client, dossierId) {
  const asked = await read(client,
    "SELECT t.q_ticket_id, t.subject, t.body, t.created_at, t.raised_by, mi.label AS stage_fr, mi.label_en AS stage_en, mi.is_client_visible AS stage_shown " +
      "  FROM q_ticket t LEFT JOIN milestone_instance mi ON mi.milestone_instance_id = t.milestone_instance_id " +
      " WHERE t.dossier_id = $1 ORDER BY t.created_at", [dossierId]);
  if (!asked.length) return [];
  const said = await read(client,
    "SELECT r.q_ticket_id, r.body, r.created_at, r.is_from_client, r.is_internal, r.author_label, u.full_name AS author_name " +
      "  FROM q_ticket_reply r LEFT JOIN person_seen u ON u.user_id = r.author_user_id " +
      " WHERE r.q_ticket_id = ANY($1::uuid[]) ORDER BY r.created_at", [asked.map((t) => t.q_ticket_id)]);
  return asked.map((t) => ({ ...t, replies: said.filter((r) => r.q_ticket_id === t.q_ticket_id) }));
}

/**
 * What was written about the file on the client's portal, by them and by us, the
 * oldest first. `whole` is false for somebody who works the file and does not
 * hold the Client Inbox: they read what names a milestone, as Client Queries does.
 */
async function messages(client, { dossierId, clientId, whole }) {
  const rows = await read(client,
    "SELECT m.message_id, m.direction, m.body, m.created_at, m.location_lat, m.location_lng, m.location_label, " +
      "       u.full_name AS author_name, COALESCE(p.full_name, m.author_email::text) AS client_author, " +
      "       COALESCE(mi.label, o.label) AS stage_fr, COALESCE(mi.label_en, o.label_en) AS stage_en, mi.is_client_visible AS stage_shown " +
      "  FROM client_message m " +
      "  LEFT JOIN person_seen u ON u.user_id = m.author_user_id " +
      "  LEFT JOIN portal_user p ON p.portal_user_id = m.portal_user_id " +
      "  LEFT JOIN milestone_instance mi ON mi.milestone_instance_id = m.milestone_instance_id " +
      "  LEFT JOIN milestone_taken_off o ON o.milestone_instance_id = m.milestone_instance_id " +
      " WHERE m.dossier_id = $1 AND m.client_id = $2 AND ($3::boolean OR m.milestone_instance_id IS NOT NULL) " +
      " ORDER BY m.created_at", [dossierId, clientId, whole]);
  if (!rows.length) return [];
  const files = await read(client,
    "SELECT message_id, kind, file_name, duration_ms FROM client_message_attachment WHERE message_id = ANY($1::uuid[]) ORDER BY position",
    [rows.map((m) => m.message_id)]);
  return rows.map((m) => ({ ...m, files: files.filter((f) => f.message_id === m.message_id) }));
}

module.exports = { head, queries, messages };
