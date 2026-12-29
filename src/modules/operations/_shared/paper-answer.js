/**
 * The client's answer to a paper they were asked to sign online: their No, and
 * whom it is told to. The same for the transit order and the delivery note.
 *
 * The answer itself is the signature engine's (Vault, MOD-64). This reads it,
 * and never records it a second time.
 */
"use strict";

/**
 * The client's No, as a join on the paper's own table: it stands until the
 * paper is opened to be corrected, sent again, or somebody is asked again.
 * `alias` is the paper's in the query around it, `n` the refusal's; `since` is
 * what the paper counts from while it has not been sent. `waits` is when it
 * still waits for them.
 */
const refusalJoin = ({ prefix, alias, since = `${alias}.issued_at`, waits = `${alias}.status = 'ISSUED'` }) => `
    LEFT JOIN LATERAL (
      SELECT p.decline_reason AS reason, p.full_name AS name, p.settled_at AS at
        FROM signature_request r
        JOIN signature_party p ON p.request_id = r.request_id AND p.status = 'DECLINED' AND p.party_kind = 'COUNTERPARTY'
       WHERE (${waits}) AND r.entity_ref = '${prefix}:' || ${alias}.${prefix}_id
         AND p.settled_at > COALESCE(${alias}.sent_at, ${since})
         AND NOT EXISTS (SELECT 1 FROM signature_request later
                          WHERE later.entity_ref = r.entity_ref AND later.created_at > p.settled_at)
       ORDER BY p.settled_at DESC
       LIMIT 1
    ) n ON true`;
const REFUSAL_COLUMN = `CASE WHEN n.at IS NULL THEN NULL
              ELSE jsonb_build_object('reason', n.reason, 'name', n.name, 'at', n.at) END AS client_refusal`;

/** Whom to tell of the client's answer: whoever asked them to sign, and whoever sent the paper. */
const askedBy = async (client, { prefix, id, requestId }) =>
  (await client.query(
    `SELECT r.created_by AS user_id FROM signature_request r WHERE r.request_id = $1
      UNION
     SELECT t.sent_by FROM ${prefix} t WHERE t.${prefix}_id = $2 AND t.sent_by IS NOT NULL`,
    [requestId, id],
  )).rows.map((r) => r.user_id);

/** Has this refusal been told already? An event may be handed over twice. */
const refusalTold = async (client, { entityRef, eventKey, requestId }) =>
  Boolean((await client.query(
    "SELECT 1 FROM event_seen WHERE event_type_key = $1 AND entity_ref = $2 AND payload->>'signature_request_id' = $3 LIMIT 1",
    [eventKey, entityRef, requestId],
  )).rows[0]);

/** The client's answer, to each of `people`. Their open page reads itself again. */
async function tell(client, { people, entityRef, url, requestId, ...said }) {
  const { notify } = require("../../notification/notification.service");
  for (const userId of people) {
    await notify(client, {
      userId, ...said, entityRef, url,
      dedupeKey: `${said.eventTypeKey}:${requestId}:${userId}`,
      ctx: { env: client && client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live" },
    });
  }
  return { told: people.length };
}

module.exports = { refusalJoin, REFUSAL_COLUMN, askedBy, refusalTold, tell };
