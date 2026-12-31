/**
 * When did a person last change this record?
 *
 * The registers show that day in grey under each record and sort by it, and a
 * 360 says whose change it was. A table's `updated_at` cannot tell: a trigger
 * moves it at every write, those of a nightly job and of a page that saves
 * something as it opens included. The audit trail can: one line for each act,
 * with the person behind it. So its writer (`audit`, shared/events/emit.js) also
 * keeps, in `record_change` (migration 16600), the day of the last change of
 * each record and who made it.
 *
 * WHAT COUNTS (owner, 30/12/2026): "an edit, a status change, or something added
 * inside: a contact or document on a client, a payment on an invoice. Opening a
 * page and automatic checks never count." So a line of the trail counts when
 *   1. a person is behind it: one of ours (`actorUserId`), or somebody without an
 *      account here who answered from a link or their portal (`outsider: true`);
 *   2. the act is not reading, copying, signing in, reminding or checking
 *      (NOT_A_CHANGE below);
 *   3. it names a record that has a register or a page (records/kinds.js), or
 *      something that sits inside one (INSIDE, or `partOf` where the row that
 *      was written does not say which).
 * A record related to another one but with a register of its own (an invoice of a
 * client, the contract of an employee) is not inside it: it is that client's last
 * activity, which is said apart.
 *
 * Migration 16600 reads the trail kept before it by the same rules, once.
 */
"use strict";

const { isKind } = require("./kinds");

/** Another name the trail, or a paper, gives a record of one of the kinds. */
const ALSO_CALLED = Object.freeze({
  final_invoice: "invoice",
  credit_note: "invoice",
  invoice_package: "invoice",
  proforma_advance: "advance",
  pro_forma: "quotation",
  goods_received: "goods_received_note",
  employment_contract: "hr_contract",
  job_applicant: "applicant",
  payroll: "payroll_run",
  user_capability: "app_user",
  client_onboarding: "client",
  company_seal: "corporate_entity",
  extra_charges: "dossier",
  delivery_summary: "dossier",
  grn: "inbound",
  cycle_count_sheet: "cycle_count",
  trip_sheet: "fleet_dispatch",
  account_opening: "client_application",
  salary_advance_agreement: "salary_advance_request",
  reconciliation_statement: "dossier_reconciliation",
});

const inside = (parent, column) => [[parent, column]];
const inClient = inside("client", "client_id");
const inSupplier = inside("supplier", "supplier_id");
const inCompany = inside("corporate_entity", "entity_id");
const inFile = inside("dossier", "dossier_id");
const onInvoice = inside("invoice", "invoice_id");

/** What sits inside a record: the record it belongs to, and the column of its row that says which. */
const INSIDE = Object.freeze({
  client_contact: inClient,
  client_address: inClient,
  client_bank_account: inClient,
  client_document: inClient,
  client_beneficial_owner: inClient,
  portal_access: inClient,
  supplier_contact: inSupplier,
  supplier_address: inSupplier,
  supplier_bank_account: inSupplier,
  supplier_document: inSupplier,
  supplier_beneficial_owner: inSupplier,
  party_registration: [...inClient, ...inSupplier],
  // What we asked a client for: on the client, and on the file it is for.
  client_request: [...inClient, ...inFile],
  party_signatory: [...inClient, ...inside("lead", "lead_id")],
  entity_person: inCompany,
  entity_contact: inCompany,
  entity_address: inCompany,
  entity_registration: inCompany,
  entity_establishment: inCompany,
  entity_document: inCompany,
  entity_tax_registration: inCompany,
  employee_document: inside("employee", "employee_id"),
  treasury_account_document: inside("treasury_account", "treasury_account_id"),
  milestone_instance: inFile,
  milestone: inFile,
  cost_entry: inFile,
  tax_code: inside("tax_jurisdiction", "jurisdiction_id"),
  vehicle_compliance: inside("vehicle", "vehicle_id"),
  // Money put on an invoice, or taken off it: a payment, or a deposit, which is
  // also on the deposit invoice that asked for it.
  payment_receipt: onInvoice,
  advance: [...onInvoice, ...inside("deposit_invoice", "deposit_invoice_id")],
});

/**
 * Acts that leave the record as it was, whoever does them: the page or the paper
 * was read or copied, a person signed in, a colleague was reminded, or the
 * system checked something while a person was doing something else.
 */
const NOT_A_CHANGE = new Set([
  "dossier.report", "document_signature.printed", "document_signature.scanned",
  "auth.login_succeeded", "auth.logged_out", "auth.password_reset_requested", "auth.2fa_recovery_code_used",
  "app_user.quick_pin.locked_out", "document_signature.signing_paused", "document_signature.disowned.lockout",
  "costing.nudged", "costing_request.reminded", "task.pinged", "compliance.documents_chased",
  "compliance_flag.raised", "document_signature.stale_detected", "document_signature.reconcile_review",
  "tax_obligation.generated", "tax_obligation.superseded", "advance.aged_unjustified", "regie.unaged",
  "dictionary_item.posting_suggested", "dictionary_item.posting_review_started",
  "meeting.dictation_failed", "quotation.mail_failed", "contact_enquiry.response_failed",
]);

/** The last word of an act that only reads or copies: `client.bank_revealed`, `sop.rendered`. */
const READS = /(^|[._])(read|revealed|rendered|exported|export|downloaded)$/;

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i;

/** The record a name of the trail points to, by the one name it has here, or null: `credit_note:<id>` → `invoice:<id>`. */
function recordOf(entityRef) {
  const ref = String(entityRef || "");
  const at = ref.indexOf(":");
  const name = ref.slice(0, Math.max(at, 0));
  const kind = Object.prototype.hasOwnProperty.call(ALSO_CALLED, name) ? ALSO_CALLED[name] : name;
  const id = ref.slice(at + 1);
  if (!id || !isKind(kind)) return null;
  // What follows an id names a part of the record, or a round of it: the record
  // is meant (`meeting:<id>#minutes`, `reconciliation_statement:<id>:rev2`). A
  // code is a code, and those of the dictionary begin with a # (`dict:#D035`).
  const [uuid] = UUID.exec(id) || [];
  return `${kind}:${uuid ? uuid.toLowerCase() : id}`;
}

/** Every record one line of the trail is about: its own, and those it sits inside. */
function recordsIn({ entityRef, before, after, partOf }) {
  const refs = [entityRef, ...[].concat(partOf || [])];
  const name = String(entityRef || "").split(":")[0];
  for (const [parent, column] of INSIDE[name] || []) {
    for (const row of [after, before]) if (row && row[column]) refs.push(`${parent}:${row[column]}`);
  }
  return [...new Set(refs.map(recordOf).filter(Boolean))];
}

/** Is it something a person did that changed what it is about? */
const isChange = ({ actorUserId, outsider, action }) =>
  (Boolean(actorUserId) || outsider === true) && !NOT_A_CHANGE.has(action) && !READS.test(String(action || ""));

/** What to keep of one line of the trail: { refs, by }, or null when it changed no record of ours. */
function changeIn(line) {
  if (!isChange(line)) return null;
  const refs = recordsIn(line);
  return refs.length ? { refs, by: line.actorUserId || null } : null;
}

/**
 * The line of the trail, and the day kept with it, in one statement: the two are
 * written or refused together, and it is one trip. `refs` and `by` are the two
 * parameters after the line's own.
 *
 * Nobody ever waits here. Writing a line of the trail never waited for anyone,
 * and two people adding to one client at the same moment must not either, or two
 * long saves could each hold what the other needs. So a row somebody is moving is
 * left to them (SKIP LOCKED) and a second one is written beside it. A record can
 * have two rows for that reason: whoever reads takes the latest day.
 */
const keptWith = (line, refs, by) => `
  WITH line AS (${line}),
  free AS (
    SELECT record_change_id FROM record_change
     WHERE entity_ref = ANY(${refs}::text[])
       FOR UPDATE SKIP LOCKED
  ),
  moved AS (
    UPDATE record_change rc
       SET changed_at = now(), changed_by = ${by}::uuid
      FROM free
     WHERE rc.record_change_id = free.record_change_id
 RETURNING rc.entity_ref
  )
  INSERT INTO record_change (entity_ref, changed_by)
  SELECT r.ref, ${by}::uuid
    FROM unnest(${refs}::text[]) AS r(ref)
   WHERE NOT EXISTS (SELECT 1 FROM moved m WHERE m.entity_ref = r.ref)`;

module.exports = { ALSO_CALLED, INSIDE, NOT_A_CHANGE, READS, recordOf, recordsIn, isChange, changeIn, keptWith };
