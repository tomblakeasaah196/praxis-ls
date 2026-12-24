/**
 * The task under a message that gives it (LED-09): what the card says, that it
 * says nothing to somebody who no longer has the task, and that the message
 * reads words first and is marked as automatic.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, renderScreen } from "@/test/screen-harness";
import type { CommMessage, TaskCard } from "@/lib/smartcomm-api";

const open = vi.hoisted(() => ({ allowed: true }));
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/lib/route-access", async () => ({
  ...(await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access")),
  useCanOpenRoute: () => () => open.allowed,
}));

import { useLocation } from "react-router-dom";
import { MessageBubble } from "./message-bubble";
import { TaskCardView } from "./task-card";

const CARD: TaskCard = {
  task_id: "t-1",
  title: "Answer the request from Atlantic Trading",
  status: "TO_DO",
  priority: "HIGH",
  due_at: "2026-12-24T17:00:00.000Z",
  time_zone: "Africa/Douala",
  assignee_id: "u-1",
  assignee_name: "Alice Doer",
  file: "DOS-2026-0041",
  client: "Atlantic Trading",
  gone: false,
  redacted: false,
  url: "/workspace/tasks?task=t-1",
};

function Where() {
  const at = useLocation();
  return <output data-testid="where">{at.pathname + at.search}</output>;
}
const draw = (card: TaskCard | null, label?: string) =>
  renderScreen(
    <>
      <TaskCardView card={card} label={label} />
      <Where />
    </>,
    { path: "/comms/chat" },
  );

const now = vi.spyOn(Date, "now");

beforeEach(() => {
  open.allowed = true;
  now.mockReturnValue(Date.parse("2026-12-23T09:00:00.000Z"));
});

describe("the task card", () => {
  it("shows the task as it is now, with its due date on the company's clock", () => {
    draw(CARD);
    expect(screen.getByText("Answer the request from Atlantic Trading")).toBeInTheDocument();
    expect(screen.getByText("To Do")).toBeInTheDocument();
    expect(screen.getByText("High")).toBeInTheDocument();
    expect(screen.getByText("Due 24/12/2026 at 18:00")).toBeInTheDocument();
    expect(screen.getByText("DOS-2026-0041 · Atlantic Trading")).toBeInTheDocument();
    expect(screen.getByText("With Alice Doer")).toBeInTheDocument();
  });

  it("leaves the date out when there is none, and says so when it has passed", () => {
    const { unmount } = draw({ ...CARD, due_at: null });
    expect(screen.queryByText(/^Due/)).not.toBeInTheDocument();
    unmount();
    now.mockReturnValue(Date.parse("2026-12-24T17:01:00.000Z"));
    const late = draw(CARD);
    expect(screen.getByText("Due 24/12/2026 at 18:00, overdue")).toBeInTheDocument();
    late.unmount();
    draw({ ...CARD, status: "DONE" });
    expect(screen.getByText("Due 24/12/2026 at 18:00")).toBeInTheDocument();
  });

  it("opens the task", async () => {
    draw(CARD);
    await userEvent.click(screen.getByRole("button", { name: "Open Task" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/workspace/tasks?task=t-1");
  });

  it("offers no button to somebody who cannot open My Workspace", () => {
    open.allowed = false;
    draw(CARD);
    expect(screen.queryByRole("button", { name: "Open Task" })).not.toBeInTheDocument();
  });

  it("keeps the title and nothing else once the task is somebody else's, or gone", () => {
    const hidden: TaskCard = { task_id: null, title: "Book the truck", gone: false, redacted: true, url: null };
    const { unmount } = draw(hidden);
    expect(screen.getByText("Book the truck")).toBeInTheDocument();
    expect(screen.getByText("You can no longer open this task.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    unmount();
    draw({ ...hidden, gone: true });
    expect(screen.getByText("This task was deleted.")).toBeInTheDocument();
  });
});

describe("the message above it", () => {
  const message = (over: Partial<CommMessage> = {}): CommMessage => ({
    message_id: "m-1",
    group_id: "g-1",
    sender_user_id: "u-boss",
    sender_name: "Marie Boss",
    body: "Hello Alice, please take care of this task. Thank you.",
    auto: { kind: "ASSIGNED" },
    created_at: "2026-12-23T09:00:00.000Z",
    attachments: [{ attachment_id: "a-1", attachment_kind: "TASK", task_id: "t-1", erp_label: CARD.title, task_card: CARD }],
    ...over,
  });
  const bubble = (m: CommMessage) =>
    renderScreen(<MessageBubble message={m} mine={false} onReply={() => {}} onForward={() => {}} onChanged={() => {}} />, { path: "/comms/chat" });

  it("reads its words first, then the task, and says it is automatic", () => {
    bubble(message());
    const words = screen.getByText("Hello Alice, please take care of this task. Thank you.");
    const title = screen.getByText(CARD.title as string);
    expect(words.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Automatic message")).toBeInTheDocument();
  });

  it("is not called automatic once a person has rewritten it", () => {
    bubble(message({ auto: null, body: "Alice, this one first please.", edited_at: "2026-12-23T09:05:00.000Z" }));
    expect(screen.queryByText("Automatic message")).not.toBeInTheDocument();
  });
});
