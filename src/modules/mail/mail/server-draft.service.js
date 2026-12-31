/**
 * Drafts written outside Praxis (MAI-33, owner decisions of 29 Dec 2026).
 *
 *   · Shown in the Drafts folder only, one row each, the newest save.
 *   · Counted in the number beside Drafts, as the reader's own are (31/12/2026).
 *   · Never in a conversation, an unread count, the answer clock or anything
 *     else that is about emails: they are not stored as emails at all.
 *   · Can be continued in Praxis, and sent from there. Only once that email has
 *     really left is the draft in the mailbox moved to the mailbox's Trash.
 *
 * ── THE FOLDER IS COMPARED, NOT FOLLOWED ────────────────────────────────────
 *
 * Every other folder is read forward from a cursor. Drafts cannot be: a mail
 * program saves a draft by adding a new message and removing the old one, and
 * IMAP reports only what is new. So each sync lists the whole folder and makes
 * the rows match it (`reconcile`).
 *
 * A draft is taken off the list only when a COMPLETE listing does not hold it.
 * A folder that could not be read throws, one read in part says so, and in both
 * cases nothing is removed.
 *
 * ── WHAT PRAXIS DOES IN THE MAILBOX ─────────────────────────────────────────
 *
 * One thing: `settle` moves one draft to Trash, after its email has left, and
 * only if it is still the save that was sent. A send that fails, is undone or
 * was made in TEST never gets there, and neither does a discard.
 */
"use strict";

const repo = require("./server-draft.repo");
const threadRepo = require("./thread.repo");
const mailRepo = require("./mail.repo");
const outboxRepo = require("./outbox.repo");
const access = require("./access");
const events = require("./mail.events");
const origin = require("./origin");
const threading = require("./threading");
const { cleanHtml } = require("./body-html");
const { writtenIn, hasOwnSignature, sameDraft } = require("./unsent");
const { AppError } = require("../../../utils/errors");
const { emitEvent } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { logger } = require("../../../config/logger");

/** What a provider's drafts were written in when the draft itself does not say. */
const PROGRAM_OF = { microsoft_graph: "Outlook", google_gmail: "Gmail" };

const oneLine = (s) => String(s || "").replace(/\s+/g, " ").trim();

/** The conversation a draft answers, and the stored email it answers. Neither is ever made for it. */
async function homeOf(client, conn, m, capabilities = {}) {
  const index = threading.parseThreadIndex(threading.headerValue(m.headers, "thread-index"));
  const rows = await threadRepo.conversationCandidates(
    client, conn.email_connection_id, threading.lookupIds(m), index ? index.guid : null,
  );
  const answers = threading.normaliseId(m.inReplyTo);
  const parent = answers && (rows || []).find((r) => threading.idsOf(r).includes(answers));
  if (parent) return { threadId: parent.email_thread_id, answersId: parent.email_message_id };

  let threadId = threading.pickConversation(m, rows || [], { threadIndexGuid: index ? index.guid : null });
  if (!threadId && capabilities.serverThreads && m.providerThreadId) {
    const t = await threadRepo.threadByKey(client, conn.email_connection_id, threading.threadKeyFor(m, capabilities));
    threadId = t ? t.email_thread_id : null;
  }
  if (!threadId) return { threadId: null, answersId: null };
  const newest = await threadRepo.newestToAnswer(client, threadId);
  return { threadId, answersId: newest ? newest.email_message_id : null };
}

/** The row for one save of a draft. */
async function rowFor(client, conn, m, { externalMessageId, draftRef = null, version = null, providerPath, status, capabilities }) {
  const index = threading.parseThreadIndex(threading.headerValue(m.headers, "thread-index"));
  const home = await homeOf(client, conn, m, capabilities);
  const text = oneLine(m.bodyText) || oneLine(require("./outbox.service").stripTags(cleanHtml(m.bodyHtml) || ""));
  return {
    external_message_id: externalMessageId,
    draft_ref: draftRef,
    version,
    provider_folder: providerPath || null,
    message_id_header: threading.normaliseId(m.messageIdHeader) || null,
    in_reply_to: threading.normaliseId(m.inReplyTo) || null,
    references_header: threading.normaliseReferences(m.references),
    thread_index: index ? index.value : null,
    email_thread_id: home.threadId,
    answers_message_id: home.answersId,
    subject: m.subject || null,
    to_address: m.to || [], cc_address: m.cc || [], bcc_address: m.bcc || [],
    body_preview: text.slice(0, 500) || null,
    attachment_names: (m.attachments || []).filter((a) => a.disposition !== "inline").map((a) => a.filename).filter(Boolean),
    written_in: writtenIn(m.headers) || PROGRAM_OF[conn.provider] || null,
    saved_at: m.savedAt || m.receivedAt || new Date(),
    status,
  };
}

/* ── The mailbox's Drafts folder ──────────────────────────────────────────── */

/**
 * Which stored draft this new save belongs to: first among those whose own save
 * is no longer listed (`free`), then among those whose is (`listed`: the
 * program has not removed the old one yet). A draft with neither a provider
 * name nor a Thread-Index is matched on what it answers, and then only over one
 * that was here at the last sync: two drafts can answer one email.
 */
function earlierSave(fields, { free, listed }) {
  return free.find((r) => sameDraft(r, fields))
    || listed.find((r) => sameDraft(r, fields))
    || (fields.in_reply_to && !fields.thread_index && !fields.draft_ref
      ? free.find((r) => r.status === "LIVE" && r.in_reply_to === fields.in_reply_to && !r.thread_index
          && threading.subjectKey(r.subject) === threading.subjectKey(fields.subject))
      : null)
    || null;
}

/**
 * Make the stored drafts match the mailbox's Drafts folder. Returns
 * `{ listed, stored, gone, complete, unread }`, `unread` being listed drafts left for the next sync.
 */
async function reconcile(client, conn, folder, adapter, { capabilities = {} } = {}) {
  const id = conn.email_connection_id;
  const before = new Map((await repo.known(client, id)).map((r) => [r.external_message_id, r]));
  const has = (externalMessageId, version) => {
    const r = before.get(externalMessageId);
    return Boolean(r && r.version && r.version === version);
  };
  const { complete, drafts } = await adapter.listDrafts(folder.provider_path, { has });

  return atomically(client, async () => {
    await repo.lock(client, id);
    const rows = await repo.known(client, id);
    const byExternal = new Map(rows.map((r) => [r.external_message_id, r]));
    const onServer = new Set(drafts.map((d) => d.externalMessageId));
    const live = [];
    let stored = 0;
    let unread = 0;
    // Oldest first, so that two saves listed at once end with the newer in place.
    for (const d of [...drafts].reverse()) {
      const row = byExternal.get(d.externalMessageId);
      if (!d.message) {
        if (row && row.version === d.version) live.push(row.email_server_draft_id);
        else unread += 1;
        continue;
      }
      // An email Praxis is sending this moment: Microsoft makes a draft of it first.
      if (origin.classifyOutbound(d.message.headers) === origin.SENT_VIA.PRAXIS) continue;
      const fields = await rowFor(client, conn, d.message, {
        externalMessageId: d.externalMessageId, draftRef: d.draftRef, version: d.version,
        providerPath: folder.provider_path, status: "LIVE", capabilities,
      });
      stored += 1;
      if (row) {
        await repo.update(client, row.email_server_draft_id, fields);
        live.push(row.email_server_draft_id);
        continue;
      }
      // Already sent from Praxis, and saved once more by a program that still had
      // it open: the list goes on saying it was sent.
      const sent = rows.find((r) => r.sent_at && sameDraft(r, fields));
      if (sent) Object.assign(fields, { sent_at: sent.sent_at, sent_by: sent.sent_by });
      // GONE counts too: a sync can fall between the old save going and the new
      // one arriving. One in Trash is another copy, and keeps its own row.
      const earlier = earlierSave(fields, {
        free: rows.filter((r) => r.status !== "TRASHED" && !onServer.has(r.external_message_id)),
        listed: rows.filter((r) => r.status === "LIVE" && onServer.has(r.external_message_id)),
      });
      if (!earlier) {
        const made = await repo.put(client, id, fields);
        rows.push({ ...fields, email_server_draft_id: made.email_server_draft_id });
        live.push(made.email_server_draft_id);
        continue;
      }
      // The row follows the draft from save to save, so what continues it in
      // Praxis stays tied to it. An old save still in the folder gets a row of
      // its own, which the list leaves out while the newer one is there.
      const old = { ...earlier };
      await repo.update(client, earlier.email_server_draft_id, fields);
      live.push(earlier.email_server_draft_id);
      Object.assign(earlier, fields);
      if (onServer.has(old.external_message_id)) {
        const kept = await repo.put(client, id, {
          external_message_id: old.external_message_id, draft_ref: old.draft_ref, version: old.version,
          provider_folder: folder.provider_path, thread_index: old.thread_index, in_reply_to: old.in_reply_to,
          subject: old.subject, saved_at: old.saved_at, status: "LIVE", email_thread_id: fields.email_thread_id,
        });
        live.push(kept.email_server_draft_id);
      }
    }
    await repo.setStatus(client, live, "LIVE");
    // A save not read yet may be the next one of a draft that seems to be gone.
    const gone = complete && !unread
      ? await repo.setStatus(client, rows.filter((r) => r.status === "LIVE" && !live.includes(r.email_server_draft_id))
        .map((r) => r.email_server_draft_id), "GONE")
      : 0;
    return { listed: drafts.length, stored, gone, complete, unread };
  });
}

/** A draft met in another folder: thrown away, most often. Kept under Old Drafts, never as an email. */
async function keepOld(client, conn, m, { providerPath, capabilities = {}, status = "TRASHED", sourceMessageId = undefined } = {}) {
  if (!m.externalMessageId) return null;
  const fields = await rowFor(client, conn, m, { externalMessageId: m.externalMessageId, providerPath, status, capabilities });
  return repo.put(client, conn.email_connection_id, { ...fields, source_message_id: sourceMessageId });
}

/* ── Reading and continuing ───────────────────────────────────────────────── */

const canSendFrom = async (client, connectionId, userId) =>
  access.rank(await access.roleFor(client, connectionId, userId)) >= access.rank("AGENT");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The drafts of the mailboxes this reader may open; see the repo for whose they are. */
async function list(client, actor, { status = "LIVE", connection_id: connectionId = null, limit } = {}) {
  if (!["LIVE", "TRASHED"].includes(status) || (connectionId && !UUID.test(connectionId))) {
    throw new AppError("VALIDATION_ERROR", "These drafts could not be listed. Choose the mailbox again.", 422);
  }
  const rows = await repo.list(client, actor.user_id, { status, connectionId, limit });
  const may = new Map();
  for (const id of new Set(rows.map((r) => r.email_connection_id))) may.set(id, await canSendFrom(client, id, actor.user_id));
  return rows.map((r) => ({
    email_server_draft_id: r.email_server_draft_id, email_connection_id: r.email_connection_id,
    mailbox_address: r.mailbox_address, subject: r.subject, to_address: r.to_address, cc_address: r.cc_address,
    body_preview: r.body_preview, attachment_names: r.attachment_names, written_in: r.written_in, saved_at: r.saved_at,
    status: r.status, sent_at: r.sent_at, sent_by_name: r.sent_by_name, continued_by: r.continued_by, versions: r.versions,
    may_send: may.get(r.email_connection_id) === true,
  }));
}

/** How many `list` shows for this mailbox. */
const count = (client, actor, connectionId) => repo.count(client, actor.user_id, { connectionId });

const isGone = (err) => {
  const s = err && ((err.response && err.response.status) || err.status || err.statusCode);
  return s === 404 || s === 410;
};

/** The draft in full as the mailbox holds it now, or null when it is not there. */
async function readFromServer(client, conn, row) {
  const { resolveAdapter } = require("./mail.service");
  const adapter = await resolveAdapter(client, conn);
  const ask = (r) => adapter.getDraft(
    { externalMessageId: r.external_message_id, draftRef: r.draft_ref }, { folderPath: r.provider_folder });
  if (typeof adapter.getDraft === "function") {
    const found = await ask(row);
    if (found) return found;
    // Saved again since the last sync, under another id: look once more.
    if (row.status === "LIVE" && typeof adapter.listDrafts === "function") {
      const folder = (await threadRepo.syncableFolders(client, conn.email_connection_id)).find((f) => f.canonical === "DRAFTS");
      if (folder) await reconcile(client, conn, folder, adapter, { capabilities: adapter.capabilities() });
      const now = await repo.getById(client, row.email_server_draft_id);
      if (now && now.status === "LIVE" && now.external_message_id !== row.external_message_id) return ask(now);
      return null;
    }
  }
  if (row.status === "LIVE") return null;
  try {
    return await adapter.getMessage(row.external_message_id, { folderPath: row.provider_folder });
  } catch (err) {
    if (isGone(err) || /not found/i.test(String(err && err.message))) return null;
    throw err;
  }
}

/** The copy Praxis stored before 16420, for a draft the mailbox no longer has. */
async function readFromStore(client, row) {
  if (!row.source_message_id) return null;
  const m = await require("./set-aside.repo").draftContent(client, row.source_message_id);
  if (!m) return null;
  const vault = require("../../vault/document_vault/document_vault.service");
  const attachments = [];
  let filesMissing = 0;
  for (const a of m.attachments) {
    try {
      const { buffer } = await vault.fetchBytes(client, a.vault_id);
      attachments.push({ ...a, content: buffer });
    } catch (err) {
      logger.warn({ err, vault_id: a.vault_id }, "[mail] a file of an old draft could not be read");
      filesMissing += 1;
    }
  }
  return {
    to: m.to_address, cc: m.cc_address, bcc: m.bcc_address, subject: m.subject,
    bodyHtml: m.body_html_original || m.body_html, bodyText: m.body_text, attachments, filesMissing, version: row.version,
  };
}

const escapeHtml = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const textAsHtml = (text) => String(text || "").replace(/\r\n?/g, "\n").split(/\n{2,}/)
  .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("");

/** Stop before somebody writes on what a colleague is writing, or has sent. `anyway` is their answer to it. */
async function warnFirst(client, actor, row) {
  refuseIfSent(row, null);
  const others = await repo.continuedBy(client, actor.user_id, row.email_server_draft_id);
  if (others.length) {
    throw new AppError("SERVER_DRAFT_TAKEN", `${others.join(", ")} already opened this draft in Praxis to finish it.`, 409, { names: others });
  }
}

/**
 * Go on writing a draft in Praxis: a Praxis draft with its recipients, subject,
 * text, files and conversation. The mailbox's own draft is not touched.
 *
 * Opened a second time it is the same Praxis draft, with what was typed since;
 * `fresh` throws that one away and takes the mailbox's newest save instead.
 */
async function open(client, actor, id, { anyway = false, fresh = false, slug = null } = {}) {
  const row = await repo.getVisible(client, actor.user_id, id);
  if (!row) throw new AppError("NOT_FOUND", "This draft is no longer here.", 404);
  await access.assertCanSend(client, row.email_connection_id, actor.user_id);

  const mine = await repo.ownContinuation(client, actor.user_id, id);
  if (mine && !fresh) return opened(client, actor, mine.email_draft_id);
  if (!anyway) await warnFirst(client, actor, row);

  const conn = await mailRepo.getConnection(client, row.email_connection_id);
  if (!conn) throw new AppError("NOT_FOUND", "The mailbox this draft is in is no longer connected.", 404);
  let full = null;
  let refused = null;
  try {
    full = await readFromServer(client, conn, row);
  } catch (err) {
    refused = err;
    logger.warn({ err, connection: row.email_connection_id }, "[mail] a draft could not be read from its mailbox");
  }
  full = full || await readFromStore(client, row);
  if (!full && refused) {
    throw new AppError("MAILBOX_UNREACHABLE", "The mailbox did not answer, so this draft could not be opened. Try again in a moment.", 503);
  }
  if (!full) {
    throw new AppError("SERVER_DRAFT_GONE", "This draft is no longer in the mailbox. It was sent, changed or deleted in the program it was written in.", 409);
  }

  // The newest row again: reading it may have found a newer save.
  const now = await repo.getById(client, id) || row;
  if (mine) await outboxRepo.deleteDraft(client, actor.user_id, mine.email_draft_id);
  const files = nameable(full);
  const clean = cleanHtml(files.html);
  const draft = await outboxRepo.upsertDraft(client, actor.user_id, {
    email_connection_id: row.email_connection_id,
    kind: "NEW",
    to_address: full.to || [], cc_address: full.cc || [], bcc_address: full.bcc || [],
    subject: full.subject || null,
    body_html: clean || (full.bodyText ? textAsHtml(full.bodyText) : null),
    body_text: full.bodyText || null,
    send_point_key: "user.compose",
    email_thread_id: await threadToJoin(client, actor, now, full.subject),
  });
  await repo.tie(client, actor.user_id, draft.email_draft_id, {
    id, version: full.version || now.version, hasOwnSignature: hasOwnSignature(full.bodyHtml),
  });
  const missing = await stageFiles(client, actor, draft.email_draft_id, files.attachments, slug);

  await emitEvent(client, {
    eventTypeKey: "email.draft.saved", moduleKey: events.MODULE, entityRef: `email_draft:${draft.email_draft_id}`,
    actorUserId: actor.user_id, payload: { thread_id: null, kind: "NEW", continues: id },
  }).catch(() => { /* @silent:storage the draft row is the outcome, not its event */ });
  return opened(client, actor, draft.email_draft_id, { missing: [...missing, ...Array(Number(full.filesMissing) || 0).fill(null)] });
}

/**
 * The conversation the draft goes on in: the one it answers, for a reader who
 * may open it, while the subject is still that conversation's. Another subject
 * is a new conversation (owner, 16 Dec 2026).
 */
async function threadToJoin(client, actor, row, subject) {
  if (!row.email_thread_id || !row.answers_message_id) return null;
  const thread = await threadRepo.headIfVisible(client, actor.user_id, row.email_thread_id);
  return thread && threading.subjectKey(thread.subject) === threading.subjectKey(subject) ? thread.email_thread_id : null;
}

/** What the composer can name a picture in the text by (compose.js `safeImgSrc`). */
const PLAIN_ID = /^[\w.@-]+$/;

/**
 * The pictures in the text under ids the composer keeps; any other id is
 * replaced in both places. A file is a picture in the text when the text names
 * it, whatever the program called it: everything else shows as an attached file.
 */
function nameable(full) {
  let html = String(full.bodyHtml || "");
  const attachments = (full.attachments || []).map((a, i) => {
    const id = String(a.content_id || "").replace(/^<|>$/g, "");
    const written = [id, encodeURIComponent(id)].filter((w) => w && html.includes(`cid:${w}`));
    if (!written.length) return { ...a, content_id: null, disposition: "attachment" };
    const plain = PLAIN_ID.test(id) ? id : `picture${i + 1}@draft`;
    for (const w of written) html = html.split(`cid:${w}`).join(`cid:${plain}`);
    return { ...a, content_id: plain, disposition: "inline" };
  });
  return { html: html || null, attachments };
}

/** The draft's files on the Praxis draft. One that cannot come along is named, never dropped in silence. */
async function stageFiles(client, actor, draftId, files, slug) {
  const attachments = require("./attachment.service");
  const missing = [];
  for (const f of files) {
    const inline = f.disposition === "inline";
    const name = String(f.filename || "").trim() || (inline ? "image" : "attachment");
    try {
      await attachments.upload(client, actor, {
        email_draft_id: draftId, slug, disposition: inline ? "inline" : "attachment", content_id: f.content_id || undefined,
        file: { buffer: f.content, originalname: name.slice(0, 255), mimetype: f.content_type || "application/octet-stream" },
      }, { source: "server_draft" });
    } catch (err) {
      logger.warn({ err, draft: draftId }, "[mail] a file of an outside draft was not attached");
      missing.push(name);
    }
  }
  return missing;
}

/** Pictures sent with the draft so the composer can show them: this many bytes in all. */
const PICTURES_MAX_BYTES = 3 * 1024 * 1024;

/** The pictures in the draft's text, by the id the text names them with. */
async function picturesOf(client, draftId) {
  const vault = require("../../vault/document_vault/document_vault.service");
  const pictures = {};
  let room = PICTURES_MAX_BYTES;
  for (const a of await outboxRepo.listDraftAttachments(client, draftId)) {
    const size = Number(a.size_bytes) || 0;
    if (a.disposition !== "inline" || !a.content_id || !/^image\/(?:png|jpe?g|gif|webp|bmp)$/i.test(a.content_type || "") || size > room) continue;
    try {
      const { buffer } = await vault.fetchBytes(client, a.vault_id);
      room -= buffer.length;
      pictures[a.content_id] = `data:${a.content_type};base64,${buffer.toString("base64")}`;
    } catch (err) {
      logger.warn({ err, vault_id: a.vault_id }, "[mail] a picture of a continued draft could not be shown");
    }
  }
  return pictures;
}

/** What the composer opens on: the draft, what it continues, and the pictures in its text. */
async function opened(client, actor, draftId, { missing = [] } = {}) {
  const [draft] = await withContinuation(client, actor, [await outboxRepo.getDraft(client, actor.user_id, draftId)]);
  return { draft, pictures: await picturesOf(client, draftId), files_missing: missing.length, missing_names: missing.filter(Boolean) };
}

/** Each Praxis draft with what it continues: the program, and whether the mailbox's copy changed or went since. */
async function withContinuation(client, actor, drafts) {
  const present = drafts.filter(Boolean);
  const tied = new Map((await repo.continuations(client, actor.user_id, present.map((d) => d.email_draft_id)))
    .map((r) => [r.email_draft_id, r]));
  return present.map((d) => {
    const c = tied.get(d.email_draft_id);
    return {
      ...d,
      continues: c ? {
        email_server_draft_id: c.email_server_draft_id, written_in: c.written_in, status: c.status,
        changed: c.status === "LIVE" && c.changed === true, sent_at: c.sent_at, sent_by_name: c.sent_by_name,
        own_signature: c.has_own_signature === true,
      } : null,
    };
  });
}

/* ── Sending ──────────────────────────────────────────────────────────────── */

/**
 * What a send needs from the outside draft it continues, or null when it
 * continues none. Refused when a colleague has sent it, or has it in the
 * Outbox, unless the sender has been told and sends anyway.
 */
async function claim(client, actor, draftId, { anyway = false } = {}) {
  const row = await repo.forSend(client, actor.user_id, draftId);
  if (!row) return null;
  if (!anyway) {
    refuseIfSent(row, await repo.beingSent(client, row.email_server_draft_id, draftId));
    if (row.status === "LIVE" && row.version !== row.server_draft_version) {
      throw new AppError("SERVER_DRAFT_CHANGED", row.written_in
        ? `This draft was saved again in ${row.written_in} after you opened it here.`
        : "This draft was saved again in another program after you opened it here.", 409);
    }
  }
  return {
    id: row.email_server_draft_id, version: row.server_draft_version,
    answersId: row.answers_message_id, answersThreadId: row.answers_thread_id, hasOwnSignature: row.has_own_signature === true,
  };
}

function refuseIfSent(row, other) {
  if (row.sent_at) {
    throw new AppError("SERVER_DRAFT_SENT", row.sent_by_name
      ? `${row.sent_by_name} already sent this email from Praxis.` : "This email was already sent from Praxis.",
    409, { sent_at: row.sent_at, sent_by: row.sent_by_name || null });
  }
  if (other) {
    throw new AppError("SERVER_DRAFT_SENT", other.full_name
      ? `${other.full_name} is sending this email now.` : "This email is being sent now.", 409, { sent_by: other.full_name || null });
  }
}

/** The same question, for an email that failed and is tried again from the Outbox. */
async function assertNotSent(client, serverDraftId, draftId) {
  const row = await repo.sentState(client, serverDraftId);
  if (row) refuseIfSent(row, await repo.beingSent(client, serverDraftId, draftId));
}

/**
 * What the email answers. The composer says which conversation it is in; the
 * draft knows which email of it was being answered, and a mail program files
 * the reply by that. Another conversation, or none, is the sender's choice.
 */
const withAnswer = (input, continued) =>
  (continued && continued.answersId && !input.reply_to_message_id && input.email_thread_id
    && input.email_thread_id === continued.answersThreadId
    ? { ...input, reply_to_message_id: continued.answersId } : input);

/**
 * The email has left: move the mailbox's draft to its Trash, if it is still the
 * save that was sent. Returns what became of it: TRASHED, CHANGED (saved again
 * since, so left where it is), GONE, or PENDING (tried again at the next sync).
 *
 * Never throws: whatever happens here, the email was sent.
 */
async function settle(client, conn, { queueId, serverDraftId, version, userId = null }, resolve) {
  let outcome = "PENDING";
  try {
    await repo.markSent(client, serverDraftId, userId);
    outcome = await toTrash(client, conn, serverDraftId, version, resolve);
  } catch (err) {
    logger.warn({ err, queueId, connection: conn && conn.email_connection_id }, "[mail] the draft of a sent email is still to be moved to Trash");
  }
  await repo.setOutcome(client, queueId, outcome).catch((err) => {
    logger.warn({ err, queueId }, "[mail] what became of a sent draft was not recorded");
  });
  return outcome;
}

async function toTrash(client, conn, serverDraftId, version, resolve) {
  let row = await repo.getById(client, serverDraftId);
  if (!row || row.status !== "LIVE") return row && row.status === "TRASHED" ? "TRASHED" : "GONE";
  // Its own mailbox, which is not always the one the email was sent from.
  const home = row.email_connection_id === conn.email_connection_id ? conn
    : await mailRepo.getConnection(client, row.email_connection_id);
  if (!home || home.status === "ARCHIVED") return "PENDING";
  const folders = await threadRepo.syncableFolders(client, home.email_connection_id);
  const drafts = folders.find((f) => f.canonical === "DRAFTS");
  const trash = folders.find((f) => f.canonical === "TRASH");
  const adapter = await resolve(client, home);
  if (typeof adapter.trashDraft !== "function" || !drafts || !trash) return "PENDING";

  const move = () => adapter.trashDraft(
    { externalMessageId: row.external_message_id, draftRef: row.draft_ref, version },
    { folderPath: drafts.provider_path, trashPath: trash.provider_path },
  );
  if (row.version === version && await move() === "TRASHED") {
    await repo.update(client, serverDraftId, { status: "TRASHED", provider_folder: trash.provider_path });
    return "TRASHED";
  }
  // Not that save any more. Changed in the other program, or gone from it?
  if (typeof adapter.listDrafts === "function") {
    await reconcile(client, home, drafts, adapter, { capabilities: adapter.capabilities() });
    row = await repo.getById(client, serverDraftId);
  }
  return row && row.status === "LIVE" ? "CHANGED" : "GONE";
}

/** Sends that left while the mailbox would not take the move. Called by the sync. */
async function settleWaiting(client, conn, resolve) {
  for (const w of await repo.waitingToTrash(client, conn.email_connection_id)) {
    await settle(client, conn, {
      queueId: w.email_send_queue_id, serverDraftId: w.email_server_draft_id, version: w.version, userId: w.user_id,
    }, resolve);
  }
}

module.exports = {
  UUID, reconcile, keepOld, homeOf, list, count, open, withContinuation, claim, assertNotSent, withAnswer, settle, settleWaiting, earlierSave,
  known: repo.known, releaseExternal: repo.releaseExternal, clearOld: repo.clearOld,
};
