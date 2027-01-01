/**
 * Support & Feedback and the Help Center's viewers, in French: the list, an
 * empty one, one that a filter empties, a ticket with its answer, the note
 * after it, and the questionnaires above it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});
vi.mock("@/app/auth/auth-context", async () => {
  const { authContextMock } = await import("@/test/screen-harness");
  return authContextMock({ full_name: "P1", display_name: "P1", email: "p1@example.test" });
});
vi.mock("@/features/help/video-api", async () => {
  const actual = await vi.importActual<typeof import("@/features/help/video-api")>("@/features/help/video-api");
  const seen = { avatar_ref: null, last_seen_at: "2026-12-20T09:00:00Z", watched_seconds: 95, furthest_seconds: 60 };
  return {
    ...actual,
    fetchViewers: vi.fn(async () => ({
      slug: "v1", title: { en: "V1", fr: "V1" }, duration: 120,
      viewers: [
        { ...seen, user_id: "u1", name: "P1", opens: 1, finished: true },
        { ...seen, user_id: "u2", name: "P2", opens: 3, finished: false },
      ],
      not_watched: [{ user_id: "u3", name: "P3", avatar_ref: null }],
    })),
  };
});

import i18n from "@/lib/i18n";
import { VideoViewersDialog } from "@/features/help/video-viewers";
import { seriesLine } from "@/features/help/video-api";
import { leftInEnglish, type TwoLanguageScreen } from "@/test/two-languages";
import { SupportPage } from "./support-page";
import { TicketThreadModal } from "./ticket-thread";

const T = { body: "B1", raised_by_email: "p2@example.test", raised_by_name: "P2", csat: null, created_at: "2026-12-08T10:00:00Z" };
const KINDS = ["SUPPORT", "BUG", "FEATURE", "BILLING", "SECURITY", "DATA", "COMMS", "URGENT", "REQUEST"];
const STATES = ["NEW", "TRIAGED", "IN_PROGRESS", "SHIPPED", "DECLINED"];
const TICKETS = KINDS.map((kind, i) => ({ ...T, ticket_id: `t${i}`, kind, status: STATES[i % 5], title: `T${i}` }));
const SURVEY = {
  survey_id: "s1", feature_route: "/comms/mail", feature_title: "F1", feature_title_fr: "F1", title_en: "Q1", title_fr: "Q1", intro_en: "", intro_fr: "",
  closes_on: "2026-12-31", sent_at: null, question_count: 3, state: "OPEN", answered_at: null, answer_updated_at: null, invited: true, invited_by: null, language: null,
};
const SURVEYS = [SURVEY, { ...SURVEY, survey_id: "s2", question_count: 1, answered_at: "2026-12-20T10:00:00Z" }, { ...SURVEY, survey_id: "s3", state: "CLOSED" }];
const THREAD = {
  ...TICKETS[3],
  attachments: [],
  replies: [{ reply_id: "r1", author_side: "PRAXIS", author_label: null, author_name: null, body: "B2", is_internal: false, created_at: T.created_at, attachments: [] }],
};

const SCREENS: Record<string, TwoLanguageScreen> = {
  "the list": { ui: <SupportPage />, routes: { "/support/tickets": TICKETS, "/support/surveys": SURVEYS }, ready: () => screen.findAllByText("T3") },
  "no ticket yet": { ui: <SupportPage />, routes: { "/support/tickets": [], "/support/surveys": [] }, ready: () => screen.findByText(/^(No tickets yet|Aucun ticket pour le moment)$/) },
  "nothing found": {
    ui: <SupportPage />,
    routes: { "/support/tickets": TICKETS, "/support/surveys": [] },
    ready: async () => {
      await screen.findAllByText("T3");
      await userEvent.type(screen.getByRole("searchbox"), "zzz");
      await screen.findByText(/^(No ticket matches that|Aucun ticket ne correspond à votre recherche)$/);
    },
  },
  "the note": {
    ui: <SupportPage />,
    routes: { "/support/tickets": TICKETS, "/support/surveys": [], "/support/tickets/t3": THREAD },
    ready: async () => {
      // From the ticket: its row carries no button.
      await userEvent.click((await screen.findAllByRole("button", { name: /T3/ }))[0]);
      await userEvent.click(await screen.findByRole("button", { name: /^(Rate the Fix|Noter la résolution)$/ }));
      await screen.findByRole("dialog", { name: /^(Rate This Resolution|Noter la résolution)$/ });
    },
  },
  "a ticket": {
    ui: <TicketThreadModal ticketId="t3" onClose={() => {}} onChanged={() => {}} onRate={() => {}} />,
    routes: { "/support/tickets/t3": THREAD },
    ready: () => screen.findByText("B2"),
  },
  "a ticket with no answer": {
    ui: <TicketThreadModal ticketId="t3" onClose={() => {}} onChanged={() => {}} />,
    routes: { "/support/tickets/t3": { ...THREAD, replies: [] } },
    ready: () => screen.findByText("B1"),
  },
  "who watched a video": { ui: <VideoViewersDialog slug="v1" lang="fr" open onClose={() => {}} />, ready: () => screen.findByText("P2") },
};

/** Spelt the same in both languages, or a name. */
const SAME = new Set(["Ticket", "Type", "Urgent", "Note", "Praxis", "Questions", "question", "questions", "Total", "Total,", "min", "PNG", "JPEG", "WebP", "GIF"]);

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("Support & Feedback, in French", () => {
  it.each(Object.keys(SCREENS))("%s", async (name) => {
    const { read, left } = await leftInEnglish(SCREENS[name], SAME);
    expect(read).toBeGreaterThan(3);
    expect(left.join("\n")).toBe("");
  });

  it("names a video's series like its place in the menu", () => {
    const v = { series: "Smart Comms", part: 2, parts: 2 };
    expect(seriesLine(v, "fr")).toBe("Communications, partie 2 sur 2");
    expect(seriesLine({ ...v, series: "Empower" }, "fr")).toBe("Équipes, partie 2 sur 2");
    expect(seriesLine(v, "en")).toBe("Smart Comms, Part 2 of 2");
  });
});
