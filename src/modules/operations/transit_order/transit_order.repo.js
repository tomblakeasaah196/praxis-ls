/** Transit-order repository (MOD-30). All SQL lives here. */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");

const insertTO = (client, data) => insertOne(client, "transit_order", data);
const getTO = (client, id) => getById(client, "transit_order", "transit_order_id", id);
/** The row, held until the transaction ends: two people never act on the same state of it. */
const lockTO = async (client, id) =>
  (await client.query("SELECT * FROM transit_order WHERE transit_order_id = $1 FOR UPDATE", [id])).rows[0] || null;
const insertLine = (client, data) => insertOne(client, "transit_order_line", data);
const listLines = async (client, id) =>
  (await client.query(
    "SELECT * FROM transit_order_line WHERE transit_order_id = $1 ORDER BY line_no NULLS LAST, transit_order_line_id",
    [id],
  )).rows;
const deleteLines = (client, id) =>
  client.query("DELETE FROM transit_order_line WHERE transit_order_id = $1", [id]);

/**
 * The row plus the facts a reader needs to make sense of it, resolved in ONE
 * query rather than by the caller fetching a dossier and a client separately.
 *
 * `dossier_ref` and `client_name` are the two things the legacy screen showed
 * read-only from the file (get_file.php) and every consumer of this row wants.
 * They are JOINed, never stored — a client renaming themselves must not leave a
 * stale name on an order, and the frozen copy for a locked document is
 * `shipment_details_snapshot`, which is a different mechanism with a different
 * purpose (0661).
 */
/**
 * `dossier_visible`, not `dossier` (0671). This decorates a LIST as well as a
 * single row, so it enumerates: a transit order attached to a half-finished
 * wizard draft must not pull that draft's placeholder `DRAFT-…` reference into
 * an operator's list. On a real file the view and the base table are the same
 * row, so nothing is lost.
 */
const COLUMNS = `t.*,
         t.ot_number AS ref,
         d.ref       AS dossier_ref,
         COALESCE(d.status IN ('COMPLETED', 'CANCELLED'), false) AS file_closed,
         c.name      AS client_name,
         e.legal_name AS entity_name,
         g.name_fr   AS customs_regime_name_fr,
         g.name_en   AS customs_regime_name_en,
         s.full_name AS sent_by_name,
         u.full_name AS unlocked_by_name,
         CASE WHEN n.at IS NULL THEN NULL
              ELSE jsonb_build_object('reason', n.reason, 'name', n.name, 'at', n.at) END AS client_refusal`;
/**
 * The client's No, on an order they were asked to sign online: it stands until
 * the order is opened to be corrected, sent again, or somebody is asked again.
 */
const REFUSAL = `
    LEFT JOIN LATERAL (
      SELECT p.decline_reason AS reason, p.full_name AS name, p.settled_at AS at
        FROM signature_request r
        JOIN signature_party p ON p.request_id = r.request_id AND p.status = 'DECLINED' AND p.party_kind = 'COUNTERPARTY'
       WHERE t.status = 'ISSUED' AND r.entity_ref = 'transit_order:' || t.transit_order_id
         AND p.settled_at > COALESCE(t.sent_at, t.issued_at)
         AND NOT EXISTS (SELECT 1 FROM signature_request later
                          WHERE later.entity_ref = r.entity_ref AND later.created_at > p.settled_at)
       ORDER BY p.settled_at DESC
       LIMIT 1
    ) n ON true`;
const FROM = `
    FROM transit_order t
    LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id
    LEFT JOIN client_master   c ON c.client_id  = d.client_id
    LEFT JOIN corporate_entity e ON e.entity_id = t.entity_id
    LEFT JOIN dictionary_ref  g ON g.kind = 'CUSTOMS_REGIME' AND g.code = t.customs_regime
    LEFT JOIN app_user        s ON s.user_id    = t.sent_by
    LEFT JOIN app_user        u ON u.user_id    = t.unlocked_by${REFUSAL}`;

async function getFull(client, id) {
  const { rows } = await client.query(`SELECT ${COLUMNS} ${FROM} WHERE t.transit_order_id = $1`, [id]);
  return rows[0] || null;
}

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return getTO(client, id);
  return updateOne(client, "transit_order", "transit_order_id", id, fields, "*", null);
}

/**
 * One page of the list, newest first, with how many match in all: past the
 * fiftieth order a bare list ends without saying so.
 *
 * `q` searches what anyone quotes on the phone: the order's number, the file,
 * the client and the declaration.
 */
async function listPaged(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = ["1=1"];
  const add = (v) => { params.push(v); return `$${params.length}`; };

  if (q.dossier_id) wh.push(`t.dossier_id = ${add(q.dossier_id)}`);
  if (q.entity_id) wh.push(`t.entity_id = ${add(q.entity_id)}`);
  if (q.status) {
    const list = String(q.status).split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
    if (list.length) wh.push(`t.status = ANY(${add(list)})`);
  }
  if (q.customs_regime) wh.push(`t.customs_regime = ${add(q.customs_regime)}`);
  if (q.q) {
    const p = add(`%${String(q.q).trim()}%`);
    wh.push(`(t.ot_number ILIKE ${p} OR d.ref ILIKE ${p} OR c.name ILIKE ${p} OR t.declaration_ref ILIKE ${p})`);
  }

  const { rows } = await client.query(
    `SELECT ${COLUMNS}, ${TOTAL_COL} ${FROM} WHERE ${wh.join(" AND ")} ORDER BY t.created_at DESC LIMIT $1 OFFSET $2`,
    params,
  );
  return splitTotal(rows);
}

/** Whom to tell of the client's answer: whoever asked them to sign, and whoever sent the order. */
const askedBy = async (client, { id, requestId }) =>
  (await client.query(
    `SELECT r.created_by AS user_id FROM signature_request r WHERE r.request_id = $1
      UNION
     SELECT t.sent_by FROM transit_order t WHERE t.transit_order_id = $2 AND t.sent_by IS NOT NULL`,
    [requestId, id],
  )).rows.map((r) => r.user_id);

/** Has this refusal been told already? An event may be handed over twice. */
const refusalTold = async (client, { entityRef, eventKey, requestId }) =>
  Boolean((await client.query(
    "SELECT 1 FROM event_log WHERE event_type_key = $1 AND entity_ref = $2 AND payload->>'signature_request_id' = $3 LIMIT 1",
    [eventKey, entityRef, requestId],
  )).rows[0]);

/**
 * Counts per status for the KPI row, computed in the database.
 *
 * The screen previously derived its tiles by filtering the loaded page in
 * JavaScript, which counts one page and calls it the total — it reads "3
 * import" on a tenant with four hundred. One grouped query is both correct and
 * cheaper than the page it was guessing from.
 */
async function statusCounts(client, q = {}) {
  const params = [];
  const wh = ["1=1"];
  if (q.entity_id) { params.push(q.entity_id); wh.push(`entity_id = $${params.length}`); }
  const { rows } = await client.query(
    `SELECT status, COUNT(*)::int AS n FROM transit_order WHERE ${wh.join(" AND ")} GROUP BY status`,
    params,
  );
  const out = { DRAFT: 0, ISSUED: 0, SIGNED: 0, LODGED: 0, CANCELLED: 0, TOTAL: 0 };
  for (const r of rows) { out[r.status] = r.n; out.TOTAL += r.n; }
  return out;
}

/** The order a file has: one, unless it was cancelled. `except` is the order being moved to that file. */
async function liveForDossier(client, dossierId, { except = null } = {}) {
  const { rows } = await client.query(
    `SELECT transit_order_id, ot_number, status, approval_state FROM transit_order
      WHERE dossier_id = $1 AND status <> 'CANCELLED' AND transit_order_id IS DISTINCT FROM $2::uuid
      ORDER BY created_at DESC LIMIT 1`,
    [dossierId, except],
  );
  return rows[0] || null;
}

/**
 * Held while an order is put on it, so two people cannot each give the file one.
 * Through the view, whose row lock is the file's own: a draft file has no order.
 */
const holdDossier = (client, dossierId) =>
  client.query("SELECT 1 FROM dossier_visible WHERE dossier_id = $1 FOR NO KEY UPDATE", [dossierId]);

/**
 * The dossier facts an order needs at create time (entity fallback, default
 * regime, the reference quoted back when the file has its order already).
 *
 * `dossier_visible` here too, and that is a RULE rather than a precaution: a
 * DRAFT is half-finished wizard state that has not got a real reference yet
 * (0671 constrains it to `DRAFT-…`), and a customs authorisation must not be
 * raised against one. Reading through the view makes `create` answer "file not
 * found" for a draft, which is the correct refusal and needs no extra check.
 */
async function dossierBrief(client, dossierId) {
  const { rows } = await client.query(
    `SELECT d.dossier_id, d.ref, d.status, d.entity_id, d.client_id, d.customs_regime, d.details_json,
            c.name AS client_name
       FROM dossier_visible d
       LEFT JOIN client_master c ON c.client_id = d.client_id
      WHERE d.dossier_id = $1`,
    [dossierId],
  );
  return rows[0] || null;
}

/**
 * The dossier, plus its entity's money defaults, for prefilling a new order.
 *
 * ONE query with a join rather than two round trips: the form calls this the
 * moment a file is picked, while the operator is looking at the dialog, so it
 * sits directly in an interaction and not in a background load.
 *
 * Named columns, not `SELECT d.*` — this feeds a document body, and a
 * `SELECT *` would silently start offering whatever column the dossier gains
 * next as prefill for a customs declaration.
 *
 * `dossier_visible`, not `dossier`, for the reason `dossierBrief` gives in the
 * delivery-note repo: a file that is still a draft has a placeholder reference,
 * and a customs document must not be raised from one.
 */
function dossierForPrefill(client, dossierId) {
  return client
    .query(
      `SELECT d.dossier_id, d.entity_id, d.customs_regime, d.incoterm,
              d.commodity, d.commodity_desc, d.gross_weight, d.weight_unit,
              d.package_count, d.volume_cbm, d.marks_numbers, d.place_delivery,
              e.default_currency, st.territory AS service_territory
         FROM dossier_visible d
         LEFT JOIN corporate_entity e ON e.entity_id = d.entity_id
         LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
        WHERE d.dossier_id = $1`,
      [dossierId],
    )
    .then((r) => r.rows[0] || null);
}

module.exports = {
  dossierForPrefill,
  insertTO, getTO, lockTO, getFull, update, listPaged, statusCounts,
  insertLine, listLines, deleteLines, liveForDossier, holdDossier, dossierBrief, askedBy, refusalTold,
};
