/**
 * A reply to a document request, as the mailbox syncs it (Vault › Compliance
 * Flags redesign).
 *
 * Called from the mail sync loop for every inbound message that carried
 * attachments, after they are in the vault. If the message answers one of our
 * requests (its In-Reply-To or References names a Message-ID the request
 * sent), each attachment becomes a SUGGESTION on the party's card, matched to
 * the requested document it most likely is, and the person who asked is told.
 *
 * Like the mail intake (§7.6) it NEVER files anything: approving on the card
 * is the only path from a suggestion to a party document.
 *
 * Runs on the mailbox's own connection, which is the LIVE schema: a request
 * made in TEST was held in the sandbox sink and delivered to nobody, so no
 * reply can answer it.
 */
"use strict";

const repo = require("./compliance_request.repo");
const mail = require("./compliance_request.mail");
const events = require("./compliance_flag.events");
const { emitEvent } = require("../../../shared/events/emit");
const decisions = require("../../../services/workflow/decisions");

/**
 * @param {object} client the sync's connection
 * @param {{ messageId: string, threadId: string|null, inReplyTo?: string|null, references?: string[]|string|null, from?: string|null }} m
 * @returns {Promise<{ request_id: string, received: number } | null>}
 */
async function onInbound(client, { messageId, threadId = null, inReplyTo = null, references = null, from = null }) {
  const refs = [].concat(inReplyTo || [], Array.isArray(references) ? references : String(references || "").split(/\s+/));
  const ids = [...new Set(refs.map((r) => String(r || "").trim()).filter(Boolean))];
  const req = await repo.requestAnswered(client, ids);
  if (!req) return null;

  const types = await repo.documentTypesByIds(client, req.document_type_ids || []);
  let received = 0;
  for (const a of await repo.messageAttachments(client, messageId)) {
    const row = await repo.insertReceived(client, {
      request_id: req.request_id,
      email_attachment_id: a.email_attachment_id,
      email_message_id: messageId,
      vault_id: a.vault_id,
      filename: a.filename,
      from_address: from,
      suggested_document_type_id: mail.suggestType(a.filename, types),
    });
    if (!row) continue;
    received += 1;
    // On the Approvals list until approved or sent back on the card. The
    // person who asked is told just below, once for the whole reply.
    await decisions.open(client, {
      entityRef: `compliance_received:${row.received_id}`, moduleKey: events.MODULE, action: "edit",
      label: "Received compliance document", requestedBy: req.requested_by || null,
      assignedUserId: req.requested_by || null, notify: false, url: "/vault/compliance-flags",
    });
  }
  await repo.markAnswered(client, req.request_id);
  await repo.bindThread(client, threadId, req.entity_ref);

  if (received) {
    await emitEvent(client, {
      eventTypeKey: events.DOCS_RECEIVED, moduleKey: events.MODULE, entityRef: req.entity_ref,
      payload: { request_id: req.request_id, files: received, from },
    });
    if (req.requested_by) {
      const notifications = require("../../notification/notification.service");
      const party = await repo.party(client, req.party_kind, req.party_id);
      const name = party ? party.name || party.legal_name : "A party";
      // A client's files wait on its own page, for whoever keeps its papers;
      // a supplier's only on Compliance Flags.
      const onPage = req.party_kind === "client" && party;
      await notifications.notifyMany(client, [req.requested_by], {
        eventTypeKey: events.DOCS_RECEIVED,
        title: `${name} sent ${received === 1 ? "a document" : `${received} documents`}`,
        body: onPage ? "Match them on the client's Documents tab." : "Review and approve them on Compliance Flags.",
        about: { person: party ? name : null, count: received },
        entityRef: req.entity_ref,
        url: onPage ? `/master/clients?focus=${req.party_id}&tab=Documents` : "/control/compliance-flags",
        category: "compliance",
      });
    }
  }
  return { request_id: req.request_id, received };
}

module.exports = { onInbound };
