/**
 * The answer panel of the Praxis AI page (found filming Praxis AI, 09/12/2026).
 *
 * The page reopens your latest conversation by itself. Picking that same
 * conversation in the list emptied the panel, and since an open conversation is
 * not reloaded, nothing filled it again: Sources and Table stayed greyed out
 * beside an answer that had both. Its Table also never counted the answer's own
 * Table page, only tables typed into the text.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ToastProvider } from "@/components/ui/toast";
import { AiWorkspace } from "./workspace";

const stable = vi.hoisted(() => {
  const turns = [
    { id: "u1", role: "user", text: "How much do our customers owe us?" },
    {
      id: "a1",
      role: "assistant",
      text: "Your customers owe **6 847 500 XAF** on 1 open invoice.",
      messageId: "a1",
      conversationId: "c1",
      sources: [{ href: "/finance/invoices", label: "Invoices", count: 3 }],
      visuals: {
        version: 1,
        tables: [
          {
            n: 1,
            title: "Final Invoices",
            columns: [{ key: "doc_number", label: "Doc Number", type: "text" }],
            rows: [{ doc_number: "SBX-INV-0001" }],
            total: 1,
            complete: true,
          },
        ],
      },
    },
  ];
  const noop = () => {};
  return {
    user: { id: "u", first_name: "Serge" },
    scopes: [{ key: "all", label: "All My Work" }],
    thread: {
      turns,
      busy: false,
      confirming: null,
      conversationId: "c1",
      doneActions: {},
      conversations: [{ ai_conversation_id: "c1", title: "How much do our customers owe us?" }],
      loadingConversations: false,
      loadingHistory: false,
      send: noop,
      retry: noop,
      newThread: noop,
      confirmAction: noop,
      openConversation: noop,
      loadConversations: noop,
      patchConversation: noop,
      removeConversation: noop,
    },
  };
});

vi.mock("@/components/ai-actions", () => ({ useAiEnabled: () => true }));
vi.mock("@/app/auth/auth-context", () => ({ useAuth: () => ({ user: stable.user }) }));
vi.mock("@/components/ai/thread", () => ({ useAiThread: () => stable.thread }));
vi.mock("./history-rail", () => ({
  AiHistoryRail: ({ onOpen }: { onOpen: (id: string) => void }) => (
    <button type="button" onClick={() => onOpen("c1")}>
      Open the conversation already on screen
    </button>
  ),
}));

const panel = () => within(screen.getByRole("complementary", { name: "Answer panel" }));
const panelTab = async (name: RegExp) => within(await screen.findByRole("complementary", { name: "Answer panel" })).getByRole("tab", { name });

describe("the Praxis AI page's answer panel", () => {
  it("keeps the answer's table and sources when the conversation already open is picked again", async () => {
    localStorage.setItem("praxis.ai.workspace.panes", JSON.stringify({ left: true, right: true }));
    render(
      <MemoryRouter initialEntries={["/ai"]}>
        <ToastProvider>
          <TooltipProvider>
            <AiWorkspace />
          </TooltipProvider>
        </ToastProvider>
      </MemoryRouter>,
    );
    const tableTab = await panelTab(/^Table/);
    expect(tableTab).toBeEnabled();

    await userEvent.click(screen.getByRole("button", { name: "Open the conversation already on screen" }));

    expect(panel().getByRole("tab", { name: /^Table/ })).toBeEnabled();
    expect(panel().getByRole("tab", { name: /^Sources/ })).toBeEnabled();
    await userEvent.click(panel().getByRole("tab", { name: /^Table/ }));
    expect(panel().queryByText("No tables in this answer")).toBeNull();
    expect(panel().getAllByText("SBX-INV-0001").length).toBeGreaterThan(0);
  });
});
