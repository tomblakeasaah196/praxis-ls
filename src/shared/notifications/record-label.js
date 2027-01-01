/**
 * Record labels for notifications: what a person calls the thing, not its id.
 *
 * The bell read "An employee answered a query: Hr query 91ccc9ef." (owner,
 * 5 Dec 2026: "why not the name and query title or so"). An event carries an
 * entity_ref, `hr_query:<uuid>`, and the builders could only print its type and
 * the first eight characters of the id. HR cannot act on `91ccc9ef`. They can
 * act on "Aicha Ngono: Late arrival, 12 Oct".
 *
 * `resolve(client, entityRef)` reads ONE row and returns what the people who
 * receive the alert would say aloud:
 *
 *   noun   "Invoice"            what kind of record it is
 *   label  "FA-2026-0012"       the record: a reference, a name or a subject
 *   party  "Acme Logistics"     the other half of it: a client, a supplier, a post
 *   who    "Aicha Ngono"        the person it is about, where there is one
 *
 * What it cannot say (a deleted row, a paper that names nobody yet, a database
 * error) resolves to null and the caller says what kind of record it is
 * (`kindOf`), never the start of its id: "Cash request 467b08f1" named nothing to
 * the person who read it (APP-55). A label is an enrichment: the notification
 * must go out whether or not this works. A type that is not listed here is read
 * as the alert's email reads it (mail/records.js).
 *
 * WHY EVERY LOOKUP IS WRAPPED IN A SAVEPOINT. Event notifications are built on
 * the CALLER's transaction ("atomic with the change that triggered it"). In
 * Postgres a failed statement aborts the whole transaction, so one bad column
 * name here would not fail a label, it would roll back the invoice that was
 * being posted. The savepoint turns a failed lookup into a rolled-back lookup
 * and nothing else. Outside a transaction the SAVEPOINT itself errors (25P01),
 * which is the signal that no guard is needed, the same probe `db/tx.js` uses.
 *
 * THE REGISTRY keys on the REAL entity_ref prefix each module writes, verified
 * per entry against the module that emits it, and not on the CRUD registry's
 * `entity` string (see security/audit_ledger/entity-label.js for why that is
 * unreliable). Two things worth knowing:
 *   - credit notes are written as `invoice:<id>`: they are rows of `invoice`.
 *   - leave requests are written as `leave_allowance:<id>` but live in
 *     `leave_request`.
 * `tests/unit/record-label.test.js` replays the migrations and fails if any
 * table or column named below does not exist, which is the only thing standing
 * between a typo here and a silent fallback to the old text.
 *
 * DOSSIERS ARE READ THROUGH `dossier_visible`, never the base table. A DRAFT
 * file is half-typed wizard state, not a file anyone should be told about
 * (migration 0671, and tests/unit/dossier-draft-isolation.test.js, which fails
 * any module that reads `dossier` directly). The event fires when a file is
 * opened for real, so the view sees it; a draft simply keeps the short id.
 *
 * `from`, `pk` and the column expressions are constants in this file and never
 * built from input. Only the id is a query parameter, and it must be a UUID or
 * no query is sent.
 */
"use strict";

const { logger } = require("../../config/logger");
const unnumbered = require("../records/unnumbered-paper");
const { askedJoins, costedFor } = require("../records/costed-for");
const { moneyText } = require("../text/figures");

/** Who a quotation is for: its client, else the company that asked, else the lead. */
const QUOTED_TO = "COALESCE(NULLIF(c.name, ''), NULLIF(q.requester_company, ''), NULLIF(l.company_name, ''), NULLIF(l.contact_name, ''))";
const COSTING = { file: "dc", asked: "c", request: "q", lead: "l" };
const COSTED_FOR = costedFor(COSTING);

/** A role and, where it is one person's own access (`personal_user_id`), that person. */
const ROLE = "role t LEFT JOIN person_seen u ON u.user_id = t.personal_user_id";
const ROLE_NAME = "COALESCE(NULLIF(u.full_name, ''), t.name)";

const GOODS_RECEIVED = {
  noun: "Goods received note",
  from: "goods_received_note t",
  pk: "t.grn_id",
  label: "t.doc_number",
};

/**
 * type -> how to read one record's label.
 *   from   the table (alias `t`) and any joins, aliased so the column checker can read them
 *   pk     the id column in `from`
 *   label  the record (a reference, a name, a subject); null means "no label yet"
 *   draft  optional, what one that has no label yet is called after its noun:
 *          "for Acme", so the line reads "Quotation for Acme, SLAS-SQ-2026-0012"
 *   name   optional, `{ en, fr }`: the whole name of one that has no label yet,
 *          for a page that shows the record without its noun
 *   unlabelled  optional, the noun of one that has no label yet: "Draft costing" for Acme
 *   party  optional, the other party
 *   who    optional, the person it concerns
 *   label_fr  optional, the label in French, where it is a sentence the server keeps in both
 *   key    its id is a word and not a UUID
 */
const REGISTRY = {
  // Finance. `invoice` also holds credit notes.
  invoice: {
    noun: "Invoice",
    from: "invoice t LEFT JOIN client_master c ON c.client_id = t.client_id LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id",
    pk: "t.invoice_id",
    label: "t.doc_number",
    // Numbered when it is posted: its approver is asked about a draft.
    draft: "'for ' || NULLIF(c.name, '')",
    party: "CASE WHEN t.doc_number IS NULL THEN d.ref ELSE c.name END",
  },
  // Numbered once it is approved: its approver is asked about a draft (16115).
  bank_authorisation: {
    noun: "Bank letter",
    from: "company_letter t JOIN treasury_account ta ON ta.treasury_account_id = t.treasury_account_id",
    pk: "t.letter_id",
    label: "t.doc_number",
    draft: "'for ' || COALESCE(NULLIF(ta.bank_name, ''), ta.label)",
    party: "CASE WHEN t.doc_number IS NULL THEN NULL ELSE COALESCE(NULLIF(ta.bank_name, ''), ta.label) END",
  },
  dunning_letter: {
    noun: "Payment reminder",
    from: "company_letter t LEFT JOIN client_master c ON c.client_id = t.client_id",
    pk: "t.letter_id",
    label: "t.doc_number",
    draft: "'for ' || NULLIF(c.name, '')",
    party: "CASE WHEN t.doc_number IS NULL THEN NULL ELSE c.name END",
  },
  // Its approval and its signature go by its own name (SIG-08). Numbered when it
  // is posted: its approver is asked about a draft.
  credit_note: {
    noun: "Credit note",
    from: "invoice t LEFT JOIN client_master c ON c.client_id = t.client_id LEFT JOIN invoice o ON o.invoice_id = t.reverses_invoice_id",
    pk: "t.invoice_id",
    label: "t.doc_number",
    draft: "'for ' || NULLIF(c.name, '')",
    party: "CASE WHEN t.doc_number IS NULL THEN o.doc_number ELSE c.name END",
  },
  // The bills that support one, by the invoice's own id (16041).
  invoice_package: {
    noun: "Invoice package",
    from: "invoice t LEFT JOIN client_master c ON c.client_id = t.client_id",
    pk: "t.invoice_id",
    label: "t.doc_number",
    party: "c.name",
  },
  payment_receipt: {
    noun: "Payment receipt",
    from: "payment_receipt t LEFT JOIN client_master c ON c.client_id = t.client_id",
    pk: "t.receipt_id",
    label: "COALESCE(t.doc_number, to_char(t.received_on, 'DD/MM/YYYY'))",
    party: "c.name",
  },
  journal_entry: {
    noun: "Journal entry",
    from: "journal_entry t",
    pk: "t.entry_id",
    label: "t.entry_no",
    party: "left(t.description, 60)",
  },
  period: {
    noun: "Period",
    from: "accounting_period t",
    pk: "t.period_id",
    label: "t.code",
  },
  asset: {
    noun: "Asset",
    from: "asset t",
    pk: "t.asset_id",
    label: "t.tag",
    party: "t.label",
  },

  // Operations and sales
  dossier: {
    noun: "File",
    from: "dossier_visible t LEFT JOIN client_master c ON c.client_id = t.client_id",
    pk: "t.dossier_id",
    label: "t.ref",
    party: "c.name",
  },
  delivery_note: {
    noun: "Delivery note",
    from: "delivery_note t LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id LEFT JOIN client_master c ON c.client_id = d.client_id",
    pk: "t.delivery_note_id",
    label: "t.doc_number",
    // Numbered once approved (15754): the approver is asked about "Delivery note
    // for SLS-2027-0012, 2 containers".
    draft: unnumbered.after("delivery_note"),
    name: { en: unnumbered.nameOf("delivery_note"), fr: unnumbered.nameOf("delivery_note", "fr") },
    party: "CASE WHEN t.doc_number IS NOT NULL THEN t.consignee END",
  },
  transit_order: {
    noun: "Transit order",
    from: "transit_order t LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id LEFT JOIN client_master c ON c.client_id = d.client_id",
    pk: "t.transit_order_id",
    label: "t.ot_number",
    draft: unnumbered.after("transit_order"),
    name: { en: unnumbered.nameOf("transit_order"), fr: unnumbered.nameOf("transit_order", "fr") },
    party: "CASE WHEN t.ot_number IS NOT NULL THEN d.ref END",
  },
  lead: {
    noun: "Lead",
    from: "lead t",
    pk: "t.lead_id",
    label: "COALESCE(NULLIF(t.company_name, ''), t.contact_name)",
    party: "CASE WHEN NULLIF(t.company_name, '') IS NOT NULL THEN t.contact_name END",
  },
  contact_enquiry: {
    noun: "Enquiry",
    from: "contact_enquiry t",
    pk: "t.contact_enquiry_id",
    label: "t.name",
    party: "t.subject",
  },
  // Often for a prospect who is no client yet: the company that asked, or the
  // lead. Numbered once approved, so its approver is asked about a draft: it is
  // named by who it is for, and by the request it answers.
  quotation: {
    noun: "Quotation",
    from:
      "quotation t LEFT JOIN client_master c ON c.client_id = t.client_id " +
      "LEFT JOIN quote_request q ON q.quote_request_id = t.quote_request_id LEFT JOIN lead l ON l.lead_id = t.lead_id",
    pk: "t.quotation_id",
    label: "t.doc_number",
    draft: `'for ' || ${QUOTED_TO}`,
    party: `CASE WHEN t.doc_number IS NULL THEN q.public_ref ELSE ${QUOTED_TO} END`,
  },

  // Client portal
  client_request: {
    noun: "Client request",
    from:
      "client_request t LEFT JOIN client_master c ON c.client_id = t.client_id LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id " +
      "LEFT JOIN dictionary_ref dt ON dt.kind = 'DOCUMENT_TYPE' AND dt.code::text = t.doc_type_code",
    pk: "t.client_request_id",
    // A file nobody asked for has no title: it goes by the name of its type, never the type's code.
    label: "COALESCE(NULLIF(t.title, ''), NULLIF(dt.name_en, ''))",
    draft: "'from ' || NULLIF(c.name, '')",
    party: "CASE WHEN COALESCE(NULLIF(t.title, ''), NULLIF(dt.name_en, '')) IS NULL THEN d.ref ELSE c.name END",
  },
  payment_proof: {
    noun: "Proof of payment",
    from: "payment_proof t LEFT JOIN client_master c ON c.client_id = t.client_id",
    pk: "t.payment_proof_id",
    label: "c.name",
    party: "t.reference",
  },

  // Costing and cash
  // A change to a client, a supplier or one of the company's own entities,
  // waiting on its chain (Control audit A-06): "Party change 2cc4b85f is
  // awaiting your approval" named nothing. Its summary names the party and
  // what changes.
  party_change: {
    noun: "Change",
    from: "party_change_request t",
    pk: "t.change_request_id",
    label: "t.summary",
    label_fr: "t.summary_fr",
  },
  // An Account Opening Form application (15620): the company that applied.
  client_application: {
    noun: "Account opening",
    from: "client_application t",
    pk: "t.client_application_id",
    label: "t.ref",
    party: "t.company_name",
  },
  // On a file, or for a request that has no file yet. Numbered when it is
  // approved (D1, 31/12/2026): its approver is asked about a draft, named by who
  // it is for, "Draft costing for Acme".
  costing: {
    noun: "Costing",
    unlabelled: "Draft costing",
    from:
      "costing t LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id LEFT JOIN client_master dc ON dc.client_id = d.client_id " +
      askedJoins("t.quote_request_id", COSTING),
    pk: "t.costing_id",
    label: "t.doc_number",
    draft: `'for ' || ${COSTED_FOR}`,
    name: {
      en: `COALESCE('Draft costing for ' || ${COSTED_FOR}, 'Draft costing')`,
      fr: `COALESCE('Chiffrage en brouillon pour ' || ${COSTED_FOR}, 'Chiffrage en brouillon')`,
    },
    party: `CASE WHEN t.doc_number IS NULL THEN COALESCE(d.ref, q.public_ref) ELSE COALESCE(${COSTED_FOR}, d.ref, q.public_ref) END`,
  },
  cash_request: {
    // Numbered when it is approved. Until then: "Payment request for
    // SLAS-OPS-2026-0001, 250,000 XAF", or who or what it pays when it has no file.
    noun: "Payment request",
    from: "cash_request t LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id",
    pk: "t.cash_request_id",
    label: "t.doc_number",
    draft: "'for ' || COALESCE(d.ref, NULLIF(t.beneficiary, ''), NULLIF(left(t.overhead_justification, 60), ''), 'the office')",
    party: "CASE WHEN t.doc_number IS NOT NULL THEN t.beneficiary END",
    unnumbered: { amount: "t.amount", currency: "t.currency" },
  },
  // Numbered when it is approved. Until then: "Treasury transfer from Main Bank to Office Cash".
  treasury_transfer: {
    noun: "Treasury transfer",
    from:
      "treasury_transfer t LEFT JOIN treasury_account s ON s.treasury_account_id = t.source_account_id " +
      "LEFT JOIN treasury_account g ON g.treasury_account_id = t.target_account_id",
    pk: "t.treasury_transfer_id",
    label: "t.doc_number",
    draft: unnumbered.after("treasury_transfer"),
    name: { en: unnumbered.nameOf("treasury_transfer"), fr: unnumbered.nameOf("treasury_transfer", "fr") },
    party: "CASE WHEN t.doc_number IS NOT NULL THEN concat_ws(' → ', s.label, g.label) END",
  },
  dossier_reconciliation: {
    noun: "Reconciliation",
    from:
      "dossier_reconciliation t JOIN dossier_visible d ON d.dossier_id = t.dossier_id " +
      "LEFT JOIN client_master c ON c.client_id = d.client_id",
    pk: "t.reconciliation_id",
    label: "d.ref",
    party: "c.name",
  },

  // Procurement
  goods_received_note: GOODS_RECEIVED,
  // The same note by the name its paper is approved under (SIG-08), then the
  // others made of what has already happened.
  goods_received: GOODS_RECEIVED,
  proforma_advance: {
    noun: "Advance receipt",
    from: "advance t LEFT JOIN client_master c ON c.client_id = t.client_id",
    pk: "t.advance_id",
    label: "COALESCE(t.doc_number, to_char(t.received_on, 'DD/MM/YYYY'))",
    party: "c.name",
  },
  grn: {
    noun: "Warehouse receipt",
    from: "grn_inbound t LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id",
    pk: "t.grn_inbound_id",
    label: "COALESCE(t.doc_number, to_char(t.created_at, 'DD/MM/YYYY'))",
    party: "d.ref",
  },
  cycle_count_sheet: {
    noun: "Stock count",
    from: "cycle_count t",
    pk: "t.cycle_count_id",
    label: "COALESCE(t.doc_number, to_char(t.created_at, 'DD/MM/YYYY'))",
  },
  trip_sheet: {
    noun: "Trip sheet",
    from: "fleet_dispatch t LEFT JOIN vehicle v ON v.vehicle_id = t.vehicle_id",
    pk: "t.fleet_dispatch_id",
    label: "COALESCE(t.doc_number, to_char(t.check_out_at, 'DD/MM/YYYY'), to_char(t.created_at, 'DD/MM/YYYY'))",
    party: "v.registration",
  },
  work_order: {
    noun: "Work order",
    from: "work_order t LEFT JOIN vehicle v ON v.vehicle_id = t.vehicle_id",
    pk: "t.work_order_id",
    label: "COALESCE(t.doc_number, to_char(t.opened_on, 'DD/MM/YYYY'))",
    party: "v.registration",
  },
  purchase_order: {
    noun: "Purchase order",
    from: "purchase_order t LEFT JOIN supplier_master s ON s.supplier_id = t.supplier_id",
    pk: "t.po_id",
    label: "t.doc_number",
    draft: unnumbered.after("purchase_order"),
    name: { en: unnumbered.nameOf("purchase_order"), fr: unnumbered.nameOf("purchase_order", "fr") },
    party: "CASE WHEN t.doc_number IS NOT NULL THEN COALESCE(NULLIF(s.name, ''), t.supplier_name) END",
  },
  purchase_request: {
    noun: "Purchase request",
    from: "purchase_request t LEFT JOIN person_seen u ON u.user_id = t.requested_by",
    pk: "t.pr_id",
    label: "t.doc_number",
    draft: unnumbered.after("purchase_request"),
    name: { en: unnumbered.nameOf("purchase_request"), fr: unnumbered.nameOf("purchase_request", "fr") },
    party: "CASE WHEN t.doc_number IS NOT NULL THEN u.full_name END",
  },
  supplier_invoice: {
    noun: "Supplier invoice",
    from: "supplier_invoice t LEFT JOIN supplier_master s ON s.supplier_id = t.supplier_id LEFT JOIN dossier_visible d ON d.dossier_id = t.dossier_id",
    pk: "t.supplier_invoice_id",
    label: "COALESCE(t.doc_number, NULLIF(t.supplier_ref, ''))",
    draft: "'from ' || NULLIF(s.name, '')",
    party: "CASE WHEN COALESCE(t.doc_number, NULLIF(t.supplier_ref, '')) IS NULL THEN d.ref ELSE s.name END",
  },

  // HR
  payroll_run: {
    noun: "Payroll run",
    from: "payroll_run t",
    pk: "t.payroll_run_id",
    label: "t.period_code",
  },
  // Written `leave_allowance:<id>`; the row is a leave_request.
  leave_allowance: {
    noun: "Leave request",
    from:
      "leave_request t LEFT JOIN staff_seen e ON e.employee_id = t.employee_id " +
      "LEFT JOIN leave_type lt ON lt.leave_type_id = t.leave_type_id",
    pk: "t.leave_request_id",
    label: "e.full_name",
    party: "COALESCE(lt.name, CASE lower(t.kind) WHEN 'mission' THEN 'Mission' ELSE 'Leave' END) || ', ' || lower(t.status)",
    who: "e.full_name",
  },
  hr_contract: {
    noun: "Contract",
    from: "hr_contract t LEFT JOIN staff_seen e ON e.employee_id = t.employee_id",
    pk: "t.hr_contract_id",
    label: "e.full_name",
    party: "CASE WHEN t.doc_number IS NULL THEN lower(t.status) ELSE t.doc_number || ', ' || lower(t.status) END",
    who: "e.full_name",
  },
  // The same row, as the vault and the signature chain write it.
  employment_contract: {
    noun: "Contract",
    from: "hr_contract t LEFT JOIN staff_seen e ON e.employee_id = t.employee_id",
    pk: "t.hr_contract_id",
    label: "e.full_name",
    party: "t.doc_number",
    who: "e.full_name",
  },
  hr_query: {
    noun: "Query",
    from: "hr_query t LEFT JOIN staff_seen e ON e.employee_id = t.employee_id",
    pk: "t.hr_query_id",
    label: "t.subject",
    who: "e.full_name",
  },
  hr_sanction: {
    noun: "Sanction",
    from: "hr_sanction t LEFT JOIN staff_seen e ON e.employee_id = t.employee_id",
    pk: "t.hr_sanction_id",
    label: "e.full_name",
    party: "lower(t.type)",
    who: "e.full_name",
  },

  // Control. A change to what a role may do is written `role:<id>`, or
  // `permission:<id>` when one line of it changed; either way the watchers know
  // the role by its name (PPL-14), and one person's own access by the person.
  // `user_capability:<id>` holds the person's id.
  role: { noun: "Role", from: ROLE, pk: "t.role_id", label: ROLE_NAME },
  iam_role: { noun: "Role", from: ROLE, pk: "t.role_id", label: ROLE_NAME },
  permission: { noun: "Role", from: `${ROLE} JOIN permission pm ON pm.role_id = t.role_id`, pk: "pm.permission_id", label: ROLE_NAME },
  user_capability: {
    noun: "User",
    from: "app_user t",
    pk: "t.user_id",
    label: "COALESCE(NULLIF(t.full_name, ''), t.email::text)",
    who: "NULLIF(t.full_name, '')",
  },

  // What a role may not read: the role. The field is a code.
  field_visibility: { noun: "Hidden field", from: `${ROLE} JOIN field_visibility fv ON fv.role_id = t.role_id`, pk: "fv.field_visibility_id", label: ROLE_NAME },
  // What an address sends, by its name on the settings screen: its id is a code.
  mail_send_point: { noun: "Sending address", from: "mail_send_point t", pk: "t.send_point_key", key: true, label: "t.label_en", label_fr: "t.label_fr" },
  // A mailbox, by its address: who may read it is a matter for the watchers.
  email_connection: { noun: "Mailbox", from: "email_connection t", pk: "t.email_connection_id", label: "t.email_address::text" },

  // Fleet. Written `incident:<id>`; the row is a fleet_incident.
  incident: {
    noun: "Incident",
    from: "fleet_incident t LEFT JOIN vehicle v ON v.vehicle_id = t.vehicle_id",
    pk: "t.fleet_incident_id",
    label: "v.registration",
    party: "left(t.description, 60)",
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "invoice:<uuid>" -> { type, id }. A reference can nest another one, as the
 * reconciliation does when the sheet is not stored yet ("dossier_reconciliation:
 * dossier:<uuid>"): the inner reference is the one that names a row.
 */
function parseRef(entityRef) {
  let s = String(entityRef || "");
  let parsed = null;
  for (let depth = 0; depth < 3; depth += 1) {
    const i = s.indexOf(":");
    if (i <= 0 || i === s.length - 1) break;
    parsed = { type: s.slice(0, i), id: s.slice(i + 1) };
    if (!/^[a-z_]+:/i.test(parsed.id)) break;
    s = parsed.id;
  }
  return parsed;
}

/** The SELECT for one registry entry. Exported for the schema test. */
function buildSql(entry) {
  const label = entry.draft ? `COALESCE((${entry.label})::text, ${entry.draft})` : `(${entry.label})`;
  return (
    `SELECT ${label}::text AS label, ` +
    `${entry.party ? `(${entry.party})::text` : "NULL::text"} AS party, ` +
    `${entry.who ? `(${entry.who})::text` : "NULL::text"} AS who${entry.draft ? `, (${entry.label}) IS NULL AS unlabelled` : ""}${entry.label_fr ? `, (${entry.label_fr})::text AS label_fr` : ""} ` +
    (entry.unnumbered ? `, CASE WHEN (${entry.label}) IS NULL THEN ${entry.unnumbered.amount} END AS amount, ${entry.unnumbered.currency} AS currency ` : "") +
    `FROM ${entry.from} WHERE ${entry.pk} = $1 LIMIT 1`
  );
}

/** Run `fn` so that a failure rolls back only itself. See the header. */
async function guarded(client, fn) {
  let inTransaction = false;
  try {
    await client.query("SAVEPOINT praxis_record_label");
    inTransaction = true;
  } catch {
    // 25P01 "SAVEPOINT can only be used in transaction blocks": autocommit, so
    // a failed lookup aborts nothing and needs no guard.
    inTransaction = false;
  }
  try {
    const out = await fn();
    if (inTransaction) await client.query("RELEASE SAVEPOINT praxis_record_label");
    return out;
  } catch (err) {
    if (inTransaction) {
      try {
        await client.query("ROLLBACK TO SAVEPOINT praxis_record_label");
      } catch {
        /* @silent:teardown the connection is already unusable; the original error is the useful one */
      }
    }
    logger.warn({ err: err && err.message }, "[record-label] lookup failed, the notification keeps the short id");
    return null;
  }
}

const clean = (v) => {
  const s = v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim();
  return s || null;
};

/**
 * The label of the record `entityRef` points at, or null. `draft`: it has no
 * number yet, so its label only makes sense after its noun ("for Acme").
 * @returns {Promise<{ noun: string, label: string, party: string|null, who: string|null, draft?: true } | null>}
 */
async function resolve(client, entityRef) {
  const parsed = parseRef(entityRef);
  if (!parsed) return null;
  const entry = REGISTRY[parsed.type];
  if (!UUID.test(parsed.id) && !(entry && entry.key)) return null;
  if (!client || typeof client.query !== "function") return null;
  if (!entry) return asItsEmailSays(client, entityRef);
  return guarded(client, async () => {
    const { rows } = await client.query(buildSql(entry), [parsed.id]);
    const row = rows && rows[0];
    const label = row ? clean(row.label) : null;
    if (!label) return null;
    return {
      noun: (row.unlabelled && entry.unlabelled) || entry.noun,
      label,
      // How much, for a record that has no number to be told apart by.
      party: clean(row.party) || (Number(row.amount) > 0 ? moneyText(row.amount, row.currency) : null),
      who: clean(row.who),
      ...(row.unlabelled ? { draft: true } : {}),
      ...(clean(row.label_fr) ? { label_fr: clean(row.label_fr) } : {}),
    };
  });
}

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** A type only the emails know (mail/records.js): a cash count, a transfer, a loan, a tax declaration. */
async function asItsEmailSays(client, entityRef) {
  const records = require("./mail/records");
  const record = await records.read(client, entityRef);
  if (!record) return null;
  const card = records.card(record, require("./mail/format").kit("en"));
  const names = [card.reference, card.title, card.who, card.client].map(clean).filter((v, i, all) => v && all.indexOf(v) === i);
  if (!names.length) return null;
  return { noun: kindOf(entityRef), label: names[0], party: names[1] || null, who: clean(card.who) };
}

/** The kind of record, as its email names it: `{ a: ["a payment request", "une demande de décaissement", …], f }`, or null. */
const nounOf = (entityRef) => require("./mail/records").nounOf(entityRef);

/** What kind of record a reference points at, as a person says it: "Payment request". "" for no reference. */
function kindOf(entityRef) {
  const { type } = parseRef(entityRef) || { type: String(entityRef || "") };
  if (!type) return "";
  if (REGISTRY[type]) return REGISTRY[type].noun;
  const noun = nounOf(entityRef);
  return capital(noun ? noun.a[0].replace(/^an? /, "") : type.replace(/_/g, " "));
}

/** A number somebody would say aloud ("PR-1042"), never an id or a code ("auth.invitation"). */
const isNumber = (id) => /\d/.test(id) && /^[A-Z0-9]+([-/][A-Z0-9]+)*$/i.test(id) && !UUID.test(id) && !/^[0-9a-f]{8,}$/i.test(id);

/** What is said of a record that cannot be read: its kind, with its number when the reference is one. Never its id. */
function fallbackRef(entityRef) {
  const parsed = parseRef(entityRef);
  return [kindOf(entityRef), parsed && isNumber(parsed.id) ? parsed.id : ""].filter(Boolean).join(" ");
}

/** "FA-2026-0012, Acme Logistics": the record and its other party, no noun. */
function describe(resolved) {
  if (!resolved) return "";
  return resolved.party ? `${resolved.label}, ${resolved.party}` : resolved.label;
}

/** The same where nothing before it says what the record is: "Payment request for Acme" until it has a number. */
const named = (resolved) => (resolved && resolved.draft ? `${resolved.noun} ${describe(resolved)}` : describe(resolved));

module.exports = { REGISTRY, UUID, parseRef, guarded, buildSql, resolve, kindOf, nounOf, fallbackRef, describe, named };
