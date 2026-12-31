/**
 * A lead's emails (LED-03, owner 23/12/2026): the conversations linked to the
 * company, read by whoever may open the lead.
 *
 * Two stores answer. The lead lives in the environment on screen (LIVE or
 * TEST); mail always lives in LIVE's. So `scope` is worked out on the first and
 * handed to the second, and nothing here joins across the two.
 */
"use strict";

const threads = require("../../mail/mail/thread.repo");
const imageTrust = require("../../mail/mail/image-trust.service");
const remoteImages = require("../../mail/mail/remote-image.service");
const documentVault = require("../../vault/document_vault/document_vault.service");
const { AppError } = require("../../../utils/errors");

/**
 * Everything a conversation of this company can be linked to: its own row, the
 * rows merged into it, the client it became, and (for mail its own people are
 * on) the operations files opened for it.
 */
const SCOPE = `
  WITH co AS (SELECT lead_id, client_id, email FROM lead WHERE lead_id = $1 OR merged_into_lead_id = $1),
       cl AS (SELECT DISTINCT client_id FROM co WHERE client_id IS NOT NULL)
  SELECT EXISTS (SELECT 1 FROM co WHERE lead_id = $1) AS found,
         ARRAY(SELECT 'lead:' || lead_id::text FROM co UNION SELECT 'client:' || client_id::text FROM cl) AS refs,
         ARRAY(SELECT 'dossier:' || r.dossier_id::text FROM quote_request r JOIN co USING (lead_id) WHERE r.dossier_id IS NOT NULL
               UNION SELECT 'dossier:' || d.dossier_id::text FROM dossier_visible d JOIN cl USING (client_id)) AS files,
         ARRAY(SELECT lower(a.email) FROM (
                 SELECT email::text FROM co
                 UNION SELECT r.requester_email::text FROM quote_request r JOIN co USING (lead_id)
                 UNION SELECT cm.email::text FROM client_master cm JOIN cl USING (client_id)
                 UNION SELECT cc.email::text FROM client_contact cc JOIN cl USING (client_id)
               ) a(email) WHERE NULLIF(btrim(a.email), '') IS NOT NULL) AS addresses`;

async function scope(client, leadId) {
  const { rows } = await client.query(SCOPE, [leadId]);
  if (!rows[0] || !rows[0].found) throw new AppError("NOT_FOUND", "lead not found", 404);
  const { refs, files, addresses } = rows[0];
  return { refs, files, addresses };
}

const list = (mail, of, { userId, limit }) => threads.linkedThreads(mail, of, { userId, limit });

async function read(mail, of, threadId, { userId }) {
  const thread = await threads.linkedThread(mail, of, threadId, { userId });
  if (!thread) throw new AppError("NOT_FOUND", "This conversation is not linked to this lead.", 404);
  // Whose pictures load by themselves is Mail's rule, so one email looks the same in both places.
  return imageTrust.annotate(mail, { user_id: userId }, thread);
}

/**
 * One remote picture of an email linked to this lead (LED-13), fetched by our
 * server: the sender learns neither who opened the lead nor from where. It must
 * be one that email draws (remote-image.service).
 */
async function image(mail, of, messageId, url) {
  const found = (await threads.linkedMessage(mail, of, messageId)) && (await remoteImages.imageFor(mail, messageId, url));
  if (!found) throw new AppError("NOT_FOUND", "This picture is not available.", 404);
  return found;
}

/** An attachment's bytes, for whoever may read the email it came with. */
async function attachment(mail, of, attachmentId) {
  const file = await threads.linkedAttachment(mail, of, attachmentId);
  if (!file) throw new AppError("NOT_FOUND", "This file is not in an email linked to this lead.", 404);
  const { buffer } = await documentVault.fetchBytes(mail, file.vault_id);
  return { ...file, buffer };
}

module.exports = { scope, list, read, image, attachment };
