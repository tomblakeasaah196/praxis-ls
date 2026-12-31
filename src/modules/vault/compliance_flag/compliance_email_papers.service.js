/**
 * "Received by Email" on a client's Documents tab (owner's test, 31/12/2026).
 *
 * A client answers a request, or simply writes, with its papers attached. The
 * files were in the mailbox and on the Compliance Flags card of a client that
 * had an open flag, and nowhere on the client's own page, so somebody had to
 * save each one to a computer and upload it again.
 *
 * Here they wait beside what came through the portal:
 *
 *   match     the file becomes the client's document of the type chosen: the one
 *             that waits for its file when there is one, a new one otherwise. It
 *             is NOT checked by that: Verify stays a step of its own.
 *   dismiss   it is not one of the client's papers, and is not shown again.
 *
 * WHO SEES WHAT. Whoever may open the client sees what answered one of our
 * requests and what came to a shared mailbox of the company. A file from
 * somebody's own mailbox, or from a conversation kept private, is for a reader
 * who may open that conversation, and so are who wrote, the subject and the way
 * to the email: the Mail right, and that mailbox. The same rule holds to list a
 * file, to open it, to match it and to dismiss it (`readerOf`).
 *
 * Mail lives in LIVE. A client in TEST has received nothing, and its list is
 * empty.
 */
"use strict";

const repo = require("./compliance_email_papers.repo");
const requestRepo = require("./compliance_request.repo");
const requests = require("./compliance_request.service");
const { suggestType } = require("./compliance_request.mail");
const events = require("./compliance_flag.events");
const decisions = require("../../../services/workflow/decisions");
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");

const partyCompliance = () => require("../../master/compliance/compliance.service");
const nested = () => require("../../master/_shared/nested");

/** Whose mail this request may read: the person's, when they have the Mail right. */
const readerOf = ({ actor = {}, readsMail = false }) => (readsMail && actor.user_id) || null;

const gone = () => new AppError("ALREADY_DECIDED", "This file has already been dealt with", 409);

/** What the tab draws of one file. */
function shown(row, types) {
  const asked = types.filter((t) => (row.asked_type_ids || []).map(String).includes(String(t.document_type_id)));
  return {
    email_attachment_id: row.email_attachment_id,
    filename: row.filename,
    content_type: row.content_type,
    size_bytes: row.size_bytes === null ? null : Number(row.size_bytes),
    received_at: row.received_at,
    /** It came back on a reply to one of our requests. */
    answers_request: Boolean(row.received_id),
    // An answer is one of what was asked; anything else, whatever its name says.
    suggested_document_type_id: row.suggested_document_type_id || suggestType(row.filename, asked.length > 1 ? asked : types),
    email: row.can_open === true
      ? { thread_id: row.email_thread_id, from: row.from_name || row.from_address, from_address: row.from_address, subject: row.subject }
      : null,
  };
}

async function list(c, { clientId, ...reading }) {
  const rows = await repo.waiting(c, { clientId, readerId: readerOf(reading) });
  if (!rows.length) return [];
  const types = await repo.clientTypes(c);
  return rows.map((r) => shown(r, types));
}

/** One file of the list this reader is shown. */
async function find(c, { clientId, attachmentId, ...reading }) {
  const [paper] = await repo.waiting(c, { clientId, attachmentId, readerId: readerOf(reading) });
  if (!paper) throw new AppError("NOT_FOUND", "That file was not found", 404);
  return paper;
}

/** The file, held for this decision alone. */
async function take(c, { clientId, attachmentId, ...reading }) {
  await repo.lock(c, attachmentId);
  const [paper] = await repo.waiting(c, { clientId, attachmentId, readerId: readerOf(reading) });
  if (!paper) throw gone();
  return paper;
}

async function match(c, { clientId, attachmentId, input, actor = {}, readsMail = false }) {
  const [type] = await requestRepo.documentTypesByIds(c, [input.document_type_id]);
  if (!type || !["CLIENT", "BOTH"].includes(type.applies_to)) {
    throw new AppError("BAD_DOC_TYPE", "Pick a client document type from the list", 422);
  }
  const by = await resolveActorId(c, actor.user_id);
  return atomically(c, async () => {
    const paper = await take(c, { clientId, attachmentId, actor, readsMail });
    const documents = nested().partyResource("client", "documents");
    const data = {
      issued_on: input.issued_on || undefined, expires_on: input.expires_on || undefined,
      physical_ref: input.physical_ref || undefined, vault_id: paper.vault_id,
    };
    const waiting = await repo.withoutFile(c, { clientId, documentTypeId: type.document_type_id });
    const doc = waiting
      ? await documents.update(c, { parentId: clientId, id: waiting.document_id, patch: data, actor: { ...actor, user_id: by } })
      : await documents.create(c, { parentId: clientId, data: { document_type_id: type.document_type_id, ...data }, actor: { ...actor, user_id: by } });
    await repo.ownedBy(c, { vaultId: paper.vault_id, clientId });
    await repo.filed(c, { attachmentId, clientId, vaultId: paper.vault_id, decidedBy: by });

    let asked = null;
    if (paper.received_id) {
      asked = await requestRepo.receivedById(c, paper.received_id);
      await requestRepo.decideReceived(c, paper.received_id, {
        status: "APPROVED", documentTypeId: type.document_type_id, filedDocumentId: doc.document_id, decidedBy: by,
      });
      await decisions.settle(c, `compliance_received:${paper.received_id}`, { approved: true, actor, notifyRequester: false });
    }
    await requestRepo.closePortalRequestsFor(c, {
      clientId, documentTypeId: type.document_type_id, reviewedBy: by, clientRequestIds: (asked && asked.client_request_ids) || [],
    });
    await partyCompliance().sync(c, { kind: "client", partyId: clientId });
    if (paper.request_id) await requests.closeIfDone(c, paper.request_id);
    await audit(c, {
      actorUserId: actor.user_id || null, action: events.EMAIL_PAPER_MATCHED, moduleKey: "MOD-03", entityRef: `client:${clientId}`,
      after: { email_attachment_id: attachmentId, document_type_id: type.document_type_id, document_id: doc.document_id, file: paper.filename },
    });
    return { document_id: doc.document_id, document_name: type.name, completed: Boolean(waiting) };
  });
}

async function dismiss(c, { clientId, attachmentId, actor = {}, readsMail = false }) {
  const by = await resolveActorId(c, actor.user_id);
  return atomically(c, async () => {
    const paper = await take(c, { clientId, attachmentId, actor, readsMail });
    await repo.notPaper(c, { attachmentId, clientId, decidedBy: by });
    if (paper.received_id) {
      await decisions.settle(c, `compliance_received:${paper.received_id}`, { approved: false, actor, notifyRequester: false });
      await requests.closeIfDone(c, paper.request_id);
    }
    await audit(c, {
      actorUserId: actor.user_id || null, action: events.EMAIL_PAPER_DISMISSED, moduleKey: "MOD-03", entityRef: `client:${clientId}`,
      after: { email_attachment_id: attachmentId, file: paper.filename },
    });
    return { email_attachment_id: attachmentId };
  });
}

module.exports = { list, find, match, dismiss };
