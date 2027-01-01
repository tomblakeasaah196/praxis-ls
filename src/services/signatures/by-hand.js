/**
 * A signature given by hand, on a printed copy, is worth what one of ours saw:
 * they looked at the scan and confirmed it. So whoever reads that signature, on
 * the paper's page, on the printed paper and on its certificate, reads who did
 * and when. Without it the page said "Online" of a copy nobody signed online.
 *
 * `reconciled_by` is null for a copy matched by its code with nobody there.
 */
"use strict";

const { identityPrefix } = require("../../shared/db/identity-schema");

const BY_HAND = "WET";
const isByHand = (sig) => Boolean(sig) && sig.assurance_level === BY_HAND;

/** `signature_id` → `{ by, at }`, for those of these signatures that were given by hand. */
async function confirmations(client, signatures) {
  const ids = (signatures || []).filter(isByHand).map((s) => s.signature_id);
  if (!ids.length) return new Map();
  const people = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT s.signature_id, j.reconciled_at AS at, u.full_name AS by
       FROM document_signature s
       JOIN signature_print_job j ON j.print_job_id::text = s.content_payload ->> 'print_job_id' AND j.reconciled_at IS NOT NULL
       LEFT JOIN ${people}person_seen u ON u.user_id = j.reconciled_by
      WHERE s.signature_id = ANY ($1::uuid[])`,
    [ids],
  );
  return new Map(rows.map((r) => [r.signature_id, { by: r.by || null, at: r.at }]));
}

/** "By hand. Confirmed by Ada Test", and when, where the day is not printed beside it. */
function wordsOf(seen, language, when = null) {
  const fr = String(language || "").toLowerCase().startsWith("fr");
  const how = fr ? "À la main" : "By hand";
  if (!seen || !seen.by) return how;
  return `${how}. ${fr ? "Confirmé par" : "Confirmed by"} ${[seen.by, when].filter(Boolean).join(", ")}`;
}

module.exports = { isByHand, confirmations, wordsOf };
