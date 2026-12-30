"use strict";
/**
 * Praxis AI's door into Learning: `find_in_learning` (owner, 29/12/2026).
 *
 * IT FINDS THE PAGE. It opens the right one and shows the sentence; it does not
 * interpret or explain the law, and `how_to_answer` says so beside what was
 * found. The sentence is cut from the page by reference.find.js, never written
 * by a model.
 *
 * OPEN TO EVERY SIGNED-IN PERSON, as Learning itself is: everyone in the company
 * reads every text on the shelf, so there is no module to ask (`selfGated`, as
 * `search_help`). With nobody behind it, it finds nothing.
 *
 * A read: what is on the shelf is changed by people, from the Library.
 */
const { z } = require("zod");
const { appLanguage } = require("../../../shared/notifications/mail/language");
const { findPages } = require("./reference.find");

/** The rule for a page that is hard to read, or a scan, only when one was found: told of every page, the assistant called a clean text a scan. */
const howToAnswer = (pages) =>
  "You found the page; you do not explain the law. Give the sentence exactly as written here, in quotation marks and in its own language, "
  + "then link [the document, page N](link). Add no meaning, advice, calculation or conclusion of your own, and nothing about the law from memory. "
  + (pages.some((p) => !p.sentence && !p.check_figures) ? "`sentence` missing: that page is hard to read, so say it is on that page and link it, without quoting. " : "")
  + (pages.some((p) => p.check_figures) ? "`check_figures`: that page, and no other, is a scan, so give no figure and no date of it; say it is on that page, link it, and say that the figures are to be checked on the page itself. " : "")
  + "Asked what it means or what to do: say that you only show where the text says it, and that a qualified person can explain it.";
const NOTHING_FOUND = "No page of Learning answers this. Say so, and do not answer from memory what a law says. They can open Learning (/library/learning) and search a text themselves.";

const oneLine = (text) => String(text || "").replace(/\s+/g, " ").trim().slice(0, 300);

async function findInLearning(client, payload, caller) {
  const question = oneLine(payload && payload.question);
  const other = oneLine(payload && payload.other_language) || null;
  if (!caller || !caller.user_id || question.length < 2) return { pages: [] };
  const lang = await appLanguage(client, caller.user_id);
  const pages = await findPages((fn) => fn(client), { question, other, lang });
  return {
    pages: pages.map((p) => ({
      document: (lang === "fr" ? p.title_fr || p.title_en : p.title_en || p.title_fr) + (p.edition ? `, ${p.edition}` : ""),
      page: p.page,
      ...(p.chapter ? { chapter: p.chapter } : {}),
      ...(p.sentence ? { sentence: p.sentence } : {}),
      ...(p.check_figures ? { check_figures: true } : {}),
      link: p.link,
      _shown: p.shown,
    })),
    how_to_answer: pages.length ? howToAnswer(pages) : NOTHING_FOUND,
  };
}

module.exports = {
  entity: "reference",
  module_key: null,
  reads: [
    {
      key: "find_in_learning",
      service: findInLearning,
      schema: z.object({
        question: z.string().min(2).max(300).describe("The question in the person's own words and language, with the article number or the name of the law when they gave one."),
        other_language: z.string().max(300).optional().describe(
          "ALWAYS give it: the same question in the other language, in French when `question` is in English and in English when it is in French, in the words a law uses "
          + "(temporary admission: admission temporaire; bill of lading: connaissement). Half of the laws exist in French only and are found by these words.",
        ),
      }),
      permission: { selfGated: true },
      describe:
        "Which page of a law, a code, an OHADA act, a regulation or one of the company's own reference texts in Learning answers a question, with the sentence as it is written there: "
        + "customs, tax, accounting, transport, labour and business law. Use it for any question about what a law or an official text says, requires or allows, and for an article by its number. It finds the page; it does not explain the law.",
    },
  ],
  writes: [],
  findInLearning,
};
