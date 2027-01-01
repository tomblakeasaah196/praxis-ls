/**
 * Whom a client's answer to a paper is told to (SIG-25, owner, 31/12/2026):
 * whoever sent it, the officer in charge of its operations file, and the
 * client's salesperson. One lookup, for the transit order, the delivery note
 * and the quotation.
 *
 * Only the sender was told, so the officer waiting to lodge the declaration and
 * the salesperson waiting for a yes both found out by opening the paper.
 *
 * The salesperson is the client's account manager; for a prospect, whoever looks
 * after the lead, or the request the quotation answers. Only people who can still
 * sign in: a name nobody can reach is not somebody told.
 */
"use strict";

const { identityPrefix } = require("../db/identity-schema");
const { asSystem } = require("../db/viewer");

/** A paper of an operations file: its sender, the officer, and the file's client. */
const onAFile = (table) => `
  SELECT unnest(ARRAY[t.sent_by, d.owner_ops_id, cm.relationship_manager_user_id]) AS user_id
    FROM ${table} t
    LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id
    LEFT JOIN client_master cm ON cm.client_id = d.client_id
   WHERE t.${table}_id = $1`;

const OF_A_FILE = new Set(["transit_order", "delivery_note"]);

const PEOPLE = new Map(Object.entries({
  transit_order: onAFile("transit_order"),
  delivery_note: onAFile("delivery_note"),
  quotation: `
  SELECT unnest(ARRAY[t.sent_by, d.owner_ops_id,
                      CASE WHEN t.client_id IS NULL THEN COALESCE(l.owner_user_id, q.owner_user_id) ELSE cm.relationship_manager_user_id END]) AS user_id
    FROM quotation t
    LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id
    LEFT JOIN client_master cm ON cm.client_id = t.client_id
    LEFT JOIN lead l ON l.lead_id = t.lead_id
    LEFT JOIN quote_request q ON q.quote_request_id = t.quote_request_id
   WHERE t.quotation_id = $1`,
}));

/**
 * The people on a paper, each once. `requestId` is the ask to sign that was
 * answered, when there is one: whoever made it is waiting for it too. `except`
 * is whoever just closed it themselves.
 */
async function peopleOn(client, { prefix, id, requestId = null, except = null }) {
  const paper = PEOPLE.get(prefix);
  if (!paper || !id) return [];
  // Read as the system: the officer and the salesperson may be of the other company.
  return asSystem(client, async () => {
    const people = await identityPrefix(client);
    const { rows } = await client.query(
      `SELECT DISTINCT u.user_id
         FROM (${paper}
               UNION ALL SELECT r.created_by FROM signature_request r WHERE r.request_id = $2) w
         JOIN ${people}app_user u ON u.user_id = w.user_id AND u.status = 'ACTIVE'
        WHERE u.user_id IS DISTINCT FROM $3::uuid
        ORDER BY 1`,
      [id, requestId, except],
    );
    return rows.map((r) => r.user_id);
  });
}

/**
 * Who works from a paper that was opened again to be changed (TRO-20): whoever
 * asked for its approval this time, whoever sent it to the client (`sentBy`:
 * opening it clears that, and the link they sent is dead), and the officer in
 * charge of its file. Each once, and only who can still sign in.
 */
async function workingFrom(client, { entityRef, sentBy = null, except = null }) {
  const [prefix, id] = String(entityRef).split(":");
  const officer = OF_A_FILE.has(prefix)
    ? `UNION ALL SELECT d.owner_ops_id FROM ${prefix} t JOIN dossier_visible d ON d.dossier_id = t.dossier_id WHERE t.${prefix}_id = $4::uuid`
    : "";
  return asSystem(client, async () => {
    const people = await identityPrefix(client);
    const { rows } = await client.query(
      `SELECT DISTINCT u.user_id
         FROM ((SELECT requested_by FROM approval_task WHERE entity_ref = $1 AND requested_by IS NOT NULL ORDER BY created_at DESC LIMIT 1)
               UNION ALL SELECT $2::uuid
               ${officer}) w(user_id)
         JOIN ${people}app_user u ON u.user_id = w.user_id AND u.status = 'ACTIVE'
        WHERE u.user_id IS DISTINCT FROM $3::uuid
        ORDER BY 1`,
      [entityRef, sentBy, except, ...(officer ? [id] : [])],
    );
    return rows.map((r) => r.user_id);
  });
}

module.exports = { peopleOn, workingFrom };
