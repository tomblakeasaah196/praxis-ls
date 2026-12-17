"use strict";
/**
 * The text inside a block of a chapter: bold names, italic sample data, code to
 * type, and four kinds of link (doc/manual/README.md §4.5, §4.6, §4.9).
 *
 *   [Finance · Journals](/accounting/journals)     a screen          { t: "link" }
 *   [Post an Entry](#finance-post-entry)        a section/task    { t: "ref" }
 *   [Watch: posting](video:fin-1@02:14)         a video moment    { t: "video" }
 *   [The OHADA site](https://…)                 a page outside    { t: "ext" }
 *   ![What it shows](shot:finance-journals)     a picture         { t: "img" }
 *
 * The client never parses Markdown (doc/HELP_CENTER.md §4): it receives these
 * nodes, already cut to the reader, and renders them.
 */

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** `02:14` or `1:02:14` to seconds; null when it is not a time. */
function parseTime(text) {
  const m = String(text || "").match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d+))?$/);
  if (!m) return null;
  const [, h, mm, ss, frac] = m;
  if (Number(ss) > 59 || (h !== undefined && Number(mm) > 59)) return null;
  return Number(h || 0) * 3600 + Number(mm) * 60 + Number(ss) + (frac ? Number(`0.${frac}`) : 0);
}

/** Seconds to `mm:ss` (or `h:mm:ss`), as a reader sees a moment. */
function formatTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

/** Where a link goes, or a problem saying why it cannot be read. */
function target(href) {
  const h = String(href || "").trim();
  if (h.startsWith("/")) return { t: "link", to: h };
  if (h.startsWith("#")) {
    const id = h.slice(1);
    return SLUG_RE.test(id) ? { t: "ref", id } : { problem: `"${h}" is not a #slug` };
  }
  const v = h.match(/^video:([a-z0-9]+(?:-[a-z0-9]+)*)@(.+)$/);
  if (v) {
    const at = parseTime(v[2]);
    return at === null ? { problem: `"${v[2]}" in ${h} is not a time (mm:ss)` } : { t: "video", slug: v[1], at };
  }
  if (/^https:\/\/\S+$/.test(h)) return { t: "ext", href: h };
  if (/^http:\/\//.test(h)) return { problem: `${h} is not https` };
  return { problem: `"${h}" is not a route, a #slug, a video:slug@mm:ss or an https address` };
}

/** Index of the `]` closing a `[` at `open`, honouring nesting and escapes. */
function closeBracket(s, open) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "\\") { i++; continue; }
    if (s[i] === "`") { const end = s.indexOf("`", i + 1); if (end > 0) { i = end; continue; } }
    if (s[i] === "[") depth++;
    else if (s[i] === "]" && --depth === 0) return i;
  }
  return -1;
}

/** Index of the `)` closing the `(` at `open`. */
function closeParen(s, open) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

const unescape = (s) => s.replace(/\\([\\`*_[\]()#|{}!])/g, "$1");

/**
 * @param {string} text   one block's text, lines already joined
 * @param {(msg: string) => void} [problem]
 * @returns {object[]} inline nodes
 */
function parseInline(text, problem = () => {}) {
  const s = String(text || "");
  const out = [];
  let buf = "";
  const flush = () => {
    if (buf) out.push({ t: "text", v: unescape(buf) });
    buf = "";
  };
  for (let i = 0; i < s.length; ) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length) {
      buf += s.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === "`") {
      const end = s.indexOf("`", i + 1);
      if (end > i) {
        flush();
        out.push({ t: "code", v: s.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (ch === "*" && s[i + 1] === "*") {
      const end = s.indexOf("**", i + 2);
      if (end > i + 2) {
        flush();
        out.push({ t: "b", v: unescape(s.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if (ch === "*" && s[i + 1] !== "*" && s[i + 1] !== " " && s[i + 1] !== undefined) {
      const end = s.indexOf("*", i + 1);
      if (end > i + 1 && s[end - 1] !== " ") {
        flush();
        out.push({ t: "i", v: unescape(s.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    const image = ch === "!" && s[i + 1] === "[";
    if (ch === "[" || image) {
      const open = image ? i + 1 : i;
      const close = closeBracket(s, open);
      if (close > open && s[close + 1] === "(") {
        const end = closeParen(s, close + 1);
        if (end > close) {
          const label = s.slice(open + 1, close);
          const href = s.slice(close + 2, end).trim();
          flush();
          if (image) {
            const m = href.match(/^shot:([a-z0-9]+(?:-[a-z0-9]+)*)$/);
            if (m) out.push({ t: "img", shot: m[1], alt: unescape(label) });
            else {
              problem(`a picture is ![what it shows](shot:<id>), not "${href}"`);
              out.push({ t: "text", v: unescape(label) });
            }
          } else {
            const to = target(href);
            const inner = parseInline(label, problem).filter((n) => n.t !== "img");
            if (to.problem) {
              problem(to.problem);
              out.push(...inner);
            } else {
              out.push({ ...to, text: inner });
            }
          }
          i = end + 1;
          continue;
        }
      }
    }
    buf += ch;
    i += 1;
  }
  flush();
  // Adjacent text nodes merge, so a renderer never splits a word.
  const merged = [];
  for (const n of out) {
    const last = merged[merged.length - 1];
    if (n.t === "text" && last && last.t === "text") last.v += n.v;
    else merged.push(n);
  }
  return merged;
}

/** The words a reader reads, without the marks: for search, snippets, the gate. */
function plain(nodes) {
  return (nodes || [])
    .map((n) => (n.text ? plain(n.text) : n.t === "img" ? n.alt : n.v || ""))
    .join("");
}

exports.SLUG_RE = SLUG_RE;
exports.parseInline = parseInline;
exports.parseTime = parseTime;
exports.formatTime = formatTime;
exports.plain = plain;
exports.target = target;
