/**
 * AI Control (Control audit AI-01, 15/12/2026): the no-budget notice is a
 * title and a sentence, not one run-on line.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const { sent } = vi.hoisted(() => ({ sent: [] as { path: string; method?: string; body: unknown }[] }));

vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, ...rest: unknown[]) => {
      const init = rest[0] as { method?: string; body?: unknown } | undefined;
      if (init?.body) sent.push({ path, method: init.method, body: init.body });
      return (mock.tenant as (p: string, ...r: unknown[]) => unknown)(path, ...rest);
    },
  };
});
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

  it("the company's switch for email summaries is in Settings, on until somebody turns it off (MLB-06)", async () => {
    renderScreen(<AiControlPage />, {
      path: "/control/ai",
      routes: {
        "/ai/governance/overview": OVERVIEW,
        "/ai/governance/budget": OVERVIEW.budget,
        "/ai/governance/features": [{ feature_key: "ai.mail_auto_summary", is_enabled: true }],
        "/ai/governance/features/ai.mail_auto_summary": { feature_key: "ai.mail_auto_summary", is_enabled: false },
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Settings" }));
    const line = await screen.findByRole("switch", { name: "Open a long email with its summary, without pressing Summarise" });
    expect(line).toBeChecked();
    await userEvent.click(line);
    await waitFor(() =>
      expect(sent).toContainEqual({ path: "/ai/governance/features/ai.mail_auto_summary", method: "PATCH", body: { is_enabled: false } }),
    );
  });
});
