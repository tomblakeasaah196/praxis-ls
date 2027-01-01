/**
 * The language somebody outside is written to in: a client, a supplier, a
 * candidate (decision D13, 31/12/2026: "Nothing chosen means English, never
 * French").
 *
 *   1. their own: what they chose in the portal, else what their contact says
 *   2. their company's, as its file says
 *   3. English
 *
 * The company's own language is not in the list. An English client was invited
 * to the portal in French because the forwarder works in French (01/01/2027).
 * What the company allows its papers (paper-language.js) or its website
 * (site_switches) comes before all of this, and is asked by whoever writes.
 * A paper somebody signs has its own rule over this one: signature_request.language.js.
 */
"use strict";

const { known } = require("./language");

/** The first of these that is one of the two languages, else English. */
const outsideLanguage = (...held) => held.map(known).find(Boolean) || "en";

const COLUMNS = `
  (SELECT s.language FROM portal_notify_setting s
    WHERE lower(s.subject_email::text) = w.email AND s.language IS NOT NULL
    ORDER BY (s.client_id = $2) DESC NULLS LAST, s.updated_at DESC LIMIT 1) AS chosen,
  (SELECT k.language FROM client_contact k
    WHERE lower(k.email::text) = w.email AND k.language IS NOT NULL AND k.is_active IS NOT FALSE
    ORDER BY (k.client_id = $2) DESC NULLS LAST, k.is_primary DESC LIMIT 1) AS contact,
  COALESCE(
    (SELECT c.preferred_language FROM client_master c WHERE c.client_id = $2),
    (SELECT c.preferred_language FROM portal_access a JOIN client_master c ON c.client_id = a.client_id
      WHERE lower(a.subject_email::text) = w.email AND a.is_active AND c.preferred_language IS NOT NULL
      ORDER BY a.created_at DESC LIMIT 1),
    (SELECT c.preferred_language FROM client_contact k JOIN client_master c ON c.client_id = k.client_id
      WHERE lower(k.email::text) = w.email AND k.is_active IS NOT FALSE AND c.preferred_language IS NOT NULL
      ORDER BY k.is_primary DESC LIMIT 1)
  ) AS company`;

/**
 * What is held for these people at a client, one language each.
 * `clientId` may be unknown: the client is then the one whose portal they open, or whose contact they are.
 * @returns {Promise<(email?: string|null) => "en"|"fr"|null>} null where nothing is held
 */
async function heldFor(client, { emails = [], clientId = null }) {
  const asked = [...new Set(["", ...emails].map((e) => String(e || "").trim().toLowerCase()))];
  const { rows } = await client.query(`SELECT w.email, ${COLUMNS} FROM unnest($1::text[]) AS w(email)`, [asked, clientId]);
  const said = new Map(rows.map((r) => [r.email, [r.chosen, r.contact, r.company].map(known).find(Boolean) || null]));
  return (email) => said.get(String(email || "").trim().toLowerCase()) ?? said.get("") ?? null;
}

/** One person's, or null where nothing is held. */
const heldForOne = async (client, { email = null, clientId = null }) => (await heldFor(client, { emails: [email], clientId }))(email);

module.exports = { outsideLanguage, heldFor, heldForOne };
