/** What the handlers of a bill's payment request read from its event. */
"use strict";

const PREFIX = "supplier_invoice:";

/** The bill an event is about, and whether a payment request ever asked for it, refused ones included. Null when there is none. */
async function billOf(client, event) {
  const ref = typeof event.entity_ref === "string" ? event.entity_ref : "";
  if (!ref.startsWith(PREFIX)) return null;
  const { rows } = await client.query(
    `SELECT si.supplier_invoice_id, si.status, si.reversal_reason, COALESCE(si.doc_number, si.supplier_ref) AS number,
            EXISTS (SELECT 1 FROM cash_request c WHERE c.source_kind = 'SUPPLIER_INVOICE' AND c.source_id = si.supplier_invoice_id) AS ever_asked
       FROM supplier_invoice si WHERE si.supplier_invoice_id = $1`,
    [ref.slice(PREFIX.length)],
  );
  return rows[0] || null;
}

/** Whoever did it: the dispatcher hands over the event without its author. */
async function actorOf(client, event) {
  const { rows } = await client.query("SELECT actor_user_id FROM event_log WHERE event_id = $1", [event.event_id]);
  return { user_id: rows[0] ? rows[0].actor_user_id : null };
}

module.exports = { billOf, actorOf };
