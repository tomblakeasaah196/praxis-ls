/**
 * Does an email still match the seal Praxis put on it when it arrived or left?
 *
 * Every message is sealed into `email_archive` (archive-chain.js): a hash of
 * its headers, its body and its attachments, chained to the one before. The
 * seal was written and never read back against the message itself. This is the
 * read: hash what is stored now, the way it was hashed then, and compare.
 *
 * ── WHY SEVERAL SPELLINGS ARE TRIED ─────────────────────────────────────────
 *
 * Two facts about a stored email change legitimately after it is sealed, and
 * neither is its text:
 *   · a sent message's Message-ID, when the provider replaces ours (MBX-05);
 *   · an unknown sender, recovered from the message later.
 * The seal is a hash, so it cannot say WHICH part differs. Each known spelling
 * is tried and one match is enough: a hash only matches what was sealed.
 *
 * ── AND WHAT IS SAID WHEN NONE MATCHES ──────────────────────────────────────
 *
 * That it does not match, never why: this check cannot tell a tampered row
 * from a draft that was refreshed after its first sync. A copy that guessed in
 * our favour would be worth nothing the first time somebody looked.
 */
"use strict";

const chain = require("../triage/archive-chain");
const { UNKNOWN_SENDER } = require("../mail/sender");

/** What was hashed (ingest-hooks.appendToArchive), rebuilt from a stored row. */
const asSealed = (m, { messageId, from }) => ({
  headers: {
    message_id: messageId,
    from,
    to: m.to_address || [],
    subject: m.subject || null,
    date: m.received_at || null,
  },
  body: `${m.body_html_original || m.body_html || ""}\n${m.body_text || ""}`,
});

/**
 * Mail sealed before the sync loop passed the hook more than its ids: the seal
 * exists, and covers the date alone.
 */
const EMPTY = (m) => ({
  headers: { message_id: null, from: null, to: [], subject: null, date: m.received_at || null },
  body: "\n",
});

const distinct = (list) => [...new Set(list)];

/** One seal's own link: its chain hash follows from its content and the seal before it. */
function linkHolds(seal) {
  return seal.follows !== false && seal.chain_hash === chain.chainHash(seal.prev_hash, seal.content_hash);
}

/**
 * @param {object} m      the message row, bodies and `original` included
 * @param {object|null} seal  its email_archive row (`follows`: the seal it names as before it exists)
 * @param {{ sentAs?: (string|null)[] }} [known]  other Message-IDs it is known to have had
 * @returns {{ state: "UNCHANGED"|"MISMATCH"|"PARTIAL"|"NONE", at: Date|null }}
 */
function check(m, seal, { sentAs = [] } = {}) {
  if (!seal) return { state: "NONE", at: null };
  const at = seal.archived_at || null;
  if (!linkHolds(seal)) return { state: "MISMATCH", at };
  const matches = (content) =>
    chain.contentHash({ ...content, attachments: seal.attachment_hashes || [] }) === seal.content_hash;

  for (const messageId of distinct([m.message_id_header || null, ...sentAs, m.external_message_id || null, null])) {
    for (const from of distinct([m.from_address || null, UNKNOWN_SENDER])) {
      if (matches(asSealed(m, { messageId, from }))) return { state: "UNCHANGED", at };
    }
  }
  return { state: matches(EMPTY(m)) ? "PARTIAL" : "MISMATCH", at };
}

module.exports = { check };
