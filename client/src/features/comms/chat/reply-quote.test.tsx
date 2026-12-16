/**
 * A reply's quote (owner, 16 Dec 2026): it shows what the reply answers even
 * when that message is older than every page the reader holds (the server's
 * `reply_to` copy), and a tap on it opens that message. A bubble the thread
 * just opened carries the mark the CSS rings.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { MessageBubble } from "./message-bubble";
import type { CommMessage } from "@/lib/smartcomm-api";

vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

const reply = (over: Partial<CommMessage> = {}): CommMessage => ({
  message_id: "m9",
  group_id: "g1",
  sender_user_id: "u2",
  sender_name: "Joel Efala",
  body: "Yes, it is in",
  created_at: "2026-12-16T09:00:00.000Z",
  reply_to_message_id: "m2",
  reply_to: {
    message_id: "m2",
    body: "Is the BL in?",
    deleted: false,
    sender_name: "JBS Praxis",
    has_attachment: false,
  },
  reactions: [],
  attachments: [],
  ...over,
});

const show = (props: Partial<React.ComponentProps<typeof MessageBubble>>) =>
  render(
    <MemoryRouter>
      <MessageBubble
        message={reply()}
        mine={false}
        meId="me"
        onReply={() => {}}
        onForward={() => {}}
        onChanged={() => {}}
        {...props}
      />
    </MemoryRouter>,
  );

describe("a reply's quote", () => {
  it("is drawn from the server's copy when the quoted message is not held, and opens it", async () => {
    const onQuoteOpen = vi.fn();
    show({ onQuoteOpen });
    const quote = screen.getByRole("button", { name: "Show the message this replies to" });
    expect(quote).toHaveTextContent("JBS Praxis");
    expect(quote).toHaveTextContent("Is the BL in?");
    await userEvent.setup().click(quote);
    expect(onQuoteOpen).toHaveBeenCalledWith("m2");
  });

  it("prefers the held copy, and says when the quoted message was deleted", () => {
    show({
      repliedTo: { message_id: "m2", group_id: "g1", body: null, deleted_at: "2026-12-16T08:00:00.000Z" },
      onQuoteOpen: () => {},
    });
    expect(screen.getByRole("button", { name: "Show the message this replies to" })).toHaveTextContent("This message was deleted");
  });

  it("with nowhere to go it is plain text, not a button", () => {
    show({});
    expect(screen.queryByRole("button", { name: "Show the message this replies to" })).not.toBeInTheDocument();
    expect(screen.getByText("Is the BL in?")).toBeInTheDocument();
  });

  it("a bubble the thread just opened is marked", () => {
    const { container } = show({ flash: true });
    expect(container.querySelector('[data-message-bubble][data-flash="true"]')).not.toBeNull();
  });
});
