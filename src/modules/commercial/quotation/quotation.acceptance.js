/**
 * What proves that the client accepted (owner and CEO, 27/12/2026; QUO-8).
 *
 *   "when we click on record acceptance ... accepted by mail, a field comes
 *    where you can search for the mail ... signed a physical copy ... issued a
 *    purchase order, and we upload the purchase order here."
 *
 *   EMAIL            the message where they said yes. It is chosen among the
 *                    emails its reader may open, and printed to a PDF that is
 *                    kept: a mailbox can be emptied, an acceptance cannot.
 *   SIGNED_COPY      the copy they signed by hand.
 *   PURCHASE_ORDER   their order, with its number.
 *
 * The proof is a document of the quotation, and of the operations file it
 * opens as soon as there is one (`service.attachToFile`). An acceptance through
 * the client's own link or portal is its own proof and asks for none of this.
 *
 * ── TWO SCHEMAS ─────────────────────────────────────────────────────────────
 *
 * Mail lives in LIVE whatever environment the quotation is in, and a request's
 * two ways to the database share one connection: the controller reads the email
 * first, prints it with no connection held, then writes.
 */
"use strict";

const repo = require("./quotation.repo");
const service = require("./quotation.service");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { quotation: shared } = require("@praxis/shared");
const kit = require("../../../services/documents/templates/kit");

// Read when used: Mail and the Vault reach back into the modules they serve.
const vault = () => require("../../vault/document_vault/document_vault.service");
const mailThreads = () => require("../../mail/mail/thread.repo");

const ref = (id) => `quotation:${id}`;
/** What each proof is filed as in the document library. */
const FILED_AS = { EMAIL: "QUOTATION_ACCEPTANCE_EMAIL", SIGNED_COPY: "QUOTATION_SIGNED", PURCHASE_ORDER: "CLIENT_PURCHASE_ORDER" };
const SCANS = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
const CONVERSATIONS = 20;
const SHOWN = 20;

/** Who its emails are with: the company's people, its records and its file. */
async function about(client, id) {
  const q = await service.acceptable(client, id);
  const who = await require("../../vault/signature_request/signature_request.candidates").counterpartyFor(client, { docType: "QUOTATION", entityRef: ref(id) });
  return {
    refs: [ref(id), q.client_id && `client:${q.client_id}`, q.lead_id && `lead:${q.lead_id}`, q.dossier_id && `dossier:${q.dossier_id}`].filter(Boolean),
    addresses: [...new Set([q.sent_to, ...((who && who.signatories) || []).map((c) => c.email)].filter(Boolean).map((a) => String(a).toLowerCase()))],
  };
}

/** The emails that may hold their yes: the latest received from them, or what a search finds. */
async function emails(mail, { actor, refs, addresses, q = "" }) {
  const words = String(q || "").trim();
  const threads = await require("../../mail/mail/thread.service").toAnswer(mail, actor, { q: words, refs, addresses, limit: CONVERSATIONS });
  if (!threads.length) return [];
  return mailThreads().received(mail, threads.map((t) => t.email_thread_id), SHOWN);
}

/** The email chosen, as its reader sees it. Asked again here: the id comes from a browser. */
async function readEmail(mail, { actor, messageId }) {
  const seen = actor && actor.user_id ? await mailThreads().messageIfVisible(mail, actor.user_id, messageId) : null;
  if (!seen) throw new AppError("EMAIL_GONE", "This email is no longer here, or you cannot open it. Choose another one.", 422);
  const body = await require("../../mail/mail/body.service").getBody(mail, messageId);
  const head = await mailThreads().messageHead(mail, messageId);
  return { ...head, body_html: (body && body.body_html) || null };
}

const WORDS = {
  from: { en: "From", fr: "De" }, to: { en: "To", fr: "À" }, cc: { en: "Cc", fr: "Cc" },
  date: { en: "Received", fr: "Reçu le" }, subject: { en: "Subject", fr: "Objet" },
  picture: { en: "Picture not included", fr: "Image non incluse" },
};

/** The page an email is printed on: its own words, under who wrote it, to whom and when. */
function emailPage(email, { language = "EN", timeZone = kit.DEFAULT_TIME_ZONE } = {}) {
  const lang = language === "FR" ? "fr" : "en";
  const at = new Date(email.received_at);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  const list = (v) => (Array.isArray(v) ? v.join(", ") : v);
  const row = (key, value) => (value ? `<tr><th>${WORDS[key][lang]}</th><td>${kit.esc(value)}</td></tr>` : "");
  const from = [email.from_name, `<${email.from_address}>`].filter(Boolean).join(" ");
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${kit.esc(email.subject || "")}</title><style>
    @page{size:A4;margin:14mm}
    body{margin:0;font:13px/1.5 "Noto Sans",Arial,sans-serif;color:#0E1B2E}
    table.head{width:100%;border-collapse:collapse;margin:0 0 16px;border-bottom:1px solid #B9C5D6}
    .head th{width:80px;padding:3px 12px 3px 0;text-align:left;vertical-align:top;font-weight:400;color:#5B6B82}
    .head td{padding:3px 0;overflow-wrap:anywhere} .head tr:last-child>*{padding-bottom:12px}
    [data-mail]{position:relative;overflow:hidden;contain:layout paint} pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;margin:0}
  </style></head><body><table class="head">${[
    row("subject", email.subject), row("from", from), row("to", list(email.to_address)), row("cc", list(email.cc_address)),
    row("date", `${kit.dateFmt(at, timeZone)}, ${time}`),
  ].join("")}</table>${email.body_html ? '<div data-mail="1"></div>' : `<pre>${kit.esc(email.body_text || email.body_preview || "")}</pre>`}</body></html>`;
}

/** Printed the way Mail prints its certified copies: nothing is loaded, nothing of theirs leaves its box. */
async function printEmail(email, look = {}) {
  const notice = WORDS.picture[look.language === "FR" ? "fr" : "en"];
  try {
    const { buffer } = await require("../../mail/certified_copy/print").printCopy(emailPage(email, look), email.body_html ? { 1: { html: email.body_html, notice } } : {});
    return buffer;
  } catch (err) {
    logger.error({ err, email_message_id: email.email_message_id }, "[quotation] the email that accepts it could not be printed");
    throw new AppError("EMAIL_NOT_COPIED", "A copy of this email could not be made, so the acceptance was not recorded. Try again in a moment.", 503);
  }
}

/** The name its copy goes by: the subject, without what a file name cannot hold. */
const fileNameOf = (subject) => `${String(subject || "").replace(/[^\p{L}\p{N}._-]+/gu, " ").trim().slice(0, 80) || "Email"}.pdf`;

/** Keep a proof on its quotation: the scan a person picked, or the copy of an email. */
async function keep(client, { id, how, file, slug = null, actor = {} }) {
  const q = await service.acceptable(client, id);
  if (!file) throw new AppError("BAD_FILE", "Choose the file first.", 422);
  return vault().createDocument(client, {
    entityRef: ref(id), docType: FILED_AS[how], file, originalName: file.originalname, dossierId: q.dossier_id || null, clientId: q.client_id || null,
    allowedTypes: SCANS, sniff: true, slug, actor,
  });
}

/** The document that proves it: on this quotation, and of the kind that was said. */
async function proofOf(client, { id, how, documentId }) {
  const doc = await repo.proofDocument(client, documentId);
  if (!doc || doc.entity_ref !== ref(id) || doc.doc_type !== FILED_AS[how]) {
    throw new AppError("ACCEPTANCE_PROOF_MISSING", how === "PURCHASE_ORDER" ? "Upload the client's purchase order first." : "Upload the signed copy first.", 422);
  }
  return doc;
}

/**
 * Record it, with its proof. `email` is what `readEmail` answered, and `copy`
 * its PDF. The person who said yes is who wrote that email, or who signed when
 * the reader typed a name.
 */
async function record(client, { id, input, email = null, copy = null, slug = null, actor = {} }) {
  const how = shared.ACCEPTANCE_WAYS.includes(input.how) ? input.how : null;
  if (!how) throw new AppError("ACCEPTANCE_PROOF_MISSING", "Say how the client accepted, and add the proof.", 422);
  if (how === "EMAIL" && !(email && copy)) {
    throw new AppError("ACCEPTANCE_PROOF_MISSING", "Choose the email where the client accepted. It is recorded on the quotation's own page.", 422);
  }
  const doc = how === "EMAIL"
    ? await keep(client, { id, how, slug, actor, file: { buffer: copy, mimetype: "application/pdf", originalname: fileNameOf(email.subject) } })
    : await proofOf(client, { id, how, documentId: input.document_id });
  const by = {
    name: input.by_name || (email && (email.from_name || email.from_address)) || null,
    email: input.by_email || (email && email.from_address) || null,
  };
  return service.accept(client, {
    id, convert: input.convert === true, actor, via: "STAFF", by: by.name || by.email ? by : null,
    proof: {
      how, documentId: doc.doc_id,
      orderNumber: how === "PURCHASE_ORDER" ? input.order_number : null,
      email: email ? { email_message_id: email.email_message_id, subject: email.subject || null, from: email.from_address, received_at: email.received_at } : null,
    },
  });
}

module.exports = { FILED_AS, about, emails, readEmail, emailPage, printEmail, keep, record };
