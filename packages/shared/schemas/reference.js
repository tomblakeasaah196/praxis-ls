"use strict";
/**
 * What is sent to the Learning library, by the console for the texts every
 * company reads and by a company for its own (doc/DOCUMENT_LIBRARY.md §12). One
 * set of bodies, so the two can never disagree about what a document must say
 * of itself. The rules that are not bodies are rules/reference.js, handed on
 * from here for a caller that has zod anyway.
 */
const { z } = require("zod");
const rules = require("../rules/reference");

const text = (max) => z.string().trim().max(max, `At most ${max} characters.`);
/** An emptied box is "nothing", never an empty string. */
const optional = (max) => text(max).transform((v) => v || null).nullable().optional();
const topic = z.enum(rules.TOPICS.map((t) => t.key), "Choose a topic.");
const region = z.string().refine(rules.isRegion, "Choose a region.");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.");
const webAddress = text(500)
  .refine((v) => !v || /^https?:\/\/[^\s]+\.[^\s]+$/i.test(v), "Start the address with https:// and write it whole.")
  .transform((v) => v || null)
  .nullable()
  .optional();

const ONE_TITLE = "Write the name in at least one language.";

const create = z
  .object({ title_en: optional(200), title_fr: optional(200), topic, region })
  .strict()
  .refine((v) => v.title_en || v.title_fr, { message: ONE_TITLE, path: ["title_en"] });

/** A correction sends every name it has, so "at least one" can still be asked. */
const change = z
  .object({ title_en: optional(200), title_fr: optional(200), topic: topic.optional(), region: region.optional() })
  .strict()
  .refine((v) => !("title_en" in v && "title_fr" in v) || v.title_en || v.title_fr, { message: ONE_TITLE, path: ["title_en"] });

const edition = z.object({ label: optional(60), text_date: isoDate.nullable().optional() }).strict();

const startUpload = z.object({ name: text(260).min(1), bytes: z.number().int().positive() }).strict();

const file = z
  .object({
    language: z.enum(rules.LANGUAGES).optional(),
    source_name: optional(200),
    source_url: webAddress,
    right_to_share: z.enum(rules.RIGHTS).nullable().optional(),
    permission_note: optional(500),
  })
  .strict();

/** Whether a scan is read, so it can be searched: false is Skip. */
const scan = z.object({ on: z.boolean() }).strict();

const fromDocument = z.object({ doc_id: z.string().guid() }).strict();

const colour = z.enum(rules.COLOURS);
const pageNo = z.number().int().min(1).max(20000);
const share = z.number().int().min(0).max(10000);

/** Words marked in a text by one person: what they say, and [page, left, top, width, height] of each line, in ten-thousandths of the page. */
const highlight = z
  .object({
    highlight_id: z.string().guid(),
    page: pageNo,
    colour,
    words: z.string().trim().min(1).max(rules.HIGHLIGHT_WORDS),
    areas: z.array(z.tuple([pageNo, share, share, share, share])).min(1).max(rules.HIGHLIGHT_AREAS),
    /** Theirs that this one covers: they go as it comes. */
    replaces: z.array(z.string().guid()).max(100).default([]),
  })
  .strict();

const recolour = z.object({ colour }).strict();

/** A question for Praxis AI: which page answers it? `within`: the text being read, asked first. */
const ask = z.object({ question: text(300).min(2), within: z.string().guid().optional() }).strict();

/** Ask to Read: these people, by this day; the whole text, or pages of one of its files. */
const askToRead = z
  .object({
    scope: z.enum(["included", "own"]),
    document_id: z.string().guid(),
    file_id: z.string().guid().optional(),
    page_from: pageNo.optional(),
    page_to: pageNo.optional(),
    user_ids: z.array(z.string().guid()).min(1, "Choose who should read it.").max(5000),
    due_on: isoDate,
    note: optional(1000),
  })
  .strict()
  .refine((v) => (v.file_id ? v.page_from && v.page_to : !v.page_from && !v.page_to), { message: "Give the first and the last page.", path: ["page_from"] })
  .refine((v) => !v.page_from || !v.page_to || v.page_to >= v.page_from, { message: "The last page comes after the first.", path: ["page_to"] });

/** `ask_again_by`: whoever had to read the edition it replaces is asked to read this one, by that day. */
const publish = z.preprocess((v) => v ?? {}, z.object({ ask_again_by: isoDate.optional() }).strict());

// Named exports: see common.js.
exports.askToRead = askToRead;
exports.publish = publish;
exports.create = create;
exports.change = change;
exports.edition = edition;
exports.startUpload = startUpload;
exports.file = file;
exports.scan = scan;
exports.fromDocument = fromDocument;
exports.highlight = highlight;
exports.recolour = recolour;
exports.ask = ask;
for (const [name, value] of Object.entries(rules)) exports[name] = value;
