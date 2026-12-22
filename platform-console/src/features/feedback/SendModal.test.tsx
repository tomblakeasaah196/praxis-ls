import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/Toast";
import { platform } from "@/lib/api";
import { feedbackApi, type Survey } from "@/lib/feedback-api";
import { SendModal } from "./SendModal";

/**
 * Sending a questionnaire (owner, 22/12/2026): each person ticked is asked in
 * the language picked on their row, which starts as the one picked for new
 * people, and that language is what the API receives. Only the network is
 * replaced.
 */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, platform: { ...real.platform, tenants: vi.fn() } };
});
vi.mock("@/lib/feedback-api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/feedback-api")>();
  return { ...real, feedbackApi: { ...real.feedbackApi, people: vi.fn(), send: vi.fn() } };
});
const mockTenants = vi.mocked(platform.tenants);
const mockPeople = vi.mocked(feedbackApi.people);
const mockSend = vi.mocked(feedbackApi.send);

const SURVEY = {
  survey_id: "s1",
  title_en: "Mail: Your Feedback",
  status: "DRAFT",
  state: "DRAFT",
  organisations: [],
  recipients: [],
} as unknown as Survey;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Send a questionnaire", () => {
  it("asks each person ticked in the language on their row", async () => {
    const user = userEvent.setup();
    mockTenants.mockResolvedValue([{ slug: "acme-logistics", display_name: "Acme Logistics", status: "ACTIVE", is_live: true }] as never);
    mockPeople.mockResolvedValue([
      { user_id: "11111111-1111-4111-8111-111111111111", full_name: "Ama Mensah", email: "ama@acme.test", is_admin: true },
      { user_id: "22222222-2222-4222-8222-222222222222", full_name: "Kofi Owusu", email: "kofi@acme.test", is_admin: false },
    ]);
    mockSend.mockResolvedValue({ survey: SURVEY, sent: [{ slug: "acme-logistics", name: "Acme Logistics", link: "https://acme.example.test/support?survey=s1", invited: 2, told: 2, not_found: 0 }] });

    render(
      <ToastProvider>
        <SendModal survey={SURVEY} onClose={() => {}} onSent={() => {}} />
      </ToastProvider>,
    );
    await user.click(await screen.findByRole("checkbox", { name: /Acme Logistics/ }));
    await user.click(await screen.findByRole("checkbox", { name: /Ama Mensah/ }));
    await user.click(screen.getByRole("checkbox", { name: /Kofi Owusu/ }));

    // New people start in French; Kofi is switched to English on his row.
    const kofi = screen.getByRole("group", { name: "Language for Kofi Owusu" });
    await user.click(within(kofi).getByRole("button", { name: "English" }));
    await user.click(screen.getByRole("button", { name: "Send and Tell 2 People" }));

    expect(mockSend).toHaveBeenCalledWith("s1", {
      organisations: [
        {
          slug: "acme-logistics",
          people: [
            { user_id: "11111111-1111-4111-8111-111111111111", language: "fr" },
            { user_id: "22222222-2222-4222-8222-222222222222", language: "en" },
          ],
        },
      ],
      email: true,
    });
    // The result offers the link in both languages.
    expect(await screen.findByRole("button", { name: "Copy French Link for Acme Logistics" })).toBeTruthy();
  });
});
