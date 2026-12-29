/**
 * Which conversation a message belongs to: the Outlook rule (MBX-01, owner
 * decision 16 Dec 2026).
 *
 * ── A CONVERSATION IS A REPLY CHAIN WITH ONE SUBJECT ────────────────────────
 *
 * Two messages are one conversation when one answers the other (In-Reply-To,
 * References or Outlook's Thread-Index say so) AND their subjects match once
 * `Re:`/`TR:` and the like are taken off. Outlook and Gmail both work this way:
 * a reply whose subject was changed starts a new conversation.
 *
 * Subject alone never joins anything. Two people who both write "Re: Invoice"
 * are having two conversations. And a reply chain alone is not enough either:
 * for example, a quote request to a new supplier written as a reply inside an
 * old carrier chain, with a new subject and new people, would put the
 * supplier's answer in the carrier's conversation.
 *
 * The link is found by looking at the messages already stored, not by a key
 * computed from the message alone. The old key was References[0], the root of
 * the chain, and Outlook trims a long References list: a long exchange
 * splits in two the day its root falls off. Looking up the parent (In-Reply-To
 * first, then References from the nearest back) survives trimming.
 *
 *   `pickConversation` decides for one arriving message, given the stored
 *   messages that are related to it (thread.repo `conversationCandidates`).
 *   `groupConversations` makes the same decision for a whole mailbox at once,
 *   for the one-time re-sort of the mail stored before the rule (MBX-03).
 *
 * The provider's own conversation id (Microsoft Graph, Gmail) is still trusted
 * first where the adapter has one: both providers already split on a changed
 * subject, and they see mail Praxis never stored.
 *
 * PURE. No I/O. That is what makes every branch cheap to test, and threading is
 * the thing most worth testing exhaustively.
 */
"use strict";

/** RFC 5322 message identifiers are angle-bracketed; servers are inconsistent. */
function normaliseId(id) {
  if (!id) return null;
  const t = String(id).trim();
  if (!t) return null;
  const bare = t.replace(/^</, "").replace(/>$/, "").trim();
  return bare ? `<${bare}>` : null;
}

/** `References` arrives as an array, a space-separated string, or nothing. */
function normaliseReferences(refs) {
  if (!refs) return [];
  const list = Array.isArray(refs) ? refs : String(refs).split(/\s+/);
  const out = [];
  for (const r of list) {
    const n = normaliseId(r);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

/**
 * The thread key for a normalized message.
 *
 * `providerThreadId` is only trusted when the adapter says it has server-side
 * threads — an adapter that returns an id it synthesised itself would make the
 * key depend on our own inference twice over.
 */
function threadKeyFor(message = {}, capabilities = {}) {
  if (capabilities.serverThreads && message.providerThreadId) {
    return `provider:${String(message.providerThreadId).trim()}`;
  }
  const references = normaliseReferences(message.references);
  if (references.length) return references[0];
  const inReplyTo = normaliseId(message.inReplyTo);
  if (inReplyTo) return inReplyTo;
  const own = normaliseId(message.messageIdHeader || message.externalMessageId);
  if (own) return own;
  return String(message.externalMessageId || "").trim() || null;
}

/**
 * `Re:`, `Fwd:`, `RE :`, `TR:`, `Rép:` — stripped for display, never for keying.
 *
 * ── ONE PREFIX PER PASS, NOT `(...)+` — THIS IS A ReDoS FIX ─────────────────
 *
 * The obvious spelling of this is a single pattern with a `+` around the whole
 * prefix group. That version had TWO `\s*` runs inside the repeating group with
 * nothing mandatory between them, so on input like `"re" + " ".repeat(n)` the
 * engine tries every way of splitting the whitespace and the match goes
 * quadratic — measurably: 20ms at 4,000 spaces, 91ms at 8,000, seconds at
 * 100,000. A Subject header is written entirely by whoever sent the message and
 * reaches this on the sync worker with no length cap in front of it, so that is
 * a remote stall, not a curiosity. (Found by CodeQL on PR #225.)
 *
 * The loop form has no nested quantifier at all. Each pass is linear — the
 * leading `\s*` is followed by a mandatory keyword, and the optional `[n]`
 * counter's `\s*` is followed by a mandatory `[` — and a subject cannot carry
 * more prefixes than it has characters, so the cap is belt-and-braces rather
 * than load-bearing.
 */
const REPLY_PREFIX = /^\s*(?:re|ref|réf|aw|sv|vs|fw|fwd|tr|rép|rep|wg|antw|rv|res)(?:\s*\[\d+\])?\s*:/i;
const MAX_PREFIXES = 10;

function baseSubject(s) {
  let out = String(s || "");
  for (let i = 0; i < MAX_PREFIXES; i += 1) {
    const next = out.replace(REPLY_PREFIX, "");
    if (next === out) break;
    out = next;
  }
  return out.trim();
}

/**
 * Everyone who has appeared in a conversation, lowercased and de-duplicated.
 * Used for the thread list's "who is in this" and to match a thread to a party;
 * the mailbox's own address is kept, because a thread where we are the only
 * participant is a real (if lonely) state and hiding it would look like a bug.
 */
function participantsOf(messages = []) {
  const seen = new Set();
  for (const m of messages) {
    for (const a of [m.from, ...(m.to || []), ...(m.cc || [])]) {
      const v = String(a || "").trim().toLowerCase();
      if (v) seen.add(v);
    }
  }
  return [...seen];
}

/**
 * Merge one message into a thread's running summary.
 *
 * Returns the fields to write, rather than mutating: the caller is inside a
 * transaction and needs to decide whether anything actually changed before it
 * spends a write.
 */
function foldIntoThread(thread, message) {
  const receivedAt = message.receivedAt ? new Date(message.receivedAt) : new Date();
  const first = thread && thread.first_message_at ? new Date(thread.first_message_at) : receivedAt;
  const last = thread && thread.last_message_at ? new Date(thread.last_message_at) : receivedAt;
  const existing = (thread && thread.participants) || [];
  const incoming = participantsOf([message]);
  const participants = [...new Set([...existing.map((p) => String(p).toLowerCase()), ...incoming])];
  return {
    // The FIRST subject wins. A thread renamed halfway by someone's client
    // should not rename the conversation everyone else is reading.
    subject: (thread && thread.subject) || baseSubject(message.subject) || null,
    participants,
    has_attachment: Boolean((thread && thread.has_attachment) || (message.attachments || []).length),
    first_message_at: receivedAt < first ? receivedAt : first,
    last_message_at: receivedAt > last ? receivedAt : last,
  };
}

/* ── The subject rule ─────────────────────────────────────────────────────── */

/**
 * A gateway's tag in front of a subject: `[EXTERNAL]`, `[EXT]`, `[SPAM?]`. Short
 * on purpose: a bracket that long is part of what the sender wrote.
 */
const SUBJECT_TAG = /^\s*\[[^\]\n]{1,24}\]\s*/;

/**
 * The subject as the conversation rule compares it: reply and forward prefixes
 * off (`RE: TR: RE :`), gateway tags off, case and spacing ignored. Anything
 * else the person changed is a changed subject.
 */
function subjectKey(s) {
  let out = String(s || "").normalize("NFC");
  for (let i = 0; i < MAX_PREFIXES; i += 1) {
    const next = baseSubject(out.replace(SUBJECT_TAG, ""));
    if (next === out) break;
    out = next;
  }
  return out.replace(/\s+/g, " ").trim().toLowerCase();
}

const sameSubject = (a, b) => subjectKey(a) === subjectKey(b);

/* ── Outlook's Thread-Index ───────────────────────────────────────────────── */

/**
 * Thread-Index is Outlook's conversation id, base64 (MS-OXOMSG 2.2.1.3): a
 * 22-byte header block (the time the conversation started, then a GUID made
 * for it) and a 5-byte child block per reply. The GUID is what Outlook groups
 * on; a changed subject gets a new one.
 */
const INDEX_HEADER = 22;
const INDEX_CHILD = 5;
/** 100-nanosecond intervals between 1601-01-01 (FILETIME) and 1970-01-01. */
const FILETIME_EPOCH = 116444736000000000n;

function parseThreadIndex(value) {
  if (!value) return null;
  let raw;
  try {
    raw = Buffer.from(String(value).replace(/\s+/g, ""), "base64");
  } catch {
    /* @silent:expected a header any sender can write; not one we can read is no index */
    return null;
  }
  if (raw.length < INDEX_HEADER || (raw.length - INDEX_HEADER) % INDEX_CHILD !== 0) return null;
  return {
    value: raw.toString("base64"),
    guid: raw.subarray(6, INDEX_HEADER).toString("hex"),
    replies: (raw.length - INDEX_HEADER) / INDEX_CHILD,
  };
}

const filetime = (date) => BigInt(new Date(date).getTime()) * 10000n + FILETIME_EPOCH;

/** A new conversation's Thread-Index: the start time and a fresh GUID. */
function newThreadIndex(now = new Date(), guid = require("crypto").randomBytes(16)) {
  const head = Buffer.alloc(INDEX_HEADER);
  // The top six bytes of the FILETIME, as shipping Outlook writes them (the
  // first one is 0x01 until 2057, which is the spec's "reserved" byte).
  const ft = filetime(now);
  for (let i = 0; i < 6; i += 1) head[i] = Number((ft >> BigInt(56 - 8 * i)) & 0xffn);
  Buffer.from(guid).copy(head, 6, 0, 16);
  return head.toString("base64");
}

/** A reply's Thread-Index: its parent's, plus a child block for the time since. */
function childThreadIndex(parentValue, now = new Date(), random = require("crypto").randomBytes(1)[0]) {
  const parent = parseThreadIndex(parentValue);
  if (!parent) return null;
  const raw = Buffer.from(parent.value, "base64");
  let started = 0n;
  for (let i = 0; i < 6; i += 1) started = (started << 8n) | BigInt(raw[i]);
  started <<= 16n;
  let delta = filetime(now) - started;
  if (delta < 0n) delta = 0n;
  // Under about 1.7 years the delta is kept at a finer grain (code bit 0).
  const coarse = delta >= (1n << 49n);
  const bits = (coarse ? delta >> 23n : delta >> 18n) & 0x7fffffffn;
  const word = (coarse ? 0x80000000n : 0n) | bits;
  const child = Buffer.alloc(INDEX_CHILD);
  child.writeUInt32BE(Number(word), 0);
  child[4] = random & 0xff;
  return Buffer.concat([raw, child]).toString("base64");
}

/** A header by name from mailparser's Map, a plain object, or nothing. */
function headerValue(headers, name) {
  if (!headers) return null;
  const key = name.toLowerCase();
  let v = null;
  if (typeof headers.get === "function") v = headers.get(key);
  else {
    for (const k of Object.keys(headers)) if (k.toLowerCase() === key) { v = headers[k]; break; }
  }
  if (v === null || v === undefined) return null;
  if (typeof v === "object" && v.value !== undefined) v = v.value;
  const out = String(Array.isArray(v) ? v[0] : v).trim();
  return out || null;
}

/* ── One arriving message ─────────────────────────────────────────────────── */

const ownIdOf = (m) => normaliseId(m.messageIdHeader || m.message_id_header || m.externalMessageId || m.external_message_id);

/**
 * Every id a stored message answers to: its own, and those of the second copies
 * of it that a mail program filed (`alt_message_ids`, copies.js). A reply may
 * name any of them.
 */
const idsOf = (m) => [...new Set([ownIdOf(m), ...(m.alt_message_ids || []).map(normaliseId)].filter(Boolean))];

/** The chain above a message, nearest first: its parent, then References from the end. */
function ancestorIds(m) {
  const out = [];
  const add = (id) => { const n = normaliseId(id); if (n && !out.includes(n)) out.push(n); };
  add(m.inReplyTo !== undefined ? m.inReplyTo : m.in_reply_to);
  const refs = normaliseReferences(m.references !== undefined ? m.references : m.references_header);
  for (let i = refs.length - 1; i >= 0; i -= 1) add(refs[i]);
  const own = ownIdOf(m);
  return own ? out.filter((id) => id !== own) : out;
}

/**
 * Every id worth asking the database about for one message: its own (a reply
 * stored before it) and its chain. Bare and bracketed, because stored rows are
 * not consistent about it.
 */
function lookupIds(m) {
  const ids = [ownIdOf(m), ...ancestorIds(m)].filter(Boolean);
  return [...new Set(ids.flatMap((id) => [id, id.slice(1, -1)]))];
}

/**
 * The conversation an arriving message joins, from the stored messages related
 * to it, or null for a new conversation. Only a candidate with the same subject
 * counts. In order:
 *
 *   1. the nearest stored message it answers (In-Reply-To, then References
 *      from the nearest back);
 *   2. a stored reply to it, for mail that arrived out of order;
 *   3. a stored message that answers the same message, when that message was
 *      never stored here (older than the mailbox, or someone else's);
 *   4. Outlook's Thread-Index, for a client that sent no References at all.
 *
 * `candidates` rows: email_thread_id, message_id_header, external_message_id,
 * alt_message_ids, in_reply_to, references_header, subject, thread_index_guid,
 * received_at.
 */
function pickConversation(m, candidates = [], { threadIndexGuid = null } = {}) {
  const same = candidates.filter((c) => c && c.email_thread_id && sameSubject(c.subject, m.subject));
  if (!same.length) return null;
  const newest = (rows) => rows.slice().sort((a, b) => new Date(b.received_at || 0) - new Date(a.received_at || 0))[0];

  const ancestors = ancestorIds(m);
  for (const id of ancestors) {
    const hit = same.find((c) => idsOf(c).includes(id));
    if (hit) return hit.email_thread_id;
  }

  const own = ownIdOf(m);
  if (own) {
    const replies = same.filter((c) => ancestorIds(c).includes(own));
    if (replies.length) return newest(replies).email_thread_id;
  }

  const stored = new Set(candidates.flatMap(idsOf));
  const unseen = new Set(ancestors.filter((id) => !stored.has(id)));
  if (unseen.size) {
    const siblings = same.filter((c) => ancestorIds(c).some((id) => unseen.has(id)));
    if (siblings.length) return newest(siblings).email_thread_id;
  }

  if (threadIndexGuid) {
    const kin = same.filter((c) => c.thread_index_guid === threadIndexGuid);
    if (kin.length) return newest(kin).email_thread_id;
  }
  return null;
}

/** The key of a conversation the rule starts. Prefixed so it can never meet a pre-rule key. */
function conversationKeyFor(m) {
  const own = ownIdOf(m);
  return own ? `c:${own}` : (String(m.externalMessageId || m.external_message_id || "").trim() ? `c:${String(m.externalMessageId || m.external_message_id).trim()}` : null);
}

/* ── A whole mailbox at once (MBX-03) ─────────────────────────────────────── */

/**
 * The same rule as `pickConversation`, applied to every stored message of one
 * mailbox: returns the conversations as arrays of message ids, each in date
 * order, the arrays ordered by their first message.
 *
 * Two messages are joined when one answers the other with the same subject, or
 * when both answer, with the same subject, a message this mailbox never stored,
 * or carry one Thread-Index GUID with the same subject. A stored message whose
 * subject differs links nothing: that is what keeps a quote request written
 * inside a carrier chain out of the carrier's conversation.
 *
 * Row: email_message_id, message_id_header, external_message_id, alt_message_ids,
 * in_reply_to, references_header, subject, thread_index_guid, received_at.
 */
function groupConversations(rows = []) {
  const parent = new Map();
  const find = (x) => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r);
    let y = x;
    while (parent.get(y) !== r) { const n = parent.get(y); parent.set(y, r); y = n; }
    return r;
  };
  const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(rb, ra); };

  const byId = new Map();
  for (const r of rows) {
    parent.set(r.email_message_id, r.email_message_id);
    for (const id of idsOf(r)) if (!byId.has(id)) byId.set(id, r);
  }
  const buckets = new Map();
  const bucket = (k, r) => { if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(r.email_message_id); };
  for (const r of rows) {
    const key = subjectKey(r.subject);
    for (const id of ancestorIds(r)) {
      const p = byId.get(id);
      if (p) { if (p !== r && subjectKey(p.subject) === key) union(r.email_message_id, p.email_message_id); }
      else bucket(`id\u0000${id}\u0000${key}`, r);
    }
    if (r.thread_index_guid) bucket(`ti\u0000${r.thread_index_guid}\u0000${key}`, r);
  }
  for (const members of buckets.values()) for (let i = 1; i < members.length; i += 1) union(members[0], members[i]);

  const order = (a, b) => (new Date(a.received_at || 0) - new Date(b.received_at || 0))
    || String(a.email_message_id).localeCompare(String(b.email_message_id));
  const groups = new Map();
  for (const r of rows.slice().sort(order)) {
    const root = find(r.email_message_id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(r.email_message_id);
  }
  return [...groups.values()];
}

/**
 * What the re-sort does to a mailbox: which messages move where, and which
 * conversations it starts and empties. Owner decision, 16 Dec 2026:
 *
 *   - A stored conversation stays the home of the group that holds its FIRST
 *     message, with everything people did to it: record link, labels, notes,
 *     assignee, follow-ups, shares.
 *   - Mail split off from it goes to that mail's own home, or to a new
 *     conversation that starts clean.
 *   - Two stored conversations that turn out to be one (the trimmed References
 *     case) become one when at most one of them was worked on: the worked one
 *     is the home, the plain one is emptied into it and goes. Two worked ones
 *     are left side by side, because merging would have to choose between two
 *     record links or two assignees for somebody.
 *   - A message never moves into a conversation seen by different people
 *     (`visibility`); it is left where it is and counted as kept.
 *
 * `threads`: Map of email_thread_id → { worked: boolean, visibility }.
 * Returns { moves: [{ message, from, to }] with `to` a thread id or `new:<n>`,
 *           created: [{ ref: 'new:<n>', source, messages }], emptied: [thread ids],
 *           kept: number, groups: number }.
 */
function planResort(rows = [], threads = new Map()) {
  const byMsg = new Map(rows.map((r) => [r.email_message_id, r]));
  const groups = groupConversations(rows);
  const groupOf = new Map();
  groups.forEach((g, i) => g.forEach((id) => groupOf.set(id, i)));

  // Each stored conversation's first message, and so its home group.
  const firstOf = new Map();
  for (const g of groups) {
    for (const id of g) {
      const t = byMsg.get(id).email_thread_id;
      if (!firstOf.has(t)) firstOf.set(t, id);
    }
  }
  const info = (t) => threads.get(t) || { worked: false, visibility: null };
  // Every conversation, by when it started (its first message's position).
  const position = new Map();
  groups.flat().forEach((id, i) => position.set(id, i));
  const started = (t) => position.get(firstOf.get(t));

  const moves = [];
  const created = [];
  const destination = new Map();
  let kept = 0;
  groups.forEach((g, gi) => {
    const claimants = [...firstOf.entries()].filter(([, id]) => groupOf.get(id) === gi).map(([t]) => t)
      .sort((a, b) => started(a) - started(b));
    const worked = claimants.filter((t) => info(t).worked);
    let home = worked[0] || claimants[0] || null;
    const stays = new Set(worked);
    if (home) stays.add(home);
    let fresh = null;
    for (const id of g) {
      const from = byMsg.get(id).email_thread_id;
      if (from === home || stays.has(from)) continue;
      if (!home) {
        fresh = { ref: `new:${created.length}`, source: from, messages: [] };
        created.push(fresh);
        home = fresh.ref;
        destination.set(home, info(from));
      }
      const dest = destination.get(home) || info(home);
      if (dest.visibility !== info(from).visibility) { kept += 1; continue; }
      if (fresh && home === fresh.ref) fresh.messages.push(id);
      moves.push({ message: id, from, to: home });
    }
  });

  const remaining = new Map();
  for (const r of rows) remaining.set(r.email_thread_id, (remaining.get(r.email_thread_id) || 0) + 1);
  for (const mv of moves) remaining.set(mv.from, remaining.get(mv.from) - 1);
  const emptied = [...remaining.entries()].filter(([, n]) => n === 0).map(([t]) => t);
  return { moves, created, emptied, kept, groups: groups.length };
}

/* ── Mail Praxis sends (MBX-04) ───────────────────────────────────────────── */

/** RFC 5322 §3.6.4: a long References list keeps its first id and its latest ones. */
const MAX_REFERENCES = 20;

/**
 * The threading headers for a message Praxis sends, so the recipient's Outlook
 * or Gmail files it as Praxis does.
 *
 *   - A reply carries In-Reply-To and References, as every client writes them.
 *   - Thread-Topic is the subject without `RE:`; Outlook groups on it.
 *   - Thread-Index continues the parent's when the subject is unchanged and the
 *     parent had one. A reply to mail from a client that writes no
 *     Thread-Index gets none: a fresh one would tell the recipient's Outlook
 *     this is a NEW conversation.
 *   - A new message, or a reply whose subject was changed, gets a fresh
 *     Thread-Index: a new conversation on both sides, as Outlook does it.
 *
 * `parent`: the stored message being answered (message_id_header or
 * external_message_id, alt_message_ids, references_header, subject,
 * thread_index), or null.
 */
function outgoingThreadHeaders({ parent = null, subject = "", now = new Date() } = {}) {
  const topic = baseSubject(subject);
  const out = { threadTopic: topic || null, inReplyTo: null, references: [], threadIndex: null };
  const parentId = parent ? normaliseId(parent.message_id_header || parent.external_message_id) : null;
  if (parentId && /@/.test(parentId)) {
    // The other ids it exists under come too, before its own: the recipient may
    // have it under one of them, and theirs is what their program looks up.
    let refs = normaliseReferences([...(parent.references_header || []), ...(parent.alt_message_ids || []), parentId]);
    if (refs.length > MAX_REFERENCES) refs = [refs[0], ...refs.slice(-(MAX_REFERENCES - 1))];
    out.inReplyTo = parentId;
    out.references = refs;
  }
  const continues = parent && sameSubject(subject, parent.subject);
  out.threadIndex = continues
    ? (parent.thread_index ? childThreadIndex(parent.thread_index, now) : null)
    : newThreadIndex(now);
  return out;
}

module.exports = {
  normaliseId, normaliseReferences, threadKeyFor, baseSubject, participantsOf, foldIntoThread,
  subjectKey, sameSubject, parseThreadIndex, newThreadIndex, childThreadIndex, headerValue,
  idsOf, ancestorIds, lookupIds, pickConversation, conversationKeyFor, groupConversations, planResort,
  outgoingThreadHeaders,
};
