/**
 * One sent email is stored, shown and counted once (MAI-35, owner decision of
 * 29 Dec 2026), although the mailbox holds it twice.
 *
 * `copies.js` decides whether two rows are one email and which of them the
 * client got. This file does it: as an email arrives (`meet`), and once over
 * the mail stored before 16420 (`joinStored`, called by tidy.service).
 *
 * The second copy keeps a row of its own, set aside in no conversation. So the
 * next read of the folder finds its id and does not store it again, a move or a
 * delete in Praxis reaches both copies on the server, and joining two by
 * mistake could be taken back.
 */
"use strict";

const copies = require("./copies");
const repo = require("./set-aside.repo");
const threadRepo = require("./thread.repo");
const threading = require("./threading");
const { atomically } = require("../../../shared/db/tx");

/** The words of an HTML body, for a row that carries one to be compared. */
function withHtmlText(row) {
  if (!row.body_html) return row;
  const { stripTags, stripStyleBlocks } = require("./outbox.service");
  return { ...row, html_text: stripTags(stripStyleBlocks(row.body_html)).replace(/&#?[a-z0-9]{1,8};/gi, " ") };
}

/** The stored email this row is the same send as, or null. */
async function twinOf(client, row, exceptId = null) {
  if (!row.received_at || !row.message_id_header) return null;
  const others = await repo.sentInThatSecond(client, row.email_connection_id, row.received_at, exceptId);
  if (!others || !others.length) return null;
  const mine = withHtmlText(row);
  return others.find((o) => copies.sameSend(withHtmlText(o), mine).same) || null;
}

async function whichWasDelivered(client, a, b) {
  const ids = [a, b].map((m) => threading.normaliseId(m.message_id_header));
  return copies.delivered(a, b, await repo.evidence(client, a.email_connection_id, ids));
}

/**
 * An email arriving in Sent. Null when it is not a copy of one stored already;
 * `{ second: twin }` when it is, and the stored one is the one that was
 * delivered; `{ first: twin }` when the arriving one was.
 */
async function meet(client, row) {
  const twin = await twinOf(client, row);
  if (!twin) return null;
  const { copy } = await whichWasDelivered(client, twin, row);
  return copy === "a" ? { second: twin } : { first: twin };
}

/** Store the arriving second copy beside its email: in no conversation, and its id remembered by the email. */
const keepSecond = (client, twin, fields) => atomically(client, async () => {
  await threadRepo.insertMessage(client, { ...fields, duplicate_of: twin.email_message_id });
  await repo.rememberIds(client, twin.email_message_id, [fields.message_id_header]);
});

/**
 * May these two conversations become one? Null when they may, or what stands in
 * the way: each was worked on, and they disagree about something only a person
 * can settle. Then both stay as they are.
 */
function standsInTheWay(a, b) {
  const differ = (key) => a[key] && b[key] && a[key] !== b[key];
  if (a.visibility !== b.visibility) return "visibility";
  if (differ("entity_ref") || differ("converted_entity_ref")) return "record";
  if (differ("assigned_user_id")) return "assignee";
  if (!a.plain && !b.plain && a.work_status !== b.work_status) return "status";
  return null;
}

/**
 * Two stored rows that are one email. Their conversations become one first when
 * they are in two: the one somebody worked on stays, else the one holding the
 * copy that stays. Returns `{ joined, merged, left, threadId }`: `left` names why
 * not, and `threadId` the conversation the email is in now.
 */
function joinStored(client, a, b) {
  return atomically(client, async () => {
    const { copy } = await whichWasDelivered(client, a, b);
    const [keep, drop] = copy === "a" ? [a, b] : [b, a];
    let merged = false;
    if (keep.email_thread_id !== drop.email_thread_id) {
      const facts = await repo.mergeFacts(client, a.email_connection_id, [keep.email_thread_id, drop.email_thread_id]);
      const home = facts.find((f) => f.email_thread_id === keep.email_thread_id);
      const other = facts.find((f) => f.email_thread_id === drop.email_thread_id);
      const left = home && other ? standsInTheWay(home, other) : "gone";
      if (left) return { joined: false, merged: false, left };
      const stays = home.plain && !other.plain ? other : home;
      await repo.mergeThreads(client, a.email_connection_id, stays.email_thread_id, (stays === home ? other : home).email_thread_id);
      merged = true;
    }
    const done = await repo.joinCopies(client, keep.email_message_id, drop.email_message_id);
    if (done) await threadRepo.recomputeThreads(client, [done.threadId]);
    return { joined: Boolean(done), merged, left: null, threadId: done ? done.threadId : null };
  });
}

module.exports = { twinOf, meet, keepSecond, joinStored, standsInTheWay };
