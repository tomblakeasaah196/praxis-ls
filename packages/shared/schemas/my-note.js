"use strict";
/**
 * My Notes (MOD-00A's private notebook): what a note may hold, and how its
 * lines are read.
 *
 * Shared because the window and the API must agree on three things at once:
 *
 *   what is STORED     `cleanDoc` keeps the marks and blocks the editor can
 *                      draw and drops the rest, so a pasted page or a crafted
 *                      request leaves words, never markup nobody drew;
 *   what is a LINE     a star belongs to one line, the list shows the first
 *                      line and the next, "2 of 5 done" counts the ticked
 *                      ones. The server stores those answers beside the note,
 *                      and the window shows them before the save has landed;
 *   what is BLANK      a note with nothing in it is never saved.
 *
 * The document is the editor's own JSON (ProseMirror). A line is one text block:
 * a paragraph or a heading, wherever it sits.
 */

const { z } = require("zod");

const MAX_TITLE = 200;
/** About sixty pages. Past it a note is a document, and the list would crawl. */
const MAX_TEXT = 100_000;
/** Deep enough for any list a person indents; a deeper one is flattened, not refused. */
const MAX_DEPTH = 8;
const MAX_LABEL = 120;
const MAX_SNIPPET = 160;
/** A star on every line of a very long note would make the Starred view the note itself. */
const MAX_STARRED_LINES = 200;

const TEXT_BLOCKS = new Set(["paragraph", "heading"]);
const LISTS = { bulletList: "listItem", orderedList: "listItem", taskList: "taskItem" };
const SIMPLE_MARKS = new Set(["bold", "italic", "underline", "strike", "highlight"]);
const SAFE_LINK = /^(https?:\/\/|mailto:|tel:)/i;

/**
 * What PostgreSQL refuses to store in text or jsonb: the NUL character, and half
 * of an emoji (a lone surrogate), which a cut or a broken paste leaves behind.
 * Refused there, it would come back as an error quoting the note.
 */
const NUL = String.fromCharCode(0);
const storable = (s) => String(s).split(NUL).join("").replace(/\p{Surrogate}/gu, "");

const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const kids = (node) => (isObject(node) && Array.isArray(node.content) ? node.content.filter(isObject) : []);

/* ── what is stored ────────────────────────────────────────────────────── */

function cleanMarks(marks) {
  const out = [];
  for (const m of Array.isArray(marks) ? marks : []) {
    if (!isObject(m) || out.some((x) => x.type === m.type)) continue;
    if (SIMPLE_MARKS.has(m.type)) out.push({ type: m.type });
    else if (m.type === "link" && isObject(m.attrs) && SAFE_LINK.test(String(m.attrs.href || ""))) {
      out.push({ type: "link", attrs: { href: storable(String(m.attrs.href).slice(0, 2000)) } });
    }
  }
  return out;
}

/** The words of a line: text and line breaks, whatever they were wrapped in. */
function cleanInline(nodes) {
  const out = [];
  for (const n of nodes) {
    if (n.type === "text") {
      const text = typeof n.text === "string" ? storable(n.text) : "";
      if (!text) continue;
      const marks = cleanMarks(n.marks);
      out.push(marks.length ? { type: "text", text, marks } : { type: "text", text });
    } else if (n.type === "hardBreak") out.push({ type: "hardBreak" });
    else out.push(...cleanInline(kids(n)));
  }
  return out;
}

const isInline = (n) => n.type === "text" || n.type === "hardBreak";

function cleanTextBlock(node) {
  const heading = node.type === "heading";
  const attrs = {};
  if (heading) attrs.level = 2;
  if (isObject(node.attrs) && node.attrs.starred === true) attrs.starred = true;
  const content = cleanInline(kids(node));
  return {
    type: heading ? "heading" : "paragraph",
    ...(Object.keys(attrs).length ? { attrs } : {}),
    ...(content.length ? { content } : {}),
  };
}

/** An item starts with a paragraph, as the editor's schema asks. */
function cleanItem(node, type, depth) {
  const content = cleanBlocks(kids(node), depth + 1);
  if (!content.length || content[0].type !== "paragraph") content.unshift({ type: "paragraph" });
  return {
    type,
    ...(type === "taskItem" ? { attrs: { checked: isObject(node.attrs) && node.attrs.checked === true } } : {}),
    content,
  };
}

function cleanBlocks(nodes, depth) {
  const out = [];
  let loose = [];
  const settle = () => {
    if (loose.length) out.push({ type: "paragraph", content: cleanInline(loose) });
    loose = [];
  };
  for (const n of nodes) {
    if (isInline(n)) {
      loose.push(n);
      continue;
    }
    settle();
    if (TEXT_BLOCKS.has(n.type)) out.push(cleanTextBlock(n));
    else if (LISTS[n.type] && depth < MAX_DEPTH) {
      const items = kids(n).map((i) => cleanItem(i, LISTS[n.type], depth));
      if (items.length) out.push({ type: n.type, content: items });
    } else {
      // A quote, a table, a list too deep: its words are kept, its box is not.
      out.push(...cleanBlocks(kids(n), depth));
    }
  }
  settle();
  return out;
}

/** The document as it is stored: always at least one line, never a node the editor cannot draw. */
function cleanDoc(doc) {
  const content = cleanBlocks(kids(doc), 0);
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

/* ── what is a line ────────────────────────────────────────────────────── */

const inlineText = (node) =>
  kids(node)
    .map((n) => (n.type === "text" ? String(n.text || "") : n.type === "hardBreak" ? " " : inlineText(n)))
    .join("");

/**
 * Every line, in reading order: its words, its star, and what it is
 * ("todo" carries `done`). `depth` is how far it is indented.
 */
function linesOf(doc) {
  const out = [];
  const walk = (nodes, kind, depth, done) => {
    nodes.forEach((n, i) => {
      if (TEXT_BLOCKS.has(n.type)) {
        out.push({
          text: inlineText(n).trim(),
          starred: isObject(n.attrs) && n.attrs.starred === true,
          // Only an item's first paragraph is the item; what follows it is text.
          kind: n.type === "heading" ? "heading" : i === 0 ? kind : "text",
          depth,
          done: kind === "todo" && i === 0 ? done : false,
        });
      } else if (n.type === "taskList") {
        kids(n).forEach((item) => walk(kids(item), "todo", depth + 1, isObject(item.attrs) && item.attrs.checked === true));
      } else if (n.type === "bulletList" || n.type === "orderedList") {
        const k = n.type === "bulletList" ? "bullet" : "number";
        kids(n).forEach((item) => walk(kids(item), k, depth + 1, false));
      } else walk(kids(n), "text", depth, false);
    });
  };
  walk(kids(doc), "text", 0, false);
  return out;
}

const cut = (s, max) => (s.length > max ? `${storable(s.slice(0, max - 1)).trimEnd()}…` : s);

/** What the list, the search and the Starred view say about a note. */
function digest({ title, doc }) {
  const lines = linesOf(doc);
  const said = lines.filter((l) => l.text);
  const typed = String(title || "").trim();
  // With no title, the first line names the note, as on a phone, and the
  // second is what is shown under it.
  const label = cut(typed || (said[0] ? said[0].text : ""), MAX_LABEL);
  const under = typed ? said[0] : said[1];
  const todos = lines.filter((l) => l.kind === "todo" && l.text);
  return {
    label,
    snippet: under ? cut(under.text, MAX_SNIPPET) : "",
    text: said.map((l) => l.text).join("\n"),
    starred_lines: lines
      .filter((l) => l.starred && l.text)
      .slice(0, MAX_STARRED_LINES)
      .map((l, i) => ({ n: i, text: cut(l.text, 500), done: l.done })),
    todo_total: todos.length,
    todo_done: todos.filter((l) => l.done).length,
  };
}

/** Nothing written: no title, no words. An empty tick box is still nothing. */
function isBlank({ title, doc }) {
  return !String(title || "").trim() && linesOf(doc).every((l) => !l.text);
}

/* ── what the API accepts ──────────────────────────────────────────────── */

const title = z.string().max(MAX_TITLE, `A title is at most ${MAX_TITLE} characters.`).transform((s) => storable(s).replace(/\s+/g, " ").trim());

const doc = z
  .custom((v) => isObject(v) && v.type === "doc", { message: "This is not a note." })
  .transform(cleanDoc)
  .refine((d) => linesOf(d).reduce((n, l) => n + l.text.length + 1, 0) <= MAX_TEXT, {
    message: "This note is too long. Start a second one.",
  });

/**
 * Save a note. The id is made by the device, so a note written offline is one
 * note however many times the save is retried. `base_rev` is the version the
 * words were written on: 0 for a new note.
 */
const save = z.object({ title, doc, base_rev: z.number().int().min(0) }).strict();
const star = z.object({ starred: z.boolean() }).strict();

const PAGE = 60;
/** The list. `before` is the last row of the page above: its date and its id. */
const list = z
  .object({
    q: z.string().trim().max(200).optional(),
    view: z.enum(["notes", "trash"]).default("notes"),
    before: z.string().regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z_[0-9a-f-]{36}$/i, "Ask for the next page as it was given.").optional(),
    limit: z.coerce.number().int().min(1).max(100).default(PAGE),
  })
  .strict();

module.exports = {
  MAX_TITLE,
  MAX_TEXT,
  PAGE,
  cleanDoc,
  linesOf,
  digest,
  isBlank,
  save,
  star,
  list,
};
