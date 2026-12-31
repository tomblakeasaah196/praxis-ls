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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Where a sentence taken from a document can lead back to: one page of one of the Library's texts. */
const ID = UUID.source.slice(1, -1);
const PAGE_OF_A_TEXT = new RegExp(`^/library/(?:learning\\?focus=${ID}&read=${ID}|documents\\?focus=${ID})&page=[1-9]\\d{0,4}$`, "i");
/** What a note can be linked to: the meeting it was taken in, or a record. */
const LINK_TYPES = ["calendar_event", "dossier", "client", "invoice", "purchase_order", "supplier_invoice"];
const MAX_LINKS = 10;
/** A recording of about five minutes at the rate the window records at. */
const MAX_AUDIO = 1_900_000;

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

/**
 * The document a line was taken from: its name as it was that day, the page, and
 * the way back to it. Null when it is not that. `to` is missing for a document
 * that has no address of its own (a file attached to an email).
 */
function cleanFrom(from) {
  if (!isObject(from)) return null;
  const name = storable(from.name || "").replace(/\s+/g, " ").trim().slice(0, MAX_LABEL);
  const page = Number(from.page);
  if (!name || !Number.isInteger(page) || page < 1 || page > 99_999) return null;
  return PAGE_OF_A_TEXT.test(String(from.to || "")) ? { name, page, to: String(from.to) } : { name, page };
}

function cleanTextBlock(node) {
  const heading = node.type === "heading";
  const attrs = {};
  if (heading) attrs.level = 2;
  if (isObject(node.attrs) && node.attrs.starred === true) attrs.starred = true;
  // The task this line became. An id and nothing else: what it says today is
  // read from the task, for whoever is reading.
  if (isObject(node.attrs) && UUID.test(String(node.attrs.task || ""))) attrs.task = String(node.attrs.task).toLowerCase();
  const from = isObject(node.attrs) && cleanFrom(node.attrs.from);
  if (from) attrs.from = from;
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
 * Every line, in reading order: its words, its star, the task it became, the
 * document it was taken `from`, and what it is ("todo" carries `done`).
 * `depth` is how far it is indented.
 */
function linesOf(doc) {
  const out = [];
  const walk = (nodes, kind, depth, done) => {
    nodes.forEach((n, i) => {
      if (TEXT_BLOCKS.has(n.type)) {
        out.push({
          text: inlineText(n).trim(),
          starred: isObject(n.attrs) && n.attrs.starred === true,
          task: (isObject(n.attrs) && n.attrs.task) || null,
          from: (isObject(n.attrs) && cleanFrom(n.attrs.from)) || null,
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
    // With where it was taken from: a note is also looked for by the document's name.
    text: said.map((l) => (l.from ? `${l.text} (${l.from.name}, p. ${l.from.page})` : l.text)).join("\n"),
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

const title = z.string().max(MAX_TITLE, "A title is at most 200 characters.").transform((s) => storable(s).replace(/\s+/g, " ").trim());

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
const base_rev = z.number().int().min(0);
/** "dossier:<id>", as the app names a record everywhere (rules/entity-route.js). */
const ref = z.string().refine((s) => {
  const [type, id, more] = s.split(":");
  return !more && LINK_TYPES.includes(type) && UUID.test(id || "");
}, "A note cannot be linked to this.");
const links = z
  .array(z.object({ ref, label: z.string().transform((s) => storable(s).trim().slice(0, 160)).refine(Boolean, "A link needs a name.") }).strict())
  .max(MAX_LINKS, `A note can be linked to ${MAX_LINKS} records at most.`)
  .transform((list) => list.filter((l, i) => list.findIndex((x) => x.ref === l.ref) === i));

/** `links` is left out by a window that does not know them: they then stay as they are. */
const save = z.object({ title, doc, base_rev, links: links.optional() }).strict();
const star = z.object({ starred: z.boolean() }).strict();
/** What is on screen, to find what the reader already noted about it. */
const around = z.object({ ref: ref.optional() }).strict();
/** A moment, or null to take the reminder off. Without an offset it is read on the company's clock. */
const remind = z.object({ remind_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, "Choose a date and a time.").max(40).nullable() }).strict();
const tidy = z.object({ base_rev }).strict();
const speech = z.object({ audio_data_url: z.string().min(32).max(MAX_AUDIO, "This recording is too long. Record at most five minutes at a time.") }).strict();
const pdf = z.object({ lang: z.enum(["en", "fr"]).default("en") }).strict();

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
  LINK_TYPES,
  MAX_LINKS,
  cleanDoc,
  cleanFrom,
  linesOf,
  digest,
  isBlank,
  save,
  star,
  list,
  links,
  around,
  remind,
  tidy,
  speech,
  pdf,
};
