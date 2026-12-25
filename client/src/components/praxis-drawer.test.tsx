/**
 * The Praxis AI panel on a phone (found filming Praxis AI, 09/12/2026): the question box is not
 * focused there, so as not to raise the keyboard, and Radix focused the first button instead,
 * New Conversation, whose tooltip then covered the panel's header until the first tap.
 */
import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PraxisDrawer } from "./praxis-drawer";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("@/components/ai-actions", () => ({ useAiEnabled: () => true }));
vi.mock("@/lib/route-access", () => ({ useCanOpenRoute: () => () => true }));
const stable = vi.hoisted(() => {
  const scope = { key: "all", label: "All My Work" };
  return {
    scopes: [scope],
    scope,
    screen: { route: "/billing", title: "Billing" },
    thread: {
      turns: [], busy: false, confirming: null, conversationId: null, doneActions: {},
      send: () => {}, retry: () => {}, newThread: () => {}, confirmAction: () => {},
    },
  };
});
vi.mock("@/components/ai/context", () => ({
  useAiScopes: () => stable.scopes,
  useScreenContext: () => stable.screen,
  scopeForPath: () => stable.scope,
  suggestionsFor: () => [],
}));
vi.mock("@/components/ai/thread", () => ({ useAiThread: () => stable.thread }));
vi.mock("@/components/ai/composer", () => ({
  AiComposer: ({ startWith }: { startWith?: string }) => <textarea aria-label="Ask Praxis" defaultValue={startWith} />,
  askScreen: () => null,
}));

describe("PraxisDrawer focus on a phone", () => {
  it("focuses the panel, not the New Conversation button, so no tooltip covers the header", async () => {
    render(
      <MemoryRouter>
        <TooltipProvider>
          <PraxisDrawer />
        </TooltipProvider>
      </MemoryRouter>,
    );
    await act(async () => {
      window.dispatchEvent(new CustomEvent("praxis:open-copilot", { detail: {} }));
    });
    const panel = await screen.findByRole("dialog", { name: "Praxis AI" });
    expect(document.activeElement).toBe(panel);
    expect(screen.getByRole("button", { name: "Start a new conversation" })).not.toHaveFocus();
  });
});

it("opens with a question begun elsewhere in the box, and sends nothing", async () => {
  const send = vi.spyOn(stable.thread, "send");
  render(
    <MemoryRouter>
      <TooltipProvider>
        <PraxisDrawer />
      </TooltipProvider>
    </MemoryRouter>,
  );
  const open = (detail: object) => act(async () => { window.dispatchEvent(new CustomEvent("praxis:open-copilot", { detail })); });
  await open({ draft: "In my notes: Kribi" });
  expect(await screen.findByLabelText("Ask Praxis")).toHaveValue("In my notes: Kribi");
  expect(send).not.toHaveBeenCalled();
  // The next one to open it starts clean.
  await open({});
  expect(screen.getByLabelText("Ask Praxis")).toHaveValue("");
});
