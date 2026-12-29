/**
 * The mail stored before 16420, put right once for each mailbox (MAI-33 to 35;
 * the owner's yes for LIVE, 29 Dec 2026).
 *
 *   drafts   Versions of a draft that the old sync stored as emails leave their
 *            conversations. One the mailbox still holds is on the Drafts list
 *            already; the others go to Old Drafts in the Trash. A conversation
 *            left with nothing, and that nobody did anything with, goes; one
 *            that counted as answered only because of a draft waits again.
 *   copies   The two copies of one sent email become one, and so do the two
 *            conversations they had opened.
 *   trash    Rows in the Trash from nobody, or from the mailbox itself: the
 *            mail server is asked what each is, and the thrown-away drafts
 *            join Old Drafts.
 *
 * It changes Praxis's records only. The mailbox is read, never changed. Nothing
 * is deleted: a row is set aside and says where it was (set-aside.repo.js).
 *
 * Runs at the end of a sync, a batch at a time, and never fails one. Progress
 * and counts are kept on the mailbox (`tidy_pass`), so it stops where it was
 * and carries on, and once `done` a further sync does not come here at all.
 *
 * A mailbox no sync reaches (refused, switched off, no longer used) is put right
 * too, as far as Praxis's own records go. Its Trash waits for the server, unless
 * the mailbox is no longer used: then nobody will ever answer, and only a save
 * of a draft we know is one.
 */
"use strict";

const mailRepo = require("./mail.repo");
const setAside = require("./set-aside.repo");
const secondCopy = require("./second-copy.service");
const serverDrafts = require("./server-draft.service");
const { isUnsentDraft, sameDraft } = require("./unsent");
const { UNKNOWN_SENDER } = require("./sender");
const { atomically } = require("../../../shared/db/tx");
const { logger } = require("../../../config/logger");

const DRAFTS_BATCH = 200;
const COPIES_BATCH = 100;
/** Each one is a question to the mail server. */
const TRASH_BATCH = 20;
/**
 * How many syncs the drafts wait for a Drafts folder read whole. A mailbox with
 * more drafts than one listing holds never gives one; by then every save read
 * so far is on the Drafts list, and one read later returns there by itself.
 */
const WAIT_SYNCS = 10;

const COUNTS = {
  drafts: 0, trashed_drafts: 0, conversations_removed: 0, conversations_kept_empty: 0, unanswered_again: 0,
  copies_joined: 0, conversations_merged: 0, copies_left: 0, trash_left: 0,
};

/** The stored row in the form the sync hands a draft over. */
const asMessage = (r) => ({
  externalMessageId: r.external_message_id || `stored:${r.email_message_id}`,
  messageIdHeader: r.message_id_header, inReplyTo: r.in_reply_to, references: r.references_header,
  headers: r.thread_index ? { "thread-index": r.thread_index } : null,
  subject: r.subject, to: r.to_address, cc: r.cc_address, bcc: r.bcc_address,
  bodyText: r.body_preview, savedAt: r.received_at,
  attachments: (r.filenames || []).map((filename) => ({ filename, disposition: "attachment" })),
});

/** Take these rows out of their conversations as drafts, and count what that changed. */
async function setDraftsAside(client, conn, rows, capabilities, counts) {
  // Out first: a draft must not be found as the email it answers.
  const moved = await setAside.setDraftsAside(client, rows.map((r) => r.email_message_id));
  const known = new Map((await serverDrafts.known(client, conn.email_connection_id)).map((d) => [d.external_message_id, d]));
  for (const r of rows) {
    const live = known.get(r.external_message_id);
    // Still in the Drafts folder: its row is there, with the newer text.
    if (live && live.status === "LIVE") continue;
    await serverDrafts.keepOld(client, conn, asMessage(r), {
      providerPath: r.provider_folder, capabilities, status: "TRASHED", sourceMessageId: r.email_message_id,
    });
  }
  const threads = [...new Set(moved.map((m) => m.set_aside_thread_id))];
  const { removed, kept } = await setAside.tidyThreads(client, threads);
  counts.conversations_removed += removed;
  counts.conversations_kept_empty += kept;
  counts.unanswered_again += await require("../triage/sla.service").deriveResponses(client, threads);
  return moved.length;
}

async function tidyDrafts(client, conn, state, counts, { draftsSeen, capabilities, signedIn }) {
  const whole = draftsSeen && draftsSeen.complete && !draftsSeen.unread;
  // Not signed in: nothing says which are current. One that is comes back to
  // the Drafts list by itself, the first time the folder is read again.
  if (signedIn && !whole && (!draftsSeen || (state.waited || 0) < WAIT_SYNCS)) return { waited: (state.waited || 0) + (draftsSeen ? 1 : 0) };
  const rows = await setAside.storedDrafts(client, conn.email_connection_id, DRAFTS_BATCH);
  if (rows.length) counts.drafts += await atomically(client, () => setDraftsAside(client, conn, rows, capabilities, counts));
  return { done: rows.length < DRAFTS_BATCH };
}

async function tidyCopies(client, conn, state, counts) {
  const rows = await setAside.sentTogether(client, conn.email_connection_id, state.after, COPIES_BATCH);
  const joinedIn = new Set();
  for (const r of rows) {
    // As it is now: an earlier pair of this batch may have taken it.
    let row = await setAside.getCopy(client, r.email_message_id);
    let twin = row && await secondCopy.twinOf(client, row, row.email_message_id);
    while (twin) {
      // Asked about already, from the other side, and left.
      if (twin.email_message_id < row.email_message_id) break;
      const { joined, merged, left, threadId } = await secondCopy.joinStored(client, row, twin);
      if (!joined) {
        counts.copies_left += 1;
        logger.info({ connection: conn.email_connection_id, message_id: row.email_message_id, other: twin.email_message_id, because: left },
          "[mail] two copies of one sent email left as they are");
        break;
      }
      counts.copies_joined += 1;
      if (merged) counts.conversations_merged += 1;
      joinedIn.add(threadId);
      row = await setAside.getCopy(client, r.email_message_id);
      twin = row && await secondCopy.twinOf(client, row, row.email_message_id);
    }
  }
  // When it was answered, with the emails of both conversations.
  if (joinedIn.size) await require("../triage/sla.service").deriveResponses(client, [...joinedIn]);
  return { after: rows.length ? rows[rows.length - 1].email_message_id : state.after || null, done: rows.length < COPIES_BATCH };
}

const isGone = (err) => {
  const s = err && ((err.response && err.response.status) || err.status || err.statusCode);
  return s === 404 || s === 410 || /not found|does ?n[o']t exist/i.test(String(err && err.message));
};

/**
 * Is this stored row a draft somebody threw away? The server's word. When it no
 * longer has it, only a save of a draft we know, and only one from nobody: the
 * email sent from a draft shares that draft's Thread-Index.
 */
async function wasDraft(adapter, row, knownDrafts) {
  let m = null;
  try {
    m = adapter && row.external_message_id ? await adapter.getMessage(row.external_message_id, { folderPath: row.provider_folder || null }) : null;
  } catch (err) {
    if (!isGone(err)) throw err;
  }
  if (m) return isUnsentDraft(m, row.folder);
  return row.from_address === UNKNOWN_SENDER && knownDrafts.some((d) => sameDraft(d, row));
}

async function tidyTrash(client, conn, adapter, state, counts, { capabilities }) {
  const rows = await setAside.maybeThrownAway(client, conn.email_connection_id, state.after, TRASH_BATCH);
  const knownDrafts = rows.length ? await serverDrafts.known(client, conn.email_connection_id) : [];
  let after = state.after || null;
  for (const row of rows) {
    if (await wasDraft(adapter, row, knownDrafts)) {
      counts.trashed_drafts += await atomically(client, () => setDraftsAside(client, conn, [row], capabilities, counts));
    } else counts.trash_left += 1;
    after = row.email_message_id;
    state.after = after;
  }
  return { after, done: rows.length < TRASH_BATCH };
}

/**
 * One batch of what is still to do. `adapter` is null for a mailbox no sync
 * reaches. `draftsSeen` is what this sync's reading of the Drafts folder
 * found, or null when it could not be read: then the drafts wait, because which
 * of them are current is not known.
 */
async function run(client, conn, adapter, { draftsSeen = null, capabilities = {} } = {}) {
  const saved = conn.tidy_pass || {};
  if (saved.done) return null;
  const counts = { ...COUNTS, ...(saved.counts || {}) };
  const steps = { drafts: {}, copies: {}, trash: {}, ...(saved.steps || {}) };
  const write = (record) => mailRepo.updateConnection(client, conn.email_connection_id, { tidy_pass: record });

  if (!steps.drafts.done) steps.drafts = await tidyDrafts(client, conn, steps.drafts, counts, { draftsSeen, capabilities, signedIn: Boolean(adapter) });
  if (!steps.copies.done) steps.copies = await tidyCopies(client, conn, steps.copies, counts);
  // After the drafts: a thrown-away save is recognised by the draft it belongs to.
  if ((adapter || conn.status === "ARCHIVED") && steps.drafts.done && !steps.trash.done) {
    try {
      steps.trash = await tidyTrash(client, conn, adapter, steps.trash, counts, { capabilities });
    } catch (err) {
      logger.warn({ err, connection: conn.email_connection_id }, "[mail] the mail server did not answer about the Trash; it is asked again at the next sync");
    }
  }

  const done = Boolean(steps.drafts.done && steps.copies.done && steps.trash.done);
  const record = done ? { done: true, at: new Date().toISOString(), counts } : { steps, counts };
  await write(record);
  if (done) logger.info({ connection: conn.email_connection_id, ...counts }, "[mail] stored drafts and second copies put right");
  return record;
}

module.exports = { run, COUNTS, WAIT_SYNCS };
