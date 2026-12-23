/**
 * My HR › Documents: a signed-in employee's own staff papers (15/12/2026).
 *
 * The same papers the 360's Documents tab shows HR, seen from the other side:
 * every paper on the person's record (what HR filed and what they sent), every
 * request HR made of them, and a way to send a paper, asked for or not.
 *
 * ── THE SELF LOCK ───────────────────────────────────────────────────────────
 *
 * Exactly employees.self.js's: the employee id is the SESSION's
 * (`req.user.employee_id`), never a parameter. A document or request id in a
 * path is looked up WITH that employee id, so another person's id is the same
 * 404 as a made-up one. No MOD-02 grant, for the reason `/employees/mine`
 * takes none: a person is entitled to their own papers, and MOD-02 view would
 * hand them the whole roster.
 *
 * ── WHAT THEY SEE (owner, 15/12/2026) ───────────────────────────────────────
 *
 *   1. Every file on their record opens and downloads.
 *   2. They may send a paper nobody asked for; it lands To Check like the rest.
 *   3. A simple status per paper (Accepted, To Check, Sent Back, Expiring,
 *      Expired) and the reason HR gave when it sent one back. Nothing else HR
 *      wrote: no internal note, no checker, no document number.
 *
 * The response is an allow-list (`documentView`, `requestView`), like the link
 * page's, so a column added to `employee_document` later is not shown to the
 * employee by accident.
 */
"use strict";

const rules = require("./employees.papers.rules");
const repo = require("./employees.papers.repo");
const papers = require("./employees.papers.service");
const { AppError } = require("../../../utils/errors");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const unlinked = () => new AppError("NO_EMPLOYEE_RECORD", "Your account is not linked to an employee record. Ask HR to link it.", 404);
const gone = () => new AppError("NOT_FOUND", "That document is not on your record", 404);

/** YYYY-MM-DD, whether pg handed back a Date or a string. */
function day(v) {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

/**
 * One paper's status as the employee reads it. HR's own vocabulary (OK,
 * TO_CHECK, REJECTED) is translated to the owner's four words plus Expired.
 */
function documentStatus(d, today) {
  if (String(d.verification_status || "").toUpperCase() === "REJECTED") return "SENT_BACK";
  if (rules.awaitingCheck(d)) return "TO_CHECK";
  const left = rules.daysUntil(d.expires_on, today);
  if (left !== null && left < 0) return "EXPIRED";
  if (left !== null && left <= rules.EXPIRING_DAYS) return "EXPIRING";
  return "ACCEPTED";
}

const documentView = (d, today) => {
  const status = documentStatus(d, today);
  return {
    document_id: d.document_id,
    name: d.document_type_name || d.title || "Document",
    status,
    expires_on: day(d.expires_on),
    filed_on: day(d.created_at),
    sent_by_me: String(d.source || "").toUpperCase() === "EMPLOYEE",
    sent_back_reason: status === "SENT_BACK" ? d.rejection_reason || null : null,
    has_file: d.has_file === true,
    filename: d.original_name || null,
  };
};

/**
 * A request as the employee reads it. OPEN and REJECTED wait on them; the
 * others are answered (SUBMITTED, ACCEPTED) or withdrawn (CANCELLED).
 */
const requestView = (r) => ({
  request_id: r.request_id,
  document_type_id: r.document_type_id,
  name: r.document_type_name,
  status: r.status,
  note: r.note || null,
  due_on: day(r.due_on),
  sent_back_reason: r.status === "REJECTED" ? r.review_note || null : null,
  asks_expiry: r.requires_expiry === true,
  document_id: r.employee_document_id || null,
  asked_on: day(r.created_at),
});

/**
 * Everything the tab shows. A paper HR sent back stays in the list with its
 * reason until something replaces it: a newer paper of the same type, or the
 * request it answered (which carries the same reason and the Send button).
 */
async function mine(client, employeeId, { today } = {}) {
  if (!employeeId) throw unlinked();
  const person = await repo.person(client, employeeId);
  if (!person) throw unlinked();
  const now = day(today) || new Date().toISOString().slice(0, 10);
  const docs = await repo.ownDocuments(client, employeeId);
  const reqs = await repo.requests(client, employeeId);
  const askedAgain = new Set(reqs.filter((r) => rules.OPEN_REQUEST.has(r.status)).map((r) => r.document_type_id));
  const ms = (v) => new Date(v || 0).getTime();
  const shown = docs.filter((d) => {
    if (d.is_active !== false) return true;
    if (askedAgain.has(d.document_type_id)) return false;
    return !docs.some((o) => o !== d && o.is_active !== false && o.document_type_id === d.document_type_id && ms(o.created_at) > ms(d.created_at));
  });
  const types = await repo.employeeTypes(client);
  return {
    documents: shown.map((d) => documentView(d, now)),
    requests: reqs.map(requestView),
    // What Add Document offers: every staff paper the company keeps.
    types: types.map((t) => ({ document_type_id: t.document_type_id, name: t.name, asks_expiry: t.requires_expiry === true })),
  };
}

/**
 * Send one paper: against a request (`request_id`), or unasked
 * (`document_type_id`). An unasked paper of a type HR has an open request for
 * answers that request, so HR never sees the same paper twice.
 *
 * `notify` tells HR. With a request, whoever asked; without one, everyone who
 * can check papers (MOD-02 edit), since nobody is waiting for it.
 */
async function send(client, { employeeId, body = {}, file, slug, actor = {}, notify = null, notifyMany = null }) {
  if (!employeeId) throw unlinked();
  const person = await repo.person(client, employeeId);
  if (!person) throw unlinked();
  if (person.status === "TERMINATED") throw new AppError("EMPLOYEE_TERMINATED", "Your record is closed. Send papers to HR directly", 409);
  if (!file || !file.buffer) throw new AppError("VALIDATION_ERROR", "Attach the document", 422, { file: ["Required"] });

  const requestId = body.request_id ? String(body.request_id) : null;
  const typeId = body.document_type_id ? String(body.document_type_id) : null;
  let request = null;
  let type = null;
  if (requestId) {
    if (!UUID.test(requestId)) throw new AppError("NOT_FOUND", "That request is no longer open", 404);
    request = await repo.request(client, requestId);
    if (!request || request.employee_id !== employeeId || !rules.OPEN_REQUEST.has(request.status)) {
      throw new AppError("NOT_FOUND", "That request is no longer open", 404);
    }
  } else if (typeId && UUID.test(typeId)) {
    type = (await repo.employeeTypes(client)).find((t) => t.document_type_id === typeId) || null;
    if (!type) throw new AppError("BAD_DOC_TYPE", "Choose a document from the list", 422, { document_type_id: ["Unknown type"] });
    const open = (await repo.requests(client, employeeId, { openOnly: true })).find((r) => r.document_type_id === typeId);
    if (open) request = open;
  } else {
    throw new AppError("VALIDATION_ERROR", "Choose the document you are sending", 422, { document_type_id: ["Required"] });
  }

  const asksExpiry = request ? request.requires_expiry === true : type.requires_expiry === true;
  const expiresOn = body.expires_on ? String(body.expires_on).trim() : null;
  if (expiresOn && (!ISO_DAY.test(expiresOn) || Number.isNaN(Date.parse(`${expiresOn}T00:00:00Z`)))) {
    throw new AppError("VALIDATION_ERROR", "Enter the expiry date as a day, month and year", 422, { expires_on: ["Invalid date"] });
  }
  if (asksExpiry && !expiresOn) {
    throw new AppError("VALIDATION_ERROR", "This document has an expiry date. Enter it", 422, { expires_on: ["Required for this document"] });
  }

  const name = request ? request.document_type_name : type.name;
  const doc = await papers.receive(client, {
    employeeId, request,
    documentTypeId: request ? request.document_type_id : type.document_type_id,
    documentTypeCode: request ? request.document_type_code : type.code,
    upload: { file }, filename: file.originalname || null, expiresOn, slug,
    actor: { user_id: actor.user_id || null, display_name: person.full_name },
  });
  await papers.syncQuietly(client, employeeId);

  const message = {
    title: "Document received",
    body: `${person.full_name} sent ${name}. It is waiting for your check.`,
    about: { person: person.full_name, facts: [[["Document", "Document"], name]] },
    url: `/hr/employees?focus=${encodeURIComponent(employeeId)}&tab=Documents`,
  };
  if (request && request.created_by && notify) {
    await notify({ ...message, userId: request.created_by, dedupeKey: `employee-papers:received:${request.request_id}:${doc.document_id}` });
  } else if (!request && notifyMany) {
    await notifyMany({ ...message, exceptUserId: actor.user_id || null, dedupeKey: `employee-papers:received:${doc.document_id}` });
  }
  return mine(client, employeeId);
}

/** The vault row behind one of MY papers, or the 404 another person's id gets. */
async function ownVaultId(client, { employeeId, documentId }) {
  if (!employeeId) throw unlinked();
  if (!UUID.test(String(documentId || ""))) throw gone();
  const d = await repo.document(client, documentId);
  if (!d || d.employee_id !== employeeId || !d.vault_id) throw gone();
  return d.vault_id;
}

module.exports = { mine, send, ownVaultId, documentStatus };
