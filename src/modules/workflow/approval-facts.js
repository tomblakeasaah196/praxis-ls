"use strict";
/**
 * What an approval row says about the money record it waits on: whose it is, its
 * number, how much and of what day (INV-05).
 *
 * A row used to carry the record's number alone (workspace.repo REF_NUMBER). An
 * invoice is numbered when it is posted, which is AFTER its approval, so the one
 * moment somebody has to decide it is the one moment it has no number, and the
 * list said "Invoice" and nothing else.
 *
 * These are facts, not a sentence: the screen words them in the reader's
 * language (client/src/lib/record-label.ts `recordLine`).
 *
 * The tables and joins are the ones an alert email reads (mail/records.js), so a
 * record is found the same way in both places and a file still in DRAFT is never
 * named. Only the columns of the line are read.
 *
 *   kind      INVOICE rows hold three papers; the type says which
 *   number    the record's own, or the other party's when it has none
 *   who       the client, supplier, payee, holder, cash box, bank account,
 *             vehicle or place in the warehouse
 *   file      the operations file of an invoice or a bill (E2E-102: "client and
 *             file are shown"), whatever number the paper itself goes by. A
 *             costing made before there is a file is for a quote request, and
 *             that is what it says (E2E-112)
 *   amount    in `currency`, the record's own, never converted. An invoice's and a
 *             bill's totals are written when they are posted, so one that waits
 *             holds 0: a bill's is what its lines and VAT come to, an invoice's is
 *             left out, and the row's own `amount_xaf` says it. A costing whose
 *             next version waits is worth what that version comes to
 *   on, until the record's own day, or the period it covers
 *   from, to  a transfer goes between two of the company's own accounts
 *   request, no_request, no_request_note
 *             the approved purchase request an order comes from, or why it has
 *             none: whoever approves it is told nobody approved the need (BIL-13)
 *   off_quotation
 *             why an invoice differs from the quotation the client accepted, in
 *             the words of whoever prepared it: they were written for its
 *             approver, and stood on the invoice's own page alone (BIL-17)
 *
 * No entry adds an amount to a payroll or a salary advance (owner, 23/12/2026:
 * "say what, hide the details"): the month or the person names them.
 */
const { REGISTRY, SAME, ASKED_BY, SLOT } = require("../../shared/notifications/mail/records");
const { UUID, guarded } = require("../../shared/notifications/record-label");
const unnumbered = require("../../shared/records/unnumbered-paper");
const { billTotalSql } = require("../../shared/finance/invoice-owed.sql");
const { requestDueSql } = require("../../shared/finance/request-due.sql");

const day = (col) => `${col}::text`;

const FACTS = Object.freeze({
  invoice: { kind: "t.type", number: "t.doc_number", who: "c.name", file: "d.ref", amount: "NULLIF(t.total_ttc, 0)", currency: "t.currency", on: day("t.issued_on"), off_quotation: "NULLIF(btrim(t.pricing_override_reason), '')" },
  bank_authorisation: { number: "t.doc_number", who: "COALESCE(ta.bank_name, ta.label)", on: day("t.written_on") },
  dunning_letter: { number: "t.doc_number", who: "c.name", amount: "(t.content->>'total')::numeric", currency: "t.content->>'currency'", on: day("t.written_on") },
  credit_note: { number: "t.doc_number", who: "c.name", file: "d.ref", amount: "NULLIF(t.total_ttc, 0)", currency: "t.currency", on: day("t.issued_on") },
  invoice_package: { number: "t.doc_number", who: "c.name", file: "d.ref", amount: "t.total_ttc", currency: "t.currency", on: day("t.issued_on") },
  supplier_invoice: { number: "COALESCE(t.doc_number, NULLIF(t.supplier_ref, ''))", who: "s.name", file: "d.ref", amount: billTotalSql("t"), currency: "t.currency", on: day("t.invoice_date") },
  costing: { number: "t.doc_number", who: `COALESCE(NULLIF(c.name, ''), ${ASKED_BY})`, file: "COALESCE(d.ref, q.public_ref)", amount: "COALESCE(v.total_ttc, t.total_ttc)", currency: "t.currency" },
  purchase_order: { number: "t.doc_number", who: "COALESCE(s.name, t.supplier_name)", amount: "t.total_ttc", currency: "t.currency", request: "(SELECT pr.doc_number FROM purchase_request pr WHERE pr.pr_id = t.pr_id)", no_request: "t.no_request_reason", no_request_note: "t.no_request_note" },
  purchase_request: { number: "t.doc_number", who: `COALESCE(CASE WHEN t.doc_number IS NULL THEN ${unnumbered.forWhat("purchase_request")} END, NULLIF(t.department, ''))` },
  // `due`: the day what asked for it has to be paid by, so its approver sees what is urgent (BIL-09).
  cash_request: { number: "t.doc_number", who: "NULLIF(t.beneficiary, '')", amount: "t.amount", currency: "t.currency", due: requestDueSql("t") },
  regie_advance: { number: "t.doc_number", who: "u.full_name", amount: "t.amount", currency: "t.currency", on: day("t.issued_on") },
  treasury_transfer: { number: "t.doc_number", from: "s.label", to: "g.label", amount: "t.amount", currency: "t.currency", on: day("t.planned_on") },
  debt_engagement: { kind: "t.facility", number: "t.doc_number", who: "COALESCE(p.name, t.lender_name)", amount: "t.principal", currency: "t.currency", on: day("t.started_on") },
  debt_repayment: { number: "l.doc_number", who: "COALESCE(p.name, l.lender_name)", amount: "t.amount", currency: "l.currency", on: day("t.paid_on") },
  debt_change: { kind: "t.kind", number: "l.doc_number", who: "COALESCE(p.name, l.lender_name)", amount: "t.amount", currency: "l.currency", on: day("t.on_day") },
  reconciliation: { number: "t.doc_number", who: "s.label", amount: "t.statement_balance", currency: "t.currency", on: day("t.period_start"), until: day("t.period_end") },
  cash_count: { number: "t.doc_number", who: "s.label", amount: "t.counted_total", currency: "t.currency", on: day("t.counted_on") },
  tax_declaration: { number: "t.kind || ' ' || t.period_code", who: "ce.legal_name", amount: "t.amount_due", currency: "'XAF'" },
  dossier_reconciliation: { number: "d.ref", who: "c.name" },
  payroll_run: { number: "t.period_code", who: "ce.legal_name" },
  payment_receipt: { number: "t.doc_number", who: "c.name", amount: "t.amount", currency: "COALESCE(ta.currency, 'XAF')", on: day("t.received_on") },
  proforma_advance: { number: "t.doc_number", who: "c.name", file: "d.ref", amount: "t.amount", currency: "'XAF'", on: day("t.received_on") },
  goods_received_note: { number: "t.doc_number", who: "COALESCE(s.name, p.supplier_name)", on: day("t.received_on") },
  grn: { number: "t.doc_number", who: "c.name", file: "d.ref", on: day("t.created_at::date") },
  cycle_count_sheet: { number: "t.doc_number", who: SLOT, on: day("t.created_at::date") },
  trip_sheet: { number: "t.doc_number", who: "v.registration", file: "d.ref", on: day("t.check_out_at::date"), until: day("t.check_in_at::date") },
  work_order: { number: "t.doc_number", who: "v.registration", file: "d.ref", amount: "t.cost", currency: "'XAF'", on: day("t.closed_on") },
  salary_advance_request: { number: "t.doc_number", who: "t.employee_name", on: day("t.requested_on") },
});

/** One statement for every row of a type. Exported for the schema test. */
function buildSql(type) {
  const { from, pk } = REGISTRY[type];
  const cols = Object.entries(FACTS[type]).map(([alias, expr]) => `${expr} AS "${alias}"`);
  return `SELECT ${pk}::text AS id, ${cols.join(", ")} FROM ${from} WHERE ${pk} = ANY($1::uuid[])`;
}

/**
 * `{ [entity_ref]: facts }` for the references given. A record that cannot be
 * read is absent: its row keeps the name it already had, and the list opens.
 */
async function factsFor(client, refs) {
  const byType = new Map();
  for (const ref of new Set((refs || []).filter(Boolean))) {
    const [name, id] = String(ref).split(":");
    const type = SAME[name] || name;
    if (!FACTS[type] || !UUID.test(id || "")) continue;
    if (!byType.has(type)) byType.set(type, []);
    byType.get(type).push({ ref, id: id.toLowerCase() });
  }
  const out = {};
  for (const [type, asked] of byType) {
    const rows = await guarded(client, async () => (await client.query(buildSql(type), [asked.map((a) => a.id)])).rows);
    const byId = new Map((rows || []).map(({ id, ...facts }) => [id, facts]));
    for (const { ref, id } of asked) {
      const facts = byId.get(id);
      if (facts) out[ref] = Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== null && v !== undefined && v !== ""));
    }
  }
  return out;
}

/** May this reader be told whose record it is? The rule Awaiting Me already keeps
 *  for the number: a row with no module is open to anyone, so it stays unnamed
 *  unless the chain gave it to this person. */
const mayName = (row, { userId = null, isCeo = false } = {}) =>
  Boolean(isCeo || row.module_key || (userId && row.assigned_user_id && String(row.assigned_user_id) === String(userId)));

/** The rows, each with `entity_facts` where its record could be read. */
async function withFacts(client, rows, viewer) {
  const named = rows.filter((r) => mayName(r, viewer));
  if (!named.length) return rows;
  const facts = await factsFor(client, named.map((r) => r.entity_ref));
  return rows.map((r) => (facts[r.entity_ref] && mayName(r, viewer) ? { ...r, entity_facts: facts[r.entity_ref] } : r));
}

/**
 * Who asked, for a query over `approval_task at`: `rq.actor_user_id`. The approval
 * says (15190); an older one falls back to the earliest attributed actor, as
 * requesterFor does. One copy, for the queue and for Today.
 */
const REQUESTER_JOIN = `LEFT JOIN LATERAL (
              SELECT COALESCE(at.requested_by, (
                SELECT el.actor_user_id FROM event_log el
                 WHERE el.entity_ref = at.entity_ref AND el.actor_user_id IS NOT NULL
                 ORDER BY el.created_at ASC LIMIT 1)) AS actor_user_id) rq ON true`;

/** What a row needs to ask the right question: is this the caller's own item, and
 *  may they decide it anyway (the CEO, APR-01). */
function forCaller(row, u) {
  const mine = !!(u.user_id && row.raised_by && String(row.raised_by) === String(u.user_id));
  const theirs = !!(u.user_id && row.assigned_user_id && String(row.assigned_user_id) === String(u.user_id));
  return { ...row, raised_by_me: mine, can_override: mine && u.is_ceo === true, assigned_to_me: theirs };
}

module.exports = { REQUESTER_JOIN, FACTS, buildSql, factsFor, forCaller, withFacts };
