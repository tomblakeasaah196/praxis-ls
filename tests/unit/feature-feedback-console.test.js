"use strict";

/**
 * Feature Feedback, the console's side (services/platform/feature-feedback):
 *   · Draft never fails for want of an AI: no vendor, a vendor that throws or
 *     a reply that is not a questionnaire all give the starter questions with
 *     `ai: false`; a good reply is cut to 5 questions, its dashes made commas,
 *     and a "choice" with one option becomes a written answer;
 *   · the tally adds ratings, yes and no, choices and written answers up;
 *   · once sent, the questions cannot change and a draft cannot be deleted;
 *     reopening one that closed on its date clears the date;
 *   · Send opens a draft, gives each organisation its link, and tells only
 *     the people not told before, by email only when the box is ticked;
 *   · the AI reading refuses with nobody's answers, and says so when no
 *     vendor answers.
 */

jest.mock("../../src/services/platform/db", () => ({ query: jest.fn() }));
jest.mock("../../src/services/ai/llm.service", () => ({ chat: jest.fn() }));
jest.mock("../../src/services/tenant/registry.service", () => ({
  workspaceOrigin: jest.fn(),
  resolveBySlug: jest.fn(),
  withTenantConnection: jest.fn(),
}));
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: jest.fn() }));
jest.mock("../../src/modules/help/help.service", () => ({
  forScreen: jest.fn(() => ({ sections: [{ title: "Mail", body: [{ v: "Read and send the company's mail." }] }] })),
}));

const platformDb = require("../../src/services/platform/db");
const llm = require("../../src/services/ai/llm.service");
const registry = require("../../src/services/tenant/registry.service");
const notifications = require("../../src/modules/notification/notification.service");
const service = require("../../src/services/platform/feature-feedback.service");
const { featureSurvey } = require("@praxis/shared");

const SURVEY_ID = "5a5a5a5a-0000-4000-8000-000000000001";
const TENANT_ID = "7e7e7e7e-0000-4000-8000-000000000001";
const AMA = "a0000000-0000-4000-8000-000000000001";
const KOFI = "a0000000-0000-4000-8000-000000000002";
const GONE = "a0000000-0000-4000-8000-000000000003";

const QUESTIONS = [
  { id: "q1", type: "rating", en: "How useful is Mail?", fr: "Quelle est l'utilité de Messagerie ?", options: [], required: true },
  { id: "q2", type: "yes_no", en: "Did you send mail this week?", fr: "Avez-vous envoyé du courrier cette semaine ?", options: [], required: true },
  {
    id: "q3",
    type: "choice",
    en: "Which part do you use most?",
    fr: "Quelle partie utilisez-vous le plus ?",
    options: [
      { en: "Inbox", fr: "Boîte de réception" },
      { en: "Templates", fr: "Modèles" },
    ],
    required: true,
  },
  { id: "q4", type: "text", en: "What would make it better?", fr: "Qu'est-ce qui l'améliorerait ?", options: [], required: true },
];

/** An in-memory platform database for one questionnaire and one organisation. */
let state;
function freshState(survey = {}) {
  state = {
    survey: {
      survey_id: SURVEY_ID,
      feature_route: "/comms/mail",
      feature_title: "Mail",
      feature_title_fr: "Messagerie",
      focus: "",
      title_en: "Mail: Your Feedback",
      title_fr: "Messagerie : votre avis",
      intro_en: "",
      intro_fr: "",
      questions: QUESTIONS,
      status: "DRAFT",
      closes_on: null,
      sent_at: null,
      drafted_by_ai: false,
      ...survey,
    },
    tenants: [{ tenant_id: TENANT_ID, slug: "acme-logistics", display_name: "Acme Logistics" }],
    targets: [],
    recipients: [],
    responses: [],
    audits: [],
    writes: [],
  };
  return state;
}

function route(sql, params = []) {
  const s = state.survey;
  if (sql.startsWith("SELECT fs.*")) {
    return { rows: s ? [{ ...s, state: s.state || s.status }] : [] };
  }
  if (sql.includes("FROM platform.feature_survey_target t")) {
    return {
      rows: state.targets.map((tenantId) => {
        const tn = state.tenants.find((t) => t.tenant_id === tenantId);
        return { tenant_id: tenantId, slug: tn.slug, name: tn.display_name };
      }),
    };
  }
  if (sql.includes("SELECT r.tenant_id, tn.slug AS tenant_slug")) return { rows: state.recipients };
  if (sql.includes("SELECT a.response_id")) return { rows: state.responses };
  if (sql.startsWith("SELECT tenant_id, slug, display_name FROM platform.tenant")) {
    return { rows: state.tenants.filter((t) => t.slug === params[0]) };
  }
  if (sql.startsWith("UPDATE platform.feature_survey SET status = 'OPEN', sent_at")) {
    s.status = "OPEN";
    s.sent_at = "2026-12-21T10:00:00Z";
    return { rows: [], rowCount: 1 };
  }
  if (sql.startsWith("INSERT INTO platform.feature_survey_target")) {
    if (!state.targets.includes(params[1])) state.targets.push(params[1]);
    return { rows: [], rowCount: 1 };
  }
  if (sql.includes("INSERT INTO platform.feature_survey_recipient")) {
    const [, tenantId, email, fullName, userId, emailed, language] = params;
    if (state.recipients.some((r) => r.tenant_id === tenantId && r.email === email)) return { rows: [], rowCount: 0 };
    state.recipients.push({ tenant_id: tenantId, tenant_slug: "acme-logistics", email, full_name: fullName, user_id: userId, emailed, language, answered: false });
    return { rows: [], rowCount: 1 };
  }
  if (sql.includes("SELECT r.tenant_id, tn.slug, r.email")) {
    return { rows: state.recipients.filter((r) => !r.answered).map((r) => ({ ...r, slug: r.tenant_slug })) };
  }
  if (sql.startsWith("UPDATE platform.feature_survey_recipient SET language")) {
    const hit = state.recipients.find((r) => r.tenant_id === params[1] && r.email === params[2]);
    if (!hit) return { rows: [], rowCount: 0 };
    hit.language = params[3];
    return { rows: [], rowCount: 1 };
  }
  if (sql.startsWith("INSERT INTO platform.platform_audit")) {
    state.audits.push({ action: params[1], ref: params[2], payload: params[3] });
    return { rows: [], rowCount: 1 };
  }
  state.writes.push({ sql, params });
  return { rows: [], rowCount: 1 };
}

const tenantClient = { query: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  freshState();
  platformDb.query.mockImplementation(async (sql, params) => route(sql, params));
  registry.workspaceOrigin.mockResolvedValue({ slug: "acme-logistics", origin: "https://acme-logistics.example.test" });
  registry.resolveBySlug.mockResolvedValue({ slug: "acme-logistics", tenant_id: TENANT_ID });
  registry.withTenantConnection.mockImplementation((meta, env, fn) => fn(tenantClient));
  tenantClient.query.mockResolvedValue({
    rows: [
      { user_id: AMA, full_name: "Ama Mensah", email: "ama@acme.test" },
      { user_id: KOFI, full_name: "Kofi Owusu", email: "kofi@acme.test" },
    ],
  });
  notifications.notify.mockResolvedValue(undefined);
});

describe("draft", () => {
  test("with no AI vendor, the starter questions, ready to send", async () => {
    llm.chat.mockResolvedValue({ provider: null, text: "" });
    const out = await service.draft({ feature_route: "/comms/mail" });
    expect(out.ai).toBe(false);
    expect(out.drafted_by_ai).toBe(false);
    expect(out.feature_title).toBe("Mail");
    expect(out.feature_title_fr).toBe("Messagerie");
    expect(out.title_en).toBe("Mail: Your Feedback");
    expect(featureSurvey.questions.safeParse(out.questions).success).toBe(true);
    expect(out.questions).toHaveLength(5);
  });

  test("a vendor that throws, or a reply that is not JSON, gives the starter questions too", async () => {
    llm.chat.mockRejectedValueOnce(new Error("timeout"));
    expect((await service.draft({ feature_route: "/comms/mail" })).ai).toBe(false);
    llm.chat.mockResolvedValueOnce({ provider: "openai", text: "Sorry, I cannot help with that." });
    expect((await service.draft({ feature_route: "/comms/mail" })).ai).toBe(false);
  });

  test("the AI's draft is grounded in the guide and the focus", async () => {
    llm.chat.mockResolvedValue({ provider: null, text: "" });
    await service.draft({ feature_route: "/comms/mail", focus: "Whether replies arrive" });
    const brief = llm.chat.mock.calls[0][0].messages[1].content;
    expect(brief).toContain("Feature: Mail (French: Messagerie), at /comms/mail.");
    expect(brief).toContain("What Praxis wants to learn: Whether replies arrive");
    expect(brief).toContain("Read and send the company's mail.");
  });

  test("a good reply is kept: at most 5 questions, no dashes, a one-option choice becomes words", async () => {
    const reply = {
      title_en: "Mail \u2014 Your Experience",
      title_fr: "Messagerie : votre expérience",
      intro_en: "One minute -- it goes to the Praxis team.",
      intro_fr: "Une minute, pour l'équipe Praxis.",
      questions: [
        { type: "rating", en: "How well does Mail work for you?", fr: "Messagerie vous convient-elle ?" },
        { type: "choice", en: "Which inbox do you use?", fr: "Quelle boîte utilisez-vous ?", options: [{ en: "Shared", fr: "Partagée" }] },
        { type: "yes_no", en: "Do replies arrive on time?", fr: "Les réponses arrivent-elles à temps ?" },
        { type: "sliders", en: "What slows you down?", fr: "Qu'est-ce qui vous ralentit ?" },
        { type: "text", en: "What would you change?", fr: "Que changeriez-vous ?" },
        { type: "text", en: "A sixth question?", fr: "Une sixième question ?" },
      ],
    };
    llm.chat.mockResolvedValue({ provider: "openai", text: "```json\n" + JSON.stringify(reply) + "\n```" });
    const out = await service.draft({ feature_route: "/comms/mail" });
    expect(out.ai).toBe(true);
    expect(out.drafted_by_ai).toBe(true);
    expect(out.title_en).toBe("Mail, Your Experience");
    expect(out.intro_en).toBe("One minute, it goes to the Praxis team.");
    expect(out.questions.map((q) => q.id)).toEqual(["q1", "q2", "q3", "q4", "q5"]);
    expect(out.questions.map((q) => q.type)).toEqual(["rating", "text", "yes_no", "text", "text"]);
    expect(out.questions[1].options).toEqual([]);
  });

  test("a screen that is not a feature is refused", async () => {
    await expect(service.draft({ feature_route: "/nowhere" })).rejects.toMatchObject({ code: "UNKNOWN_FEATURE", status: 422 });
  });

  test("record pages and public pages are not features", () => {
    service._internal.reset();
    const routes = service.features().map((f) => f.route);
    expect(routes).toContain("/comms/mail");
    expect(routes.some((r) => r.includes(":"))).toBe(false);
    expect(new Set(routes).size).toBe(routes.length);
  });
});

describe("tally", () => {
  test("adds each kind of answer up, and keeps who wrote what", () => {
    const responses = [
      { email: "ama@acme.test", full_name: "Ama Mensah", tenant_name: "Acme Logistics", lang: "en", answers: { q1: 5, q2: true, q3: 1, q4: "Faster search" } },
      { email: "kofi@acme.test", full_name: null, tenant_name: "Acme Logistics", lang: "fr", answers: { q1: 2, q2: false, q3: 1 } },
      { email: "efua@acme.test", full_name: "Efua", tenant_name: "Acme Logistics", lang: "en", answers: { q1: 4, q2: true, q3: 0, q4: "" } },
    ];
    const [rating, yesNo, choice, text] = service._internal.tally(QUESTIONS, responses);
    expect(rating).toMatchObject({ answered: 3, average: 3.7, spread: [0, 1, 0, 1, 1] });
    expect(yesNo).toMatchObject({ answered: 3, yes: 2, no: 1 });
    expect(choice).toMatchObject({ answered: 3, counts: [1, 2] });
    expect(text.answered).toBe(1);
    expect(text.texts).toEqual([
      { text: "Faster search", name: "Ama Mensah", email: "ama@acme.test", organisation: "Acme Logistics", lang: "en" },
    ]);
  });

  test("no answers yet: no average", () => {
    expect(service._internal.tally(QUESTIONS, [])[0]).toMatchObject({ answered: 0, average: null });
  });
});

describe("editing after it was sent", () => {
  test("the questions cannot change once sent", async () => {
    freshState({ status: "OPEN", sent_at: "2026-12-20T10:00:00Z" });
    await expect(service.update(SURVEY_ID, { questions: QUESTIONS })).rejects.toMatchObject({ code: "SURVEY_SENT", status: 409 });
  });

  test("but its titles can", async () => {
    freshState({ status: "OPEN", sent_at: "2026-12-20T10:00:00Z" });
    await service.update(SURVEY_ID, { title_en: "Mail \u2013 Tell Us" });
    const write = state.writes.find((w) => w.sql.startsWith("UPDATE platform.feature_survey SET"));
    expect(write.params).toContain("Mail, Tell Us");
    expect(state.audits.map((a) => a.action)).toContain("feedback.edited");
  });

  test("a draft cannot be opened without being sent", async () => {
    await expect(service.update(SURVEY_ID, { status: "OPEN" })).rejects.toMatchObject({ code: "SURVEY_NOT_SENT", status: 409 });
  });

  test("reopening one that closed on its date clears the date", async () => {
    freshState({ status: "OPEN", state: "CLOSED", sent_at: "2026-12-01T10:00:00Z", closes_on: "2026-12-10" });
    await service.update(SURVEY_ID, { status: "OPEN" });
    const write = state.writes.find((w) => w.sql.startsWith("UPDATE platform.feature_survey SET"));
    expect(write.sql).toContain("closes_on = NULL");
    expect(write.sql).toContain("closed_at = NULL");
  });

  test("a sent questionnaire is not deleted", async () => {
    freshState({ status: "CLOSED", sent_at: "2026-12-01T10:00:00Z" });
    await expect(service.remove(SURVEY_ID)).rejects.toMatchObject({ code: "SURVEY_SENT", status: 409 });
  });
});

const LINK = `https://acme-logistics.example.test/support?survey=${SURVEY_ID}`;

describe("send", () => {
  test("opens the draft, links the organisation and tells only the people not told before, in their language", async () => {
    state.recipients.push({ tenant_id: TENANT_ID, tenant_slug: "acme-logistics", email: "ama@acme.test", user_id: AMA, emailed: true, language: "en", answered: false });
    const out = await service.send(
      SURVEY_ID,
      {
        organisations: [
          { slug: "acme-logistics", people: [{ user_id: AMA, language: "en" }, { user_id: KOFI, language: "fr" }, { user_id: GONE, language: "en" }] },
        ],
        email: false,
      },
      { platform_user_id: "p0000000-0000-4000-8000-000000000001", full_name: "Praxis" },
    );
    expect(state.survey.status).toBe("OPEN");
    expect(state.targets).toEqual([TENANT_ID]);
    expect(out.sent).toEqual([{ slug: "acme-logistics", name: "Acme Logistics", link: LINK, invited: 1, told: 1, not_found: 1 }]);
    expect(state.recipients.find((r) => r.user_id === KOFI).language).toBe("fr");
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    const [, n] = notifications.notify.mock.calls[0];
    expect(n).toMatchObject({
      userId: KOFI,
      category: "comms",
      url: `/support?survey=${SURVEY_ID}`,
      entityRef: `feature_survey:${SURVEY_ID}`,
      forceEmail: false,
      mail: null,
    });
    // Kofi was asked in French: the bell says so in French, and only in French.
    expect(n.title).toBe("Votre avis sur Messagerie, s'il vous plaît");
    expect(n.body).toBe("Messagerie\u00a0: votre avis\u00a0: 4 questions courtes, environ 2 minutes.");
    expect(state.audits.map((a) => a.action)).toContain("feedback.sent");
  });

  test("emails the people named, with the link, the questions and the last day, in their language", async () => {
    freshState({ closes_on: "2026-12-31" });
    await service.send(SURVEY_ID, { organisations: [{ slug: "acme-logistics", people: [{ user_id: AMA, language: "en" }] }], email: true });
    const [, n] = notifications.notify.mock.calls[0];
    expect(n.forceEmail).toBe(true);
    expect(n.title).toBe("Your feedback on Mail, please");
    expect(n.mail).toMatchObject({
      lang: "en",
      subject: "Your feedback on Mail, in a minute or two",
      action: { href: LINK, label: "Answer the Questions" },
    });
    expect(n.mail.lead[0]).toBe("Hi Ama,");
    expect(n.mail.facts).toEqual(expect.arrayContaining([{ label: "Open until", value: "31 December 2026" }]));
    expect(n.mail.list.items).toEqual([
      "How useful is Mail? (a rating from 1 to 5)",
      "Did you send mail this week? (yes or no)",
      "Which part do you use most? (one of 2 answers)",
      "What would make it better? (in your own words)",
    ]);
    expect(n.mail.text).toContain(LINK);
  });

  test("an organisation with nobody named still gets its link", async () => {
    const out = await service.send(SURVEY_ID, { organisations: [{ slug: "acme-logistics", people: [] }] });
    expect(out.sent[0]).toMatchObject({ invited: 0, told: 0, link: LINK });
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(registry.withTenantConnection).not.toHaveBeenCalled();
  });

  test("a closed questionnaire is not sent", async () => {
    freshState({ status: "CLOSED", sent_at: "2026-12-01T10:00:00Z" });
    await expect(service.send(SURVEY_ID, { organisations: [{ slug: "acme-logistics" }] })).rejects.toMatchObject({
      code: "SURVEY_CLOSED",
      status: 409,
    });
  });

  test("an organisation that is unknown is refused", async () => {
    await expect(service.send(SURVEY_ID, { organisations: [{ slug: "nobody-here" }] })).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });
  });
});

describe("remind", () => {
  test("sends each person waiting the full email in their language, and the organisation's for someone named before languages", async () => {
    freshState({ status: "OPEN", sent_at: "2026-12-21T10:00:00Z" });
    state.targets.push(TENANT_ID);
    state.recipients.push(
      { tenant_id: TENANT_ID, tenant_slug: "acme-logistics", email: "ama@acme.test", full_name: "Ama Mensah", user_id: AMA, emailed: true, language: "en", answered: false },
      { tenant_id: TENANT_ID, tenant_slug: "acme-logistics", email: "kofi@acme.test", full_name: "Kofi Owusu", user_id: KOFI, emailed: true, language: null, answered: false },
    );
    tenantClient.query.mockImplementation(async (sql) =>
      sql.includes("corporate_entity") ? { rows: [{ default_language: "fr" }] } : { rows: [] },
    );
    const out = await service.remind(SURVEY_ID);
    expect(out).toEqual({ reminded: 2, waiting: 2 });
    const byUser = Object.fromEntries(notifications.notify.mock.calls.map(([, n]) => [n.userId, n]));
    expect(byUser[AMA].mail).toMatchObject({ lang: "en", subject: "A reminder about your feedback on Mail", action: { href: LINK } });
    expect(byUser[KOFI].mail).toMatchObject({ lang: "fr", subject: "Un petit rappel pour votre avis sur Messagerie", action: { href: LINK } });
    expect(byUser[KOFI].title).toBe("Rappel\u00a0: votre avis sur Messagerie");
  });
});

describe("the language of one person", () => {
  test("is changed for someone named, and refused for someone who was not", async () => {
    state.recipients.push({ tenant_id: TENANT_ID, tenant_slug: "acme-logistics", email: "kofi@acme.test", user_id: KOFI, emailed: true, language: null, answered: false });
    await service.setLanguage(SURVEY_ID, { organisation: "acme-logistics", email: "kofi@acme.test", language: "en" });
    expect(state.recipients[0].language).toBe("en");
    expect(state.audits.map((a) => a.action)).toContain("feedback.language");
    await expect(
      service.setLanguage(SURVEY_ID, { organisation: "acme-logistics", email: "nobody@acme.test", language: "fr" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });
});

describe("the AI reading", () => {
  test("refuses with no answers", async () => {
    freshState({ status: "OPEN", sent_at: "2026-12-20T10:00:00Z" });
    await expect(service.summarise(SURVEY_ID)).rejects.toMatchObject({ code: "NO_ANSWERS", status: 409 });
  });

  test("says so when no AI vendor answers", async () => {
    freshState({ status: "OPEN", sent_at: "2026-12-20T10:00:00Z" });
    state.responses.push({ tenant_id: TENANT_ID, tenant_name: "Acme Logistics", email: "ama@acme.test", full_name: "Ama Mensah", lang: "en", answers: { q1: 4 } });
    llm.chat.mockResolvedValue({ provider: null, text: "" });
    await expect(service.summarise(SURVEY_ID)).rejects.toMatchObject({ code: "AI_UNAVAILABLE", status: 503 });
  });

  test("stores the reading without names, one line per point", async () => {
    freshState({ status: "OPEN", sent_at: "2026-12-20T10:00:00Z" });
    state.responses.push({ tenant_id: TENANT_ID, tenant_name: "Acme Logistics", email: "ama@acme.test", full_name: "Ama Mensah", lang: "en", answers: { q1: 4, q4: "Faster search" } });
    llm.chat.mockResolvedValue({ provider: "openai", text: "• Liked \u2014 mostly\n• Wants faster search" });
    const out = await service.summarise(SURVEY_ID);
    expect(out.summary).toBe("• Liked, mostly\n• Wants faster search");
    expect(out.summary_count).toBe(1);
    const brief = llm.chat.mock.calls[0][0].messages[1].content;
    expect(brief).toContain("[Acme Logistics] Faster search");
    expect(brief).not.toContain("Ama Mensah");
    expect(brief).not.toContain("ama@acme.test");
  });
});
