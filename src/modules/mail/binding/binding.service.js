/**
 * What a conversation is about: the link between a mail thread and a record.
 *
 * A message that is CERTAINLY about one client, lead or file links its
 * conversation by itself (`extract.certain`; LED-02, the owner's decision of
 * 23/12/2026, which replaced "suggest only", Q18). Anything less certain is a
 * suggestion a person accepts. Three things are never undone by the app: a link
 * somebody made, a link somebody removed, and a suggestion somebody refused.
 */
"use strict";

const extract = require("./binding.extract");
const world = require("./binding.world");
const { AppError } = require("../../../utils/errors");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { getSetting } = require("../../../shared/config/settings");

/** The records a conversation can be named after: `LABEL_COLUMN` in mail-context.service. */
const LINKABLE = /^(client|supplier|dossier|lead):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Read one message, as it arrives or as it is sent, for the record it is about.
 *
 * `toAddresses` is read when we wrote it: the other side of a sent message is
 * who it went to.
 */
async function suggestOnIngest(client, {
  threadId, messageId, fromAddress, toAddresses = [], direction = "IN", subject, bodyText, filenames,
}) {
  const known = await world.lookup(client, {
    subject, bodyText, filenames, addresses: direction === "OUT" ? toAddresses : [fromAddress],
  });
  const { rows } = await client.query("SELECT entity_ref FROM email_thread WHERE email_thread_id = $1", [threadId]);
  const linked = rows[0] && rows[0].entity_ref;
  if (linked) known.existingBinding = { entity_ref: linked };

  const suggestions = extract.extract(
    { subject, body_text: bodyText, from_address: fromAddress, addresses: known.people, filenames },
    known,
  );
  await keepSuggestions(client, threadId, suggestions.map((s) => ({ ...s, messageId })));
  if (linked || !known.people.length) return suggestions;

  const setting = (await getSetting(client, "mail", "binding", {})) || {};
  if (setting.auto_link !== false) await linkCertain(client, threadId, extract.certain(suggestions));
  return suggestions;
}

async function keepSuggestions(client, threadId, suggestions) {
  for (const s of suggestions) {
    await client.query(
      `INSERT INTO email_binding_suggestion (
         email_thread_id, email_message_id, entity_ref, entity_label, signal, matched_text, confidence
       ) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (email_thread_id, entity_ref, signal) DO NOTHING`,
      [threadId, s.messageId || null, s.entity_ref, s.entity_label, s.signal, s.matched_text, s.confidence],
    );
  }
}

/**
 * Link what is certain, and leave a trace that says the app did it: the
 * suggestion is ACCEPTED with nobody in `decided_by`. A person's own Unlink or
 * refusal (REJECTED) stands, however many messages follow.
 */
async function linkCertain(client, threadId, sure) {
  if (!sure || !LINKABLE.test(sure.entity_ref)) return null;
  const { rows } = await client.query(
    `UPDATE email_thread SET entity_ref = $2, updated_at = now()
      WHERE email_thread_id = $1 AND entity_ref IS NULL
        AND NOT EXISTS (SELECT 1 FROM email_binding_suggestion s
                         WHERE s.email_thread_id = $1 AND s.entity_ref = $2 AND s.status = 'REJECTED')
      RETURNING email_thread_id, entity_ref`,
    [threadId, sure.entity_ref],
  );
  if (!rows[0]) return null;
  await client.query(
    `UPDATE email_binding_suggestion
        SET status = CASE WHEN entity_ref = $2 THEN 'ACCEPTED' ELSE 'SUPERSEDED' END, decided_at = now()
      WHERE email_thread_id = $1 AND status = 'SUGGESTED'`,
    [threadId, sure.entity_ref],
  );
  await recordBound(client, { threadId, entityRef: sure.entity_ref, signal: sure.signal });
  return rows[0];
}

/**
 * What an existing conversation is about, read from its messages by the same
 * rule as a new one (LED-04: mail that arrived before the rule did).
 *
 * Every message is asked, and they must agree: a conversation that quotes one
 * client's number in May and another's in July is a question for a person.
 * With `apply`, a certain answer is linked and an open one becomes suggestions;
 * without it nothing is written, so a person can be shown the count first.
 *
 * @returns {Promise<{ ref: string|null, asks: boolean }>}
 */
async function readPast(client, { threadId, own = null, apply = false }) {
  const { rows: messages } = await client.query(
    `SELECT m.email_message_id, m.direction, m.from_address, m.to_address::text[] AS to_address, m.cc_address::text[] AS cc_address,
            m.subject, left(m.body_text, 4096) AS body_text,
            ARRAY(SELECT a.filename FROM email_attachment a WHERE a.email_message_id = m.email_message_id AND a.filename IS NOT NULL) AS filenames
       FROM email_message m
      WHERE m.email_thread_id = $1 AND m.folder NOT IN ('TRASH', 'SPAM', 'DRAFTS')
      ORDER BY m.received_at DESC LIMIT 50`,
    [threadId],
  );
  const answers = new Map();
  const open = [];
  for (const m of messages) {
    const known = await world.lookup(client, {
      own, subject: m.subject, bodyText: m.body_text, filenames: m.filenames,
      addresses: m.direction === "OUT" ? [...(m.to_address || []), ...(m.cc_address || [])] : [m.from_address],
    });
    if (!known.people.length) continue;
    const suggestions = extract.extract(
      { subject: m.subject, body_text: m.body_text, addresses: known.people, filenames: m.filenames }, known,
    );
    const sure = extract.certain(suggestions);
    if (sure && LINKABLE.test(sure.entity_ref)) answers.set(sure.entity_ref, sure);
    open.push(...suggestions.map((s) => ({ ...s, messageId: m.email_message_id })));
  }
  // A file and its own client agree: the conversation is about the file.
  for (const a of [...answers.values()]) if (a.party_ref) answers.delete(a.party_ref);

  const only = answers.size === 1 ? [...answers.values()][0] : null;
  const asks = !only && open.some((s) => s.confidence >= 0.85);
  if (apply && (only || asks)) {
    await keepSuggestions(client, threadId, open);
    if (only) await linkCertain(client, threadId, only);
  }
  return { ref: only ? only.entity_ref : null, asks };
}

const list = (client, threadId) =>
  client.query(
    `SELECT * FROM email_binding_suggestion WHERE email_thread_id = $1 ORDER BY confidence DESC, created_at`,
    [threadId],
  ).then((r) => r.rows);

async function accept(client, { threadId, suggestionId, entityRef, actor = {} }) {
  let row = null;
  if (suggestionId) {
    const { rows } = await client.query(
      `UPDATE email_binding_suggestion SET status='ACCEPTED', decided_by=$2, decided_at=now()
        WHERE email_binding_suggestion_id = $1 AND email_thread_id = $3
        RETURNING *`,
      [suggestionId, actor.user_id || null, threadId],
    );
    row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "suggestion not found", 404);
    entityRef = row.entity_ref;
  }
  await client.query(
    `UPDATE email_thread SET entity_ref = $2, updated_at = now() WHERE email_thread_id = $1`,
    [threadId, entityRef],
  );
  await client.query(
    `UPDATE email_binding_suggestion SET status='SUPERSEDED'
      WHERE email_thread_id = $1 AND status='SUGGESTED' AND entity_ref <> $2`,
    [threadId, entityRef],
  );
  await recordBound(client, { threadId, entityRef, actor, signal: row && row.signal });
  return { email_thread_id: threadId, entity_ref: entityRef };
}

async function recordBound(client, { threadId, entityRef, actor = {}, signal = null }) {
  await emitEvent(client, {
    eventTypeKey: "email.thread.bound", moduleKey: "MOD-72",
    entityRef: `email_thread:${threadId}`, actorUserId: actor.user_id || null,
    payload: { bound: entityRef, signal },
  }).catch(() => { /* @silent:storage the bound row is the outcome */ });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "email.thread.bound",
    moduleKey: "MOD-72", entityRef: `email_thread:${threadId}`,
    after: { entity_ref: entityRef },
  }).catch(() => { /* @silent:storage the bound row is the outcome */ });
}

/**
 * Link a conversation to the record its message was written from (LED-01).
 *
 * The composer opened from a lead knows the lead. Writing from there is the
 * person's own act, like picking the record in the inbox, so it is recorded the
 * same way. It only fills an empty link: a conversation somebody has already
 * filed under another record stays there.
 *
 * Only the kinds the inbox can name are linked. The composer also opens from a
 * payslip or a company profile, and a conversation filed under one of those
 * would show an id where a name belongs.
 */
async function linkWritten(client, { threadId, entityRef, actor = {} }) {
  if (!threadId || !LINKABLE.test(String(entityRef || ""))) return null;
  const { rows } = await client.query(
    `UPDATE email_thread SET entity_ref = $2, updated_at = now()
      WHERE email_thread_id = $1 AND entity_ref IS NULL
      RETURNING email_thread_id, entity_ref`,
    [threadId, entityRef],
  );
  if (!rows[0]) return null;
  await client.query(
    `UPDATE email_binding_suggestion SET status='SUPERSEDED'
      WHERE email_thread_id = $1 AND status='SUGGESTED' AND entity_ref <> $2`,
    [threadId, entityRef],
  );
  await recordBound(client, { threadId, entityRef, actor, signal: "WRITTEN_FROM" });
  return rows[0];
}

async function reject(client, { threadId, suggestionId, actor = {} }) {
  const { rows } = await client.query(
    `UPDATE email_binding_suggestion SET status='REJECTED', decided_by=$2, decided_at=now()
      WHERE email_binding_suggestion_id = $1 AND email_thread_id = $3
      RETURNING *`,
    [suggestionId, actor.user_id || null, threadId],
  );
  if (!rows[0]) throw new AppError("NOT_FOUND", "suggestion not found", 404);
  await audit(client, {
    actorUserId: actor.user_id || null, action: "email.thread.suggestion.rejected",
    moduleKey: "MOD-72", entityRef: `email_thread:${threadId}`,
    after: { suggestion: suggestionId },
  }).catch(() => { /* @silent:storage the REJECTED row is the outcome */ });
  return rows[0];
}

async function bind(client, { threadId, entityRef, actor = {} }) {
  if (!entityRef) throw new AppError("VALIDATION_ERROR", "entity_ref is required", 422);
  return accept(client, { threadId, entityRef, actor });
}

async function unbind(client, { threadId, actor = {} }) {
  const before = await client.query(`SELECT entity_ref FROM email_thread WHERE email_thread_id = $1`, [threadId]);
  await client.query(`UPDATE email_thread SET entity_ref = NULL WHERE email_thread_id = $1`, [threadId]);
  const was = before.rows[0] && before.rows[0].entity_ref;
  if (was) {
    // Remembered as a refusal, or the client's next reply would link it again.
    await client.query(
      `INSERT INTO email_binding_suggestion (email_thread_id, entity_ref, signal, confidence, status, decided_by, decided_at)
       VALUES ($1, $2, 'THREAD_HISTORY', 0.99, 'REJECTED', $3, now())
       ON CONFLICT (email_thread_id, entity_ref, signal)
         DO UPDATE SET status = 'REJECTED', decided_by = EXCLUDED.decided_by, decided_at = now()`,
      [threadId, was, actor.user_id || null],
    );
  }
  await emitEvent(client, {
    eventTypeKey: "email.thread.unbound", moduleKey: "MOD-72",
    entityRef: `email_thread:${threadId}`, actorUserId: actor.user_id || null,
    payload: { was },
  }).catch(() => { /* @silent:storage the unbound row is the outcome */ });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "email.thread.unbound",
    moduleKey: "MOD-72", entityRef: `email_thread:${threadId}`,
    before: before.rows[0], after: { entity_ref: null },
  }).catch(() => { /* @silent:storage the unbound row is the outcome */ });
  return { email_thread_id: threadId, entity_ref: null };
}

async function acceptBatch(client, { threadIds = [], minConfidence = 0.9, actor = {} }) {
  const results = [];
  for (const id of threadIds) {
    const { rows } = await client.query(
      `SELECT * FROM email_binding_suggestion
        WHERE email_thread_id = $1 AND status='SUGGESTED' AND confidence >= $2
        ORDER BY confidence DESC LIMIT 1`,
      [id, minConfidence],
    );
    if (rows[0]) results.push(await accept(client, { threadId: id, suggestionId: rows[0].email_binding_suggestion_id, actor }));
  }
  return { accepted: results.length, results };
}

module.exports = { suggestOnIngest, readPast, list, accept, reject, bind, unbind, linkWritten, acceptBatch };
