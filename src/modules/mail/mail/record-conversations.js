/**
 * A paper sent inside a conversation that is already open with the client
 * (owner, 26/12/2026; TRO-07): "the app proposes the client's conversation, or
 * you search the mailbox, so that the order does not start a new one."
 *
 *   find     the latest conversations about a record or with its people, or
 *            what a search finds
 *   suggested  the one a paper of this file most likely belongs in, or null
 *   open     one of them, for this sender, or a refusal in plain words
 *   send     the paper as a reply in it, now
 *
 * ── WHOSE MAIL ──────────────────────────────────────────────────────────────
 *
 * Only a conversation this person may open, in a mailbox this person may send
 * from: the email leaves from that mailbox, as any reply does. Both are asked
 * again when it is sent, because the id comes from a browser.
 *
 * ── WHAT KEEPS IT IN THE CONVERSATION ───────────────────────────────────────
 *
 * For us, the conversation it is written in. For the client, the message it
 * answers and the subject: a changed subject starts a new conversation in
 * Outlook and Gmail, and here (MBX-01). So the subject is the conversation's
 * own, and the paper is named in the email itself.
 *
 * ── NOW, NOT LATER ──────────────────────────────────────────────────────────
 *
 * A paper says "sent" when the email has left, and takes back its signing link
 * when it has not. So this one is not left in the queue: `outbox.sendNow` tries
 * it once, and a failure is the sender's answer.
 *
 * Mail lives in LIVE. `mail` is that connection, whatever environment the
 * paper is in; in TEST the message is kept in the conversation and goes nowhere.
 */
"use strict";

const threadRepo = require("./thread.repo");
const threads = require("./thread.service");
const access = require("./access");
const mailRepo = require("./mail.repo");
const outbox = require("./outbox.service");
const attachments = require("./attachment.service");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

// Read when used: the mail service reaches back into the modules that send.
const mailService = () => require("./mail.service");

const SHOWN = 8;
const FOUND = 20;

const gone = () => new AppError("CONVERSATION_GONE", "This conversation is no longer here. Choose another one, or send a new email.", 422);

/** Whether this person may send from a mailbox. A fault is not an answer: it is thrown. */
async function maySend(mail, actor, connectionId) {
  try {
    await access.assertCanSend(mail, connectionId, actor.user_id);
    return true;
  } catch (err) {
    if (err && err.code === "MAILBOX_FORBIDDEN") return false;
    throw err;
  }
}

/** What the picker shows of a conversation: enough to recognise it. */
const row = (t) => ({
  conversation_id: t.email_thread_id,
  subject: t.subject || null,
  mailbox: t.mailbox_address,
  with: t.last_sender_is_me ? t.last_to_name || null : t.last_sender_name || t.last_from_name || t.last_from || null,
  participants: (t.participants || []).map((a) => String(a).toLowerCase()),
  preview: t.preview || null,
  last_message_at: t.last_message_at,
});

/** `refs` are the record's own (`client:…`, `dossier:…`), `addresses` its people's. */
async function find(mail, { actor, refs = [], addresses = [], q = null }) {
  if (!actor || !actor.user_id) return [];
  const words = String(q || "").trim();
  const people = addresses.map((a) => String(a || "").trim().toLowerCase()).filter(Boolean);
  if (!words && !refs.length && !people.length) return [];
  const rows = await threads.toAnswer(mail, actor, { q: words, refs, addresses: people, limit: words ? FOUND : SHOWN * 2 });
  const boxes = new Map();
  for (const t of rows) {
    if (!boxes.has(t.email_connection_id)) boxes.set(t.email_connection_id, await maySend(mail, actor, t.email_connection_id));
  }
  return rows.filter((t) => boxes.get(t.email_connection_id)).slice(0, words ? FOUND : SHOWN).map(row);
}

/**
 * The conversation proposed before anybody chooses: the latest one linked to
 * this very file that the client is on. Nothing less certain is chosen for the
 * sender, only offered: a paper in the wrong conversation cannot be taken back.
 */
async function suggested(mail, { actor, file = null, addresses = [] }) {
  if (!file || !addresses.length) return null;
  const about = await find(mail, { actor, refs: [file] });
  const theirs = new Set(addresses.map((a) => String(a || "").trim().toLowerCase()));
  return about.find((c) => c.participants.some((a) => theirs.has(a))) || null;
}

async function open(mail, { actor, conversationId }) {
  const thread = actor && actor.user_id ? await threadRepo.headIfVisible(mail, actor.user_id, conversationId) : null;
  if (!thread) throw gone();
  const parent = await threadRepo.newestToAnswer(mail, thread.email_thread_id);
  if (!parent) throw gone();
  await access.assertCanSend(mail, thread.email_connection_id, actor.user_id);
  const mailbox = await mailRepo.getConnection(mail, thread.email_connection_id);
  return { thread, parent, subject: `Re: ${thread.subject || ""}`.trim(), mailbox: mailbox && mailbox.email_address };
}

/**
 * @param {object} into   what `open` answered
 * @param {object} message { to, cc, html, text, files: [{ filename, content, contentType }] }
 * @param {string|null} entityRef  who the conversation is with, linked when it had nobody
 */
async function send(mail, { actor, into, message, entityRef = null, sendPoint, env = "live", slug = null }) {
  const { thread, parent, subject } = into;
  // No reply target on the draft: an answer this person has half written to the
  // same email is kept on that key, and this must not write over it.
  const draft = await outbox.saveDraft(mail, actor, {
    email_connection_id: thread.email_connection_id, email_thread_id: thread.email_thread_id,
    to_address: [message.to], cc_address: message.cc || [], subject,
  });
  const clearDraft = () => outbox.discardDraft(mail, actor, draft.email_draft_id).catch((e) => {
    if (e && e.code === "NOT_FOUND") return;
    logger.warn({ err: e && e.message, draft_id: draft.email_draft_id }, "[mail] the draft of a paper was kept after its send ended");
  });
  try {
    for (const f of message.files || []) {
      await attachments.upload(mail, actor, {
        email_draft_id: draft.email_draft_id, slug,
        file: { buffer: f.content, originalname: f.filename, mimetype: f.contentType, size: f.content.length },
      }, { source: "paper" });
    }
    const { resolveAdapter, recordOutbound, keepInConversation, explainSendError } = mailService();
    const sent = await outbox.sendNow(mail, actor, {
      connectionId: thread.email_connection_id,
      to: message.to, cc: message.cc || [], subject, html: message.html, text: message.text,
      email_draft_id: draft.email_draft_id, email_thread_id: thread.email_thread_id, reply_to_message_id: parent.email_message_id,
      // The paper's email closes in the company's name already.
      no_signature: true,
      // A TEST record is not a LIVE one: nothing of it is linked to LIVE mail.
      entity_ref: env === "live" ? entityRef : null,
      environment: env, sendPoint, slug,
    }, { resolveAdapter, recordOutbound, keepInConversation, explainSendError, slug });
    // It left and our own copy of it failed. Its draft, PDF and all, would read
    // as an email that never went, and be sent to the client a second time.
    if (!sent.message_id) await clearDraft();
  } catch (err) {
    await clearDraft();
    throw err;
  }
  return { suppressed: env !== "live" };
}

module.exports = { find, suggested, open, send };
