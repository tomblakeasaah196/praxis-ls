/**
 * A conversation the server refuses is left, not asked for again.
 *
 * Audit of 08/12/2026: 1,091 refused requests in two days on
 * `GET /smartcomm/channels/:id/messages`. The thread opened whatever
 * `?channel=` was in the address bar and re-polled every 8 seconds with no stop
 * on an error, so one refused conversation in one open tab was a request every
 * 8 seconds for as long as the tab lived.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { TeamChatPage } from "./team-chat";
import { isRefusedChannel } from "./refused-channel";

const fixture = vi.hoisted(() => ({
  /** What `GET /channels/:id/messages` fails with; null = it answers. */
  threadError: null as null | string,
  markRead: [] as string[],
  reloads: 0,
  toasts: [] as string[],
}));

vi.mock("@/app/auth/auth-context", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/lib/comms-socket", () => ({
  useCommsChannel: () => ({ setTyping: vi.fn() }),
  getCommsSocket: () => ({ connected: false, on: vi.fn(), off: vi.fn(), emit: vi.fn() }),
}));
vi.mock("@/lib/smartcomm-api", () => ({
  // The group's members, for @mentions: none in these fixtures.
  listMembers: () => [],
  listChannels: () => [{ group_id: "one", name: "Operations", kind: "GROUP", unread: 0 }],
  listColleagues: () => [],
  getChannel: () => ({ group_id: "one", name: "Operations", kind: "GROUP" }),
  getThread: () => {
    if (fixture.threadError) throw Object.assign(new Error("refused"), { code: fixture.threadError });
    return { messages: [{ message_id: "m1", body: "Hello" }] };
  },
  markRead: (id: string) => {
    fixture.markRead.push(id);
    return Promise.resolve();
  },
  fetchCallCapabilities: async () => ({ calls: false, can_dial: false, recording: false, settings_admin: false }),
}));
// The real hook's contract, reduced: a failed load is `data: null` plus the
// server's machine code in `errorCode`, and `reload` asks again.
vi.mock("@/lib/use-resource", () => ({
  useResource: (load: () => unknown) => {
    const reload = () => {
      fixture.reloads += 1;
    };
    try {
      return { data: load(), error: null, errorCode: null, loading: false, reload };
    } catch (e) {
      return { data: null, error: "refused", errorCode: (e as { code: string }).code, loading: false, reload };
    }
  },
  errMsg: String,
}));
vi.mock("./chat/composer", () => ({ Composer: () => <div>Message composer</div> }));
vi.mock("./chat/forward-dialog", () => ({ ForwardDialog: () => null }));
vi.mock("./chat/message-bubble", () => ({ MessageBubble: ({ message }: { message: { body: string } }) => <div>{message.body}</div> }));
vi.mock("@/app/branding/branding-context", () => ({ useBranding: () => ({ branding: null }) }));
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({
    success: () => {},
    error: () => {},
    info: (m: string) => fixture.toasts.push(m),
  }),
}));

let search = "";
function Where() {
  search = useLocation().search;
  return null;
}
const page = () => (
  <MemoryRouter initialEntries={["/comms?channel=one"]}>
    <TeamChatPage />
    <Where />
  </MemoryRouter>
);

beforeEach(() => {
  fixture.threadError = null;
  fixture.markRead = [];
  fixture.reloads = 0;
  fixture.toasts = [];
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a refused conversation (the 1,091-request loop)", () => {
  it("leaves the conversation, says why, and marks nothing read", () => {
    fixture.threadError = "NOT_A_MEMBER";
    render(page());
    expect(search).not.toContain("channel=");
    expect(fixture.toasts).toEqual([
      "That conversation is not open to you. You may have been removed from it.",
    ]);
    expect(fixture.markRead).toEqual([]);
    expect(screen.getByText("Pick a conversation to start.")).toBeInTheDocument();
  });

  it("asks the server again only on the list's own clock, never every 8 seconds for the thread", () => {
    fixture.threadError = "NOT_A_MEMBER";
    render(page());
    const before = fixture.reloads;
    act(() => {
      vi.advanceTimersByTime(8000 * 5);
    });
    // The list's 15-second reconciler is the only clock left: 40 s is two ticks
    // of it, and none of the thread's eight.
    expect(fixture.reloads - before).toBe(2);
  });

  it("a conversation that opens keeps its fallback poll and is marked read", () => {
    render(page());
    expect(search).toContain("channel=one");
    expect(fixture.markRead).toEqual(["one"]);
    const before = fixture.reloads;
    act(() => {
      vi.advanceTimersByTime(16000);
    });
    // Two thread ticks (8 s, 16 s) and one list tick (15 s).
    expect(fixture.reloads - before).toBe(3);
  });
});

describe("what counts as refused", () => {
  it("is the server saying the conversation is not this person's to read", () => {
    for (const code of ["NOT_A_MEMBER", "NOT_FOUND", "PERMISSION_DENIED", "INVALID_VALUE"]) {
      expect(isRefusedChannel(code)).toBe(true);
    }
  });
  it("is never a failure that can pass, so the poll still notices it recover", () => {
    for (const code of [null, undefined, "", "INTERNAL_ERROR", "NETWORK_ERROR", "SERVICE_UNAVAILABLE"]) {
      expect(isRefusedChannel(code)).toBe(false);
    }
  });
});
