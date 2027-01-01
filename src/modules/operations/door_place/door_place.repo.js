"use strict";

/** Every place this client's goods were collected at or delivered to, the latest used first, by name. */
async function usedBy(client, clientId, limit = 200) {
  const { rows } = await client.query(
    `SELECT name, max(at) AS last_used_at, bool_or(kept) AS kept
       FROM (
         SELECT place_receipt AS name, updated_at AS at, false AS kept FROM dossier_visible WHERE client_id = $1
         UNION ALL
         SELECT place_delivery, updated_at, false FROM dossier_visible WHERE client_id = $1
         UNION ALL
         SELECT collection_location, created_at, false FROM quote_request WHERE client_id = $1
         UNION ALL
         SELECT delivery_location, created_at, false FROM quote_request WHERE client_id = $1
         UNION ALL
         SELECT name, updated_at, true FROM client_place WHERE client_id = $1
       ) used
      WHERE btrim(coalesce(name, '')) <> ''
      GROUP BY name
      ORDER BY max(at) DESC
      LIMIT $2`,
    [clientId, limit],
  );
  return rows;
}

/** What is kept of a client's places, the newest first. Two rows for one place follow a merge of two clients. */
async function kept(client, clientId) {
  const { rows } = await client.query(
    `SELECT client_place_id, place_key, name, contact_name, contact_phone, gate_note, updated_at
       FROM client_place WHERE client_id = $1 ORDER BY updated_at DESC`,
    [clientId],
  );
  return rows;
}

async function keep(client, { clientId, key, name, contact, userId }) {
  const values = [contact.contact_name, contact.contact_phone, contact.gate_note, userId];
  const { rows } = await client.query(
    `UPDATE client_place SET contact_name = $3, contact_phone = $4, gate_note = $5, updated_by = $6, updated_at = now()
      WHERE client_id = $1 AND place_key = $2 RETURNING client_place_id`,
    [clientId, key, ...values],
  );
  if (rows[0]) return rows[0];
  const added = await client.query(
    `INSERT INTO client_place (client_id, place_key, name, contact_name, contact_phone, gate_note, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING client_place_id`,
    [clientId, key, name, ...values],
  );
  return added.rows[0];
}

/** The place is one of this client's, with nothing said about it yet. */
async function remember(client, { clientId, key, name, userId }) {
  await client.query(
    `INSERT INTO client_place (client_id, place_key, name, updated_by)
     SELECT $1, $2, $3, $4 WHERE NOT EXISTS (SELECT 1 FROM client_place WHERE client_id = $1 AND place_key = $2)`,
    [clientId, key, name, userId],
  );
}

async function file(client, dossierId, { lock = false } = {}) {
  const { rows } = await client.query(
    `SELECT dossier_id, client_id, status, place_contacts FROM dossier WHERE dossier_id = $1${lock ? " FOR UPDATE" : ""}`,
    [dossierId],
  );
  return rows[0] || null;
}

async function writeContacts(client, dossierId, contacts) {
  await client.query("UPDATE dossier SET place_contacts = $2::jsonb, updated_at = now() WHERE dossier_id = $1", [
    dossierId, JSON.stringify(contacts),
  ]);
}

async function clientName(client, clientId) {
  const { rows } = await client.query("SELECT name FROM client_master WHERE client_id = $1", [clientId]);
  return rows[0] ? rows[0].name : null;
}

module.exports = { usedBy, kept, keep, remember, file, writeContacts, clientName };
