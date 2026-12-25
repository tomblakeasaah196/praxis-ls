/**
 * Is what the conversation shows today what its locked history says it was?
 * (migration 15800; the certificate is refused when the answer is no.)
 *
 * PURE. It is handed the live messages, their files and the history rows, all
 * read in one snapshot, and names every message that does not hold. A message
 * passes when, and only when:
 *
 *   - the history holds it, every row's own fingerprint recomputes, and the row
 *     each names before it is still there (`sound`, worked out in SQL);
 *   - nothing changed it but an edit or a deletion in the product;
 *   - who sent it, when, in answer to what, its words and its files are the
 *     ones the history holds after those edits.
 *
 * And no message the history places in the period is missing from the thread.
 */
"use strict";

/** Every reason a message fails, worst first: the one shown when there are several. */
const REASONS = Object.freeze(["BROKEN", "MISSING", "NO_HISTORY", "ALTERED", "DIFFERENT"]);

const UNTOUCHED_KINDS = new Set(["SENT", "BASELINE", "EDITED", "DELETED", "FILE_ADDED"]);
const same = (a, b) => (a ?? null) === (b ?? null);

/** The facts of a live row against those recorded with it: every key the live row has. */
function sameFacts(live, recorded, skip = []) {
  const held = recorded || {};
  return Object.keys(live || {}).every((k) => skip.includes(k) || same(live[k], held[k]));
}

/** What the history says one message is now, from its rows oldest first. */
function stateOf(rows) {
  const base = rows.find((r) => r.kind === "SENT" || r.kind === "BASELINE") || null;
  if (!base) return null;
  const detail = base.detail || {};
  const state = {
    baseline: base.kind === "BASELINE",
    at_us: base.at_us, detail, body: base.body,
    edited_us: base.base_edited_us || null,
    deleted_us: base.base_deleted_us || null,
    // Each time it was edited, for the mark on the page. A message edited
    // before the history began has only the last one.
    edits: detail.edited_at ? [detail.edited_at] : [],
    deleted_at: detail.deleted_at || null,
    files: new Map((detail.files || []).map((f) => [f.attachment_id, f])),
  };
  for (const r of rows) {
    if (r.kind === "EDITED") {
      state.body = r.body;
      // A message the app wrote is the person's own once they edit it (15780).
      state.detail = { ...state.detail, auto: (r.detail && r.detail.auto) ?? null };
      state.edited_us = r.at_us;
      state.edits.push(r.happened_at);
    } else if (r.kind === "DELETED") {
      state.deleted_us = r.at_us;
      state.deleted_at = r.happened_at;
    } else if (r.kind === "FILE_ADDED") {
      state.files.set(r.detail.attachment_id, r.detail);
    }
  }
  if (state.deleted_us) state.body = null;
  return state;
}

/** One message's reason for failing, or null. */
function reasonFor(message, files, rows) {
  if (rows.some((r) => r.sound !== true)) return "BROKEN";
  const state = stateOf(rows);
  if (!state) return "NO_HISTORY";
  if (rows.some((r) => !UNTOUCHED_KINDS.has(r.kind))) return "ALTERED";
  const holds = same(message.at_us, state.at_us)
    && sameFacts(message.facts, state.detail)
    && same(message.edited_us, state.edited_us)
    && same(message.deleted_us, state.deleted_us)
    && same(message.body, state.body)
    && files.length === state.files.size
    // The fingerprint is compared with the bytes later, against the recorded
    // one: a vault document re-issued since is a changed FILE, not a changed message.
    && files.every((f) => sameFacts(f.facts, state.files.get(f.facts.attachment_id), ["sha256"]));
  return holds ? null : "DIFFERENT";
}

const groupBy = (list, key) => {
  const out = new Map();
  for (const x of list) {
    const k = x[key];
    if (out.has(k)) out.get(k).push(x);
    else out.set(k, [x]);
  }
  return out;
};

/**
 * @returns {{ problems: {message_id, at, reason}[], states: Map<string, object> }}
 *   `problems` oldest first; `states` what the history says of each message.
 */
function check({ messages, files, history }) {
  const rowsOf = groupBy(history, "message_id");
  const filesOf = groupBy(files, "message_id");
  const problems = [];
  const states = new Map();
  for (const m of messages) {
    const rows = rowsOf.get(m.message_id) || [];
    const reason = reasonFor(m, filesOf.get(m.message_id) || [], rows);
    if (reason) problems.push({ message_id: m.message_id, at: m.created_at, reason });
    else states.set(m.message_id, stateOf(rows));
  }
  const present = new Set(messages.map((m) => m.message_id));
  for (const [id, rows] of rowsOf) {
    if (present.has(id)) continue;
    problems.push({ message_id: id, at: rows[0].happened_at, reason: "MISSING" });
  }
  problems.sort((a, b) => new Date(a.at) - new Date(b.at));
  return { problems, states };
}

module.exports = { check, stateOf, REASONS };
