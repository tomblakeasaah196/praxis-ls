/**
 * A paper sent inside a conversation that is already open with the client
 * (owner, 26/12/2026; TRO-07): "the app proposes the client's conversation, or
 * you search the mailbox, so that the order does not start a new one."
 *
 *   find     the latest conversations about a record or with its people, or
 *            what a search finds; in one mailbox once a sender is chosen
 *   suggested  the one a paper of this file most likely belongs in, or null
 *   open     one of them, or a mailbox for a new email, for this sender, or a
 *            refusal in plain words
 *   send     the paper as a reply in it, or as a new email from that mailbox, now
 *
 * ── ONE RULE FOR EVERY WINDOW (owner and CEO, 26/12/2026; MAIL-1) ───────────
 *
 * From first, then "Attach to an Existing Conversation". So a conversation is
 * looked for in the mailbox chosen, and what is chosen fills To, Cc and the
 * subject: the people a Reply All would write to, never our own mailbox.
 *
 * ── WHOSE MAIL ──────────────────────────────────────────────────────────────
 *
 * Only a conversation this person may open, in a mailbox this person may send
 * from: the email leaves from that mailbox, as any reply does. Both are asked
 * again when it is sent, because the id comes from a browser.
 *
 * `alone`: only what nobody else reads. An email that states somebody's pay
 * stands in the Sent of the mailbox it leaves from, and in its conversation, for
 * everybody who works there (owner, PEO-07; email-window.js).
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
const mailboxRepo = require("./mailbox.repo");
const access = require("./access");
const mailRepo = require("./mail.repo");
const outbox = require("./outbox.service");
const attachments = require("./attachment.service");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

// Read when used: the mail service reaches back into the modules that send.
const mailService = () => require("./mail.service");

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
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

/** The conversation's own subject, which is what keeps an answer in it. */
const replySubject = (subject) => (/^\s*re\s*:/i.test(String(subject || "")) ? String(subject).trim() : `Re: ${subject || ""}`.trim());

/** What the picker shows of a conversation: enough to recognise it. */
const row = (t) => ({
  conversation_id: t.email_thread_id,
  subject: t.subject || null,
  reply_subject: replySubject(t.subject),
  connection_id: t.email_connection_id,
  mailbox: t.mailbox_address,
  with: t.last_sender_is_me ? t.last_to_name || null : t.last_sender_name || t.last_from_name || t.last_from || null,
  participants: (t.participants || []).map((a) => String(a).toLowerCase()),
  preview: t.preview || null,
  last_message_at: t.last_message_at,
  to: t.answer ? t.answer.to : [],
  cc: t.answer ? t.answer.cc : [],
});

/** Whom an answer goes to: whoever wrote last, or whom we wrote to, and everybody else on it but us. */
function answerTo(last, mailbox) {
  const seen = new Set([String(mailbox || "").toLowerCase()]);
  const fresh = (list) => (list || []).filter((a) => {
    const key = String(a || "").trim().toLowerCase();
    if (!key || key === threadRepo.UNKNOWN_SENDER || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!last) return { to: [], cc: [] };
  const to = fresh(last.direction === "IN" ? [last.from_address] : last.to_address);
  return { to, cc: fresh([...(last.to_address || []), ...(last.cc_address || [])]) };
}

/** The records named in a query, "lead:…,client:…"; anything else in it is left out. */
const refsOf = (value) => String(value || "").split(",").map((r) => r.trim()).filter((r) => /^[a-z_]{2,40}:[\w-]{1,64}$/.test(r)).slice(0, 5);

/** The people named in a query, for a record no conversation is linked to: an employee, an auditor. */
const addressesOf = (value) => String(value || "").split(",").map((a) => a.trim()).filter((a) => /^[^\s@,]+@[^\s@,]+$/.test(a)).slice(0, 5);

/**
 * `refs` are the record's own (`client:…`, `dossier:…`), `addresses` its people's.
 * With a mailbox chosen and nothing of this record in it, its latest are offered:
 * an empty list would read as an empty mailbox.
 */
async function find(mail, { actor, refs = [], addresses = [], q = null, connectionId = null, alone = false }) {
  if (!actor || !actor.user_id) return [];
  const words = String(q || "").trim();
  const people = addresses.map((a) => String(a || "").trim().toLowerCase()).filter(Boolean);
  const about = Boolean(refs.length || people.length);
  if (connectionId && !(UUID.test(connectionId) && (await maySend(mail, actor, connectionId)))) return [];
  if (!words && !about && !connectionId) return [];
  const search = (of) => threads.toAnswer(mail, actor, { ...of, connectionId, theirsAlone: alone, limit: words ? FOUND : SHOWN * 2 });
  let rows = words || about ? await search({ q: words, refs, addresses: people }) : [];
  if (!words && !rows.length && connectionId) rows = await search({});
  const boxes = new Map();
  for (const t of rows) {
    if (!boxes.has(t.email_connection_id)) boxes.set(t.email_connection_id, await maySend(mail, actor, t.email_connection_id));
  }
  const offered = rows.filter((t) => boxes.get(t.email_connection_id)).slice(0, words ? FOUND : SHOWN);
  const last = new Map((await threadRepo.lastToAnswer(mail, offered.map((t) => t.email_thread_id))).map((m) => [m.email_thread_id, m]));
  return offered.map((t) => row({ ...t, answer: answerTo(last.get(t.email_thread_id), t.mailbox_address) }));
}

/** One conversation, for a window that opens on it, or null when this person cannot answer in it. */
async function one(mail, { actor, conversationId }) {
  if (!actor || !actor.user_id || !UUID.test(String(conversationId || ""))) return null;
  const [t] = await threadRepo.listThreads(mail, actor.user_id, { threadId: conversationId, toAnswer: true, limit: 1 });
  if (!t || !(await maySend(mail, actor, t.email_connection_id))) return null;
  const [last] = await threadRepo.lastToAnswer(mail, [t.email_thread_id]);
  return row({ ...t, answer: answerTo(last, t.mailbox_address) });
}

/**
 * The conversation proposed before anybody chooses: the latest one linked to
 * this very file that the client is on. Nothing less certain is chosen for the
 * sender, only offered: a paper in the wrong conversation cannot be taken back.
 */
async function suggested(mail, { actor, file = null, addresses = [], alone = false }) {
  if (!file || !addresses.length) return null;
  const about = await find(mail, { actor, refs: [file], alone });
  const theirs = new Set(addresses.map((a) => String(a || "").trim().toLowerCase()));
  return about.find((c) => c.participants.some((a) => theirs.has(a))) || null;
}

/** A new email from one of our mailboxes: this sender's to send from, today. */
async function openMailbox(mail, { actor, connectionId, alone }) {
  const mailbox = await mailboxRepo.getConnection(mail, connectionId);
  if (!mailbox || mailbox.status === "ARCHIVED") {
    throw new AppError("MAILBOX_ARCHIVED", "This mailbox is no longer here. Choose another one in From.", 422);
  }
  await access.assertCanSend(mail, connectionId, actor.user_id);
  if (alone && mailbox.kind !== "PERSONAL") {
    throw new AppError("MAILBOX_SHARED", "Colleagues read this mailbox, and this document states the person's pay. Send it from your own mailbox, or from the company's address.", 422);
  }
  return { thread: null, parent: null, subject: null, connectionId, mailbox: mailbox.email_address };
}

/** What the sender chose: a conversation, or only the mailbox. */
async function open(mail, { actor, conversationId = null, connectionId = null, alone = false }) {
  if (!conversationId) return openMailbox(mail, { actor, connectionId, alone });
  const thread = actor && actor.user_id ? await threadRepo.headIfVisible(mail, actor.user_id, conversationId) : null;
  if (!thread) throw gone();
  const parent = await threadRepo.newestToAnswer(mail, thread.email_thread_id);
  if (!parent) throw gone();
  if (connectionId && connectionId !== thread.email_connection_id) {
    throw new AppError("CONVERSATION_ELSEWHERE", "This conversation is in another mailbox than the one in From. Choose it again.", 422);
  }
  await access.assertCanSend(mail, thread.email_connection_id, actor.user_id);
  if (alone && !thread.theirs_alone) {
    throw new AppError("CONVERSATION_SHARED", "Colleagues read this conversation, and this document states the person's pay. Send it in a new email instead.", 422);
  }
  const mailbox = await mailRepo.getConnection(mail, thread.email_connection_id);
  return { thread, parent, subject: replySubject(thread.subject), connectionId: thread.email_connection_id, mailbox: mailbox && mailbox.email_address };
}

/**
 * @param {object} into   what `open` answered
 * @param {object} message { to, cc, bcc, subject, html, text, files: [{ filename, content, contentType }] }
 *                        `subject` only where there is no conversation to give it
 * @param {boolean} signed  the sender's signature is added, as on any email they write
 * @param {string|null} companyId  the company whose paper it is: what the law makes it print goes on the email
 * @param {string|null} entityRef  who the conversation is with, linked when it had nobody
 */
async function send(mail, { actor, into, message, entityRef = null, sendPoint, env = "live", slug = null, signed = false, companyId = null }) {
  const { thread, parent, connectionId } = into;
  const threadId = thread ? thread.email_thread_id : null;
  const subject = into.subject || message.subject;
  // No reply target on the draft: an answer this person has half written to the
  // same email is kept on that key, and this must not write over it.
  const draft = await outbox.saveDraft(mail, actor, {
    email_connection_id: connectionId, email_thread_id: threadId,
    to_address: [].concat(message.to), cc_address: message.cc || [], bcc_address: message.bcc || [], subject,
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
      connectionId,
      to: message.to, cc: message.cc || [], bcc: message.bcc || [], subject, html: message.html, text: message.text,
      email_draft_id: draft.email_draft_id, email_thread_id: threadId, reply_to_message_id: parent ? parent.email_message_id : null,
      // A paper's answer closes in the company's name already.
      no_signature: !signed,
      ...(companyId ? { letter_entity_id: companyId } : {}),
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

module.exports = { find, one, suggested, open, send, refsOf, addressesOf };
