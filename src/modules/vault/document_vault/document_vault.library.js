/**
 * The Documents library (MOD-64): what each vault row IS, what it is CALLED and
 * WHO may read it, as SQL the list, one document, ⌘K and the AI all share.
 *
 * ── WHY ONE PLACE ───────────────────────────────────────────────────────────
 *
 * Before this, the register listed every row of `document_vault` to anyone
 * holding MOD-64 view, under its raw `doc_type` and `entity_ref`
 * ("email_message:f172f236…", "vacancy:4a73…"), and opening one accepted MOD-64
 * view as a key to every department: an operations clerk granted the vault for
 * shipping paperwork could list and download a colleague's payslip. Reading one
 * document already followed the record's module (SEC-M3); listing did not.
 *
 * Now the list, one document, the search box and the assistant ask the same
 * question, `readable(reach)`, so they cannot disagree about what a person may
 * see. The rule (owner decision, 4 Dec 2026):
 *
 *   - the CEO reads everything but a private document;
 *   - the uploader reads what they uploaded;
 *   - a PRIVATE document (a certified conversation, PRIVATE_PREFIXES) is read by
 *     the person who asked for it and by nobody else, the CEO included;
 *   - a MAIL attachment is read by whoever may read that message (mailbox owner
 *     or member, and the thread's own visibility), a draft's by its author,
 *     and by a holder of Full on the vault (MOD-64 delete: owner decision
 *     10/12/2026, tracker DOC-06);
 *   - a PERSONAL document (payslip, contract, staff file, CV) is read through
 *     its own module's grant, or by the employee it is about. Never through the
 *     vault administrator's grant;
 *   - anything else is read through its own module's grant, or by a vault
 *     administrator (MOD-64 APPROVE). MOD-64 view opens the screen, not the
 *     files, and MOD-64 edit uploads: everyone may file a document, and sees
 *     what they filed, without seeing every other party's bank letter. Until
 *     10/12/2026 the administrator was MOD-64 edit, which all 17 roles on the
 *     first tenant held, so the rule above was a rule for nobody (DOC-06).
 *
 * ── WHAT A ROW IS CALLED ────────────────────────────────────────────────────
 *
 * `entity_ref` is `<prefix>:<record id>`. RECORDS says, for each prefix, which
 * record that is, its number and its party (client, supplier, employee,
 * account), so a row reads "Final Invoice FAC-2026-0142 · Dangote Cement" or
 * "Payslip Nov 2026 · Jean Mbarga". An upload with no record keeps the name
 * its file had.
 *
 * Every expression here is SQL over `dv` (the vault row) and `r` (its parsed
 * reference: `r.p` the prefix, `r.rid` the record id or NULL). A record id is
 * only cast when it looks like a uuid, inside a CASE, so a slot name or an
 * epoch never reaches a cast.
 */
"use strict";
const identityCache = require("../../../shared/cache/identity-cache");
const { DOC_TYPES } = require("./document_vault.types");
// The mailbox's own thread rule, never a copy of it.
const mailVisibility = require("../../mail/triage/visibility");
// What a picture in an email is, decided once for mail and the library (DOC-01, DOC-02).
const decorative = require("../../mail/mail/decorative");

/**
 * The vault's own grant. `approve` on it reads every business document; `full`
 * (the only level holding `delete`) also reads every mail attachment.
 */
const ADMIN_MODULE = "MOD-64";

/** The parsed reference, joined once per row. */
const REF_JOIN = `CROSS JOIN LATERAL (
    SELECT split_part(COALESCE(dv.entity_ref, ''), ':', 1) AS p,
           CASE WHEN substring(split_part(COALESCE(dv.entity_ref, ''), ':', 2)
                               FROM '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}') IS NOT NULL
                THEN substring(split_part(dv.entity_ref, ':', 2) FROM '^[0-9a-fA-F-]{36}')::uuid END AS rid
  ) r`;

/** The records and the kinds of paper that state somebody's pay. */
const PAY = { records: ["hr_contract", "employment_contract", "payslip"], types: ["EMPLOYMENT_CONTRACT", "PAYSLIP"] };
const listed = (words) => words.map((w) => `'${w}'`).join(", ");

/** The same rule as STATES_PAY for a paper that is not a file yet: one about to be sent. */
const statesPay = ({ docType = null, entityRef = null }) =>
  PAY.types.includes(docType) || PAY.records.includes(String(entityRef || "").split(":")[0]);

/**
 * Does this file state somebody's pay? A contract in its generated PDF, its
 * signed copy filed on the person, and a payslip (PEO-07, PAY-58). The one copy
 * of the rule: the library reads it, and so does the employee's own record. A
 * file of no known type gives NULL: both refuse it.
 */
const STATES_PAY = `(r.p IN (${listed(PAY.records)})
    OR dv.doc_type IN (${listed(PAY.types)})
    OR EXISTS (SELECT 1 FROM hr_contract hc WHERE hc.pdf_vault_id = dv.doc_id)
    OR EXISTS (SELECT 1 FROM employee_document ed
                 JOIN party_document_type pt ON pt.document_type_id = ed.document_type_id
                WHERE ed.vault_id = dv.doc_id AND pt.code = 'EMP_SIGNED_CONTRACT'))`;

/** A pay period code ("2026-11") as a person reads it ("Nov 2026"). */
const period = (col) =>
  `CASE WHEN ${col} ~ '^[0-9]{4}-[0-9]{2}$' THEN to_char(to_date(${col}, 'YYYY-MM'), 'Mon YYYY') ELSE ${col} END`;

const CLIENT = (col) => `LEFT JOIN client_master c ON c.client_id = ${col}`;
const SUPPLIER = (col) => `LEFT JOIN supplier_master s ON s.supplier_id = ${col}`;
const EMPLOYEE = (col) => `LEFT JOIN staff_seen e ON e.employee_id = ${col}`;
const VIA_DOSSIER = (col) => `LEFT JOIN dossier d ON d.dossier_id = ${col} LEFT JOIN client_master c ON c.client_id = d.client_id`;

/**
 * What each reference prefix points at. `from` is the record's table aliased `x`
 * (plus its joins), `pk` its key; `number`, `party` and `employee` are SQL over
 * those aliases. `owners` are the modules whose `view` grant reads a row of
 * this prefix when its doc_type does not say (uploads, untyped files).
 * `personal` marks a record about one person.
 */
const RECORDS = {
  invoice:           { from: `invoice x ${CLIENT("x.client_id")}`, pk: "x.invoice_id", number: "x.doc_number", party: "c.name", entity: "x.entity_id", owners: ["MOD-51"] },
  final_invoice:     { same: "invoice" },
  credit_note:       { same: "invoice" },
  advance:           { from: `advance x ${CLIENT("x.client_id")}`, pk: "x.advance_id", party: "c.name", owners: ["MOD-50"] },
  proforma_advance:  { same: "advance" },
  deposit_invoice:   { from: `deposit_invoice x ${CLIENT("x.client_id")}`, pk: "x.deposit_invoice_id", number: "x.doc_number", party: "c.name", entity: "x.entity_id", owners: ["MOD-50", "MOD-27"] },
  payment_receipt:   { from: `payment_receipt x ${CLIENT("x.client_id")}`, pk: "x.receipt_id", party: "c.name", owners: ["MOD-52"] },
  quotation:         { from: `quotation x ${CLIENT("x.client_id")}`, pk: "x.quotation_id", number: "x.doc_number", party: "c.name", entity: "x.entity_id", owners: ["MOD-27"] },
  pro_forma:         { same: "quotation" },
  purchase_order:    { from: `purchase_order x ${SUPPLIER("x.supplier_id")}`, pk: "x.po_id", number: "x.doc_number", party: "COALESCE(s.name, x.supplier_name)", entity: "x.entity_id", owners: ["MOD-60"] },
  purchase_request:  { from: "purchase_request x LEFT JOIN person_seen u ON u.user_id = x.requested_by", pk: "x.pr_id", number: "x.doc_number", party: "u.full_name", owners: ["MOD-62"] },
  supplier_invoice:  { from: `supplier_invoice x ${SUPPLIER("x.supplier_id")}`, pk: "x.supplier_invoice_id", number: "x.doc_number", party: "s.name", entity: "x.entity_id", owners: ["MOD-61"] },
  goods_received_note: {
    from: `goods_received_note x LEFT JOIN purchase_order po ON po.po_id = x.po_id ${SUPPLIER("po.supplier_id")}`,
    pk: "x.grn_id", number: "x.doc_number", party: "COALESCE(s.name, po.supplier_name)", entity: "x.entity_id", owners: ["MOD-61"],
  },
  goods_received:    { same: "goods_received_note" },
  cash_request:      { from: "cash_request x LEFT JOIN person_seen u ON u.user_id = x.requested_by", pk: "x.cash_request_id", number: "x.doc_number", party: "COALESCE(NULLIF(x.beneficiary, ''), u.full_name)", owners: ["MOD-49"] },
  cash_payment_receipt: {
    from: "cash_request_payment x JOIN cash_request cr ON cr.cash_request_id = x.cash_request_id LEFT JOIN person_seen u ON u.user_id = cr.requested_by",
    pk: "x.cash_request_payment_id", number: "cr.doc_number", party: "COALESCE(NULLIF(cr.beneficiary, ''), u.full_name)", owners: ["MOD-49"],
  },
  regie_advance:     { from: "regie_advance x LEFT JOIN person_seen u ON u.user_id = x.holder_user_id", pk: "x.regie_advance_id", number: "x.doc_number", party: "u.full_name", entity: "x.entity_id", owners: ["MOD-49"] },
  costing:           { from: `costing x ${VIA_DOSSIER("x.dossier_id")}`, pk: "x.costing_id", number: "x.doc_number", party: "c.name", owners: ["MOD-46"] },
  delivery_note:     { from: `delivery_note x ${VIA_DOSSIER("x.dossier_id")}`, pk: "x.delivery_note_id", number: "x.doc_number", party: "COALESCE(c.name, x.consignee)", entity: "x.entity_id", owners: ["MOD-32"] },
  delivery_summary:  { from: "dossier x LEFT JOIN client_master c ON c.client_id = x.client_id", pk: "x.dossier_id", number: "x.ref", party: "c.name", entity: "x.entity_id", owners: ["MOD-32"] },
  transit_order:     { from: `transit_order x ${VIA_DOSSIER("x.dossier_id")}`, pk: "x.transit_order_id", number: "x.ot_number", party: "c.name", entity: "x.entity_id", owners: ["MOD-30"] },
  extra_charges:     { from: `dossier x ${CLIENT("x.client_id")}`, pk: "x.dossier_id", number: "x.ref", party: "c.name", entity: "x.entity_id", owners: ["MOD-29"] },
  extra_charge_simulation: { from: `extra_charge_simulation x ${VIA_DOSSIER("x.dossier_id")}`, pk: "x.extra_charge_simulation_id", number: "d.ref", party: "c.name", owners: ["MOD-28"] },
  reconciliation:    { from: "reconciliation x LEFT JOIN treasury_account t ON t.treasury_account_id = x.treasury_account_id", pk: "x.reconciliation_id", number: "x.doc_number", party: "t.label", entity: "x.entity_id", owners: ["MOD-09"] },
  cash_count:        { from: "cash_count x LEFT JOIN treasury_account t ON t.treasury_account_id = x.treasury_account_id", pk: "x.cash_count_id", number: "to_char(x.counted_on, 'DD/MM/YYYY')", party: "t.label", entity: "x.entity_id", owners: ["MOD-09"] },
  // Their signed files go by the type of the paper, as every signature does.
  bank_reconciliation: { same: "reconciliation" },
  cash_count_sheet:    { same: "cash_count" },
  reconciliation_statement: {
    from: `dossier_reconciliation x ${VIA_DOSSIER("x.dossier_id")}`, pk: "x.reconciliation_id", number: "d.ref", party: "c.name", owners: ["MOD-76"],
  },
  comms_group:       { from: `comms_group x ${CLIENT("x.client_id")}`, pk: "x.group_id", number: "x.name", party: "c.name", owners: [] },
  payslip: {
    from: `payroll_run_item x JOIN payroll_run pr ON pr.payroll_run_id = x.payroll_run_id ${EMPLOYEE("x.employee_id")}`,
    pk: "x.payroll_run_item_id", number: period("pr.period_code"), party: "e.full_name", employee: "x.employee_id", entity: "pr.entity_id",
    owners: ["MOD-17"], personal: true,
  },
  salary_advance_agreement: {
    from: `salary_advance_request x ${EMPLOYEE("x.employee_id")}`, pk: "x.salary_advance_request_id", number: "x.doc_number",
    party: "COALESCE(e.full_name, x.employee_name)", employee: "x.employee_id", entity: "x.entity_id", owners: ["MOD-17"], personal: true,
  },
  salary_advance_request: { same: "salary_advance_agreement" },
  salary_advance: {
    from: `salary_advance x ${EMPLOYEE("x.employee_id")}`, pk: "x.salary_advance_id", number: "x.legal_ref",
    party: "e.full_name", employee: "x.employee_id", entity: "x.entity_id", owners: ["MOD-17"], personal: true,
  },
  hr_contract: {
    from: `hr_contract x ${EMPLOYEE("x.employee_id")}`, pk: "x.hr_contract_id", number: "x.doc_number",
    party: "e.full_name", employee: "x.employee_id", entity: "x.entity_id", owners: ["MOD-12"], personal: true,
  },
  employment_contract: { same: "hr_contract" },
  employee: {
    from: "employee x", pk: "x.employee_id",
    number: "(SELECT ed.document_number FROM employee_document ed WHERE ed.vault_id = dv.doc_id LIMIT 1)",
    expires: "(SELECT ed.expires_on FROM employee_document ed WHERE ed.vault_id = dv.doc_id LIMIT 1)",
    party: "x.full_name", employee: "x.employee_id", entity: "x.entity_id",
    // HR first: the first owner decides the area, and a staff paper is HR's
    // (Library audit D-03, owner decision D2). Either grant still reads it.
    owners: ["MOD-12", "MOD-02"], personal: true,
  },
  applicant:         { from: "job_applicant x", pk: "x.applicant_id", party: "x.full_name", owners: ["MOD-11"], personal: true },
  // A CV is filed against the vacancy it answered (or the open application),
  // so its person is found from the applicant who holds this very file.
  vacancy: {
    from: "vacancy x", pk: "x.vacancy_id", number: "x.title", entity: "x.entity_id",
    party: "(SELECT ja.full_name FROM job_applicant ja WHERE ja.cv_vault_id = dv.doc_id ORDER BY ja.created_at DESC LIMIT 1)",
    owners: ["MOD-11"], personal: true,
  },
  careers: {
    party: "(SELECT ja.full_name FROM job_applicant ja WHERE ja.cv_vault_id = dv.doc_id ORDER BY ja.created_at DESC LIMIT 1)",
    owners: ["MOD-11"], personal: true,
  },
  client_document:   { from: `client_document x ${CLIENT("x.client_id")}`, pk: "x.document_id", number: "x.document_number", party: "c.name", expires: "x.expires_on", owners: ["MOD-03"] },
  supplier_document: { from: `supplier_document x ${SUPPLIER("x.supplier_id")}`, pk: "x.document_id", number: "x.document_number", party: "s.name", expires: "x.expires_on", owners: ["MOD-04"] },
  entity_document: {
    from: "entity_document x LEFT JOIN corporate_entity ce ON ce.entity_id = x.entity_id", pk: "x.document_id",
    number: "COALESCE(x.document_number, x.title)", party: "ce.legal_name", entity: "x.entity_id", expires: "x.expires_on", owners: ["MOD-01"],
  },
  treasury_account_document: {
    from: "treasury_account_document x LEFT JOIN treasury_account t ON t.treasury_account_id = x.treasury_account_id", pk: "x.document_id",
    number: "COALESCE(x.document_number, x.title)", party: "t.label", owners: ["MOD-09"],
  },
  dossier:           { from: `dossier x ${CLIENT("x.client_id")}`, pk: "x.dossier_id", number: "x.ref", party: "c.name", entity: "x.entity_id", owners: ["MOD-29"] },
  client_request:    { from: `client_request x ${CLIENT("x.client_id")}`, pk: "x.client_request_id", number: "x.title", party: "c.name", owners: ["MOD-29", "MOD-03"] },
  payment_proof:     { from: `payment_proof x ${CLIENT("x.client_id")}`, pk: "x.payment_proof_id", number: "x.reference", party: "c.name", owners: ["MOD-52", "MOD-29"] },
  client:            { from: "client_master x", pk: "x.client_id", party: "x.name", entity: "x.entity_id", owners: ["MOD-03"] },
  supplier:          { from: "supplier_master x", pk: "x.supplier_id", party: "x.name", entity: "x.entity_id", owners: ["MOD-04"] },
  training:          { from: "training x", pk: "x.training_id", number: "x.title", owners: ["MOD-18"] },
  meeting:           { from: `meeting x ${CLIENT("x.client_id")}`, pk: "x.meeting_id", number: "x.subject", party: "c.name", owners: ["MOD-21"] },
  quote_request:     { from: "quote_request x", pk: "x.quote_request_id", number: "x.public_ref", party: "COALESCE(NULLIF(x.requester_company, ''), x.requester_name)", entity: "x.entity_id", owners: ["MOD-20"] },
  sop_document:      { from: "sop_document x", pk: "x.sop_document_id", number: "x.title", owners: ["MOD-16"] },
  comms_certificate: { from: "comms_certificate x", pk: "x.certificate_id", number: "x.number", party: "x.conversation_name", entity: "x.entity_id", owners: [] },
};

/**
 * Records whose file is read by the person who made it and by NOBODY else: not
 * a vault administrator, not the CEO. A certified conversation is other
 * people's private messages, and only somebody in the conversation may ask for
 * one (owner decision, 24/12/2026: "Only people in it"). Whoever holds the PDF
 * can hand it on; the vault does not do it for them. Nor is it removed: it is
 * the copy a reprint and the public check are compared with.
 */
const PRIVATE_PREFIXES = ["comms_certificate"];
/** Whether a vault row is one of those, from its `entity_ref`. */
const isPrivate = (doc) => PRIVATE_PREFIXES.includes(String((doc && doc.entity_ref) || "").split(":")[0]);

/** Personal documents by type, whatever reference they were filed under. */
const PERSONAL_TYPES = [
  "PAYSLIP", "EMPLOYMENT_CONTRACT", "SALARY_ADVANCE_AGREEMENT", "PAYROLL_DEDUCTION_EVIDENCE", "LEAVE_EVIDENCE",
  "CV", "CANDIDATE_DOCUMENT", "EMPLOYEE_DOCUMENT",
];

/** Mail: read by who may read the message, never by the vault administrator. */
const MAIL_PREFIXES = ["email_message", "email_draft", "email_attachment", "email_thread", "email_certified_copy"];

/**
 * Files that are not documents anyone looks for: website pictures, chat media,
 * signature scans waiting to be bound, uploads not yet claimed by a record.
 * They stay where they belong; the library does not list them.
 */
const OTHER_TYPES = [
  decorative.INLINE_DOC_TYPE,
  "COMMS_ATTACHMENT", "WET_SIGNATURE_SCAN", "QUOTE_ATTACHMENT", "ENQUIRY_ATTACHMENT", "ENQUIRY_REPLY_ATTACHMENT",
  "SITE_MEDIA", "INSIGHT_MEDIA", "SERVICE_TYPE_MEDIA", "SUCCESS_STORY_MEDIA",
  // Printed for the day and never filed.
  "ORG_CHART", ...Object.keys(DOC_TYPES).filter((code) => DOC_TYPES[code].module === "vault/report"),
];
/** Reports that say what was earned (`margin` in document_vault.types.js). */
const MARGIN_TYPES = Object.keys(DOC_TYPES).filter((code) => DOC_TYPES[code].margin);
const OTHER_PREFIXES = ["mail_inline", "client_chat", "contact_enquiry", "site_leader", "site_partner", "site_credential", "site_image", "insight_article", "success_story"];

/**
 * The library's areas, from the owning module's number, in the order the shell
 * shows them. `Mail` is its own tab, not an area of business documents.
 */
const AREAS = [
  { key: "company", label: "Company", label_fr: "Société", from: 1, to: 10 },
  { key: "hr", label: "HR", label_fr: "RH", from: 11, to: 19 },
  { key: "sales", label: "Sales", label_fr: "Ventes", from: 20, to: 28 },
  { key: "operations", label: "Operations", label_fr: "Opérations", from: 29, to: 45 },
  { key: "finance", label: "Finance", label_fr: "Finance", from: 46, to: 59 },
  { key: "procurement", label: "Procurement", label_fr: "Achats", from: 60, to: 62 },
  { key: "hr", label: "HR", label_fr: "RH", from: 71, to: 71 },
  { key: "finance", label: "Finance", label_fr: "Finance", from: 76, to: 76 },
];
const AREA_KEYS = [...new Set(AREAS.map((a) => a.key))];

const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;
const arr = (values) => (values.length ? `ARRAY[${values.map(quote).join(", ")}]::text[]` : "ARRAY[]::text[]");
const PRIVATE_SQL = `r.p = ANY(${arr(PRIVATE_PREFIXES)})`;

/** "Final invoice" → "Final Invoice": a type's name is chrome, Title Case. */
const capitalised = (label) => String(label).replace(/(^|[\s/(-])([a-zà-ÿ])/g, (_m, a, b) => a + b.toUpperCase());

/** The small words Title Case leaves lower, as the chrome does ("Delete for Good", "Bill of Lading"). */
const SMALL_WORDS = ["of", "and", "or", "for", "to", "the", "a", "an", "in", "on", "at", "by"];
const titled = (label) =>
  capitalised(label).replace(/(\s)([A-Z][a-z]*)(?=\s)/g, (m, sp, w) => (SMALL_WORDS.includes(w.toLowerCase()) ? sp + w.toLowerCase() : m));
/** The same in SQL, for a code opened out at read time: initcap capitalises every word. */
const titledSql = (expr) => SMALL_WORDS.reduce((acc, w) => {
  const up = w[0].toUpperCase() + w.slice(1);
  return `replace(${acc}, ' ${up} ', ' ${w} ')`;
}, `initcap(${expr})`);

/**
 * What a file sits on, for `audit({ partOf })`: putting it there or taking it
 * away is a change of that record. The record it was put on and the operations
 * file it is for, else the client or the supplier it is filed under.
 */
const sitsOn = (doc) => (doc.entity_ref || doc.dossier_id
  ? [doc.entity_ref, doc.dossier_id && `dossier:${doc.dossier_id}`]
  : [doc.client_id && `client:${doc.client_id}`, doc.supplier_id && `supplier:${doc.supplier_id}`]);

/** The record each prefix resolves to, with `same:` followed. */
function recordOf(prefix) {
  let spec = RECORDS[prefix];
  for (let hops = 0; spec && spec.same && hops < 3; hops += 1) spec = RECORDS[spec.same];
  return spec || null;
}

/** One expression per prefix, as a CASE over r.p; NULL where a prefix gives none. */
function perPrefix(key) {
  return perPrefixBy((spec) => spec[key]);
}

function perPrefixBy(pick) {
  const arms = [];
  for (const prefix of Object.keys(RECORDS)) {
    const spec = recordOf(prefix);
    const expr = spec && pick(spec);
    if (!expr) continue;
    const value = spec.from
      ? `(SELECT ${expr} FROM ${spec.from} WHERE ${spec.pk} = r.rid LIMIT 1)`
      : `(${expr})`;
    // A record with a table needs a parsed id; one without (the open
    // application) is read from the vault row itself.
    arms.push(`WHEN r.p = ${quote(prefix)}${spec.from ? " AND r.rid IS NOT NULL" : ""} THEN ${value}`);
  }
  return arms.length ? `CASE ${arms.join(" ")} END` : "NULL";
}

/** The owning modules of a row: its registered type's, else its prefix's. */
function ownersSql() {
  const byType = Object.entries(DOC_TYPES)
    .filter(([, t]) => t.moduleKey)
    .map(([code, t]) => `WHEN dv.doc_type = ${quote(code)} THEN ${arr([t.moduleKey, ...(t.alsoRead || [])])}`);
  const byPrefix = Object.keys(RECORDS)
    .map((p) => [p, recordOf(p)])
    .filter(([, spec]) => spec && spec.owners)
    .map(([p, spec]) => `WHEN r.p = ${quote(p)} THEN ${arr(spec.owners)}`);
  // A file filed on the library with no record is read through its area: any
  // module grant of that part of the business (14980).
  const byArea = AREA_KEYS.map((key) => `WHEN dv.area = ${quote(key)} THEN ${arr(areaModules(key))}`);
  return `CASE ${byType.join(" ")} ${byPrefix.join(" ")} ${byArea.join(" ")} ELSE ARRAY[]::text[] END`;
}

/** The module keys the library knows in one area, in the order they are asked. */
function areaModules(key) {
  return moduleKeys().filter((m) => m !== ADMIN_MODULE && areaOf(m) === key);
}

/**
 * The papers a record's register types itself (party_document_type): a
 * client's licence, a supplier's tax card, an entity's statutes, a staff CV.
 * The vault row's own doc_type only says whose paper it is, so every one of a
 * client's papers read "Client KYC Scan" (Library audit D-01, D-02).
 */
const REGISTER_PAPERS = Object.freeze({
  CLIENT_DOCUMENT: "client_document",
  SUPPLIER_DOCUMENT: "supplier_document",
  ENTITY_DOCUMENT: "entity_document",
});

/**
 * The register's name for the paper that holds this file; in the Trash, where
 * the paper's row is gone, the one its snapshot names.
 */
function paperTypeSql(table) {
  return `COALESCE(
      (SELECT pdt.name FROM ${table} x JOIN party_document_type pdt ON pdt.document_type_id = x.document_type_id
        WHERE x.vault_id = dv.doc_id ORDER BY x.created_at DESC LIMIT 1),
      (SELECT pdt.name FROM party_document_type pdt
        WHERE pdt.document_type_id = NULLIF(dv.trash_payload->'row'->>'document_type_id', '')::uuid))`;
}

/** The types Praxis names itself, or a register does. Any other type a file was given is one of the company's Document Type list. */
const NAMED_HERE = `(dv.doc_type = ANY(${arr([...Object.keys(DOC_TYPES), "EMPLOYEE_DOCUMENT", "CV"])}) OR dv.doc_type LIKE 'EMP\\_%')`;

/** A registered type's name; a dictionary type's; else the code opened out. */
function typeLabelSql() {
  const byType = Object.entries(DOC_TYPES).map(([code, t]) => {
    const label = quote(titled(t.label));
    const table = REGISTER_PAPERS[code];
    return `WHEN dv.doc_type = ${quote(code)} THEN ${table ? `COALESCE(${paperTypeSql(table)}, ${label})` : label}`;
  });
  return `CASE ${byType.join(" ")}
    WHEN dv.doc_type LIKE 'EMP\\_%' OR dv.doc_type = 'EMPLOYEE_DOCUMENT' THEN COALESCE(${paperTypeSql("employee_document")},
      (SELECT pdt.name FROM party_document_type pdt WHERE pdt.code = dv.doc_type LIMIT 1),
      ${titledSql("replace(regexp_replace(dv.doc_type, '^EMP_', ''), '_', ' ')")})
    WHEN dv.doc_type = 'CV' THEN 'CV'
    WHEN dv.doc_type_ref_id IS NOT NULL THEN (SELECT dr.name_en FROM dictionary_ref dr WHERE dr.ref_id = dv.doc_type_ref_id)
    WHEN r.p = ANY(${arr(MAIL_PREFIXES)}) THEN 'Mail Attachment'
    WHEN NULLIF(dv.doc_type, '') IS NOT NULL THEN ${titledSql("replace(dv.doc_type, '_', ' ')")}
    ELSE 'Document' END`;
}

/**
 * A picture inside an email (a signature logo, an icon) is not a document: the
 * email draws it, the library does not list it (DOC-02). New ones are stored
 * as MAIL_INLINE_IMAGE; the ones stored before that are recognised by the
 * attachment row that points at them, with the same rule.
 */
const DECORATIVE_MAIL = `EXISTS (SELECT 1 FROM email_attachment ea
    WHERE ea.vault_id = dv.doc_id AND ${decorative.decorativeSql("ea")})`;

const CATEGORY = `CASE
    WHEN r.p = ANY(${arr(MAIL_PREFIXES)}) AND ${DECORATIVE_MAIL} THEN 'other'
    WHEN r.p = ANY(${arr(MAIL_PREFIXES)}) THEN 'mail'
    WHEN dv.public_media_scope IS NOT NULL
      OR dv.doc_type = ANY(${arr(OTHER_TYPES)})
      OR r.p = ANY(${arr(OTHER_PREFIXES)})
      OR dv.entity_ref ~ ':(staged|intake|adhoc)$'
      OR dv.entity_ref ~ ':[0-9]{10,}$'
      THEN 'other'
    ELSE 'business' END`;

/** Personal: by type, or by a personal record's prefix (never a website picture). */
function personalSql() {
  const prefixes = Object.keys(RECORDS).filter((p) => (recordOf(p) || {}).personal);
  return `(dv.doc_type = ANY(${arr(PERSONAL_TYPES)}) OR dv.doc_type LIKE 'EMP\\_%'
    OR (dv.public_media_scope IS NULL AND r.p = ANY(${arr(prefixes)})))`;
}

/** The area of a module key, or null. */
function areaOf(moduleKey) {
  const m = /^MOD-(\d+)/.exec(String(moduleKey || ""));
  if (!m) return null;
  const n = Number(m[1]);
  const hit = AREAS.find((a) => n >= a.from && n <= a.to);
  return hit ? hit.key : null;
}

function areaSql(ownersExpr) {
  const arms = AREAS.map((a) => `WHEN substring((${ownersExpr})[1] FROM '^MOD-([0-9]+)')::int BETWEEN ${a.from} AND ${a.to} THEN ${quote(a.key)}`);
  // The vault's own files (signature certificates, certified exports) and an
  // upload with no type are the company's: every document sits in one area.
  return `CASE ${arms.join(" ")} ELSE 'company' END`;
}

/**
 * The client or supplier a record belongs to, read from the join its spec
 * already makes (`c` the client, `s` the supplier, `x` the record itself).
 */
const clientOf = (spec) =>
  /client_master c\b/.test(spec.from || "") ? "c.client_id" : /^client_master x\b/.test(spec.from || "") || /^client_document x\b/.test(spec.from || "") ? "x.client_id" : null;
const supplierOf = (spec) =>
  /supplier_master s\b/.test(spec.from || "") ? "s.supplier_id" : /^supplier_master x\b/.test(spec.from || "") ? "x.supplier_id" : null;

/** File formats a person filters by, from the stored file's extension. */
const FORMATS = {
  pdf: "dv.storage_path ~* '\\.pdf$'",
  image: "dv.storage_path ~* '\\.(png|jpe?g|webp|gif|heic|tiff?)$'",
  office: "dv.storage_path ~* '\\.(docx?|xlsx?|pptx?|odt|ods|csv|txt)$'",
};
FORMATS.other = `NOT (${FORMATS.pdf} OR ${FORMATS.image} OR ${FORMATS.office})`;

/** Signed: a completed signature request, or a signature bound to the file. */
const SIGNED = `(EXISTS (SELECT 1 FROM signature_request sr WHERE sr.document_vault_id = dv.doc_id AND sr.status = 'COMPLETED')
  OR EXISTS (SELECT 1 FROM document_signature ds WHERE ds.document_vault_id = dv.doc_id))`;

/**
 * Which documents are legal records, for the Remove confirm (owner answer 1,
 * 10/12/2026): anything may be removed, but the person is told plainly when
 * the law asks for it to be kept. Read from the record a file belongs to (its
 * reference prefix) and its type, so an upload typed as an invoice counts too.
 *
 *   accounting  invoices, credit notes, receipts, supplier invoices, cash and
 *               bank records: the OHADA accounting act keeps these 10 years.
 *   payroll     payslips and payroll evidence.
 *   employment  employment contracts and salary advance agreements.
 *   signed      anything signed, which may be needed as evidence.
 */
const LEGAL_ACCOUNTING = new Set([
  "invoice", "final_invoice", "credit_note", "advance", "proforma_advance", "deposit_invoice", "payment_receipt", "supplier_invoice",
  "invoice_package", "INVOICE_PACKAGE",
  "cash_payment_receipt", "regie_advance", "reconciliation", "bank_reconciliation", "reconciliation_statement", "cash_count", "cash_count_sheet",
  "FINAL_INVOICE", "PROFORMA_ADVANCE", "DEPOSIT_INVOICE", "CREDIT_NOTE", "PAYMENT_RECEIPT", "SUPPLIER_INVOICE", "CASH_PAYMENT_RECEIPT",
  "RECONCILIATION_STATEMENT", "BANK_RECONCILIATION", "CASH_COUNT_SHEET", "REGIE_ADVANCE", "COST_PROOF",
]);
const LEGAL_PAYROLL = new Set(["payslip", "PAYSLIP", "PAYROLL_DEDUCTION_EVIDENCE"]);
const LEGAL_EMPLOYMENT = new Set([
  "hr_contract", "employment_contract", "salary_advance_agreement", "EMPLOYMENT_CONTRACT", "SALARY_ADVANCE_AGREEMENT",
]);

/** "accounting", "payroll", "employment", "signed" or null, for one library row. */
function legalRecord(row) {
  if (!row) return null;
  const keys = [row.ref_prefix, row.doc_type].filter(Boolean).map(String);
  if (keys.some((k) => LEGAL_ACCOUNTING.has(k))) return "accounting";
  if (keys.some((k) => LEGAL_PAYROLL.has(k))) return "payroll";
  if (keys.some((k) => LEGAL_EMPLOYMENT.has(k))) return "employment";
  if (row.signed === true) return "signed";
  return null;
}

/** A file a newer version replaces leaves the list; its history keeps it. */
const CURRENT = "NOT EXISTS (SELECT 1 FROM document_vault nv WHERE nv.replaces_doc_id = dv.doc_id)";

/**
 * The derived columns of a library row. A file with neither a number nor a
 * party keeps the name it was uploaded with (its extension dropped).
 */
function columns() {
  const number = perPrefix("number");
  // A mail attachment's party is the client or supplier its sender belongs
  // to, filed when it arrived (DOC-04).
  const party = `CASE WHEN r.p = ANY(${arr(MAIL_PREFIXES)}) THEN COALESCE(
      (SELECT cm.name FROM client_master cm WHERE cm.client_id = dv.client_id),
      (SELECT sm.name FROM supplier_master sm WHERE sm.supplier_id = dv.supplier_id))
    ELSE ${perPrefix("party")} END`;
  const owners = ownersSql();
  const type = typeLabelSql();
  const fileName = "NULLIF(regexp_replace(COALESCE(dv.original_name, ''), '\\.[A-Za-z0-9]{1,8}$', ''), '')";
  return {
    type_label: type,
    // The French of a type from the company's own list; Praxis's own types are said by the app. The type's code is
    // stored on the file as well, so having one does not make it Praxis's: "Proof of payment" had no French.
    type_label_fr: `CASE WHEN ${NAMED_HERE} THEN NULL ELSE (SELECT dr.name_fr FROM dictionary_ref dr WHERE dr.ref_id = dv.doc_type_ref_id) END`,
    number,
    party,
    owners,
    area: `COALESCE(dv.area, ${areaSql(owners)})`,
    category: CATEGORY,
    personal: personalSql(),
    subject_employee: perPrefix("employee"),
    corporate_entity: `COALESCE(${perPrefix("entity")}, (SELECT d.entity_id FROM dossier d WHERE d.dossier_id = dv.dossier_id))`,
    file_name: fileName,
    // A file filed on a record's register keeps its expiry there; one filed on
    // the library keeps its own. The library shows and filters by either.
    expires: `COALESCE(dv.expires_on, ${perPrefix("expires")})`,
    client_ref: `COALESCE(dv.client_id, ${perPrefixBy(clientOf)})`,
    supplier_ref: `COALESCE(dv.supplier_id, ${perPrefixBy(supplierOf)})`,
    // A file is read through any email that carries it (16610), and named here
    // from the first. That one may sit in a mailbox the company wall keeps from
    // the reader: then its subject is not said, and the file has its own name.
    mail_subject: `CASE WHEN r.p = 'email_message' AND r.rid IS NOT NULL THEN (SELECT m.subject FROM email_message m WHERE m.email_message_id = r.rid
                          AND NOT COALESCE(m.email_connection_id = ANY ((SELECT company_wall_hidden_mailboxes())::uuid[]), false))
                        WHEN r.p = 'email_draft' AND r.rid IS NOT NULL THEN (SELECT x.subject FROM email_draft x WHERE x.email_draft_id = r.rid)
                        WHEN r.p = 'email_certified_copy' AND r.rid IS NOT NULL THEN (SELECT x.subject FROM email_certified_copy x WHERE x.email_certified_copy_id = r.rid) END`,
  };
}

/**
 * The readable condition for one reader, appending its parameters to `params`.
 * Returns SQL over `dv` and `r`. `reach` comes from `reachFor()`.
 */
function readable(reach, params, cols = columns()) {
  const bind = (v, cast) => {
    params.push(v);
    return `$${params.length}::${cast}`;
  };
  const user = bind(reach.userId || null, "uuid");
  if (reach.ceo) return `(NOT (${PRIVATE_SQL}) OR dv.uploaded_by = ${user})`;
  const employee = bind(reach.employeeId, "uuid");
  const modules = bind(reach.modules, "text[]");
  const admin = bind(Boolean(reach.admin), "boolean");
  const allMail = bind(Boolean(reach.allMail), "boolean");
  // A message the reader may open: their mailbox (owned or shared with them,
  // not archived) and the thread's own visibility.
  const inVisibleThread = `c.status <> 'ARCHIVED'
           AND (c.owner_user_id = ${user}
                OR EXISTS (SELECT 1 FROM email_connection_member cm
                            WHERE cm.email_connection_id = c.email_connection_id AND cm.user_id = ${user} AND cm.revoked_at IS NULL))
           AND ${mailVisibility.clause(user)}`;
  const visibleMessage = (id) => `EXISTS (
        SELECT 1 FROM email_message m
          JOIN email_thread t ON t.email_thread_id = m.email_thread_id
          JOIN email_connection c ON c.email_connection_id = t.email_connection_id
         WHERE m.email_message_id = ${id}
           AND ${inVisibleThread})`;
  // One stored file can belong to many emails (owner decision 10/12/2026:
  // one copy of each file). It is read through ANY email that carries it and
  // that the reader may open, never through the vault row's own reference
  // alone: the second mailbox's member reaches the copy the first mailbox's
  // email stored, and a stranger to both reaches nothing. A certified copy
  // (15785) is read by whoever may read the conversation it was made from.
  const mail = `(CASE
      WHEN r.p = 'email_message' AND r.rid IS NOT NULL THEN ${visibleMessage("r.rid")}
      WHEN r.p = 'email_draft' AND r.rid IS NOT NULL THEN EXISTS (
        SELECT 1 FROM email_draft x WHERE x.email_draft_id = r.rid AND x.user_id = ${user})
      WHEN r.p = 'email_certified_copy' AND r.rid IS NOT NULL THEN EXISTS (
        SELECT 1 FROM email_certified_copy x
          JOIN email_thread t ON t.email_thread_id = x.email_thread_id
          JOIN email_connection c ON c.email_connection_id = t.email_connection_id
         WHERE x.email_certified_copy_id = r.rid AND ${inVisibleThread})
      ELSE FALSE END
    OR EXISTS (SELECT 1 FROM email_attachment ea
                WHERE ea.vault_id = dv.doc_id AND ea.email_message_id IS NOT NULL
                  AND ${visibleMessage("ea.email_message_id")}))`;
  // The HR grant does not open a paper that states the pay for a reader whose
  // role does not see salaries (PEO-07), nor does the payroll grant open a
  // payslip (PAY-58). Their own is still theirs.
  const payInSight = reach.payHidden ? `NOT ${STATES_PAY}` : "TRUE";
  // A printed report holds what its author may see, margins included: a reader
  // whose role hides them prints their own.
  const marginInSight = reach.marginHidden ? `COALESCE(dv.doc_type, '') <> ALL(${arr(MARGIN_TYPES)})` : "TRUE";
  return `(dv.uploaded_by = ${user}
    OR CASE
         WHEN ${PRIVATE_SQL} THEN FALSE
         WHEN ${cols.category} = 'mail' THEN (${allMail} OR ${mail})
         WHEN ${cols.personal} THEN (${cols.owners}) && ${modules} AND ${payInSight}
                                   OR (${employee} IS NOT NULL AND ${cols.subject_employee} = ${employee})
         ELSE ((${cols.owners}) && ${modules} OR ${admin}) AND ${marginInSight}
       END)`;
}

/** Every module key the rule can ask about. */
function moduleKeys() {
  const keys = new Set([ADMIN_MODULE]);
  for (const t of Object.values(DOC_TYPES)) if (t.moduleKey) keys.add(t.moduleKey);
  for (const p of Object.keys(RECORDS)) for (const k of (recordOf(p) || {}).owners || []) keys.add(k);
  return [...keys];
}

/**
 * What one reader may reach, resolved once per request on the identity schema:
 * the modules they read through (`view`, or `edit` for a change), whether they
 * are a vault administrator (MOD-64 approve) and whether they also read every
 * mail attachment (MOD-64 full, the level that holds delete).
 */
async function reachFor(identityClient, user, action = "view") {
  if (!user) return { ceo: false, userId: null, employeeId: null, modules: [], admin: false, allMail: false };
  if (user.is_ceo === true) return { ceo: true, userId: user.user_id, employeeId: user.employee_id || null, modules: [], admin: true, allMail: true };
  const column = action === "edit" ? "can_update" : "can_read";
  const modules = [];
  let admin = false;
  let allMail = false;
  for (const module of moduleKeys()) {
    const grants = await identityCache.getGrants(identityClient, { role_ids: user.role_ids || [], module });
    if (module === ADMIN_MODULE) {
      admin = grants.some((g) => g.can_approve === true);
      allMail = grants.some((g) => g.can_delete === true);
    } else if (grants.some((g) => g[column] === true)) modules.push(module);
  }
  const masked = user.user_id ? await identityCache.getMaskedFieldKeys(identityClient, user.user_id) : [];
  return {
    ceo: false, userId: user.user_id || null, employeeId: user.employee_id || null, modules, admin, allMail,
    payHidden: masked.includes("employee.salary"),
    marginHidden: masked.includes("dossier.margin"),
  };
}

/**
 * What one person may REMOVE, for the Trash (DOC-15, owner answers 5 and 6,
 * 10/12/2026): `delete` on the client or supplier master removes that kind of
 * document and may restore it, and `delete` on Corporate Entities (MOD-01)
 * does the same for an entity's documents (audit E-01), and `delete` on HR (MOD-12)
 * for a staff paper (Library audit D6); `delete` on the vault (Full) deletes for good
 * and sees the whole Trash. `modules` are the owner modules held with delete.
 */
async function removableFor(identityClient, user, kinds = { "MOD-03": true, "MOD-04": true, "MOD-01": true, "MOD-12": true }) {
  if (!user) return { all: false, modules: [] };
  if (user.is_ceo === true) return { all: true, modules: Object.keys(kinds) };
  const holds = async (module) =>
    (await identityCache.getGrants(identityClient, { role_ids: user.role_ids || [], module })).some((g) => g.can_delete === true);
  const modules = [];
  for (const module of Object.keys(kinds)) if (await holds(module)) modules.push(module);
  return { all: await holds(ADMIN_MODULE), modules };
}

/** A reach that sees only what the person uploaded or is about: for callers with no identity connection. */
const ownOnly = (user) => ({
  ceo: false, userId: (user && user.user_id) || null, employeeId: (user && user.employee_id) || null, modules: [], admin: false, allMail: false,
});

/**
 * Where a document's record opens, the same screens ⌘K opens them on. A row
 * with no screen of its own (a payslip, a mail attachment) has none; the
 * client offers Open Record only when the reader may open that screen.
 */
const enc = encodeURIComponent;
const RECORD_URLS = {
  invoice: (r) => `/billing/invoices/${enc(r.ref_id)}`,
  final_invoice: (r) => `/billing/invoices/${enc(r.ref_id)}`,
  credit_note: (r) => `/billing/credit-notes/${enc(r.ref_id)}`,
  advance: (r) => `/documents/PROFORMA_ADVANCE/${enc(r.ref_id)}`,
  proforma_advance: (r) => `/documents/PROFORMA_ADVANCE/${enc(r.ref_id)}`,
  deposit_invoice: (r) => `/documents/DEPOSIT_INVOICE/${enc(r.ref_id)}`,
  quotation: (r) => `/sales/quotations?focus=${enc(r.ref_id)}`,
  pro_forma: (r) => `/sales/quotations/${enc(r.ref_id)}`,
  purchase_order: (r) => `/procurement/purchase-orders/${enc(r.ref_id)}`,
  purchase_request: (r) => `/procurement/purchase-requests/${enc(r.ref_id)}`,
  goods_received_note: (r) => `/procurement/goods-received/${enc(r.ref_id)}`,
  goods_received: (r) => `/procurement/goods-received/${enc(r.ref_id)}`,
  supplier_invoice: (r) => `/payments/payables/${enc(r.ref_id)}`,
  cash_request: (r) => `/payments/requests/${enc(r.ref_id)}`,
  costing: (r) => `/costing/costing/${enc(r.ref_id)}`,
  delivery_note: (r) => `/operations/delivery-notes/${enc(r.ref_id)}`,
  delivery_summary: (r) => `/operations/files/${enc(r.ref_id)}`,
  transit_order: (r) => `/operations/transit-orders/${enc(r.ref_id)}`,
  dossier: (r) => `/operations/files/${enc(r.ref_id)}`,
  extra_charges: (r) => `/operations/files/${enc(r.ref_id)}?tab=extra-charges`,
  extra_charge_simulation: (r) => `/sales/extra-charge-simulation/${enc(r.ref_id)}`,
  hr_contract: (r) => `/hr/contracts/${enc(r.ref_id)}`,
  employment_contract: (r) => `/hr/contracts/${enc(r.ref_id)}`,
  applicant: (r) => `/hr/candidates/${enc(r.ref_id)}`,
  training: (r) => `/hr/training/sessions/${enc(r.ref_id)}`,
  client: (r) => r.client_ref && `/master/clients?focus=${enc(r.client_ref)}`,
  client_document: (r) => r.client_ref && `/master/clients?focus=${enc(r.client_ref)}`,
  supplier: (r) => r.supplier_ref && `/master/suppliers?focus=${enc(r.supplier_ref)}`,
  supplier_document: (r) => r.supplier_ref && `/master/suppliers?focus=${enc(r.supplier_ref)}`,
  entity_document: (r) => r.corporate_entity_id && `/master/corporate-entities/${enc(r.corporate_entity_id)}`,
  employee: (r) => r.subject_employee && `/hr/employees?focus=${enc(r.subject_employee)}`,
};

/** The screen a library row's record opens on, or null. */
function recordUrl(row) {
  const to = row.ref_id && RECORD_URLS[row.ref_prefix];
  if (to) return to(row) || null;
  if (row.dossier_id) return `/operations/files/${enc(row.dossier_id)}`;
  return null;
}

module.exports = {
  recordUrl,
  REF_JOIN, STATES_PAY, statesPay, RECORDS, PERSONAL_TYPES, MAIL_PREFIXES, OTHER_TYPES, OTHER_PREFIXES, AREAS, AREA_KEYS, ADMIN_MODULE,
  columns, readable, reachFor, ownOnly, moduleKeys, areaOf, areaModules, titled, titledSql, recordOf,
  FORMATS, SIGNED, CURRENT, removableFor, legalRecord, isPrivate, sitsOn,
};
