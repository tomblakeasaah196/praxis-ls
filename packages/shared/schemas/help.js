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
 *   POST /api/tenant/help/answer                  the cited answer, the question in the BODY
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

/**
 * The reader's language: the guide is served in it where a chapter has its French
 * file (doc/HELP_CENTER.md §5.4), and the video moments' lines are shown in it.
 */
const lang = z.enum(["en", "fr"]).optional();

/** A chapter's own query: the reader's language. */
const chapterQuery = z.object({ lang }).strict();

/** The contents' query: the reader's language, for the chapters' titles and summaries. */
const contentsQuery = z.object({ lang }).strict();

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
    // The language a moment's line is shown in: nothing was searched, so it is the reader's own.
    lang: z.enum(["en", "fr"]).optional(),
  })
  .strict();

const searchBody = z
  .object({
    q: z.string().trim().min(2, "Type at least two letters.").max(LIMITS.q, "Shorten the search to 120 characters."),
    offset: z.number().int().min(0).max(LIMITS.offset).optional(),
    limit: z.number().int().min(1).max(LIMITS.page).optional(),
    // The panel searches as the person types: the last word is a prefix.
    prefix: z.boolean().optional(),
    // The reader's language: the guide searched, and the titles the results carry.
    lang,
  })
  .strict();

/** Ask (§8.4): the question travels in the body, like the search, and is kept nowhere. */
const answerBody = z
  .object({
    q: z.string().trim().min(2, "Type at least two letters.").max(LIMITS.q, "Shorten the question to 120 characters."),
    // The reader's language: the guide the answer's sources are taken from.
    lang,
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

/**
 * What a chapter says of itself (filter.js `headOf`). It is filed under its
 * `area` (an areas.ts key), or, a topic that covers several modules, under each
 * of its `areas`; a chapter with neither is Getting Started (doc/HELP_CENTER.md
 * §5.5). `whole`: it is short and opens on one page; otherwise each section is a
 * page of its own (length.js).
 */
const chapterHead = {
  slug,
  title: z.string(),
  summary: z.string(),
  area: z.string().nullable(),
  areas: z.array(z.string()),
  order: z.number().int().nullable(),
  whole: z.boolean(),
};

const chapter = z.object({
  ...chapterHead,
  // The language its words are in: "fr" where its French file is served, so the
  // page can say so (the `lang` attribute) when a French reader gets English.
  lang: z.enum(["en", "fr"]).optional(),
  intro: z.array(block),
  sections: z.array(section),
  // The video moments spoken on the chapter's screens, for the desktop's right rail (§3).
  moments: z.lazy(() => z.array(moment)),
});

const contents = z.object({
  chapters: z.array(
    z.object({
      ...chapterHead,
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

/**
 * A video moment as a reader receives it (§8.1): the video, the chapter, the
 * second, the line (in the language it was found in, or the reader's own on the
 * panel), and the screen it was spoken over only when the reader can open it.
 */
const moment = z.object({
  slug,
  title: z.string(),
  at: z.number().min(0),
  time: z.string(),
  chapter: z.object({ n: z.number().int().min(1), title: z.string() }),
  line: z.string(),
  lang: z.enum(["en", "fr"]),
  route: z.string().nullable(),
  score: z.number(),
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
  moments: z.array(moment),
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
  // On the first page only: at most three moments, a group of their own (JBS Praxis, 07/12/2026).
  moments: z.array(moment),
  // Whether the meaning index took part in this ranking (§8.3); false is the words alone.
  meaning: z.boolean(),
});

/**
 * The cited answer (§8.4): at most three sentences, each citing the sources it
 * stands on by their number; the sources, each opening the guide at its step or
 * the player at its second. `answer` is null when there is none to give (AI off,
 * the budget used up, a failed call, or results that do not answer), and the
 * results then stand alone: that is not an error.
 */
const answerSource = z.object({
  n: z.number().int().min(1).max(6),
  kind: z.enum(["section", "task", "moment"]),
  title: z.string(),
  detail: z.string().nullable(),
  href: z.string(),
});
const answer = z.object({
  answer: z
    .object({
      sentences: z.array(z.object({ text: z.string(), cites: z.array(z.number().int().min(1).max(6)) })).min(1).max(3),
      sources: z.array(answerSource),
    })
    .nullable(),
});

/** Where a result, a ref or a task opens in the Help Center page (§10). */
function helpHref(id, step) {
  const q = new URLSearchParams({ id: String(id) });
  if (step) q.set("step", String(step));
  return `/help?${q.toString()}`;
}

/** Where a video moment opens: the player at that second (§3). */
function momentHref(slugOf, at) {
  return `/help/videos/${encodeURIComponent(String(slugOf))}?t=${Math.max(0, Math.floor(Number(at) || 0))}`;
}

exports.SLUG_RE = SLUG_RE;
exports.PICTURE_FILE_RE = PICTURE_FILE_RE;
exports.LIMITS = LIMITS;
exports.chapterParams = chapterParams;
exports.chapterQuery = chapterQuery;
exports.contentsQuery = contentsQuery;
exports.imageParams = imageParams;
exports.forScreenQuery = forScreenQuery;
exports.searchBody = searchBody;
exports.answerBody = answerBody;
exports.moment = moment;
exports.answer = answer;
exports.answerSource = answerSource;
exports.inline = inline;
exports.block = block;
exports.chapter = chapter;
exports.contents = contents;
exports.forScreen = forScreen;
exports.searchResult = searchResult;
exports.searchResults = searchResults;
exports.helpHref = helpHref;
exports.momentHref = momentHref;
