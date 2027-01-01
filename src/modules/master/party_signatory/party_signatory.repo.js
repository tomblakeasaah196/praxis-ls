/** Who may sign for a client or a lead (16670). */
"use strict";

const { insertOne, updateOne } = require("../../../shared/db/query-helpers");
const { identityPrefix } = require("../../../shared/db/identity-schema");

const COLS = ["client_id", "lead_id", "full_name", "role", "email", "phone", "papers", "is_active", "added_by"];
const COLUMN = { client: "client_id", lead: "lead_id" };

/**
 * A company's list, the people who may still sign first. A lead that became a
 * client has its people there: they moved with it.
 */
async function listFor(client, { kind, id }) {
  const people = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT s.*, u.full_name AS added_by_name
       FROM party_signatory s LEFT JOIN ${people}person_seen u ON u.user_id = s.added_by
      WHERE s.${COLUMN[kind]} = $1
      ORDER BY s.is_active DESC, lower(s.full_name), s.created_at`,
    [id],
  );
  return rows;
}

async function get(client, id) {
  const { rows } = await client.query("SELECT * FROM party_signatory WHERE signatory_id = $1", [id]);
  return rows[0] || null;
}

const insert = (client, data) => insertOne(client, "party_signatory", data, "*", COLS);
const update = (client, id, patch) => updateOne(client, "party_signatory", "signatory_id", id, patch, "*", COLS, { touch: "updated_at" });
const remove = (client, id) => client.query("DELETE FROM party_signatory WHERE signatory_id = $1", [id]);

/** The lead became this client: its people sign for the client from now on. */
const moveToClient = (client, { leadId, clientId }) =>
  client.query("UPDATE party_signatory SET client_id = $2, lead_id = NULL, updated_at = now() WHERE lead_id = $1", [leadId, clientId]);

/**
 * The company itself: its name, its salesperson when they can still sign in, and
 * the client a lead became. The salesperson is an id to write to, never a name shown.
 */
async function company(client, { kind, id }) {
  const people = await identityPrefix(client);
  const { rows } = await client.query(
    kind === "client"
      ? `SELECT 'client' AS kind, cm.client_id AS id, COALESCE(cm.name, cm.legal_name) AS name,
                (SELECT u.user_id FROM ${people}app_user u WHERE u.user_id = cm.relationship_manager_user_id AND u.status = 'ACTIVE') AS salesperson
           FROM client_master cm
          WHERE cm.client_id = $1`
      : `SELECT CASE WHEN l.client_id IS NULL THEN 'lead' ELSE 'client' END AS kind, COALESCE(l.client_id, l.lead_id) AS id,
                COALESCE(NULLIF(l.company_name, ''), l.contact_name) AS name,
                (SELECT u.user_id FROM ${people}app_user u WHERE u.user_id = l.owner_user_id AND u.status = 'ACTIVE') AS salesperson
           FROM lead l
          WHERE l.lead_id = $1`,
    [id],
  );
  return rows[0] || null;
}

/** Whoever asked for this paper to be signed, or sent it: told when the company has no salesperson. */
async function askedBy(client, entityRef) {
  const { rows } = await client.query(
    `SELECT created_by AS user_id FROM signature_request WHERE entity_ref = $1
      UNION ALL SELECT sent_by FROM quotation WHERE 'quotation:' || quotation_id = $1 AND sent_by IS NOT NULL LIMIT 1`,
    [entityRef],
  );
  return rows[0] ? rows[0].user_id : null;
}

module.exports = { listFor, get, insert, update, remove, moveToClient, company, askedBy };
