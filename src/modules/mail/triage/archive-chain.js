"use strict";
const crypto = require("crypto");

function sha(s) {
  return crypto.createHash("sha256").update(String(s)).digest("hex");
}

function contentHash({ headers = {}, body = "", attachments = [] }) {
  const canon = JSON.stringify({ headers, body, attachments: attachments.slice().sort() });
  return sha(canon);
}

function chainHash(prev, content) {
  return sha(String(prev || "") + String(content));
}

function append(prevRow, message) {
  const content = contentHash(message);
  const prev = prevRow ? prevRow.chain_hash : "";
  return {
    content_hash: content,
    prev_hash: prev || null,
    chain_hash: chainHash(prev, content),
    attachment_hashes: message.attachments || [],
  };
}

/**
 * Is the chain whole? `rows` are every seal, in the order of `seq`.
 *
 * Each seal must follow from its own content and from the seal it names, and
 * the seal it names must stand before it. A seal that was changed, taken out or
 * put somewhere else fails one of the two, there or at the seal after it.
 *
 * The one it names is not always the one JUST before. Until MAI-36 two emails
 * filed at the same instant could both be sealed after the same one; both seals
 * are true, and a sealed row never changes, so they stay as they are.
 * `side_by_side` counts them: it may never grow (`ingest-hooks.appendToArchive`).
 */
function verify(rows) {
  const standing = new Set();
  let last = null;
  let sideBySide = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const follows = i === 0 ? !r.prev_hash : standing.has(r.prev_hash);
    if (!follows || r.chain_hash !== chainHash(r.prev_hash, r.content_hash)) {
      return { ok: false, broken_at: i, seq: r.seq };
    }
    if (i > 0 && r.prev_hash !== last) sideBySide += 1;
    standing.add(r.chain_hash);
    last = r.chain_hash;
  }
  return { ok: true, count: rows.length, side_by_side: sideBySide };
}

module.exports = { contentHash, chainHash, append, verify, sha };
