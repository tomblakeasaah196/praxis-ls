"use strict";

/**
 * Who a chat message names with an @, and where in the body.
 *
 * ── WHY THIS IS IN packages/shared ─────────────────────────────────────────
 *
 * The server decides who is TOLD (a mention breaks mute, writes the row the
 * chat list's @ badge reads) and the bubble decides what is DRAWN as a name
 * chip. Two copies of that rule disagree, and the disagreement is visible in
 * the worst way: a chip on a name that nobody was notified for, or a person
 * notified for a message where nothing looks like it named them. Same lesson
 * as `link-detect.js`, one feature later.
 *
 * ── THE BODY STAYS PLAIN TEXT ──────────────────────────────────────────────
 *
 * A mention is written as `@` followed by the person's name exactly as the
 * picker shows it: `@Timothee Massomba`. No ids in the body, no markup. A
 * notification, a search hit, a certified export, a draft reloaded tomorrow
 * and an older client all read `@Timothee Massomba`, which is what a person
 * would have written by hand. The cost is that a name is resolved against the
 * conversation's members at the moment it is read, so the people list is an
 * argument to everything here.
 *
 * ── WHAT COUNTS ────────────────────────────────────────────────────────────
 *
 *   · `@` at the start, or after a character that cannot be part of an
 *     address. `tom@praxis.cm` is an email, `https://x.com/@all` is a link,
 *     and neither names anyone.
 *   · then the LONGEST member name that follows, case-insensitively, and that
 *     is not itself followed by a letter or digit. `@Anne` does not match
 *     inside `@Annette`, and with both an "Anne" and an "Anne Marie" in the
 *     group, `@Anne Marie` is the second one.
 *   · `@all`, or `@tous`, names every member except the writer. A member whose name starts
 *     with "All" still wins on length.
 *   · two members who share a name are both named: the picker cannot tell
 *     them apart either, and notifying neither is worse than notifying both.
 */

const ALL = "all";
/** The same mention as a reader of French types it. Both are understood in every company: a team can write in both languages. */
const ALL_WORDS = Object.freeze([ALL, "tous"]);

/** A character before `@` that makes it part of an address, not a mention. */
const ADDRESS_CHAR = /[\p{L}\p{N}_.\-+@/:=&?#%~]/u;
/** A character after a name that means the name went on (Anne → Annette). */
const WORD_CHAR = /[\p{L}\p{N}_]/u;

/** The longest query the composer will treat as "still choosing a name". */
const MAX_QUERY = 40;

const clean = (name) => String(name == null ? "" : name).replace(/\s+/g, " ").trim();

/**
 * The candidates, longest first. `people` is `[{ user_id, name }]`; a person
 * with no name cannot be typed and is skipped.
 */
function candidates(people, { allowAll = true } = {}) {
  const byKey = new Map();
  for (const p of people || []) {
    const name = clean(p && (p.name ?? p.full_name));
    if (!name || !p.user_id) continue;
    const key = name.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, { name, len: name.length, key, all: false, ids: [] });
    const c = byKey.get(key);
    if (!c.ids.includes(p.user_id)) c.ids.push(p.user_id);
  }
  const list = [...byKey.values()];
  for (const word of allowAll ? ALL_WORDS : []) {
    if (!byKey.has(word)) list.push({ name: word, len: word.length, key: word, all: true, ids: [] });
  }
  return list.sort((a, b) => b.len - a.len);
}

/**
 * Every mention in `text`, in reading order:
 * `{ start, end, raw, all, user_ids }`. `raw` is exactly what was typed,
 * `@` included; `user_ids` is empty for `@all`.
 */
function findMentions(text, people, opts = {}) {
  const s = String(text == null ? "" : text);
  if (!s.includes("@")) return [];
  const cands = candidates(people, opts);
  const out = [];
  let from = 0;
  for (;;) {
    const at = s.indexOf("@", from);
    if (at === -1) break;
    from = at + 1;
    if (at > 0 && ADDRESS_CHAR.test(s[at - 1])) continue;
    let hit = null;
    for (const c of cands) {
      if (s.substr(at + 1, c.len).toLowerCase() !== c.key) continue;
      const after = s[at + 1 + c.len];
      if (after !== undefined && WORD_CHAR.test(after)) continue;
      hit = c;
      break;
    }
    if (!hit) continue;
    const end = at + 1 + hit.len;
    out.push({ start: at, end, raw: s.slice(at, end), all: hit.all, user_ids: [...hit.ids] });
    from = end;
  }
  return out;
}

/**
 * Who `text` names: `{ all, user_ids }`, `user_ids` being the people named
 * one by one (not the ones `@all` reaches, which the caller expands against
 * the members it holds).
 */
function mentionTargets(text, people, opts = {}) {
  const ids = new Set();
  let all = false;
  for (const m of findMentions(text, people, opts)) {
    if (m.all) all = true;
    for (const id of m.user_ids) ids.add(id);
  }
  return { all, user_ids: [...ids] };
}

/**
 * The name being typed at the cursor, for the composer's picker:
 * `{ start, query }` when the text before the cursor ends in an `@` that could
 * start a mention, else null. A name has spaces in it, so a space does not end
 * the query; a line break, a second `@`, a leading space or a fourth space do.
 */
function activeQuery(beforeCursor) {
  const s = String(beforeCursor == null ? "" : beforeCursor);
  const at = s.lastIndexOf("@");
  if (at === -1) return null;
  if (at > 0 && ADDRESS_CHAR.test(s[at - 1])) return null;
  const query = s.slice(at + 1);
  if (query.length > MAX_QUERY) return null;
  if (/[\n\r@]/.test(query) || /^\s/.test(query)) return null;
  if ((query.match(/\s/g) || []).length > 3) return null;
  return { start: at, query };
}

module.exports = { ALL, ALL_WORDS, MAX_QUERY, findMentions, mentionTargets, activeQuery };
