/**
 * Conversations: listing, reading, moving, and the per-user state that makes a
 * shared mailbox work.
 *
 * ── WHY "MARK READ" IS NOT A COLUMN UPDATE ──────────────────────────────────
 *
 * It writes a row keyed on (message, user). Two people working billing@ see
 * different unread counts from the same messages, which is the entire reason the
 * model changed. Anything here that looks like it is asking "is this read" and
 * does not carry a user id is a bug.
 *
 * ── SERVER STATE IS BEST-EFFORT, LOCAL STATE IS NOT ─────────────────────────
 *
 * Marking read and moving folders propagate to the mail server so a user's phone
 * agrees with the workspace, but a provider failure must never block the local
 * change: the user pressed the button, the button has to work. The same
 * discipline the engine already applies to markAsRead.
 */
"use strict";

const repo = require("./thread.repo");
const context = require("../binding/mail-context.service");
const records = require("../binding/binding.world");
const mailRepo = require("./mail.repo");
const access = require("./access");
const search = require("./search");
const events = require("./mail.events");
const { AppError } = require("../../../utils/errors");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { logger } = require("../../../config/logger");
const { atomically } = require("../../../shared/db/tx");
const imageTrust = require("./image-trust.service");
const serverDrafts = require("./server-draft.service");
const outboxRepo = require("./outbox.repo");
const mailNotify = require("./mail-notify.service");

const MODULE = "MOD-72";
const ref = (id) => `email_thread:${id}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parse the search box, then hand the structured filters to the repo. */
function queryFrom(q = {}) {
  const parsed = q.q ? search.parseQuery(q.q) : { filters: {}, tsquery: null };
  const f = parsed.filters || {};
  const bool = (v) => (v === undefined || v === null || v === "" ? undefined : v === true || v === "true");
  return {
    connectionId: q.connection_id || undefined,
    // One conversation as the row it has in a list: what an alert opens may be
    // further down the folder than the page the list has read.
    threadId: q.thread_id && UUID.test(String(q.thread_id)) ? String(q.thread_id) : undefined,
    folder: (q.folder || f.folder || undefined) && String(q.folder || f.folder).toUpperCase(),
    stream: (q.stream || f.stream || undefined) && String(q.stream || f.stream).toUpperCase(),
    entityRef: q.entity_ref || undefined,
    // One address on the thread, exactly (14760): a candidate's mail trail is
    // "every conversation with marie@… in a mailbox I can read". An exact
    // match, not the search box's substring, so marie@acme.cm does not also
    // pull in annemarie@acme.cm.
    participant: typeof q.participant === "string" && q.participant.includes("@") ? q.participant.trim().slice(0, 320) : undefined,
    vip: bool(q.vip) ?? f.vip ?? undefined,
    unread: bool(q.unread) ?? f.unread ?? undefined,
    starred: bool(q.starred) ?? f.starred ?? undefined,
    mentioned: bool(q.mentioned) ?? f.mentioned ?? undefined,
    sort: q.sort ? String(q.sort).toLowerCase() : undefined,
    dir: q.dir ? String(q.dir).toLowerCase() : undefined,
    startsAt: q.starts_at ? String(q.starts_at).toLowerCase() : undefined,
    hasAttachment: bool(q.has_attachment) ?? f.hasAttachment ?? undefined,
    from: f.from && f.from.length ? f.from : undefined,
    to: f.to && f.to.length ? f.to : undefined,
    subject: f.subject && f.subject.length ? f.subject : undefined,
    client: f.client || undefined,
    before: q.before || f.before || undefined,
    after: f.after || undefined,
    tsquery: parsed.tsquery || undefined,
    words: (parsed.terms || []).join(" ").trim() || undefined,
    limit: q.limit,
  };
}

/**
 * Attach display names to bound threads (`entity_label`), so a thread about
 * Camrail says Camrail rather than `client:3f9a…`.
 *
 * Resolution lives in the dossier aggregator, which already owns the kind→table
 * knowledge and the per-module read rule; this only fans the answer onto the
 * rows. Fail-soft throughout: a label the caller may not see, or that cannot be
 * read, is `null`, and the UI falls back to the ref — the list never breaks
 * for the sake of a nicer pill.
 */
async function attachLabels(client, actor, rows) {
  const refs = [...new Set(rows.map((r) => r.entity_ref).filter(Boolean))];
  if (!refs.length) return rows;
  const labels = await context.labelForRefs(client, refs, actor).catch(() => ({}));
  return rows.map((r) => ({ ...r, entity_label: (r.entity_ref && labels[r.entity_ref]) || null }));
}

const list = async (client, actor, q = {}) => {
  const query = queryFrom(q);
  if (query.tsquery && query.words) query.about = await records.named(client, query.words);
  if (query.mentioned) query.myNames = await repo.namesOf(client, actor.user_id);
  return attachLabels(client, actor, await repo.listThreads(client, actor.user_id, query));
};

/** The conversations a paper can be sent in: a record's own, or what a search finds, as the inbox searches. */
async function toAnswer(client, actor, { q = "", refs = [], addresses = [], connectionId = null, theirsAlone = false, limit }) {
  const about = refs.length || addresses.length ? { concerning: { refs, addresses } } : {};
  const query = { ...(q ? queryFrom({ q }) : about), ...(connectionId ? { connectionId } : {}) };
  if (query.tsquery && query.words) query.about = await records.named(client, query.words);
  return repo.listThreads(client, actor.user_id, { ...query, toAnswer: true, theirsAlone, limit });
}

async function get(client, actor, threadId) {
  const t = await repo.getThread(client, actor.user_id, threadId);
  if (!t) throw new AppError("NOT_FOUND", "This conversation is no longer here.", 404);
  const [withLabel] = await attachLabels(client, actor, [t]);
  // Whose remote images load without asking, per message, for THIS reader.
  return imageTrust.annotate(client, actor, withLabel);
}

/**
 * Mark a conversation read for the caller, and tell the mail server so their
 * phone agrees. The server call is per message and best-effort.
 *
 * Their own alerts about it leave the bell too (`alerts`: how many did), so the
 * two never disagree about the same email. See `mail-notify` for which ones. An
 * email read before can have a new one, when a colleague hands it over: that is
 * why opening it asks again, and why the rest is done only for what changed.
 */
async function markRead(client, actor, threadId, isRead = true) {
  const thread = await repo.getThread(client, actor.user_id, threadId);
  if (!thread) throw new AppError("NOT_FOUND", "This conversation is no longer here.", 404);
  const touched = await repo.setThreadRead(client, actor.user_id, threadId, isRead);
  const alerts = isRead ? await mailNotify.clearAlerts(client, { userId: actor.user_id, threadId }) : 0;

  if (isRead && touched) {
    // The server's ids, not `thread.messages`: the pane's read carries none,
    // so this skipped every message and never told the server anything.
    repo.messagesForServer(client, threadId)
      .then((messages) => propagateToServer(client, { ...thread, messages }, async (adapter, m) => {
        await adapter.markAsRead(m.external_message_id);
      }, "serverFlags"))
      .catch(() => { /* @silent:teardown propagation is best-effort; the local flip already happened */ });
    await emitEvent(client, {
      eventTypeKey: "email.thread.read", moduleKey: MODULE, entityRef: ref(threadId),
      actorUserId: actor.user_id || null, payload: { messages: touched },
    }).catch(() => { /* @silent:storage the read state is the outcome, not its event */ });
  }
  return { email_thread_id: threadId, messages: touched, is_read: isRead, alerts };
}

const star = (client, actor, threadId, on = true) =>
  repo.setThreadStarred(client, actor.user_id, threadId, on).then((n) => ({ email_thread_id: threadId, messages: n, is_starred: on }));

/** Move every message in a conversation to a canonical folder. */
async function move(client, actor, threadId, folder) {
  const target = String(folder || "").toUpperCase();
  // Not Drafts: what has been sent or received is not a draft, and the Drafts
  // folder is compared with the mailbox's own at every sync.
  if (!search.FOLDERS.has(target) || target === "DRAFTS") {
    throw new AppError("VALIDATION_ERROR", "Choose a folder to move it to.", 422);
  }
  const thread = await repo.getThread(client, actor.user_id, threadId);
  if (!thread) throw new AppError("NOT_FOUND", "This conversation is no longer here.", 404);
  await access.assertCanRead(client, thread.email_connection_id, actor.user_id);

  // The destination row must exist before the messages point at it, or the rail
  // cannot draw a folder that now holds mail — which reads as "the mail is gone".
  await repo.ensureCanonicalFolder(client, thread.email_connection_id, target);
  const moved = await repo.moveThread(client, actor.user_id, threadId, target);
  const count = moved.filter((m) => !m.second_copy).length;
  const dest = (await repo.syncableFolders(client, thread.email_connection_id)).find((f) => f.canonical === target);
  if (dest) {
    // The MOVED rows, which carry the server id and the folder each message is
    // leaving. `thread.messages` carries neither, so no move ever reached the
    // server, and IMAP needs the source folder to find the message at all.
    // The row then records where the server put it, so the next sync does not
    // read the move as a message that vanished.
    propagateToServer(client, { ...thread, messages: moved }, async (adapter, m) => {
      if (!m.external_message_id || m.provider_folder === dest.provider_path) return;
      const res = await adapter.moveMessage(m.external_message_id, dest.provider_path, m.provider_folder);
      if (res && res.moved !== false) {
        await repo.setMessageLocation(client, m.email_message_id, {
          providerPath: dest.provider_path, externalMessageId: res.externalMessageId || null,
        });
      }
    }, "folderMove").catch(() => { /* @silent:teardown the local move stands even if the server refuses */ });
  }
  await emitEvent(client, {
    eventTypeKey: "email.message.moved", moduleKey: MODULE, entityRef: ref(threadId),
    actorUserId: actor.user_id || null, payload: { folder: target, messages: count },
  }).catch(() => { /* @silent:storage */ });
  return { email_thread_id: threadId, folder: target, messages: count };
}

/**
 * Run `fn` against the mail server for each message in a thread.
 *
 * Requires the adapter, which requires credentials, which is why it is separated
 * out and always called without awaiting the caller's success on it.
 *
 * `requires` names the capability the operation needs (§3.5). Asking
 * `capabilities()` rather than probing for the METHOD is the difference between
 * "this mailbox type cannot move messages", which the UI can say, and a call
 * that throws inside a best-effort catch and leaves the user staring at a
 * button that appears to work and does nothing. Adapters are told to keep every
 * key present precisely so this check is meaningful.
 */
async function propagateToServer(client, thread, fn, requires = null) {
  const conn = await mailRepo.getConnection(client, thread.email_connection_id);
  if (!conn || conn.status !== "CONNECTED") return { skipped: "not_connected" };
  const { resolveAdapter } = require("./mail.service");
  const adapter = await resolveAdapter(client, conn);
  const caps = typeof adapter.capabilities === "function" ? adapter.capabilities() : {};
  if (requires && caps[requires] !== true) {
    logger.debug({ requires, provider: conn.provider }, "[mail] server propagation not supported by this mailbox");
    return { skipped: requires };
  }
  for (const m of thread.messages || []) {
    try { await fn(adapter, m); }
    catch (err) { logger.debug({ err, message_id: m.email_message_id }, "[mail] server propagation skipped"); }
  }
  return { propagated: (thread.messages || []).length };
}

/**
 * Bulk actions. One verb over many conversations, applied one at a time so a
 * single bad id reports itself instead of failing the batch — a bulk archive
 * that silently does nothing is worse than one that says which two failed.
 */
async function bulk(client, actor, { ids = [], op, folder = null } = {}) {
  if (!Array.isArray(ids) || !ids.length) throw new AppError("VALIDATION_ERROR", "Choose at least one conversation.", 422);
  if (ids.length > 500) throw new AppError("TOO_MANY", "Up to 500 conversations at a time.", 422);
  const done = [];
  const failed = [];
  // Delete only (audit M8): how many MESSAGES went, and how many were kept
  // because they are sealed into the compliance archive. The confirm promises
  // the kept ones are reported; these are the numbers it reports.
  let deletedMessages = 0;
  let retained = 0;
  let alerts = 0;
  for (const id of ids) {
    try {
      switch (op) {
        case "read": alerts += (await markRead(client, actor, id, true)).alerts; break;
        case "unread": await markRead(client, actor, id, false); break;
        case "star": await star(client, actor, id, true); break;
        case "unstar": await star(client, actor, id, false); break;
        case "move": await move(client, actor, id, folder); break;
        case "delete": {
          const out = await remove(client, actor, id);
          deletedMessages += out.deleted;
          retained += out.retained_archived;
          break;
        }
        default: throw new AppError("VALIDATION_ERROR", `unknown bulk op '${op}'`, 422);
      }
      done.push(id);
    } catch (err) {
      // A conversation whose every message is sealed is kept, not failed: the
      // archive refusing it is the archive working, and it is counted as kept.
      if (op === "delete" && err.code === "ARCHIVED_RETENTION") {
        retained += (err.details && err.details.retained_archived) || 1;
        continue;
      }
      failed.push({ email_thread_id: id, error: err.message });
    }
  }
  if (op === "delete") {
    return { op, succeeded: done.length, deleted_messages: deletedMessages, retained_archived: retained, failed };
  }
  return { op, succeeded: done.length, failed, ...(op === "read" ? { alerts } : {}) };
}

/**
 * Correct a stream classification.
 *
 * Recorded as an explicit user decision rather than a silent field write: the
 * classifier got it wrong, and a later pass must not undo the correction.
 */
async function setStream(client, actor, threadId, stream) {
  const target = String(stream || "").toUpperCase();
  if (target !== "HUMAN" && target !== "SYSTEM") {
    throw new AppError("VALIDATION_ERROR", "Choose Inbox or Notices.", 422);
  }
  const thread = await repo.getThreadById(client, threadId);
  if (!thread) throw new AppError("NOT_FOUND", "This conversation is no longer here.", 404);
  await access.assertCanRead(client, thread.email_connection_id, actor.user_id);
  const row = await repo.updateThread(client, threadId, {
    stream: target,
    stream_reason: `Moved to ${target === "HUMAN" ? "Inbox" : "Notices"} by a person.`,
  });
  await emitEvent(client, {
    eventTypeKey: "email.stream.corrected", moduleKey: MODULE, entityRef: ref(threadId),
    actorUserId: actor.user_id || null, payload: { stream: target, was: thread.stream },
  }).catch(() => { /* @silent:storage */ });
  return row;
}

/**
 * The folder rail, in one round trip: the folders with the caller's unread
 * counts, plus the two stream totals.
 *
 * Returned together rather than as two endpoints because they are drawn as one
 * thing and a rail whose halves arrive separately flickers through a state
 * where the numbers disagree.
 *
 * ── NO MAILBOX NAMED IS NOT "NO MAILBOX" ────────────────────────────────────
 *
 * `listFolders` is mailbox-scoped and fails closed, so a call with no
 * connection id used to answer with an empty rail — and the client, which had
 * no mailbox selected until somebody picked one from a dropdown that only
 * appears for people with two or more, drew "No folders yet — sync the mailbox
 * to discover them" over a mailbox that had synced perfectly well. A person
 * with one mailbox could never get out of that state.
 *
 * So an unqualified call now answers for the caller's default mailbox rather
 * than for nothing, and says which one it picked (`connection_id`) so the
 * caller can show the choice it did not make. Naming a mailbox you cannot open
 * is still an empty rail, not a 403 — that refusal is about not confirming the
 * mailbox exists, and it stands.
 *
 * `drafts` is how many drafts its Drafts row opens on: the caller's own, and the
 * ones the mailbox holds that were written in Outlook or on a phone (owner,
 * 31/12/2026). Counted here because the rail's own folders are the server's
 * folders, and a draft written in Praxis is in none of them.
 */
async function folders(client, actor, connectionId) {
  // P1A-2. The repo now applies `accessible`; this is the named refusal so a
  // caller who picks a mailbox they do not hold gets an empty rail rather
  // than a 403 that confirms the mailbox exists.
  if (connectionId) {
    const role = await access.roleFor(client, connectionId, actor.user_id);
    if (!role) return { folders: [], streams: { HUMAN: 0, SYSTEM: 0 }, drafts: 0, connection_id: null };
  }
  const scope = connectionId || (await repo.defaultConnectionFor(client, actor.user_id)) || null;
  const [list, streams, own, outside] = await Promise.all([
    repo.listFolders(client, scope, actor.user_id),
    repo.streamUnread(client, actor.user_id, scope),
    scope ? outboxRepo.countDrafts(client, actor.user_id, scope) : 0,
    scope ? serverDrafts.count(client, actor, scope) : 0,
  ]);
  return { folders: list, streams, drafts: own + outside, connection_id: scope };
}

/**
 * The unread mail of every mailbox this person may open, in one answer: a number
 * for each address in the rail (MLB-03), and `all`, the number on All Unread
 * (MLB-04). `all` is the sum of the Inbox numbers beside the addresses, so the two
 * always agree: mail from people, in the Inbox. Notices keep their own number.
 */
async function unread(client, actor) {
  const mailboxes = {};
  let all = 0;
  for (const row of await repo.unreadByMailbox(client, actor.user_id)) {
    const box = (mailboxes[row.email_connection_id] ||= { HUMAN: 0, SYSTEM: 0 });
    box[row.stream] += row.unread;
    if (row.stream === "HUMAN") all += row.unread;
  }
  return { all, mailboxes };
}
const timeline = (client, actor, { entity_ref, client_id, limit } = {}) =>
  repo.timelineByEntity(client, entity_ref || `client:${client_id}`, { limit, userId: actor && actor.user_id });

/* ── Deletion (H-1) ────────────────────────────────────────────────────────
 *
 * There was no deletion path anywhere in this module. The bulk verb list ran
 * read/unread/star/unstar/move/label/unlabel, Trash accumulated forever, the
 * provider's Trash was never emptied, and §9.6's promise that "deletion of an
 * archived message is blocked in the service layer" was vacuous — nothing could
 * delete anything, so nothing needed blocking.
 *
 * The shape below makes that promise real rather than removing it:
 *
 *  - A SEALED message is never deleted. `email_archive` covers its body hash and
 *    its attachment hashes, and the chain is a linked list — removing a link
 *    breaks verification for every message after it, which is the one thing the
 *    archive exists to prevent. The database enforces this too (the archive's FK
 *    to `email_message` has no ON DELETE), but relying on a 23503 would surface
 *    as a 500 and tell the user nothing.
 *  - A BLOCKED attempt is ledgered, not silently skipped. "I tried to delete
 *    correspondence that is under retention" is exactly the event a retention
 *    control exists to record, and it is more interesting than the successes.
 *  - Deletion is per-caller-visible. The predicate rides inside the DELETE, not
 *    only on the route gate, so a thread made PRIVATE between the two is
 *    refused by the statement.
 *  - The provider is told, best-effort. A message deleted here and left on the
 *    IMAP server comes back on the next sync, which reads as the product
 *    ignoring the user.
 */

/** Messages this caller may see on the thread, with the sealed ones identified. */
async function deletionPlan(client, actor, threadId) {
  const thread = await repo.headIfVisible(client, actor.user_id, threadId);
  if (!thread) throw new AppError("NOT_FOUND", "This conversation is no longer here.", 404);
  const full = await repo.getThread(client, actor.user_id, threadId);
  const ids = ((full && full.messages) || []).map((m) => m.email_message_id);
  const sealed = ids.length ? await repo.archivedMessageIds(client, ids) : [];
  return { thread, full, ids, sealed };
}

/**
 * Delete one conversation. Returns what was removed and what was retained,
 * because "some of this is under retention and stays" is a fact the user has to
 * be told rather than a detail to hide behind a success toast.
 */
async function remove(client, actor, threadId) {
  const { thread, full, ids, sealed } = await deletionPlan(client, actor, threadId);

  if (sealed.length) {
    await audit(client, {
      actorUserId: actor.user_id || null,
      action: "mail.message.delete_blocked",
      moduleKey: MODULE,
      entityRef: ref(threadId),
      isSensitive: true,
      metadata: { sealed: sealed.length, of: ids.length, reason: "archived_under_retention" },
    }).catch(() => { /* @silent:storage the refusal below is the outcome */ });
  }

  // The second copies a mail program filed go with their email, here and on the
  // server. One that is sealed stays, and no longer names it. All or nothing: no
  // key in the database ties them (16420).
  const { deleted, copies } = await atomically(client, async () => {
    const mails = await repo.deleteThreadMessages(client, actor.user_id, threadId, { skipIds: sealed });
    const goneIds = mails.map((m) => m.email_message_id);
    if (!goneIds.length) return { deleted: mails, copies: [] };
    const seconds = await repo.secondCopiesOf(client, goneIds);
    const removed = seconds.length ? await repo.deleteSecondCopies(client, seconds) : [];
    await repo.untieSecondCopies(client, goneIds);
    return { deleted: mails, copies: removed };
  });

  // Nothing was deletable and something was there: say so, with the reason.
  if (!deleted.length && sealed.length) {
    throw new AppError(
      "ARCHIVED_RETENTION",
      sealed.length === ids.length
        ? "Every message on this conversation is sealed into the compliance archive and cannot be deleted."
        : "The messages on this conversation are sealed into the compliance archive and cannot be deleted.",
      409,
      { retained_archived: sealed.length },
    );
  }

  // Only when the thread is genuinely empty. A thread row removed while sealed
  // messages still hang off it would orphan them from their own conversation —
  // and the archive FK would refuse the cascade anyway, as a 500.
  let threadRemoved = false;
  if (!sealed.length) {
    const gone = await client.query(
      `DELETE FROM email_thread t
        WHERE t.email_thread_id = $1
          AND NOT EXISTS (SELECT 1 FROM email_message m WHERE m.email_thread_id = t.email_thread_id)
        RETURNING t.email_thread_id`,
      [threadId],
    );
    threadRemoved = gone.rows.length > 0;
  }

  await propagateToServer(
    client,
    { ...full, messages: [...deleted, ...copies] },
    (adapter, m) => adapter.deleteMessage(m.external_message_id, m.provider_folder),
    "serverDelete",
  ).catch((err) => {
    logger.debug({ err, thread_id: threadId }, "[mail] provider delete skipped");
    return null;
  });

  await audit(client, {
    actorUserId: actor.user_id || null,
    action: "mail.thread.deleted",
    moduleKey: MODULE,
    entityRef: ref(threadId),
    isSensitive: true,
    before: { subject: thread.subject, messages: ids.length },
    metadata: { deleted: deleted.length, retained_archived: sealed.length, thread_removed: threadRemoved },
  }).catch(() => { /* @silent:storage the delete is the outcome */ });

  await emitEvent(client, {
    eventTypeKey: "email.thread.deleted", moduleKey: MODULE, entityRef: ref(threadId),
    actorUserId: actor.user_id || null,
    payload: { deleted: deleted.length, retained_archived: sealed.length },
  }).catch(() => { /* @silent:storage */ });

  return {
    email_thread_id: threadId,
    deleted: deleted.length,
    retained_archived: sealed.length,
    thread_removed: threadRemoved,
  };
}

/**
 * Empty a folder — the "Empty Trash" the product did not have.
 *
 * Restricted to TRASH and SPAM by name. "Empty INBOX" is not a feature anyone
 * asked for and is the sort of thing that reaches production as a typo'd
 * parameter; an allow-list costs nothing and removes the class.
 */
const EMPTIABLE = new Set(["TRASH", "SPAM"]);

async function emptyFolder(client, actor, folder, connectionId) {
  const target = String(folder || "").toUpperCase();
  if (!EMPTIABLE.has(target)) {
    throw new AppError("VALIDATION_ERROR", "Only Trash and Spam can be emptied.", 422);
  }
  // Audit M1: one mailbox, the one on screen. With no mailbox named this used
  // to empty the folder in every mailbox the caller could open, shared ones
  // included. A mailbox they cannot open is refused, not emptied as nothing.
  if (!connectionId) {
    throw new AppError("VALIDATION_ERROR", "Choose the mailbox to empty.", 422);
  }
  await access.assertCanRead(client, connectionId, actor.user_id);
  const rows = await repo.messagesInFolder(client, actor.user_id, target, connectionId);
  const threadIds = [...new Set(rows.map((r) => r.email_thread_id))];

  // Counted in MESSAGES (`deleted`, `retained_archived`) and in CONVERSATIONS
  // (`threads_deleted`), each named, so the screen can say which it is
  // reporting (audit M8). A conversation whose every message is sealed is
  // refused as a whole by `remove`, which says how many it kept.
  let deleted = 0;
  let threadsDeleted = 0;
  let retained = 0;
  const failed = [];
  for (const id of threadIds) {
    try {
      const out = await remove(client, actor, id);
      deleted += out.deleted;
      retained += out.retained_archived;
      if (out.thread_removed) threadsDeleted += 1;
    } catch (err) {
      // One thread under retention must not abort the other 400. The count of
      // what stayed is reported; the archive's refusal is not a failure of the
      // operation, it is the operation working.
      if (err.code === "ARCHIVED_RETENTION") retained += (err.details && err.details.retained_archived) || 1;
      else failed.push({ email_thread_id: id, error: err.message });
    }
  }

  // The drafts thrown away in Outlook or another program, listed beside the
  // Trash. They leave the screen; the mailbox's own Trash is not touched.
  const oldDrafts = target === "TRASH" ? await serverDrafts.clearOld(client, actor.user_id, connectionId) : 0;

  await audit(client, {
    actorUserId: actor.user_id || null,
    action: "mail.folder.emptied",
    moduleKey: MODULE,
    entityRef: `email_folder:${target}`,
    isSensitive: true,
    metadata: {
      folder: target, connection_id: connectionId, threads: threadIds.length,
      deleted, threads_deleted: threadsDeleted, retained_archived: retained, old_drafts: oldDrafts,
    },
  }).catch(() => { /* @silent:storage */ });

  return {
    folder: target, connection_id: connectionId, threads: threadIds.length,
    deleted, threads_deleted: threadsDeleted, retained_archived: retained, old_drafts: oldDrafts, failed,
  };
}

module.exports = {
  MODULE, queryFrom, list, toAnswer, get, markRead, star, move, bulk, setStream,
  folders, unread, timeline,
  remove, emptyFolder,
  // Exported for the capability gate's test — it is the one place that decides
  // whether an operation reaches the mail server at all (§3.5).
  propagateToServer,
};
