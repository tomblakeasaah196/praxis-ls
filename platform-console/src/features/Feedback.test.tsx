import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ToastProvider } from "@/components/Toast";
import { feedbackApi, type Survey, type SurveyRow } from "@/lib/feedback-api";
import { Feedback } from "./Feedback";

/**
 * Feature Feedback in the console (owner, 21/12/2026): the questionnaires with
 * their state and answers; one opens on its answers, its organisations' links
 * and its people, with Remind counting the people who have not answered. Only
 * the network is replaced.
 */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, can: () => true };
});
vi.mock("@/lib/feedback-api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/feedback-api")>();
  return { ...real, feedbackApi: { ...real.feedbackApi, list: vi.fn(), get: vi.fn(), setLanguage: vi.fn() } };
});
const mockList = vi.mocked(feedbackApi.list);
const mockGet = vi.mocked(feedbackApi.get);
const mockSetLanguage = vi.mocked(feedbackApi.setLanguage);

const ROW: SurveyRow = {
  survey_id: "s1",
  feature_route: "/comms/mail",
  feature_title: "Mail",
  feature_title_fr: "Messagerie",
  title_en: "Mail: Your Feedback",
  title_fr: "Messagerie : votre avis",
  status: "OPEN",
  state: "OPEN",
  closes_on: "2026-12-31",
  created_at: "2026-12-20T09:00:00Z",
  sent_at: "2026-12-21T09:00:00Z",
  closed_at: null,
  created_by_label: "Praxis",
  question_count: 2,
  organisations: 1,
  people: 2,
  responses: 1,
};

const SURVEY: Survey = {
  ...ROW,
  focus: "",
  intro_en: "",
  intro_fr: "",
  questions: [
    { id: "q1", type: "rating", en: "How useful is Mail?", fr: "Quelle est l'utilité de Messagerie ?", options: [], required: true },
    { id: "q2", type: "text", en: "What would make it better?", fr: "Qu'est-ce qui l'améliorerait ?", options: [], required: true },
  ],
  drafted_by_ai: true,
  summary: null,
  summary_at: null,
  summary_count: null,
  organisations: [
    { tenant_id: "t1", slug: "acme-logistics", name: "Acme Logistics", added_at: "2026-12-21T09:00:00Z", link: "https://acme-logistics.example.test/support?survey=s1", people: 2, answered: 1 },
  ],
  recipients: [
    { tenant_id: "t1", tenant_slug: "acme-logistics", email: "ama@acme.test", full_name: "Ama Mensah", language: "en", invited_by: "PRAXIS", emailed: true, invited_at: "2026-12-21T09:00:00Z", reminded_at: null, reminders: 0, answered: true },
    { tenant_id: "t1", tenant_slug: "acme-logistics", email: "kofi@acme.test", full_name: "Kofi Owusu", language: null, invited_by: "ama@acme.test", emailed: true, invited_at: "2026-12-21T10:00:00Z", reminded_at: null, reminders: 0, answered: false },
  ],
  responses: [
    { response_id: "r1", tenant_id: "t1", tenant_slug: "acme-logistics", tenant_name: "Acme Logistics", email: "ama@acme.test", full_name: "Ama Mensah", lang: "en", answers: { q1: 4, q2: "Faster search" }, submitted_at: "2026-12-21T11:00:00Z", updated_at: "2026-12-21T11:00:00Z" },
  ],
  tally: [
    { id: "q1", type: "rating", answered: 1, average: 4, spread: [0, 0, 0, 1, 0] },
    { id: "q2", type: "text", answered: 1, texts: [{ text: "Faster search", name: "Ama Mensah", email: "ama@acme.test", organisation: "Acme Logistics", lang: "en" }] },
  ],
};

function renderAt(path: string) {
  mockList.mockResolvedValue([ROW, { ...ROW, survey_id: "s2", title_en: "Invoices: Your Feedback", feature_title: "Invoices", state: "DRAFT", status: "DRAFT", sent_at: null, people: 0, responses: 0 }]);
  mockGet.mockResolvedValue(SURVEY);
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/feedback" element={<Feedback />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Feature Feedback", () => {
  it("lists the questionnaires with their state and answers, and finds one by its feature", async () => {
    const user = userEvent.setup();
    renderAt("/feedback");
    await screen.findByText("Mail: Your Feedback");
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("Open")).toBeTruthy();
    expect(within(rows[0]).getByText("1 of 2 named")).toBeTruthy();
    expect(within(rows[1]).getByText("Draft")).toBeTruthy();

    await user.type(screen.getByLabelText("Search questionnaires"), "invoices");
    expect(screen.getAllByRole("row").slice(1)).toHaveLength(1);
    expect(screen.queryByText("Mail: Your Feedback")).toBeNull();
  });

  it("opens one on its answers, its links and its people", async () => {
    const user = userEvent.setup();
    renderAt("/feedback");
    await user.click(await screen.findByRole("button", { name: "Mail: Your Feedback" }));

    expect(mockGet).toHaveBeenCalledWith("s1");
    expect(await screen.findByRole("button", { name: "Copy English Link for Acme Logistics" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy French Link for Acme Logistics" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Remind 1/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Send to More/ })).toBeTruthy();
    expect(screen.getAllByText("Faster search").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Kofi Owusu").length).toBeGreaterThan(0);
  });

  it("shows each person's language, and picks one for someone named before languages", async () => {
    const user = userEvent.setup();
    mockSetLanguage.mockResolvedValue(SURVEY);
    renderAt("/feedback");
    await user.click(await screen.findByRole("button", { name: "Mail: Your Feedback" }));

    // Ama answered in English: her language is only read.
    const people = await screen.findByRole("group", { name: "Language for Kofi Owusu" });
    expect(screen.queryByRole("group", { name: "Language for Ama Mensah" })).toBeNull();
    expect(screen.getByText("Not picked")).toBeTruthy();

    await user.click(within(people).getByRole("button", { name: "Français" }));
    expect(mockSetLanguage).toHaveBeenCalledWith("s1", { organisation: "acme-logistics", email: "kofi@acme.test", language: "fr" });
  });
});
