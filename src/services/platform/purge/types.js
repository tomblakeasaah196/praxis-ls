/**
 * The record types a purge can start from (PRG-01), and how each one is found,
 * named and related to the rest. The operation file, its costings, quotations
 * and invoices, and the parties are here; every other numbered paper is in
 * papers.js, and the records without a number in everyday.js, in the same shape.
 *
 * A type says three things and nothing more:
 *
 *   find      the search the console offers: number, name or reference, and
 *             a date range on when the record was created.
 *   children  records that are PART of this one although the schema only
 *             links them by a nullable column. They are ticked and go with it
 *             (Q23: show the tree, delete together). A Praxis admin can untick
 *             one, and it is then unlinked and stays.
 *   related   records of the same operation file that are not provably part of
 *             it (an invoice has no link to its quotation: both hang off the
 *             file). They are listed unticked, so the admin decides. When the
 *             file holds only this one costing or quotation, its invoices can
 *             only have come from it, and they are listed ticked.
 *
 * Everything else the record holds is found by the walk in plan.js, from the
 * database's own foreign keys, so a table added next year is in the tree
 * without anyone remembering to add it here. That is the difference from God
 * Mode's preview and from nfelia's engine, which both list children by hand.
 */
"use strict";

const { PAPERS, dateFilter, LIMIT } = require("./papers");
const { EVERYDAY } = require("./everyday");

/** `invoice` rows carry three documents; the label says which. */
const INVOICE_KIND = { FINAL: "Invoice", PROFORMA: "Proforma", CREDIT_NOTE: "Credit Note" };

const RECORDS = {
  /**
   * The root of a person who has no sign-in (person.js). Never offered to the
   * console and never accepted from it: `hidden`. It exists so the same walk
   * that finds an operation file's rows finds an employee's, from the schema's
   * own foreign keys.
   *
   * `owned` names the nullable links that are PART of the employee rather than
   * merely mentioning them. The walk clears a nullable link and keeps the row,
   * which is right for a manager's `reports_to` and wrong for a draft contract
   * or an onboarding checklist that is worth nothing without its person.
   */
  employee: {
    hidden: true,
    table: "employee",
    pk: "employee_id",
    label: "Employee",
    owned: [
      "hr_contract.employee_id", "onboarding_checklist.employee_id", "employee_earning.employee_id",
      "appraisal.employee_id", "driver_license.employee_id", "training_attendance.employee_id",
      "kpi_target.employee_id",
    ],
    describe: (r) => ({ number: r.staff_no || null, status: r.status, date: r.created_at }),
    async children() {
      return [];
    },
    async related() {
      return [];
    },
  },

  dossier: {
    table: "dossier",
    pk: "dossier_id",
    label: "Operation File",
    describe: (r) => ({ number: r.ref, title: r.title || null, status: r.status, date: r.created_at }),
    async find(c, q) {
      const params = [];
      const where = [];
      if (q.text) {
        params.push(`%${q.text}%`);
        where.push(`(d.ref ILIKE $1 OR d.title ILIKE $1 OR d.bl_mawb ILIKE $1 OR cm.legal_name ILIKE $1)`);
      }
      where.push(...dateFilter("d.created_at", q, params));
      const { rows } = await c.query(
        `SELECT d.dossier_id AS id, d.ref AS number, d.title, d.status, d.created_at, cm.legal_name AS party
           FROM dossier d LEFT JOIN client_master cm ON cm.client_id = d.client_id
          ${where.length ? "WHERE " + where.join(" AND ") : ""}
          ORDER BY d.created_at DESC LIMIT ${LIMIT}`,
        params,
      );
      return rows;
    },
    async children(c, row) {
      const out = [];
      const costings = await c.query("SELECT costing_id FROM costing WHERE dossier_id = $1 ORDER BY created_at", [row.dossier_id]);
      for (const r of costings.rows) out.push({ type: "costing", id: r.costing_id });
      const quotes = await c.query("SELECT quotation_id FROM quotation WHERE dossier_id = $1 ORDER BY created_at", [row.dossier_id]);
      for (const r of quotes.rows) out.push({ type: "quotation", id: r.quotation_id });
      // Credit notes after the invoices they reverse, so they are removed first.
      const inv = await c.query(
        "SELECT invoice_id FROM invoice WHERE dossier_id = $1 ORDER BY (type = 'CREDIT_NOTE'), created_at",
        [row.dossier_id],
      );
      for (const r of inv.rows) out.push({ type: "invoice", id: r.invoice_id });
      // Every other paper made for this file (owner's answer of 26/12/2026:
      // "ticked, I can untick"). One that money already left on refuses the
      // purge by name (rules.js), and unticking it lets the rest go.
      const more = [
        ["transit_order", "transit_order_id"], ["delivery_note", "delivery_note_id"], ["purchase_order", "po_id"],
        ["supplier_invoice", "supplier_invoice_id"], ["cash_request", "cash_request_id"],
        ["extra_charge_simulation", "extra_charge_simulation_id"], ["fleet_dispatch", "fleet_dispatch_id"],
      ];
      for (const [table, pk] of more) {
        const { rows } = await c.query(`SELECT ${pk} AS id FROM ${table} WHERE dossier_id = $1 ORDER BY created_at`, [row.dossier_id]);
        for (const r of rows) out.push({ type: table, id: r.id });
      }
      return out;
    },
    async related(c, row) {
      const { rows } = await c.query("SELECT group_id AS id FROM comms_group WHERE dossier_id = $1 ORDER BY created_at", [row.dossier_id]);
      return rows.map((r) => ({ type: "comms_group", id: r.id, ticked: false, why: "the chat group of this operation file" }));
    },
  },

  costing: {
    table: "costing",
    pk: "costing_id",
    label: "Costing",
    describe: (r) => ({ number: r.doc_number, status: r.status, date: r.created_at, amount: r.total_ttc, currency: r.currency }),
    async find(c, q) {
      const params = [];
      const where = [];
      if (q.text) {
        params.push(`%${q.text}%`);
        where.push(`(co.doc_number ILIKE $1 OR d.ref ILIKE $1 OR d.title ILIKE $1 OR qr.public_ref ILIKE $1)`);
      }
      where.push(...dateFilter("co.created_at", q, params));
      const { rows } = await c.query(
        // One priced for a quote request has no operation file until the request is won.
        `SELECT co.costing_id AS id, co.doc_number AS number, COALESCE(d.ref, qr.public_ref) AS file_ref, co.status, co.total_ttc AS amount,
                co.currency, co.created_at
           FROM costing co
           LEFT JOIN dossier d ON d.dossier_id = co.dossier_id
           LEFT JOIN quote_request qr ON qr.quote_request_id = co.quote_request_id
          ${where.length ? "WHERE " + where.join(" AND ") : ""}
          ORDER BY co.created_at DESC LIMIT ${LIMIT}`,
        params,
      );
      return rows;
    },
    async children(c, row) {
      const { rows } = await c.query("SELECT quotation_id FROM quotation WHERE costing_id = $1 ORDER BY created_at", [row.costing_id]);
      return rows.map((r) => ({ type: "quotation", id: r.quotation_id }));
    },
    async related(c, row) {
      const { rows: n } = await c.query("SELECT count(*)::int AS n FROM costing WHERE dossier_id = $1", [row.dossier_id]);
      const only = n[0].n === 1;
      return sameFileInvoices(c, row.dossier_id, only ? "the only costing on its operation file" : null);
    },
  },

  quotation: {
    table: "quotation",
    pk: "quotation_id",
    label: "Quotation",
    describe: (r) => ({ number: r.doc_number, status: r.status, date: r.created_at, amount: r.total_ttc, currency: r.currency }),
    async find(c, q) {
      const params = [];
      const where = [];
      if (q.text) {
        params.push(`%${q.text}%`);
        where.push(`(qu.doc_number ILIKE $1 OR qu.title ILIKE $1 OR d.ref ILIKE $1 OR cm.legal_name ILIKE $1)`);
      }
      where.push(...dateFilter("qu.created_at", q, params));
      const { rows } = await c.query(
        `SELECT qu.quotation_id AS id, qu.doc_number AS number, qu.title, d.ref AS file_ref, qu.status,
                qu.total_ttc AS amount, qu.currency, qu.created_at, cm.legal_name AS party
           FROM quotation qu
           LEFT JOIN dossier d ON d.dossier_id = qu.dossier_id
           LEFT JOIN client_master cm ON cm.client_id = qu.client_id
          ${where.length ? "WHERE " + where.join(" AND ") : ""}
          ORDER BY qu.created_at DESC LIMIT ${LIMIT}`,
        params,
      );
      return rows;
    },
    async children() {
      return [];
    },
    async related(c, row) {
      if (!row.dossier_id) return [];
      const { rows: n } = await c.query(
        "SELECT count(*)::int AS n FROM quotation WHERE dossier_id = $1 AND status IN ('ACCEPTED', 'CONVERTED')",
        [row.dossier_id],
      );
      const only = ["ACCEPTED", "CONVERTED"].includes(row.status) && n[0].n === 1;
      return sameFileInvoices(c, row.dossier_id, only ? "the only accepted quotation on its operation file" : null);
    },
  },

  /**
   * Test parties (PRG-07). A party purge takes everything that hangs off the
   * party: its contacts, aliases, domains and portal access (the walk, the
   * traces and LOOSE in plan.js), its Library documents, and its leads, quotations,
   * operation files, meetings and quote requests with what hangs off each. The
   * quote requests are named here, not left to the walk: a costing priced for one
   * is tied to it by no foreign key, and stayed behind (CLN-10).
   * `party` switches plan.js to the party rules: the links in PARTY_OWNED go
   * with it, and posted accounting, an issued invoice or a payment refuses it.
   */
  client: {
    party: true,
    table: "client_master",
    pk: "client_id",
    label: "Client",
    describe: (r) => ({ number: partyName(r), status: r.is_active === false ? "INACTIVE" : null, date: r.created_at }),
    async find(c, q) {
      const params = [];
      const where = ["cm.merged_into_id IS NULL"];
      if (q.text) {
        params.push(`%${q.text}%`);
        where.push(`(cm.legal_name ILIKE $1 OR cm.name ILIKE $1 OR cm.trading_name ILIKE $1 OR cm.ref ILIKE $1 OR cm.email::text ILIKE $1)`);
      }
      where.push(...dateFilter("cm.created_at", q, params));
      const { rows } = await c.query(
        `SELECT cm.client_id AS id, COALESCE(NULLIF(cm.legal_name, ''), cm.name) AS number, cm.ref AS title,
                CASE WHEN cm.is_active THEN 'ACTIVE' ELSE 'INACTIVE' END AS status, cm.created_at,
                (cm.linked_supplier_id IS NOT NULL OR EXISTS (SELECT 1 FROM supplier_master s WHERE s.linked_client_id = cm.client_id)) AS also_supplier
           FROM client_master cm
          WHERE ${where.join(" AND ")}
          ORDER BY cm.created_at DESC LIMIT ${LIMIT}`,
        params,
      );
      return rows;
    },
    async children(c, row) {
      const out = [];
      const add = (type, rows, col) => rows.forEach((r) => out.push({ type, id: r[col] }));
      add("dossier", (await c.query("SELECT dossier_id FROM dossier WHERE client_id = $1 ORDER BY created_at", [row.client_id])).rows, "dossier_id");
      add("quotation", (await c.query("SELECT quotation_id FROM quotation WHERE client_id = $1 ORDER BY created_at", [row.client_id])).rows, "quotation_id");
      add("invoice", (await c.query("SELECT invoice_id FROM invoice WHERE client_id = $1 ORDER BY (type = 'CREDIT_NOTE'), created_at", [row.client_id])).rows, "invoice_id");
      add("lead", (await c.query("SELECT lead_id FROM lead WHERE client_id = $1 ORDER BY created_at", [row.client_id])).rows, "lead_id");
      add("quote_request", (await c.query("SELECT quote_request_id FROM quote_request WHERE client_id = $1 ORDER BY created_at", [row.client_id])).rows, "quote_request_id");
      return out;
    },
    async related(c, row) {
      const { rows } = await c.query(
        "SELECT supplier_id FROM supplier_master WHERE supplier_id = $1 OR linked_client_id = $2",
        [row.linked_supplier_id || null, row.client_id],
      );
      return rows.map((r) => ({ type: "supplier", id: r.supplier_id, ticked: false, why: "the same company, as a supplier" }));
    },
  },

  supplier: {
    party: true,
    table: "supplier_master",
    pk: "supplier_id",
    label: "Supplier",
    describe: (r) => ({ number: partyName(r), status: r.is_active === false ? "INACTIVE" : null, date: r.created_at }),
    async find(c, q) {
      const params = [];
      const where = ["sm.merged_into_id IS NULL"];
      if (q.text) {
        params.push(`%${q.text}%`);
        where.push(`(sm.legal_name ILIKE $1 OR sm.name ILIKE $1 OR sm.trading_name ILIKE $1 OR sm.ref ILIKE $1 OR sm.email::text ILIKE $1)`);
      }
      where.push(...dateFilter("sm.created_at", q, params));
      const { rows } = await c.query(
        `SELECT sm.supplier_id AS id, COALESCE(NULLIF(sm.legal_name, ''), sm.name) AS number, sm.ref AS title,
                CASE WHEN sm.is_active THEN 'ACTIVE' ELSE 'INACTIVE' END AS status, sm.created_at,
                (sm.linked_client_id IS NOT NULL OR EXISTS (SELECT 1 FROM client_master cm WHERE cm.linked_supplier_id = sm.supplier_id)) AS also_client
           FROM supplier_master sm
          WHERE ${where.join(" AND ")}
          ORDER BY sm.created_at DESC LIMIT ${LIMIT}`,
        params,
      );
      return rows;
    },
    async children() {
      return [];
    },
    async related(c, row) {
      const { rows } = await c.query(
        "SELECT client_id FROM client_master WHERE client_id = $1 OR linked_supplier_id = $2",
        [row.linked_client_id || null, row.supplier_id],
      );
      return rows.map((r) => ({ type: "client", id: r.client_id, ticked: false, why: "the same company, as a client" }));
    },
  },

  lead: {
    party: true,
    table: "lead",
    pk: "lead_id",
    label: "Lead",
    describe: (r) => ({ number: r.company_name || r.contact_name || r.public_ref || null, status: r.status, date: r.created_at }),
    async find(c, q) {
      const params = [];
      const where = [];
      if (q.text) {
        params.push(`%${q.text}%`);
        where.push(`(l.company_name ILIKE $1 OR l.contact_name ILIKE $1 OR l.email::text ILIKE $1 OR l.public_ref ILIKE $1)`);
      }
      where.push(...dateFilter("l.created_at", q, params));
      const { rows } = await c.query(
        `SELECT l.lead_id AS id, COALESCE(NULLIF(l.company_name, ''), l.contact_name) AS number, l.contact_name AS title,
                l.status, l.created_at, cm.legal_name AS party
           FROM lead l LEFT JOIN client_master cm ON cm.client_id = l.client_id
          ${where.length ? "WHERE " + where.join(" AND ") : ""}
          ORDER BY l.created_at DESC LIMIT ${LIMIT}`,
        params,
      );
      return rows;
    },
    async children(c, row) {
      // Neither quotation.lead_id nor the costing of a quote request is a foreign key, so the walk cannot see them.
      const quotations = await c.query("SELECT quotation_id FROM quotation WHERE lead_id = $1 ORDER BY created_at", [row.lead_id]);
      const requests = await c.query("SELECT quote_request_id FROM quote_request WHERE lead_id = $1 ORDER BY created_at", [row.lead_id]);
      return [
        ...quotations.rows.map((r) => ({ type: "quotation", id: r.quotation_id })),
        ...requests.rows.map((r) => ({ type: "quote_request", id: r.quote_request_id })),
      ];
    },
    async related() {
      return [];
    },
  },

  invoice: {
    table: "invoice",
    pk: "invoice_id",
    label: "Invoice",
    labelFor: (r) => INVOICE_KIND[r.type] || "Invoice",
    describe: (r) => ({ number: r.doc_number, kind: INVOICE_KIND[r.type] || "Invoice", status: r.status, date: r.created_at, amount: r.total_ttc, currency: r.currency }),
    async find(c, q) {
      const params = [];
      const where = [];
      if (q.text) {
        params.push(`%${q.text}%`);
        where.push(`(i.doc_number ILIKE $1 OR d.ref ILIKE $1 OR cm.legal_name ILIKE $1)`);
      }
      where.push(...dateFilter("i.created_at", q, params));
      const { rows } = await c.query(
        `SELECT i.invoice_id AS id, i.doc_number AS number, i.type, d.ref AS file_ref, i.status,
                i.total_ttc AS amount, i.currency, i.created_at, cm.legal_name AS party
           FROM invoice i
           LEFT JOIN dossier d ON d.dossier_id = i.dossier_id
           LEFT JOIN client_master cm ON cm.client_id = i.client_id
          ${where.length ? "WHERE " + where.join(" AND ") : ""}
          ORDER BY i.created_at DESC LIMIT ${LIMIT}`,
        params,
      );
      return rows.map((r) => ({ ...r, kind: INVOICE_KIND[r.type] || "Invoice" }));
    },
    async children(c, row) {
      // A credit note reversing a purged invoice would credit nothing.
      const { rows } = await c.query(
        "SELECT invoice_id FROM invoice WHERE reverses_invoice_id = $1 ORDER BY created_at",
        [row.invoice_id],
      );
      return rows.map((r) => ({ type: "invoice", id: r.invoice_id }));
    },
    async related() {
      return [];
    },
  },
};

/**
 * Invoices, proformas and credit notes on the same operation file, listed for
 * the admin to tick. `ticked` carries the reason they are pre-ticked, or null.
 */
async function sameFileInvoices(c, dossierId, tickedBecause) {
  if (!dossierId) return [];
  const { rows } = await c.query(
    "SELECT invoice_id FROM invoice WHERE dossier_id = $1 ORDER BY (type = 'CREDIT_NOTE'), created_at",
    [dossierId],
  );
  return rows.map((r) => ({ type: "invoice", id: r.invoice_id, ticked: !!tickedBecause, why: tickedBecause || "same operation file" }));
}

function typeOf(name) {
  const t = TYPES[name];
  if (!t) return null;
  return t;
}

/** A client's or supplier's name as people read it: the legal name first. */
function partyName(r) {
  return r.legal_name || r.name || r.trading_name || r.ref || null;
}

/** The party types: always planned as a request of several (batch.js), and their emails go with them unless the admin says otherwise. */
const PARTY_TYPES = ["client", "supplier", "lead"];

const { client, supplier, lead, dossier, costing, quotation, invoice, ...hidden } = RECORDS;
const { quote_request, ...papers } = PAPERS;

/**
 * Every type, in the order a request of several removes them: what holds the
 * others first, so a paper that goes with its client, its operation file or its
 * order is planned once, under it, and its own line says so (batch.js).
 */
const TYPES = { ...hidden, client, supplier, lead, dossier, quote_request, costing, quotation, invoice, ...papers, ...EVERYDAY };

/** How the console lists them. "person" is the one kind that is not a record (person.js). */
const GROUPS = [
  ["sales", "Sales", ["quote_request", "costing", "quotation", "deposit_invoice", "invoice", "contact_enquiry"]],
  ["operations", "Operations", ["dossier", "transit_order", "delivery_note", "extra_charge_simulation"]],
  ["buying", "Buying", ["purchase_request", "purchase_order", "goods_received_note", "supplier_invoice"]],
  ["money", "Money", ["cash_request", "regie_advance", "treasury_transfer", "debt_engagement", "reconciliation", "cash_count", "company_letter"]],
  ["people", "People", ["person", "hr_contract", "salary_advance_request"]],
  ["recruitment", "Recruitment", ["vacancy", "job_applicant", "talent_pool"]],
  ["time", "Time and Training", ["leave_request", "attendance_day", "appraisal_cycle", "training", "onboarding_checklist"]],
  ["planner", "Meetings and Tasks", ["meeting", "task", "calendar_event"]],
  ["fleet", "Fleet, Assets and Office", ["vehicle", "driver_license", "fleet_dispatch", "work_order", "asset", "office_expense"]],
  ["library", "Library and Chat", ["library_document", "comms_group"]],
  ["parties", "Clients and Suppliers", ["client", "supplier", "lead", "client_application", "client_document", "supplier_document", "entity_document"]],
];

/** The types a request may name: every one but the hidden root of a person with no sign-in. */
const RECORD_TYPES = Object.keys(TYPES).filter((k) => !TYPES[k].hidden);

module.exports = { TYPES, typeOf, INVOICE_KIND, LIMIT, PARTY_TYPES, RECORD_TYPES, GROUPS };
