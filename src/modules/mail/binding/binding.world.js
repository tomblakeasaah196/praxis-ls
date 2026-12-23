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

async function outsiders(client, addresses) {
  const { emailDomain } = require("@praxis/shared");
  const all = [...new Set((addresses || []).map(senderParty.bareAddress).filter(Boolean))];
  if (!all.length) return [];
  const { rows } = await client.query(OURS);
  const mine = new Set(rows.map((r) => r.address));
  const domains = new Set(rows.filter((r) => r.shared).map((r) => emailDomain.companyDomainOf(r.address)).filter(Boolean));
  return all.filter((a) => !mine.has(a) && !domains.has(emailDomain.domainOf(a)));
}

/**
 * @param {object} message { subject, bodyText, filenames[], addresses[] }: `addresses` is who wrote
 *                         it when it arrived, who it was written to when we sent it
 * @returns {Promise<object>} the `world` binding.extract reads, plus `people`, the outside addresses on it
 */
async function lookup(client, { subject, bodyText, filenames, addresses }) {
  const text = [String(subject || "").slice(0, 1000), String(bodyText || "").slice(0, 4096), ...(filenames || [])].join("\n");
  const numbers = [...new Set(extract.referencesIn(text).flat().map((r) => extract.plain(r.text)))].slice(0, MOST);
  const waybills = extract.waybillsIn(text).slice(0, MOST);
  const containers = extract.containersIn(text).slice(0, MOST);
  const people = (await outsiders(client, addresses)).slice(0, MOST_PEOPLE);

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

module.exports = { lookup, outsiders };
