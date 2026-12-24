/**
 * Which client or supplier an email's sender belongs to (Configure review
 * 09/12/2026, tracker DOC-04).
 *
 * Used twice: to file each mail attachment under its party in the Library, and
 * to suggest a binding for the conversation (binding.service). One answer for
 * both, so the Library and the suggestion strip cannot disagree.
 *
 * ── THE RULE ────────────────────────────────────────────────────────────────
 *
 *   1. An EXACT address wins: a client or supplier contact's, or the party
 *      record's own email.
 *   2. Otherwise the sender's COMPANY domain: the domain of any active contact
 *      or party email, or of the party's website. Never a public webmail domain
 *      (`@praxis/shared` emailDomain): two strangers on gmail.com are not
 *      colleagues, and filing every Gmail sender's invoice under the one client
 *      who happens to use Gmail is how a document lands on the wrong party.
 *   3. Exactly one party must answer. Two clients on one domain, or a domain
 *      that is both a client's and a supplier's, is no answer: an attachment
 *      filed under the wrong party is worse than one filed under none.
 *   4. A party still being OPENED answers like an active one. It is not active
 *      until its registration is approved, and that is when it writes most:
 *      sending its papers, asking for its first price. On 23/12/2026 all three
 *      real clients of the first tenant were in that state, 238 conversations
 *      with one of them, and none was found. Closed, suspended, blocked and
 *      archived parties still do not answer.
 *
 * The previous match read the first 200 clients' emails and filtered them in
 * JavaScript, so a tenant's 201st client was never found; it ignored suppliers
 * and contacts, and treated gmail.com as a company. Every comparison now runs
 * in SQL over the whole table.
 */
"use strict";

const { emailDomain } = require("@praxis/shared");

/** `https://www.Acme.cm/about` → `acme.cm`, as SQL over a website column. */
const websiteDomain = (col) =>
  `lower(regexp_replace(regexp_replace(COALESCE(${col}, ''), '^[a-z]+://', '', 'i'), '^www\\.|[/:?#].*$', '', 'gi'))`;

/** `ada@Acme.cm` → `acme.cm`, as SQL over an email column. */
const emailDomainSql = (col) => `lower(split_part(${col}::text, '@', 2))`;

const OPEN_CLIENT = "(cm.is_active OR cm.registration_status IN ('DRAFT', 'PENDING_REVIEW'))";
const OPEN_SUPPLIER = "(sm.is_active OR sm.avl_status IN ('PROSPECT', 'PENDING_KYC'))";

const MATCH_SQL = `
  WITH hits AS (
    SELECT 'client'::text AS kind, cc.client_id AS id, 1 AS rank
      FROM client_contact cc
     WHERE cc.is_active AND lower(cc.email::text) = $1
    UNION ALL
    SELECT 'client', cm.client_id, 1 FROM client_master cm WHERE lower(cm.email::text) = $1
    UNION ALL
    SELECT 'supplier', sc.supplier_id, 1
      FROM supplier_contact sc
     WHERE sc.is_active AND lower(sc.email::text) = $1
    UNION ALL
    SELECT 'supplier', sm.supplier_id, 1 FROM supplier_master sm WHERE lower(sm.email::text) = $1
    UNION ALL
    SELECT 'client', cc.client_id, 2
      FROM client_contact cc
     WHERE $2::text IS NOT NULL AND cc.is_active AND ${emailDomainSql("cc.email")} = $2
    UNION ALL
    SELECT 'client', cm.client_id, 2
      FROM client_master cm
     WHERE $2::text IS NOT NULL AND (${emailDomainSql("cm.email")} = $2 OR ${websiteDomain("cm.website")} = $2)
    UNION ALL
    SELECT 'supplier', sc.supplier_id, 2
      FROM supplier_contact sc
     WHERE $2::text IS NOT NULL AND sc.is_active AND ${emailDomainSql("sc.email")} = $2
    UNION ALL
    SELECT 'supplier', sm.supplier_id, 2
      FROM supplier_master sm
     WHERE $2::text IS NOT NULL AND (${emailDomainSql("sm.email")} = $2 OR ${websiteDomain("sm.website")} = $2)
  )
  SELECT h.kind, h.id, min(h.rank) AS rank,
         CASE h.kind WHEN 'client' THEN (SELECT cm.name FROM client_master cm WHERE cm.client_id = h.id)
                     ELSE (SELECT sm.name FROM supplier_master sm WHERE sm.supplier_id = h.id) END AS label
    FROM hits h
   WHERE CASE h.kind WHEN 'client' THEN EXISTS (SELECT 1 FROM client_master cm WHERE cm.client_id = h.id AND ${OPEN_CLIENT})
                     ELSE EXISTS (SELECT 1 FROM supplier_master sm WHERE sm.supplier_id = h.id AND ${OPEN_SUPPLIER}) END
   GROUP BY h.kind, h.id
   ORDER BY min(h.rank)
   LIMIT 6`;

/**
 * Pick the one party the rows name, or null. Exact-address hits outrank
 * domain hits; within the winning rank exactly one party must remain.
 * Pure, so the rule is tested without a database.
 */
function pick(rows) {
  const top = strongest(rows);
  return top.length === 1 ? top[0] : null;
}

/** Every party left at the best rank: one is the answer, several are a question. */
function strongest(rows) {
  if (!rows || !rows.length) return [];
  const best = Math.min(...rows.map((r) => Number(r.rank)));
  return rows
    .filter((r) => Number(r.rank) === best)
    .map((r) => ({ kind: r.kind, id: r.id, label: r.label || null, matched_on: best === 1 ? "SENDER_ADDRESS" : "SENDER_DOMAIN" }));
}

/**
 * The party a sender belongs to, or null.
 *
 * @param {import("pg").ClientBase} client the schema the parties live in
 * @param {string} address the sender's address (bare, or "Name <a@b>")
 * @returns {Promise<{kind:"client"|"supplier", id:string, label:string|null, matched_on:string}|null>}
 */
async function partyForSender(client, address) {
  const found = await partiesForSender(client, address);
  return found.length === 1 ? found[0] : null;
}

/** The same rule, with every party it could be when there is more than one. */
async function partiesForSender(client, address) {
  const bare = bareAddress(address);
  if (!bare) return [];
  const domain = emailDomain.companyDomainOf(bare);
  const { rows } = await client.query(MATCH_SQL, [bare, domain]);
  return strongest(rows);
}

/** `"Ada" <Ada@Acme.cm>` → `ada@acme.cm`; null when there is no address. */
function bareAddress(address) {
  const s = String(address || "").trim();
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(s);
  const bare = (m ? m[1] : s).trim().toLowerCase();
  return emailDomain.domainOf(bare) ? bare : null;
}

module.exports = { partyForSender, partiesForSender, pick, bareAddress, MATCH_SQL };
