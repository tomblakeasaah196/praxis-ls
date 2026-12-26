/**
 * Request Documents from a lead (lead record, the ⋯ menu).
 *
 * The checklist is the tenant's own: the document types a CLIENT must have on
 * file before activation (`party_document_type.required_for_activation`, the
 * same filter Master Data's compliance uses), so what Sales asks a prospect for
 * is exactly what the client record will need once it is made. A lead that is
 * already a client is checked against its client record: a document already
 * on file is marked, and not ticked by default.
 *
 * The email is the compliance request's own words (compliance_request.mail.js,
 * English or French by the company's preferred language). It is not sent from
 * here: the composer opens with it, bound to `lead:<id>`, so the reply lands on
 * the lead's Activity and its attachments can be filed on a request
 * (quote_request.service `fileFromMail`).
 */
"use strict";

const repo = require("./lead.repo");
const rules = require("../../master/compliance/compliance.rules");
const mail = require("../../vault/compliance_flag/compliance_request.mail");
const paperLanguage = require("../../../services/documents/paper-language");
const { AppError } = require("../../../utils/errors");

/** The client's types, applied as Master Data applies them; a prospect's by its country. */
async function checklistTypes(client, lead) {
  if (lead.client_id) {
    const compliance = require("../../master/compliance/compliance.service");
    return compliance.activationDocTypes(client, { kind: "client", partyId: lead.client_id });
  }
  const { rows } = await client.query("SELECT * FROM party_document_type WHERE is_active = true ORDER BY name");
  return rules.activationTypes(rows, { appliesTo: "CLIENT", category: null, country: lead.country || null, tier: "BASIC" });
}

/** The types a client already holds a scanned copy of. */
async function onFile(client, clientId) {
  if (!clientId) return new Set();
  const { rows } = await client.query(
    "SELECT DISTINCT document_type_id FROM client_document WHERE client_id = $1 AND vault_id IS NOT NULL",
    [clientId],
  );
  return new Set(rows.map((r) => r.document_type_id));
}

/**
 * The checklist and, for the documents picked (by default every one not on
 * file), the email's subject and body in the company's language.
 */
async function documentRequest(client, { leadId, ids = null, language = null }) {
  const lead = await repo.get(client, leadId);
  if (!lead) throw new AppError("NOT_FOUND", "Lead not found", 404);
  const [types, held] = await Promise.all([checklistTypes(client, lead), onFile(client, lead.client_id)]);
  const documents = types.map((t) => ({
    document_type_id: t.document_type_id,
    code: t.code,
    name: t.name,
    on_file: held.has(t.document_type_id),
  }));
  const picked = ids && ids.length
    ? documents.filter((d) => ids.includes(d.document_type_id))
    : documents.filter((d) => !d.on_file);
  const lang = mail.lang((await paperLanguage.fixedInFamily(client, "BUSINESS")) || language || lead.preferred_language || "en");
  const email = picked.length
    ? mail.requestEmail({ partyName: lead.company_name, documents: picked.map((d) => d.name), language: lang })
    : null;
  return {
    lead_id: lead.lead_id,
    to: lead.email || null,
    language: lang,
    documents,
    picked: picked.map((d) => d.document_type_id),
    email,
    entity_ref: `lead:${lead.lead_id}`,
  };
}

module.exports = { documentRequest };
