/**
 * The numbered papers a purge can start from (part B of the purge brief of
 * 26/12/2026), beside the operation file, costing, quotation, invoice and the
 * parties in types.js. Same three things per type: how it is found, what goes
 * with it, and what is only offered.
 *
 * What refuses one of them because of what it has already done is in rules.js
 * and money.js, and applies wherever the paper turns up, asked for by itself or
 * gone with its operation file, its client or its supplier.
 */
"use strict";

const { BASE } = require("../../../shared/finance/foreign-currency");

const LIMIT = 25;

function dateFilter(col, q, params) {
  const out = [];
  if (q.from) {
    params.push(q.from);
    out.push(`${col} >= $${params.length}::date`);
  }
  if (q.to) {
    params.push(q.to);
    out.push(`${col} < ($${params.length}::date + 1)`);
  }
  return out;
}

/**
 * The search the console offers: words found in any of these columns, and a
 * date range on when the record was made, or on the day it is about (`on`).
 * `x` is the paper's own table; `where` keeps out what is not offered.
 */
function finder({ from, id, number, words, more, where: only, on = "x.created_at" }) {
  return async (c, q) => {
    const params = [];
    const where = only ? [only] : [];
    if (q.text) {
      params.push(`%${q.text}%`);
      where.push(`(${words.map((w) => `${w}::text ILIKE $1`).join(" OR ")})`);
    }
    where.push(...dateFilter(on, q, params));
    const { rows } = await c.query(
      `SELECT x.${id} AS id, ${number} AS number, x.created_at, ${more}
         FROM ${from}
        ${where.length ? "WHERE " + where.join(" AND ") : ""}
        ORDER BY ${on} DESC, x.created_at DESC LIMIT ${LIMIT}`,
      params,
    );
    return rows;
  };
}

/** Children found by one query each: [type, sql with $1 = this record's id]. */
const kids = (pk, ...queries) => async (c, row) => {
  const out = [];
  for (const [type, sql] of queries) {
    const { rows } = await c.query(sql, [row[pk]]);
    for (const r of rows) out.push({ type, id: r.id });
  }
  return out;
};
const none = async () => [];

/** @param named  what a record without a number is called: SQL over its row, `x` (everyday.js) */
function paper({ table, pk, label, named, describe, find, children, related }) {
  return {
    table,
    pk,
    label,
    named,
    describe: (r) => ({ number: r.doc_number, status: r.status, date: r.created_at, amount: r.total_ttc, currency: r.currency, ...(describe ? describe(r) : {}) }),
    find: finder({ id: pk, number: named, ...find }),
    children: children || none,
    related: related || none,
  };
}

const FILE = "LEFT JOIN dossier d ON d.dossier_id = x.dossier_id";
const FILE_CLIENT = `${FILE} LEFT JOIN client_master cm ON cm.client_id = d.client_id`;
const CLIENT = "COALESCE(NULLIF(cm.legal_name, ''), cm.name)";
const SUPPLIER = "COALESCE(NULLIF(sm.legal_name, ''), sm.name)";
const DAY = (col) => `to_char(${col}, 'DD/MM/YYYY')`;
const KIND = (col) => `initcap(replace(${col}, '_', ' '))`;

/** The papers of a client, a supplier or our own company: one shape, three tables. */
function partyDocument(table, label, { party, join, words, title }) {
  return paper({
    table, pk: "document_id", label,
    describe: (r) => ({ number: r.document_number || r.title || null, status: r.verification_status }),
    find: {
      from: `${table} x ${join} LEFT JOIN party_document_type t ON t.document_type_id = x.document_type_id`,
      number: `COALESCE(x.document_number, ${title || "t.name"})`,
      words: ["x.document_number", "x.issuing_authority", "t.name", ...words],
      more: `t.name AS title, x.verification_status AS status, ${party} AS party`,
    },
  });
}

const PAPERS = {
  quote_request: paper({
    table: "quote_request", pk: "quote_request_id", label: "Quote Request",
    describe: (r) => ({ number: r.public_ref, status: r.stage, amount: r.estimated_value }),
    find: {
      from: "quote_request x LEFT JOIN lead l ON l.lead_id = x.lead_id LEFT JOIN dossier d ON d.dossier_id = x.dossier_id",
      number: "x.public_ref",
      words: ["x.public_ref", "x.title", "x.requester_company", "x.requester_name", "x.requester_email", "l.company_name", "d.ref"],
      more: "x.title, x.stage AS status, COALESCE(NULLIF(x.requester_company, ''), NULLIF(l.company_name, ''), x.requester_name) AS party, d.ref AS file_ref",
    },
    // Neither link is a foreign key, so the walk cannot see them.
    children: kids("quote_request_id",
      ["costing", "SELECT costing_id AS id FROM costing WHERE quote_request_id = $1 ORDER BY created_at"],
      ["quotation", "SELECT quotation_id AS id FROM quotation WHERE quote_request_id = $1 ORDER BY created_at"]),
    related: async (c, row) => {
      const { rows } = await c.query("SELECT meeting_id AS id FROM meeting WHERE quote_request_id = $1 ORDER BY created_at", [row.quote_request_id]);
      return [
        ...(row.dossier_id ? [{ type: "dossier", id: row.dossier_id, ticked: false, why: "the operation file it opened" }] : []),
        ...rows.map((r) => ({ type: "meeting", id: r.id, ticked: false, why: "a meeting held about it" })),
      ];
    },
  }),

  deposit_invoice: paper({
    table: "deposit_invoice", pk: "deposit_invoice_id", label: "Deposit Invoice",
    // Refused once money was received on it (money.js, received).
    describe: (r) => ({ status: r.cancelled_at ? "CANCELLED" : "ISSUED", amount: r.amount, currency: BASE }),
    find: {
      from: `deposit_invoice x ${FILE} LEFT JOIN client_master cm ON cm.client_id = x.client_id`,
      number: "x.doc_number",
      words: ["x.doc_number", "d.ref", "d.title", "cm.legal_name", "cm.name"],
      more: `CASE WHEN x.cancelled_at IS NULL THEN 'ISSUED' ELSE 'CANCELLED' END AS status, x.amount, '${BASE}' AS currency, d.ref AS file_ref, ${CLIENT} AS party`,
    },
  }),

  // To a bank, about who may sign on an account; or to a client who is late.
  company_letter: paper({
    table: "company_letter", pk: "letter_id", label: "Bank Letter or Payment Reminder",
    find: {
      from: "company_letter x LEFT JOIN client_master cm ON cm.client_id = x.client_id LEFT JOIN treasury_account a ON a.treasury_account_id = x.treasury_account_id",
      number: "x.doc_number",
      words: ["x.doc_number", "cm.legal_name", "cm.name", "a.label"],
      more: `x.status, COALESCE(${CLIENT}, a.label) AS party`,
    },
  }),

  transit_order: paper({
    table: "transit_order", pk: "transit_order_id", label: "Transit Order",
    describe: (r) => ({ number: r.ot_number }),
    find: {
      from: `transit_order x ${FILE_CLIENT}`,
      number: "x.ot_number",
      words: ["x.ot_number", "x.declaration_ref", "d.ref", "d.title", "cm.legal_name", "cm.name"],
      more: `x.status, d.ref AS file_ref, ${CLIENT} AS party`,
    },
  }),

  delivery_note: paper({
    table: "delivery_note", pk: "delivery_note_id", label: "Delivery Note",
    find: {
      from: `delivery_note x ${FILE_CLIENT}`,
      number: "x.doc_number",
      words: ["x.doc_number", "x.consignee", "d.ref", "d.title", "cm.legal_name", "cm.name"],
      more: `x.consignee AS title, x.status, d.ref AS file_ref, ${CLIENT} AS party`,
    },
  }),

  purchase_request: paper({
    table: "purchase_request", pk: "pr_id", label: "Purchase Request",
    find: {
      from: "purchase_request x LEFT JOIN app_user u ON u.user_id = x.requested_by",
      number: "x.doc_number",
      words: ["x.doc_number", "x.department", "x.justification", "u.full_name"],
      more: "x.department AS title, x.status, u.full_name AS party",
    },
    children: kids("pr_id", ["purchase_order", "SELECT po_id AS id FROM purchase_order WHERE pr_id = $1 ORDER BY created_at"]),
  }),

  purchase_order: paper({
    table: "purchase_order", pk: "po_id", label: "Purchase Order",
    find: {
      from: `purchase_order x ${FILE} LEFT JOIN supplier_master sm ON sm.supplier_id = x.supplier_id`,
      number: "x.doc_number",
      words: ["x.doc_number", "x.supplier_name", "sm.legal_name", "sm.name", "d.ref"],
      more: `x.status, x.total_ttc AS amount, x.currency, d.ref AS file_ref, COALESCE(NULLIF(x.supplier_name, ''), ${SUPPLIER}) AS party`,
    },
    children: kids("po_id",
      ["goods_received_note", "SELECT grn_id AS id FROM goods_received_note WHERE po_id = $1 ORDER BY created_at"],
      ["supplier_invoice", "SELECT supplier_invoice_id AS id FROM supplier_invoice WHERE po_id = $1 ORDER BY created_at"],
      ["cash_request", "SELECT cash_request_id AS id FROM cash_request WHERE source_kind = 'PURCHASE_ORDER' AND source_id = $1 ORDER BY created_at"]),
  }),

  goods_received_note: paper({
    table: "goods_received_note", pk: "grn_id", label: "Goods Received Note",
    find: {
      from: "goods_received_note x LEFT JOIN purchase_order po ON po.po_id = x.po_id LEFT JOIN supplier_master sm ON sm.supplier_id = po.supplier_id",
      number: "x.doc_number",
      words: ["x.doc_number", "x.supplier_invoice_ref", "po.doc_number", "po.supplier_name", "sm.legal_name", "sm.name"],
      more: `po.doc_number AS title, COALESCE(NULLIF(po.supplier_name, ''), ${SUPPLIER}) AS party`,
    },
  }),

  supplier_invoice: paper({
    table: "supplier_invoice", pk: "supplier_invoice_id", label: "Supplier Invoice",
    describe: (r) => ({ amount: r.amount_ttc }),
    find: {
      from: `supplier_invoice x ${FILE} LEFT JOIN supplier_master sm ON sm.supplier_id = x.supplier_id`,
      number: "x.doc_number",
      words: ["x.doc_number", "x.supplier_ref", "sm.legal_name", "sm.name", "d.ref"],
      more: `x.supplier_ref AS title, x.status, x.amount_ttc AS amount, x.currency, d.ref AS file_ref, ${SUPPLIER} AS party`,
    },
    children: kids("supplier_invoice_id",
      ["cash_request", "SELECT cash_request_id AS id FROM cash_request WHERE source_kind = 'SUPPLIER_INVOICE' AND source_id = $1 ORDER BY created_at"]),
  }),

  treasury_transfer: paper({
    table: "treasury_transfer", pk: "treasury_transfer_id", label: "Treasury Transfer",
    describe: (r) => ({ amount: r.amount }),
    find: {
      from: "treasury_transfer x LEFT JOIN treasury_account a ON a.treasury_account_id = x.source_account_id LEFT JOIN treasury_account b ON b.treasury_account_id = x.target_account_id",
      number: "x.doc_number",
      words: ["x.doc_number", "x.purpose", "a.label", "b.label"],
      more: "x.purpose AS title, x.status, x.amount, x.currency, concat_ws(' to ', a.label, b.label) AS party",
    },
    // Its bank fee, and what was missing on arrival: a payment request each.
    children: kids("treasury_transfer_id",
      ["cash_request", "SELECT cash_request_id AS id FROM cash_request WHERE source_kind = 'TREASURY_TRANSFER' AND source_id = $1 ORDER BY created_at"]),
  }),

  debt_engagement: paper({
    table: "debt_engagement", pk: "debt_engagement_id", label: "Loan or Bank Credit",
    describe: (r) => ({ amount: r.principal }),
    find: {
      from: "debt_engagement x LEFT JOIN debt_party p ON p.debt_party_id = x.party_id",
      number: "x.doc_number",
      words: ["x.doc_number", "x.lender_name", "p.name", "x.bank_reference", "x.purpose"],
      more: "x.purpose AS title, x.status, x.principal AS amount, x.currency, COALESCE(p.name, x.lender_name) AS party",
    },
    // What it asked for: its repayments, a loan we grant, a fee paid apart.
    children: kids("debt_engagement_id",
      ["cash_request", "SELECT cash_request_id AS id FROM cash_request WHERE source_kind IN ('LOAN_REPAYMENT', 'LOAN_ADVANCE', 'LOAN_FEE') AND source_id = $1 ORDER BY created_at"]),
  }),

  reconciliation: paper({
    table: "reconciliation", pk: "reconciliation_id", label: "Bank Reconciliation",
    find: {
      from: "reconciliation x LEFT JOIN treasury_account a ON a.treasury_account_id = x.treasury_account_id",
      number: "x.doc_number",
      words: ["x.doc_number", "a.label", "x.notes"],
      more: `a.label AS title, x.status, x.currency, concat_ws(' to ', ${DAY("x.period_start")}, ${DAY("x.period_end")}) AS party`,
    },
  }),

  cash_count: paper({
    table: "cash_count", pk: "cash_count_id", label: "Cash Count",
    describe: (r) => ({ amount: r.counted_total }),
    find: {
      from: "cash_count x LEFT JOIN treasury_account a ON a.treasury_account_id = x.treasury_account_id",
      number: "x.doc_number",
      words: ["x.doc_number", "a.label"],
      more: `a.label AS title, x.status, x.counted_total AS amount, x.currency, ${DAY("x.counted_on")} AS party`,
    },
  }),

  // A cash advance and the payment request it was handed out on are one act:
  // each brings the other (money.js lets both go only once the cash came back).
  regie_advance: paper({
    table: "regie_advance", pk: "regie_advance_id", label: "Cash Advance",
    describe: (r) => ({ status: r.state, amount: r.amount }),
    find: {
      from: "regie_advance x LEFT JOIN app_user u ON u.user_id = x.holder_user_id",
      number: "x.doc_number",
      words: ["x.doc_number", "u.full_name"],
      more: "x.state AS status, x.amount, x.currency, u.full_name AS party",
    },
    children: kids("regie_advance_id", ["cash_request",
      `SELECT cash_request_id AS id FROM cash_request
        WHERE regie_advance_id = $1 OR cash_request_id IN (SELECT cash_request_id FROM cash_request_payment WHERE regie_advance_id = $1) ORDER BY created_at`]),
  }),

  salary_advance_request: paper({
    table: "salary_advance_request", pk: "salary_advance_request_id", label: "Salary Advance Request",
    describe: (r) => ({ amount: r.amount }),
    find: {
      from: "salary_advance_request x",
      number: "x.doc_number",
      words: ["x.doc_number", "x.employee_name", "x.staff_no"],
      more: "x.status, x.amount, x.currency, x.employee_name AS party",
    },
    // The payment request its approval made. The advance itself goes by links.js, BRINGS.
    children: kids("salary_advance_id",
      ["cash_request", "SELECT cash_request_id AS id FROM cash_request WHERE source_kind = 'SALARY_ADVANCE' AND source_id = $1 ORDER BY created_at"]),
  }),

  cash_request: paper({
    table: "cash_request", pk: "cash_request_id", label: "Payment Request",
    describe: (r) => ({ amount: r.amount }),
    find: {
      from: `cash_request x ${FILE} LEFT JOIN app_user u ON u.user_id = x.requested_by`,
      number: "x.doc_number",
      words: ["x.doc_number", "x.beneficiary", "x.remarks", "d.ref", "u.full_name"],
      more: "x.beneficiary AS title, x.status, x.amount, x.currency, d.ref AS file_ref, u.full_name AS party",
    },
    children: kids("cash_request_id", ["regie_advance",
      `SELECT regie_advance_id AS id FROM regie_advance
        WHERE regie_advance_id IN (SELECT regie_advance_id FROM cash_request WHERE cash_request_id = $1
                                   UNION SELECT regie_advance_id FROM cash_request_payment WHERE cash_request_id = $1) ORDER BY created_at`]),
  }),

  hr_contract: paper({
    table: "hr_contract", pk: "hr_contract_id", label: "HR Contract",
    describe: (r) => ({ number: r.doc_number || r.title || null, currency: null }),
    find: {
      from: "hr_contract x LEFT JOIN employee e ON e.employee_id = x.employee_id",
      number: "COALESCE(x.doc_number, x.title)",
      words: ["x.doc_number", "x.title", "x.job_title", "e.full_name", "e.staff_no"],
      more: `x.job_title AS title, x.status, e.full_name AS party, ${KIND("x.kind")} AS kind`,
    },
    // An amendment of a contract that is gone amends nothing. The column is not a foreign key.
    children: kids("hr_contract_id",
      ["hr_contract", "SELECT hr_contract_id AS id FROM hr_contract WHERE amends_contract_id = $1 ORDER BY created_at"]),
  }),

  client_application: paper({
    table: "client_application", pk: "client_application_id", label: "Account Opening Application",
    describe: (r) => ({ number: r.ref }),
    find: {
      from: "client_application x",
      number: "x.ref",
      words: ["x.ref", "x.company_name", "x.signatory_name", "x.signatory_email"],
      more: "x.company_name AS title, x.status, x.signatory_name AS party",
    },
  }),

  client_document: partyDocument("client_document", "Client Document", {
    party: CLIENT, join: "LEFT JOIN client_master cm ON cm.client_id = x.client_id", words: ["cm.legal_name", "cm.name"],
  }),
  supplier_document: partyDocument("supplier_document", "Supplier Document", {
    party: SUPPLIER, join: "LEFT JOIN supplier_master sm ON sm.supplier_id = x.supplier_id", words: ["sm.legal_name", "sm.name"],
  }),
  entity_document: partyDocument("entity_document", "Company Document", {
    party: "ce.legal_name", join: "LEFT JOIN corporate_entity ce ON ce.entity_id = x.entity_id", words: ["x.title", "ce.legal_name"], title: "x.title, t.name",
  }),

  contact_enquiry: paper({
    table: "contact_enquiry", pk: "contact_enquiry_id", label: "Website Enquiry",
    describe: (r) => ({ number: r.public_ref || r.subject || r.name || null }),
    find: {
      from: "contact_enquiry x",
      number: "COALESCE(x.public_ref, x.subject, x.name)",
      words: ["x.public_ref", "x.name", "x.email", "x.company_name", "x.subject"],
      more: "x.subject AS title, x.status, COALESCE(NULLIF(x.company_name, ''), x.name) AS party",
    },
  }),
};

module.exports = { PAPERS, dateFilter, LIMIT, paper, kids, CLIENT, DAY, KIND };
