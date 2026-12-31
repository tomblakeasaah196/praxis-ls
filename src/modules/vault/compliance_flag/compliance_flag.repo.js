/** Compliance-checker repository (MOD-65). The rule scans + flag persistence.
 *  Each scan returns [{ entity_ref, message }] of offenders. All SQL is here. */
"use strict";
const { insertOne, page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
// One sentence for the flag and the notification, shared with the inline hook so
// a user never sees two differently-worded versions of the same warning.
const { proofMessage } = require("../../master/financial_dictionary/financial_dictionary.rules");
const { costNeedsPaperSql, paperOnSheetSql } = require("../../../shared/finance/cost-entry-sql");
const { moneyText } = require("../../../shared/text/figures");
const { PAID_STATUSES } = require("../../costing/cash_request/cash_request.rules");

async function signatureWetUnreconciled(client) {
  const wet = require("../signature_wet/signature_wet.service");
  return wet.unreconciledOffenders(client);
}

const SCANS = {
  "cost_entry.missing_proof": async (client) => {
    const { rows } = await client.query(
      `SELECT ce.cost_entry_id, ce.amount FROM cost_entry ce WHERE ce.amount > 0 AND ${costNeedsPaperSql("ce")}`,
    );
    return rows.map((r) => ({ entity_ref: "cost_entry:" + r.cost_entry_id, message: `A cost of ${moneyText(r.amount)} has no supporting document.` }));
  },
  // Only a bill on a purchase order (owner, 25/12/2026): with no order, no goods are waited for.
  "procurement.unmatched": async (client) => {
    const { rows } = await client.query(
      `SELECT si.supplier_invoice_id FROM supplier_invoice si
        WHERE si.status = 'POSTED_LOCKED' AND si.po_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM goods_received_note g WHERE g.po_id = si.po_id AND g.three_way_matched)`,
    );
    return rows.map((r) => ({ entity_ref: "supplier_invoice:" + r.supplier_invoice_id, message: "Posted supplier invoice without a matched GRN" }));
  },
  "regie.aged_unjustified": async (client) => {
    const { rows } = await client.query("SELECT regie_advance_id, doc_number, amount, currency FROM regie_advance WHERE state = 'AGED_UNJUSTIFIED'");
    return rows.map((r) => ({ entity_ref: "regie_advance:" + r.regie_advance_id, message: `Cash advance ${r.doc_number} of ${moneyText(r.amount, r.currency)} is past its deadline and not accounted for.` }));
  },
  "disbursement.tax_violation": async (client) => {
    const { rows } = await client.query(
      "SELECT jl.line_id, je.entry_no FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id WHERE jl.is_disbursement = true AND jl.tax_code_id IS NOT NULL",
    );
    return rows.map((r) => ({ entity_ref: "journal_line:" + r.line_id, message: `Journal entry ${r.entry_no} puts VAT on a disbursement.` }));
  },

  "signature.wet_unreconciled": signatureWetUnreconciled,

  /* ── Dictionary-driven proof obligations (MOD-05 §Q4) ─────────────────────
   * The batch counterpart of the inline raise in
   * services/compliance/proof-obligation.service. Both exist, and they are not
   * redundant: the inline hook catches the document as it is written (when the
   * receipt can still be fetched), and this sweep catches everything that
   * predates the hook, was imported, or was written by a path that does not go
   * through the service yet. Same rule keys, so a re-scan reconciles rather
   * than duplicating.
   *
   * On a payment request, the line's own tick decides, and only once money has
   * left: there is no receipt before a payment (owner, 31/12/2026).
   *
   * On a cost, `receipt_requirement = 'ALWAYS_REQUIRED' OR requires_justification`
   * mirrors rules.proofObligation exactly — CONDITIONALLY_REQUIRED is
   * deliberately not an obligation, because "it depends" cannot be decided from
   * the catalogue row and a flag raised on a maybe is noise. */
  "dictionary.proof_missing.cash_request": async (client) => {
    const { rows } = await client.query(
      `SELECT crl.cash_request_line_id, crl.budget_amount, cr.requested_by, cr.currency,
              di.dictionary_item_id, di.code, COALESCE(di.label_fr, crl.label) AS label_fr, COALESCE(di.label_en, crl.label) AS label_en,
              di.receipt_requirement, di.requires_justification, di.proof_source
         FROM cash_request_line crl
         JOIN cash_request cr   ON cr.cash_request_id = crl.cash_request_id
         LEFT JOIN dictionary_item di ON di.dictionary_item_id = crl.dictionary_item_id
        WHERE crl.justification_required AND crl.proof_vault_id IS NULL AND NOT ${paperOnSheetSql("crl.costing_line_id")}
          AND cr.status = ANY($1::text[])`,
      [PAID_STATUSES],
    );
    return rows.map((r) => ({
      entity_ref: "cash_request_line:" + r.cash_request_line_id,
      message: proofMessage(r, { amount: r.budget_amount, currency: r.currency }),
      dictionary_item_id: r.dictionary_item_id,
      subject_user_id: r.requested_by || null,
    }));
  },
  "dictionary.proof_missing.cost_entry": async (client) => {
    const { rows } = await client.query(
      `SELECT ce.cost_entry_id, ce.amount,
              di.dictionary_item_id, di.code, di.label_fr, di.label_en, di.receipt_requirement, di.requires_justification, di.proof_source
         FROM cost_entry ce
         JOIN dictionary_item di ON di.dictionary_item_id = ce.dictionary_item_id
        WHERE ${costNeedsPaperSql("ce")}
          AND (di.receipt_requirement = 'ALWAYS_REQUIRED' OR di.requires_justification = true)`,
    );
    return rows.map((r) => ({
      entity_ref: "cost_entry:" + r.cost_entry_id,
      message: proofMessage(r, { amount: r.amount }),
      dictionary_item_id: r.dictionary_item_id,
      subject_user_id: null, // cost_entry names no requester; the dossier owner is MOD-47's to resolve
    }));
  },
};

// Dispatched by an explicit switch on LITERAL keys — never by indexing SCANS
// with a caller-supplied value. `SCANS[ruleKey]` (even guarded) reads as a
// dynamic method call to CodeQL (js/unvalidated-dynamic-method-call), and the
// rule key is caller-influenced (service.run accepts a `rules` subset), so the
// dispatch must be static. Unknown keys are the same no-op empty result.
const scan = (client, ruleKey) => {
  switch (ruleKey) {
    case "cost_entry.missing_proof": return SCANS["cost_entry.missing_proof"](client);
    case "procurement.unmatched": return SCANS["procurement.unmatched"](client);
    case "regie.aged_unjustified": return SCANS["regie.aged_unjustified"](client);
    case "disbursement.tax_violation": return SCANS["disbursement.tax_violation"](client);
    case "signature.wet_unreconciled": return SCANS["signature.wet_unreconciled"](client);
    case "dictionary.proof_missing.cash_request": return SCANS["dictionary.proof_missing.cash_request"](client);
    case "dictionary.proof_missing.cost_entry": return SCANS["dictionary.proof_missing.cost_entry"](client);
    default: return Promise.resolve([]);
  }
};

const insertFlag = (client, data) => insertOne(client, "compliance_flag", data);
/** Every client or supplier still on the books, for the full recheck. */
async function partyIds(client, kind) {
  const sql = kind === "client"
    ? "SELECT client_id::text AS id FROM client_master WHERE registration_status IS DISTINCT FROM 'ARCHIVED' ORDER BY client_id"
    : "SELECT supplier_id::text AS id FROM supplier_master WHERE registration_status IS DISTINCT FROM 'ARCHIVED' ORDER BY supplier_id";
  const { rows } = await client.query(sql);
  return rows.map((r) => r.id);
}

/**
 * Close the open flags of a client or supplier that is archived or no longer
 * exists. The full recheck syncs only the parties still on the books, so
 * nothing else ever closed them: an archived client's missing papers stayed on
 * Compliance Flags for good, and a deleted one's under its raw reference
 * ("client:45666b96-…"), with nothing to open. Found filming Control,
 * 16/12/2026. Returns how many closed.
 */
async function closeGoneParties(client) {
  const { rowCount } = await client.query(
    `UPDATE compliance_flag f SET resolved_at = now()
      WHERE f.resolved_at IS NULL
        AND ((f.entity_ref LIKE 'client:%' AND NOT EXISTS (
               SELECT 1 FROM client_master c WHERE 'client:' || c.client_id = f.entity_ref
                  AND c.registration_status IS DISTINCT FROM 'ARCHIVED'))
          OR (f.entity_ref LIKE 'supplier:%' AND NOT EXISTS (
               SELECT 1 FROM supplier_master s WHERE 'supplier:' || s.supplier_id = f.entity_ref
                  AND s.registration_status IS DISTINCT FROM 'ARCHIVED')))`,
  );
  return rowCount || 0;
}

async function clearOpenByRule(client, ruleKey) {
  await client.query("DELETE FROM compliance_flag WHERE rule_key = $1 AND resolved_at IS NULL", [ruleKey]);
}
function flagFilters(params, { severity = null, includeResolved = false } = {}) {
  const wh = [];
  if (!includeResolved) wh.push("resolved_at IS NULL");
  if (severity) { params.push(severity); wh.push("severity = $" + params.length); }
  return wh.length ? "WHERE " + wh.join(" AND ") : "";
}

// Legacy/service consumers still receive every matching flag as an array.
async function listFlags(client, filters = {}) {
  const params = [];
  const where = flagFilters(params, filters);
  const { rows } = await client.query(
    "SELECT * FROM compliance_flag " + where + " ORDER BY severity DESC, created_at DESC, flag_id DESC",
    params,
  );
  return rows;
}

// The Vault UI opts into this page explicitly; keeping it separate preserves
// the existing unbounded list contract used by AI/service consumers.
async function listFlagsPaged(client, filters = {}) {
  const { limit, offset } = page(filters);
  const params = [limit, offset];
  const where = flagFilters(params, filters);
  const { rows } = await client.query(
    `SELECT *, ${TOTAL_COL} FROM compliance_flag ${where} ` +
      "ORDER BY severity DESC, created_at DESC, flag_id DESC LIMIT $1 OFFSET $2",
    params,
  );
  return splitTotal(rows);
}
async function resolveFlag(client, id) {
  const { rows } = await client.query("UPDATE compliance_flag SET resolved_at = now() WHERE flag_id = $1 AND resolved_at IS NULL RETURNING *", [id]);
  return rows[0] || null;
}

/* ── The board: open flags grouped by the record they are about ─────────────
 * One card per record (a client, a supplier, an invoice), worst first. Paged by
 * CARD, so a client with nine gaps is one entry on a page, not nine. */

const RANK_SQL =
  "CASE severity WHEN 'HARD_BLOCK' THEN 6 WHEN 'RED' THEN 5 WHEN 'SOFT_BLOCK_RECOMMENDATION' THEN 4 " +
  "WHEN 'ESCALATED' THEN 3 WHEN 'WARN' THEN 2 ELSE 1 END";

function boardWhere(params, { severity = null, ruleKeys = null, hideRuleKeys = null, q = null } = {}) {
  const wh = ["f.resolved_at IS NULL"];
  if (severity) { params.push(severity); wh.push("f.severity = $" + params.length); }
  if (ruleKeys) { params.push(ruleKeys); wh.push("f.rule_key = ANY($" + params.length + "::text[])"); }
  // Staff flags name an employee and their papers: hidden from a reader who
  // cannot open Employees, server-side, so the counts agree with the cards.
  if (hideRuleKeys && hideRuleKeys.length) { params.push(hideRuleKeys); wh.push("NOT (f.rule_key = ANY($" + params.length + "::text[]))"); }
  if (q) {
    params.push("%" + String(q).replace(/[\\%_]/g, (m) => "\\" + m) + "%");
    const n = "$" + params.length;
    wh.push(
      `(f.message ILIKE ${n}
        OR f.entity_ref IN (SELECT 'client:' || client_id FROM client_master WHERE name ILIKE ${n} OR legal_name ILIKE ${n})
        OR f.entity_ref IN (SELECT 'supplier:' || supplier_id FROM supplier_master WHERE name ILIKE ${n} OR legal_name ILIKE ${n})
        OR f.entity_ref IN (SELECT 'employee:' || employee_id FROM employee WHERE full_name ILIKE ${n} OR staff_no ILIKE ${n}))`,
    );
  }
  return "WHERE " + wh.join(" AND ");
}

/** One page of records with open flags: [{ entity_ref, worst_rank, flag_count }], total. */
async function boardGroups(client, { limit = 20, offset = 0, ...filters } = {}) {
  const params = [limit, offset];
  const where = boardWhere(params, filters);
  const { rows } = await client.query(
    `SELECT f.entity_ref, max(${RANK_SQL}) AS worst_rank, min(f.created_at) AS oldest,
            count(*)::int AS flag_count, count(*) OVER ()::int AS total_groups
       FROM compliance_flag f ${where}
      GROUP BY f.entity_ref
      ORDER BY worst_rank DESC, oldest ASC, f.entity_ref
      LIMIT $1 OFFSET $2`,
    params,
  );
  return { rows, total: rows.length ? rows[0].total_groups : 0 };
}

/** Open flags on these records, filtered as the board is. */
async function boardFlags(client, entityRefs, filters = {}) {
  if (!entityRefs.length) return [];
  const params = [entityRefs];
  const where = boardWhere(params, filters);
  const { rows } = await client.query(
    `SELECT f.flag_id, f.rule_key, f.entity_ref, f.severity, f.message, f.document_type_id, f.created_at, f.source,
            (SELECT json_build_object('label_en', di.label_en, 'label_fr', di.label_fr)
               FROM dictionary_item di WHERE di.dictionary_item_id = f.dictionary_item_id) AS charge
       FROM compliance_flag f ${where} AND f.entity_ref = ANY($1::text[])
      ORDER BY ${RANK_SQL.replace(/severity/g, "f.severity")} DESC, f.created_at ASC`,
    params,
  );
  return rows;
}

/** Open flag counts by rule, for the area filter's numbers. */
async function openCountsByRule(client) {
  const { rows } = await client.query(
    "SELECT rule_key, count(*)::int AS n, count(DISTINCT entity_ref)::int AS records FROM compliance_flag WHERE resolved_at IS NULL GROUP BY rule_key",
  );
  return rows;
}

/** Every party document type, for names and for what an upload asks. */
async function documentTypes(client) {
  const { rows } = await client.query(
    `SELECT document_type_id, code::text AS code, name, applies_to, requires_expiry, requires_issuing_authority,
            required_for_activation, is_active
       FROM party_document_type`,
  );
  return rows;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Who each record is, in words: { [entity_ref]: { kind, name, sub, url, party_id } }.
 * One query per kind of record. A ref this does not know keeps its reference
 * as its name rather than disappearing.
 */
async function describeRefs(client, entityRefs) {
  const byKind = {};
  for (const ref of entityRefs) {
    const i = String(ref).indexOf(":");
    if (i < 0) continue;
    const kind = ref.slice(0, i);
    const id = ref.slice(i + 1);
    if (!UUID.test(id)) continue;
    (byKind[kind] = byKind[kind] || []).push(id);
  }
  const out = {};
  const put = (kind, id, v) => { out[kind + ":" + id] = { kind, ...v }; };
  const q = async (kind, sql) => {
    if (!byKind[kind]) return [];
    const { rows } = await client.query(sql, [byKind[kind]]);
    return rows;
  };
  for (const r of await q("client", "SELECT client_id::text AS id, name, legal_name, ref FROM client_master WHERE client_id = ANY($1::uuid[])")) {
    put("client", r.id, { name: r.name || r.legal_name || r.ref, sub: r.ref || null, party_id: r.id, url: `/master/clients?focus=${r.id}` });
  }
  for (const r of await q("supplier", "SELECT supplier_id::text AS id, name, legal_name, ref FROM supplier_master WHERE supplier_id = ANY($1::uuid[])")) {
    put("supplier", r.id, { name: r.name || r.legal_name || r.ref, sub: r.ref || null, party_id: r.id, url: `/master/suppliers?focus=${r.id}` });
  }
  // An employee's papers (15280): the card opens the Documents tab, where HR
  // asks for the paper, accepts it or sends it back.
  for (const r of await q("employee", "SELECT employee_id::text AS id, full_name, staff_no, job_title FROM employee WHERE employee_id = ANY($1::uuid[])")) {
    put("employee", r.id, { name: r.full_name || r.staff_no || "Employee", sub: [r.staff_no, r.job_title].filter(Boolean).join(", ") || null, url: `/hr/employees?focus=${r.id}&tab=Documents` });
  }
  for (const r of await q("cost_entry",
    `SELECT ce.cost_entry_id::text AS id, d.dossier_id::text AS dossier_id, d.ref, c.name AS client_name
       FROM cost_entry ce LEFT JOIN dossier_visible d ON d.dossier_id = ce.dossier_id
       LEFT JOIN client_master c ON c.client_id = d.client_id
      WHERE ce.cost_entry_id = ANY($1::uuid[])`)) {
    put("cost_entry", r.id, { name: r.ref ? `Cost on ${r.ref}` : "Cost entry", sub: r.client_name || null, url: r.dossier_id ? `/operations/files/${r.dossier_id}` : "/costing/cost-tracking" });
  }
  for (const r of await q("supplier_invoice",
    `SELECT si.supplier_invoice_id::text AS id, COALESCE(si.doc_number, si.supplier_ref) AS ref, s.name AS supplier_name
       FROM supplier_invoice si LEFT JOIN supplier_master s ON s.supplier_id = si.supplier_id
      WHERE si.supplier_invoice_id = ANY($1::uuid[])`)) {
    put("supplier_invoice", r.id, { name: r.ref ? `Supplier invoice ${r.ref}` : "Supplier invoice", sub: r.supplier_name || null, url: `/payments/payables?focus=${r.id}` });
  }
  for (const r of await q("regie_advance", "SELECT regie_advance_id::text AS id, doc_number FROM regie_advance WHERE regie_advance_id = ANY($1::uuid[])")) {
    put("regie_advance", r.id, { name: r.doc_number ? `Advance ${r.doc_number}` : "Régie advance", sub: null, url: `/payments/advances?focus=${r.id}` });
  }
  for (const r of await q("journal_line",
    `SELECT jl.line_id::text AS id, je.entry_id::text AS entry_id, je.entry_no
       FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id
      WHERE jl.line_id = ANY($1::uuid[])`)) {
    put("journal_line", r.id, { name: `Journal entry ${r.entry_no}`, sub: null, url: `/accounting/journals?focus=${r.entry_id}` });
  }
  for (const r of await q("cash_request_line",
    `SELECT crl.cash_request_line_id::text AS id, cr.cash_request_id::text AS cash_request_id, cr.doc_number
       FROM cash_request_line crl JOIN cash_request cr ON cr.cash_request_id = crl.cash_request_id
      WHERE crl.cash_request_line_id = ANY($1::uuid[])`)) {
    put("cash_request_line", r.id, { name: r.doc_number ? `Cash request ${r.doc_number}` : "Cash request", sub: null, url: `/payments/requests/${r.cash_request_id}` });
  }
  for (const r of await q("signature_print_job", "SELECT print_job_id::text AS id, doc_type, entity_ref FROM signature_print_job WHERE print_job_id = ANY($1::uuid[])")) {
    const { kind, which } = await require("../signature_wet/signature_wet.service").printedRecord(client, r);
    put("signature_print_job", r.id, { name: `Paper signature, ${kind}`, sub: which || null, url: "/library/documents" });
  }
  return out;
}

/* ── Waivers ─────────────────────────────────────────────────────────────── */

async function flagById(client, id) {
  const { rows } = await client.query("SELECT * FROM compliance_flag WHERE flag_id = $1", [id]);
  return rows[0] || null;
}

/** Record a waiver, or return the live one already covering the same thing. */
async function insertWaiver(client, { entityRef, ruleKey, documentTypeId = null, reason, waivedBy = null }) {
  const { rows } = await client.query(
    `INSERT INTO compliance_waiver (entity_ref, rule_key, document_type_id, reason, waived_by)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT DO NOTHING
     RETURNING *`,
    [entityRef, ruleKey, documentTypeId, reason, waivedBy],
  );
  if (rows[0]) return rows[0];
  const { rows: live } = await client.query(
    `SELECT * FROM compliance_waiver
      WHERE entity_ref = $1 AND rule_key = $2 AND revoked_at IS NULL
        AND document_type_id IS NOT DISTINCT FROM $3`,
    [entityRef, ruleKey, documentTypeId],
  );
  return live[0] || null;
}

/** Close every open flag a waiver covers. */
async function resolveCovered(client, { entityRef, ruleKey, documentTypeId = null }) {
  const { rows } = await client.query(
    `UPDATE compliance_flag SET resolved_at = now()
      WHERE entity_ref = $1 AND rule_key = $2 AND resolved_at IS NULL
        AND ($3::uuid IS NULL OR document_type_id = $3 OR document_type_id IS NULL)
      RETURNING flag_id`,
    [entityRef, ruleKey, documentTypeId],
  );
  return rows.length;
}

async function listWaivers(client, { limit = 50, offset = 0, hideStaff = false } = {}) {
  const { rows } = await client.query(
    `SELECT w.waiver_id, w.entity_ref, w.rule_key, w.document_type_id, w.reason, w.waived_at,
            t.name AS document_name, u.full_name AS waived_by_name, ${TOTAL_COL}
       FROM compliance_waiver w
       LEFT JOIN party_document_type t ON t.document_type_id = w.document_type_id
       LEFT JOIN person_seen u ON u.user_id = w.waived_by
      WHERE w.revoked_at IS NULL${hideStaff ? " AND w.rule_key NOT LIKE 'staff.%'" : ""}
      ORDER BY w.waived_at DESC
      LIMIT $1 OFFSET $2`,
    [limit, offset],
  );
  return splitTotal(rows);
}

async function revokeWaiver(client, { id, revokedBy = null }) {
  const { rows } = await client.query(
    "UPDATE compliance_waiver SET revoked_at = now(), revoked_by = $2 WHERE waiver_id = $1 AND revoked_at IS NULL RETURNING *",
    [id, revokedBy],
  );
  return rows[0] || null;
}

/** Live waivers on records, for the batch checker's skip. */
async function liveWaiversByRule(client, ruleKey) {
  const { rows } = await client.query(
    "SELECT entity_ref, rule_key, document_type_id FROM compliance_waiver WHERE rule_key = $1 AND revoked_at IS NULL",
    [ruleKey],
  );
  return rows;
}

module.exports = {
  partyIds,
  scan, insertFlag, clearOpenByRule, closeGoneParties, listFlags, listFlagsPaged, resolveFlag,
  boardGroups, boardFlags, openCountsByRule, documentTypes, describeRefs,
  flagById, insertWaiver, resolveCovered, listWaivers, revokeWaiver, liveWaiversByRule,
};
