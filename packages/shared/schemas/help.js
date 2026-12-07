"use strict";
/**
 * The Help Center's API (doc/HELP_CENTER.md §9): what the client may ask and the
 * shapes it receives, one definition for both sides (`npm run check:schemas`).
 *
 *   GET  /api/tenant/help                         contents, cut to the reader
 *   GET  /api/tenant/help/chapters/:slug          one chapter, cut to the reader
 *   GET  /api/tenant/help/for-screen?route=       the panel's For This Screen
 *   GET  /api/tenant/help/images/:chapter/:file   a picture a kept part shows
 *   POST /api/tenant/help/search                  the words, in the BODY
 *
 * The search travels in a POST body so the words never reach an address the
 * access log keeps (§8.5): nothing a person types into Help is kept.
 *
 * The response shapes are the tree `packages/shared/guide` produces after
 * cutting: the client never parses Markdown, it renders these nodes.
 */
const { z } = require("zod");

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PICTURE_FILE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(desktop|phone)\.webp$/;

const LIMITS = Object.freeze({ q: 120, route: 300, page: 20, offset: 500 });

const slug = z.string().regex(SLUG_RE, "Not a help address.").max(80);

const chapterParams = z.object({ slug }).strict();

const imageParams = z
  .object({ chapter: slug, file: z.string().regex(PICTURE_FILE_RE, "Not a help picture.").max(120) })
  .strict();

const forScreenQuery = z
  .object({
    route: z
      .string()
      .trim()
      .max(LIMITS.route)
      .regex(/^\/[^\s]*$/, "A route starts with /."),
  })
  .strict();

const searchBody = z
  .object({
    q: z.string().trim().min(2, "Type at least two letters.").max(LIMITS.q, "Shorten the search to 120 characters."),
    offset: z.number().int().min(0).max(LIMITS.offset).optional(),
    limit: z.number().int().min(1).max(LIMITS.page).optional(),
    // The panel searches as the person types: the last word is a prefix.
    prefix: z.boolean().optional(),
  })
  .strict();

/* ── what the reader receives ──────────────────────────────────────────── */

const inline = z.lazy(() =>
  z.discriminatedUnion("t", [
    z.object({ t: z.literal("text"), v: z.string() }),
    z.object({ t: z.literal("b"), v: z.string() }),
    z.object({ t: z.literal("i"), v: z.string() }),
    z.object({ t: z.literal("code"), v: z.string() }),
    z.object({ t: z.literal("link"), to: z.string(), text: z.array(inline) }),
    z.object({ t: z.literal("ref"), id: slug, chapter: slug, text: z.array(inline) }),
    z.object({ t: z.literal("video"), slug, at: z.number(), text: z.array(inline) }),
    z.object({ t: z.literal("ext"), href: z.string(), text: z.array(inline) }),
  ]),
);
const inlines = z.array(inline);

const block = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("para"), inlines }),
    z.object({ kind: z.literal("heading"), title: z.string() }),
    z.object({ kind: z.literal("note"), label: z.enum(["Tip", "Important", "Note"]).nullable(), paras: z.array(inlines) }),
    z.object({
      kind: z.literal("picture"),
      shot: slug,
      alt: z.string(),
      devices: z.array(z.enum(["desktop", "phone"])),
      marks: z.array(z.object({ n: z.number().int(), legend: z.string() })).optional(),
    }),
    z.object({ kind: z.literal("code"), text: z.string() }),
    z.object({ kind: z.literal("table"), head: z.array(inlines), rows: z.array(z.object({ cells: z.array(inlines) })) }),
    z.object({ kind: z.literal("list"), items: z.array(z.object({ inlines, blocks: z.array(block) })) }),
    z.object({
      kind: z.literal("steps"),
      items: z.array(z.object({ n: z.number().int().min(1), inlines, blocks: z.array(block) })),
    }),
    z.object({ kind: z.literal("task"), id: slug, title: z.string(), blocks: z.array(block) }),
  ]),
);

const section = z.object({
  kind: z.literal("section"),
  id: slug,
  title: z.string(),
  screen: z.string().nullable(),
  blocks: z.array(block),
});

const chapter = z.object({
  slug,
  title: z.string(),
  summary: z.string(),
  area: z.string().nullable(),
  order: z.number().int().nullable(),
  intro: z.array(block),
  sections: z.array(section),
});

const contents = z.object({
  chapters: z.array(
    z.object({
      slug,
      title: z.string(),
      summary: z.string(),
      area: z.string().nullable(),
      order: z.number().int().nullable(),
      sections: z.array(
        z.object({
          id: slug,
          title: z.string(),
          screen: z.string().nullable(),
          tasks: z.array(z.object({ id: slug, title: z.string() })),
        }),
      ),
    }),
  ),
  // The video library (PR 2) and the meaning search and Ask (PR 3) report
  // themselves here; until they land, an empty library and both off.
  videos: z.array(z.unknown()),
  ask: z.boolean(),
  meaning: z.boolean(),
});

const forScreen = z.object({
  route: z.string(),
  sections: z.array(
    z.object({
      chapter: slug,
      chapterTitle: z.string(),
      id: slug,
      title: z.string(),
      lead: inlines.nullable(),
      tasks: z.array(z.object({ id: slug, title: z.string() })),
      steps: z
        .object({
          task: slug.nullable(),
          items: z.array(z.object({ n: z.number().int(), inlines })),
          more: z.boolean(),
        })
        .nullable(),
    }),
  ),
  moments: z.array(z.unknown()),
});

const searchResult = z.object({
  kind: z.enum(["section", "task"]),
  id: slug,
  title: z.string(),
  chapter: slug,
  chapterTitle: z.string(),
  section: z.object({ id: slug, title: z.string() }),
  screen: z.string().nullable(),
  step: z.number().int().nullable(),
  text: z.string().nullable(),
  score: z.number(),
});

const searchResults = z.object({
  results: z.array(searchResult),
  total: z.number().int(),
  offset: z.number().int(),
  limit: z.number().int(),
});

/** Where a result, a ref or a task opens in the Help Center page (§10). */
function helpHref(id, step) {
  const q = new URLSearchParams({ id: String(id) });
  if (step) q.set("step", String(step));
  return `/help?${q.toString()}`;
}

exports.SLUG_RE = SLUG_RE;
exports.PICTURE_FILE_RE = PICTURE_FILE_RE;
exports.LIMITS = LIMITS;
exports.chapterParams = chapterParams;
exports.imageParams = imageParams;
exports.forScreenQuery = forScreenQuery;
exports.searchBody = searchBody;
exports.inline = inline;
exports.block = block;
exports.chapter = chapter;
exports.contents = contents;
exports.forScreen = forScreen;
exports.searchResult = searchResult;
exports.searchResults = searchResults;
exports.helpHref = helpHref;
