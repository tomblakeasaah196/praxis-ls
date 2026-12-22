"use strict";
/**
 * A chapter cut to one reader (doc/HELP_CENTER.md §5.3), on the server, before
 * anything is sent:
 *
 *   - a section with a `screen` is kept when the reader can open that route, and
 *     holds its `needs` too; a section with no screen is kept on its `needs`;
 *   - a task, step, paragraph, note, bullet, picture or table row with `needs` is
 *     kept only when every need is held;
 *   - steps are renumbered, so "Step 4" is the reader's own step 4;
 *   - a link to a route the reader cannot open becomes plain text, so does a link
 *     to a section they cannot read, so does a video moment they cannot see (a
 *     paragraph that is nothing but that moment is not sent at all, README §4.9);
 *   - a chapter with no section left is null (not listed, and a 404).
 *
 * The reader is three questions, so this file knows nothing of grants or HTTP:
 *
 *   canOpen(route)          may they open this screen (route-access twin)
 *   canDo(module, action)   do they hold this grant
 *   canSeeVideo(slug)       may they see this video (§7.4); PR 1 has none: false
 */

const { holds } = require("./needs");

const NO_VIDEOS = () => false;

/** The route a section's `screen` is gated on: its path, without `?tab=`. */
const pathOf = (route) => String(route || "").split(/[?#]/)[0];

function normalise(reader) {
  return {
    canOpen: reader.canOpen || (() => false),
    canDo: reader.canDo || (() => false),
    canSeeVideo: reader.canSeeVideo || NO_VIDEOS,
  };
}

/** Does the reader hold a block's own `needs` (none means yes)? */
const held = (r, x) => !x || !x.need || holds(x.need, r.canDo);

/** Is a section theirs: its screen opens and its needs hold. */
function sectionOpen(r, s) {
  if (s.screen && !r.canOpen(pathOf(s.screen))) return false;
  return held(r, s);
}

/**
 * Every section and task id the reader may read, across the chapters given,
 * mapped to its chapter: what a `#slug` link resolves against.
 * @returns {Map<string, string>} id → chapter slug
 */
function readableIds(chapters, reader) {
  const r = normalise(reader);
  const ids = new Map();
  for (const ch of chapters) {
    for (const s of ch.sections) {
      if (!sectionOpen(r, s)) continue;
      ids.set(s.id, ch.slug);
      for (const b of s.blocks) if (b.kind === "task" && held(r, b)) ids.set(b.id, ch.slug);
    }
  }
  return ids;
}

/** Inline nodes with what the reader cannot follow turned into its words. */
function cutInlines(nodes, ctx) {
  const out = [];
  const push = (n) => {
    const last = out[out.length - 1];
    if (n.t === "text" && last && last.t === "text") last.v += n.v;
    else out.push(n);
  };
  const flat = (n) => (n.text || []).forEach((x) => push({ ...x }));
  for (const n of nodes || []) {
    if (n.t === "link") {
      if (ctx.r.canOpen(pathOf(n.to))) push({ t: "link", to: n.to, text: cutInlines(n.text, ctx) });
      else flat(n);
    } else if (n.t === "ref") {
      const chapter = ctx.ids.get(n.id);
      if (chapter) push({ t: "ref", id: n.id, chapter, text: cutInlines(n.text, ctx) });
      else flat(n);
    } else if (n.t === "video") {
      if (ctx.r.canSeeVideo(n.slug)) push({ t: "video", slug: n.slug, at: n.at, text: cutInlines(n.text, ctx) });
      else flat(n);
    } else if (n.t === "ext") {
      push({ t: "ext", href: n.href, text: cutInlines(n.text, ctx) });
    } else {
      push({ ...n });
    }
  }
  return out;
}

/** A paragraph that is a video moment and nothing else. */
const onlyVideo = (inlines) =>
  inlines.some((n) => n.t === "video") && inlines.every((n) => n.t === "video" || (n.t === "text" && !n.v.trim()));

/** A picture as the reader receives it: where to fetch each device's file, and its legend. */
function pictureOut(b, ctx) {
  const spec = ctx.chapter.shots[b.shot];
  const devices = !spec || spec.device === "both" ? ["desktop", "phone"] : [spec.device];
  for (const d of devices) ctx.shots.add(`${b.shot}.${d}`);
  const out = { kind: "picture", shot: b.shot, alt: b.alt, devices };
  if (spec && spec.marks && spec.marks.length) out.marks = spec.marks.map((m) => ({ n: m.n, legend: m.legend }));
  return out;
}

/**
 * Blocks cut to the reader. Headings left with nothing under them before the
 * next heading or task go too: a "Messages You May See" whose every row was cut
 * is not a heading over nothing.
 */
function cutBlocks(blocks, ctx) {
  const out = [];
  for (const b of blocks || []) {
    if (!held(ctx.r, b)) continue;
    switch (b.kind) {
      case "para": {
        if (onlyVideo(b.inlines) && !b.inlines.some((n) => n.t === "video" && ctx.r.canSeeVideo(n.slug))) break;
        out.push({ kind: "para", inlines: cutInlines(b.inlines, ctx) });
        break;
      }
      case "heading":
        out.push({ kind: "heading", title: b.title });
        break;
      case "note":
        out.push({ kind: "note", label: b.label, paras: b.paras.map((p) => cutInlines(p, ctx)) });
        break;
      case "picture":
        out.push(pictureOut(b, ctx));
        break;
      case "code":
        out.push({ kind: "code", text: b.text });
        break;
      case "table": {
        const rows = b.rows.filter((row) => held(ctx.r, row)).map((row) => ({ cells: row.cells.map((c) => cutInlines(c, ctx)) }));
        if (rows.length) out.push({ kind: "table", head: b.head.map((c) => cutInlines(c, ctx)), rows });
        break;
      }
      case "list":
      case "steps": {
        const items = [];
        for (const it of b.items) {
          if (!held(ctx.r, it)) continue;
          const item = { inlines: cutInlines(it.inlines, ctx), blocks: cutBlocks(it.blocks, ctx) };
          if (b.kind === "steps") item.n = items.length + 1;
          items.push(item);
        }
        if (items.length) out.push({ kind: b.kind, items });
        break;
      }
      case "task": {
        const blocks = cutBlocks(b.blocks, ctx);
        out.push({ kind: "task", id: b.id, title: b.title, blocks });
        break;
      }
      default:
        break;
    }
  }
  return out.filter((b, k) => {
    if (b.kind !== "heading") return true;
    const next = out[k + 1];
    return Boolean(next) && next.kind !== "heading" && next.kind !== "task";
  });
}

/**
 * @param {object} chapter   a parsed chapter (parse.js)
 * @param {{canOpen?: Function, canDo?: Function, canSeeVideo?: Function}} reader
 * @param {{ids?: Map<string,string>}} [opts]  readableIds() over the whole guide,
 *        so a `#slug` into another chapter resolves; defaults to this chapter's own
 * @returns {null | {slug, title, summary, area, areas, order, whole, lang, intro, sections, shots: string[]}}
 *          `shots` lists `<shot>.<device>` the reader may fetch (images endpoint)
 */
function cutChapter(chapter, reader, opts = {}) {
  if (!chapter) return null;
  const r = normalise(reader);
  const ctx = { r, chapter, ids: opts.ids || readableIds([chapter], r), shots: new Set() };
  const sections = [];
  for (const s of chapter.sections) {
    if (!sectionOpen(r, s)) continue;
    sections.push({ kind: "section", id: s.id, title: s.title, screen: s.screen || null, blocks: cutBlocks(s.blocks, ctx) });
  }
  if (!sections.length) return null;
  const intro = cutBlocks(chapter.intro, ctx);
  return {
    ...headOf(chapter),
    // The language its words are in: French where its French file is served.
    lang: chapter.lang === "fr" ? "fr" : "en",
    intro,
    sections,
    shots: [...ctx.shots].sort(),
  };
}

/**
 * What a chapter says of itself, the same for every reader: its names, where it
 * is filed (its `area`, or a topic's `areas`) and whether it opens whole
 * (length.js; a chapter parsed on its own has not been counted, and opens in parts).
 */
const headOf = (chapter) => ({
  slug: chapter.slug,
  title: chapter.title,
  summary: chapter.summary,
  area: chapter.area,
  areas: chapter.areas || [],
  order: chapter.order,
  whole: Boolean(chapter.whole),
});

/**
 * A chapter's outline for the contents: its sections and their tasks, cut to the
 * reader, without bodies. Null when nothing is theirs.
 */
function outline(chapter, reader) {
  const r = normalise(reader);
  const sections = [];
  for (const s of chapter.sections) {
    if (!sectionOpen(r, s)) continue;
    const tasks = s.blocks.filter((b) => b.kind === "task" && held(r, b)).map((t) => ({ id: t.id, title: t.title }));
    sections.push({ id: s.id, title: s.title, screen: s.screen || null, tasks });
  }
  if (!sections.length) return null;
  return { ...headOf(chapter), sections };
}

/**
 * The reader's own number for a step, given the `need` of every step before it
 * in its list (passages.js keeps them): 1 + those held.
 */
function stepNumber(before, reader) {
  const r = normalise(reader);
  return 1 + (before || []).filter((need) => !need || holds(need, r.canDo)).length;
}

exports.cutChapter = cutChapter;
exports.outline = outline;
exports.readableIds = readableIds;
exports.sectionOpen = (section, reader) => sectionOpen(normalise(reader), section);
exports.stepNumber = stepNumber;
exports.pathOf = pathOf;
