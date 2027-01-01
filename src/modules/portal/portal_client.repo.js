/**
 * Client portal (redesign, PR 1) — the SQL behind the new client screens:
 * shipments feed, what we are waiting for from the client, billing balances,
 * proof of payment and the client's own team.
 *
 * EVERY READ IS SCOPED BY `client_id` IN SQL, and the client_id always comes
 * from the portal grant (controller `clientId(req)`), never from the request.
 * A guessed id for another client's file, invoice or request returns nothing,
 * which the service reports as NOT_FOUND — the same answer a missing row gets,
 * because "that exists but is not yours" is itself a disclosure.
 *
 * Operations files are read through `dossier_visible` (0671), never the base
 * table: a DRAFT the wizard is still filling in is not a client's shipment.
 */
"use strict";
const { entityForPayment } = require("../master/account-to-pay");
const { paidSql, creditedSql, invoiceDateSql } = require("../../shared/finance/invoice-owed.sql");

const { routeFrom, routeTo } = require("../operations/_shared/file-route");

/* ── identity ───────────────────────────────────────────────────────────── */

async function clientIdentity(client, clientId) {
  const { rows } = await client.query(
    "SELECT client_id, name, legal_name, preferred_language, entity_id FROM client_master WHERE client_id = $1",
    [clientId],
  );
  return rows[0] || null;
}

/* ── shipments ──────────────────────────────────────────────────────────── */

/** A step still to come. A closed file has none, whatever it left open. */
const WAITING = "m.status <> 'DONE' AND d.status NOT IN ('COMPLETED','CANCELLED')";

/**
 * One card per file: where it is (the first client-visible stage not DONE),
 * how far along (done of total), and the delivery date it was promised for, while
 * that is still to come. The stages are the client-visible ones only
 * (`is_client_visible`), the same filter the shipment page applies, so the card
 * and the page never disagree about "4 of 9".
 */
const SHIPMENT_CARD = `
  SELECT d.dossier_id, d.ref, d.title, d.status, d.created_at, d.eta, d.ata,
         ${routeFrom("d")} AS origin, ${routeTo("d")} AS destination, d.bl_mawb, d.vessel_flight, d.incoterm,
         st.key AS service_key, st.name_en AS service_en, st.name_fr AS service_fr,
         COALESCE(p.total, 0) AS stages_total, COALESCE(p.done, 0) AS stages_done,
         p.current_label, p.current_label_en, p.current_status, p.last_done_at,
         CASE WHEN p.delivery_waits THEN d.promised_delivery_date END AS next_due
    FROM dossier_visible d
    LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE m.status = 'DONE')::int AS done,
             (array_agg(m.label ORDER BY m.stage_seq) FILTER (WHERE ${WAITING}))[1] AS current_label,
             (array_agg(m.label_en ORDER BY m.stage_seq) FILTER (WHERE ${WAITING}))[1] AS current_label_en,
             (array_agg(m.status ORDER BY m.stage_seq) FILTER (WHERE ${WAITING}))[1] AS current_status,
             bool_or(m.is_target_lock) FILTER (WHERE ${WAITING}) AS delivery_waits,
             max(m.completed_at) AS last_done_at
        FROM milestone_instance m
       WHERE m.dossier_id = d.dossier_id AND m.is_client_visible
    ) p ON true
   WHERE d.client_id = $1`;

const STATE_FILTER = {
  active: "AND d.status IN ('OPEN','IN_PROGRESS')",
  done: "AND d.status IN ('COMPLETED','CANCELLED')",
  all: "",
};

async function shipments(client, clientId, { state = "all", limit = 200 } = {}) {
  const { rows } = await client.query(
    `${SHIPMENT_CARD} ${STATE_FILTER[state] || ""} ORDER BY d.created_at DESC LIMIT $2`,
    [clientId, limit],
  );
  return rows;
}

async function shipmentCard(client, clientId, dossierId) {
  const { rows } = await client.query(`${SHIPMENT_CARD} AND d.dossier_id = $2`, [clientId, dossierId]);
  return rows[0] || null;
}

/** A stage's document `v`, only where somebody ticked "Show to the client" (15971), and
 *  while it still counts on that very file: put in the bin or refused, it is gone here. */
const SHOWN_DOCUMENT =
  `v.doc_id = mi.evidence_vault_id AND mi.document_shown_to_client AND v.dossier_id = mi.dossier_id
     AND v.trashed_at IS NULL AND v.status IN ('VERIFIED', 'PENDING')`;

/** The milestone ids the chain query does not return — a question raised about
 *  a stage is filed against its instance, so the ops team sees WHICH step —
 *  with what the client reads of the stage's document. */
async function stageIds(client, dossierId) {
  const { rows } = await client.query(
    `SELECT mi.milestone_instance_id, mi.code, mi.stage_seq,
            CASE WHEN v.doc_id IS NOT NULL
                 THEN jsonb_build_object('original_name', v.original_name, 'name_en', t.name_en, 'name_fr', t.name_fr)
            END AS document
       FROM milestone_instance mi
       LEFT JOIN document_vault v ON ${SHOWN_DOCUMENT}
       LEFT JOIN dictionary_ref t ON t.ref_id = v.doc_type_ref_id
      WHERE mi.dossier_id = $1 AND mi.is_client_visible
      ORDER BY mi.stage_seq`,
    [dossierId],
  );
  return rows;
}

/** The document of one stage of one of this client's files, if they may open it. */
async function stageDocument(client, { clientId, dossierId, stageId }) {
  const { rows } = await client.query(
    `SELECT v.doc_id, v.original_name
       FROM milestone_instance mi
       JOIN dossier_visible d ON d.dossier_id = mi.dossier_id AND d.client_id = $1
       JOIN document_vault v ON ${SHOWN_DOCUMENT}
      WHERE mi.dossier_id = $2 AND mi.milestone_instance_id = $3 AND mi.is_client_visible`,
    [clientId, dossierId, stageId],
  );
  return rows[0] || null;
}

/* ── what we are waiting for (client_request, 14150) ────────────────────── */

/**
 * The document types that satisfy a requirement code. `BL_AWB` is the one
 * requirement code (10747) that the registry (0669) spells as two types.
 */
const SATISFIED_BY = `
  CASE WHEN w.doc_type_code = 'BL_AWB' THEN ARRAY['BL','MAWB','BL_AWB']
       ELSE ARRAY[w.doc_type_code] END`;

/**
 * The registry code a request is NAMED by, for a query with the request as `r`
 * and its file's service as `st`. The registry has no `BL_AWB`, so without this
 * a client read the code on their portal, and "a question" in the email. An air
 * file waits for the air waybill, anything else for the bill of lading: the same
 * choice the upload files under (portal_client.service concreteType).
 */
const NAMED_BY = `
  CASE WHEN r.doc_type_code = 'BL_AWB' THEN CASE WHEN st.key::text ILIKE '%AIR%' THEN 'MAWB' ELSE 'BL' END
       ELSE r.doc_type_code END`;

/**
 * What the portal NEVER asks a client for (14260, owner decision D2). A
 * client's bank details are not needed to onboard them — only for a refund or
 * to match a transfer — so neither the dictionary code nor the client document
 * type is ever materialised as a request, whatever a rule or a tenant setting
 * says. A client can still send them unprompted.
 */
const NEVER_ASK_CODES = ["BANK_DETAILS"];
const NEVER_ASK_TYPES = ["BANK_RIB"];

/**
 * The papers of a file the company makes itself, as the customs declarant
 * (owner, 27/12/2026). The rule stays on the file's own checklist, for the
 * team; it is never a question to the client. Staff can still ask for one by
 * hand, on the rare file cleared by somebody else.
 */
const OURS_TO_MAKE = ["CUSTOMS_DECLARATION", "EXPORT_DECLARATION"];

/**
 * Materialise what a client owes as RULE requests:
 *
 *   · client-level — ONE list (14260, D2): the union of
 *       (a) the client's ACTIVATION document types, resolved by the
 *           compliance engine (`activationTypeIds`, so an exemption such as
 *           the ACF's `exempt_outside_country` holds), and
 *       (b) the active CLIENT requirement rules (GLOBAL, or CLIENT_TYPE
 *           matching the client's type),
 *     de-duplicated through the one link between the two registries:
 *     `party_document_type.portal_doc_code`. A request carries the client
 *     document type it satisfies (`party_document_type_id`) and, when the
 *     type has one, its dictionary code;
 *   · file-level rules (GLOBAL, or SERVICE_TYPE matching the file's service
 *     type key or territory — 10747 seeds `IMPORT` / `EXPORT`) for every
 *     file still open, keyed by dictionary code as before,
 *
 * skipping anything already satisfied: a VERIFIED client document of the type
 * (not expired), or a VERIFIED vault file of the code. Never bank details
 * (NEVER_ASK) nor what the company makes itself (OURS_TO_MAKE). The partial
 * unique indexes make this safe to run on every read.
 */
async function syncRuleRequests(client, clientId, { activationTypeIds = [] } = {}) {
  await client.query(
    `WITH cl AS (
       SELECT cm.client_id, ct.code AS client_type_code
         FROM client_master cm
         LEFT JOIN client_type ct ON ct.client_type_id = cm.client_type_id
        WHERE cm.client_id = $1
     ),
     client_rules AS (
       SELECT r.doc_type_code
         FROM document_requirement r CROSS JOIN cl
        WHERE r.is_active AND r.is_mandatory AND r.applies_to = 'CLIENT'
          AND (r.scope_kind = 'GLOBAL'
               OR (r.scope_kind = 'CLIENT_TYPE' AND r.scope_value = cl.client_type_code::text))
     ),
     client_wanted AS (
       SELECT t.document_type_id, t.portal_doc_code AS doc_type_code
         FROM party_document_type t
        WHERE t.document_type_id = ANY($2::uuid[]) AND t.is_active
       UNION
       SELECT t.document_type_id, cr.doc_type_code
         FROM client_rules cr
         LEFT JOIN party_document_type t ON t.portal_doc_code = cr.doc_type_code AND t.is_active
     ),
     wanted AS (
       SELECT w.doc_type_code, w.document_type_id, NULL::uuid AS dossier_id
         FROM client_wanted w
         LEFT JOIN party_document_type t ON t.document_type_id = w.document_type_id
        WHERE COALESCE(w.doc_type_code, '') <> ALL ($3::text[])
          AND COALESCE(t.code::text, '') <> ALL ($4::text[])
       UNION
       SELECT r.doc_type_code, NULL::uuid AS document_type_id, d.dossier_id
         FROM dossier_visible d
         JOIN service_type st ON st.service_type_id = d.service_type_id
         JOIN document_requirement r
           ON r.is_active AND r.is_mandatory AND r.applies_to = 'DOSSIER'
          AND (r.scope_kind = 'GLOBAL'
               OR (r.scope_kind = 'SERVICE_TYPE'
                   AND (st.key::text = r.scope_value
                        OR st.key::text ILIKE '%' || r.scope_value || '%'
                        OR COALESCE(st.territory, '') ILIKE '%' || r.scope_value || '%')))
        WHERE d.client_id = $1 AND d.status IN ('OPEN','IN_PROGRESS')
          AND r.doc_type_code <> ALL ($5::text[])
     )
     INSERT INTO client_request (client_id, dossier_id, source, kind, doc_type_code, party_document_type_id, status)
     SELECT $1, w.dossier_id, 'RULE', 'DOCUMENT', w.doc_type_code, w.document_type_id, 'OPEN'
       FROM wanted w
      WHERE NOT EXISTS (
        SELECT 1
          FROM document_vault v
          JOIN dictionary_ref dr ON dr.ref_id = v.doc_type_ref_id AND dr.kind = 'DOCUMENT_TYPE'
         WHERE w.doc_type_code IS NOT NULL
           AND v.status = 'VERIFIED'
           AND dr.code::text = ANY (${SATISFIED_BY})
           AND ((w.dossier_id IS NULL AND v.client_id = $1)
                OR (w.dossier_id IS NOT NULL AND v.dossier_id = w.dossier_id))
      )
        AND NOT EXISTS (
        SELECT 1
          FROM client_document cd
         WHERE w.document_type_id IS NOT NULL
           AND cd.client_id = $1 AND cd.document_type_id = w.document_type_id
           AND cd.verification_status = 'VERIFIED'
           AND (cd.expires_on IS NULL OR cd.expires_on >= (SELECT company_today()))
      )
        -- Somebody already asked for this type ("Request from client" on
        -- the 360): one question per document on the phone, not two.
        AND NOT EXISTS (
        SELECT 1
          FROM client_request o
         WHERE w.dossier_id IS NULL AND w.document_type_id IS NOT NULL
           AND o.client_id = $1 AND o.dossier_id IS NULL
           AND o.party_document_type_id = w.document_type_id
           AND o.status IN ('OPEN','SUBMITTED','REJECTED')
      )
     ON CONFLICT DO NOTHING`,
    [clientId, activationTypeIds, NEVER_ASK_CODES, NEVER_ASK_TYPES, OURS_TO_MAKE],
  );

  // A rule that staff satisfied some other way (filed the BL themselves, or
  // the RCCM straight onto the 360) is done — the client must not keep seeing
  // "needed" for a paper we hold.
  await client.query(
    `UPDATE client_request w
        SET status = 'ACCEPTED', review_note = NULL
      WHERE w.client_id = $1 AND w.source = 'RULE' AND w.status IN ('OPEN','REJECTED')
        AND (EXISTS (
          SELECT 1
            FROM document_vault v
            JOIN dictionary_ref dr ON dr.ref_id = v.doc_type_ref_id AND dr.kind = 'DOCUMENT_TYPE'
           WHERE w.doc_type_code IS NOT NULL
             AND v.status = 'VERIFIED'
             AND dr.code::text = ANY (${SATISFIED_BY})
             AND ((w.dossier_id IS NULL AND v.client_id = w.client_id)
                  OR (w.dossier_id IS NOT NULL AND v.dossier_id = w.dossier_id)))
          OR EXISTS (
          SELECT 1
            FROM client_document cd
           WHERE w.dossier_id IS NULL AND w.party_document_type_id IS NOT NULL
             AND cd.client_id = w.client_id AND cd.document_type_id = w.party_document_type_id
             AND cd.verification_status = 'VERIFIED'
             AND (cd.expires_on IS NULL OR cd.expires_on >= (SELECT company_today()))))`,
    [clientId],
  );

  // A finished shipment no longer needs its paperwork chased — and bank
  // details, or a paper we make ourselves, are never chased at all.
  await client.query(
    `UPDATE client_request w
        SET status = 'CANCELLED'
      WHERE w.client_id = $1 AND w.source = 'RULE' AND w.status IN ('OPEN','REJECTED')
        AND ((w.dossier_id IS NOT NULL
              AND NOT EXISTS (
                SELECT 1 FROM dossier_visible d
                 WHERE d.dossier_id = w.dossier_id AND d.status IN ('OPEN','IN_PROGRESS')))
          OR (w.dossier_id IS NOT NULL AND w.status = 'OPEN' AND w.doc_type_code = ANY ($4::text[]))
          OR (w.dossier_id IS NULL AND w.status = 'OPEN'
              AND (COALESCE(w.doc_type_code, '') = ANY ($2::text[])
                   OR EXISTS (SELECT 1 FROM party_document_type t
                               WHERE t.document_type_id = w.party_document_type_id
                                 AND t.code::text = ANY ($3::text[])))))`,
    [clientId, NEVER_ASK_CODES, NEVER_ASK_TYPES, OURS_TO_MAKE],
  );
}

/**
 * One request, with the client document type a CLIENT-LEVEL request files as
 * (14260): its own `party_document_type_id`, else the type its dictionary
 * code is linked to. `files_as_*` is what the reviewer's Accept writes onto the
 * 360 and which fields it asks for; NULL on a shipment request, and on a
 * client-level one with no type, which files under OTHER.
 */
const REQUEST_SELECT = `
  SELECT r.client_request_id, r.client_id, r.dossier_id, r.source, r.kind, r.doc_type_code,
         r.title, r.note, r.due_on, r.status, r.answer_text, r.answer_doc_id,
         r.answered_by_email, r.answered_at, r.review_note, r.reviewed_at, r.created_at, r.updated_at,
         r.party_document_type_id, r.client_document_id,
         d.ref AS dossier_ref,
         COALESCE(dr.name_en, pt.name) AS doc_type_en, COALESCE(dr.name_fr, pt.name) AS doc_type_fr,
         pt.document_type_id AS files_as_type_id, pt.code::text AS files_as_code, pt.name AS files_as_name,
         pt.requires_expiry AS files_as_requires_expiry,
         pt.requires_issuing_authority AS files_as_requires_authority,
         v.original_name AS answer_doc_name
    FROM client_request r
    LEFT JOIN dossier_visible d ON d.dossier_id = r.dossier_id
    LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
    LEFT JOIN dictionary_ref dr ON dr.kind = 'DOCUMENT_TYPE' AND dr.code::text = ${NAMED_BY}
    LEFT JOIN party_document_type pt
           ON r.dossier_id IS NULL
          AND (pt.document_type_id = r.party_document_type_id
               OR (r.party_document_type_id IS NULL AND pt.portal_doc_code = r.doc_type_code))
    LEFT JOIN document_vault v ON v.doc_id = r.answer_doc_id`;

/** What the client sees, most urgent first: rejected (fix it), open, in review. */
async function clientRequests(client, clientId) {
  const { rows } = await client.query(
    `${REQUEST_SELECT}
      WHERE r.client_id = $1 AND r.status <> 'CANCELLED'
      ORDER BY CASE r.status WHEN 'REJECTED' THEN 0 WHEN 'OPEN' THEN 1 WHEN 'SUBMITTED' THEN 2 ELSE 3 END,
               r.due_on NULLS LAST, r.created_at DESC
      LIMIT 300`,
    [clientId],
  );
  return rows;
}

async function clientRequest(client, clientId, requestId) {
  const { rows } = await client.query(`${REQUEST_SELECT} WHERE r.client_id = $1 AND r.client_request_id = $2`, [clientId, requestId]);
  return rows[0] || null;
}

async function insertRequest(client, row) {
  const { rows } = await client.query(
    `INSERT INTO client_request (client_id, dossier_id, source, kind, doc_type_code, title, note, due_on, status,
                                 answer_text, answer_doc_id, answered_by_email, answered_at, created_by,
                                 party_document_type_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     RETURNING client_request_id`,
    [
      row.client_id, row.dossier_id || null, row.source, row.kind, row.doc_type_code || null,
      row.title || null, row.note || null, row.due_on || null, row.status || "OPEN",
      row.answer_text || null, row.answer_doc_id || null, row.answered_by_email || null,
      row.answered_at || null, row.created_by || null, row.party_document_type_id || null,
    ],
  );
  return rows[0];
}

/* ── client document types (14260) ─────────────────────────────────────── */

/**
 * An active client document type — the registry the Client 360's "Add
 * document" uses (applies_to CLIENT or BOTH). The column on client_request is
 * plain (13791 rule), so this is the check the foreign key would have made.
 */
async function clientDocumentType(client, documentTypeId) {
  const { rows } = await client.query(
    `SELECT document_type_id, code::text AS code, name, portal_doc_code,
            requires_expiry, requires_issuing_authority
       FROM party_document_type
      WHERE document_type_id = $1 AND is_active AND applies_to IN ('CLIENT','BOTH')`,
    [documentTypeId],
  );
  return rows[0] || null;
}

/** A type by its code — OTHER, for a document with no type of its own. */
async function clientDocumentTypeByCode(client, code) {
  const { rows } = await client.query(
    `SELECT document_type_id, code::text AS code, name, portal_doc_code,
            requires_expiry, requires_issuing_authority
       FROM party_document_type WHERE code = $1 AND applies_to IN ('CLIENT','BOTH')`,
    [code],
  );
  return rows[0] || null;
}

/** The client document types this client already has an OPEN or SUBMITTED request for. */
async function openRequestTypes(client, clientId) {
  const { rows } = await client.query(
    `SELECT DISTINCT COALESCE(r.party_document_type_id, pt.document_type_id) AS document_type_id
       FROM client_request r
       LEFT JOIN party_document_type pt ON r.party_document_type_id IS NULL AND pt.portal_doc_code = r.doc_type_code
      WHERE r.client_id = $1 AND r.dossier_id IS NULL AND r.status IN ('OPEN','SUBMITTED','REJECTED')
        AND COALESCE(r.party_document_type_id, pt.document_type_id) IS NOT NULL`,
    [clientId],
  );
  return new Set(rows.map((r) => r.document_type_id));
}

/**
 * Where each client document type stands for one client, for the "Request
 * from client" picker: the newest document on file per type, and the newest
 * open request per type.
 */
async function documentsOnFile(client, clientId) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (cd.document_type_id)
            cd.document_type_id, cd.document_id, cd.expires_on, cd.verification_status, cd.scan_status
       FROM client_document cd
      WHERE cd.client_id = $1 AND cd.document_type_id IS NOT NULL
      ORDER BY cd.document_type_id, cd.updated_at DESC`,
    [clientId],
  );
  return rows;
}

async function openRequestsByType(client, clientId) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (t.document_type_id)
            t.document_type_id, r.client_request_id, r.status, r.created_at, r.due_on
       FROM client_request r
       JOIN party_document_type t
         ON t.document_type_id = r.party_document_type_id
         OR (r.party_document_type_id IS NULL AND t.portal_doc_code = r.doc_type_code)
      WHERE r.client_id = $1 AND r.dossier_id IS NULL AND r.status IN ('OPEN','SUBMITTED','REJECTED')
      ORDER BY t.document_type_id, r.created_at DESC`,
    [clientId],
  );
  return rows;
}

/** The 360 document an accepted upload was filed as, on the request. */
async function linkClientDocument(client, { requestId, documentId, documentTypeId }) {
  await client.query(
    `UPDATE client_request
        SET client_document_id = $2, party_document_type_id = COALESCE(party_document_type_id, $3)
      WHERE client_request_id = $1`,
    [requestId, documentId, documentTypeId],
  );
}

/** The client answered — a file, a sentence, or both. Clears a previous rejection. */
async function submitRequest(client, { requestId, clientId, docId = null, text = null, email }) {
  const { rows } = await client.query(
    `UPDATE client_request
        SET status = 'SUBMITTED',
            answer_doc_id = COALESCE($3, answer_doc_id),
            answer_text = COALESCE($4, answer_text),
            answered_by_email = $5, answered_at = now(), review_note = NULL
      WHERE client_request_id = $1 AND client_id = $2 AND status IN ('OPEN','REJECTED','SUBMITTED')
      RETURNING client_request_id, status`,
    [requestId, clientId, docId, text, email || null],
  );
  return rows[0] || null;
}

/* ── staff side of the same requests ────────────────────────────────────── */

async function staffRequests(client, { clientId = null, status = null, limit = 300 } = {}) {
  const { rows } = await client.query(
    `SELECT q.*, cm.name AS client_name
       FROM (${REQUEST_SELECT}
              WHERE ($1::uuid IS NULL OR r.client_id = $1)
                AND ($2::text IS NULL OR r.status = $2)
                AND r.status <> 'CANCELLED'
              ORDER BY CASE r.status WHEN 'SUBMITTED' THEN 0 WHEN 'OPEN' THEN 1 WHEN 'REJECTED' THEN 2 ELSE 3 END,
                       r.updated_at DESC
              LIMIT $3) q
       JOIN client_master cm ON cm.client_id = q.client_id`,
    [clientId, status, limit],
  );
  return rows;
}

async function requestById(client, requestId) {
  const { rows } = await client.query(`${REQUEST_SELECT} WHERE r.client_request_id = $1`, [requestId]);
  return rows[0] || null;
}

async function reviewRequest(client, { requestId, status, note, reviewedBy }) {
  const { rows } = await client.query(
    `UPDATE client_request
        SET status = $2, review_note = $3, reviewed_by = $4, reviewed_at = now()
      WHERE client_request_id = $1
      RETURNING client_request_id, client_id, status, answer_doc_id`,
    [requestId, status, note || null, reviewedBy || null],
  );
  return rows[0] || null;
}

/** Accepted → the vault copy is VERIFIED; rejected → REJECTED. */
async function setVaultReview(client, { docId, status, verifiedBy }) {
  await client.query(
    "UPDATE document_vault SET status = $2, verified_by = $3 WHERE doc_id = $1",
    [docId, status, status === "VERIFIED" ? verifiedBy || null : null],
  );
}

async function archiveVaultDoc(client, docId) {
  await client.query("UPDATE document_vault SET status = 'ARCHIVED' WHERE doc_id = $1 AND status = 'PENDING'", [docId]);
}

/** The registry row a code names, for typed filing of an upload. */
async function documentType(client, code) {
  const { rows } = await client.query(
    "SELECT ref_id, code::text AS code, name_en, name_fr FROM dictionary_ref WHERE kind = 'DOCUMENT_TYPE' AND code = $1 AND is_active",
    [code],
  );
  return rows[0] || null;
}

/** The types a client may choose when sending something unasked. */
async function documentTypes(client) {
  const { rows } = await client.query(
    `SELECT code::text AS code, name_en, name_fr
       FROM dictionary_ref WHERE kind = 'DOCUMENT_TYPE' AND is_active AND code <> 'PAYMENT_PROOF'
      ORDER BY sort_order, name_en`,
  );
  return rows;
}

/** Whether a file is this client's, for anything filed against it. */
async function ownsDossier(client, clientId, dossierId) {
  const { rows } = await client.query(
    "SELECT d.dossier_id, st.key::text AS service_key FROM dossier_visible d LEFT JOIN service_type st ON st.service_type_id = d.service_type_id WHERE d.dossier_id = $1 AND d.client_id = $2",
    [dossierId, clientId],
  );
  return rows[0] || null;
}

async function vaultDoc(client, docId) {
  const { rows } = await client.query(
    "SELECT doc_id, original_name, status, storage_path, doc_type FROM document_vault WHERE doc_id = $1",
    [docId],
  );
  return rows[0] || null;
}

/* ── billing ────────────────────────────────────────────────────────────── */

/**
 * The client's issued invoices with what is left to pay. `allocated` is what
 * the client paid, their advance included, and `credited` what a credit note
 * took off: the definition the ageing report reads (invoice-owed.sql), so the
 * two cannot disagree. `in_review` is what the client has told us they paid and
 * finance has not yet confirmed.
 */
async function billingInvoices(client, clientId) {
  const { rows } = await client.query(
    `SELECT i.invoice_id, i.doc_number, i.status, i.currency, i.total_ttc, i.payment_due_on,
            ${invoiceDateSql("i")} AS issued_on, i.dossier_id, i.entity_id, ce.legal_name AS entity_name, d.ref AS dossier_ref,
            ${paidSql("i")} AS allocated, ${creditedSql("i")} AS credited,
            COALESCE(pp.in_review, 0) AS in_review,
            COALESCE(bd.documents_count, 0) AS documents_count
       FROM invoice i
       LEFT JOIN corporate_entity ce ON ce.entity_id = i.entity_id
       LEFT JOIN dossier_visible d ON d.dossier_id = i.dossier_id
       LEFT JOIN (SELECT pa.invoice_id, SUM(pa.amount) AS in_review
                    FROM payment_proof_allocation pa
                    JOIN payment_proof p ON p.payment_proof_id = pa.payment_proof_id
                   WHERE p.status = 'SUBMITTED'
                   GROUP BY pa.invoice_id) pp
              ON pp.invoice_id = i.invoice_id
       LEFT JOIN (SELECT b.invoice_id, COUNT(*) AS documents_count
                    FROM invoice_client_bundle b
                    JOIN invoice_client_bundle_item it ON it.bundle_id = b.bundle_id
                   GROUP BY b.invoice_id) bd
              ON bd.invoice_id = i.invoice_id
      WHERE i.client_id = $1 AND i.type = 'FINAL'
        AND i.status NOT IN ('DRAFT','SUBMITTED_FOR_VALIDATION','SUBMITTED_FOR_APPROVAL')
      ORDER BY i.created_at DESC
      LIMIT 300`,
    [clientId],
  );
  return rows;
}

/** Invoices a proof may be allocated to: this client's, issued, not cancelled. */
async function payableInvoices(client, clientId, invoiceIds) {
  const { rows } = await client.query(
    `SELECT i.invoice_id, i.entity_id, i.currency, i.total_ttc
       FROM invoice i
      WHERE i.client_id = $1 AND i.invoice_id = ANY($2::uuid[]) AND i.type = 'FINAL'
        AND i.status IN ('ISSUED_LOCKED','APPROVED_LOCKED','POSTED_LOCKED')`,
    [clientId, invoiceIds],
  );
  return rows;
}

async function invoiceEntity(client, clientId, invoiceId) {
  const { rows } = await client.query(
    `SELECT i.invoice_id, i.entity_id, i.currency, i.doc_number, i.type, i.status
       FROM invoice i
      WHERE i.invoice_id = $1 AND i.client_id = $2 AND i.type = 'FINAL'
        AND i.status NOT IN ('DRAFT','SUBMITTED_FOR_VALIDATION','SUBMITTED_FOR_APPROVAL')`,
    [invoiceId, clientId],
  );
  return rows[0] || null;
}

/** The vaulted PDF of an invoice, when one has been rendered. */
async function vaultByRef(client, entityRef) {
  const { rows } = await client.query(
    "SELECT doc_id, storage_path FROM document_vault WHERE entity_ref = $1 AND status <> 'ARCHIVED' AND replaced_at IS NULL ORDER BY updated_at DESC LIMIT 1",
    [entityRef],
  );
  return rows[0] || null;
}

/* ── proof of payment (14150) ───────────────────────────────────────────── */

/** The id is chosen by the caller so the receipt file can be filed under
 *  `payment_proof:<id>` before the row exists. */
async function insertProof(client, row) {
  const { rows } = await client.query(
    `INSERT INTO payment_proof (payment_proof_id, client_id, amount, currency, method, provider, paid_on,
                                reference, note, dossier_id, doc_id, submitted_by_email)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING payment_proof_id, status, created_at`,
    [
      row.payment_proof_id, row.client_id, row.amount, row.currency, row.method, row.provider || null,
      row.paid_on, row.reference || null, row.note || null, row.dossier_id || null, row.doc_id || null,
      row.submitted_by_email || null,
    ],
  );
  return rows[0];
}

async function setProofReceipt(client, proofId, receiptId) {
  await client.query("UPDATE payment_proof SET receipt_id = $2 WHERE payment_proof_id = $1", [proofId, receiptId]);
}

/** Confirmed by recording the deposit it was for (15978). Null when it is not this client's, or was reviewed already. */
async function confirmProofWithDeposit(client, { proofId, clientId, advanceId, reviewedBy }) {
  const { rows } = await client.query(
    `UPDATE payment_proof SET status = 'CONFIRMED', advance_id = $3, reviewed_by = $4, reviewed_at = now()
      WHERE payment_proof_id = $1 AND client_id = $2 AND status = 'SUBMITTED'
      RETURNING payment_proof_id, client_id, amount, currency, doc_id`, [proofId, clientId, advanceId, reviewedBy || null]);
  return rows[0] || null;
}

/** Undo a confirmation whose receipt could not be drafted, so it can be retried. */
async function reopenProof(client, proofId) {
  await client.query(
    "UPDATE payment_proof SET status = 'SUBMITTED', reviewed_by = NULL, reviewed_at = NULL WHERE payment_proof_id = $1",
    [proofId],
  );
}

async function insertProofAllocations(client, proofId, allocations) {
  if (!allocations.length) return;
  await client.query(
    `INSERT INTO payment_proof_allocation (payment_proof_id, invoice_id, amount)
     SELECT $1, x.invoice_id, x.amount
       FROM jsonb_to_recordset($2::jsonb) AS x(invoice_id uuid, amount numeric)`,
    [proofId, JSON.stringify(allocations)],
  );
}

const PROOF_SELECT = `
  SELECT p.payment_proof_id, p.client_id, p.amount, p.currency, p.method, p.provider, p.paid_on,
         p.reference, p.note, p.dossier_id, p.doc_id, p.status, p.submitted_by_email,
         p.review_note, p.reviewed_at, p.receipt_id, p.created_at,
         d.ref AS dossier_ref,
         COALESCE(
           json_agg(json_build_object('invoice_id', a.invoice_id, 'amount', a.amount, 'doc_number', i.doc_number)
                    ORDER BY i.doc_number) FILTER (WHERE a.invoice_id IS NOT NULL),
           '[]'::json) AS allocations
    FROM payment_proof p
    LEFT JOIN payment_proof_allocation a ON a.payment_proof_id = p.payment_proof_id
    LEFT JOIN invoice i ON i.invoice_id = a.invoice_id
    LEFT JOIN dossier_visible d ON d.dossier_id = p.dossier_id`;

async function clientProofs(client, clientId) {
  const { rows } = await client.query(
    `${PROOF_SELECT} WHERE p.client_id = $1 GROUP BY p.payment_proof_id, d.ref ORDER BY p.created_at DESC LIMIT 100`,
    [clientId],
  );
  return rows;
}

async function staffProofs(client, { status = null, clientId = null, limit = 200 } = {}) {
  const { rows } = await client.query(
    `SELECT q.*, cm.name AS client_name
       FROM (${PROOF_SELECT}
              WHERE ($1::text IS NULL OR p.status = $1) AND ($2::uuid IS NULL OR p.client_id = $2)
              GROUP BY p.payment_proof_id, d.ref
              ORDER BY p.created_at DESC
              LIMIT $3) q
       JOIN client_master cm ON cm.client_id = q.client_id`,
    [status, clientId, limit],
  );
  return rows;
}

async function proofById(client, proofId) {
  const { rows } = await client.query(`${PROOF_SELECT} WHERE p.payment_proof_id = $1 GROUP BY p.payment_proof_id, d.ref`, [proofId]);
  return rows[0] || null;
}

async function reviewProof(client, { proofId, status, note, reviewedBy, receiptId = null }) {
  const { rows } = await client.query(
    `UPDATE payment_proof
        SET status = $2, review_note = $3, reviewed_by = $4, reviewed_at = now(), receipt_id = COALESCE($5, receipt_id)
      WHERE payment_proof_id = $1 AND status = 'SUBMITTED'
      RETURNING payment_proof_id, client_id, status, doc_id, receipt_id`,
    [proofId, status, note || null, reviewedBy || null, receiptId],
  );
  return rows[0] || null;
}

/* ── the client's team (portal_access, 14150) ──────────────────────────── */

async function teamGrants(client, clientId) {
  const { rows } = await client.query(
    `SELECT portal_access_id, subject_email::text AS email, access_scope, is_client_admin,
            invited_by_email::text AS invited_by_email, created_at, expires_at
       FROM portal_access
      WHERE portal = 'CLIENT' AND client_id = $1 AND is_active
      ORDER BY is_client_admin DESC, created_at`,
    [clientId],
  );
  return rows;
}

/** Any live CLIENT grant this email already holds, whichever client it is for. */
async function activeClientGrantFor(client, email) {
  const { rows } = await client.query(
    `SELECT portal_access_id, client_id FROM portal_access
      WHERE portal = 'CLIENT' AND subject_email = $1 AND is_active
        AND (expires_at IS NULL OR expires_at > now())
      ORDER BY created_at DESC LIMIT 1`,
    [email],
  );
  return rows[0] || null;
}

async function insertTeamGrant(client, { clientId, email, scope, isAdmin, invitedBy }) {
  const { rows } = await client.query(
    `INSERT INTO portal_access (portal, subject_email, client_id, access_scope, is_client_admin, invited_by_email)
     VALUES ('CLIENT', $1, $2, $3, $4, $5)
     RETURNING portal_access_id, subject_email::text AS email, access_scope, is_client_admin, created_at`,
    [email, clientId, scope, !!isAdmin, invitedBy || null],
  );
  return rows[0];
}

async function updateTeamGrant(client, { clientId, grantId, scope, isAdmin }) {
  const { rows } = await client.query(
    `UPDATE portal_access
        SET access_scope = COALESCE($3, access_scope),
            is_client_admin = COALESCE($4, is_client_admin)
      WHERE portal_access_id = $1 AND client_id = $2 AND portal = 'CLIENT' AND is_active
      RETURNING portal_access_id, subject_email::text AS email, access_scope, is_client_admin`,
    [grantId, clientId, scope || null, typeof isAdmin === "boolean" ? isAdmin : null],
  );
  return rows[0] || null;
}

async function removeTeamGrant(client, { clientId, grantId }) {
  const { rows } = await client.query(
    `UPDATE portal_access SET is_active = false
      WHERE portal_access_id = $1 AND client_id = $2 AND portal = 'CLIENT' AND is_active
      RETURNING portal_access_id, subject_email::text AS email`,
    [grantId, clientId],
  );
  return rows[0] || null;
}

async function countAdmins(client, clientId) {
  const { rows } = await client.query(
    `SELECT count(*)::int AS n FROM portal_access
      WHERE portal = 'CLIENT' AND client_id = $1 AND is_active AND is_client_admin`,
    [clientId],
  );
  return rows[0] ? rows[0].n : 0;
}

module.exports = {
  clientIdentity,
  shipments, shipmentCard, stageIds, stageDocument,
  NAMED_BY, syncRuleRequests, clientRequests, clientRequest, insertRequest, submitRequest,
  clientDocumentType, clientDocumentTypeByCode, openRequestTypes, linkClientDocument, documentsOnFile, openRequestsByType, NEVER_ASK_CODES, NEVER_ASK_TYPES,
  staffRequests, requestById, reviewRequest, setVaultReview, archiveVaultDoc,
  documentType, documentTypes, ownsDossier, vaultDoc,
  billingInvoices, payableInvoices, invoiceEntity, entityForPayment, vaultByRef,
  insertProof, insertProofAllocations, clientProofs, staffProofs, proofById, reviewProof,
  setProofReceipt, confirmProofWithDeposit, reopenProof,
  teamGrants, activeClientGrantFor, insertTeamGrant, updateTeamGrant, removeTeamGrant, countAdmins,
};
