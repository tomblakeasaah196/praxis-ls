"use strict";

/**
 * Feature Feedback, the tenant's side (modules/dashboard/support):
 *   · a questionnaire not sent to the caller's organisation, or still a draft,
 *     is "not found", whatever its id;
 *   · a closed one takes no answer; an incomplete sheet is refused with each
 *     problem under its question id, in the reader's language;
 *   · a good sheet is stored as `keptAnswers` (blanks out, text trimmed);
 *   · only the CEO or an admin role may forward, and the screen is told so;
 *   · forwarding tells only colleagues not told before, never the forwarder,
 *     by bell, push and email.
 */

jest.mock("../../src/services/platform/db", () => ({ query: jest.fn() }));
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: jest.fn() }));
jest.mock("../../src/services/tenant/registry.service", () => ({
  workspaceOrigin: jest.fn(async () => ({ slug: "acme-logistics", origin: "https://acme-logistics.example.test" })),
}));

const platformDb = require("../../src/services/platform/db");
const notifications = require("../../src/modules/notification/notification.service");
const surveys = require("../../src/modules/dashboard/support/feature-survey.service");
const controller = require("../../src/modules/dashboard/support/support.controller");

const SURVEY_ID = "5a5a5a5a-0000-4000-8000-000000000001";
const TENANT_ID = "7e7e7e7e-0000-4000-8000-000000000001";
const ME = { user_id: "a0000000-0000-4000-8000-000000000001", email: "ama@acme.test", is_ceo: false };
const KOFI = "a0000000-0000-4000-8000-000000000002";
const EFUA = "a0000000-0000-4000-8000-000000000003";

const QUESTIONS = [
  { id: "q1", type: "rating", en: "How useful is Mail?", fr: "Quelle est l'utilité de Messagerie ?", options: [], required: true },
  { id: "q2", type: "text", en: "What would make it better?", fr: "Qu'est-ce qui l'améliorerait ?", options: [], required: false },
];

const sentHere = (over = {}) => ({
  survey_id: SURVEY_ID,
  feature_title: "Mail",
  feature_title_fr: "Messagerie",
  title_en: "Mail: Your Feedback",
  title_fr: "Messagerie : votre avis",
  state: "OPEN",
  questions: QUESTIONS,
  answers: null,
  ...over,
});

let survey;
let recipients;
let stored;

beforeEach(() => {
  jest.clearAllMocks();
  survey = sentHere();
  recipients = [];
  stored = null;
  platformDb.query.mockImplementation(async (sql, params) => {
    if (sql.includes("FROM platform.feature_survey fs") && sql.includes("fs.survey_id = $3")) {
      return { rows: survey && params[0] === TENANT_ID ? [survey] : [] };
    }
    if (sql.startsWith("INSERT INTO platform.feature_survey_response")) {
      stored = { lang: params[4], answers: JSON.parse(params[5]) };
      return { rows: [{ submitted_at: "2026-12-21T10:00:00Z", updated_at: "2026-12-21T10:00:00Z", ...stored }] };
    }
    if (sql.includes("INSERT INTO platform.feature_survey_recipient")) {
      if (recipients.includes(params[2])) return { rows: [], rowCount: 0 };
      recipients.push(params[2]);
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  notifications.notify.mockResolvedValue(undefined);
});

describe("reading", () => {
  test("a questionnaire sent elsewhere, or a draft, is not found", async () => {
    await expect(surveys.get("another-tenant", ME.email, SURVEY_ID)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    survey = null;
    await expect(surveys.get(TENANT_ID, ME.email, SURVEY_ID)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });

  test("the read never asks for a draft", async () => {
    await surveys.get(TENANT_ID, ME.email, SURVEY_ID);
    const [sql] = platformDb.query.mock.calls[0];
    expect(sql).toContain("fs.status <> 'DRAFT'");
  });
});

describe("answering", () => {
  test("a closed questionnaire takes no answer", async () => {
    survey = sentHere({ state: "CLOSED" });
    await expect(surveys.respond(TENANT_ID, { email: ME.email }, SURVEY_ID, { answers: { q1: 4 } })).rejects.toMatchObject({
      code: "SURVEY_CLOSED",
      status: 409,
    });
  });

  test("an incomplete sheet is refused with each problem, in the reader's language", async () => {
    await expect(
      surveys.respond(TENANT_ID, { email: ME.email }, SURVEY_ID, { lang: "fr", answers: { q1: 9 } }),
    ).rejects.toMatchObject({ code: "ANSWERS_INCOMPLETE", status: 422, details: { q1: "Choisissez une note de 1 à 5." } });
    expect(stored).toBeNull();
  });

  test("a good sheet is stored with blanks dropped and text trimmed", async () => {
    const out = await surveys.respond(TENANT_ID, { email: ME.email, fullName: "Ama Mensah" }, SURVEY_ID, {
      lang: "fr",
      answers: { q1: 4, q2: "  Plus de filtres  " },
    });
    expect(stored).toEqual({ lang: "fr", answers: { q1: 4, q2: "Plus de filtres" } });
    expect(out).toMatchObject({ survey_id: SURVEY_ID, lang: "fr", answers: { q1: 4, q2: "Plus de filtres" } });
  });

  test("nobody signed in cannot answer", async () => {
    await expect(surveys.respond(TENANT_ID, { email: null }, SURVEY_ID, { answers: { q1: 4 } })).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
      status: 401,
    });
  });
});

describe("who may forward", () => {
  const identity = (admin) => ({ query: jest.fn(async () => ({ rows: [{ admin }] })) });

  test("the CEO may, without asking the roles", async () => {
    const c = identity(false);
    expect(await surveys.isAdmin(c, { ...ME, is_ceo: true })).toBe(true);
    expect(c.query).not.toHaveBeenCalled();
  });

  test("an admin role may, anyone else may not", async () => {
    expect(await surveys.isAdmin(identity(true), ME)).toBe(true);
    expect(await surveys.isAdmin(identity(false), ME)).toBe(false);
    expect(await surveys.isAdmin(identity(true), null)).toBe(false);
  });

  const call = async (handler, req) => {
    const res = { json: jest.fn(), status: jest.fn(() => res) };
    const next = jest.fn();
    await handler(req, res, next);
    return { res, next };
  };
  const reqFor = (admin, extra = {}) => ({
    tenant: { tenant_id: TENANT_ID },
    user: ME,
    params: { id: SURVEY_ID },
    query: {},
    body: {},
    identityDb: (fn) => fn(identity(admin)),
    ...extra,
  });

  test("a colleague who is not an admin is refused the picker and the forward", async () => {
    for (const handler of [controller.surveyColleagues, controller.surveyForward]) {
      const { res, next } = await call(handler, reqFor(false, { body: { people: [{ user_id: KOFI, language: "fr" }] } }));
      expect(res.json).not.toHaveBeenCalled();
      expect(next.mock.calls[0][0]).toMatchObject({ code: "PERMISSION_DENIED", status: 403 });
    }
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  test("the screen is told whether Forward will work", async () => {
    let { res } = await call(controller.surveyGet, reqFor(true));
    expect(res.json.mock.calls[0][0].data.can_forward).toBe(true);
    ({ res } = await call(controller.surveyGet, reqFor(false)));
    expect(res.json.mock.calls[0][0].data.can_forward).toBe(false);
    survey = sentHere({ state: "CLOSED" });
    ({ res } = await call(controller.surveyGet, reqFor(true)));
    expect(res.json.mock.calls[0][0].data.can_forward).toBe(false);
  });
});

describe("forwarding", () => {
  const people = {
    query: jest.fn(async () => ({
      rows: [
        { user_id: ME.user_id, full_name: "Ama Mensah", email: ME.email },
        { user_id: KOFI, full_name: "Kofi Owusu", email: "kofi@acme.test" },
        { user_id: EFUA, full_name: "Efua Boateng", email: "efua@acme.test" },
      ],
    })),
  };

  const asked = (ids, language = "fr") => ids.map((user_id) => ({ user_id, language }));

  test("tells only the colleagues not told before, never the forwarder, in the language picked for each", async () => {
    recipients.push("efua@acme.test");
    const out = await surveys.forward(people, TENANT_ID, ME, SURVEY_ID, [...asked([ME.user_id, KOFI]), ...asked([EFUA], "en")], {
      forwarderName: "Ama Mensah",
    });
    expect(out).toEqual({ forwarded: 1, told: 1, already: 2 });
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    const [client, n] = notifications.notify.mock.calls[0];
    expect(client).toBe(people);
    expect(n).toMatchObject({
      userId: KOFI,
      forceEmail: true,
      category: "comms",
      url: `/support?survey=${SURVEY_ID}`,
      title: "Ama Mensah vous transmet un questionnaire sur Messagerie",
      ctx: { env: "live" },
    });
    // The email carries the link to the questionnaire and its questions, in French.
    expect(n.mail).toMatchObject({
      lang: "fr",
      subject: "Ama Mensah vous demande votre avis sur Messagerie",
      action: { href: `https://acme-logistics.example.test/support?survey=${SURVEY_ID}`, label: "Répondre aux questions" },
    });
    expect(n.mail.lead[0]).toBe("Bonjour Kofi,");
    expect(n.mail.list.items).toHaveLength(2);
    const insert = platformDb.query.mock.calls.find(([sql]) => sql.includes("INSERT INTO platform.feature_survey_recipient"));
    expect(insert[1][5]).toBe(ME.email);
    expect(insert[1][6]).toBe("fr");
  });

  test("a closed questionnaire is not forwarded", async () => {
    survey = sentHere({ state: "CLOSED" });
    await expect(surveys.forward(people, TENANT_ID, ME, SURVEY_ID, asked([KOFI]))).rejects.toMatchObject({ code: "SURVEY_CLOSED", status: 409 });
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  test("one colleague's failed delivery does not stop the forward", async () => {
    notifications.notify.mockRejectedValueOnce(new Error("push down"));
    const out = await surveys.forward(people, TENANT_ID, ME, SURVEY_ID, asked([KOFI, EFUA]));
    expect(out).toEqual({ forwarded: 2, told: 1, already: 1 });
  });
});
