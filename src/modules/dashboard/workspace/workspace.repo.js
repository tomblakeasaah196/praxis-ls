"use strict";
/**
 * My Workspace reads. Focused panel endpoints let database failures reach the
 * owning panel instead of being turned into a false empty state.
 */

const { IN_APPROVALS: newVersion } = require("../../costing/costing/costing.version.repo");
const unnumbered = require("../../../shared/records/unnumbered-paper");
const { reread } = require("../../../shared/notifications/plain-line");
const { askedJoins, costedFor } = require("../../../shared/records/costed-for");
const { REQUESTER_JOIN } = require("../../workflow/approval-facts");

/** Awaiting Me lists every approval waiting on the person (owner, 10/12/2026),
 *  not the newest fifty. The bound only protects the page from a runaway. */
const AWAITING_MAX = 2000;

const queryRows = async (client, sql, params) => {
  const { rows } = await client.query(sql, params);
  return rows;
};

/**
 * The decoration the approvals queue reads (workflow.repo.listApprovals), so a
 * row on Today names what is waiting with the same words as the queue does: the
 * workflow, and for a leave request the person and the kind of leave. Without it
 * Today printed "Invoice 3fa85f64", a type and the first eight characters of a
 * UUID, which names nothing a person could recognise.
 */
const APPROVAL_SELECT = `
  SELECT at.*,
         COALESCE(w.name, at.decision_label) AS workflow_name,
         (at.workflow_id IS NULL) AS decided_on_record,
         rq.actor_user_id AS raised_by,
         COALESCE(pcr.summary, ${newVersion.subject}) AS subject,
         COALESCE(pcr.summary_fr, ${newVersion.subject_fr}) AS subject_fr,
         COALESCE(at.open_url, CASE pcr.party_kind
           WHEN 'client' THEN '/master/clients?focus=' || pcr.party_id::text
           WHEN 'supplier' THEN '/master/suppliers?focus=' || pcr.party_id::text
           WHEN 'corporate_entity' THEN '/master/corporate-entities/' || pcr.party_id::text
           WHEN 'treasury_account' THEN '/master/treasury-accounts/' || pcr.party_id::text
         END) AS open_url,
         lr.kind       AS leave_kind,
         lr.starts_on  AS leave_starts,
         lr.ends_on    AS leave_ends,
         e.full_name   AS leave_employee
    FROM approval_task at
    LEFT JOIN workflow      w  ON w.workflow_id = at.workflow_id
    LEFT JOIN party_change_request pcr ON at.entity_ref = 'party_change:' || pcr.change_request_id::text
    ${newVersion.join}
    LEFT JOIN leave_request lr ON at.entity_ref = 'leave_allowance:' || lr.leave_request_id::text
    LEFT JOIN staff_seen      e  ON e.employee_id = lr.employee_id
    ${REQUESTER_JOIN}`;

/**
 * Approvals awaiting THIS user.
 *
 * Mirrors the eligibility the approval decision route enforces:
 *   - a task assigned to a role the caller does not hold is not theirs;
 *   - a task assigned directly to another user is not theirs, and one
 *     assigned directly to the caller is, whatever their grants (WF-01);
 *   - a task for a module they cannot approve is not theirs;
 *   - NULL assignment or module means "open to anyone";
 *   - the CEO sees everything, consistent with the RBAC bypass.
 */
const approvals = (c, { userId = null, roleIds = [], moduleKeys = [], grants = [], isCeo = false } = {}) => {
  if (isCeo) {
    return queryRows(c, `${APPROVAL_SELECT} WHERE at.status='PENDING' ORDER BY at.created_at DESC LIMIT ${AWAITING_MAX}`);
  }
  return queryRows(
    c,
    `${APPROVAL_SELECT}
      WHERE at.status='PENDING'
        AND (
          -- A step the chain gave to this person by name (a line manager,
          -- WF-01) is theirs whatever their roles and grants: the chain chose
          -- them, and nobody else can answer it.
          at.assigned_user_id = $2
          OR (at.assigned_user_id IS NULL
              AND (at.assigned_role_id IS NULL OR at.assigned_role_id = ANY($1::uuid[]))
              AND (at.module_key IS NULL
                   -- A master-data change is decided by the role its chain
                   -- names (D1): the role filter above already holds.
                   OR (at.workflow_id IS NOT NULL AND at.assigned_role_id = ANY($1::uuid[])
                       AND at.module_key = ANY(ARRAY['MOD-01','MOD-03','MOD-04','MOD-09']::citext[]))
                   OR (at.decide_action IS NULL AND at.module_key = ANY($3::citext[]))
                   -- A decision taken with another grant (decisions.js): shown
                   -- to holders of that grant, "<module>:<action>".
                   OR (at.decide_action IS NOT NULL
                       AND (at.module_key::text || ':' || at.decide_action) = ANY($4::text[]))))
        )
      ORDER BY at.created_at DESC LIMIT ${AWAITING_MAX}`,
    [roleIds, userId, moduleKeys, grants],
  );
};

/**
 * An invoice is numbered when it is posted, after its approval, so the one an
 * approver reads has no number: "Draft invoice for <client>, <file>" (E2E-102).
 */
const INVOICE_NAME = {
  table: "invoice",
  pk: "invoice_id",
  col: "doc_number",
  from: `invoice t
      LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id
      LEFT JOIN client_master cm ON cm.client_id = t.client_id`,
  label: `COALESCE(t.doc_number,
      CASE WHEN t.type = 'CREDIT_NOTE' THEN 'Draft credit note' ELSE 'Draft invoice' END
        || COALESCE(' for ' || NULLIF(CONCAT_WS(', ', NULLIF(cm.name, ''), d.ref), ''), ''))`,
};

/** An order is numbered when it is approved: until then "Purchase order for <supplier>". */
const PURCHASE_ORDER_NAME = {
  table: "purchase_order",
  pk: "po_id",
  col: "doc_number",
  from: "purchase_order t LEFT JOIN supplier_master s ON s.supplier_id = t.supplier_id",
  label: `COALESCE(t.doc_number, ${unnumbered.nameOf("purchase_order")})`,
};

/**
 * The record's own number, for the reference prefixes that have one. Table,
 * key and column are constants here, never caller input; the ids stay bound.
 */
const REF_NUMBER = Object.freeze({
  invoice: INVOICE_NAME,
  final_invoice: INVOICE_NAME,
  credit_note: INVOICE_NAME,
  invoice_package: INVOICE_NAME,
  // A quotation is numbered when it is first sent, so one waiting for approval
  // has no number yet: "Draft quotation for <company>" (E2E-24).
  quotation: {
    table: "quotation",
    pk: "quotation_id",
    col: "doc_number",
    from: `quotation t
      LEFT JOIN client_master cm ON cm.client_id = t.client_id
      LEFT JOIN lead ql ON ql.lead_id = t.lead_id`,
    label: `COALESCE(t.doc_number,
      'Draft quotation for ' || NULLIF(COALESCE(cm.name, ql.company_name), ''),
      'Draft quotation')`,
  },
  // Numbered when they are approved: an order goes by its supplier until then,
  // and a request by who asked and what for.
  purchase_order: PURCHASE_ORDER_NAME,
  po: PURCHASE_ORDER_NAME,
  purchase_request: {
    table: "purchase_request",
    pk: "pr_id",
    col: "doc_number",
    from: "purchase_request t LEFT JOIN person_seen u ON u.user_id = t.requested_by",
    label: `COALESCE(t.doc_number, ${unnumbered.nameOf("purchase_request")})`,
  },
  // A supplier's bill is numbered when it is posted too. Their own number names
  // it for whoever holds the paper, else the file it is for.
  supplier_invoice: {
    table: "supplier_invoice",
    pk: "supplier_invoice_id",
    col: "doc_number",
    from: `supplier_invoice t
      LEFT JOIN supplier_master s ON s.supplier_id = t.supplier_id
      LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id`,
    label: `COALESCE(t.doc_number,
      'Draft supplier invoice from ' || NULLIF(CONCAT_WS(', ', NULLIF(s.name, ''), COALESCE(NULLIF(t.supplier_ref, ''), d.ref)), ''),
      'Draft supplier invoice')`,
  },
  deposit_invoice: { table: "deposit_invoice", pk: "deposit_invoice_id", col: "doc_number" },
  // Numbered when it is approved, so one that waits is named by its file and who it pays.
  cash_request: {
    table: "cash_request",
    pk: "cash_request_id",
    col: "doc_number",
    from: "cash_request t LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id",
    label: `COALESCE(t.doc_number,
      'Payment request for ' || NULLIF(CONCAT_WS(', ', d.ref, COALESCE(NULLIF(t.beneficiary, ''), NULLIF(left(t.overhead_justification, 60), ''))), ''),
      'Payment request')`,
  },
  // The papers of what has already happened, by the names they are approved under (SIG-08).
  payment_receipt: { table: "payment_receipt", pk: "receipt_id", col: "doc_number" },
  bank_authorisation: { table: "company_letter", pk: "letter_id", col: "doc_number" },
  dunning_letter: { table: "company_letter", pk: "letter_id", col: "doc_number" },
  proforma_advance: { table: "advance", pk: "advance_id", col: "doc_number" },
  goods_received: { table: "goods_received_note", pk: "grn_id", col: "doc_number" },
  grn: { table: "grn_inbound", pk: "grn_inbound_id", col: "doc_number" },
  cycle_count_sheet: { table: "cycle_count", pk: "cycle_count_id", col: "doc_number" },
  trip_sheet: { table: "fleet_dispatch", pk: "fleet_dispatch_id", col: "doc_number" },
  work_order: { table: "work_order", pk: "work_order_id", col: "doc_number" },
  regie_advance: { table: "regie_advance", pk: "regie_advance_id", col: "doc_number" },
  treasury_transfer: { table: "treasury_transfer", pk: "treasury_transfer_id", col: "doc_number" },
  debt_engagement: { table: "debt_engagement", pk: "debt_engagement_id", col: "doc_number" },
  // One per file, so the file is its name.
  dossier_reconciliation: {
    table: "dossier_reconciliation",
    pk: "reconciliation_id",
    from: `dossier_reconciliation t
      LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id
      LEFT JOIN client_master cm ON cm.client_id = d.client_id`,
    label: `'Budget reconciliation of ' || NULLIF(CONCAT_WS(', ', d.ref, NULLIF(cm.name, '')), '')`,
  },
  // A costing is numbered at its approval, so one that waits has no number yet.
  // It reads "Draft costing for <company>" rather than a fragment of its id
  // ("Costing b9ed1e9e", end-to-end test of 17/12/2026, E2E-24).
  costing: {
    table: "costing",
    pk: "costing_id",
    col: "doc_number",
    from: `costing t
      LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id
      LEFT JOIN client_master c ON c.client_id = d.client_id
      ${askedJoins("t.quote_request_id")}`,
    label: `COALESCE(t.doc_number,
      'Draft costing for ' || COALESCE(${costedFor()}, d.ref, q.public_ref),
      'Draft costing')`,
  },
  dossier: { table: "dossier", pk: "dossier_id", col: "ref" },
  // The two papers of a file are numbered when they are approved: until then
  // "Delivery note for <file>, 2 containers", as their alerts say it.
  transit_order: {
    table: "transit_order",
    pk: "transit_order_id",
    col: "ot_number",
    from: `transit_order t
      LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id
      LEFT JOIN client_master c ON c.client_id = d.client_id`,
    label: `COALESCE(t.ot_number, ${unnumbered.nameOf("transit_order")})`,
  },
  delivery_note: {
    table: "delivery_note",
    pk: "delivery_note_id",
    col: "doc_number",
    from: `delivery_note t
      LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id
      LEFT JOIN client_master c ON c.client_id = d.client_id`,
    label: `COALESCE(t.doc_number, ${unnumbered.nameOf("delivery_note")})`,
  },
});

/**
 * `{ [entity_ref]: number }` for the refs given. One statement per kind
 * present. A kind that cannot be read is simply absent: the row keeps the
 * humanised ref it already had rather than failing the panel.
 */
async function refNumbers(c, refs) {
  const byKind = new Map();
  for (const ref of new Set((refs || []).filter(Boolean))) {
    const m = String(ref).match(/^([a-z_]+):([A-Za-z0-9-]+)$/);
    if (!m || !REF_NUMBER[m[1]]) continue;
    if (!byKind.has(m[1])) byKind.set(m[1], new Map());
    byKind.get(m[1]).set(m[2], ref);
  }
  const out = {};
  for (const [kind, ids] of byKind) {
    const spec = REF_NUMBER[kind];
    try {
      const { rows } = await c.query(
        spec.from
          ? `SELECT t.${spec.pk}::text AS id, ${spec.label} AS label FROM ${spec.from} WHERE t.${spec.pk}::text = ANY($1)`
          : `SELECT ${spec.pk}::text AS id, ${spec.col} AS label FROM ${spec.table} WHERE ${spec.pk}::text = ANY($1)`,
        [[...ids.keys()]],
      );
      for (const row of rows) {
        const ref = ids.get(String(row.id));
        if (ref && row.label) out[ref] = String(row.label);
      }
    } catch {
      /* @silent:storage a number that cannot be read is absent; the row keeps
         its humanised ref rather than blanking the approvals panel */
    }
  }
  return out;
}

const unread = async (c, userId) =>
  reread(c, await queryRows(
    c,
    "SELECT * FROM notification WHERE user_id=$1 AND read_at IS NULL ORDER BY created_at DESC LIMIT 50",
    [userId],
  ));

module.exports = { approvals, unread, refNumbers, REF_NUMBER };
