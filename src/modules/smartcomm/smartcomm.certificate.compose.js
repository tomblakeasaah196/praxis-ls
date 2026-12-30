/**
 * From checked rows to what a certified conversation prints (pure).
 *
 * The one shape the template draws (templates/conversation-certificate.js),
 * whether the conversation is between staff or with a client: the people, and
 * one list of items in the order they happened. Every message in the period is
 * in it, numbered, so a page can be cited ("message 14") and a gap would show.
 *
 * NOTHING IS LEFT OUT QUIETLY. A deleted message keeps its place and its number
 * and says when it was deleted; its words are in the locked history, not here
 * (owner decision, 24/12/2026). What cannot be printed (a video, a voice note
 * nobody could transcribe) is named with its fingerprint.
 */
"use strict";

const ms = (d) => (d ? new Date(d).getTime() : NaN);
const clean = (s) => String(s ?? "").trim();
const lower = (s) => clean(s).toLowerCase();

const EXCERPT = 120;
const excerpt = (body) => {
  const text = clean(body).replace(/\s+/g, " ");
  return text.length > EXCERPT ? `${text.slice(0, EXCERPT - 1)}…` : text;
};

/** The people of one conversation, each found by a key ("u:<id>", "p:<id or email>", "auditor", "system"). */
function roster() {
  const list = [];
  const index = new Map();
  return {
    list,
    add(key, person) {
      if (index.has(key)) return index.get(key);
      index.set(key, list.length);
      list.push({ key, name: null, role: null, email: null, side: "STAFF", wrote: 0, gone: false, ...person });
      return list.length - 1;
    },
  };
}

const PHOTO = /^image\//;
/** What an attachment is, for the page: a photo is shown, a voice note is written out, the rest is named. */
function fileKind(f) {
  if (f.attachment_kind === "ERP") return "RECORD";
  if (f.attachment_kind === "CALL") return "CALL_SUMMARY";
  if (f.attachment_kind === "TASK") return "TASK";
  if (f.is_voice_note) return "VOICE";
  if (PHOTO.test(clean(f.facts.mime)) || f.media_kind === "IMAGE") return "PHOTO";
  if (f.media_kind === "VIDEO") return "VIDEO";
  return "FILE";
}

function fileEntry(f, n, recorded) {
  const facts = f.facts || {};
  const kind = fileKind(f);
  return {
    n, kind,
    id: facts.attachment_id || null,
    name: clean(facts.name) || clean(f.media_name) || clean(f.vault_name) || null,
    mime: facts.mime || null,
    bytes: Number(facts.bytes) || null,
    // The fingerprint taken when the file was sent, from the locked history.
    sha256: (recorded && recorded.sha256) || null,
    duration_ms: Number(f.duration_ms) || null,
    transcript: clean(f.transcript) || null,
    transcript_status: f.transcript_status || null,
    media_id: f.media_id || null,
    record: facts.record || null,
    label: clean(facts.label) || null,
    storage_path: f.storage_path || null,
    state: null, // set once the bytes have been read: OK, NOW, CHANGED, UNREADABLE
    image: null,
  };
}

const HAS_BYTES = new Set(["PHOTO", "VOICE", "VIDEO", "FILE"]);

/** `list` sorted by `at`, and the first entry at or after a moment. */
function firstAtOrAfter(list, at) {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < at) lo = mid + 1;
    else hi = mid;
  }
  return lo < list.length ? list[lo] : null;
}

/** Who a staff message reached, and when, from the read and delivery moments recorded. */
function receiptsFor(marks, members) {
  const reads = new Map();
  const reached = new Map();
  const push = (map, id, at) => (map.has(id) ? map.get(id).push(at) : map.set(id, [at]));
  for (const m of marks) {
    push(reached, m.user_id, ms(m.at));
    if (m.kind === "READ") push(reads, m.user_id, ms(m.at));
  }
  return (message) => {
    const at = ms(message.created_at);
    const out = { to: 0, read: [], delivered: [], waiting: [] };
    for (const m of members) {
      if (m.user_id === message.sender_user_id || ms(m.joined_at) > at) continue;
      out.to += 1;
      const who = m.index;
      if (ms(m.last_read_at) >= at) out.read.push({ who, at: firstAtOrAfter(reads.get(m.user_id) || [], at) });
      else if (ms(m.last_delivered_at) >= at) out.delivered.push({ who, at: firstAtOrAfter(reached.get(m.user_id) || [], at) });
      else out.waiting.push({ who });
    }
    const byTime = (a, b) => (a.at || Infinity) - (b.at || Infinity);
    out.read.sort(byTime);
    out.delivered.sort(byTime);
    return out;
  };
}

/** The items in the order they happened; on a tie, the message before the line about it. */
function inOrder(items) {
  const rank = { message: 0, call: 1, event: 2 };
  return items
    .map((x, i) => ({ x, i }))
    .sort((a, b) => ms(a.x.at) - ms(b.x.at) || rank[a.x.type] - rank[b.x.type] || a.i - b.i)
    .map(({ x }) => x);
}

function countsOf(items, files) {
  const messages = items.filter((x) => x.type === "message");
  const of = (kind) => files.filter((f) => f.kind === kind).length;
  return {
    messages: messages.length,
    photos: of("PHOTO"), voice: of("VOICE"), videos: of("VIDEO"), files: of("FILE"),
    records: of("RECORD") + of("CALL_SUMMARY") + of("TASK"),
    calls: items.filter((x) => x.type === "call").length,
    edited: messages.filter((m) => m.edits.length && !m.deleted_at).length,
    deleted: messages.filter((m) => m.deleted_at).length,
    older: messages.filter((m) => m.older).length,
    auto: messages.filter((m) => m.auto).length,
  };
}

/** What every message has, whichever conversation it is in. */
function messageItem(m, n, state, who) {
  return {
    type: "message", n, id: m.message_id, at: m.created_at, who,
    body: state.deleted_at ? null : m.body || "",
    edits: state.deleted_at ? [] : state.edits,
    deleted_at: state.deleted_at,
    older: state.baseline,
    // Written by the app in this person's name (15780). Nobody typed it, and a
    // page used as evidence has to say so.
    auto: Boolean(!state.deleted_at && m.facts && m.facts.auto),
    reply: null, files: [], carried: 0, reactions: [], ack: null, receipts: null, emailed: [], team_read_at: null,
    location: null, stage: null, quotation: null,
  };
}

/** Hang each file on its message. A deleted message says how many it carried and names none. */
function attach(items, files, states) {
  const byId = new Map(items.filter((x) => x.type === "message").map((x) => [x.id, x]));
  const kept = [];
  for (const f of files) {
    const item = byId.get(f.message_id);
    if (!item) continue;
    if (item.deleted_at) {
      item.carried += 1;
      continue;
    }
    const state = states.get(f.message_id);
    const entry = fileEntry(f, item.n, f.recorded || (state && state.files.get(f.facts.attachment_id)));
    item.files.push(entry);
    kept.push(entry);
  }
  return kept;
}

/* ── between staff ───────────────────────────────────────────────────────── */

function composeChat({ messages, files, states, quoted = [], group, members, staff, reactions, marks, calls, events }) {
  const people = roster();
  const known = new Map(staff.map((p) => [p.user_id, p]));
  const inIt = new Map(members.map((m) => [m.user_id, m]));
  const user = (id, more = {}) => {
    const p = known.get(id) || {};
    return people.add(`u:${id}`, { user_id: id, name: clean(p.full_name) || null, email: p.email || null, role: p.job_title || null, gone: !inIt.has(id), ...more });
  };
  /** On a group call and not in the conversation: called into it from outside,
   *  or gone since. Only the first is known, so only that is said. */
  const onCall = (id) => user(id, inIt.has(id) ? {} : { gone: false, called: true });
  const auditor = () => people.add("auditor", { name: clean(group.auditor_name) || null, side: "AUDITOR" });
  const system = () => people.add("system", { side: "SYSTEM" });
  const author = (m) => (m.sender_user_id ? user(m.sender_user_id) : m.sender_portal_access_id ? auditor() : system());

  const last = messages[messages.length - 1];
  const present = members.filter((m) => ms(m.joined_at) <= ms(last.created_at));
  const nOf = new Map(messages.map((m, i) => [m.message_id, i + 1]));
  const byId = new Map([...quoted, ...messages].map((m) => [m.message_id, m]));

  const items = messages.map((m, i) => {
    const who = author(m);
    people.list[who].wrote += 1;
    return messageItem(m, i + 1, states.get(m.message_id), who);
  });
  for (const m of present) user(m.user_id);
  if (group.auditor_name) auditor();
  const receipts = receiptsFor(marks, present.map((m) => ({ ...m, index: user(m.user_id) })));

  const reactionsOf = new Map();
  for (const r of reactions) {
    const list = reactionsOf.get(r.message_id) || [];
    list.push({ emoji: r.emoji, who: (r.users || []).map(user) });
    reactionsOf.set(r.message_id, list);
  }
  messages.forEach((m, i) => {
    const item = items[i];
    if (item.deleted_at) return;
    item.reactions = reactionsOf.get(m.message_id) || [];
    item.receipts = receipts(m);
    if (m.acknowledged_at) item.ack = { at: m.acknowledged_at, who: m.acknowledged_by ? user(m.acknowledged_by) : null };
    const to = m.reply_to_message_id && byId.get(m.reply_to_message_id);
    if (to) {
      const n = nOf.get(to.message_id) || null;
      item.reply = {
        n, who: author(to), at: to.created_at, deleted: Boolean(to.deleted_at),
        // Only words this certificate covers are quoted in it.
        excerpt: n && !to.deleted_at ? excerpt(to.body) || null : null,
      };
    }
  });

  const kept = attach(items, files, states);
  for (const c of calls) {
    items.push({
      type: "call", id: c.call_id, at: c.started_at, caller: user(c.caller_id),
      // Two people, or everybody who came into a group call.
      ...(c.people ? { on: c.people.filter((p) => p.joined_at).map((p) => onCall(p.user_id)) } : { callee: user(c.callee_id) }),
      status: c.status, connected_at: c.connected_at, ended_at: c.ended_at, seconds: c.duration_seconds,
    });
  }
  for (const e of events) {
    items.push({
      type: "event", id: e.event_id, at: e.created_at, kind: e.kind, detail: e.detail || null,
      actor: e.actor_user_id ? user(e.actor_user_id) : null, subject: e.subject_user_id ? user(e.subject_user_id) : null,
    });
  }

  const direct = group.kind === "DIRECT";
  const names = people.list.filter((p) => p.side !== "SYSTEM").map((p) => p.name || p.email).filter(Boolean);
  return finish({
    items: inOrder(items), files: kept, people: people.list,
    conversation: {
      kind: group.auditor_name ? "AUDITOR" : direct ? "DIRECT" : "GROUP",
      name: direct || group.auditor_name ? names.join(", ") : clean(group.name) || names.join(", "),
      ref: group.dossier_ref || null,
    },
  });
}

/* ── with a client ───────────────────────────────────────────────────────── */

const REF = /^(quotation|proposal):([0-9a-f-]{36})$/i;

function composeClient({ messages, files, states, client, dossierId, staff, portal, stages, quotations, cursors, delivery, language }) {
  const people = roster();
  const staffById = new Map(staff.map((p) => [p.user_id, p]));
  const portalById = new Map(portal.map((p) => [p.portal_user_id, p]));
  const portalByEmail = new Map(portal.map((p) => [lower(p.email), p]));
  const portalPerson = (id, email) => {
    const p = (id && portalById.get(id)) || portalByEmail.get(lower(email)) || null;
    const mail = (p && p.email) || clean(email) || null;
    return people.add(`p:${(p && p.portal_user_id) || lower(mail)}`, {
      side: "CLIENT", name: (p && clean(p.full_name)) || null, email: mail, role: client.name || null,
    });
  };
  const staffPerson = (id) => {
    if (!id) return people.add("team", { side: "TEAM" });
    const p = staffById.get(id) || {};
    return people.add(`u:${id}`, { user_id: id, name: clean(p.full_name) || null, email: p.email || null, role: p.job_title || null });
  };

  const stageOf = new Map(stages.map((s) => [s.id, (language === "en" && s.label_en) || s.label || null]));
  const quoteOf = new Map(quotations.map((q) => [String(q.id).toLowerCase(), q.doc_number || null]));

  const items = messages.map((m, i) => {
    const who = m.direction === "CLIENT" ? portalPerson(m.portal_user_id, m.author_email) : staffPerson(m.author_user_id);
    people.list[who].wrote += 1;
    const item = messageItem(m, i + 1, states.get(m.message_id), who);
    if (m.location_lat !== null && m.location_lat !== undefined) {
      item.location = { lat: Number(m.location_lat), lng: Number(m.location_lng), label: clean(m.location_label) || null };
    }
    item.stage = m.milestone_instance_id ? stageOf.get(m.milestone_instance_id) || null : null;
    const ref = REF.exec(String(m.ref_entity || ""));
    item.quotation = ref ? { number: quoteOf.get(ref[2].toLowerCase()) || null } : null;
    if (m.direction === "CLIENT") item.team_read_at = m.staff_read_at || null;
    else {
      const at = ms(m.created_at);
      const read = cursors
        .filter((c) => ms(c.last_read_at) >= at)
        // A cursor only says how far they have read, not when they got here.
        .map((c) => ({ who: portalPerson(c.portal_user_id, null), by: c.last_read_at }));
      item.receipts = { to: null, read, delivered: [], waiting: [] };
      item.emailed = (delivery[m.message_id] || [])
        .filter((d) => d.state === "EMAILED")
        .map((d) => ({ who: portalPerson(null, d.email), at: d.at }));
    }
    return item;
  });
  const kept = attach(items, files, states);
  return finish({
    items, files: kept, people: people.list,
    conversation: {
      kind: dossierId ? "CLIENT_SHIPMENT" : "CLIENT_GENERAL",
      name: client.name || "",
      ref: client.dossier_ref || null,
    },
  });
}

function finish(d) {
  return { ...d, counts: countsOf(d.items, d.files), files: d.files.filter((f) => HAS_BYTES.has(f.kind)) };
}

/**
 * The names the public page may show, and which side each is on. Never an
 * email. Of a client's people, those who wrote: a colleague who only read is
 * not somebody the conversation was with.
 */
function publicPeople(people) {
  return people
    .filter((p) => p.side !== "SYSTEM" && (p.side !== "CLIENT" || p.wrote > 0))
    .map((p) => ({ name: p.name || null, side: p.side === "TEAM" ? "STAFF" : p.side }));
}

/** The name a certificate files its conversation under, in the Vault and on the public page. */
function conversationTitle(c) {
  return [c.name, c.ref].filter(Boolean).join(" · ") || "Conversation";
}

module.exports = { composeChat, composeClient, publicPeople, conversationTitle, excerpt, HAS_BYTES };
