/**
 * What somebody outside already has of a paper: it was sent, opened, received
 * or signed (part A of the purge brief, the owner's answers of 26/12/2026). The
 * purge is still allowed; the preview says who and when, and the console asks
 * once more before it runs. When the paper's number is free again, the preview
 * adds that the old copy and the next paper will carry the same one.
 */
"use strict";

const { REF_ID } = require("./traces");

/** dd/mm/yyyy: a date a person reads (CLAUDE.md, second rule). */
function dmy(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(d);
}

/** The papers somebody outside may hold, and who that is. */
const HOLDER = {
  invoice: "client", quotation: "client", costing: "client", transit_order: "client", delivery_note: "client",
  purchase_order: "supplier", quote_request: "client", client_application: "client",
  hr_contract: "employee", salary_advance_request: "employee", contact_enquiry: "person who wrote",
  job_applicant: "applicant",
};

/** Statuses of an invoice the client has not been given. */
const UNISSUED = ["DRAFT", "SUBMITTED_FOR_VALIDATION", "SUBMITTED_FOR_APPROVAL"];

const on = (d) => (d ? ` on ${dmy(d)}` : "");
const by = (who) => (who ? ` by ${who}` : "");

/** Everything sent or signed about the rows of the plan, read once: { mailed: id -> date, signed: id -> [signature] }. */
async function outside(c, h) {
  if (h.outside) return h.outside;
  const ids = [...h.nodes.values()].filter((n) => HOLDER[n.table]).map((n) => n.id);
  const mailed = new Map();
  const signed = new Map();
  h.outside = { mailed, signed };
  if (!ids.length) return h.outside;
  const later = (id, at) => {
    if (id && at && (!mailed.has(id) || new Date(at) > new Date(mailed.get(id)))) mailed.set(id, at);
  };
  const { rows: sent } = await c.query(
    `SELECT ${REF_ID("entity_ref")} AS id, max(created_at) AS last FROM immutable_ledger
      WHERE action = 'document.sent' AND ${REF_ID("entity_ref")} = ANY($1::text[]) GROUP BY 1`,
    [ids],
  );
  for (const r of sent) later(r.id, r.last);
  const paperOf = new Map([...h.nodes.values()].filter((n) => n.table === "document_vault").map((n) => [n.id, (h.nodes.get(n.parent) || {}).id]));
  const { rows: mail } = await c.query(
    `SELECT ${REF_ID("entity_ref")} AS id, document_vault_id, max(COALESCE(sent_at, queued_at)) AS last FROM email_send_log
      WHERE (${REF_ID("entity_ref")} = ANY($1::text[]) OR document_vault_id = ANY($2::uuid[])) AND status IN ('SENT', 'DELIVERED')
      GROUP BY 1, 2`,
    [ids, [...paperOf.keys()]],
  );
  for (const r of mail) for (const id of [r.id, paperOf.get(r.document_vault_id)]) later(id, r.last);
  if (h.cat.pkOf("document_signature")) {
    const { rows } = await c.query(
      `SELECT ${REF_ID("entity_ref")} AS id, signer_name, signed_at FROM document_signature
        WHERE ${REF_ID("entity_ref")} = ANY($1::text[]) AND party = 'EXTERNAL' AND revoked_at IS NULL ORDER BY signed_at`,
      [ids],
    );
    for (const r of rows) signed.set(r.id, [...(signed.get(r.id) || []), r]);
  }
  return h.outside;
}

/**
 * Plain sentences saying how this paper already reached somebody.
 * @param h  the plan being built (plan.js), once its tree is whole
 */
async function received(c, h, n) {
  if (n.table === "vacancy") return n.row.posted_to_website && n.row.published_at ? [`${h.nameOf(n.key)} was published on the website${on(n.row.published_at)}.`] : [];
  const holder = HOLDER[n.table];
  if (!holder) return [];
  const name = h.nameOf(n.key);
  const out = [];
  if (n.table === "invoice") {
    if (n.row.type === "FINAL" && !UNISSUED.includes(n.row.status)) out.push(`${name} is visible to the client on their portal.`);
    const { rows } = await c.query("SELECT count(*)::int AS n FROM invoice_client_bundle WHERE invoice_id = $1 AND published_at IS NOT NULL", [n.id]);
    if (rows[0].n) out.push(`${name} was shared with the client in a document bundle.`);
    const { rows: sent } = await c.query("SELECT sent_to, sent_at FROM invoice_package_send WHERE invoice_id = $1 AND NOT withheld ORDER BY sent_at DESC LIMIT 1", [n.id]);
    if (sent[0]) out.push(`${name} was sent to the client with its supporting bills (${sent[0].sent_to})${on(sent[0].sent_at)}.`);
  }
  const known = await outside(c, h);
  if (n.row.sent_at) out.push(`${name} was sent to the ${holder}${n.row.sent_to ? ` (${n.row.sent_to})` : ""}${on(n.row.sent_at)}.`);
  if (n.table === "quotation" && n.row.viewed_at) out.push(`The client opened ${name} on ${dmy(n.row.viewed_at)}.`);
  if (!n.row.sent_at && known.mailed.has(n.id)) out.push(`${name} was emailed to the ${holder} on ${dmy(known.mailed.get(n.id))}.`);
  // Signed online by somebody outside, or signed or received on paper.
  const signatures = known.signed.get(n.id) || [];
  for (const s of signatures) out.push(`${name} was signed${by(s.signer_name)}${on(s.signed_at)}.`);
  const signed = n.row.signed_at || n.row.signed_on;
  if (!signatures.length && signed) out.push(`${name} was signed${by(n.row.signed_by_name || n.row.signatory_name || n.row.employee_name)}${on(signed)}.`);
  if (n.row.received_at) out.push(`${name} was received${by(n.row.received_by_name)}${on(n.row.received_at)}.`);
  return out;
}

/** The old copy and the next paper would carry the same number. */
function reused(number, holder) {
  return `The number ${number} goes to the next one, so the ${holder} may hold an old copy with the same number.`;
}

module.exports = { received, reused, dmy, HOLDER, UNISSUED };
