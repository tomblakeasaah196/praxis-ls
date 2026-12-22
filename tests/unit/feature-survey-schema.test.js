"use strict";

/**
 * Feature Feedback (platform 0149): the one definition of a questionnaire and
 * an answer sheet that the console API, the tenant API and the tenant's answer
 * form all use (@praxis/shared). What this proves:
 *   · at most 5 questions, each id unique, a choice with at least two options
 *     and only a choice with options;
 *   · a PATCH with nothing in it is refused;
 *   · `answerProblems` names each missing or wrong answer in the reader's
 *     language, and lets an optional question go blank;
 *   · `keptAnswers` keeps only answers to these questions, trimmed, blanks out.
 */

const { featureSurvey } = require("@praxis/shared");

const q = (id, type, extra = {}) => ({ id, type, en: `Question ${id}?`, fr: `Question ${id} ?`, ...extra });
const choice = (id, n = 3) =>
  q(id, "choice", { options: Array.from({ length: n }, (_, k) => ({ en: `Option ${k + 1}`, fr: `Option ${k + 1}` })) });

describe("feature survey questions", () => {
  test("a mixed questionnaire of five passes, with required defaulting to true", () => {
    const out = featureSurvey.questions.safeParse([q("q1", "rating"), q("q2", "yes_no"), choice("q3"), q("q4", "text"), q("q5", "text")]);
    expect(out.success).toBe(true);
    expect(out.data.every((x) => x.required === true)).toBe(true);
    expect(out.data[0].options).toEqual([]);
  });

  test("six questions are refused", () => {
    const six = ["q1", "q2", "q3", "q4", "q5", "q6"].map((id) => q(id, "text"));
    expect(featureSurvey.questions.safeParse(six).success).toBe(false);
  });

  test("no question at all is refused", () => {
    expect(featureSurvey.questions.safeParse([]).success).toBe(false);
  });

  test("two questions with one id are refused", () => {
    const out = featureSurvey.questions.safeParse([q("q1", "text"), q("q1", "rating")]);
    expect(out.success).toBe(false);
    expect(out.error.issues.map((i) => i.message)).toContain("Two questions share an id.");
  });

  test("a choice needs two options, and only a choice has options", () => {
    expect(featureSurvey.question.safeParse(choice("q1", 1)).success).toBe(false);
    expect(featureSurvey.question.safeParse(choice("q1", 2)).success).toBe(true);
    expect(featureSurvey.question.safeParse(q("q1", "rating", { options: [{ en: "A", fr: "A" }] })).success).toBe(false);
  });

  test("an id is q1 to q9", () => {
    expect(featureSurvey.question.safeParse(q("x1", "text")).success).toBe(false);
    expect(featureSurvey.question.safeParse(q("q0", "text")).success).toBe(false);
  });

  test("an unknown kind is refused", () => {
    expect(featureSurvey.question.safeParse(q("q1", "slider")).success).toBe(false);
  });
});

describe("feature survey patch and send", () => {
  test("an empty patch is refused", () => {
    expect(featureSurvey.surveyPatch.safeParse({}).success).toBe(false);
    expect(featureSurvey.surveyPatch.safeParse({ status: "CLOSED" }).success).toBe(true);
  });

  test("a patch cannot set a questionnaire back to draft", () => {
    expect(featureSurvey.surveyPatch.safeParse({ status: "DRAFT" }).success).toBe(false);
  });

  test("a closing day is a day", () => {
    expect(featureSurvey.surveyPatch.safeParse({ closes_on: "31/12/2026" }).success).toBe(false);
    expect(featureSurvey.surveyPatch.safeParse({ closes_on: "2026-12-31" }).success).toBe(true);
    expect(featureSurvey.surveyPatch.safeParse({ closes_on: null }).success).toBe(true);
  });

  const ONE = "11111111-1111-4111-8111-111111111111";

  test("send needs an organisation, emails by default and people are optional", () => {
    expect(featureSurvey.send.safeParse({ organisations: [] }).success).toBe(false);
    const out = featureSurvey.send.safeParse({ organisations: [{ slug: "acme-logistics" }] });
    expect(out.success).toBe(true);
    expect(out.data.email).toBe(true);
    expect(out.data.organisations[0].people).toEqual([]);
  });

  test("each person sent to is asked in English or French, once", () => {
    const send = (people) => featureSurvey.send.safeParse({ organisations: [{ slug: "acme-logistics", people }] }).success;
    expect(send([{ user_id: ONE, language: "fr" }])).toBe(true);
    expect(send([{ user_id: ONE }])).toBe(false);
    expect(send([{ user_id: ONE, language: "de" }])).toBe(false);
    expect(send([{ user_id: ONE, language: "fr" }, { user_id: ONE, language: "en" }])).toBe(false);
  });

  test("forward needs one to twenty colleagues by id, each with a language", () => {
    expect(featureSurvey.forward.safeParse({ people: [] }).success).toBe(false);
    expect(featureSurvey.forward.safeParse({ people: [{ user_id: "not-a-uuid", language: "fr" }] }).success).toBe(false);
    expect(featureSurvey.forward.safeParse({ people: [{ user_id: ONE }] }).success).toBe(false);
    expect(featureSurvey.forward.safeParse({ people: [{ user_id: ONE, language: "en" }] }).success).toBe(true);
  });

  test("one person's language is changed by organisation and email", () => {
    const ok = { organisation: "acme-logistics", email: "kofi@acme.test", language: "fr" };
    expect(featureSurvey.recipientLanguage.safeParse(ok).success).toBe(true);
    expect(featureSurvey.recipientLanguage.safeParse({ ...ok, email: "kofi" }).success).toBe(false);
    expect(featureSurvey.recipientLanguage.safeParse({ ...ok, language: "es" }).success).toBe(false);
  });
});

describe("answerProblems and keptAnswers", () => {
  const qs = [q("q1", "rating"), q("q2", "yes_no"), choice("q3"), q("q4", "text", { required: false }), q("q5", "text")];

  test("a full sheet has no problem", () => {
    expect(featureSurvey.answerProblems(qs, { q1: 4, q2: false, q3: 0, q5: "Faster search" })).toEqual({});
  });

  test("each missing or wrong answer is named under its question, in English", () => {
    const out = featureSurvey.answerProblems(qs, { q1: 6, q2: "yes", q3: 3, q5: "   " });
    expect(out).toEqual({
      q1: "Pick a rating from 1 to 5.",
      q2: "Answer yes or no.",
      q3: "Pick one of the answers.",
      q5: "Answer this question.",
    });
  });

  test("and in French for a French reader", () => {
    const out = featureSurvey.answerProblems(qs, { q1: 0 }, "fr");
    expect(out.q1).toBe("Choisissez une note de 1 à 5.");
    expect(out.q2).toBe("Répondez à cette question.");
  });

  test("an optional question may stay blank, but a wrong answer to it is still wrong", () => {
    expect(featureSurvey.answerProblems(qs, { q1: 3, q2: true, q3: 1, q5: "ok" }).q4).toBeUndefined();
    expect(featureSurvey.answerProblems(qs, { q1: 3, q2: true, q3: 1, q4: 7, q5: "ok" }).q4).toBe("Write your answer.");
  });

  test("keptAnswers drops blanks and answers to other questions, and trims text", () => {
    expect(featureSurvey.keptAnswers(qs, { q1: 5, q4: "  ", q5: "  More filters ", q9: "stray" })).toEqual({ q1: 5, q5: "More filters" });
  });

  test("textOf reads the reader's language and falls back to English", () => {
    expect(featureSurvey.textOf({ en: "Hello", fr: "Bonjour" }, "fr")).toBe("Bonjour");
    expect(featureSurvey.textOf({ en: "Hello", fr: "" }, "fr")).toBe("Hello");
    expect(featureSurvey.textOf(null, "en")).toBe("");
  });
});
