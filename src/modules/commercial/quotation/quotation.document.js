/**
 * What the quotation's ONE render reads beside its signed fields
 * (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.4 "One HTML render is the preview,
 * the public page and the PDF", §5.7).
 *
 * template.service `loadRecord("QUOTATION")` reads the signed fields (number,
 * date, validity, party, lines, totals: the ones canonical.js hashes) and asks
 * this for the rest: the title, the notes, the terms, the payment days, how
 * each family prints, and the contact. None of it is hashed, so a quotation
 * signed before the worksheet (15590) still reads VALID.
 *
 * Every renderer goes through `render` below or through template.service with
 * the same `variant`, so the staff preview, the public page and the PDF are
 * one function's output over one record.
 */
"use strict";

const repo = require("./quotation.repo");
const rules = require("./quotation.rules");
const { requested } = require("./quotation.mail");
const { subjectInWords } = require("../../operations/_shared/file-route");
const fileFacts = require("../../operations/_shared/file-facts");
const requestFacts = require("../../sales/quote_request/quote_request.facts");
const requestPaper = require("../../sales/quote_request/quote_request.paper");
const { identityPrefix } = require("../../../shared/db/identity-schema");
const { rehearse } = require("../../../shared/db/tx");
const { rateSaid } = require("../../../shared/finance/quotation-in-francs");

const has = (v) => v !== undefined && v !== null && String(v).trim() !== "";

/**
 * Who the client talks to: our person who follows them (owner and CEO,
 * 27/12/2026, QUO-4). The one the quote request is assigned to (on the request
 * or on its lead), else the person in charge of the file; else the company's
 * own sales contact, else its general one, as its legal entity keeps them.
 * NEVER whoever made or sent the paper: a client read the platform account of
 * the person who had set the app up.
 *
 * The name, the work email and the work phone are those of the person's
 * EMPLOYEE record. A login without one is not somebody a client is told to call:
 * the next in the list is, and so for one who left. Never the address they sign in with (E2E-48), nor the
 * mailbox they connected. What a person does not have, the company answers for.
 *
 * People live in the LIVE schema in every environment, companies in the
 * document's own.
 */
async function contact(client, q) {
  const { rows: found } = await client.query(
    `SELECT ARRAY[
              (SELECT owner_user_id FROM quote_request WHERE quote_request_id = $1),
              (SELECT owner_user_id FROM lead WHERE lead_id = COALESCE($2::uuid, (SELECT lead_id FROM quote_request WHERE quote_request_id = $1))),
              (SELECT owner_ops_id FROM dossier_visible WHERE dossier_id = COALESCE($3::uuid, (SELECT dossier_id FROM costing WHERE costing_id = $4)))
            ]::uuid[] AS people,
            ce.name AS company_name, COALESCE(desk.email, ce.email) AS company_email, COALESCE(desk.phone, ce.phone) AS company_phone,
            desk.name AS desk_name
       FROM (SELECT 1) one
       LEFT JOIN LATERAL (
         SELECT COALESCE(NULLIF(trading_name, ''), legal_name) AS name, NULLIF(btrim(email::text), '') AS email, NULLIF(btrim(phone), '') AS phone
           FROM corporate_entity WHERE entity_id = $5) ce ON true
       LEFT JOIN LATERAL (
         SELECT NULLIF(btrim(name), '') AS name, NULLIF(btrim(email::text), '') AS email, NULLIF(btrim(phone), '') AS phone
           FROM entity_contact
          WHERE entity_id = $5 AND is_active AND ('SALES' = ANY(role_tags) OR is_primary)
          ORDER BY COALESCE('SALES' = ANY(role_tags), false) DESC, is_primary DESC, created_at LIMIT 1) desk ON true`,
    [q.quote_request_id || null, q.lead_id || null, q.dossier_id || null, q.costing_id || null, q.entity_id || null],
  );
  const company = found[0] || {};
  const people = (company.people || []).filter(Boolean);
  let person = null;
  if (people.length) {
    const live = await identityPrefix(client);
    const { rows } = await client.query(
      `SELECT COALESCE(NULLIF(btrim(e.signatory_name), ''), NULLIF(btrim(e.full_name), '')) AS name,
              NULLIF(btrim(e.email::text), '') AS email,
              COALESCE(NULLIF(btrim(e.phone_desk), ''), NULLIF(btrim(e.phone_mobile), '')) AS phone
         FROM ${live}app_user u
         JOIN ${live}employee e ON e.employee_id = u.employee_id
        WHERE u.user_id = ANY($1::uuid[]) AND u.status = 'ACTIVE'
        ORDER BY array_position($1::uuid[], u.user_id) LIMIT 1`,
      [people],
    );
    person = rows[0] || null;
  }
  const out = {
    name: (person && person.name) || company.desk_name || company.company_name || null,
    email: (person && person.email) || company.company_email || null,
    phone: (person && person.phone) || company.company_phone || null,
  };
  return has(out.name) || has(out.email) || has(out.phone) ? out : null;
}

/** The quotation's own payment days, else its client's, else its prospect's. Null when none says. */
async function paymentDays(client, q) {
  if (q.payment_terms_days !== null && q.payment_terms_days !== undefined) return Number(q.payment_terms_days);
  const { rows } = q.client_id
    ? await client.query("SELECT payment_terms_days FROM client_master WHERE client_id = $1", [q.client_id])
    : q.lead_id ? await client.query("SELECT payment_terms_days FROM lead WHERE lead_id = $1", [q.lead_id]) : { rows: [] };
  const days = rows[0] ? rows[0].payment_terms_days : null;
  return days === null || days === undefined ? null : Number(days);
}

/**
 * Where a quotation reads its shipment: its file, else its costing's, else what
 * the client asked for (`source` of shipment_details `snapshotOnto`). The
 * costing it comes from reads the same way, so the two say one thing.
 */
async function shipmentSource(client, q) {
  const { rows } = await client.query(
    `SELECT COALESCE($1::uuid, c.dossier_id) AS dossier_id, COALESCE($2::uuid, c.quote_request_id) AS quote_request_id
       FROM (SELECT 1) one LEFT JOIN costing c ON c.costing_id = $3::uuid`,
    [q.dossier_id || null, q.quote_request_id || null, q.costing_id || null],
  );
  const { dossier_id: dossierId = null, quote_request_id: requestId = null } = rows[0] || {};
  if (dossierId || !requestId) return { dossierId };
  return { details: await requestPaper.shipment(client, await requestFacts.load(client, requestId)) };
}

/** The shipment it prices (BIL-14): what it kept when it was approved, else, on a draft, what is known today. */
async function shipment(client, q) {
  const snapshot = q.shipment_details_snapshot || null;
  if (snapshot || q.status !== "DRAFT") return (await fileFacts.forDocument(client, { snapshot })).shipment;
  const { dossierId, details } = await shipmentSource(client, q);
  return (await fileFacts.forDocument(client, { snapshot: details, dossierId, what: "quotation" })).shipment;
}

/**
 * The document fields of one quotation (E2E-11, E2E-12): the title, the notes,
 * the terms, the payment days, how each family prints, and the contact. The
 * payment days are the quotation's own; one saved before 15590 reads the
 * client's (or the prospect's) as it always did. `variant` is accepted and
 * ignored: there is one document since the Full Proposal went.
 *
 * `subject` is what the sheet says it is for (E2E-70): the title, and with none
 * typed the service and the route the client asked for.
 *
 * `exchange` is the rate its invoice will use, on one in another currency
 * (E2E-74). Once fixed it is part of what the client signs (canonical.js).
 *
 * `shipment` is the block of the shipment it prices, which no signature covers.
 */
async function extras(client, q, _variant = {}) {
  const language = rules.languageOf(q);
  const [who, days, asked, exchange, moved] = await Promise.all([
    contact(client, q), paymentDays(client, q), has(q.title) ? {} : requested(client, q.quote_request_id, q.language), rateSaid(client, q),
    shipment(client, q),
  ]);
  return {
    title: q.title || null,
    subject: subjectInWords({ title: q.title, ...asked }, String(language).toLowerCase()) || null,
    record_language: language,
    version: q.version || 1,
    notes: q.notes || null,
    terms: q.terms || null,
    family_billing: q.family_billing && typeof q.family_billing === "object" ? q.family_billing : {},
    // Absent while none was typed, as on a quotation signed before 16620.
    ...(q.family_units && Object.keys(q.family_units).length ? { family_units: q.family_units } : {}),
    contact: who,
    payment_terms_days: days,
    exchange,
    shipment: moved,
  };
}

/** The party a prospect's quotation is addressed to: its company row. */
async function prospectParty(client, leadId) {
  const lead = await repo.leadHead(client, leadId);
  if (!lead) return null;
  return { name: lead.company_name || lead.contact_name || "", lines: [lead.contact_name, lead.email].filter(has) };
}

/**
 * Who the document is addressed to.
 *
 * A quotation that went out keeps the name it went out with
 * (`party_snapshot`, 15730): a prospect who becomes a client on acceptance, or
 * whose NIU Finance completes a week later, changes neither the page the
 * client holds nor the seal on it, which covers this block. A draft reads the
 * records as they are: the client's name and registrations, or the prospect's
 * company row.
 */
async function partyOf(client, q) {
  const kept = q.party_snapshot;
  if (kept && typeof kept === "object") {
    return { name: String(kept.name || ""), lines: Array.isArray(kept.lines) ? kept.lines.map(String) : [] };
  }
  if (!q.client_id && q.lead_id) return (await prospectParty(client, q.lead_id)) || { name: "", lines: [] };
  const c = await repo.clientParty(client, q.client_id);
  return {
    name: (c && c.name) || "",
    lines: c ? [c.niu && `NIU ${c.niu}`, c.rccm && `RCCM ${c.rccm}`].filter(Boolean) : [],
  };
}

/**
 * What the page takes from the records and must not change once it is out: who
 * it is addressed to, and the payment days when the quotation has none of its
 * own (they were the prospect's, and would become the client's).
 */
async function asSent(client, q) {
  const fresh = { ...q, party_snapshot: null };
  const days = await paymentDays(client, q);
  return {
    party_snapshot: JSON.stringify(await partyOf(client, fresh)),
    ...(days === null ? {} : { payment_terms_days: days }),
  };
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

/** The signed file (SIG-03), or null: one paper, whatever the output or the language asked for. */
const signedFile = (client, { id, origin = null, env = "live" }) =>
  require("../../vault/document_signature/signed_paper.service").filed(client, { docType: "QUOTATION", recordId: id, origin, env });

/** What the document says, without printing it: the party, the lines, the totals. */
async function fields(client, id) {
  const rec = await require("../../documents/template/template.service").loadRecord(client, "QUOTATION", id);
  return rec ? rec.data : {};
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

/**
 * A draft as it would print were it saved now, kept nowhere (QUO-06): what is on
 * the worksheet goes through the save itself, the sheet is drawn from it, and all
 * of it is taken back. So the page before saving and the page after are one, down
 * to the refusal of a line that could not be saved.
 */
async function unsavedSheet(client, { id, lines, patch = {}, language = "EN", origin = null, env = "live", actor = {} }) {
  const template = require("../../documents/template/template.service");
  const service = require("./quotation.service");
  return rehearse(client, async () => {
    await service.updateDraft(client, { id, patch, lines, actor });
    return template.documentSheet(client, { docType: "QUOTATION", recordId: id, origin, language: language.toLowerCase(), env });
  });
}

module.exports = { extras, shipmentSource, partyOf, asSent, paymentDays, render, signedFile, unsavedSheet, fields, pdf, contact };
