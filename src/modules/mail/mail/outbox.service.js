/**
 * Drafts, and the send queue that makes undo-send possible.
 *
 * ── SENDING IS A QUEUE, NOT A FUNCTION CALL ─────────────────────────────────
 *
 * `send()` here writes a row and returns. It does not open an SMTP connection,
 * and the HTTP request does not wait for one. The message leaves when the
 * flusher picks it up, a few seconds later.
 *
 * That gap is not latency to be apologised for — it is the feature. Undo exists
 * only because the send has not happened yet, and cancelling is one UPDATE with
 * a rowcount check, so the race against the flusher is settled by Postgres
 * rather than by a timer in a browser that may be closed by then.
 *
 * ── THE PAYLOAD IS FROZEN AT ENQUEUE, AND THAT IS DELIBERATE ────────────────
 *
 * Everything the message needs — recipients, both body parts, the resolved
 * attachment ids, the origin headers, the Message-ID — is serialized into
 * `payload` when the user presses Send. The flusher reads only that.
 *
 * The alternative, re-deriving from the draft at flush time, means what leaves
 * is whatever the draft happened to say a few seconds later. Someone who edits
 * a draft in another tab, or a signature that changes in between, would alter a
 * message that a person already read and approved. Nobody would ever see it
 * happen.
 *
 * ── WHERE THE THROTTLE IS CHECKED, AND WHY TWICE ────────────────────────────
 *
 * At enqueue, so the user is told immediately and does not discover twenty
 * minutes later that their message never went. And again at flush, because the
 * queue can hold a burst that was individually under the cap and collectively
 * over it — the check at enqueue cannot see messages that are not sent yet.
 */
"use strict";

const repo = require("./outbox.repo");
const mailRepo = require("./mail.repo");
const threadRepo = require("./thread.repo");
const mailbox = require("./mailbox.service");
const access = require("./access");
const compose = require("./compose");
const origin = require("./origin");
const threading = require("./threading");
const schedule = require("./schedule");
const presend = require("./presend");
const outgoingFiles = require("./outgoing-files");
const serverDrafts = require("./server-draft.service");
const statutory = require("../signature/signature.statutory");
const events = require("./mail.events");
const { AppError } = require("../../../utils/errors");
const { emitEvent } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const viewers = require("../../../shared/db/viewer");
const { getSetting, putSetting } = require("../../../shared/config/settings");
const { appLanguage } = require("../../../shared/notifications/mail/language");
const { logger } = require("../../../config/logger");
const { captureIfOurs } = require("../../../shared/observability/capture");

const MODULE = "MOD-72";
/** Total across all files, not per file (Q9). */
const ATTACH_MAX_BYTES = 25 * 1024 * 1024;
/** Above this the composer offers a secure link instead — PR-5 wires it. */
const SECURE_LINK_HINT_BYTES = 10 * 1024 * 1024;
const UNDO_CHOICES = [0, 5, 10, 20, 30];
/**
 * Five seconds, not twenty. Twenty was long enough that people thought sending
 * had hung (tenant, 1 Dec 2026); five still catches the "wrong recipient" and
 * "forgot the attachment" a moment after pressing Send.
 */
const DEFAULT_UNDO_SECONDS = 5;
const MAX_ATTEMPTS = 3;

const qRef = (id) => `email_send_queue:${id}`;

/**
 * How long Send waits before it is irreversible.
 *
 * Tenant-configurable, and 0 is a legitimate answer — someone who has never once
 * wanted the undo should be able to turn it off rather than wait every time. Any
 * other value is refused rather than silently clamped: a typo that produced a
 * 200-second hold would look like sending was broken.
 */
async function undoSeconds(client) {
  const limits = (await getSetting(client, "mail", "limits", {})) || {};
  const raw = limits.undo_send_seconds;
  if (raw === undefined || raw === null || raw === "") return DEFAULT_UNDO_SECONDS;
  const n = Number(raw);
  return UNDO_CHOICES.includes(n) ? n : DEFAULT_UNDO_SECONDS;
}

/** The company's undo window, for the Company Mail setting. */
async function getUndoWindow(client) {
  return { seconds: await undoSeconds(client), choices: UNDO_CHOICES, default: DEFAULT_UNDO_SECONDS };
}

/**
 * Set it. Merged into `mail.limits` rather than written over it, because the
 * same row carries the send caps and sync depth, and replacing the blob would
 * quietly reset them.
 */
async function setUndoWindow(client, seconds, actor = {}) {
  const n = Number(seconds);
  if (!UNDO_CHOICES.includes(n)) {
    throw new AppError("VALIDATION_ERROR", `The undo window must be one of ${UNDO_CHOICES.join(", ")} seconds`, 422);
  }
  const limits = (await getSetting(client, "mail", "limits", {})) || {};
  await putSetting(client, { section: "mail", key: "limits", value: { ...limits, undo_send_seconds: n }, actor });
  return getUndoWindow(client);
}

/* ── Drafts ───────────────────────────────────────────────────────────────── */

/**
 * Autosave. Serializes on every save so the stored HTML can never lag the JSON.
 *
 * The serializer runs here, not at send, because it is also what produces the
 * warnings the composer shows — an oversized message or an image with no
 * description is worth knowing about while there is still time to fix it, not in
 * a dialog at the moment of sending.
 */
async function saveDraft(client, actor, input = {}) {
  if (!actor.user_id) throw new AppError("VALIDATION_ERROR", "Sign in again to save this draft.", 422);

  // The rendered parts are added ONLY when a document came with this save. The
  // repo reads `undefined` as "not provided" and `null` as "clear it", so
  // passing null here would erase the message body every time someone edited the
  // subject line — invisibly, because the editor still shows what it has in
  // memory and only the reopened draft would be empty.
  const rendered = {};
  let warnings = [];
  if (input.body_json) {
    const out = compose.serialize(input.body_json);
    rendered.body_html = out.html;
    rendered.body_text = out.text;
    warnings = out.warnings;
  } else if (input.body_json === null) {
    // An explicit null is the composer clearing the body, and must reach the row.
    rendered.body_html = null;
    rendered.body_text = null;
  }

  const row = await repo.upsertDraft(client, actor.user_id, { ...input, ...rendered });

  // ONCE PER DRAFT, not per keystroke — which is what 10739's own description
  // promises and what makes the event usable at all. The composer autosaves
  // every few seconds; an event per save would bury the log under one
  // conversation's typing.
  //
  // "New" is the absence of an incoming id: the composer sends none on the
  // first save and echoes it back on every save after. Nothing else in the
  // response distinguishes them, and asking the repo would be a second query
  // to learn something the caller already knew.
  if (!input.email_draft_id && row && row.email_draft_id) {
    await emitEvent(client, {
      eventTypeKey: "email.draft.saved", moduleKey: MODULE,
      entityRef: `email_draft:${row.email_draft_id}`,
      actorUserId: actor.user_id || null,
      payload: { thread_id: row.email_thread_id || null, kind: row.kind || null },
    }).catch(() => { /* @silent:storage the draft row is the outcome, not its event */ });
  }

  return { ...row, warnings };
}

/* Each with what it continues, when it was started in another mail program. */
const getDraft = async (client, actor, id) =>
  (await serverDrafts.withContinuation(client, actor, [await repo.getDraft(client, actor.user_id, id)]))[0] || null;
async function listDrafts(client, actor, q = {}) {
  if (q.connection_id && !serverDrafts.UUID.test(q.connection_id)) {
    throw new AppError("VALIDATION_ERROR", "These drafts could not be listed. Choose the mailbox again.", 422);
  }
  const rows = await repo.listDrafts(client, actor.user_id, { threadId: q.thread_id, connectionId: q.connection_id || null, limit: q.limit });
  return serverDrafts.withContinuation(client, actor, rows);
}

async function discardDraft(client, actor, id) {
  const gone = await repo.deleteDraft(client, actor.user_id, id);
  if (!gone) throw new AppError("NOT_FOUND", "This draft is no longer here.", 404);
  return { email_draft_id: id, discarded: true };
}

/* ── Attachments ──────────────────────────────────────────────────────────── */

/**
 * The 25 MB rule, checked against what is ALREADY staged.
 *
 * On the sum rather than per file, because the recipient's mail host rejects on
 * the total and five 6 MB files each pass a per-file check. Checked before the
 * bytes are stored, so a file that would breach the cap is refused rather than
 * written to the vault and then deleted.
 */
async function assertRoomFor(client, draftId, bytes) {
  const already = await repo.draftAttachmentBytes(client, draftId);
  const total = already + Number(bytes || 0);
  if (total > ATTACH_MAX_BYTES) {
    const mb = (n) => (n / (1024 * 1024)).toFixed(1);
    throw new AppError(
      "ATTACHMENT_TOO_LARGE",
      `That would make ${mb(total)} MB of attachments. The limit is 25 MB for the whole message, `
      + `and ${mb(already)} MB is already attached. Most mail servers reject anything larger.`,
      413,
      { total_bytes: total, limit_bytes: ATTACH_MAX_BYTES, already_bytes: already },
    );
  }
  return { total_bytes: total, offer_secure_link: total > SECURE_LINK_HINT_BYTES };
}

/* ── Sending ─────────────────────────────────────────────────────────────── */

/**
 * Remove `<style>…</style>` blocks from a serialized body, so the
 * "is there visible content" check cannot read a page of CSS as a body.
 *
 * A hand scan, deliberately NOT the obvious `/<style[\s\S]*?<\/style>/gi`.
 * That pattern is polynomial in the input: every unmatched `<style` makes the
 * engine rescan the whole remainder, so a body of many unclosed `<style`
 * tokens — perfectly ordinary user input, up to the message-size limit — turns
 * a few hundred KB into a multi-second hang on the send path. That is the
 * ReDoS CodeQL flags here (high). The scan below is one linear pass with the
 * old regex's leftmost-match semantics preserved exactly:
 *
 *   - a block is the first `<style` and the first `</style>` at or after the
 *     end of that opening token (case-insensitive), and the scan resumes after
 *     the removed block;
 *   - an unclosed `<style` matches nothing and is kept as-is — and since no
 *     `</style>` follows it, no later start position can close one either, so
 *     the scan simply stops and the remainder is returned untouched.
 *
 * Each character of the input is scanned at most twice (once by the open
 * search, once when thrown away with a matched block), so the cost is O(n).
 */
function stripStyleBlocks(src) {
  const text = String(src);
  if (text.indexOf("<") === -1) return text;
  const open = /<style/gi;
  const close = /<\/style>/gi;
  let out = "";
  let cursor = 0;
  let m;
  while ((m = open.exec(text)) !== null) {
    close.lastIndex = m.index + m[0].length;
    const end = close.exec(text);
    if (!end) break;
    const stop = end.index + end[0].length;
    out += text.slice(cursor, m.index) + " ";
    cursor = stop;
    open.lastIndex = stop;
  }
  return out + text.slice(cursor);
}

/**
 * Replace HTML tags with single spaces — the second half of the visible-
 * content check.
 *
 * Again a hand scan, not `/<[^>]+>/g`: that pattern has the same polynomial
 * trap as the style one above, a notch down the food chain — every `<` with
 * no `>` after it makes the engine scan to the end of the body, and a body of
 * many bare `<` (CodeQL's next alert after the style one was fixed) is O(n²).
 * One pass, the old regex's semantics preserved exactly:
 *
 *   - a tag is a `<`, at least one non-`>` character, and a `>`; a second `<`
 *     before the first `>` is just content of the FIRST tag, so `<<>>` is
 *     `<<>` (replaced) plus a leftover `>`;
 *   - `<>` is not a tag (nothing between the brackets) and stays;
 *   - a `<` with no closing `>` is not a tag and stays — it is plain text to
 *     the check, which is what the old regex also concluded.
 */
function stripTags(src) {
  const text = String(src);
  if (text.indexOf("<") === -1) return text;
  let out = "";
  let last = 0;
  let tagStart = -1;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "<") {
      if (tagStart === -1) tagStart = i;
    } else if (ch === ">" && tagStart !== -1) {
      if (i - tagStart >= 2) {
        out += text.slice(last, tagStart) + " ";
        last = i + 1;
      }
      tagStart = -1;
    }
  }
  return out + text.slice(last);
}

/**
 * The message this one answers, and the conversation it was written in.
 *
 * Usually both are in the mailbox it leaves from. Whoever has several mailboxes
 * may answer from another one (MAI-14: an email to info@ answered from hr@).
 * Then the original is looked up where it arrived, and only for somebody who
 * may read it there: the id comes from the browser, and an unchecked one would
 * let a sender write into a conversation they cannot open.
 */
async function answeredFrom(client, actor, conn, input) {
  const messageId = input.reply_to_message_id || null;
  let threadId = input.email_thread_id || null;
  let parent = messageId ? await threadRepo.replyParent(client, conn.email_connection_id, messageId) : null;
  if (parent || (!messageId && !threadId)) return { parent, threadId };

  // Written as a new email and attached to a conversation (MAIL-1): it answers
  // the newest message there, or the client's mail program starts a new one.
  if (!messageId) {
    const open = actor.user_id ? await threadRepo.headIfVisible(client, actor.user_id, threadId) : null;
    const newest = open && await threadRepo.newestToAnswer(client, threadId);
    if (newest) return { parent: await threadRepo.replyParent(client, open.email_connection_id, newest.email_message_id), threadId };
  }

  if (messageId) {
    const seen = actor.user_id ? await threadRepo.messageIfVisible(client, actor.user_id, messageId) : null;
    if (seen) parent = await threadRepo.replyParent(client, seen.email_connection_id, messageId);
  }
  if (threadId && !(await threadRepo.threadInConnection(client, threadId, conn.email_connection_id))) {
    const open = actor.user_id ? await threadRepo.headIfVisible(client, actor.user_id, threadId) : null;
    if (!open) threadId = null;
  }
  return { parent, threadId };
}

/**
 * Everything that has to be true before a message may be queued.
 *
 * Ordered so the cheapest and most likely refusals come first, and so the user
 * is never told about a rate limit on a message that has no recipient.
 */
async function validateSend(client, actor, input) {
  const to = [].concat(input.to || []).map((a) => String(a || "").trim()).filter(Boolean);
  if (!to.length) throw new AppError("VALIDATION_ERROR", "Add at least one recipient.", 422);
  if (!input.connectionId) throw new AppError("VALIDATION_ERROR", "Choose the mailbox to send from.", 422);

  const conn = await mailRepo.getConnection(client, input.connectionId);
  if (!conn) throw new AppError("NOT_FOUND", "That mailbox is no longer connected.", 404);
  if (conn.status === "ARCHIVED") {
    throw new AppError("MAILBOX_ARCHIVED", `${conn.email_address} has been retired and cannot send.`, 422);
  }
  if (actor.user_id) await access.assertCanSend(client, conn.email_connection_id, actor.user_id);

  // Told now rather than in twenty minutes. Re-checked at flush, because the
  // queue can hold a burst that was individually under the cap.
  const allowance = await mailbox.checkSendAllowance(client, conn.email_connection_id, 1);
  if (!allowance.allowed) {
    throw new AppError(
      "SEND_RATE_LIMIT",
      allowance.reason === "DAILY_LIMIT"
        ? `${conn.email_address} has reached its daily send limit of ${allowance.limit}. Sending resumes after midnight UTC.`
        : `${conn.email_address} has reached its hourly send limit of ${allowance.limit}. Sending resumes at ${new Date(allowance.retryAt).toISOString().slice(11, 16)} UTC.`,
      429,
      { retry_at: allowance.retryAt, limit: allowance.limit, reason: allowance.reason },
    );
  }
  return { conn, to };
}

/**
 * Queue a message. Returns as soon as the row is written.
 *
 * @returns {{email_send_queue_id, release_at, undo_seconds, warnings}}
 */
async function send(client, actor, input = {}) {
  const { conn, to } = await validateSend(client, actor, input);

  // One email, one send (MAI-30). A draft stays open until it has left, so the
  // same email could be sent while an earlier send of it waits: a Retry just
  // pressed, a schedule for Tuesday, a mail server being tried again.
  const waiting = input.email_draft_id
    ? await repo.waitingForDraft(client, input.email_draft_id, input.idempotency_key || null)
    : null;
  if (waiting) {
    throw new AppError("BAD_STATE", "That message is already on its way: it is in the Outbox.", 409, { status: waiting.status });
  }
  // Begun in Outlook, or another program, and finished here (MAI-33).
  const anyway = input.send_anyway === true;
  const continued = input.email_draft_id
    ? await serverDrafts.claim(client, actor, input.email_draft_id, { anyway })
    : null;

  // The body. A caller may pass a TipTap document or pre-rendered parts; the
  // document wins, because the serializer is the authority on what gets sent
  // and a caller-supplied HTML string has not been through it.
  let html = input.html || null;
  let text = input.text || null;
  let warnings = [];
  let cids = [];
  if (input.body_json) {
    const out = compose.serialize(input.body_json, {
      quotedHtml: input.quoted_html, quotedText: input.quoted_text,
    });
    html = out.html; text = out.text; warnings = out.warnings; cids = out.cids;
  }
  // A rendered shell is not a body. serialize() wraps ANY document — even an
  // empty one — in a full HTML shell, so `html` is truthy with nothing visible
  // in it, and a truthiness check reads the shell as content: the enqueued
  // message carried a subject and an empty HTML part (the provider drops the
  // empty text part via `||`), and the recipient saw "sent, subject and all,
  // but no content" (2026-08-25, cPanel mailbox, sent from the new inbox
  // composer, whose Send button checked sender and recipient but not the
  // body). Check VISIBLE content instead. A quote counts — a reply that only
  // carries the quoted mail still says something — and an image counts,
  // because its text projection is a `[image: …]` placeholder; the img test
  // is the belt for any media that renders without one.
  const visible = stripTags(stripStyleBlocks(String(html || "")))
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!String(text || "").trim() && !visible && !/<img\b/.test(String(html || ""))) {
    throw new AppError("VALIDATION_ERROR", "Write something before you send.", 422);
  }

  // Signature is baked into the FROZEN payload here, not at flush. A promotion
  // that lands in the undo window must not rewrite a message the sender already
  // approved. A failure here must not block the send — a missing signature is
  // recoverable, a lost invoice is not.
  //
  // A composed document is serialized AGAIN with the signature in it, so the
  // signature lands between the new text and the quoted history rather than
  // under the whole thread. The first serialization above stays the one the
  // empty-body check reads: a signature is not a body.
  try {
    // `no_signature`: set only by server code that sends somebody ELSE's
    // signature (signature.sendSignatureTo). Never on the wire.
    // Nor under a text that ends with the signature Outlook put there. What the
    // law makes the company print goes on both, unless the text has it already;
    // a paper that signs itself says whose it is in `letter_entity_id`.
    const ownSignature = Boolean(continued && continued.hasOwnSignature);
    let sig = input.no_signature && !input.letter_entity_id ? null
      : await resolveSignature(client, actor, input, { legalOnly: Boolean(input.no_signature) || ownSignature, writtenText: text || stripTags(html || "") });
    if (sig && ownSignature && statutory.isIn(sig.legal_facts, text || stripTags(html || ""))) sig = null;
    if (sig && input.body_json) {
      const signatures = require("../signature/signature.html");
      const out = compose.serialize(input.body_json, {
        quotedHtml: input.quoted_html, quotedText: input.quoted_text,
        signatureHtml: signatures.blockHtml(sig.html), signatureText: signatures.blockText(sig.text),
      });
      html = out.html; text = out.text;
    } else if (sig) {
      const baked = require("../signature/signature.service").bake(html, text, sig);
      html = baked.html; text = baked.text;
    }
  } catch (err) {
    // The message without a signature is still the message, but it is said: a
    // German company's email must carry its particulars (signature.statutory).
    logger.error({ err, connection_id: conn.email_connection_id, user_id: actor.user_id }, "[mail] the signature could not be made; the email goes without one");
  }

  const draftId = input.email_draft_id || null;
  const attachments = draftId ? await repo.listDraftAttachments(client, draftId) : [];
  if (attachments.length) await assertRoomFor(client, draftId, 0);

  // §8.8's one hard block, on the path every send takes. Deliberately AFTER the
  // signature and the attachment list, so the check sees the message as it will
  // actually leave — a bank detail introduced by a signature template is inside
  // the check, not appended after it. Throws GUARDRAIL_BLOCKED (422) when a
  // block stands with no typed override reason; writes the reason to the
  // immutable ledger when one is given.
  const guard = await presend.check(client, actor, input, { html, text, attachments });
  warnings = warnings.concat(guard.warnings || []);

  const messageId = origin.generateMessageId(conn.email_address);
  const headers = origin.buildOriginHeaders({
    tenantSlug: input.slug || null,
    userId: actor.user_id || null,
    sendPoint: input.sendPoint || "user.compose",
    connectionId: conn.email_connection_id,
  });

  // The headers that file it in the right conversation in the recipient's
  // Outlook or Gmail (MBX-04). The composer sends which message it answers;
  // In-Reply-To and References are worked out from that message here, as
  // every mail client does, and Outlook's Thread-Topic and Thread-Index ride
  // with them. Before this a reply from the composer left with none of them.
  const { parent, threadId } = await answeredFrom(client, actor, conn, serverDrafts.withAnswer(input, continued));
  const th = threading.outgoingThreadHeaders({ parent: parent || null, subject: input.subject || "" });
  const inReplyTo = input.in_reply_to || th.inReplyTo || null;
  const references = input.in_reply_to ? (input.references || []) : (th.references.length ? th.references : (input.references || []));
  if (th.threadTopic) headers["Thread-Topic"] = th.threadTopic;
  if (th.threadIndex) headers["Thread-Index"] = th.threadIndex;

  // Scheduling (§9.3) and undo-send are the same mechanism with different
  // delays, so exactly ONE of them decides `release_at`. If both computed it, a
  // message scheduled for Tuesday would also be "undoable" for twenty seconds
  // and then not for six days — which is neither feature.
  const scheduled = await schedule.resolveReleaseAt(client, input, { to });

  const seconds = input.undo_seconds !== undefined && UNDO_CHOICES.includes(Number(input.undo_seconds))
    ? Number(input.undo_seconds)
    : await undoSeconds(client);
  const releaseAt = scheduled ? scheduled.releaseAt : new Date(Date.now() + seconds * 1000);

  const testMode = input.environment === "sandbox";
  const queue = () => repo.enqueue(client, {
    email_connection_id: conn.email_connection_id,
    user_id: actor.user_id || null,
    email_draft_id: draftId,
    email_thread_id: threadId,
    release_at: releaseAt,
    idempotency_key: input.idempotency_key || null,
    // Never in TEST: nothing leaves, so the draft in the mailbox stays.
    email_server_draft_id: continued && !testMode ? continued.id : null,
    // Frozen here. See the header.
    payload: {
      to,
      cc: [].concat(input.cc || []).filter(Boolean),
      bcc: [].concat(input.bcc || []).filter(Boolean),
      subject: input.subject || null,
      html,
      text,
      messageId,
      headers,
      inReplyTo,
      references,
      threadIndex: th.threadIndex || null,
      replyToMessageId: input.reply_to_message_id || null,
      // The record it was written from, a lead for example (LED-01). Linked when
      // it is sent, because a new message has no conversation until then.
      entityRef: input.entity_ref || null,
      sendPoint: input.sendPoint || "user.compose",
      attachmentIds: attachments.map((a) => a.email_attachment_id),
      cids,
      // Sandbox uses a sink transport at flush time. This must be part of the
      // frozen queue row because the worker has no browser request/header.
      testMode,
      // The save of the outside draft this email was written from.
      serverDraftVersion: continued ? continued.version : null,
    },
  });
  // Asked again with the draft held: two people pressing Send on one draft at
  // the same moment must not both pass the check above.
  const row = continued
    ? await atomically(client, async () => {
      await serverDrafts.claim(client, actor, draftId, { anyway });
      return queue();
    })
    : await queue();

  await emitEvent(client, {
    eventTypeKey: "email.send.held", moduleKey: MODULE, entityRef: qRef(row.email_send_queue_id),
    actorUserId: actor.user_id || null,
    payload: { to, subject: input.subject || null, release_at: releaseAt, mailbox: conn.email_address },
  }).catch(() => { /* @silent:storage the queued row is the outcome, not its event */ });

  return {
    email_send_queue_id: row.email_send_queue_id,
    // The Message-ID this message will carry. A caller that needs to recognise
    // the reply (a document request on Compliance Flags) keeps it.
    message_id_header: messageId,
    release_at: row.release_at,
    // A scheduled message has no undo window — it has a whole schedule to
    // cancel within, and reporting 20 here would have the composer show a
    // countdown toast for a message going out on Tuesday.
    undo_seconds: scheduled ? 0 : seconds,
    scheduled: scheduled
      ? { reason: scheduled.reason, timezone: scheduled.timezone || null, note: scheduled.note }
      : null,
    status: row.status,
    test_mode: input.environment === "sandbox",
    test_note: input.environment === "sandbox"
      ? "Test mode: this message is kept in Sent and is not delivered to anyone on it."
      : null,
    warnings,
    // Surfaced so the composer can say "sent, and the ledger has your reason"
    // rather than leaving the operator unsure whether the override took.
    guardrail: {
      auth_verdict: guard.verdict,
      overridden: guard.overridden,
      blocks: guard.blocks.map((b) => b.code),
    },
  };
}

/**
 * UNDO. Either the row was still HELD or the message has gone; there is no third
 * answer, and the database gives it.
 */
async function cancel(client, actor, id) {
  const row = await repo.cancel(client, actor.user_id || null, id);
  if (!row) {
    const existing = await repo.getQueued(client, actor.user_id || null, id);
    if (!existing) throw new AppError("NOT_FOUND", "That message is no longer in the Outbox.", 404);
    throw new AppError(
      "ALREADY_SENT",
      existing.status === "CANCELLED"
        ? "That message was already cancelled."
        : "Too late: that message has already left.",
      409,
      { status: existing.status },
    );
  }
  await emitEvent(client, {
    eventTypeKey: "email.send.cancelled", moduleKey: MODULE, entityRef: qRef(id),
    actorUserId: actor.user_id || null, payload: { to: row.payload?.to, subject: row.payload?.subject },
  }).catch(() => { /* @silent:storage the CANCELLED row is the outcome */ });
  return { email_send_queue_id: id, status: "CANCELLED" };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Outbox: one mailbox's unsent mail when `connection_id` names it (MBX-06). */
function listQueued(client, actor, q = {}) {
  const connectionId = q.connection_id ? String(q.connection_id) : null;
  if (connectionId && !UUID.test(connectionId)) {
    throw new AppError("VALIDATION_ERROR", "connection_id is not a mailbox id", 400);
  }
  return repo.listQueued(client, actor.user_id, { limit: q.limit, connectionId });
}

/**
 * SEND IT AGAIN — the verb the outbox was missing.
 *
 * ── WHY A FAILED ROW NEEDED A BUTTON ────────────────────────────────────────
 *
 * The queue's own retries are for the mail server's opinion: a greylisting, a
 * momentary limit, a connection that dropped. They are exhausted automatically
 * and then the row stops, which is correct — `retryPlan`'s header is right that
 * hammering a refusal only delays telling somebody something they have to fix.
 *
 * But it is the FIXING that had nowhere to go. The operator reads the server's
 * words in the outbox, corrects what they name — the wrong sending mailbox, a
 * mistyped address on the mail host, an SMTP password that had expired, a
 * message trimmed under the size limit — and then the only way to act on the
 * correction was to write the message again from memory, because the failed row
 * is not a draft and cannot be opened. So a fixed cause and an unsent invoice
 * sat one click apart with no click between them.
 *
 * ── IT REQUEUES THE ROW; IT DOES NOT COMPOSE A NEW ONE ──────────────────────
 *
 * The payload was frozen at enqueue (see this file's header) and stays frozen:
 * what leaves on the retry is exactly what the sender read and approved, down
 * to the Message-ID, and the row keeps its identity so the outbox shows one
 * message with a history rather than two that look like a double send. The
 * attachments are still on the draft, which is only deleted on success.
 *
 * ── A PERMANENT FAILURE IS STILL OFFERED THE BUTTON, DELIBERATELY ───────────
 *
 * `PERMANENT_CODES` decides whether the QUEUE retries on its own, and it should
 * keep deciding that. It must not decide whether a PERSON may. Every code on
 * that list is precisely a failure only a person can clear — an unauthorised
 * From address, a rejected login, a recipient the host does not have — so the
 * moment retrying is worth anything at all is the moment after somebody fixed
 * one of them. A button that greyed itself out for exactly those would refuse
 * the only case it exists for. The mailbox is re-checked below instead, because
 * that is a refusal we can make honestly and now: an archived mailbox cannot
 * send, and saying so beats queueing something that cannot leave.
 */
async function retry(client, actor, id, { anyway = false } = {}) {
  const existing = await repo.getQueued(client, actor.user_id || null, id);
  if (!existing) throw new AppError("NOT_FOUND", "That message is no longer in the Outbox.", 404);
  // Its draft was repaired and sent since (MAI-30): this copy would be a second one.
  if (existing.error_code === repo.SUPERSEDED) {
    throw new AppError("BAD_STATE", "You sent this message again from its draft, so this older copy is closed.", 409, { status: existing.status });
  }
  if (existing.status !== "FAILED") {
    throw new AppError(
      "BAD_STATE",
      existing.status === "SENT"
        ? "That message was sent. There is nothing to send again."
        : "That message is already on its way. Only a message that did not send can be sent again.",
      409,
      { status: existing.status },
    );
  }

  // Written from a draft in the mailbox that a colleague has finished and sent
  // since this one failed.
  if (existing.email_server_draft_id && !anyway) {
    await serverDrafts.assertNotSent(client, existing.email_server_draft_id, existing.email_draft_id);
  }

  // Re-checked at the retry and not trusted from the enqueue: both answers can
  // have changed in the time the row spent failed, and this is the one moment a
  // person is watching and can be told.
  const conn = await mailRepo.getConnection(client, existing.email_connection_id);
  if (!conn) throw new AppError("NOT_FOUND", "The mailbox this was sent from is no longer connected.", 404);
  if (conn.status === "ARCHIVED") {
    throw new AppError("MAILBOX_ARCHIVED", `${conn.email_address} has been retired and cannot send.`, 422);
  }
  if (actor.user_id) await access.assertCanSend(client, conn.email_connection_id, actor.user_id);

  const row = await repo.retry(client, actor.user_id || null, id);
  // Lost the race with a second tab, or with the flusher picking the row up
  // after a `requeueStalled`. The row is moving either way, which is what the
  // button asked for, so this is a plain refusal rather than an error.
  if (!row) {
    throw new AppError("BAD_STATE", "That message is already on its way.", 409, { status: "QUEUED" });
  }

  await emitEvent(client, {
    eventTypeKey: "email.send.retried", moduleKey: MODULE, entityRef: qRef(id),
    actorUserId: actor.user_id || null,
    payload: {
      to: row.payload?.to, subject: row.payload?.subject,
      mailbox: conn.email_address,
      // What it failed with LAST time. The row's own columns are cleared by the
      // retry, so without this the ledger could not say what was being fixed.
      previous_error: existing.last_error || null,
      previous_error_code: existing.error_code || null,
      previous_attempts: existing.attempts,
    },
  }).catch(() => { /* @silent:storage the requeued row is the outcome, not its event */ });

  return {
    email_send_queue_id: id,
    status: row.status,
    release_at: row.release_at,
    attempts: row.attempts,
  };
}

/**
 * Codes that are never worth a second attempt.
 *
 * Every one of these is emitted by something — which is the property the list
 * it replaced did not have. That one named `AUTH_FAILED`, which nothing has
 * ever thrown: `mail.service.explainSendError` emits `MAILBOX_AUTH_FAILED`, and
 * a rejected login survived as permanent only because it also happens to carry
 * a 422. A dead name in a list that reads as authoritative is worse than a
 * short list, because it looks like the case is covered.
 *
 * `SMTP_SEND_REJECTED` is the one that actually changed behaviour. It is the
 * classifier's verdict for a hard 5xx with no other evidence — a message over
 * the size limit, a recipient mailbox that is full — and RFC 5321 §4.2.1 is
 * explicit that a 5yz means the client SHOULD NOT repeat the request. It used
 * to be retried three times because `explainSendError` flattened it into the
 * same code as a greylisting.
 *
 * Kept beside `retryPlan` rather than imported from the map, because the
 * question here is operational (do we try again?) and the map's question is
 * diagnostic (what went wrong?). `tests/unit/mail-send-classifier.test.js`
 * walks every code the map can produce through both and asserts they agree, so
 * a new verdict cannot land in one and not the other.
 */
const PERMANENT_CODES = new Set([
  "SENDER_NOT_AUTHORIZED",   // the From address is not ours to send from
  "RECIPIENT_REJECTED",      // the address does not exist
  "MAILBOX_ARCHIVED",        // our own mailbox was retired mid-queue
  "MAILBOX_AUTH_FAILED",     // explainSendError's name for a rejected login
  "SMTP_AUTH_FAILED",        // the map's name for the same thing
  "SMTP_SEND_REJECTED",      // a hard 5xx refusal — see above
]);

/**
 * Should this failure be retried, and when?
 *
 * A permanent refusal is not retried at all. Trying a rejected sender address
 * three times does not make it work; it just delays telling the person something
 * only they can fix, and burns three more entries in the mail host's abuse log.
 *
 * Retrying a rejected LOGIN is worse than useless: three failed authentications
 * in ten minutes is what a shared host's brute-force protection is watching
 * for, and it suspends the mailbox.
 */
function retryPlan(err, attempts) {
  const status = err && err.status;
  const code = (err && err.code) || null;
  const permanent = status === 422 || status === 413 || PERMANENT_CODES.has(code);
  if (permanent || attempts >= MAX_ATTEMPTS) return { retryAt: null, code };
  // 30s, 2min, 8min. Long enough for a mail host's transient limit to clear,
  // short enough that a message still arrives while it is relevant.
  const backoff = [30, 120, 480][Math.min(attempts, 2)] * 1000;
  return { retryAt: new Date(Date.now() + backoff), code };
}

/** What the copy kept in Sent says when a message was written in TEST and went nowhere. */
const NOT_DELIVERED = {
  en: {
    tag: "[TEST: NOT DELIVERED]", mode: "TEST MODE:", noSubject: "(no subject)",
    body: "No message was delivered to these recipients. This is a sandbox sink record.",
  },
  fr: {
    tag: "[TEST : NON ENVOYÉ]", mode: "MODE TEST :", noSubject: "(sans objet)",
    body: "Aucun message n'a été envoyé à ces destinataires. Cette copie en garde seulement la trace.",
  },
};

/**
 * Send one claimed row. Called only by the flusher, which already owns it, and
 * by `sendNow`.
 *
 * `deps` carries the two things that need a live adapter — injected rather than
 * required, so the whole state machine is testable without a mail server.
 *
 * As the system, as the flusher is: `sendNow` runs in one person's request, and
 * what is written once the email has left is for EVERY reader of the mailbox,
 * those behind the company wall too (ACC-09).
 */
const flushOne = (client, row, deps = {}) => viewers.asSystem(client, (c) => deliver(c, row, deps));

async function deliver(client, row, deps) {
  const { resolveAdapter, recordOutbound, keepInConversation, explainSendError, slug = null, once = false } = deps;
  const p = row.payload || {};
  let left = false;
  try {
    const conn = await mailRepo.getConnection(client, row.email_connection_id);
    if (!conn) throw new AppError("NOT_FOUND", "the mailbox this was queued from no longer exists", 422);

    // Re-checked here, not only at enqueue: a burst that was individually under
    // the cap can be collectively over it, and only the flusher can see that.
    if (!p.testMode) {
      const allowance = await mailbox.checkSendAllowance(client, conn.email_connection_id, 1);
      if (!allowance.allowed) {
        if (once) throw new AppError("SEND_RATE_LIMIT", `${conn.email_address} has reached its send limit. Send it again later.`, 429);
        const retryAt = allowance.retryAt ? new Date(allowance.retryAt) : new Date(Date.now() + 300000);
        await repo.markAttemptFailed(client, row.email_send_queue_id, {
          message: `Held by the mailbox's send limit; will try again at ${retryAt.toISOString().slice(11, 16)} UTC.`,
          code: "SEND_RATE_LIMIT",
          retryAt,
        });
        return { id: row.email_send_queue_id, status: "QUEUED", throttled: true };
      }
    }

    // Read before anything is handed over, in TEST too: a message that names a
    // file never leaves without it (MLB-01, see outgoing-files.js).
    const files = await outgoingFiles.read(client, p.attachmentIds);

    let res;
    if (p.testMode) {
      // Deliberately do not even resolve a provider adapter: SMTP/OAuth
      // credentials cannot be touched by a sandbox queue row. The synthetic id
      // lets recordOutbound create an auditable Sent item without a network hop.
      res = { externalMessageId: `sandbox-sink:${row.email_send_queue_id}` };
    } else {
      const adapter = await resolveAdapter(client, conn);
      try {
        res = await adapter.sendEmail({
          to: p.to, cc: p.cc, bcc: p.bcc, subject: p.subject,
          bodyHtml: p.html, bodyText: p.text,
          messageId: p.messageId, headers: p.headers,
          inReplyTo: p.inReplyTo, references: p.references,
          ...(files.length ? { attachments: files } : {}),
        });
      } catch (err) {
        throw explainSendError ? explainSendError(err, conn) : err;
      }
      left = true;
      await mailbox.recordSent(client, conn.email_connection_id, 1);
    }
    if (conn.kind === "SHARED" || conn.kind === "DELEGATED") {
      await access.recordSentAs(client, {
        connectionId: conn.email_connection_id,
        actor: { user_id: row.user_id },
        to: p.to, subject: p.subject, sendPoint: p.sendPoint,
      }).catch(() => { /* @silent:storage the audit row is secondary to the send */ });
    }

    // The copy kept in Sent says it went nowhere, in the language its sender reads.
    const kept = p.testMode ? NOT_DELIVERED[await appLanguage(client, row.user_id)] || NOT_DELIVERED.en : null;
    const message = await recordOutbound(client, conn, {
      ...res,
      to: p.to, cc: p.cc || [], bcc: p.bcc || [],
      hasAttachment: files.some((f) => f.contentDisposition !== "inline"),
      subject: p.testMode ? `${kept.tag} ${p.subject || kept.noSubject}` : p.subject,
      html: p.testMode
        ? `<p><strong>${kept.mode}</strong> ${kept.body}</p>${p.html || ""}`
        : p.html,
      text: p.testMode
        ? `${kept.mode} ${kept.body}\n\n${p.text || ""}`
        : p.text,
      references: p.references, inReplyTo: p.inReplyTo, threadIndex: p.threadIndex || null,
      // The conversation it was written in, for a reply (see recordOutbound),
      // and the subject the person wrote, which decides whether it stays there.
      threadId: row.email_thread_id || null, threadSubject: p.subject || "",
      entityRef: p.entityRef || null,
      // The id the provider actually sent under (Gmail replaces ours, MBX-05),
      // which is what a reply to it will name.
      messageIdHeader: res.messageIdHeader || p.messageId, writtenAs: p.messageId, sentVia: origin.SENT_VIA.PRAXIS,
      originUserId: row.user_id || null, originSendPoint: p.sendPoint || "user.compose",
    });

    // The attachments move from the draft to the message, then the draft goes.
    // In that order: a discarded draft cascades its attachments away, so
    // deleting first would take the files with it.
    if (row.email_draft_id && message) {
      await repo.attachToMessage(client, row.email_draft_id, message.email_message_id);
      await repo.deleteDraft(client, row.user_id, row.email_draft_id);
    }
    // Answered from another mailbox: the conversation it answers keeps a copy,
    // once the files are on the message, so the copy carries them too.
    if (keepInConversation && message && row.email_thread_id && row.email_thread_id !== message.email_thread_id) {
      await keepInConversation(client, conn, {
        threadId: row.email_thread_id, messageId: message.email_message_id, subject: p.subject || "",
      });
    }

    await repo.markSent(client, row.email_send_queue_id, message && message.email_message_id);
    await emitEvent(client, {
      eventTypeKey: events.SENT, moduleKey: events.MODULE,
      entityRef: message ? events.msgRef(message.email_message_id) : qRef(row.email_send_queue_id),
      actorUserId: row.user_id || null,
      payload: { to: p.to, subject: p.subject, mailbox: conn.email_address },
    }).catch(() => { /* @silent:storage the message row is the record */ });
    await draftToTrash(client, conn, row, resolveAdapter);

    return {
      id: row.email_send_queue_id,
      status: "SENT",
      message_id: message && message.email_message_id,
      test_mode: Boolean(p.testMode),
    };
  } catch (err) {
    // Audit 08/12: this wraps our code as well as the SMTP conversation, so a
    // bug became a FAILED row and a bell, never a fault. An SMTP refusal stays
    // the sender's to read; our code failing is also recorded.
    captureIfOurs(err, { route: "mail/outbox/send", extra: { queue_id: row.email_send_queue_id } });
    // It has gone, and what failed is our own copy of it, which the mailbox's
    // next sync brings back. "Not delivered" would be untrue.
    if (once && left) {
      await repo.markSent(client, row.email_send_queue_id, null);
      logger.warn({ err, queueId: row.email_send_queue_id }, "[mail] sent, and its copy could not be kept");
      // Its draft is PENDING now, and the mailbox's next sync moves it.
      return { id: row.email_send_queue_id, status: "SENT", message_id: null, test_mode: false };
    }
    // The sender is waiting for the answer, and gets this one.
    if (once) {
      await repo.abandon(client, row.email_send_queue_id, { message: err.message, code: retryPlan(err, row.attempts).code });
      throw err;
    }
    const { retryAt, code } = retryPlan(err, row.attempts);
    await repo.markAttemptFailed(client, row.email_send_queue_id, {
      message: err.message, code, retryAt,
    });
    if (!retryAt) {
      // Nobody is watching the composer by now, so the sender is told through
      // the notification bell instead. This event is what it subscribes to.
      await emitEvent(client, {
        eventTypeKey: "email.send.failed", moduleKey: MODULE, entityRef: qRef(row.email_send_queue_id),
        actorUserId: row.user_id || null,
        payload: { to: p.to, subject: p.subject, error: err.message, code },
      }).catch(() => { /* @silent:storage the FAILED row carries the error */ });
    }
    logger.warn({ err, queueId: row.email_send_queue_id, willRetry: Boolean(retryAt) }, "[mail] queued send failed");
    return { id: row.email_send_queue_id, status: retryAt ? "QUEUED" : "FAILED", error: err.message };
  }
}

/**
 * Send one message now, and answer only once it has left (TRO-07).
 *
 * For a paper sent from its own page into a conversation. The page says "sent"
 * from this answer, and withdraws the paper's signing link when it fails, so
 * the message is tried ONCE: a queue that sent it again an hour later would
 * deliver a link that no longer opens. A failure is thrown, in the words the
 * composer would have shown.
 *
 * It takes the same road as every message: the same checks, the same frozen
 * payload, the same record in Sent. Its undo window is only a safety net. If
 * this process stops between the two steps, the flusher still sends it.
 */
async function sendNow(client, actor, input, deps) {
  const queued = await send(client, actor, { ...input, undo_seconds: Math.max(...UNDO_CHOICES) });
  const row = await repo.claimOne(client, queued.email_send_queue_id);
  if (!row) throw new AppError("CONFLICT", "This email is already on its way.", 409);
  return flushOne(client, row, { ...deps, once: true });
}

/** The email has left, so the draft it was written from in another program goes to the mailbox's Trash. */
async function draftToTrash(client, conn, row, resolveAdapter) {
  const p = row.payload || {};
  if (!row.email_server_draft_id || p.testMode || !resolveAdapter) return;
  await serverDrafts.settle(client, conn, {
    queueId: row.email_send_queue_id, serverDraftId: row.email_server_draft_id, version: p.serverDraftVersion, userId: row.user_id,
  }, resolveAdapter);
}

/** Drain everything due. One bad message never stops the rest. */
async function flush(client, deps = {}, { limit = 20 } = {}) {
  await repo.requeueStalled(client, { maxAttempts: MAX_ATTEMPTS }).catch(() => {
    /* @silent:storage a stalled row is picked up on the next tick instead */
  });
  const due = await repo.claimDue(client, { limit });
  const results = [];
  for (const row of due) {
     
    results.push(await flushOne(client, row, deps));
  }
  return { claimed: due.length, results };
}

/** The signature to put on this message, or null when there is none to add. */
async function resolveSignature(client, actor, input, { legalOnly = false, writtenText = null } = {}) {
  const { rows } = await client.query(
    `SELECT state FROM feature_state WHERE feature_key = 'mail.signatures'`,
  );
  // Signatures switched off are the workspace's choice. The company's line is not.
  const off = !rows[0] || rows[0].state !== "on";
  const signatures = require("../signature/signature.service");
  const resolved = await signatures.resolveFor(client, {
    userId: actor.user_id || null,
    connectionId: input.connectionId,
    language: input.language || null,
    partyLanguage: input.party_language || null,
    repliedMessageLanguage: input.replied_language || null,
    senderUiLanguage: input.ui_language || null,
    // Only read when the connection is a SHARED mailbox; see signature.teamOf.
    // Team and person unless the sender chose the team alone (owner, 22/12/2026).
    signAs: input.sign_as || (actor.user_id ? "TEAM_AND_ME" : "TEAM"),
    writtenText,
    ...(legalOnly || off ? { legalOnly: true } : {}),
    ...(input.no_signature && input.letter_entity_id ? { identity: { document: true, entity_id: input.letter_entity_id } } : {}),
  });
  if (!resolved || resolved.disabled || !resolved.html) return null;
  return resolved;
}

module.exports = {
  MODULE, ATTACH_MAX_BYTES, SECURE_LINK_HINT_BYTES, UNDO_CHOICES, DEFAULT_UNDO_SECONDS, MAX_ATTEMPTS,
  undoSeconds, getUndoWindow, setUndoWindow, saveDraft, getDraft, listDrafts, discardDraft,
  assertRoomFor, validateSend, send, cancel, listQueued, retry,
  retryPlan, PERMANENT_CODES, flushOne, sendNow, flush, stripStyleBlocks, stripTags,
};
