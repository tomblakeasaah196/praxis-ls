/**
 * The records a message could be about, looked up BY what the message says.
 *
 * The version this replaces read the first 500 files and the first 500 invoices
 * and compared them in JavaScript, so the 501st was never found; it never read
 * quotations, requests, containers or waybills at all, though the matcher
 * looked for them. Now each number found in the text is asked for by name.
 *
 * ── ONE COMPANY, ONE RECORD ─────────────────────────────────────────────────
 *
 * A company is a lead until it is won and a client afterwards, and both rows
 * stay. Everything here answers with the client once there is one, so a request
 * number and the sender's address name the same record and are not mistaken for
 * two. A merged lead answers with the row it was merged into.
 */
"use strict";

const { emailDomain } = require("@praxis/shared");
const extract = require("./binding.extract");
const senderParty = require("./sender-party");

/** A message is never about more numbers than this; a pasted price list might hold thousands. */
const MOST = 400;
/** A mail to a mailing list is not a conversation with each person on it. */
const MOST_PEOPLE = 10;

/** `extract.plain`, in SQL. */
const PLAIN = (col) => `regexp_replace(upper(COALESCE(${col}, '')), '[^A-Z0-9]', '', 'g')`;

const PARTY = "COALESCE('client:' || COALESCE(l.client_id, main.client_id)::text, 'lead:' || COALESCE(main.lead_id, l.lead_id)::text)";
const PARTY_NAME = "COALESCE(cm.name, main.company_name, l.company_name, main.contact_name, l.contact_name)";
const PARTY_JOINS = `LEFT JOIN lead main ON main.lead_id = l.merged_into_lead_id
     LEFT JOIN client_master cm ON cm.client_id = COALESCE(l.client_id, main.client_id)`;

const DOSSIERS = `
  SELECT d.dossier_id, d.ref, d.bl_mawb AS bl_awb,
         CASE WHEN d.client_id IS NOT NULL THEN 'client:' || d.client_id::text END AS party_ref,
         ARRAY(SELECT u.container_no FROM dossier_container_unit u
                WHERE u.dossier_id = d.dossier_id AND u.container_no IS NOT NULL) AS containers
    FROM dossier_visible d
   WHERE ${PLAIN("d.ref")} = ANY($1)
      OR ${PLAIN("d.bl_mawb")} = ANY($2)
      OR EXISTS (SELECT 1 FROM dossier_container_unit u
                  WHERE u.dossier_id = d.dossier_id
                    AND ${PLAIN("u.container_no")} = ANY($3))
   LIMIT 20`;

const INVOICES = `
  SELECT i.invoice_id, i.doc_number,
         CASE WHEN i.client_id IS NOT NULL THEN 'client:' || i.client_id::text END AS entity_ref, cm.name AS label
    FROM invoice i LEFT JOIN client_master cm ON cm.client_id = i.client_id
   WHERE ${PLAIN("i.doc_number")} = ANY($1)
   LIMIT 20`;

/** Quotations and requests, each answered with the company it was made for. */
const QUOTES = `
  SELECT q.doc_number,
         COALESCE('client:' || q.client_id::text, ${PARTY}) AS entity_ref,
         COALESCE((SELECT c.name FROM client_master c WHERE c.client_id = q.client_id), ${PARTY_NAME}) AS label
    FROM quotation q
    LEFT JOIN lead l ON l.lead_id = q.lead_id
     ${PARTY_JOINS}
   WHERE ${PLAIN("q.doc_number")} = ANY($1) AND (q.client_id IS NOT NULL OR q.lead_id IS NOT NULL)
  UNION
  SELECT r.public_ref, ${PARTY}, ${PARTY_NAME}
    FROM quote_request r
    JOIN lead l ON l.lead_id = r.lead_id
     ${PARTY_JOINS}
   WHERE ${PLAIN("r.public_ref")} = ANY($1)
   LIMIT 20`;

/** The leads an address belongs to: the company row's own, or one a request came from. */
const LEADS = `
  SELECT DISTINCT a.email, ${PARTY} AS entity_ref, ${PARTY_NAME} AS label
    FROM unnest($1::text[]) AS a(email)
    JOIN lead l ON lower(l.email::text) = a.email
      OR EXISTS (SELECT 1 FROM quote_request r WHERE r.lead_id = l.lead_id AND lower(r.requester_email::text) = a.email)
     ${PARTY_JOINS}
   LIMIT 20`;

/**
 * Whose addresses are ours: a mailbox connected here, or anyone on the company
 * domain of a shared one. `news@ourdomain` telling the team about a new request
 * quotes its number and is not a conversation with the client.
 */
const OURS = `
  SELECT lower(email_address::text) AS address, kind = 'SHARED' AS shared FROM email_connection`;

async function ours(client) {
  const { rows } = await client.query(OURS);
  return {
    addresses: [...new Set(rows.map((r) => r.address))],
    domains: [...new Set(rows.filter((r) => r.shared).map((r) => emailDomain.companyDomainOf(r.address)).filter(Boolean))],
  };
}

async function outsiders(client, addresses, known = null) {
  const all = [...new Set((addresses || []).map(senderParty.bareAddress).filter(Boolean))];
  if (!all.length) return [];
  const own = known || (await ours(client));
  return all.filter((a) => !own.addresses.includes(a) && !own.domains.includes(emailDomain.domainOf(a)));
}

/**
 * @param {object} message { subject, bodyText, filenames[], addresses[] }: `addresses` is who wrote
 *                         it when it arrived, who it was written to when we sent it. `own` is
 *                         what `ours` answered, for a caller reading many messages
 * @returns {Promise<object>} the `world` binding.extract reads, plus `people`, the outside addresses on it
 */
async function lookup(client, { subject, bodyText, filenames, addresses, own = null }) {
  const text = [String(subject || "").slice(0, 1000), String(bodyText || "").slice(0, 4096), ...(filenames || [])].join("\n");
  const numbers = [...new Set(extract.referencesIn(text).flat().map((r) => extract.plain(r.text)))].slice(0, MOST);
  const waybills = extract.waybillsIn(text).slice(0, MOST);
  const containers = extract.containersIn(text).slice(0, MOST);
  const people = (await outsiders(client, addresses, own)).slice(0, MOST_PEOPLE);

  const dossiers = numbers.length || waybills.length || containers.length
    ? (await client.query(DOSSIERS, [numbers, waybills, containers])).rows : [];
  const invoices = numbers.length ? (await client.query(INVOICES, [numbers])).rows : [];
  const quotes = numbers.length ? (await client.query(QUOTES, [numbers])).rows : [];

  const contacts = people.length ? (await client.query(LEADS, [people])).rows : [];
  const domains = [];
  for (const email of people) {
    for (const p of await senderParty.partiesForSender(client, email)) {
      const hit = { entity_ref: `${p.kind}:${p.id}`, label: p.label };
      if (p.matched_on === "SENDER_ADDRESS") contacts.push({ ...hit, email });
      else domains.push({ ...hit, domain: email.split("@")[1] });
    }
  }
  return { dossiers, invoices, quotes, pos: [], contacts, domains, people };
}

/**
 * The records the search box names (MAI-10): "Kribi Foods", "SQ-2026-0012", a
 * container. A client or a lead by its name brings its people's addresses too,
 * so mail from before it was linked is found; a number brings what is filed
 * under the record it belongs to.
 *
 * $1 is the name as a LIKE pattern, $2 the number without punctuation; each is
 * null when the words cannot be one.
 */
const NAMED = `
  WITH company AS (
         SELECT cm.client_id, NULL::uuid AS lead_id, 'client:' || cm.client_id::text AS ref FROM client_master cm WHERE cm.name ILIKE $1
         UNION SELECT l.client_id, l.lead_id, 'lead:' || l.lead_id::text FROM lead l WHERE l.company_name ILIKE $1 OR l.contact_name ILIKE $1
         LIMIT 50),
       numbered AS (
         SELECT 'dossier:' || d.dossier_id::text AS ref FROM dossier_visible d
          WHERE ${PLAIN("d.ref")} LIKE $2 OR ${PLAIN("d.bl_mawb")} LIKE $2
             OR EXISTS (SELECT 1 FROM dossier_container_unit u WHERE u.dossier_id = d.dossier_id AND ${PLAIN("u.container_no")} LIKE $2)
         UNION SELECT unnest(ARRAY['client:' || i.client_id::text, 'dossier:' || i.dossier_id::text]) FROM invoice i WHERE ${PLAIN("i.doc_number")} LIKE $2
         UNION SELECT unnest(ARRAY['client:' || q.client_id::text, 'lead:' || q.lead_id::text]) FROM quotation q WHERE ${PLAIN("q.doc_number")} LIKE $2
         UNION SELECT unnest(ARRAY['lead:' || r.lead_id::text, 'dossier:' || r.dossier_id::text]) FROM quote_request r WHERE ${PLAIN("r.public_ref")} LIKE $2
         LIMIT 50)
  SELECT ARRAY(SELECT ref FROM company UNION SELECT ref FROM numbered WHERE ref IS NOT NULL) AS refs,
         ARRAY(SELECT lower(a.email) FROM (
                 SELECT cm.email::text FROM client_master cm JOIN company USING (client_id)
                 UNION SELECT cc.email::text FROM client_contact cc JOIN company USING (client_id)
                 UNION SELECT l.email::text FROM lead l JOIN company ON company.lead_id = l.lead_id
               ) a(email) WHERE NULLIF(btrim(a.email), '') IS NOT NULL LIMIT 200) AS addresses`;

async function named(client, words) {
  const text = String(words || "").trim().slice(0, 120);
  const number = extract.plain(text);
  const name = text.length >= 3 ? `%${text.replace(/[\\%_]/g, "\\$&")}%` : null;
  const like = number.length >= 4 && /\d/.test(number) ? `%${number}%` : null;
  if (!name && !like) return { refs: [], addresses: [] };
  const { rows } = await client.query(NAMED, [name, like]);
  return { refs: (rows[0] && rows[0].refs) || [], addresses: (rows[0] && rows[0].addresses) || [] };
}

module.exports = { lookup, ours, outsiders, named };
