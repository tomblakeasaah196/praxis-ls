"use strict";

/**
 * The email that asks a person to answer a questionnaire (Feature Feedback,
 * platform 0149 and 0150; owner, 22/12/2026).
 *
 * ── WHAT WAS WRONG ─────────────────────────────────────────────────────────
 *
 * The first questionnaires went out through the generic notification email: a
 * title in two languages, the questionnaire's name, and nothing else. No link,
 * no word on what it was about, how long it takes or until when, nowhere to
 * answer. The people asked stayed silent, then asked in a chat whether they
 * were meant to reply to the email. "There is no link."
 *
 * ── WHAT THIS PINS ─────────────────────────────────────────────────────────
 *
 *   · the email says who asks, about which feature, how many questions, how
 *     long, until when, lists the questions, and has ONE button to the
 *     questionnaire with the link written out under it;
 *   · it says the answers are given in Praxis, not by replying, and who reads
 *     them;
 *   · everything is in the ONE language the person was asked in, and French
 *     never leaves a "?" alone at the start of a line;
 *   · without an address for the organisation, it says where to answer
 *     instead of showing a button that goes nowhere;
 *   · the notification pipeline sends a producer's own email (`notify({ mail })`)
 *     in the company's frame and look, while the bell and push keep their
 *     short line, and an alert with no email of its own gets the alert mail
 *     (alert-mail-compose.test.js).
 */

const mockSendToUser = jest.fn(async () => ({ sent: 1, failed: 0, total: 1 }));
const mockEmailSend = jest.fn(async () => ({}));

jest.mock("../../src/modules/notification/notification.repo");
jest.mock("../../src/shared/push/push.service", () => ({
  sendToUser: (...a) => mockSendToUser(...a),
  getPublicKey: jest.fn(),
}));
jest.mock("../../src/services/email.service", () => ({ send: (...a) => mockEmailSend(...a) }));
jest.mock("../../src/jobs/queue-producer", () => ({ enqueue: jest.fn(async () => ({ id: "job-1" })) }));
jest.mock("../../src/services/tenant/registry.service", () => ({ resolveBySlug: jest.fn(async () => null) }));
jest.mock("../../src/services/mail-brand", () => ({
  contextOrigin: jest.fn(async () => "https://acme-logistics.example.test"),
  PRODUCT: { name: "Praxis LS", primary: null, onPrimary: null, logo: null },
  mailBrand: jest.fn(async () => ({ name: "Acme Logistics", primary: "#0E4C92", onPrimary: "#ffffff", logo: null })),
}));
jest.mock("../../src/config/request-context", () => ({
  getTenant: () => null,
  get: () => undefined,
  getUserId: () => null,
  getRequestId: () => null,
  run: (_c, f) => f(),
}));

const repo = require("../../src/modules/notification/notification.repo");
const notifications = require("../../src/modules/notification/notification.service");
const notice = require("../../src/services/platform/feature-feedback.notice");

const LINK = "https://acme-logistics.example.test/support?survey=s1";
const SURVEY = {
  survey_id: "s1",
  feature_title: "Mail",
  feature_title_fr: "Messagerie",
  title_en: "Mail: Your Feedback",
  title_fr: "Messagerie : votre avis",
  intro_en: "We changed how Mail files conversations last month.",
  intro_fr: "",
  closes_on: "2027-01-01",
  questions: [
    { id: "q1", type: "rating", en: "How useful is Mail?", fr: "Quelle est l'utilité de Messagerie ?" },
    { id: "q2", type: "yes_no", en: "Do you find emails quickly?", fr: "Trouvez-vous vite vos e-mails ?" },
    { id: "q3", type: "choice", en: "What do you use most?", fr: "Qu'utilisez-vous le plus ?", options: [{ en: "a", fr: "a" }, { en: "b", fr: "b" }, { en: "c", fr: "c" }] },
    { id: "q4", type: "text", required: false, en: "What would make it better?", fr: "Qu'est-ce qui l'améliorerait ?" },
  ],
};
const PERSON = { full_name: "Kofi Owusu" };

/** Every string the email carries, for checks that hold across all of them. */
const everyWord = (m) =>
  [m.subject, m.heading, m.preheader, ...m.lead, ...m.facts.flatMap((f) => [f.label, f.value]), m.list.title, ...m.list.items, m.linkIntro, ...m.notes, m.footer, m.text, m.action ? m.action.label : ""].join("\n");

describe("the questionnaire email", () => {
  test("says who asks, about what, how long, until when, what is asked, and where to answer", () => {
    const m = notice.mailFor("invite", { survey: SURVEY, lang: "en", person: PERSON, link: LINK });
    expect(m.subject).toBe("Your feedback on Mail, in a minute or two");
    expect(m.heading).toBe("How is Mail working for you?");
    expect(m.lead).toEqual([
      "Hi Kofi,",
      "The Praxis team is improving Mail and would like to know how it works for you. There are 4 short questions below, and answering takes about 2 minutes.",
      "We changed how Mail files conversations last month.",
    ]);
    expect(m.facts).toEqual([
      { label: "Questionnaire", value: "Mail: Your Feedback" },
      { label: "About", value: "Mail" },
      { label: "Questions", value: "4, about 2 minutes" },
      { label: "Open until", value: "1 January 2027" },
      { label: "Asked by", value: "The Praxis team" },
    ]);
    expect(m.list).toEqual({
      title: "What you will be asked",
      items: [
        "How useful is Mail? (a rating from 1 to 5)",
        "Do you find emails quickly? (yes or no)",
        "What do you use most? (one of 3 answers)",
        "What would make it better? (in your own words, optional)",
      ],
    });
    expect(m.action).toEqual({ href: LINK, label: "Answer the Questions" });
    expect(m.linkIntro).toMatch(/copy this link/);
    expect(m.notes.join(" ")).toMatch(/not by replying to this email/);
    expect(m.notes.join(" ")).toMatch(/Only the Praxis team reads your answers/);
    expect(m.text).toContain(`Answer the Questions: ${LINK}`);
    expect(m.text).toContain("1. How useful is Mail? (a rating from 1 to 5)");
  });

  test("is written wholly in French for a person asked in French, and a ? never starts a line", () => {
    const m = notice.mailFor("invite", { survey: SURVEY, lang: "fr", person: PERSON, link: LINK });
    expect(m.lang).toBe("fr");
    expect(m.subject).toBe("Votre avis sur Messagerie, en une ou deux minutes");
    expect(m.lead[0]).toBe("Bonjour Kofi,");
    expect(m.action.label).toBe("Répondre aux questions");
    expect(m.facts).toContainEqual({ label: "Ouvert jusqu'au", value: "1er janvier 2027" });
    expect(m.list.items[0]).toBe("Quelle est l'utilité de Messagerie\u00a0? (une note de 1 à 5)");
    // No English left, and no breakable space before French punctuation.
    const all = everyWord(m);
    expect(all).not.toMatch(/\b(the|your|Answer|questions below)\b/);
    expect(all).not.toMatch(/ [?!:;]/);
    // An intro written only in English is not shown to a French reader.
    expect(all).not.toContain("We changed how Mail");
  });

  test("a reminder and a forward say what they are", () => {
    const r = notice.mailFor("remind", { survey: SURVEY, lang: "en", person: PERSON, link: LINK });
    expect(r.subject).toBe("A reminder about your feedback on Mail");
    expect(r.lead[1]).toMatch(/^A short reminder/);
    const f = notice.mailFor("forward", { survey: SURVEY, lang: "en", person: PERSON, link: LINK, by: "Ama Mensah" });
    expect(f.subject).toBe("Ama Mensah asks for your feedback on Mail");
    expect(f.facts).toContainEqual({ label: "Asked by", value: "Ama Mensah, for the Praxis team" });
    expect(f.footer).toBe("You received this because Ama Mensah forwarded the questionnaire to you.");
  });

  test("without an address, it says where to answer instead of a button that goes nowhere", () => {
    const m = notice.mailFor("invite", { survey: SURVEY, lang: "en", person: PERSON, link: null });
    expect(m.action).toBeNull();
    expect(m.linkIntro).toBe("");
    expect(m.notes[0]).toMatch(/sign in to Praxis and open Support & Feedback/);
  });

  test("no dash a tenant would read, in either language, for any kind", () => {
    for (const kind of ["invite", "remind", "forward"]) {
      for (const lang of ["en", "fr"]) {
        const all = everyWord(notice.mailFor(kind, { survey: SURVEY, lang, person: PERSON, link: LINK, by: "Ama Mensah" }));
        expect(all).not.toMatch(/[\u2013\u2014]|--/);
        const n = notice.noticeFor(kind, { survey: SURVEY, lang, by: "Ama Mensah" });
        expect(`${n.title} ${n.body}`).not.toMatch(/[\u2013\u2014]|--/);
      }
    }
  });

  test("the bell and push line is short and in one language", () => {
    expect(notice.noticeFor("invite", { survey: SURVEY, lang: "en" })).toEqual({
      title: "Your feedback on Mail, please",
      body: "Mail: Your Feedback: 4 short questions, about 2 minutes. Open until 1 January 2027.",
    });
    expect(notice.noticeFor("remind", { survey: { ...SURVEY, closes_on: null }, lang: "fr" })).toEqual({
      title: "Rappel\u00a0: votre avis sur Messagerie",
      body: "Messagerie\u00a0: votre avis\u00a0: 4 questions courtes, environ 2 minutes.",
    });
  });

  test("a day is written day first, in words", () => {
    expect(notice.dayOf("2026-12-23", "en")).toBe("23 December 2026");
    expect(notice.dayOf("2026-12-23", "fr")).toBe("23 décembre 2026");
    expect(notice.dayOf(null, "en")).toBeNull();
  });

  test("someone named before languages is asked in their organisation's default", async () => {
    const client = (rows) => ({ query: jest.fn(async () => ({ rows })) });
    await expect(notice.organisationLanguage(client([{ default_language: "en" }]))).resolves.toBe("en");
    await expect(notice.organisationLanguage(client([]))).resolves.toBe("en");
    await expect(notice.organisationLanguage(client([{ default_language: "fr" }]))).resolves.toBe("fr");
    await expect(notice.organisationLanguage({ query: jest.fn(async () => { throw new Error("down"); }) })).resolves.toBe("en");
  });
});

describe("notify({ mail }): a producer's own email", () => {
  const client = { query: jest.fn(async () => ({ rows: [] })) };

  beforeEach(() => {
    jest.clearAllMocks();
    repo.insertForUser.mockResolvedValue({ notification_id: "n-1" });
    repo.isChannelEnabled.mockResolvedValue(false);
    repo.unreadCount.mockResolvedValue(1);
    repo.activeEmailsFor.mockResolvedValue(new Map([["u-1", { user_id: "u-1", email: "kofi@acme.test", full_name: "Kofi Owusu" }]]));
  });

  test("is sent in the company's frame, in its language, while the bell keeps its short line", async () => {
    const mail = notice.mailFor("invite", { survey: SURVEY, lang: "fr", person: PERSON, link: LINK });
    const words = notice.noticeFor("invite", { survey: SURVEY, lang: "fr" });
    await notifications.notify(client, { userId: "u-1", title: words.title, body: words.body, category: "comms", force: true, mail });

    expect(repo.insertForUser).toHaveBeenCalledWith(client, expect.objectContaining({ title: words.title, body: words.body }));
    expect(mockSendToUser.mock.calls[0][1]).toMatchObject({ title: words.title, body: words.body });

    expect(mockEmailSend).toHaveBeenCalledTimes(1);
    const [, sent] = mockEmailSend.mock.calls[0];
    expect(sent.to).toBe("kofi@acme.test");
    expect(sent.subject).toBe(`${mail.subject} · Acme Logistics`);
    expect(sent.language).toBe("fr");
    expect(sent.text).toBe(mail.text);
    expect(sent.html).toContain('<html lang="fr">');
    expect(sent.html).toContain(`href="${LINK.replace(/&/g, "&amp;")}"`);
    expect(sent.html).toContain("Répondre aux questions");
    expect(sent.html).toContain("Ce qui vous sera demandé");
    expect(sent.html).toContain(">4.</td>");
    // The company's colour on the button, not the product's.
    expect(sent.html).toContain("background:#0E4C92");
  });

  test("an alert without its own email gets the alert mail, with a button", async () => {
    await notifications.notify(client, { userId: "u-1", title: "Leave approved", body: "From 2 to 4 January.", category: "comms", force: true });
    const [, sent] = mockEmailSend.mock.calls[0];
    // Nobody chose a language, neither the person nor the company: English. A
    // producer nobody wrote words for keeps its own sentence.
    expect(sent.subject).toBe("Leave approved · Acme Logistics");
    expect(sent.html).toContain("From 2 to 4 January.");
    expect(sent.html).toContain('href="https://acme-logistics.example.test/notifications"');
    expect(sent.text).toContain("https://acme-logistics.example.test/notifications");
    expect(sent.language).toBe("en");
  });
});
