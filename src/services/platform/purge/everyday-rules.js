/**
 * What refuses, and what is said about, the records without a number
 * (everyday.js; part C of the purge brief of 26/12/2026, the owner's answers
 * of the same day):
 *
 *   staff time     refused once a payroll was run for a month it counts in
 *   the fleet, office expenses and assets
 *                  refused as soon as any of their costs is in the accounts
 *   a chat group   refused while a certificate was made of it. Otherwise it
 *                  goes, and its sealed copy (comms_history) stays, like the
 *                  audit trail: the preview says so
 *   a conversation between two people
 *                  is theirs, and never offered
 *   a Library document
 *                  only one filed against nothing and used by nothing
 *
 * `refuse` runs before the rules on money (rules.js), so a cost in the accounts
 * is said once.
 */
"use strict";

const labels = require("./labels");

const rowsOf = (h, table) => [...h.nodes.values()].filter((n) => n.table === table);
const isRoot = (n) => n.via === "root" || n.via === "related";
const monthOf = (code) => String(code).split("-").reverse().join("/");

/** The first month, of these, whose payroll was run with this person in it: "2026-12", or null. */
async function payrollOf(c, employeeId, fromDay, toDay) {
  if (!employeeId || !fromDay) return null;
  const { rows } = await c.query(
    `SELECT r.period_code FROM payroll_run_item i JOIN payroll_run r ON r.payroll_run_id = i.payroll_run_id
      WHERE i.employee_id = $1 AND r.status <> 'REJECTED' AND r.cancelled_at IS NULL
        AND r.period_code BETWEEN to_char($2::date, 'YYYY-MM') AND to_char(COALESCE($3::date, $2::date), 'YYYY-MM')
      ORDER BY 1 LIMIT 1`,
    [employeeId, fromDay, toDay || null],
  );
  return rows[0] ? rows[0].period_code : null;
}

const paidSlip = (h, n, code) =>
  h.block("payroll", `The payroll of ${monthOf(code)} was run with ${h.nameOf(n.key)} in it, so it cannot be removed. ${h.keep(n.key)}`, { node: n.key });

/** Leave counts once it is approved; one asked for, refused or cancelled never reached a payslip. */
async function leave(c, h, n) {
  if (!["APPROVED", "TAKEN"].includes(n.row.status)) return;
  const code = await payrollOf(c, n.row.employee_id, n.row.starts_on, n.row.ends_on);
  if (code) paidSlip(h, n, code);
}

/** A day that goes with its leave is answered for by the leave. */
async function day(c, h, n) {
  if (!isRoot(n)) return;
  const code = await payrollOf(c, n.row.employee_id, n.row.work_date);
  if (code) paidSlip(h, n, code);
}

/** The reward of an appraisal, once a payslip carries it. */
async function reward(c, h, n) {
  const { rowCount } = await c.query(
    `SELECT 1 FROM payroll_run_item i JOIN payroll_run r ON r.payroll_run_id = i.payroll_run_id,
            jsonb_array_elements(CASE WHEN jsonb_typeof(i.breakdown->'cash_lines') = 'array' THEN i.breakdown->'cash_lines' ELSE '[]'::jsonb END) AS line
      WHERE i.employee_id = $1 AND r.status <> 'REJECTED' AND r.cancelled_at IS NULL AND line->>'ref' = $2 LIMIT 1`,
    [n.row.employee_id, `employee_earning:${n.id}`],
  );
  if (n.row.status === "PENDING" && !rowCount) return;
  h.block("payslip", `A reward given in ${h.nameOf(rootOf(h, n))} is already on a payslip, so it cannot be removed. ${h.keep(rootOf(h, n))}`, { node: n.key });
}

/** The record of the request this row hangs from. */
function rootOf(h, n) {
  let at = n;
  while (at.parent && h.nodes.has(at.parent) && !["root", "child", "related"].includes(at.via)) at = h.nodes.get(at.parent);
  return at.key;
}

/** A question to an employee that a sanction rests on. */
async function questioned(c, h, n) {
  const { rows } = await c.query("SELECT hr_sanction_id FROM hr_sanction WHERE hr_query_id = $1 OR $1 = ANY(basis_query_ids)", [n.id]);
  if (!rows.some((r) => !h.going(h.key("hr_sanction", r.hr_sanction_id)))) return;
  const of = rootOf(h, n);
  h.block("relied_on", `The question asked about ${h.nameOf(of)} led to a sanction, which stays. ${h.keep(of)}`, { node: of });
}

/** The records whose cost, once in the accounts, keeps them (the owner's answer 8), and what is posted. */
const COSTED = {
  office_expense: null, asset: null, vehicle: null, fleet_dispatch: null, work_order: null,
  fuel_log: "The fuel of", depreciation_schedule: "The depreciation of", fleet_incident: "The incident of",
};
function posted(h) {
  const inTheBooks = new Set(rowsOf(h, "journal_entry").map((e) => e.parent));
  for (const n of [...h.nodes.values()]) {
    if (!(n.table in COSTED)) continue;
    if (!n.row.entry_id && !n.row.posted && !(n.table === "office_expense" && n.row.status === "POSTED") && !inTheBooks.has(n.key)) continue;
    const of = COSTED[n.table] ? rootOf(h, n) : n.key;
    h.block("posted", `${COSTED[n.table] ? `${COSTED[n.table]} ` : ""}${h.nameOf(of)} is in the accounts, so it cannot be removed. ${h.keep(of)}`, { node: n.key });
  }
}

/** Only one filed against nothing is offered, and only while nothing uses it. */
async function loose(_c, h, n) {
  if (!isRoot(n)) return;
  const r = n.row;
  if (r.entity_ref || r.dossier_id || r.client_id || r.supplier_id || r.public_media_scope) {
    h.block("filed", `${h.nameOf(n.key)} is filed under another record. Purge that record instead: its files go with it.`, { node: n.key });
    return;
  }
  const by = await h.files.usedBy(n.id);
  if (by) h.block("relied_on", `${h.nameOf(n.key)} is still used by ${labels.words(by, 1)}. Remove it there first, or leave this one out.`, { node: n.key });
}

async function chat(c, h, n) {
  if (["DIRECT", "AUDITOR"].includes(n.row.kind)) {
    h.block("private", `${h.nameOf(n.key)} is a conversation between two people, not a group, so it is not purged. ${h.keep(n.key)}`, { node: n.key });
  }
  if (!h.cat.pkOf("comms_certificate")) return;
  const { rows } = await c.query("SELECT number FROM comms_certificate WHERE surface = 'CHAT' AND conversation_key = $1::text ORDER BY created_at LIMIT 1", [n.id]);
  if (rows[0]) h.block("certified", `A certificate was made of ${h.nameOf(n.key)} (${rows[0].number}), so the chat it certifies is kept. ${h.keep(n.key)}`, { node: n.key });
}

/** One rule per table; each is asked about each of its rows that would go. */
const RULES = {
  leave_request: leave,
  attendance_day: day,
  employee_earning: reward,
  hr_query: questioned,
  document_vault: loose,
  comms_group: chat,
};

/* ── what the preview adds, that refuses nothing and asks nothing ────────── */

const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;

/** Photos, recordings and files of a group that a message in another conversation also shows. */
async function forwarded(c, h, n) {
  const ids = [...h.nodes.values()].filter((x) => ["comms_media", "document_vault"].includes(x.table)).map((x) => x.id);
  if (!ids.length) return 0;
  const { rows } = await c.query(
    `SELECT DISTINCT COALESCE(a.media_id, a.vault_id) AS file, m.group_id FROM comms_attachment a JOIN comms_message m ON m.message_id = a.message_id
      WHERE (a.media_id = ANY($1::uuid[]) OR a.vault_id = ANY($1::uuid[])) AND m.group_id <> $2`,
    [ids, n.id],
  );
  return new Set(rows.filter((r) => !h.going(h.key("comms_group", r.group_id))).map((r) => r.file)).size;
}

/** Plain sentences for the preview, the CEO's email and the approval page. */
async function notes(c, h) {
  const out = [];
  const say = (n, message) => out.push({ code: "note", node: n.key, message });
  for (const n of rowsOf(h, "comms_group")) {
    say(n, `${h.nameOf(n.key)} disappears from the app. The sealed copy of what was written in it stays, like the audit trail.`);
    const lost = await forwarded(c, h, n);
    if (lost) say(n, `${many(lost, "file", "files")} of ${h.nameOf(n.key)} ${lost === 1 ? "was" : "were"} forwarded to another conversation, which loses ${lost === 1 ? "it" : "them"} too.`);
  }
  for (const n of rowsOf(h, "leave_request")) {
    const days = rowsOf(h, "attendance_day").filter((d) => d.parent === n.key).length;
    if (days) say(n, `${many(days, "attendance day", "attendance days")} counted as ${h.nameOf(n.key)} ${days === 1 ? "goes" : "go"} with it. HR can settle ${days === 1 ? "that day" : "those days"} again with Run a Day Again.`);
  }
  for (const n of rowsOf(h, "job_applicant")) {
    if (!n.row.employee_id || h.going(h.key("employee", n.row.employee_id))) continue;
    const { rows } = await c.query("SELECT full_name FROM employee WHERE employee_id = $1", [n.row.employee_id]);
    if (rows[0]) say(n, `${h.nameOf(n.key)} was hired. The employee record of ${rows[0].full_name} stays: a person is purged on their own.`);
  }
  return out;
}

module.exports = { RULES, posted, notes };
