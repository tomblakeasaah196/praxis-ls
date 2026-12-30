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
const { deliveryProof } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const registry = require("../../../services/documents/templates/registry");
const documentFacts = require("../../../services/documents/templates/document-facts");
const { moduleKeyForDocType, alsoReadDocType } = require("../../vault/document_vault/document_vault.types");
const { owedSql } = require("../../../shared/finance/invoice-owed.sql");
const { recordOf } = require("../../../shared/records/change");
const paperLanguage = require("../../../services/documents/paper-language");
const service = require("./template.service");
const sendable = require("./template.sendable");
const approverSigns = require("../../vault/document_signature/approver-signs");

/** The ref every signature, signing link and email of a document is filed under. */
const refOf = (docType, id) => `${String(docType).toLowerCase()}:${id}`;

/**
 * The record this paper is the page of, for what the page says of it beside the
 * paper (src/modules/record_details). Null for a paper that has none of its own,
 * and for one drawn from a file: a delivery summary is not the file.
 */
function recordBehind(ref) {
  const record = recordOf(ref);
  if (!record) return null;
  const at = record.indexOf(":");
  const kind = record.slice(0, at);
  return kind === "dossier" ? null : { kind, id: record.slice(at + 1) };
}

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

/** What Praxis itself sent for this document, and whether each email left: TEST withholds it, a mail server may refuse it. */
async function systemSends(client, ref) {
  const { rows } = await client.query(
    `SELECT to_address, status, provider_message_id, COALESCE(sent_at, queued_at) AS at
       FROM email_send_log
      WHERE entity_ref = $1
      ORDER BY COALESCE(sent_at, queued_at) DESC
      LIMIT 10`,
    [ref],
  );
  return rows;
}

const same = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
const moment = (v) => new Date(v || 0).getTime();
/** The log's time is the start of the work that sent the email, a few seconds before the link's own. */
const AROUND_MS = 5 * 60_000;

/**
 * The signing links and the emails as rows of history. The email that carried a
 * link, its reminders and its codes are the link's own row; an email that left
 * before the link was made is another one, and keeps its line.
 */
function sentRows(links, sends) {
  const to = (l) => sends.filter((s) => same(s.to_address, l.email));
  const carried = (l) => to(l).sort((a, b) => Math.abs(moment(a.at) - moment(l.sent_at)) - Math.abs(moment(b.at) - moment(l.sent_at)))[0];
  const ofALink = (s) => links.some((l) => same(s.to_address, l.email) && moment(s.at) > moment(l.sent_at) - AROUND_MS);
  return [
    ...links.map((l) => ({ at: l.sent_at, kind: "sign_link", who: l.full_name || l.email, status: l.status, email_status: (carried(l) || {}).status || null })),
    ...sends.filter((s) => !ofALink(s)).map((s) => ({ at: s.at, kind: "emailed", who: s.to_address, status: s.status })),
  ];
}

/**
 * The times an invoice left with its supporting bills (BIL-05). Each send is
 * kept with the invoice, whichever way it went; the log adds the ones that did
 * not leave, and the ids a returned email is recognised by.
 */
async function packageSends(client, invoiceId) {
  const logged = await systemSends(client, `invoice_package:${invoiceId}`);
  const { rows } = await client.query(
    `SELECT sent_to AS to_address, CASE WHEN withheld THEN 'SUPPRESSED' ELSE 'SENT' END AS status, sent_at AS at
       FROM invoice_package_send
      WHERE invoice_id = $1
      ORDER BY sent_at DESC
      LIMIT 10`,
    [invoiceId],
  );
  const known = (r) => logged.some((l) => same(l.to_address, r.to_address) && Math.abs(moment(l.at) - moment(r.at)) < AROUND_MS);
  return [...logged, ...rows.filter((r) => !known(r))];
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
  const sends = [...await systemSends(client, ref), ...(docType === "FINAL_INVOICE" ? await packageSends(client, recordId) : [])];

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

  const history = [
    ...paperRows,
    ...sigs.map((s) => ({ at: s.signed_at, kind: "signed", who: s.signer_name || null, side: isPerson(s) ? "person" : "company" })),
    ...sentRows(links, sends),
  ];

  return {
    doc_type: docType,
    record_id: recordId,
    ref,
    record: recordBehind(ref),
    title: tpl.title,
    number: documentFacts.docNumber(data),
    // Goods handed over without a signature say so here too (BIL-10).
    status: deliveryProof.notSigned(data.proof) ? "DELIVERED_NOT_SIGNED" : data.status || null,
    // A payslip of a payroll nobody validated, an invoice not posted yet: printed
    // with a mark, never sent (PAY-42, E2E-92).
    draft: data.draft === true || Boolean(unsent && unsent.details && unsent.details.status === "DRAFT"),
    unsendable: unsent ? unsent.message : null,
    // A contract, a quotation and an account opening print in the language they
    // were written in, whatever is picked: the page then offers no choice (E2E-118).
    language: lang,
    // Nor where the company is allowed one language for this family (LAN-01).
    language_fixed: Boolean(service.recordLanguageFor(docType, data) || (await paperLanguage.fixed(client, docType))),
    party: documentFacts.partyName(docType, data),
    facts: documentFacts.facts(docType, data, extras),
    filename: service.pdfFileName(docType, data, lang),
    signed_copy_id: data.signed_vault_id || null,
    // Approved, and nobody signed it for the company yet: Sign stands on its page.
    to_sign: await approverSigns.awaited(client, { docType, recordId, status: data.status, draft: data.draft === true }),
    // Where its approval stands, for a paper decided on its own page.
    approval: await approverSigns.standing(client, { docType, recordId, status: data.status }),
    module_key: moduleKeyForDocType(docType),
    also_module_keys: alsoReadDocType(docType),
    signing,
    history,
    // For `mailHistory` to look up what came back; the route takes them out.
    message_ids: sends.map((s) => s.provider_message_id).filter(Boolean),
  };
}

/**
 * What only the mailboxes know: the mail filed against this document that the
 * reader's own mailboxes show, and which of its emails came back. A message
 * still in Drafts went to nobody.
 */
async function mailHistory(identityClient, { ref, userId, messageIds = [] }) {
  const threadRepo = require("../../mail/mail/thread.repo");
  const filed = await threadRepo.timelineByEntity(identityClient, ref, { limit: 10, userId });
  const ours = filed.filter((m) => String(m.direction || "").toUpperCase() === "OUT");
  const drafts = await draftsAmong(identityClient, ours.map((m) => m.email_message_id));
  const written = ours.filter((m) => !drafts.has(m.email_message_id));
  return [
    ...written.map((m) => ({ at: m.received_at, kind: "emailed", who: m.to_address || null, subject: m.subject || null })),
    ...await cameBack(identityClient, { written: written.map((m) => m.email_message_id), messageIds }),
  ];
}

async function draftsAmong(client, ids) {
  if (!ids.length) return new Set();
  const { rows } = await client.query("SELECT email_message_id FROM email_message WHERE email_message_id = ANY($1::uuid[]) AND folder = 'DRAFTS'", [ids]);
  return new Set(rows.map((r) => r.email_message_id));
}

/** The returns a mail server reported for these emails. A delay is not a return: the message may still arrive. */
async function cameBack(client, { written, messageIds }) {
  if (!written.length && !messageIds.length) return [];
  const { rows } = await client.query(
    `SELECT recipient::text AS who, max(reported_at) AS at
       FROM email_bounce
      WHERE bounce_type = 'HARD'
        AND (original_message_id = ANY($1::uuid[]) OR original_message_id_header = ANY($2::text[]))
      GROUP BY recipient, COALESCE(original_message_id::text, original_message_id_header)
      ORDER BY max(reported_at) DESC
      LIMIT 10`,
    [written, messageIds],
  );
  return rows.map((r) => ({ at: r.at, kind: "returned", who: r.who }));
}

/** Newest first, at most `max`, undated rows last. */
function sortHistory(items, max = 20) {
  return items
    .filter(Boolean)
    .sort((a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime())
    .slice(0, max);
}

module.exports = { summary, mailHistory, sortHistory, sentRows, refOf, recordBehind, contractSigning };
