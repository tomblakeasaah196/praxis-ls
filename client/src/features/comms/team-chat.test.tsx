import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TeamChatPage } from "./team-chat";

const fixture = vi.hoisted(() => ({
  channel: { group_id: "one", name: "Operations", kind: "DIRECT", unread: 0 } as Record<string, unknown>,
  /** What `GET /channels/:id` answers. `undefined` = the same record as the list. */
  detail: undefined as unknown,
  colleagues: [] as { user_id: string; full_name: string; email: string }[],
  /** The open group's members, for @mentions. */
  members: [] as { user_id: string; full_name: string }[],
  created: [] as unknown[],
  messages: [{ message_id: "m1", body: "Hello" }],
  /**
   * The preview map the server attaches to a thread response. `undefined` is a
   * state of its own: it is what an older server (or a switched-off feature)
   * sends, and the bubbles must then render plain links rather than cards.
   */
  // Typed because the fixture is shared with the mock above and `undefined` alone
  // would make every assignment below a type error.
  links: undefined as undefined | Record<string, { state: string; title?: string }>,
  /** PR-6 (F10): what the calls UI may offer this person. */
  caps: { calls: true, can_dial: true, recording: false, settings_admin: false },
  /** Every mark-read the page sent, by channel. */
  reads: [] as string[],
  /** The calls of the open thread's page. */
  calls: [] as unknown[],
  /** What a post does; replaced per test. */
  post: (..._args: unknown[]): Promise<unknown> => new Promise(() => {}),
  /** Extra channels for the list-order tests. */
  more: [] as Record<string, unknown>[],
  /** Whether the latest page says an older one exists. */
  hasMore: false,
  /** What `getThread(id, { beforeId })` answers: the page before that message. */
  older: (_beforeId: string): unknown => ({ messages: [], calls: [], has_more: false }),
  /** Every older-page read, by the message it was read before. */
  olderReads: [] as string[],
  /** Every read that reaches back to one message (`through_id`). */
  throughReads: [] as { beforeId?: string; throughId: string }[],
  /** What such a read answers. */
  through: (_throughId: string): unknown => ({ messages: [], calls: [], has_more: false }),
  /** The group's change lines on the latest page. */
  events: [] as unknown[],
  /** What a page of the list answers, by its query; every read recorded. */
  listFor: (_opts: { q?: string; after?: string | null }): unknown => [],
  listReads: [] as { q?: string; after?: string | null }[],
}));
vi.mock("@/app/auth/auth-context", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
const socket = vi.hoisted(() => ({
  handlers: new Map<string, Set<(p?: unknown) => void>>(),
  channel: {} as Record<string, (p?: unknown) => void>,
}));
vi.mock("@/lib/comms-socket", () => ({
  useCommsChannel: (_id: string, handlers: Record<string, (p?: unknown) => void>) => {
    socket.channel = handlers;
    return { setTyping: vi.fn() };
  },
  getCommsSocket: () => ({
    connected: false,
    on: (e: string, fn: (p?: unknown) => void) => {
      if (!socket.handlers.has(e)) socket.handlers.set(e, new Set());
      socket.handlers.get(e)!.add(fn);
    },
    off: (e: string, fn: (p?: unknown) => void) => socket.handlers.get(e)?.delete(fn),
    emit: vi.fn(),
  }),
}));
/** What the bell is told: which alerts were read one by one, and what a read took out of it. */
const bell = vi.hoisted(() => ({ read: [] as string[], told: [] as unknown[] }));
vi.mock("@/lib/alerts-read", () => ({
  readAlert: async (id: string) => { bell.read.push(id); },
  alertsRead: (read: unknown) => { bell.told.push(read); },
}));
vi.mock("@/lib/smartcomm-api", () => ({
  // The group's members, for @mentions: none in these fixtures.
  listMembers: () => fixture.members,
  listChannels: (opts: { q?: string; after?: string | null } = {}) => {
    fixture.listReads.push(opts);
    return opts.q || opts.after ? fixture.listFor(opts) : [fixture.channel, ...fixture.more];
  },
  // Group Info's shared strip: nothing shared in these fixtures.
  listShared: async () => ({ group_id: "one", kind: "PHOTOS", items: [], has_more: false, counts: { photos: 0, files: 0 } }),
  createChannel: async (body: unknown) => { fixture.created.push(body); return { group_id: "new" }; },
  getChannel: () => (fixture.detail === undefined ? fixture.channel : fixture.detail), getThread: (_id: string, opts: { beforeId?: string; throughId?: string } = {}) => {
    if (opts.throughId) {
      fixture.throughReads.push({ beforeId: opts.beforeId, throughId: opts.throughId });
      return fixture.through(opts.throughId);
    }
    if (opts.beforeId) {
      fixture.olderReads.push(opts.beforeId);
      return fixture.older(opts.beforeId);
    }
    return { messages: fixture.messages, links: fixture.links, calls: fixture.calls, events: fixture.events, has_more: fixture.hasMore };
  },
  markRead: (id: string) => { fixture.reads.push(id); return Promise.resolve({ ok: true, alerts: 2 }); },
  postMessage: (...args: unknown[]) => fixture.post(...args),
  fetchCallCapabilities: async () => fixture.caps,
  fetchCallProcessing: async () => ({ recording_enabled: false, transcription: [], summary: [], network: [] }),
}));
vi.mock("@/lib/use-resource", () => ({
  useResource: (load: () => unknown) => ({ data: load(), loading: false, reload: vi.fn() }),
  useList: (path: string | null) => ({ rows: path?.startsWith("/smartcomm/colleagues") ? fixture.colleagues : [], loading: false, error: null, reload: vi.fn() }),
  errMsg: String,
}));
/* The composer as its contract with the page: it hands a message over through
   `onQueue` and is done. A button stands in for pressing Enter. */
vi.mock("./chat/composer", () => ({
  Composer: ({ onQueue }: { onQueue?: (s: unknown) => void }) => (
    <div>
      <span>Message composer</span>
      <button
        type="button"
        onClick={() => onQueue?.({ client_ref: "ref-1", body: "Typed just now", attachments: [], reply_to: null })}
      >
        Press Enter
      </button>
    </div>
  ),
}));
vi.mock("./chat/forward-dialog", () => ({ ForwardDialog: () => null }));
// The thread reads the tenant's hero image for its backdrop; with no provider in
// this harness, a null branding falls back to the default static wash.
vi.mock("@/app/branding/branding-context", () => ({ useBranding: () => ({ branding: null }) }));
// No ToastProvider in this isolated render, so stub the hook.
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ success: () => {}, error: () => {}, info: () => {} }),
}));
/**
 * The bubble as a contract, not a rendering.
 *
 * It keeps the shape the tests above lean on — the message body is the bubble's
 * only text, so `paneOf("Hello")` finds the scroll pane from it — and
 * adds the two things the page is responsible for: which row is open, and the
 * preview map handed down. `onPointerDown` is wired to the toggle so the parent's
 * ownership is exercised through the same event the real gesture uses, with the
 * bubble still bubbling it up to the scroller.
 */
vi.mock("./chat/message-bubble", () => ({
  MessageBubble: ({ message, revealed, onToggleReveal, links, pending, flash, onQuoteOpen }: any) => (
    <div
      data-message-bubble
      data-message-id={pending ? undefined : message.message_id}
      data-flash={flash ? "true" : undefined}
      data-revealed={revealed ? "true" : undefined}
      data-links={links ? Object.keys(links).join(",") : ""}
      data-send-state={pending ? pending.state : undefined}
      onPointerDown={onToggleReveal}
    >
      {message.body}
      {message.reply_to_message_id && onQuoteOpen && (
        <button type="button" onClick={() => onQuoteOpen(message.reply_to_message_id)}>Open quote</button>
      )}
      {pending?.state === "FAILED" && (
        <button type="button" onClick={pending.onRetry}>Retry</button>
      )}
    </div>
  ),
}));
vi.mock("./chat/message-info", () => ({ MessageInfoDialog: () => null }));
/** The scroll pane a bubble lives in, found by what it is rather than by depth. */
const paneOf = (text: string) => screen.getByText(text).closest(".overflow-y-auto") as HTMLElement;
// The tooltips' own provider is at the root of the app (main.tsx).
const chat = () => (
  <TooltipProvider>
    <MemoryRouter initialEntries={["/comms?channel=one"]}><TeamChatPage /></MemoryRouter>
  </TooltipProvider>
);

beforeEach(async () => {
  (await import("./call/call-capabilities")).resetCallCapabilities();
  fixture.caps = { calls: true, can_dial: true, recording: false, settings_admin: false };
  localStorage.clear();
  fixture.channel = { group_id: "one", name: "Operations", kind: "DIRECT", unread: 0 };
  fixture.colleagues = [];
  fixture.members = [];
  fixture.detail = undefined;
  fixture.created = [];
  fixture.messages = [{ message_id: "m1", body: "Hello" }];
  fixture.links = undefined;
  fixture.reads = [];
  fixture.calls = [];
  fixture.more = [];
  fixture.hasMore = false;
  fixture.older = () => ({ messages: [], calls: [], has_more: false });
  fixture.olderReads = [];
  fixture.throughReads = [];
  fixture.through = () => ({ messages: [], calls: [], has_more: false });
  fixture.events = [];
  fixture.listFor = () => [];
  fixture.listReads = [];
  fixture.post = () => new Promise(() => {});
  socket.handlers.clear();
  socket.channel = {};
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
});

describe("the phone icon is offered only where it works (audit F10)", () => {
  it("shows when calls are on and this person may dial", async () => {
    render(chat());
    expect(await screen.findByRole("button", { name: "Start a voice call" })).toBeInTheDocument();
  });

  it("is absent when calls are off for the tenant or the person may not dial", async () => {
    fixture.caps = { calls: false, can_dial: false, recording: false, settings_admin: false };
    render(chat());
    await waitFor(() => expect(screen.getByText("Message composer")).toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("button", { name: "Start a voice call" })).not.toBeInTheDocument();
  });
});

/**
 * THE PAGE IS TWO PANES (tenant clean-up, 17 Nov 2026).
 *
 * A third pane used to sit on the right, open by default, repeating the name,
 * the partner's status and the call button, and reachable from a ⋮ menu that
 * also repeated the call button. The list carried four filter pills and a
 * per-device appearance control, and New asked the same question twice. These
 * pin what replaced all of that, and that none of it has come back.
 */
describe("the chat page is a list and a conversation", () => {
  it("HAS NO INFO PANEL AND NO CONVERSATION MENU", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    render(chat());
    await screen.findByText("Message composer");
    expect(document.getElementById("chat-info-panel")).toBeNull();
    expect(screen.queryByText("Conversation info")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Conversation menu" })).not.toBeInTheDocument();
    // Nothing is remembered about a panel that no longer exists.
    expect(localStorage.getItem("comms:info-open")).toBeNull();
  });

  it("OFFERS ONE CALL BUTTON, not three", async () => {
    render(chat());
    expect(await screen.findAllByRole("button", { name: "Start a voice call" })).toHaveLength(1);
    expect(screen.queryByText("Start a voice call")).not.toBeInTheDocument();
  });

  it("THE HEADER DOES NOT WAIT ON A SECOND REQUEST to say who this is or to offer the call", async () => {
    // The list already holds the conversation. While `getChannel` is in
    // flight, or when it comes back with nothing, the header used to read
    // "Conversation" with no call button; the removed info panel had been
    // covering for it with a button of its own.
    fixture.detail = null;
    render(chat());
    await screen.findByText("Message composer");
    expect(screen.getAllByText("Operations").length).toBeGreaterThan(1); // the row AND the header
    expect(screen.queryByText("Conversation")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Start a voice call" })).toBeInTheDocument();
  });

  it("a group says how many people are in it, in the header", async () => {
    // The one fact the info panel held that the header did not.
    fixture.channel = { group_id: "one", name: "Ops Task Force", kind: "DEPARTMENT", unread: 0, member_count: 7 };
    render(chat());
    expect(await screen.findByText("7 members")).toBeInTheDocument();
  });

  it("A DIRECT CONVERSATION IS NAMED AFTER THE OTHER PERSON, in the list and in the header", async () => {
    // The stored name is what the person who STARTED the conversation saw. The
    // one who was messaged read their own name on it, with the other person's
    // name on every bubble underneath.
    fixture.channel = {
      group_id: "one", name: "JBS Praxis", kind: "DIRECT", unread: 0,
      partner_user_id: "them", partner_name: "Joel Efala",
    };
    render(chat());
    await screen.findByText("Message composer");
    expect(screen.getAllByText("Joel Efala").length).toBeGreaterThan(1); // the row AND the header
    expect(screen.queryByText("JBS Praxis")).not.toBeInTheDocument();
  });

  it("THE OPEN CONVERSATION IS MARKED IN THE LIST, the way every other list marks its open row", async () => {
    // It was `bg-primary/10 ring-primary/25`: neither class compiles, because
    // `--primary` is a plain colour variable. The open row had no ground and a
    // default blue ring, on a white-label product.
    render(chat());
    await screen.findByText("Message composer");
    const row = screen.getAllByText("Operations")[0].closest("button") as HTMLElement;
    expect(row).toHaveAttribute("aria-current", "true");
    expect(row.className).toContain("index-row-open");
    expect(row.className).not.toContain("bg-primary/10");
    expect(row.className).not.toContain("ring-primary/25");
  });

  it("a group, and a direct conversation the server did not name the partner of, keep their stored name", async () => {
    fixture.channel = { group_id: "one", name: "Ops Task Force", kind: "DEPARTMENT", unread: 0, partner_name: "Nobody" };
    const { unmount } = render(chat());
    expect((await screen.findAllByText("Ops Task Force")).length).toBeGreaterThan(1);
    unmount();
    fixture.channel = { group_id: "one", name: "Joel Efala", kind: "DIRECT", unread: 0 };
    render(chat());
    expect((await screen.findAllByText("Joel Efala")).length).toBeGreaterThan(1);
  });

  it("THE LIST IS SEARCH AND NEW: no filter pills, no appearance control", async () => {
    render(chat());
    await screen.findByText("Message composer");
    expect(screen.getByPlaceholderText("Search conversations…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New Conversation" })).toBeInTheDocument();
    for (const gone of ["All", "Unread", "In-house", "Groups"]) {
      expect(screen.queryByRole("button", { name: gone })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: /appearance/i })).not.toBeInTheDocument();
  });
});

describe("New is one dialog: pick people", () => {
  const people = () => {
    fixture.colleagues = [
      { user_id: "u1", full_name: "Awa Ndiaye", email: "awa@smartls.test" },
      { user_id: "u2", full_name: "Paul Mbarga", email: "paul@smartls.test" },
    ];
  };

  it("ASKS NOTHING FIRST: no in-house / group / email chooser, no type select", async () => {
    people();
    const user = userEvent.setup();
    render(chat());
    await user.click(screen.getByRole("button", { name: "New Conversation" }));
    const dialog = await screen.findByRole("dialog", { name: "New Conversation" });
    expect(within(dialog).getByRole("checkbox", { name: /Awa Ndiaye/ })).toBeInTheDocument();
    expect(within(dialog).queryByText("Email")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("In-house message")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("one person is a direct message and needs no name", async () => {
    people();
    const user = userEvent.setup();
    render(chat());
    await user.click(screen.getByRole("button", { name: "New Conversation" }));
    const dialog = await screen.findByRole("dialog", { name: "New Conversation" });
    await user.click(within(dialog).getByRole("checkbox", { name: /Awa Ndiaye/ }));
    expect(within(dialog).queryByLabelText(/Group Name/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Start Chat" }));
    await waitFor(() => expect(fixture.created).toHaveLength(1));
    expect(fixture.created[0]).toEqual({ name: "Awa Ndiaye", kind: "DIRECT", member_ids: ["u1"] });
  });

  it("SEVERAL PEOPLE IS A GROUP, and a group must be named", async () => {
    people();
    const user = userEvent.setup();
    render(chat());
    await user.click(screen.getByRole("button", { name: "New Conversation" }));
    const dialog = await screen.findByRole("dialog", { name: "New Conversation" });
    await user.click(within(dialog).getByRole("checkbox", { name: /Awa Ndiaye/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: /Paul Mbarga/ }));
    // The name field arrives with the second tick, and nothing is sent without it.
    const start = within(dialog).getByRole("button", { name: "Start Group" });
    expect(start).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Group Name/), "Douala corridor");
    await user.click(start);
    await waitFor(() => expect(fixture.created).toHaveLength(1));
    expect(fixture.created[0]).toEqual({ name: "Douala corridor", kind: "DEPARTMENT", member_ids: ["u1", "u2"] });
  });
});

describe("chat containment", () => {
  it("scrolls only the message pane, following new messages unless reading history", () => {
    const outerScroll = vi.spyOn(Element.prototype, "scrollIntoView");
    const view = render(chat());
    const pane = paneOf("Hello");
    expect(pane).toHaveClass("min-h-0", "overflow-y-auto");
    Object.defineProperties(pane, { scrollHeight: { configurable: true, value: 1000 }, clientHeight: { value: 200 } });
    fixture.messages = [...fixture.messages, { message_id: "m2", body: "New" }];
    view.rerender(chat());
    expect(pane.scrollTop).toBe(1000);
    pane.scrollTop = 100;
    fireEvent.scroll(pane);
    fixture.messages = [...fixture.messages, { message_id: "m3", body: "Later" }];
    view.rerender(chat());
    expect(pane.scrollTop).toBe(100);
    expect(outerScroll).not.toHaveBeenCalled();
    outerScroll.mockRestore();
  });
});

/**
 * Who owns the open reaction rail.
 *
 * The bubble decides what a tap MEANS (message-bubble.test); the page decides
 * which message is allowed to be open — one at a time, and no longer than it is
 * useful. These are parent-side properties, and they are invisible from inside a
 * single bubble: with each bubble keeping its own state, fifty rows can be open at
 * once, which is the original complaint wearing a new hat.
 */
describe("the revealed message, owned by the page", () => {
  const two = () => {
    fixture.messages = [
      { message_id: "m1", body: "Hello" },
      { message_id: "m2", body: "Second" },
    ];
  };
  const rows = () => Array.from(document.querySelectorAll("[data-message-bubble]"));
  const openRows = () => rows().filter((r) => r.getAttribute("data-revealed") === "true");

  it("opens the message that was touched, and only that one", () => {
    two();
    render(chat());
    fireEvent.pointerDown(screen.getByText("Hello"));
    expect(openRows().map((r) => r.textContent)).toEqual(["Hello"]);
    fireEvent.pointerDown(screen.getByText("Second"));
    // Moving the open rail is the whole point of one-at-a-time: the first row must
    // close as the second opens, not linger.
    expect(openRows().map((r) => r.textContent)).toEqual(["Second"]);
  });

  it("closes the same message when it is touched again", () => {
    render(chat());
    fireEvent.pointerDown(screen.getByText("Hello"));
    expect(openRows()).toHaveLength(1);
    fireEvent.pointerDown(screen.getByText("Hello"));
    expect(openRows()).toHaveLength(0);
  });

  it("a touch on the thread background closes it, but a touch on a row does not", () => {
    two();
    render(chat());
    const pane = paneOf("Hello");
    fireEvent.pointerDown(screen.getByText("Hello"));
    expect(openRows()).toHaveLength(1);
    // The load-bearing half: the pointer event from a bubble reaches this handler
    // too, because events bubble. An ancestor that cleared unconditionally would
    // cancel the child in the same tick and the rail would never appear — a bug
    // invisible to any test that only checks the background.
    fireEvent.pointerDown(screen.getByText("Hello"));
    fireEvent.pointerDown(pane);
    expect(openRows()).toHaveLength(0);
  });

  it("Escape closes it", () => {
    render(chat());
    fireEvent.pointerDown(screen.getByText("Hello"));
    expect(openRows()).toHaveLength(1);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(openRows()).toHaveLength(0);
  });

  it("hands the cached previews down, and hands nothing down when the server sent none", () => {
    fixture.links = { "https://maersk.com/vessel/1": { state: "OK", title: "Vessel tracking" } };
    render(chat());
    expect(rows()[0]).toHaveAttribute("data-links", "https://maersk.com/vessel/1");
  });

  it("an old server with no previews still renders the thread", () => {
    render(chat());
    expect(screen.getByText("Hello")).toBeInTheDocument();
    expect(rows()[0]).toHaveAttribute("data-links", "");
  });

  it("switching threads closes it, because the open row is gone", () => {
    /**
     * Navigation, not a new router. `initialEntries` is read once at mount, so
     * re-rendering with a different one changes nothing and would leave this test
     * passing for the wrong reason; a real link keeps TeamChatPage mounted and
     * moves only the query, which is what picking another channel in the sidebar
     * actually does.
     */
    const GoToSecondThread = () => {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => navigate("/comms?channel=two")}>
          other thread
        </button>
      );
    };
    render(
      <MemoryRouter initialEntries={["/comms?channel=one"]}>
        <GoToSecondThread />
        <TeamChatPage />
      </MemoryRouter>,
    );
    fireEvent.pointerDown(screen.getByText("Hello"));
    expect(openRows()).toHaveLength(1);
    fireEvent.click(screen.getByText("other thread"));
    // The other thread is mocked to carry the same message id, which is exactly
    // why this test matters: without the reset on `channelId`, that id would
    // still be "the open one" in a thread the reader never touched.
    expect(openRows()).toHaveLength(0);
  });
});

/**
 * A full-screen conversation on a phone (27 Nov 2026).
 *
 * The page RAISES immersive mode while a conversation is open and the shell
 * hides its chrome below `md` (lib/immersive.ts); the list never raises it, so
 * Mailbox, Clients and Calls stay one tap away from the list.
 */
describe("a full-screen conversation", () => {
  it("raises immersive mode while a conversation is open, and Back lowers it", async () => {
    const { useIsImmersive } = await import("@/lib/immersive");
    const seen: boolean[] = [];
    function Probe() {
      seen.push(useIsImmersive());
      return null;
    }
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/comms?channel=one"]}>
        <TeamChatPage />
        <Probe />
      </MemoryRouter>,
    );
    await waitFor(() => expect(seen.at(-1)).toBe(true));
    await user.click(screen.getByRole("button", { name: "Back to chats" }));
    await waitFor(() => expect(seen.at(-1)).toBe(false));
    expect(screen.getByText("Pick a conversation to start.")).toBeInTheDocument();
  });

  it("the list alone does not raise it", async () => {
    const { useIsImmersive } = await import("@/lib/immersive");
    const seen: boolean[] = [];
    function Probe() {
      seen.push(useIsImmersive());
      return null;
    }
    render(
      <MemoryRouter initialEntries={["/comms"]}>
        <TeamChatPage />
        <Probe />
      </MemoryRouter>,
    );
    await screen.findByText("Pick a conversation to start.");
    expect(seen.every((v) => v === false)).toBe(true);
  });
});

describe("day dividers and jump to latest", () => {
  it("marks where the day turns over, once per day", () => {
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    fixture.messages = [
      { message_id: "a", body: "Morning", created_at: yesterday.toISOString() },
      { message_id: "b", body: "Again", created_at: yesterday.toISOString() },
      { message_id: "c", body: "Next day", created_at: today.toISOString() },
    ] as never;
    render(chat());
    const dividers = screen.getAllByRole("separator");
    expect(dividers.map((d) => d.getAttribute("aria-label"))).toEqual(["Yesterday", "Today"]);
  });

  it("appears once the reader scrolls up, counts what others send, and goes back down", () => {
    const view = render(chat());
    const pane = paneOf("Hello");
    Object.defineProperties(pane, { scrollHeight: { configurable: true, value: 1000 }, clientHeight: { value: 200 } });
    expect(screen.queryByRole("button", { name: /jump to the latest/i })).toBeNull();
    pane.scrollTop = 100;
    fireEvent.scroll(pane);
    expect(screen.getByRole("button", { name: "Jump to the latest message" })).toBeInTheDocument();
    // Theirs counts; mine does not.
    fixture.messages = [
      ...fixture.messages,
      { message_id: "m2", body: "From them", sender_user_id: "them" },
      { message_id: "m3", body: "From me", sender_user_id: "me" },
    ] as never;
    view.rerender(chat());
    const jump = screen.getByRole("button", { name: "1 new message, jump to the latest" });
    fireEvent.click(jump);
    expect(pane.scrollTop).toBe(1000);
    expect(screen.queryByRole("button", { name: /jump to the latest/i })).toBeNull();
  });
});


/*
 * CLOSER TO WHATSAPP (owner decisions, 8 Dec 2026). What the tenant reported,
 * pinned at the page: the thread must follow past 50 messages, read means seen,
 * a send is drawn at once, a call sits in the thread, and the list goes by the
 * newest activity.
 */
describe("following the conversation", () => {
  const page = (from: number) =>
    Array.from({ length: 50 }, (_, i) => ({ message_id: `m${from + i}`, body: `Message ${from + i}`, sender_user_id: "them" }));

  it("KEEPS FOLLOWING ONCE A CHAT HAS 50 MESSAGES: the page slides and its count stays 50", () => {
    fixture.messages = page(1);
    const view = render(chat());
    const pane = paneOf("Message 1");
    Object.defineProperties(pane, { scrollHeight: { configurable: true, value: 5000 }, clientHeight: { value: 400 } });
    // A new message arrives: the oldest leaves the window, the count is still 50.
    fixture.messages = page(2);
    view.rerender(chat());
    expect(pane.scrollTop).toBe(5000);
  });

  it("jumps to the bottom for your own send even when you had scrolled up", async () => {
    const view = render(chat());
    const pane = paneOf("Hello");
    Object.defineProperties(pane, { scrollHeight: { configurable: true, value: 1000 }, clientHeight: { value: 200 } });
    pane.scrollTop = 100;
    fireEvent.scroll(pane);
    fireEvent.click(screen.getByRole("button", { name: "Press Enter" }));
    view.rerender(chat());
    expect(pane.scrollTop).toBe(1000);
  });
});

describe("read means seen", () => {
  it("marks read on opening at the bottom, and not again for nothing new", async () => {
    const view = render(chat());
    await waitFor(() => expect(fixture.reads).toEqual(["one"]));
    view.rerender(chat());
    await new Promise((r) => setTimeout(r, 0));
    expect(fixture.reads).toEqual(["one"]);
  });

  it("does not mark read while scrolled up, and does when the reader comes back down", async () => {
    const view = render(chat());
    await waitFor(() => expect(fixture.reads).toHaveLength(1));
    const pane = paneOf("Hello");
    Object.defineProperties(pane, { scrollHeight: { configurable: true, value: 1000 }, clientHeight: { value: 200 } });
    pane.scrollTop = 100;
    fireEvent.scroll(pane);
    fixture.messages = [...fixture.messages, { message_id: "m2", body: "While you read", sender_user_id: "them" } as never];
    view.rerender(chat());
    await new Promise((r) => setTimeout(r, 0));
    expect(fixture.reads).toHaveLength(1);
    pane.scrollTop = 800;
    fireEvent.scroll(pane);
    await waitFor(() => expect(fixture.reads).toHaveLength(2));
  });

  it("does not mark read in a background tab, and does when the tab comes to the front", async () => {
    const view = render(chat());
    await waitFor(() => expect(fixture.reads).toHaveLength(1));
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    fixture.messages = [...fixture.messages, { message_id: "m2", body: "While away", sender_user_id: "them" } as never];
    view.rerender(chat());
    await new Promise((r) => setTimeout(r, 0));
    expect(fixture.reads).toHaveLength(1);
    hidden.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await waitFor(() => expect(fixture.reads).toHaveLength(2));
    hidden.mockRestore();
  });

  it("the alerts about the conversation leave the bell with it", async () => {
    bell.told = [];
    render(chat());
    await waitFor(() => expect(bell.told).toEqual([{ ok: true, alerts: 2 }]));
  });

  it("an alert written after its message was seen is read as it arrives, and only then", async () => {
    bell.read = [];
    render(chat());
    await waitFor(() => expect(fixture.reads).toHaveLength(1));
    const arrives = (id: string, link: string) =>
      socket.handlers.get("notification:new")!.forEach((fn) => fn({ notification_id: id, title: "Tim", link_url: link }));
    arrives("another-chat", "/comms?channel=two&message=m9");
    // To be reviewed and sent: seeing the conversation does not do that.
    arrives("summary", "/comms?channel=one&summary=call-1");
    arrives("seen", "/comms?channel=one&message=m2");
    expect(bell.read).toEqual(["seen"]);

    const pane = paneOf("Hello");
    Object.defineProperties(pane, { scrollHeight: { configurable: true, value: 1000 }, clientHeight: { value: 200 } });
    pane.scrollTop = 100;
    fireEvent.scroll(pane);
    arrives("further-down", "/comms?channel=one&message=m3");
    expect(bell.read).toEqual(["seen"]);
  });
});

describe("sending is instant", () => {
  it("draws the bubble with a clock before the server answers, then keeps it until the stored copy lands", async () => {
    let answer: (v: unknown) => void = () => {};
    fixture.post = () => new Promise((r) => { answer = r; });
    const view = render(chat());
    fireEvent.click(screen.getByRole("button", { name: "Press Enter" }));
    const bubble = screen.getByText("Typed just now").closest("[data-message-bubble]")!;
    expect(bubble.getAttribute("data-send-state")).toBe("SENDING");
    answer({ message_id: "s1" });
    // The read brings the stored copy, carrying the same client_ref.
    fixture.messages = [...fixture.messages, { message_id: "s1", body: "Typed just now", sender_user_id: "me", client_ref: "ref-1" } as never];
    view.rerender(chat());
    await waitFor(() => expect(screen.getAllByText("Typed just now")).toHaveLength(1));
    expect(screen.getByText("Typed just now").closest("[data-message-bubble]")!.getAttribute("data-send-state")).toBeNull();
  });

  it("a failed send says so on the bubble and Retry sends the same message again", async () => {
    const sent: unknown[][] = [];
    fixture.post = (...args) => { sent.push(args); return Promise.reject(new Error("offline")); };
    render(chat());
    fireEvent.click(screen.getByRole("button", { name: "Press Enter" }));
    await waitFor(() =>
      expect(screen.getByText("Typed just now").closest("[data-message-bubble]")!.getAttribute("data-send-state")).toBe("FAILED"),
    );
    fixture.post = (...args) => { sent.push(args); return new Promise(() => {}); };
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    // The same client_ref: a send that did land is not posted twice.
    expect((sent[0][2] as { client_ref: string }).client_ref).toBe("ref-1");
    expect((sent[1][2] as { client_ref: string }).client_ref).toBe("ref-1");
  });
});

describe("calls in the conversation", () => {
  it("draws a missed call between the messages, at the time it rang", () => {
    const t = (h: number) => new Date(Date.UTC(2026, 11, 8, h, 0)).toISOString();
    fixture.messages = [
      { message_id: "a", body: "Before", created_at: t(9) },
      { message_id: "b", body: "After", created_at: t(11) },
    ] as never;
    fixture.calls = [{ call_id: "c1", caller_id: "them", callee_id: "me", status: "NO_ANSWER", started_at: t(10) }];
    render(chat());
    const line = document.querySelector("[data-call-line]")!;
    expect(line).toHaveTextContent("Missed voice call");
    const order = Array.from(document.querySelectorAll("[data-message-bubble],[data-call-line]")).map((e) => e.textContent?.slice(0, 6));
    expect(order).toEqual(["Before", "Missed", "After"]);
  });

  it("a call event anywhere reloads the list", async () => {
    render(chat());
    await waitFor(() => expect(socket.handlers.get("call:ended")?.size).toBe(1));
    expect(socket.handlers.get("call:no_answer")?.size).toBe(1);
  });
});

describe("the list goes by the newest activity", () => {
  it("pinned first, then the newest message or call; a call newer than the last message is the preview", async () => {
    const t = (d: number) => new Date(Date.UTC(2026, 10, d, 12)).toISOString();
    fixture.channel = { group_id: "one", name: "Test", kind: "DEPARTMENT", last_activity_at: t(17), last_message: { message_id: "x", body: "Seen", created_at: t(17) } };
    fixture.more = [
      { group_id: "two", name: "Pinned", kind: "DEPARTMENT", is_pinned: true, last_activity_at: t(1), last_message: { message_id: "y", body: "Old", created_at: t(1) } },
      {
        group_id: "three", kind: "DIRECT", name: "dm", partner_name: "Timothee Massomba", partner_user_id: "tim",
        last_activity_at: t(18), last_message: { message_id: "z", body: "Hello", created_at: t(10) },
        last_call: { call_id: "c", caller_id: "tim", callee_id: "me", status: "NO_ANSWER", started_at: t(18) },
      },
    ];
    render(chat());
    const list = await screen.findByText("Pinned");
    // The rows, not the avatar beside a direct one (it opens the person card).
    const rows = Array.from(list.closest(".space-y-px")!.querySelectorAll("button"))
      .filter((b) => !(b.getAttribute("aria-label") || "").startsWith("About "))
      .map((b) => b.textContent || "");
    expect(rows[0]).toContain("Pinned");
    expect(rows[1]).toMatch(/Timothee Massomba/);
    expect(rows[1]).toMatch(/Missed voice call/);
    expect(rows[2]).toContain("Test");
  });
});

/*
 * Paging (8 Dec 2026). A chat showed its latest 50 messages and nothing before
 * them; the list showed 50 conversations and its search filtered only those.
 */
describe("older messages", () => {
  const at = (n: number) => new Date(Date.UTC(2026, 11, 8, 9, 0, n)).toISOString();
  const msgs = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => ({
      message_id: `m${from + i}`, body: `Message ${from + i}`, sender_user_id: "them", created_at: at(from + i),
    }));

  it("offers nothing when the conversation has no older page", () => {
    render(chat());
    expect(screen.queryByRole("button", { name: "Load Earlier Messages" })).not.toBeInTheDocument();
  });

  it("loads the page before the oldest message held, and draws it above", async () => {
    fixture.messages = msgs(51, 100);
    fixture.hasMore = true;
    fixture.older = () => ({ messages: msgs(1, 50), calls: [], has_more: false });
    render(chat());
    fireEvent.click(screen.getByRole("button", { name: "Load Earlier Messages" }));
    await screen.findByText("Message 1");
    expect(fixture.olderReads).toEqual(["m51"]);
    const bodies = Array.from(document.querySelectorAll("[data-message-bubble]")).map((b) => b.textContent);
    expect(bodies[0]).toBe("Message 1");
    expect(bodies[49]).toBe("Message 50");
    expect(bodies[50]).toBe("Message 51");
    expect(bodies).toHaveLength(100);
    // That was the first message: nothing more to offer.
    expect(screen.queryByRole("button", { name: "Load Earlier Messages" })).not.toBeInTheDocument();
  });

  it("loads on its own as the reader scrolls near the top", async () => {
    fixture.messages = msgs(51, 100);
    fixture.hasMore = true;
    fixture.older = () => ({ messages: msgs(1, 50), calls: [], has_more: true });
    render(chat());
    const pane = paneOf("Message 51");
    pane.scrollTop = 10;
    fireEvent.scroll(pane);
    await screen.findByText("Message 1");
    expect(fixture.olderReads).toEqual(["m51"]);
    // And the next page is read before the new oldest.
    expect(screen.getByRole("button", { name: "Load Earlier Messages" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load Earlier Messages" }));
    await waitFor(() => expect(fixture.olderReads).toEqual(["m51", "m1"]));
  });

  it("keeps the older pages when a new message slides the latest page", async () => {
    fixture.messages = msgs(51, 100);
    fixture.hasMore = true;
    fixture.older = () => ({ messages: msgs(1, 50), calls: [], has_more: false });
    const view = render(chat());
    fireEvent.click(screen.getByRole("button", { name: "Load Earlier Messages" }));
    await screen.findByText("Message 1");
    // Message 101 arrives: the latest page is now 52..101, and 51 has left it.
    fixture.messages = msgs(52, 101);
    view.rerender(chat());
    for (const n of [1, 50, 51, 101]) expect(screen.getByText(`Message ${n}`)).toBeInTheDocument();
    expect(document.querySelectorAll("[data-message-bubble]")).toHaveLength(101);
  });

  it("says so when the older page does not load, and Try Again reads it again", async () => {
    fixture.messages = msgs(51, 100);
    fixture.hasMore = true;
    let fail = true;
    fixture.older = () => (fail ? Promise.reject(new Error("offline")) : { messages: msgs(1, 50), calls: [], has_more: false });
    render(chat());
    fireEvent.click(screen.getByRole("button", { name: "Load Earlier Messages" }));
    expect(await screen.findByText("Earlier messages did not load.")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    await screen.findByText("Message 1");
  });

  it("an older page is history, not news: the unseen count does not move", async () => {
    fixture.messages = msgs(51, 100);
    fixture.hasMore = true;
    fixture.older = () => ({ messages: msgs(1, 50), calls: [], has_more: false });
    render(chat());
    const pane = paneOf("Message 51");
    Object.defineProperties(pane, { scrollHeight: { configurable: true, value: 5000 }, clientHeight: { value: 400 } });
    pane.scrollTop = 1000;
    fireEvent.scroll(pane);
    fireEvent.click(screen.getByRole("button", { name: "Load Earlier Messages" }));
    await screen.findByText("Message 1");
    expect(screen.queryByText(/new message/i)).not.toBeInTheDocument();
  });
});

describe("more conversations", () => {
  const row = (n: number) => ({
    group_id: `g${n}`, name: `Group ${n}`, kind: "GROUP", unread: 0,
    last_activity_at: new Date(Date.UTC(2026, 11, 8, 9, 0, 0) - n * 60000).toISOString(),
    list_cursor: `0|2026-12-08T08:${String(59 - (n % 60)).padStart(2, "0")}:00.000000|g${n}`,
  });

  it("offers the next page under a full one, and reads it after the last row", async () => {
    fixture.channel = row(1);
    fixture.more = Array.from({ length: 49 }, (_, i) => row(i + 2));
    fixture.listFor = (o) => (o.after ? [row(51), row(52)] : []);
    render(chat());
    fireEvent.click(screen.getByRole("button", { name: "Load More Conversations" }));
    expect(await screen.findByText("Group 52")).toBeInTheDocument();
    expect(fixture.listReads.find((r) => r.after)?.after).toBe(row(50).list_cursor);
    // Two rows is the last page.
    expect(screen.queryByRole("button", { name: "Load More Conversations" })).not.toBeInTheDocument();
  });

  it("offers nothing under a list shorter than a page", () => {
    render(chat());
    expect(screen.queryByRole("button", { name: "Load More Conversations" })).not.toBeInTheDocument();
  });

  it("a search asks the server, so it finds a conversation nobody scrolled to", async () => {
    fixture.listFor = (o) => (o.q === "timothee" ? [{ group_id: "far", name: "Timothée Massomba", kind: "DIRECT", partner_name: "Timothée Massomba" }] : []);
    // No conversation open, so the only "Operations" on screen is its list row.
    render(<MemoryRouter initialEntries={["/comms"]}><TeamChatPage /></MemoryRouter>);
    expect(screen.getByText("Operations")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Search conversations…"), { target: { value: "timothee" } });
    expect(await screen.findByText("Timothée Massomba", {}, { timeout: 2000 })).toBeInTheDocument();
    expect(fixture.listReads.some((r) => r.q === "timothee")).toBe(true);
    // The conversation that does not match is not drawn.
    expect(screen.queryByText("Operations")).not.toBeInTheDocument();
  });
});

/*
 * @mentions (16 Dec 2026). The list marks a conversation holding an unread
 * message that names the reader, and the thread offers a jump to a mention
 * that was unread when it opened, gone once it has been reached. The chips
 * and the bubble's highlight are chat/mentions.test.tsx.
 */
describe("@mentions on the chat page", () => {
  const group = { group_id: "one", name: "HQ - Cameroon", kind: "PROJECT", member_count: 3 };

  it("marks a conversation with an unread mention of the reader, and only that one", () => {
    fixture.channel = { ...group, unread: 2, mention_unread: true };
    fixture.more = [{ group_id: "two", name: "Ops taskforce", kind: "PROJECT", unread: 4 }];
    render(<MemoryRouter initialEntries={["/comms"]}><TeamChatPage /></MemoryRouter>);
    expect(screen.getAllByRole("img", { name: "You were mentioned" })).toHaveLength(1);
  });

  it("offers a jump to a mention that was unread when the conversation opened", async () => {
    fixture.channel = { ...group, unread: 1, last_read_at: "2026-12-16T08:00:00Z" };
    fixture.members = [{ user_id: "me", full_name: "JBS Praxis" }, { user_id: "tim", full_name: "Timothee Massomba" }];
    fixture.messages = [
      { message_id: "m0", body: "@JBS Praxis yesterday's", sender_user_id: "tim", created_at: "2026-12-15T09:00:00Z", mentions_me: true },
      { message_id: "m1", body: "@JBS Praxis look", sender_user_id: "tim", created_at: "2026-12-16T09:00:00Z", mentions_me: true },
      { message_id: "m2", body: "Hello", sender_user_id: "tim", created_at: "2026-12-16T09:01:00Z" },
    ] as unknown as typeof fixture.messages;
    render(chat());
    // One: the mention read yesterday is not offered again.
    const jump = await screen.findByRole("button", { name: "1 mention of you, jump to it" });
    fireEvent.click(jump);
    await waitFor(() => expect(screen.queryByRole("button", { name: /mention of you/ })).not.toBeInTheDocument());
  });

  it("offers nothing in a conversation that does not name the reader", async () => {
    fixture.channel = { ...group, unread: 1, last_read_at: null };
    render(chat());
    await screen.findByText("Message composer");
    expect(screen.queryByRole("button", { name: /mention of you/ })).not.toBeInTheDocument();
  });
});

/**
 * OPENING ONE MESSAGE (owner, 16 Dec 2026): "clicking an image does not link to
 * the exact message". A link with `&message=`, a reply's quote and a shared
 * photo's Show in Chat land on the message, read back to in one page when the
 * thread does not hold it, and mark it.
 */
describe("opening one message", () => {
  const at = (id: string) => document.querySelector(`[data-message-id="${id}"]`) as HTMLElement | null;
  const linked = (q: string) => <MemoryRouter initialEntries={[`/comms?channel=one${q}`]}><TeamChatPage /></MemoryRouter>;

  it("a message the thread holds is marked, with no extra read", async () => {
    render(linked("&message=m1"));
    await waitFor(() => expect(at("m1")?.dataset.flash).toBe("true"));
    expect(fixture.throughReads).toEqual([]);
  });

  it("an older one is read back to from the oldest held message, in one read, then marked", async () => {
    fixture.messages = [{ message_id: "m50", body: "Latest" }];
    fixture.hasMore = true;
    fixture.through = () => ({ messages: [{ message_id: "m3", body: "The BL photo" }, { message_id: "m4", body: "After" }], calls: [], has_more: true });
    render(linked("&message=m3"));
    await waitFor(() => expect(fixture.throughReads).toEqual([{ beforeId: "m50", throughId: "m3" }]));
    await waitFor(() => expect(at("m3")?.dataset.flash).toBe("true"));
    // The older page joined the history above the latest one, in order.
    const bodies = [...document.querySelectorAll("[data-message-bubble]")].map((b) => b.textContent);
    expect(bodies).toEqual(["The BL photo", "After", "Latest"]);
  });

  it("a reply's quote opens the message it quotes", async () => {
    fixture.messages = [{ message_id: "m9", body: "Yes, it is in", reply_to_message_id: "m2" } as never];
    fixture.hasMore = true;
    fixture.through = () => ({ messages: [{ message_id: "m2", body: "Is the BL in?" }], calls: [], has_more: false });
    const user = userEvent.setup();
    render(chat());
    await user.click(await screen.findByRole("button", { name: "Open quote" }));
    await waitFor(() => expect(fixture.throughReads).toEqual([{ beforeId: "m9", throughId: "m2" }]));
    await waitFor(() => expect(at("m2")?.dataset.flash).toBe("true"));
  });
});

describe("a group's change lines", () => {
  it("are drawn between the messages, in plain words, with the reader as You", async () => {
    fixture.channel = { group_id: "one", name: "HQ - Cameroon", kind: "PROJECT", unread: 0, member_count: 7 };
    fixture.events = [
      { event_id: "e1", group_id: "one", kind: "MEMBER_ADDED", actor_user_id: "me", actor_name: "JBS Praxis", subject_user_id: "u2", subject_name: "Joel Efala", created_at: "2026-12-16T09:00:00Z" },
      { event_id: "e2", group_id: "one", kind: "ADMIN_GRANTED", actor_user_id: "u3", actor_name: "Tim", subject_user_id: "me", subject_name: "JBS Praxis", created_at: "2026-12-16T09:01:00Z" },
    ];
    render(chat());
    expect(await screen.findByText("You added Joel Efala")).toBeInTheDocument();
    expect(screen.getByText("You are now an admin")).toBeInTheDocument();
  });

  it("the header's name opens Group Info for a group", async () => {
    fixture.channel = { group_id: "one", name: "HQ - Cameroon", kind: "PROJECT", unread: 0, member_count: 7, can_manage: false };
    const user = userEvent.setup();
    render(chat());
    await user.click(await screen.findByRole("button", { name: "Group Info for HQ - Cameroon" }));
    expect(await screen.findByTestId("group-info")).toBeInTheDocument();
  });
});

describe("there is no Mute", () => {
  it("a chat once muted shows no mute mark and a plain unread badge", async () => {
    fixture.channel = { group_id: "one", name: "Operations", kind: "DIRECT", unread: 2, is_muted: true };
    render(chat());
    await screen.findByText("Message composer");
    expect(document.querySelector('[data-mark="muted"]')).toBeNull();
  });
});
