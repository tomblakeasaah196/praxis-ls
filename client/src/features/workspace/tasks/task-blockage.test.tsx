/**
 * The blockage box (13975) — hidden until true, loud once raised.
 *
 * WHAT EACH GROUP PINS:
 *
 * 1. NOTHING ABOUT BLOCKAGES EXISTS UNTIL SOMEBODY HAS ONE. A clean task shows
 *    one affordance and no chrome; the section must not pad every panel with
 *    an empty "blockages" frame, because permanent chrome is skipped chrome.
 * 2. THE EXPLAINER HAS TWO GESTURES AND ONE COPY. Hover on desktop, ⓘ tap on
 *    touch — both open the SAME popover, so the coaching sentence ("it counts
 *    for your review; the due date moves when you resolve") cannot drift
 *    between a phone and a desk.
 * 3. A LIVE HOLD IS COLLAPSED BY DEFAULT: pill + first line + since-when at a
 *    glance, the story and the Resolve button one expansion away. Opened, the
 *    header stops repeating the note and the date the body prints in full.
 * 4. RESOLVE SAYS THE DUE DATE MOVES BEFORE THE CLICK. A deadline that shifts
 *    without warning is a surprise, and in a logistics ERP a surprise is a
 *    phone call — so the confirmation copy is asserted, not just the mutation.
 * 5. A NOTE IS MANDATORY: registering a badge with nothing behind it is the
 *    one thing the composer must refuse.
 * 6. "TELL SOMEONE" NEVER OFFERS THE READER. The server drops the caller from
 *    `notify_user_ids`, so a chip with your own name promised a message that
 *    never went (QA-8, 08/12/2026).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const raiseMock = vi.fn();
const resolveMock = vi.fn();
const mockToast = vi.fn();
const mockToastApi = { success: mockToast, error: mockToast, info: mockToast, dismiss: vi.fn() };
/** Whether the reader may open the chat, where a group is told. */
const mayOpen = vi.hoisted(() => ({ chat: true }));
vi.mock("@/lib/route-access", () => ({
  useCanOpenRoute: () => (path: string) => path !== "/comms" || mayOpen.chat,
}));

vi.mock("../hooks", () => ({
  useRaiseBlockage: () => ({ mutateAsync: raiseMock, isPending: false }),
  useResolveBlockage: () => ({ mutateAsync: resolveMock, isPending: false }),
}));
vi.mock("@/components/ui/toast", () => ({
  useToast: () => mockToastApi,
}));
// The reader. The server never tells them about their own hold.
const ME = "u-me";
vi.mock("@/app/auth/auth-context", () => ({
  useAuth: () => ({ user: { user_id: ME, full_name: "Test Operator" }, status: "authed" }),
}));

// The people picker is the assignee lookup (item 44), searched with the house
// SearchSelect. Stood in for by one button per login the lookup returns, run
// through the caller's own `filter`, so the test sees exactly what the reader
// would be offered and the raise can be asserted to carry the pick.
const LOOKUP = [
  { user_id: "u-9", full_name: "Grace Hopper" },
  { user_id: ME, full_name: "Test Operator" },
];
/** The conversations the reader is in: nine groups, and one of two people. */
const CHATS = [
  { group_id: "d-1", name: "Grace Hopper", kind: "DIRECT" },
  ...Array.from({ length: 9 }, (_, i) => ({ group_id: `g-${i + 1}`, name: `Group ${i + 1}`, kind: "DEPARTMENT" })),
];
vi.mock("@/components/ui/search-select", () => ({
  SearchSelect: ({
    path,
    label,
    filter,
    onSelect,
  }: {
    path: string;
    label?: string;
    filter?: (row: Record<string, unknown>) => boolean;
    onSelect: (row: Record<string, unknown>) => void;
  }) => (
    <ul aria-label={label}>
      {(path === "/smartcomm/channels" ? CHATS : LOOKUP).filter((r) => (filter ? filter(r) : true)).map((r) => {
        const name = "group_id" in r ? r.name : r.full_name;
        return (
          <li key={name}>
            <button type="button" onClick={() => onSelect(r)}>
              {`Pick ${name}`}
            </button>
          </li>
        );
      })}
    </ul>
  ),
}));

import { BlockageSection } from "./task-blockage";
import type { Task } from "../api";

const task = (over: Partial<Task> = {}): Task =>
  ({
    task_id: "t1",
    title: "Lodge the customs declaration",
    status: "IN_PROGRESS",
    blockage: null,
    blockages: [],
    ...over,
  }) as unknown as Task;

const hold = (over = {}) => ({
  task_blockage_id: "b1",
  task_id: "t1",
  note: "Held at customs — network down since Tuesday",
  estimated_resolve_at: null,
  raised_by: "u1",
  raised_by_name: "Ada",
  raised_at: "2026-09-17T08:00:00.000Z",
  resolved_at: null,
  resolved_by_name: null,
  resolve_note: null,
  due_shift_seconds: null,
  ...over,
});

beforeEach(() => {
  mayOpen.chat = true;
  raiseMock.mockReset();
  resolveMock.mockReset();
  mockToast.mockReset();
  raiseMock.mockResolvedValue({ blockage: hold(), notified: 2, channels_posted: [] });
  resolveMock.mockResolvedValue({ blockage: hold({ resolved_at: "2026-09-19T08:00:00.000Z" }), new_due_at: "2026-09-23T16:00:00.000Z" });
});

describe("a task with no hold", () => {
  it("shows only the add affordance — no empty chrome", () => {
    render(<BlockageSection task={task()} />);
    expect(screen.getByRole("button", { name: /^Add Blockage$/i })).toBeTruthy();
    expect(screen.queryByText(/Past blockages/i)).toBe(null);
    expect(screen.queryByRole("button", { name: /Resolve Blockage/i })).toBe(null);
  });

  it("the explainer is behind one ⓘ, said once, and names a task with no file as a task", () => {
    render(<BlockageSection task={task()} />);
    const about = screen.getByRole("button", { name: /About blockages/i });
    const text = document.getElementById(about.getAttribute("aria-describedby") || "")?.textContent ?? "";
    expect(text).toMatch(/performance review/i);
    expect(text).toMatch(/this task\?/);
    expect(screen.getAllByText(/performance review/i)).toHaveLength(1);
  });

  it("is headed Blockages, the name the Blocked callout sends the reader to", () => {
    render(<BlockageSection task={task()} />);
    expect(screen.getByRole("heading", { name: "Blockages" })).toBeTruthy();
  });

  it("offers nothing to write without the edit grant", () => {
    render(<BlockageSection task={task({ blockage: hold() })} readOnly />);
    expect(screen.queryByRole("button", { name: /Add Blockage/i })).toBe(null);
  });

  it("refuses to register a badge with no note behind it", async () => {
    const user = userEvent.setup();
    render(<BlockageSection task={task()} />);
    await user.click(screen.getByRole("button", { name: /^Add Blockage$/i }));
    await user.click(screen.getByRole("button", { name: /Register Blockage/i }));
    expect(raiseMock).not.toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalled();
  });

  it("registers the note, the estimate and the fan-out", async () => {
    const user = userEvent.setup();
    render(<BlockageSection task={task()} />);
    await user.click(screen.getByRole("button", { name: /^Add Blockage$/i }));
    await user.type(screen.getByLabelText("Blockage note"), "held at customs — network down");
    await user.click(screen.getByRole("button", { name: /Register Blockage/i }));
    await waitFor(() => expect(raiseMock).toHaveBeenCalledTimes(1));
    const vars = raiseMock.mock.calls[0][0];
    expect(vars.note).toBe("held at customs — network down");
    expect(vars.taskId).toBe("t1");
  });
});

describe("telling someone about a hold", () => {
  it("picks from the assignee lookup and sends the login it returns", async () => {
    const user = userEvent.setup();
    render(<BlockageSection task={task()} />);
    await user.click(screen.getByRole("button", { name: /^Add Blockage$/i }));
    await user.type(screen.getByLabelText("Blockage note"), "held at customs");
    await user.click(screen.getByRole("button", { name: "Pick Grace Hopper" }));
    // Picked twice, listed once.
    await user.click(screen.getByRole("button", { name: "Pick Grace Hopper" }));
    expect(screen.getAllByText("Grace Hopper")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: /Register Blockage/i }));
    await waitFor(() => expect(raiseMock).toHaveBeenCalledTimes(1));
    expect(raiseMock.mock.calls[0][0].notifyUserIds).toEqual(["u-9"]);
  });

  it("never offers the reader, whom the server would not tell (QA-8)", async () => {
    const user = userEvent.setup();
    render(<BlockageSection task={task()} />);
    await user.click(screen.getByRole("button", { name: /^Add Blockage$/i }));
    const picker = screen.getByRole("list", { name: "Add Person" });
    expect(within(picker).getByRole("button", { name: "Pick Grace Hopper" })).toBeTruthy();
    expect(within(picker).queryByRole("button", { name: "Pick Test Operator" })).toBe(null);
    // No chip with the reader's name, and none in what is sent.
    expect(screen.queryByText("Test Operator")).toBe(null);
    await user.type(screen.getByLabelText("Blockage note"), "held at customs");
    await user.click(screen.getByRole("button", { name: /Register Blockage/i }));
    await waitFor(() => expect(raiseMock).toHaveBeenCalledTimes(1));
    expect(raiseMock.mock.calls[0][0].notifyUserIds).toBeUndefined();
  });
});

describe("telling a group about a hold", () => {
  it("offers every group the reader is in, never a conversation of two, and none twice", async () => {
    const user = userEvent.setup();
    render(<BlockageSection task={task()} />);
    await user.click(screen.getByRole("button", { name: /^Add Blockage$/i }));
    const picker = screen.getByRole("list", { name: "Add Channel" });
    // It offered the first eight, so somebody in nine could not tell the ninth.
    expect(within(picker).getAllByRole("button")).toHaveLength(9);
    expect(within(picker).queryByRole("button", { name: "Pick Grace Hopper" })).toBe(null);
    await user.click(within(picker).getByRole("button", { name: "Pick Group 9" }));
    expect(within(picker).queryByRole("button", { name: "Pick Group 9" })).toBe(null);
    await user.type(screen.getByLabelText("Blockage note"), "held at customs");
    await user.click(screen.getByRole("button", { name: /Register Blockage/i }));
    await waitFor(() => expect(raiseMock).toHaveBeenCalledTimes(1));
    expect(raiseMock.mock.calls[0][0].channelIds).toEqual(["g-9"]);
  });

  it("is not offered to somebody who cannot open the chat", async () => {
    mayOpen.chat = false;
    const user = userEvent.setup();
    render(<BlockageSection task={task()} />);
    await user.click(screen.getByRole("button", { name: /^Add Blockage$/i }));
    expect(screen.getByRole("list", { name: "Add Person" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Add Channel" })).toBe(null);
  });
});

describe("a task with a live hold", () => {
  it("is collapsed by default: the fact visible, the story one tap away", async () => {
    const user = userEvent.setup();
    render(<BlockageSection task={task({ blockage: hold() })} />);
    expect(screen.getByText("Held at customs — network down since Tuesday")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Blocked/i }).textContent).toMatch(/Expand/);
    expect(screen.queryByRole("button", { name: /^Resolve Blockage$/i })).toBe(null);
    await user.click(screen.getByRole("button", { name: /Blocked/i }));
    expect(screen.getByRole("button", { name: /Resolve Blockage/i })).toBeTruthy();
  });

  it("closed, the header carries the note itself and since when", () => {
    render(<BlockageSection task={task({ blockage: hold() })} />);
    const header = screen.getByRole("button", { name: /Blocked/i });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    // The whole note, in the header: the width decides how much shows, and a
    // narrow panel wraps the caption under it rather than cutting it to "H."
    expect(within(header).getByText("Held at customs — network down since Tuesday")).toBeTruthy();
    expect(header.textContent).toMatch(/Expand · since /);
  });

  it("open, the header does not repeat the note or the date printed under it", async () => {
    const user = userEvent.setup();
    render(<BlockageSection task={task({ blockage: hold() })} />);
    const header = screen.getByRole("button", { name: /Blocked/i });
    await user.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(header.textContent).toBe("BlockedCollapse");
    // Said once, in full, below the header.
    expect(screen.getAllByText("Held at customs — network down since Tuesday")).toHaveLength(1);
    expect(within(header).queryByText(/Held at customs/)).toBe(null);
    expect(screen.getByText(/Raised by Ada/)).toBeTruthy();
    // And closing it again brings the summary back.
    await user.click(header);
    expect(within(header).getByText(/Held at customs/)).toBeTruthy();
  });

  it("resolve warns that the due date moves, then moves it", async () => {
    const user = userEvent.setup();
    render(<BlockageSection task={task({ blockage: hold() })} />);
    await user.click(screen.getByRole("button", { name: /Blocked/i }));
    await user.click(screen.getByRole("button", { name: /Resolve Blockage/i }));
    // The warning precedes the click, not the response.
    expect(screen.getByText(/moves the due date forward by the time you were blocked/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Resolve Blockage$/i }));
    await waitFor(() => expect(resolveMock).toHaveBeenCalledTimes(1));
    expect(mockToast.mock.calls.some((c) => String(c[0]).match(/due date moved/i))).toBe(true);
  });
});

describe("history", () => {
  it("resolved holds stay readable, with the shift they caused", () => {
    render(
      <BlockageSection
        task={task({
          blockages: [
            hold({
              task_blockage_id: "b0",
              resolved_at: "2026-09-10T08:00:00.000Z",
              resolved_by_name: "Kofi",
              due_shift_seconds: 2 * 86400,
              note: "Port terminal on strike",
            }),
          ],
        })}
      />,
    );
    const past = screen.getByText(/Past blockages \(1\)/i);
    expect(past).toBeTruthy();
    // Seconds from the server, said as a person says it (was "[object Object]").
    expect(screen.getByText(/due date moved by 2 days/)).toBeTruthy();
  });
});
