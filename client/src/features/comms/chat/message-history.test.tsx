/**
 * Message History (owner decision, 24/12/2026: originals are kept, the thread
 * and the PDF show only the mark). Offered on a message that changed, to people
 * who hold Approve on Chat, and to nobody else.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CommMessage } from "@/lib/smartcomm-api";
import { MessageBubble } from "./message-bubble";
import { MessageHistoryDialog } from "./message-history";

const fx = vi.hoisted(() => ({ grants: new Set<string>(), entries: [] as unknown[] }));
vi.mock("@/lib/route-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/route-access")>()),
  useCan: () => (action: string) => fx.grants.has(action),
}));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }) }));
vi.mock("@/lib/certificate-api", () => ({ messageHistory: vi.fn(async () => ({ message_id: "m1", entries: fx.entries })) }));

const AT = "2026-12-22T08:00:00.000Z";
const message = (over: Partial<CommMessage>) =>
  ({ message_id: "m1", body: "Now this", created_at: AT, edited_at: null, deleted_at: null, reactions: [], attachments: [], ...over }) as CommMessage;

const bubble = (over: Partial<CommMessage>, onHistory = vi.fn()) => {
  render(
    <MemoryRouter>
      <MessageBubble message={message(over)} mine={false} meId="u2" onReply={vi.fn()} onForward={vi.fn()} onChanged={vi.fn()} onHistory={onHistory} />
    </MemoryRouter>,
  );
  return onHistory;
};

beforeEach(() => {
  fx.grants = new Set(["view", "create", "edit", "approve"]);
  fx.entries = [];
});

describe("Message History", () => {
  it("is on a deleted message for somebody with Approve, and only for them", async () => {
    const opened = bubble({ body: null, deleted_at: AT });
    await userEvent.click(screen.getByRole("button", { name: "Message History" }));
    expect(opened).toHaveBeenCalledWith(expect.objectContaining({ message_id: "m1" }));
  });

  it("is not offered without Approve", () => {
    fx.grants = new Set(["view", "create", "edit"]);
    bubble({ body: null, deleted_at: AT });
    expect(screen.getByText("This message was deleted")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Message History" })).toBeNull();
  });

  it("is in an edited message's menu, and not in the menu of one that never changed", async () => {
    bubble({ edited_at: AT });
    await userEvent.click(screen.getByRole("button", { name: "Message actions" }));
    expect(await screen.findByRole("menuitem", { name: "Message History" })).toBeInTheDocument();
  });

  it("has nothing to show for a message that never changed", async () => {
    bubble({});
    await userEvent.click(screen.getByRole("button", { name: "Message actions" }));
    await screen.findByRole("menuitem", { name: "Forward" });
    expect(screen.queryByRole("menuitem", { name: "Message History" })).toBeNull();
  });

  it("shows each version in order, and marks a record that was altered", async () => {
    fx.entries = [
      { kind: "SENT", body: "First words", at: AT, intact: true },
      { kind: "EDITED", body: "Second words", at: AT, intact: false },
      { kind: "DELETED", body: "Second words", at: AT, intact: true },
    ];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MessageHistoryDialog messageId="m1" onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("First words")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((li) => li.querySelector("span")?.textContent)).toEqual(["Sent", "Edited", "Deleted"]);
    // Said once: the deletion removed the words above it, it did not write them.
    expect(screen.getAllByText("Second words")).toHaveLength(1);
    expect(screen.getAllByText("Record altered")).toHaveLength(1);
  });
});
