/**
 * The two emails a client receives on the way from a website request to a
 * signed quotation (end-to-end test 17/12/2026, row E2E-16). Before this the
 * website promised an answer by email and nothing came, and a client who
 * signed received no copy and no word on what happens next.
 *
 *   1. THE ACKNOWLEDGEMENT, after a website request: the reference, what
 *      happens next, and that a reply reaches the team.
 *   2. THE CONFIRMATION, after the client accepts on the quotation link: the
 *      signed quotation as a PDF, and the next steps.
 *
 * ── WHOSE NAME IS ON THEM ────────────────────────────────────────────────
 *
 * The ENTITY ON THE DOCUMENT: the request's entity for the acknowledgement,
 * the quotation's for the confirmation. It decides the sender (send points
 * per entity) and the signature under the mail (E2E-26). Never the workspace
 * name, never another company of the group.
 *
 * ── WHICH LANGUAGE ───────────────────────────────────────────────────────
 *
 * The client's, and one only (owner, 16/12/2026: never both): the language
 * the website was read in for the acknowledgement (`requester_language`,
 * 15580), the quotation's own language for the confirmation.
 *
 * ── NEVER TWICE ──────────────────────────────────────────────────────────
 *
 * Both run from the outbox, which delivers at least once. Each looks in the
 * send log for its own subject on its own record before sending, so a second
 * delivery sends nothing.
 *
 * What they say is quotation.mail.js, with the quotation's own email.
 */
"use strict";

const emailService = require("../../../services/email.service");
const { mailBrand } = require("../../../services/mail-brand");
const { everySubject } = require("@praxis/shared").paperSubjects;
const words = require("../quotation/quotation.mail");
const { langOf } = require("../../../shared/text/figures");
const { logger } = require("../../../config/logger");
const { onlyLanguage } = require("../../site/site_settings/site_switches");

/**
 * Whether this mail already left for this record, in whichever style of subject
 * the company had that day (LAN-04). `about` is what the subject is made of.
 */
async function alreadySent(client, { entityRef, about }) {
  const { rows } = await client.query(
    `SELECT 1 FROM email_send_log
      WHERE entity_ref = $1 AND subject = ANY($2::text[]) AND status IN ('QUEUED','SENT','DELIVERED') LIMIT 1`,
    [entityRef, everySubject(about)],
  );
  return rows.length > 0;
}

/* ── 1. the acknowledgement ──────────────────────────────────────────────── */

/**
 * Acknowledge a website request. Only a WEBSITE request with an address; any
 * other answers `{ skipped }`. A mail that cannot leave is thrown, so the
 * outbox retries it.
 */
async function acknowledgeRequest(client, { quoteRequestId }) {
  const { rows } = await client.query(
    `SELECT quote_request_id, public_ref, requester_email, requester_language,
            intake_channel, entity_id
       FROM quote_request WHERE quote_request_id = $1`,
    [quoteRequestId],
  );
  const r = rows[0];
  if (!r) return { skipped: "request not found" };
  if (r.intake_channel !== "WEBSITE") return { skipped: "not a website request" };
  if (!r.requester_email) return { skipped: "no address" };
  const entityRef = `quote_request:${r.quote_request_id}`;
  // The website's language: the one it is allowed when there is only one (LAN-03).
  const language = (await onlyLanguage(client)) || r.requester_language;
  const company = await words.companyName(client, r.entity_id);
  const mail = words.acknowledged({
    ...(await words.requested(client, r.quote_request_id, language)),
    reference: r.public_ref || "", company, language, style: (await mailBrand(client)).subjectStyle,
  });
  if (await alreadySent(client, { entityRef, about: words.acknowledgedAbout({ reference: r.public_ref, language }) })) return { skipped: "already sent" };
  await emailService.send(client, {
    to: r.requester_email,
    subject: mail.subject,
    ...(await words.dressed(client, mail, { company })),
    purpose: "NOTIFICATIONS",
    moduleKey: "MOD-20",
    entityRef,
    sendPoint: "site.quote.ack",
    entityId: r.entity_id || null,
    language: langOf(language),
    partyLanguage: langOf(language),
  });
  return { sent: true };
}

/* ── 2. the confirmation ─────────────────────────────────────────────────── */

/**
 * Confirm an acceptance to the client, with the signed quotation attached. The
 * address is the one the quotation was SENT to: the person who signed proved
 * they hold it. A PDF that cannot be rendered does not stop the email.
 */
async function confirmAcceptance(client, { quotationId }) {
  const repo = require("../quotation/quotation.repo");
  const rules = require("../quotation/quotation.rules");
  const row = await repo.get(client, quotationId);
  if (!row) return { skipped: "quotation not found" };
  if (!["ACCEPTED", "CONVERTED"].includes(row.status)) return { skipped: `quotation is ${row.status}` };
  const to = await require("./quotation_public.service").recipientOf(client, row);
  if (!to) return { skipped: "no address" };
  const language = rules.languagesOf(row)[0] || "EN";
  const entityRef = `quotation:${row.quotation_id}`;
  const company = await words.companyName(client, row.entity_id);
  const { rows: sig } = await client.query(
    `SELECT signer_name, created_at FROM document_signature
      WHERE entity_ref = $1 AND party = 'EXTERNAL' AND revoked_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    [entityRef],
  );
  const signed = sig[0] || {};
  const asked = await words.requested(client, row.quote_request_id, language);
  const { subjectStyle } = await mailBrand(client);
  const say = (attached) => words.accepted({
    ...asked, number: row.doc_number, language, title: row.title,
    total: row.total_ttc, vat: Number(row.total_ttc || 0) - Number(row.total_ht || 0), currency: row.currency,
    signedBy: signed.signer_name || null, signedOn: signed.created_at || null, attached, style: subjectStyle,
  });
  const { subject } = say(true);
  if (await alreadySent(client, { entityRef, about: words.acceptedAbout({ number: row.doc_number, language }) })) return { skipped: "already sent" };

  let attachment = null;
  try {
    const out = await require("../quotation/quotation.document").pdf(client, {
      id: row.quotation_id, output: row.default_output || null, language,
    });
    if (out && out.buffer && out.buffer.length) attachment = { filename: out.name, content: out.buffer, contentType: "application/pdf" };
  } catch (err) {
    // Headless Chrome may be missing on a fresh deploy (doc/PDF_RENDERING_SETUP.md):
    // the confirmation still goes, and the link still opens the signed copy.
    logger.warn({ err: err && err.message, quotationId }, "[quotation] signed PDF not attached to the confirmation");
  }

  await emailService.send(client, {
    to,
    subject,
    ...(await words.dressed(client, say(Boolean(attachment)), { company })),
    attachments: attachment ? [attachment] : null,
    purpose: "DOCUMENTS",
    moduleKey: "MOD-27",
    entityRef,
    sendPoint: "quotation.accepted",
    entityId: row.entity_id || null,
    // The person who sent it signs the confirmation, under the document's
    // entity (E2E-26).
    actorUserId: row.sent_by || null,
    language: langOf(language),
    partyLanguage: langOf(language),
  });
  return { sent: true, attached: Boolean(attachment) };
}

module.exports = { acknowledgeRequest, confirmAcceptance, alreadySent };
