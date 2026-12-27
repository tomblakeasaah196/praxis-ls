/**
 * Feature Feedback on Support & Feedback: a questionnaire Praxis sent about one
 * feature, answered in the reader's language.
 *
 * What this proves: a missing answer is said under its question before
 * anything is sent (the rule is @praxis/shared's, the one the API applies);
 * the sheet sent is the reader's answers by question id; a closed
 * questionnaire can only be read; an answered one can be changed while it is
 * open; Forward to Colleagues is offered only where the API will allow it; and
 * the strip above the tickets says what is waiting. A reader asked in French
 * reads it in French, buttons included, on an app set to English, and a
 * link's `&lang=` does the same for a reader nobody named (owner, 22/12/2026);
 * Forward asks each colleague in the language picked on their row.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";

import { apiClientMock, authContextMock, fixtures, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("./survey-api", async () => {
  const actual = await vi.importActual<typeof import("./survey-api")>("./survey-api");
  return {
    ...actual,
    answerSurvey: vi.fn(async (id: string) => ({ survey_id: id, answered_at: "2026-12-21T10:00:00Z", answers: {} })),
    listColleagues: vi.fn(async () => [
      { user_id: "u-brice", full_name: "Brice Nkoulou", email: "brice@example.test", invited: false, answered: false },
      { user_id: "u-nadege", full_name: "Nadege Ebongue", email: "nadege@example.test", invited: false, answered: false },
    ]),
    forwardSurvey: vi.fn(async () => ({ forwarded: 2, told: 2, already: 0 })),
  };
});

import { SurveyModal } from "./survey-modal";
import { SurveyStrip } from "./survey-strip";
import { answerSurvey, forwardSurvey, type Survey, type SurveyLanguage, type SurveySummary } from "./survey-api";

const SUMMARY: SurveySummary = {
  survey_id: "s1",
  feature_route: "/comms/mail",
  feature_title: "Mail",
  feature_title_fr: "Messagerie",
  title_en: "Mail: Your Feedback",
  title_fr: "Messagerie : votre avis",
  intro_en: "A few short questions about Mail.",
  intro_fr: "Quelques questions courtes sur Messagerie.",
  closes_on: "2026-12-31",
  sent_at: "2026-12-21T09:00:00Z",
  question_count: 3,
  state: "OPEN",
  answered_at: null,
  answer_updated_at: null,
  invited: true,
  invited_by: "PRAXIS",
  language: null,
};

const SURVEY: Survey = {
  ...SUMMARY,
  questions: [
    { id: "q1", type: "rating", en: "How useful is Mail?", fr: "Quelle est l'utilité de Messagerie ?", options: [], required: true },
    { id: "q2", type: "yes_no", en: "Did you send mail this week?", fr: "Avez-vous envoyé du courrier ?", options: [], required: true },
    { id: "q3", type: "text", en: "What would make it better?", fr: "Qu'est-ce qui l'améliorerait ?", options: [], required: false },
  ],
  answers: null,
  lang: null,
  can_forward: false,
};

function open(survey: Survey = SURVEY, linkLang: SurveyLanguage | null = null) {
  const onClose = vi.fn();
  const onAnswered = vi.fn();
  renderScreen(<SurveyModal surveyId={survey.survey_id} linkLang={linkLang} onClose={onClose} onAnswered={onAnswered} />, {
    routes: { [`/support/surveys/${survey.survey_id}`]: survey },
  });
  return { onClose, onAnswered };
}

beforeEach(() => {
  fixtures.current = {};
  vi.mocked(answerSurvey).mockClear();
  vi.mocked(forwardSurvey).mockClear();
});

describe("SurveyModal", () => {
  it("names each missing answer under its question and sends nothing", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText("How useful is Mail?", { exact: false });
    expect(screen.getByText("(optional)", { exact: false })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Send My Answers" }));

    expect(await screen.findAllByText("Answer this question.")).toHaveLength(2);
    expect(answerSurvey).not.toHaveBeenCalled();
  });

  it("sends the reader's answers by question id, then closes", async () => {
    const user = userEvent.setup();
    const { onClose, onAnswered } = open();
    await screen.findByText("How useful is Mail?", { exact: false });

    await user.click(screen.getByRole("radio", { name: "4 of 5" }));
    await user.click(screen.getByRole("radio", { name: "Yes" }));
    await user.type(screen.getByRole("textbox", { name: /What would make it better/ }), "  Faster search ");
    await user.click(screen.getByRole("button", { name: "Send My Answers" }));

    expect(answerSurvey).toHaveBeenCalledWith("s1", { lang: "en", answers: { q1: 4, q2: true, q3: "Faster search" } });
    expect(onAnswered).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("clears a question's problem as soon as it is answered", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText("How useful is Mail?", { exact: false });
    await user.click(screen.getByRole("button", { name: "Send My Answers" }));
    expect(await screen.findAllByText("Answer this question.")).toHaveLength(2);

    await user.click(screen.getByRole("radio", { name: "5 of 5" }));
    expect(screen.getAllByText("Answer this question.")).toHaveLength(1);
  });

  it("a closed questionnaire shows the reader's answers and takes no more", async () => {
    open({ ...SURVEY, state: "CLOSED", answered_at: "2026-12-22T10:00:00Z", answers: { q1: 5, q2: false } });
    expect(await screen.findByText("This questionnaire is closed")).toBeInTheDocument();
    expect(screen.getByText("Your answers are below.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send My Answers" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change My Answers" })).not.toBeInTheDocument();
    const five = screen.getByRole("radio", { name: "5 of 5" });
    // The questions show one moment before the answers are filled in.
    await waitFor(() => expect(five).toHaveAttribute("aria-checked", "true"));
    expect(five).toBeDisabled();
  });

  it("an answered questionnaire that is still open can be changed", async () => {
    const user = userEvent.setup();
    open({ ...SURVEY, answered_at: "2026-12-22T10:00:00Z", answers: { q1: 3, q2: true } });
    expect(await screen.findByText("You can change your answers until it closes.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send My Answers" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Change My Answers" }));
    await user.click(screen.getByRole("radio", { name: "5 of 5" }));
    await user.click(screen.getByRole("button", { name: "Send My Answers" }));
    expect(answerSurvey).toHaveBeenCalledWith("s1", { lang: "en", answers: { q1: 5, q2: true } });
  });

  it("offers Forward to Colleagues only where the API allows it", async () => {
    open();
    await screen.findByText("How useful is Mail?", { exact: false });
    expect(screen.queryByRole("button", { name: "Forward to Colleagues" })).not.toBeInTheDocument();
  });

  it("offers it to a tenant admin", async () => {
    open({ ...SURVEY, can_forward: true });
    expect(await screen.findByRole("button", { name: "Forward to Colleagues" })).toBeInTheDocument();
  });

  it("reads in French, buttons included, for a reader asked in French on an English app", async () => {
    const user = userEvent.setup();
    open({ ...SURVEY, language: "fr" });
    expect(await screen.findByText("Quelle est l'utilité de Messagerie ?", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("Messagerie")).toBeInTheDocument();
    expect(screen.queryByText("How useful is Mail?", { exact: false })).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "4 sur 5" }));
    await user.click(screen.getByRole("radio", { name: "Oui" }));
    await user.click(screen.getByRole("button", { name: "Envoyer mes réponses" }));
    expect(answerSurvey).toHaveBeenCalledWith("s1", { lang: "fr", answers: { q1: 4, q2: true } });
  });

  it("reads in the language a shared link names, for a reader nobody named", async () => {
    open({ ...SURVEY, invited: false, invited_by: null }, "fr");
    expect(await screen.findByText("Quelle est l'utilité de Messagerie ?", { exact: false })).toBeInTheDocument();
  });

  it("the language a reader was asked in wins over the link's", async () => {
    open({ ...SURVEY, language: "en" }, "fr");
    expect(await screen.findByText("How useful is Mail?", { exact: false })).toBeInTheDocument();
  });

  it("forwards each colleague in the language picked on their row", async () => {
    const user = userEvent.setup();
    open({ ...SURVEY, can_forward: true, language: "fr" });
    await user.click(await screen.findByRole("button", { name: "Transférer à des collègues" }));
    await user.click(await screen.findByRole("checkbox", { name: /Brice Nkoulou/ }));
    await user.click(screen.getByRole("checkbox", { name: /Nadege Ebongue/ }));

    // Each starts in the questionnaire's language; Nadege is asked in English.
    const nadege = screen.getByRole("radiogroup", { name: "Langue pour Nadege Ebongue" });
    await user.click(within(nadege).getByRole("radio", { name: "English" }));
    await user.click(screen.getByRole("button", { name: "Transférer à 2" }));

    expect(forwardSurvey).toHaveBeenCalledWith("s1", [
      { user_id: "u-brice", language: "fr" },
      { user_id: "u-nadege", language: "en" },
    ]);
  });

  it("has no accessibility violations", async () => {
    open();
    await screen.findByText("How useful is Mail?", { exact: false });
    expect(await axe(document.body)).toHaveNoViolations();
  });
});

describe("SurveyStrip", () => {
  it("is nothing at all when no questionnaire was sent", () => {
    const { container } = render(<SurveyStrip surveys={[]} onOpen={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("puts Answer on the one waiting and View on the one answered", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(
      <SurveyStrip
        surveys={[
          SUMMARY,
          { ...SUMMARY, survey_id: "s2", title_en: "Invoices: Your Feedback", answered_at: "2026-12-20T10:00:00Z" },
        ]}
        onOpen={onOpen}
      />,
    );
    expect(screen.getByRole("heading", { name: "Questionnaires From Praxis" })).toBeInTheDocument();
    expect(screen.getByText("Answered")).toBeInTheDocument();
    expect(screen.getAllByText(/Open until 31 Dec 2026/)).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Answer" }));
    expect(onOpen).toHaveBeenCalledWith("s1");
    await user.click(screen.getByRole("button", { name: "View" }));
    expect(onOpen).toHaveBeenCalledWith("s2");
  });
});
