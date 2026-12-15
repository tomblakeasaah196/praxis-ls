/**
 * AI Control (Control audit AI-01, 15/12/2026): the no-budget notice is a
 * title and a sentence, not one run-on line.
 */
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { AiControlPage } from "./pages";

const OVERVIEW = {
  budget: { cap_xaf: null, spent_xaf: 1200, warn_at_xaf: null, state: "OK", month_end: "2026-12-31" },
  questions: 3,
  avg_cost_per_question_xaf: 400,
  people: [],
  recent: [],
};

describe("AI Control", () => {
  it("says there is no monthly budget in a sentence of its own", async () => {
    renderScreen(<AiControlPage />, { path: "/control/ai", routes: { "/ai/governance/overview": OVERVIEW } });
    expect(await screen.findByText("No monthly budget is set.")).toBeInTheDocument();
    expect(screen.getByText("Praxis AI has no spending limit. Set one in Settings.")).toBeInTheDocument();
  });
});
