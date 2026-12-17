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
 * 15560), the quotation's own language for the confirmation.
 *
 * ── NEVER TWICE ──────────────────────────────────────────────────────────
 *
 * Both run from the outbox, which delivers at least once. Each looks in the
 * send log for its own subject on its own record before sending, so a second
 * delivery sends nothing.
 */
"use strict";

const emailService = require("../../../services/email.service");
const { logger } = require("../../../config/logger");

const esc = (v) => String(v === null || v === undefined ? "" : v)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const langOf = (v) => (String(v || "").toLowerCase().startsWith("fr") ? "fr" : "en");

/** Plain, legible paragraphs: no image, no tracking pixel. */
const shell = (paragraphs) => `<!doctype html><html><body style="margin:0;background:#f4f7fb;font-family:Roboto,'Noto Sans',sans-serif;color:#101e34">
  <div style="max-width:560px;margin:0 auto;padding:28px 24px">${paragraphs
    .map((p) => `<p style="margin:0 0 12px;font-size:14px;line-height:1.55">${esc(p)}</p>`)
    .join("")}</div>
</body></html>`;

/** The company on the document, as the client reads it on the letterhead. */
async function entityName(client, entityId) {
  if (!entityId) return null;
  const { rows } = await client.query(
    "SELECT COALESCE(NULLIF(trading_name, ''), legal_name) AS name FROM corporate_entity WHERE entity_id = $1",
    [entityId],
  );
  return rows[0] ? rows[0].name : null;
}

/** Whether this exact mail already left for this record. */
async function alreadySent(client, { entityRef, subject }) {
  const { rows } = await client.query(
    `SELECT 1 FROM email_send_log
      WHERE entity_ref = $1 AND subject = $2 AND status IN ('QUEUED','SENT','DELIVERED') LIMIT 1`,
    [entityRef, subject],
  );
  return rows.length > 0;
}

/* ── 1. the acknowledgement ──────────────────────────────────────────────── */

function composeAck({ name, reference, company, language }) {
  const lang = langOf(language);
  const who = company || "";
  if (lang === "fr") {
    return {
      subject: `Nous avons bien reçu votre demande ${reference}`,
      lines: [
        `Bonjour ${name || ""},`.replace(" ,", ","),
        `Merci pour votre demande de cotation${who ? ` à ${who}` : ""}. Sa référence est ${reference}.`,
        "Notre équipe étudie votre demande et vous enverra une cotation par e-mail. Si elle a besoin d'une précision, elle vous contactera.",
        "Pour ajouter un document ou une information, répondez simplement à cet e-mail en rappelant la référence.",
      ],
    };
  }
  return {
    subject: `We received your request ${reference}`,
    lines: [
      `Hello ${name || ""},`.replace(" ,", ","),
      `Thank you for your quotation request${who ? ` to ${who}` : ""}. Its reference is ${reference}.`,
      "Our team is reviewing it and will send you a quotation by email. If anything needs clarifying, they will contact you.",
      "To add a document or a detail, simply reply to this email with the reference.",
    ],
  };
}

/**
 * Acknowledge a website request. Only a WEBSITE request with an address; any
 * other answers `{ skipped }`. A mail that cannot leave is thrown, so the
 * outbox retries it.
 */
async function acknowledgeRequest(client, { quoteRequestId }) {
  const { rows } = await client.query(
    `SELECT quote_request_id, public_ref, requester_name, requester_email, requester_language,
            intake_channel, entity_id
       FROM quote_request WHERE quote_request_id = $1`,
    [quoteRequestId],
  );
  const r = rows[0];
  if (!r) return { skipped: "request not found" };
  if (r.intake_channel !== "WEBSITE") return { skipped: "not a website request" };
  if (!r.requester_email) return { skipped: "no address" };
  const entityRef = `quote_request:${r.quote_request_id}`;
  const company = await entityName(client, r.entity_id);
  const mail = composeAck({ name: r.requester_name, reference: r.public_ref || "", company, language: r.requester_language });
  if (await alreadySent(client, { entityRef, subject: mail.subject })) return { skipped: "already sent" };
  await emailService.send(client, {
    to: r.requester_email,
    subject: mail.subject,
    html: shell(mail.lines),
    text: mail.lines.join("\n\n"),
    purpose: "NOTIFICATIONS",
    moduleKey: "MOD-20",
    entityRef,
    sendPoint: "site.quote.ack",
    entityId: r.entity_id || null,
    language: langOf(r.requester_language),
    partyLanguage: langOf(r.requester_language),
  });
  return { sent: true };
}

/* ── 2. the confirmation ─────────────────────────────────────────────────── */

function composeConfirmation({ name, number, company, language }) {
  const lang = langOf(language);
  const doc = number || (lang === "fr" ? "votre devis" : "your quotation");
  if (lang === "fr") {
    return {
      subject: `Devis ${number || ""} accepté : merci`.replace("  ", " "),
      lines: [
        `Bonjour ${name || ""},`.replace(" ,", ","),
        `Merci : ${doc} est accepté et signé${company ? ` avec ${company}` : ""}. Vous trouverez le devis signé en pièce jointe.`,
        "La suite : notre équipe des opérations ouvre votre dossier et vous contactera pour organiser l'expédition (date à laquelle la marchandise est prête, contacts à l'enlèvement et à la livraison).",
        "Pour toute question, répondez simplement à cet e-mail.",
      ],
    };
  }
  return {
    subject: `Quotation ${number || ""} accepted: thank you`.replace("  ", " "),
    lines: [
      `Hello ${name || ""},`.replace(" ,", ","),
      `Thank you: ${doc} is accepted and signed${company ? ` with ${company}` : ""}. The signed quotation is attached.`,
      "Next: our operations team is opening your file and will contact you to arrange the shipment (when the cargo is ready, and who to call at pickup and at delivery).",
      "For any question, simply reply to this email.",
    ],
  };
}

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
  const company = await entityName(client, row.entity_id);
  const { rows: sig } = await client.query(
    `SELECT signer_name FROM document_signature
      WHERE entity_ref = $1 AND party = 'EXTERNAL' AND revoked_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    [entityRef],
  );
  const mail = composeConfirmation({
    name: (sig[0] && sig[0].signer_name) || null, number: row.doc_number, company, language,
  });
  if (await alreadySent(client, { entityRef, subject: mail.subject })) return { skipped: "already sent" };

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
    subject: mail.subject,
    html: shell(mail.lines),
    text: mail.lines.join("\n\n"),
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

module.exports = { acknowledgeRequest, confirmAcceptance, composeAck, composeConfirmation, alreadySent };
