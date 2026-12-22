/**
 * What nginx answered, counted from its access log (audit of 08/12/2026,
 * Infra 1: "Nothing counts the failures").
 *
 * A 502 or 503 that nginx gave because the app was restarting or down never
 * reached the app, so nothing in the app could count it: 176 on 03/12, 348 and
 * 59 on 04/12, all invisible. The host collector reads the lines nginx added
 * since its last look, once a minute, and counts the answers by class.
 *
 * Reads only what is new: it remembers the file's inode and how far it read.
 * A rotated log (new inode, or a file shorter than the offset) is read from its
 * start. The first look starts at the END, so a restart of the collector never
 * counts yesterday's errors as this minute's. At most MAX_READ bytes a minute,
 * so a flood cannot make the collector itself the problem.
 */

"use strict";

const fs = require("fs/promises");

const MAX_READ = 16 * 1024 * 1024;

/** `"GET /x HTTP/1.1" 502 ` in nginx's combined format: the status after the request. */
const STATUS = /" (\d{3}) /;

/** Its method and address. */
const REQUEST = /"([A-Z]+) (\S+) HTTP\/[\d.]+" \d{3} /;
/** How many different addresses a minute's gateway errors name. */
const MAX_PLACES = 5;

/**
 * An address as a fault may keep it: no query string (it can carry a token or
 * words a person typed), and anything that looks like an id, a code or a file
 * hash as `:id`, so forty requests for one screen are one line.
 */
function placeOf(line) {
  const m = REQUEST.exec(line);
  if (!m) return "(not a readable request)";
  const path = m[2]
    .split("?")[0]
    .split("/")
    .map((s) => (s.length >= 16 || /^\d+(\.\w+)?$/.test(s) ? ":id" : s))
    .join("/");
  return `${m[1]} ${path}`.slice(0, 120);
}

/**
 * Count one chunk of access-log lines.
 *
 * `gateway`: which addresses got the 502/503/504s, most first. Only there when
 * there were some. The count alone said that 88 of 138 requests failed in one
 * minute (fault f90abf42, 21/12/2026) while the app's own count showed it had
 * never been asked, and nothing said what they had been asking for.
 */
function countStatuses(text) {
  const c = { total: 0, s5xx: 0, s500: 0, s502: 0, s503: 0, s504: 0, s429: 0 };
  const places = new Map();
  for (const line of String(text).split("\n")) {
    const m = STATUS.exec(line);
    if (!m) continue;
    const s = Number(m[1]);
    c.total += 1;
    if (s >= 500 && s <= 599) {
      c.s5xx += 1;
      if (s === 500 || s === 502 || s === 503 || s === 504) c[`s${s}`] += 1;
      if (s === 502 || s === 503 || s === 504) {
        const place = placeOf(line);
        places.set(place, (places.get(place) || 0) + 1);
      }
    } else if (s === 429) c.s429 += 1;
  }
  if (places.size) c.gateway = [...places].sort((a, b) => b[1] - a[1]).slice(0, MAX_PLACES).map(([place, n]) => `${n} × ${place}`);
  return c;
}

/**
 * Count what nginx added to `file` since `state`, and say where to look next.
 * @param {string} file
 * @param {{ ino?: number, offset?: number }|null} state  what the last call returned
 * @returns {Promise<{ counts: object|null, state: { ino: number, offset: number }|null }>}
 *          counts is null on the first look (nothing counted yet) and when the
 *          file cannot be read (no nginx, or not mounted)
 */
async function readNew(file, state) {
  let st;
  try {
    st = await fs.stat(file);
  } catch {
    // @silent:storage — no nginx log on this host: nothing to count.
    return { counts: null, state: null };
  }
  if (!state) return { counts: null, state: { ino: st.ino, offset: st.size } };
  let offset = state.ino === st.ino && st.size >= state.offset ? state.offset : 0;
  if (st.size - offset > MAX_READ) offset = st.size - MAX_READ;
  const length = st.size - offset;
  if (length <= 0) return { counts: countStatuses(""), state: { ino: st.ino, offset } };
  const fh = await fs.open(file, "r");
  try {
    const buf = Buffer.alloc(length);
    await fh.read(buf, 0, length, offset);
    const text = buf.toString("utf8");
    // Count whole lines only; a half-written last line waits for the next look.
    const end = text.lastIndexOf("\n") + 1;
    return { counts: countStatuses(text.slice(0, end)), state: { ino: st.ino, offset: offset + Buffer.byteLength(text.slice(0, end)) } };
  } finally {
    await fh.close();
  }
}

module.exports = { countStatuses, readNew, MAX_READ };
