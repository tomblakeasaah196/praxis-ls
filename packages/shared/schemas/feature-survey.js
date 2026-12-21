"use strict";
/**
 * Feature Feedback (platform migration 0149): a short questionnaire about one
 * feature, written in the console and answered on the tenant's Support &
 * Feedback page. One definition of a question, a questionnaire and an answer
 * sheet for the console's API, the tenant's API and the tenant's answer form,
 * so the form refuses exactly what POST /support/surveys/:id/responses refuses.
 *
 *   console  POST /api/platform/feedback/surveys            a draft (`survey`)
 *            PATCH /api/platform/feedback/surveys/:id       its changes (`surveyPatch`)
 *            POST /api/platform/feedback/surveys/:id/send   organisations and people (`send`)
 *   tenant   POST /api/tenant/support/surveys/:id/responses an answer sheet (`response`)
 *            POST /api/tenant/support/surveys/:id/forward   colleagues (`forward`)
 *
 * Every question is written in English AND French; the reader sees the one
 * their app is set to (owner's decision 4, 21/12/2026).
 */
const { z } = require("zod");

/** The four kinds of answer (owner's decision 3): the AI picks, Praxis edits. */
const QUESTION_TYPES = Object.freeze(["rating", "yes_no", "choice", "text"]);

const LIMITS = Object.freeze({
  questions: 5,
  options: 6,
  question: 240,
  option: 80,
  title: 120,
  intro: 400,
  focus: 600,
  route: 300,
  text: 2000,
  organisations: 50,
  people: 200,
  forward: 20,
});

const QUESTION_ID = /^q[1-9]$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const words = (max) => z.string().trim().min(1).max(max);

const option = z.object({ en: words(LIMITS.option), fr: words(LIMITS.option) });

const question = z
  .object({
    id: z.string().regex(QUESTION_ID, "Not a question id."),
    type: z.enum(QUESTION_TYPES),
    en: z.string().trim().min(3).max(LIMITS.question),
    fr: z.string().trim().min(3).max(LIMITS.question),
    options: z.array(option).max(LIMITS.options).optional().default([]),
    required: z.boolean().optional().default(true),
  })
  .superRefine((q, ctx) => {
    if (q.type === "choice" && q.options.length < 2) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "A choice needs at least two options." });
    }
    if (q.type !== "choice" && q.options.length) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "Only a choice has options." });
    }
  });

const questions = z
  .array(question)
  .min(1, "Ask at least one question.")
  .max(LIMITS.questions, `At most ${LIMITS.questions} questions.`)
  .superRefine((list, ctx) => {
    const seen = new Set();
    list.forEach((q, i) => {
      if (seen.has(q.id)) ctx.addIssue({ code: "custom", path: [i, "id"], message: "Two questions share an id." });
      seen.add(q.id);
    });
  });

const route = z.string().trim().min(1).max(LIMITS.route).regex(/^\//, "Not a screen address.");

/** POST /feedback/drafts: the feature, and what Praxis wants to learn about it. */
const draftRequest = z.object({
  feature_route: route,
  focus: z.string().trim().max(LIMITS.focus).optional().default(""),
});

const surveyFields = {
  feature_route: route,
  focus: z.string().trim().max(LIMITS.focus).optional().default(""),
  title_en: z.string().trim().min(3).max(LIMITS.title),
  title_fr: z.string().trim().min(3).max(LIMITS.title),
  intro_en: z.string().trim().max(LIMITS.intro).optional().default(""),
  intro_fr: z.string().trim().max(LIMITS.intro).optional().default(""),
  questions,
  closes_on: z.string().regex(DAY, "Not a day.").nullable().optional().default(null),
  drafted_by_ai: z.boolean().optional().default(false),
};

/** POST /feedback/surveys: a questionnaire, saved as a draft. */
const survey = z.object(surveyFields);

/**
 * PATCH /feedback/surveys/:id. Every field optional; the service refuses a
 * change to the questions once the questionnaire has been sent.
 */
const surveyPatch = z
  .object({
    title_en: surveyFields.title_en.optional(),
    title_fr: surveyFields.title_fr.optional(),
    intro_en: z.string().trim().max(LIMITS.intro).optional(),
    intro_fr: z.string().trim().max(LIMITS.intro).optional(),
    focus: z.string().trim().max(LIMITS.focus).optional(),
    questions: questions.optional(),
    closes_on: z.string().regex(DAY, "Not a day.").nullable().optional(),
    status: z.enum(["OPEN", "CLOSED"]).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change.");

const uuid = z.string().guid();

/**
 * POST /feedback/surveys/:id/send: the organisations, and in each the people
 * to tell by name. An organisation with no people still gets the link.
 */
const send = z.object({
  organisations: z
    .array(
      z.object({
        slug: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,62}$/, "Not an organisation."),
        user_ids: z.array(uuid).max(LIMITS.people).optional().default([]),
      }),
    )
    .min(1, "Pick at least one organisation.")
    .max(LIMITS.organisations),
  email: z.boolean().optional().default(true),
});

/** POST /support/surveys/:id/forward: colleagues of the same organisation. */
const forward = z.object({
  user_ids: z.array(uuid).min(1, "Pick at least one colleague.").max(LIMITS.forward),
});

const answer = z.union([z.number().int(), z.boolean(), z.string().max(LIMITS.text)]);

/** POST /support/surveys/:id/responses: the answers, keyed by question id. */
const response = z.object({
  lang: z.enum(["en", "fr"]).optional().default("en"),
  answers: z.record(z.string().regex(QUESTION_ID), answer.nullable()),
});

/** An answer that says nothing: no value, or only spaces. */
const blank = (v) => v === null || v === undefined || (typeof v === "string" && !v.trim());

/**
 * What is wrong with these answers to these questions, keyed by question id,
 * in the reader's language. Empty when the sheet can be sent. The form shows
 * each message under its question; the API refuses the sheet with them.
 */
function answerProblems(qs, answers, lang = "en") {
  const fr = lang === "fr";
  const problems = {};
  const given = answers || {};
  for (const q of qs || []) {
    const v = given[q.id];
    if (blank(v)) {
      if (q.required !== false) problems[q.id] = fr ? "Répondez à cette question." : "Answer this question.";
      continue;
    }
    if (q.type === "rating" && !(Number.isInteger(v) && v >= 1 && v <= 5)) {
      problems[q.id] = fr ? "Choisissez une note de 1 à 5." : "Pick a rating from 1 to 5.";
    } else if (q.type === "yes_no" && typeof v !== "boolean") {
      problems[q.id] = fr ? "Répondez oui ou non." : "Answer yes or no.";
    } else if (q.type === "choice" && !(Number.isInteger(v) && v >= 0 && v < (q.options || []).length)) {
      problems[q.id] = fr ? "Choisissez une des réponses." : "Pick one of the answers.";
    } else if (q.type === "text" && typeof v !== "string") {
      problems[q.id] = fr ? "Écrivez votre réponse." : "Write your answer.";
    }
  }
  return problems;
}

/** The answers kept: only those to these questions, blanks dropped, text trimmed. */
function keptAnswers(qs, answers) {
  const out = {};
  const given = answers || {};
  for (const q of qs || []) {
    const v = given[q.id];
    if (blank(v)) continue;
    out[q.id] = typeof v === "string" ? v.trim() : v;
  }
  return out;
}

/** The question in the reader's language, falling back to English. */
const textOf = (item, lang) => (item ? (lang === "fr" && item.fr) || item.en || "" : "");

module.exports = {
  QUESTION_TYPES,
  LIMITS,
  QUESTION_ID,
  option,
  question,
  questions,
  draftRequest,
  survey,
  surveyPatch,
  send,
  forward,
  response,
  answerProblems,
  keptAnswers,
  textOf,
};
