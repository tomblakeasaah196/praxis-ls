/**
 * The vacancy board and the applicant panel (Empower review).
 *
 *   - One score is described one way, wherever it is shown: the top of the page
 *     said "Full CV read" over a card that said "Scored without the CV".
 *   - Redrafting the questions asks first once somebody has been rated on them.
 *   - Re-score All says how many it reads before it starts, then shows how far
 *     it is, and says why when it stops.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const paged = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const m = await apiClientMock();
  return { ...m, tenantPaged: (p: string) => paged(p) };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/lib/hr-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/hr-api")>()),
  generateQuestions: vi.fn(async () => []),
  startScoreRun: vi.fn(),
  scoreRun: vi.fn(async () => null),
  setApplicantStatus: vi.fn(),
  hiringEntities: vi.fn(async () => [{ entity_id: "ent-1", name: "First Company" }]),
}));

import * as hrApi from "@/lib/hr-api";
import type { Applicant, ScoreRun } from "@/lib/hr-api";
import { scoreBasis, scoreBasisHint, scoreBasisLine } from "./score-basis";
import { Assessment, Scorecard } from "./applicant-drawer";
import { VacanciesPage } from "./vacancy";

const VACANCY = { vacancy_id: "v1", title: "Customs Officer", status: "OPEN" };
const page = (rows: unknown[]) => ({ data: rows, total: rows.length, limit: 25, offset: 0, hasMore: false, meta: null });
const person = (over: Partial<Applicant> = {}) =>
  ({ applicant_id: "a1", vacancy_id: "v1", full_name: "Marie N.", status: "APPLIED", ai_score: 67, ai_provisional: true, ...over }) as Applicant;
const run = (over: Partial<ScoreRun> = {}): ScoreRun => ({
  vacancy_score_run_id: "r1", vacancy_id: "v1", status: "RUNNING", total: 2, scored: 0, failed: 0, started_at: "2026-12-22T09:00:00Z", ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  paged.mockImplementation(async () => page([VACANCY]));
  vi.mocked(hrApi.scoreRun).mockResolvedValue(null);
});

describe("what a score was based on", () => {
  it.each([
    [{ ai_provisional: true }, "estimate"],
    [{ ai_provisional: true, ai_breakdown: { cv_read: false, cv_unread_reason: "ai_unavailable" as const } }, "waiting"],
    [{ ai_provisional: false, ai_breakdown: { cv_read: false, cv_unread_reason: "unreadable" as const }, cv_vault_id: "d1" }, "unreadable"],
    [{ ai_provisional: false, ai_breakdown: { cv_read: false } }, "no_cv"],
    [{ ai_provisional: false, ai_breakdown: { cv_read: true } }, "full"],
    [{ ai_score: null }, "none"],
  ])("%j is %s", (over, basis) => {
    expect(scoreBasis(person(over))).toBe(basis);
  });

  it("never says the CV was read at the top and not in the card", () => {
    const unread = person({ ai_provisional: false, cv_vault_id: "d1", ai_breakdown: { cv_read: false, cv_unread_reason: "unreadable" } });
    expect(scoreBasisHint(unread)).toBe("Scored without the CV");
    expect(scoreBasisLine(unread)).toMatch(/^Scored without the CV/);
  });

  it("does not blame the candidate's file when the AI was unavailable", async () => {
    renderScreen(
      <Assessment applicant={person({ ai_breakdown: { cv_read: false, cv_unread_reason: "ai_unavailable" } })} onScored={() => undefined} />,
      {},
    );
    await userEvent.click(screen.getByRole("button", { name: "Read More" }));
    expect(screen.getByText(/Nothing is wrong with the candidate's file/)).toBeInTheDocument();
    expect(screen.queryByText(/could not be read/)).not.toBeInTheDocument();
  });
});

describe("the interview scorecard", () => {
  const question = (rated: number) => ({
    vacancy_question_id: "q1", vacancy_id: "v1", position: 0, question: "Tell us about a customs dispute you settled.", ai_generated: true, rated_count: rated, rated_candidates: rated,
  });
  const show = (rated: number) =>
    renderScreen(<Scorecard applicant={person()} onRated={() => undefined} />, { routes: { "/vacancies/v1/questions": [question(rated)] } });

  it("asks before redrafting questions candidates are already rated on", async () => {
    show(3);
    await userEvent.click(await screen.findByRole("button", { name: "Redraft with AI" }));
    expect(await screen.findByText(/3 candidates are already rated on these questions/)).toBeInTheDocument();
    expect(hrApi.generateQuestions).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Keep These Questions" }));
    expect(hrApi.generateQuestions).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Redraft with AI" }));
    await userEvent.click(await screen.findByRole("button", { name: "Redraft Questions" }));
    expect(hrApi.generateQuestions).toHaveBeenCalledWith("v1");
  });

  it("redrafts at once when nobody has been rated", async () => {
    show(0);
    await userEvent.click(await screen.findByRole("button", { name: "Redraft with AI" }));
    expect(hrApi.generateQuestions).toHaveBeenCalledWith("v1");
  });
});

describe("closing a role", () => {
  it("asks first, says it cannot be reopened, and then nobody can be added", async () => {
    renderScreen(<VacanciesPage />, {
      routes: {
        "/vacancies/board-counts": { all: 1, draft: 0, open: 1, published: 0, paused: 0, closed: 0 },
        "/vacancies/v1/applicants": [person()],
      },
    });
    await screen.findByText("Marie N.");
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    const dialog = await screen.findByRole("dialog", { name: "Close Customs Officer?" });
    expect(within(dialog).getByText(/cannot be reopened/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep It Open" }));
    expect(screen.getByRole("button", { name: "Add Applicant" })).toBeInTheDocument();
  });

  it("offers no Add Applicant on a closed role", async () => {
    paged.mockImplementation(async () => page([{ ...VACANCY, status: "CLOSED" }]));
    renderScreen(<VacanciesPage />, {
      routes: {
        "/vacancies/board-counts": { all: 1, draft: 0, open: 0, published: 0, paused: 0, closed: 1 },
        "/vacancies/v1/applicants": [person()],
      },
    });
    await screen.findByText("Marie N.");
    expect(screen.queryByRole("button", { name: "Add Applicant" })).not.toBeInTheDocument();
  });
});

describe("Re-score All with AI", () => {
  const board = () =>
    renderScreen(<VacanciesPage />, {
      routes: {
        "/vacancies/board-counts": { all: 1, draft: 0, open: 1, published: 0, paused: 0, closed: 0 },
        "/vacancies/v1/applicants": [person(), person({ applicant_id: "a2", full_name: "Paul K." }), person({ applicant_id: "a3", full_name: "Out", status: "REJECTED" })],
      },
    });

  it("says how many it reads, then follows the run", async () => {
    vi.mocked(hrApi.startScoreRun).mockResolvedValue(run());
    board();
    await screen.findByText("Marie N.");
    await userEvent.click(screen.getByRole("button", { name: "Re-score All with AI" }));
    // The rejected candidate is not read again.
    const dialog = await screen.findByRole("dialog", { name: "Re-score everyone with AI?" });
    expect(within(dialog).getByText(/reads 2 applications again/)).toBeInTheDocument();
    expect(hrApi.startScoreRun).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Re-score Everyone" }));
    expect(await screen.findByText("Scoring with AI: 0 of 2")).toBeInTheDocument();

    vi.mocked(hrApi.scoreRun).mockResolvedValue(run({ status: "STOPPED", stop_reason: "ai_paused", scored: 1 }));
    expect(await screen.findByText("Praxis AI is paused", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText(/1 of 2 scored\./)).toBeInTheDocument();
  }, 10_000);

  it("finds a run still going when the page is opened again", async () => {
    vi.mocked(hrApi.scoreRun).mockResolvedValue(run({ scored: 1 }));
    board();
    expect(await screen.findByText("Scoring with AI: 1 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Re-score All with AI" })).toBeDisabled();
  });
});

describe("hiring from the board", () => {
  const board = (people: Applicant[], counts: Record<string, unknown> = {}) =>
    renderScreen(<VacanciesPage />, {
      routes: {
        "/vacancies/board-counts": { all: 1, draft: 0, open: 1, published: 0, paused: 0, closed: 0, ...counts },
        "/vacancies/v1/applicants": people,
      },
    });

  // HIR-11: one click used to make an employee with no start date and no company.
  it("asks for the start date before anything is made", async () => {
    vi.mocked(hrApi.setApplicantStatus).mockResolvedValue({
      ...person({ status: "HIRED" }), provisioned_employee_id: "e1", employee_staff_no: "EMP-7", employee_status: "PENDING", onboarding_checklist_id: "c1",
    } as never);
    board([person({ status: "INTERVIEWED" })]);
    await screen.findByText("Marie N.");
    await userEvent.click(screen.getByRole("button", { name: "Hire…" }));
    const dialog = await screen.findByRole("dialog", { name: /Hire Marie N\./ });
    expect(hrApi.setApplicantStatus).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("button", { name: "Hire" })).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox", { name: /Start Date/ }), "04012027");
    await userEvent.click(within(dialog).getByRole("button", { name: "Hire" }));
    expect(hrApi.setApplicantStatus).toHaveBeenCalledWith("v1", "a1", "HIRED", expect.objectContaining({ starts_on: "2027-01-04" }));
  });

  // HIR-30: a hired card still offered Reject and Pool.
  it("offers no Reject and no Pool on somebody already hired", async () => {
    board([person({ status: "HIRED", employee_id: "e1" } as Partial<Applicant>)]);
    await screen.findByText("Marie N.");
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pool" })).not.toBeInTheDocument();
  });
});
