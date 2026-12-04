/**
 * Split a migration file into its statements, the way psql does.
 *
 * WHY THE MIGRATOR RUNS STATEMENTS ONE BY ONE (doc/STANDBY.md, "Schema changes")
 *
 *   The live copy on the ops server is kept by logical replication, which
 *   carries rows but not schema changes. Schema changes travel separately:
 *   an event trigger records each one in `praxis_standby.ddl_log`, in the same
 *   transaction, and the copy replays it when that row arrives. The row lands
 *   in the stream at the exact place the change happened, between the rows of
 *   the statements before and after it.
 *
 *   That only holds if the event trigger can say WHICH statement made the
 *   change. Postgres tells it the text of the query being run, and when a
 *   whole file is sent as one query, that text is the whole file. Replaying a
 *   whole file at its first schema change would run its later statements too
 *   early: "fill the new column, then make it NOT NULL" would reach the copy
 *   before the filled-in rows did, and fail there.
 *
 *   Sent one statement at a time, each recorded change is exactly the
 *   statement that made it, and the copy replays it at exactly the right
 *   place. The file still runs in ONE transaction (the migrator's BEGIN and
 *   COMMIT around it), so nothing about its atomicity changes.
 *
 * WHAT THIS LEXER KNOWS
 *
 *   A statement ends at a semicolon outside quotes, comments and parentheses.
 *   It understands '...' strings (with '' inside), E'...' strings (with
 *   backslash escapes), "..." identifiers, $tag$...$tag$ bodies (and that a $
 *   inside an identifier like a$b is not one), -- comments and nested block
 *   comments.
 *
 *   It REFUSES `BEGIN ATOMIC` (an SQL-standard function body whose own
 *   semicolons do not end the statement) rather than guess: `split` throws
 *   `UnsplittableSql` and the migrator falls back to sending the file whole,
 *   exactly as before. No migration uses it today.
 */
"use strict";

class UnsplittableSql extends Error {
  constructor(message) {
    super(message);
    this.name = "UnsplittableSql";
  }
}

const IDENT_CHAR = /[A-Za-z0-9_$\u0080-￿]/;
const TAG_RE = /^\$([A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$/;

/** Is this segment nothing but whitespace and comments? */
function isBlank(segment) {
  let s = segment;
  for (;;) {
    const before = s;
    s = s.replace(/^\s+/, "");
    s = s.replace(/^--[^\n]*(\n|$)/, "");
    if (s.startsWith("/*")) {
      let depth = 0;
      let i = 0;
      for (; i < s.length; i++) {
        if (s[i] === "/" && s[i + 1] === "*") {
          depth += 1;
          i += 1;
        } else if (s[i] === "*" && s[i + 1] === "/") {
          depth -= 1;
          i += 1;
          if (depth === 0) break;
        }
      }
      s = s.slice(i + 1);
    }
    if (s === before) break;
  }
  return s.length === 0;
}

/**
 * The statements of `sql`, in order, each WITHOUT its terminating semicolon.
 * Blank segments (whitespace and comments only) are dropped. Joining every
 * segment returned by `segments()` gives back `sql` byte for byte; the tests
 * check that on every migration in the repository.
 */
function segments(sql) {
  const text = String(sql);
  const out = [];
  let start = 0;
  let i = 0;
  let paren = 0;
  const n = text.length;
  const prevIsIdent = (k) => k > 0 && IDENT_CHAR.test(text[k - 1]);

  while (i < n) {
    const c = text[i];
    const next = text[i + 1];

    // -- line comment
    if (c === "-" && next === "-") {
      const nl = text.indexOf("\n", i);
      i = nl === -1 ? n : nl + 1;
      continue;
    }
    // /* nested block comment */
    if (c === "/" && next === "*") {
      let depth = 0;
      while (i < n) {
        if (text[i] === "/" && text[i + 1] === "*") {
          depth += 1;
          i += 2;
        } else if (text[i] === "*" && text[i + 1] === "/") {
          depth -= 1;
          i += 2;
          if (depth === 0) break;
        } else {
          i += 1;
        }
      }
      if (depth !== 0) throw new UnsplittableSql("an unterminated /* comment");
      continue;
    }
    // E'...' string with backslash escapes (E not part of a longer identifier)
    if ((c === "E" || c === "e") && next === "'" && !prevIsIdent(i)) {
      i += 2;
      for (;;) {
        if (i >= n) throw new UnsplittableSql("an unterminated E'' string");
        if (text[i] === "\\") {
          i += 2;
        } else if (text[i] === "'") {
          if (text[i + 1] === "'") i += 2;
          else {
            i += 1;
            break;
          }
        } else i += 1;
      }
      continue;
    }
    // '...' string ('' is a quote inside it; backslash is an ordinary character)
    if (c === "'") {
      i += 1;
      for (;;) {
        if (i >= n) throw new UnsplittableSql("an unterminated '' string");
        if (text[i] === "'") {
          if (text[i + 1] === "'") i += 2;
          else {
            i += 1;
            break;
          }
        } else i += 1;
      }
      continue;
    }
    // "identifier"
    if (c === '"') {
      i += 1;
      for (;;) {
        if (i >= n) throw new UnsplittableSql('an unterminated "" identifier');
        if (text[i] === '"') {
          if (text[i + 1] === '"') i += 2;
          else {
            i += 1;
            break;
          }
        } else i += 1;
      }
      continue;
    }
    // $tag$ ... $tag$ (a $ continuing an identifier, or $1, is not one)
    if (c === "$" && !prevIsIdent(i)) {
      const m = TAG_RE.exec(text.slice(i, i + 200));
      if (m) {
        const tag = m[0];
        const end = text.indexOf(tag, i + tag.length);
        if (end === -1) throw new UnsplittableSql(`an unterminated ${tag} body`);
        i = end + tag.length;
        continue;
      }
    }
    if (c === "(") paren += 1;
    else if (c === ")") paren = Math.max(0, paren - 1);
    else if (c === ";" && paren === 0) {
      out.push(text.slice(start, i + 1));
      start = i + 1;
    } else if ((c === "B" || c === "b") && !prevIsIdent(i) && /^BEGIN\s+ATOMIC\b/i.test(text.slice(i, i + 40))) {
      throw new UnsplittableSql("BEGIN ATOMIC function bodies are not split");
    }
    i += 1;
  }
  if (start < n) out.push(text.slice(start));
  return out;
}

/** The runnable statements of `sql`: segments minus blanks, minus the trailing semicolon. */
function split(sql) {
  return segments(sql)
    .filter((s) => !isBlank(s.replace(/;$/, "")))
    .map((s) => s.replace(/;$/, ""));
}

module.exports = { split, segments, isBlank, UnsplittableSql };
