/**
 * What the quotation's ONE render reads beside its signed fields
 * (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.4 "One HTML render is the preview,
 * the public page and the PDF", §5.7).
 *
 * template.service `loadRecord("QUOTATION")` reads the signed fields (number,
 * date, validity, party, lines, totals: the ones canonical.js hashes) and asks
 * this for the rest: the title, the notes, the terms, the payment days, how
 * each family prints, and the contact. None of it is hashed, so a quotation
 * signed before the worksheet (15550) still reads VALID.
 *
 * Every renderer goes through `render` below or through template.service with
 * the same `variant`, so the staff preview, the public page and the PDF are
 * one function's output over one record.
 */
"use strict";

const repo = require("./quotation.repo");
const rules = require("./quotation.rules");

const has = (v) => v !== undefined && v !== null && String(v).trim() !== "";

/** Who the client talks to: the request's owner, else the company row's, else whoever sent it. */
async function contact(client, q) {
  const { rows } = await client.query(
    `SELECT u.full_name, u.email, u.whatsapp_number
       FROM app_user u
      WHERE u.user_id = COALESCE(
              (SELECT owner_user_id FROM quote_request WHERE quote_request_id = $1),
              (SELECT owner_user_id FROM lead WHERE lead_id = $2),
              $3::uuid)
      LIMIT 1`,
    [q.quote_request_id || null, q.lead_id || null, q.sent_by || null],
  );
  const u = rows[0];
  return u ? { name: u.full_name || null, email: u.email || null, phone: u.whatsapp_number || null } : null;
}

/**
 * The document fields of one quotation (E2E-11, E2E-12): the title, the notes,
 * the terms, the payment days, how each family prints, and the contact. The
 * payment days are the quotation's own; one saved before 15550 reads the
 * client's (or the prospect's) as it always did. `variant` is accepted and
 * ignored: there is one document since the Full Proposal went.
 */
async function extras(client, q, _variant = {}) {
  const [who, terms] = await Promise.all([
    contact(client, q),
    q.payment_terms_days !== null && q.payment_terms_days !== undefined
      ? { rows: [{ payment_terms_days: q.payment_terms_days }] }
      : q.client_id
        ? client.query("SELECT payment_terms_days FROM client_master WHERE client_id = $1", [q.client_id])
        : q.lead_id ? client.query("SELECT payment_terms_days FROM lead WHERE lead_id = $1", [q.lead_id]) : { rows: [] },
  ]);
  const days = terms.rows[0] ? terms.rows[0].payment_terms_days : null;
  return {
    title: q.title || null,
    record_language: rules.languageOf(q),
    version: q.version || 1,
    notes: q.notes || null,
    terms: q.terms || null,
    family_billing: q.family_billing && typeof q.family_billing === "object" ? q.family_billing : {},
    contact: who,
    payment_terms_days: days === null || days === undefined ? null : Number(days),
    share_open: rules.linkState(q) === "OPEN",
  };
}

/** The party a prospect's quotation is addressed to: its company row. */
async function prospectParty(client, leadId) {
  const lead = await repo.leadHead(client, leadId);
  if (!lead) return null;
  return { name: lead.company_name || lead.contact_name || "", lines: [lead.contact_name, lead.email].filter(has) };
}

/**
 * The one render, as HTML: the staff preview and the public page. The PDF is
 * template.service `generate` with the same variant, which builds the same
 * HTML and vaults it.
 */
async function render(client, { id, output = null, language = "EN", origin = null, env = "live" }) {
  const template = require("../../documents/template/template.service");
  const q = await repo.get(client, id);
  const lang = rules.pickLanguage(q, language);
  const out = await template.preview(client, {
    docType: "QUOTATION", recordId: id, origin, env, language: lang.toLowerCase(), variant: { output },
  });
  return { html: out.html, data: out.data, language: lang };
}

/** The PDF of one output in one language, vaulted like every generated document. */
async function pdf(client, { id, output = null, language = "EN", origin = null, env = "live", actor = {} }) {
  const template = require("../../documents/template/template.service");
  const vault = require("../../vault/document_vault/document_vault.service");
  const q = await repo.get(client, id);
  const lang = rules.pickLanguage(q, language);
  const made = await template.generate(client, {
    docType: "QUOTATION", recordId: id, actor, origin, env, language: lang.toLowerCase(), variant: { output },
  });
  const bytes = await vault.fetchBytes(client, made.doc_id);
  return { buffer: bytes.buffer, name: `${q.doc_number || "quotation"}-${lang.toLowerCase()}.pdf`, doc_id: made.doc_id, language: lang };
}

module.exports = { extras, prospectParty, render, pdf, contact };
