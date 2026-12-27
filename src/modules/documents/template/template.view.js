/**
 * The document View page (`/documents/:docType/:id`): what goes BESIDE the
 * document.
 *
 * The page shows the PDF itself (`GET /:docType/:id/pdf`, the same render as
 * Download), so nothing here redraws the document. This answers the slim
 * panel next to it: status, a few facts chosen per type, the file name, who has
 * signed, and what has happened to the document since it was made.
 *
 * Gated like the PDF: the module that owns the doc type, `view` (see the
 * routes). The history reads only rows about THIS document: its signatures,
 * the signing links sent for it, and the mail sent with it. Mail is identity
 * data, so the controller reads that part on the identity connection, through
 * the mailbox's own visibility rule.
 */
"use strict";
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const registry = require("../../../services/documents/templates/registry");
const documentFacts = require("../../../services/documents/templates/document-facts");
const { moduleKeyForDocType } = require("../../vault/document_vault/document_vault.types");
const { owedSql } = require("../../../shared/finance/invoice-owed.sql");
const paperLanguage = require("../../../services/documents/paper-language");
const service = require("./template.service");
const sendable = require("./template.sendable");

/** The ref every signature, signing link and email of a document is filed under. */
const refOf = (docType, id) => `${String(docType).toLowerCase()}:${id}`;

/** What an invoice still owes (invoice-owed.sql). */
async function invoiceOwed(client, invoiceId) {
  const { rows } = await client.query(
    `SELECT ${owedSql("i")} AS owed FROM invoice i WHERE i.invoice_id = $1`,
    [invoiceId],
  );
  return rows[0] ? Number(rows[0].owed) : null;
}

/** Why its lines differ from the accepted quotation, when somebody had to say. For staff only, and never printed. */
async function offQuotation(client, invoiceId) {
  const { rows } = await client.query("SELECT pricing_override_reason AS reason FROM invoice WHERE invoice_id = $1", [invoiceId]);
  return rows[0] ? rows[0].reason : null;
}

/** The services billed without VAT and the reason written for each. For staff only, and never printed. */
async function withoutVat(client, invoiceId) {
  const { rows } = await client.query(
    `SELECT COALESCE(NULLIF(di.label_en, ''), il.label) AS label_en, COALESCE(NULLIF(di.label_fr, ''), il.label) AS label_fr, btrim(il.vat_reason) AS reason
       FROM invoice_line il LEFT JOIN dictionary_item di ON di.dictionary_item_id = il.dictionary_item_id
      WHERE il.invoice_id = $1 AND btrim(il.vat_reason) <> ''
      ORDER BY il.line_no`,
    [invoiceId],
  );
  return rows;
}

/** Who has signed this document, live signatures only, oldest first. */
async function signatures(client, ref) {
  const { rows } = await client.query(
    `SELECT signer_name, party, sign_reason, signed_at
       FROM document_signature
      WHERE entity_ref = $1 AND revoked_at IS NULL
      ORDER BY signed_at`,
    [ref],
  );
  return rows;
}

/** The signing links sent for this document, newest first. */
async function signingLinks(client, ref) {
  const { rows } = await client.query(
    `SELECT p.full_name, p.email, p.status, p.sent_at, p.settled_at, r.status AS request_status
       FROM signature_request r
       JOIN signature_party p ON p.request_id = r.request_id
      WHERE r.entity_ref = $1 AND p.sent_at IS NOT NULL
      ORDER BY p.sent_at DESC
      LIMIT 10`,
    [ref],
  );
  return rows;
}

/** System sends of this document (the older direct send, notifications). */
async function systemSends(client, ref) {
  const { rows } = await client.query(
    `SELECT to_address, status, COALESCE(sent_at, queued_at) AS at
       FROM email_send_log
      WHERE entity_ref = $1
      ORDER BY COALESCE(sent_at, queued_at) DESC
      LIMIT 10`,
    [ref],
  );
  return rows;
}

const PERSON_REASONS = new Set(["READ_APPROVED", "ACKNOWLEDGED", "ACCEPTED"]);
const isPerson = (s) => PERSON_REASONS.has(s.sign_reason) || s.party === "EXTERNAL";

/**
 * A contract signed on paper: HR marks it Signed and types who signed and when
 * (`hr_contract.signed_on`, `signed_by_name`, `countersigned_by_name`). No
 * signature row exists for those, so without this the panel read "Not yet" on
 * both sides of a contract whose status says Signed.
 */
async function paperSigning(client, recordId) {
  const { rows } = await client.query(
    `SELECT signed_on, signed_by_name, countersigned_by_name
       FROM hr_contract WHERE hr_contract_id = $1`,
    [recordId],
  );
  return rows[0] || null;
}

/**
 * The contract's signing position, for Send for Signature (EMP-04): it can go
 * once the contract is issued and the company has signed, and not after the
 * person has. The same reading `hr_contract.sign.state` makes. Each side is its
 * electronic signature when there is one, else what was recorded on paper; a
 * Signed contract with nothing recorded still reads as signed, never "Not yet".
 */
function contractSigning(status, sigs, recipient, paper = null) {
  const person = sigs.find(isPerson) || null;
  const company = sigs.find((s) => s !== person && !isPerson(s)) || null;
  const p = paper || {};
  const side = (s, paperName) => {
    if (s) return { name: s.signer_name || null, at: s.signed_at, paper: false };
    if (paperName || status === "SIGNED") return { name: paperName || null, at: p.signed_on || null, paper: true };
    return null;
  };
  let blocked = null;
  if (status !== "ISSUED") blocked = status === "SIGNED" ? "SIGNED" : "NOT_ISSUED";
  else if (person || p.signed_by_name) blocked = "SIGNED";
  else if (!company) blocked = "COMPANY_FIRST";
  else if (!recipient) blocked = "NO_EMAIL";
  return {
    company: side(company, p.countersigned_by_name),
    person: side(person, p.signed_by_name),
    email: recipient || null,
    blocked,
  };
}

async function summary(client, { docType, recordId, language = null }) {
  const tpl = registry.get(docType);
  if (!tpl) throw new AppError("UNKNOWN_DOC", `No template '${docType}'`, 404);
  if (tpl.report) throw new AppError("NOT_A_RECORD", `${docType} is a report, not a record`, 422);
  const rec = await service.loadRecord(client, docType, recordId);
  if (!rec) throw new AppError("NOT_FOUND", `No ${docType} ${recordId}`, 404);
  const data = rec.data || {};
  const lang = await service.documentLanguage(client, docType, rec, language);
  const ref = refOf(docType, recordId);

  // Why it may not be emailed as it stands: the rule Send and the composer read.
  const unsent = await sendable.refusal(client, { docType, recordId, rec });

  const extras = {};
  if (docType === "FINAL_INVOICE") {
    // Nothing is owed on an invoice that still waits for its approval: no figure, not "0".
    if (!data.draft) extras.owed = await invoiceOwed(client, recordId);
    extras.off_quotation = await offQuotation(client, recordId);
    extras.without_vat = await withoutVat(client, recordId);
  }

  const sigs = await signatures(client, ref);
  const links = await signingLinks(client, ref);
  const sends = await systemSends(client, ref);

  let signing = null;
  if (docType === "EMPLOYMENT_CONTRACT") {
    // The address on the employee's file, as Send for Signature will use it.
    let recipient = null;
    try {
      const candidates = require("../../vault/signature_request/signature_request.candidates");
      const who = await candidates.counterpartyFor(client, { docType, entityRef: ref });
      const first = who && (who.signatories || [])[0];
      recipient = (first && first.email) || null;
    } catch (err) {
      /* @silent:parse the address only labels the button; Send for Signature
         resolves it again on the server and says plainly when there is none. */
      logger.warn({ err: err && err.message, doc_type: docType }, "[documents] view without the signer's address");
    }
    signing = contractSigning(data.status, sigs, recipient, await paperSigning(client, recordId));
  }

  // A side signed on paper, with a date, is part of the story too.
  const paperRows = [];
  if (signing) {
    for (const s of ["company", "person"]) {
      const v = signing[s];
      if (v && v.paper && v.at) paperRows.push({ at: v.at, kind: "signed", who: v.name, side: s, paper: true });
    }
  }

  const linkEmails = new Set(links.map((l) => String(l.email || "").toLowerCase()));
  const history = [
    ...paperRows,
    ...sigs.map((s) => ({ at: s.signed_at, kind: "signed", who: s.signer_name || null, side: isPerson(s) ? "person" : "company" })),
    ...links.map((l) => ({ at: l.sent_at, kind: "sign_link", who: l.full_name || l.email, status: l.status })),
    ...sends
      .filter((s) => !linkEmails.has(String(s.to_address || "").toLowerCase()))
      .map((s) => ({ at: s.at, kind: "emailed", who: s.to_address, status: s.status })),
  ];

  return {
    doc_type: docType,
    record_id: recordId,
    ref,
    title: tpl.title,
    number: documentFacts.docNumber(data),
    status: data.status || null,
    // A payslip of a payroll nobody validated, an invoice not posted yet: printed
    // with a mark, never sent (PAY-42, E2E-92).
    draft: data.draft === true || Boolean(unsent && unsent.details && unsent.details.status === "DRAFT"),
    unsendable: unsent ? unsent.message : null,
    // A contract prints in the language it was drafted in, whatever is picked.
    language: lang,
    // One language allowed for this family of papers (LAN-01): nothing to pick.
    language_fixed: (docType === "EMPLOYMENT_CONTRACT" && !!data.language) || Boolean(await paperLanguage.fixed(client, docType)),
    party: documentFacts.partyName(docType, data),
    facts: documentFacts.facts(docType, data, extras),
    filename: service.pdfFileName(docType, data, lang),
    signed_copy_id: data.signed_vault_id || null,
    module_key: moduleKeyForDocType(docType),
    signing,
    history,
  };
}

/** Outbound mail filed against this document that the reader's mailboxes show. */
async function mailHistory(identityClient, { ref, userId }) {
  const threadRepo = require("../../mail/mail/thread.repo");
  const rows = await threadRepo.timelineByEntity(identityClient, ref, { limit: 10, userId });
  return rows
    .filter((m) => String(m.direction || "").toUpperCase() === "OUT")
    .map((m) => ({ at: m.received_at, kind: "emailed", who: m.to_address || null, subject: m.subject || null }));
}

/** Newest first, at most `max`, undated rows last. */
function sortHistory(items, max = 20) {
  return items
    .filter(Boolean)
    .sort((a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime())
    .slice(0, max);
}

module.exports = { summary, mailHistory, sortHistory, refOf, contractSigning };
