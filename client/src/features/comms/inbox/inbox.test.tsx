/**
 * PR-1A inbox — the three claims worth pinning.
 *
 *   1. A ROW IS A CONVERSATION, and its unread count and star are the CALLER's.
 *      Two people reading one shared mailbox must see different lists from the
 *      same rows; a test that only ever renders one user's view cannot show it,
 *      so these render both.
 *   2. THE CLASSIFIER'S REASON IS REACHABLE. A verdict a person cannot
 *      interrogate is one they will not trust, and "why is this in Notices?"
 *      has to be answerable from the screen.
 *   3. A PARTIAL BULK RESULT IS STATED. Archiving forty and silently dropping
 *      two is the failure the per-id result shape exists to prevent.
 */
import * as React from "react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { optionsOf } from "@/test/choose";
import { axe } from "jest-axe";
import { ThreadList } from "./thread-list";
import { ThreadView } from "./thread-view";
import { resetMailAiForTests } from "./use-mail-ai";
import { deletionNote } from "./deletion-note";
import { FolderRail, type RailSelection } from "./folder-rail";
import { renderScreen } from "@/test/screen-harness";
import type { Folder, Mailbox, Thread, ThreadDetail } from "@/lib/mail-api";

/**
 * The reading pane now carries the WORK RAIL (PR-3 → PR-5) — binding, the
 * record drawer, action cards, notes, triage. That is a deliberate change of
 * shape: the rail is part of the conversation view, not a sibling of it, and a
 * ThreadView that renders without it would be the version this programme spent
 * a whole QC pass removing.
 *
 * The cost lands here: the rail reaches the network through `useResource`
 * (TanStack Query) and deep-links through `react-router`, so the pane can no
 * longer be rendered bare. `renderScreen` supplies exactly the providers
 * `main.tsx` does, and `apiClientMock` answers the rail's calls — so these
 * tests still exercise the REAL component tree rather than a stubbed one.
 */
vi.mock("@/lib/api-client", async () => {
  // Imported INSIDE the factory: `vi.mock` is hoisted above the imports, so a
  // top-level binding is not initialised yet when it runs.
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});

const thread = (over: Partial<Thread> = {}): Thread => ({
  email_thread_id: "t1",
  email_connection_id: "c1",
  thread_key: "<root>",
  subject: "Demurrage on MSKU1234567",
  participants: ["client@maersk.cm", "billing@co.cm"],
  message_count: 3,
  has_attachment: false,
  stream: "HUMAN",
  is_vip: false,
  entity_ref: null,
  last_message_at: new Date().toISOString(),
  mailbox_address: "billing@co.cm",
  unread_count: 2,
  is_starred: false,
  preview: "Please confirm the charges.",
  last_from: "client@maersk.cm",
  ...over,
});

function ListHarness({
  threads,
  bulkFailures = [],
  onBulk = vi.fn(),
  onStar = vi.fn(),
  onOpen = vi.fn(),
  folder,
  onEmptyFolder,
}: {
  threads: Thread[];
  bulkFailures?: { email_thread_id: string; error: string }[];
  onBulk?: (op: never, folder?: never) => void;
  onStar?: (t: Thread, on: boolean) => void;
  onOpen?: (t: Thread) => void;
  folder?: "INBOX" | "TRASH" | "SPAM";
  onEmptyFolder?: () => void;
}) {
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  return (
    <ThreadList
      threads={threads}
      loading={false}
      activeId={null}
      selected={selected}
      onSelectedChange={setSelected}
      onOpen={onOpen}
      onStar={onStar}
      onBulk={onBulk as never}
      folder={folder}
      onEmptyFolder={onEmptyFolder}
      bulkBusy={false}
      bulkFailures={bulkFailures}
      onLoadMore={vi.fn()}
      hasMore={false}
      emptyHint="This folder is empty."
    />
  );
}

describe("the conversation list", () => {
  it("shows the counterparty, not our own mailbox address", () => {
    render(<ListHarness threads={[thread()]} />);
    // "billing@co.cm" is the mailbox being read; showing it in its own list is
    // noise the user cannot act on, so only the other party is named.
    // The whole address, never its left half: "client" names nobody.
    expect(screen.getByText("client@maersk.cm", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByText(/billing/)).not.toBeInTheDocument();
  });

  it("names a sender the sync could not read as Unknown sender, not the placeholder", () => {
    render(<ListHarness threads={[thread({ last_direction: "IN", last_from: "unknown@unknown" })]} />);
    expect(screen.getByText("Unknown sender", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByText(/^unknown/)).not.toBeInTheDocument();
  });

  it("names the other side by the name their mail carried, not the start of their address", () => {
    render(<ListHarness threads={[thread({ last_from_name: "Estelle Ngo Bikai" })]} />);
    expect(screen.getByText("Estelle Ngo Bikai", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByText("client", { selector: "span" })).not.toBeInTheDocument();
  });

  describe("names who wrote last (MBX-02)", () => {
    it("the other side, when they wrote last", () => {
      render(<ListHarness threads={[thread({
        participants: ["billing@co.cm", "client@shipper.test", "ops@shipper.test", "agent@carrier.test"],
        last_direction: "IN", last_sender_name: "Estelle Ngo Bikai",
      })]} />);
      const name = screen.getByText("Estelle Ngo Bikai", { selector: "span" });
      // Everyone else in it is one hover away.
      expect(name).toHaveAttribute("title", "client@shipper.test, ops@shipper.test, agent@carrier.test");
    });

    it("You, when the reader wrote last", () => {
      render(<ListHarness threads={[thread({ last_direction: "OUT", last_sender_is_me: true, last_sender_name: "Marie Ekane" })]} />);
      expect(screen.getByText("You", { selector: "span" })).toBeInTheDocument();
    });

    it("the colleague, when someone else on our side wrote last", () => {
      render(<ListHarness threads={[thread({ last_direction: "OUT", last_sender_is_me: false, last_sender_name: "Paul Mbida" })]} />);
      expect(screen.getByText("Paul Mbida", { selector: "span" })).toBeInTheDocument();
    });
  });

  it("falls back to the participant list when we are the only party", () => {
    render(
      <ListHarness
        threads={[thread({ participants: ["billing@co.cm"], last_from: "billing@co.cm" })]}
      />,
    );
    // An empty cell would read as a bug; the address is better than nothing.
    expect(screen.getByText("billing@co.cm")).toBeInTheDocument();
  });

  it("THE SAME CONVERSATION READS DIFFERENTLY FOR TWO PEOPLE", () => {
    // Marie has read it; Paul has not. Same row, two users, two renderings.
    const { unmount } = render(
      <ListHarness threads={[thread({ unread_count: 0, is_starred: false })]} />,
    );
    const marie = screen.getByText("Demurrage on MSKU1234567");
    expect(marie.className).not.toMatch(/font-medium/);
    expect(screen.getByRole("button", { name: /^Flag / })).toBeInTheDocument();
    unmount();

    render(<ListHarness threads={[thread({ unread_count: 2, is_starred: true })]} />);
    expect(screen.getByText("Demurrage on MSKU1234567").className).toMatch(/font-medium/);
    // Paul flagged it, so his control offers to take the flag off.
    expect(screen.getByRole("button", { name: /^Remove Flag / })).toBeInTheDocument();
  });

  it("the flag is a real toggle button, not a clickable glyph", async () => {
    const onStar = vi.fn();
    render(<ListHarness threads={[thread()]} onStar={onStar} />);
    const star = screen.getByRole("button", { name: /^Flag / });
    expect(star).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(star);
    expect(onStar).toHaveBeenCalledWith(expect.objectContaining({ email_thread_id: "t1" }), true);
  });

  it("selecting is per row and rolls up to the header count", async () => {
    render(<ListHarness threads={[thread(), thread({ email_thread_id: "t2", subject: "Second" })]} />);
    await userEvent.click(screen.getByRole("checkbox", { name: /Select Demurrage/ }));
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: /Select all/ }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
  });

  it("A PARTIAL BULK RESULT IS ANNOUNCED, NOT SWALLOWED", () => {
    render(
      <ListHarness
        threads={[thread()]}
        bulkFailures={[{ email_thread_id: "t9", error: "conversation not found" }]}
      />,
    );
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/1 conversation could not be updated/);
    expect(status).toHaveTextContent(/conversation not found/);
  });

  it("an empty folder says what would fill it", () => {
    render(<ListHarness threads={[]} />);
    expect(screen.getByText("This folder is empty.")).toBeInTheDocument();
  });

  it("A ROW WITH A MALFORMED FIELD DOES NOT TAKE DOWN THE SCREEN", () => {
    // The production incident, as a test. `participants` arrived as the raw
    // Postgres literal instead of an array — node-postgres has no parser for
    // citext[] — and `(t.participants || []).filter` threw. Because the throw
    // was inside a row renderer, the error boundary took the entire Mailbox
    // screen: folder rail, list, reading pane, all of it, for one bad field.
    //
    // The server is fixed and a CI gate keeps it fixed. This asserts the second
    // line: the worst case is now one odd-looking row, not a screen nobody can
    // open.
    const malformed = { ...thread(), participants: "{client@maersk.cm,billing@co.cm}" as never };
    expect(() => render(<ListHarness threads={[malformed, thread({ email_thread_id: "t2", subject: "Healthy" })]} />))
      .not.toThrow();
    // And the healthy row beside it still renders.
    expect(screen.getByText("Healthy")).toBeInTheDocument();
  });

  it.each([null, undefined, "", 42, {}])("survives participants = %p", (participants) => {
    expect(() => render(<ListHarness threads={[{ ...thread(), participants: participants as never }]} />))
      .not.toThrow();
  });

  it("has no accessibility violations", async () => {
    const { container } = render(<ListHarness threads={[thread()]} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

const detail = (over: Partial<ThreadDetail> = {}): ThreadDetail => ({
  ...thread(),
  messages: [
    {
      email_message_id: "m1",
      email_thread_id: "t1",
      email_connection_id: "c1",
      direction: "IN",
      folder: "INBOX",
      from_address: "client@maersk.cm",
      to_address: ["billing@co.cm"],
      cc_address: [],
      subject: "Demurrage",
      body_text: "The first message.",
      body_preview: "The first message.",
      has_attachment: false,
      received_at: new Date("2026-08-01").toISOString(),
      is_read: true,
      is_starred: false,
    },
    {
      email_message_id: "m2",
      email_thread_id: "t1",
      email_connection_id: "c1",
      direction: "OUT",
      folder: "SENT",
      from_address: "billing@co.cm",
      to_address: ["client@maersk.cm"],
      cc_address: [],
      subject: "Re: Demurrage",
      body_text: "The latest reply.",
      body_preview: "The latest reply.",
      has_attachment: false,
      sent_via: "EXTERNAL",
      received_at: new Date("2026-08-02").toISOString(),
      is_read: true,
      is_starred: false,
    },
  ],
  ...over,
});

/**
 * ── DELETION (H-1), WHICH HAD NO CLIENT SURFACE AT ALL ──────────────────────
 *
 * `DELETE /mail/threads/:id` and `POST /mail/folders/empty` were built,
 * retention-aware, ledgered and told to the mail server — and neither had a
 * wrapper in `mail-api.ts`, which is also why `mail-client-api-wiring.test.js`
 * never flagged them: that gate walks the wrappers and asks who calls them, so
 * an endpoint with no wrapper is invisible to it. Trash accumulated for ever,
 * and `thread.service`'s own comment called the endpoint "the Empty Trash the
 * product did not have".
 */
/**
 * THE KEYBOARD — the composite-widget pattern the list had none of.
 *
 * Before this there was no way to move down the list, open a conversation or
 * star one without a pointer, and every row carried three tab stops, so the
 * bottom of a fifty-row list was a hundred and fifty presses of Tab away. The
 * two halves of the fix have to be pinned TOGETHER: the roving tabindex is only
 * sound because `x` and `s` keep the controls it un-tabbed reachable.
 */
describe("the conversation list's keyboard", () => {
  const rows = [
    thread({ email_thread_id: "a", subject: "First" }),
    thread({ email_thread_id: "b", subject: "Second" }),
    thread({ email_thread_id: "c", subject: "Third" }),
  ];

  /** The row buttons, in list order. Named by their own subject. */
  const rowButtons = () =>
    screen
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-keyshortcuts") === "Enter x s");

  it("IS ONE TAB STOP, not three per row", async () => {
    render(<ListHarness threads={rows} />);
    const buttons = rowButtons();
    expect(buttons).toHaveLength(3);
    // Exactly one row is reachable by Tab; the other two are reached with the
    // arrow keys, and the checkbox and star are reached with x and s.
    expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    expect(buttons[0].tabIndex).toBe(0);
    expect(screen.getAllByRole("button", { name: /^Flag / })).toHaveLength(3);
    for (const star of screen.getAllByRole("button", { name: /^Flag / })) {
      expect(star.tabIndex).toBe(-1);
    }
    // The header's "Select all" is a genuine tab stop; a ROW's checkbox is not.
    const [, ...rowBoxes] = screen.getAllByRole("checkbox");
    for (const box of rowBoxes) expect(box.tabIndex).toBe(-1);
  });

  it("moves with the arrow keys and with j / k", async () => {
    render(<ListHarness threads={rows} />);
    rowButtons()[0].focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(rowButtons()[1]).toHaveFocus();
    await userEvent.keyboard("j");
    expect(rowButtons()[2]).toHaveFocus();
    // And stops at the end rather than wrapping: a cursor that wraps makes a
    // held key cycle for ever with no way to tell you have reached the bottom.
    await userEvent.keyboard("j");
    expect(rowButtons()[2]).toHaveFocus();
    await userEvent.keyboard("k{ArrowUp}");
    expect(rowButtons()[0]).toHaveFocus();
    await userEvent.keyboard("{End}");
    expect(rowButtons()[2]).toHaveFocus();
    await userEvent.keyboard("{Home}");
    expect(rowButtons()[0]).toHaveFocus();
  });

  it("opens with Enter and with o", async () => {
    const onOpen = vi.fn();
    render(<ListHarness threads={rows} onOpen={onOpen} />);
    rowButtons()[0].focus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ subject: "Second" }));
    await userEvent.keyboard("{ArrowDown}o");
    expect(onOpen).toHaveBeenLastCalledWith(
      expect.objectContaining({ subject: "Third" }),
    );
  });

  it("x SELECTS AND s FLAGS the row under the cursor", async () => {
    // These are what the roving tabindex is paid for with. Drop either and the
    // checkbox and the star become mouse-only.
    const onStar = vi.fn();
    render(<ListHarness threads={rows} onStar={onStar} />);
    rowButtons()[0].focus();
    await userEvent.keyboard("x");
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    await userEvent.keyboard("x");
    expect(screen.queryByText("1 selected")).toBeNull();
    await userEvent.keyboard("{ArrowDown}s");
    expect(onStar).toHaveBeenCalledWith(
      expect.objectContaining({ subject: "Second" }),
      true,
    );
  });

  it("CLAMPS THE CURSOR when the list reloads shorter under it", async () => {
    // `mail:new` reloads the list, a folder change replaces every row. A cursor
    // held as an index past the end would move focus to whatever slid into the
    // slot; held as an id it would point at a row that is gone.
    const { rerender } = render(<ListHarness threads={rows} />);
    rowButtons()[0].focus();
    await userEvent.keyboard("{End}");
    expect(rowButtons()[2]).toHaveFocus();
    rerender(<ListHarness threads={rows.slice(0, 1)} />);
    expect(rowButtons()).toHaveLength(1);
    expect(rowButtons()[0].tabIndex).toBe(0);
  });

  it("leaves a modified arrow key to the browser", async () => {
    // Ctrl/Cmd/Alt + arrow is a word jump, a history move or an OS gesture. A
    // list that swallows them is a list that breaks the shortcuts around it.
    render(<ListHarness threads={rows} />);
    rowButtons()[0].focus();
    await userEvent.keyboard("{Control>}{ArrowDown}{/Control}");
    expect(rowButtons()[0]).toHaveFocus();
  });
});

describe("deleting for ever", () => {
  it("is offered in Trash, where moving to Trash is a no-op", async () => {
    const onBulk = vi.fn();
    render(<ListHarness threads={[thread()]} folder="TRASH" onBulk={onBulk} />);
    await userEvent.click(screen.getByLabelText("Select all conversations"));
    expect(screen.getByRole("button", { name: "Delete for ever" })).toBeInTheDocument();
    // …and the no-op is not.
    expect(screen.queryByRole("button", { name: "Trash" })).toBeNull();
  });

  it("IS NOT OFFERED IN THE INBOX, where Trash is the reversible verb", async () => {
    render(<ListHarness threads={[thread()]} folder="INBOX" />);
    await userEvent.click(screen.getByLabelText("Select all conversations"));
    expect(screen.queryByRole("button", { name: "Delete for ever" })).toBeNull();
    expect(screen.getByRole("button", { name: "Move to Trash" })).toBeInTheDocument();
  });

  it("asks the server for the delete verb the validator has always accepted", async () => {
    const onBulk = vi.fn();
    render(<ListHarness threads={[thread()]} folder="SPAM" onBulk={onBulk} />);
    await userEvent.click(screen.getByLabelText("Select all conversations"));
    await userEvent.click(screen.getByRole("button", { name: "Delete for ever" }));
    expect(onBulk).toHaveBeenCalledWith("delete");
  });

  it("offers Empty Trash only in Trash, and only when there is something in it", () => {
    const onEmpty = vi.fn();
    const { rerender } = render(
      <ListHarness threads={[thread()]} folder="TRASH" onEmptyFolder={onEmpty} />,
    );
    expect(screen.getByRole("button", { name: "Empty Trash" })).toBeInTheDocument();

    rerender(<ListHarness threads={[]} folder="TRASH" onEmptyFolder={onEmpty} />);
    expect(screen.queryByRole("button", { name: "Empty Trash" })).toBeNull();

    rerender(<ListHarness threads={[thread()]} folder="INBOX" onEmptyFolder={onEmpty} />);
    expect(screen.queryByRole("button", { name: "Empty Trash" })).toBeNull();
  });
});

describe("the conversation view", () => {
  /** The rail's endpoints, answered with nothing — these tests are about the
   *  correspondence, and an empty rail is a valid rail. */
  const railFixtures = {
    routes: {
      "/mail/threads/t1/suggestions": [],
      "/mail/threads/t1/notes": [],
      "/mail/threads/t1/intake": [],
      "/mail/threads/t1/cards": { thread_id: "t1", cards: [] },
    },
  };
  const renderView = (ui: React.ReactElement) => renderScreen(ui, railFixtures);

  const props = {
    loading: false,
    busy: false,
    onMove: vi.fn(),
    onStream: vi.fn(),
    onToggleRead: vi.fn(),
    onClose: vi.fn(),
  };

  /** Open the `⋯` menu that holds the pane's less-used commands. */
  async function openMoreMenu() {
    await userEvent.click(
      screen.getByRole("button", { name: "Conversation actions" }),
    );
  }

  it("offers permanent deletion only when the caller supplies it", async () => {
    // The inbox passes `onDelete` only while reading Trash or Spam; everywhere
    // else "Move to Trash" is the reversible verb and this must not appear.
    //
    // Both assertions go through the `⋯` menu, which is where the command moved
    // when the command strip replaced the wrapping row of buttons and selects.
    // `menuitem`, not `button`: Radix's menu items carry the menu role, and
    // asserting on `button` here would pass for a plain button that had
    // escaped the menu back onto the strip.
    const { unmount } = renderView(<ThreadView thread={detail()} {...props} />);
    await openMoreMenu();
    expect(screen.queryByRole("menuitem", { name: "Delete for ever" })).toBeNull();
    unmount();

    renderView(<ThreadView thread={detail()} {...props} onDelete={vi.fn()} />);
    await openMoreMenu();
    expect(
      screen.getByRole("menuitem", { name: "Delete for ever" }),
    ).toBeInTheDocument();
  });

  it("PROMOTES REPLY AND ARCHIVE TO THE TOP OF THE PANE", async () => {
    // The three reply verbs were the footer's whole contents, forty messages
    // down a page that scrolled; Archive could not be reached from the open
    // conversation at all — you closed it, found its row and ticked a checkbox.
    renderView(<ThreadView thread={detail()} {...props} folder="INBOX" />);
    expect(screen.getByRole("button", { name: "Reply" })).toBeInTheDocument();
    // Forward rides behind Reply's ▾ since the strip became one row (27 Nov
    // 2026): still one tap from the top of the pane, never back in the footer.
    await userEvent.click(screen.getByRole("button", { name: "More reply options" }));
    expect(screen.getByRole("menuitem", { name: "Forward" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(props.onMove).toHaveBeenCalledWith("ARCHIVE");
  });

  it("PUTS THE REPLY COMPOSER INSIDE THE SCROLLING CONVERSATION", async () => {
    // From `lg` up the page does not scroll, and the composer used to be a
    // `shrink-0` footer under the message list. Taller than a laptop's reading
    // pane, it took the whole pane, clipped Send off the bottom and left
    // nothing that could scroll (30 Nov 2026). It now sits inside the list,
    // under the same scrollbar as the messages, ABOVE the newest email since
    // the newest is on top (16 Dec 2026). Opening it scrolls that list to it
    // and nothing else: scrollIntoView slid the list of emails up as well
    // (24 Dec 2026). How far it scrolls is held in lib/scroll-parent.test.ts.
    const spy = vi.spyOn(Element.prototype, "scrollIntoView");
    renderView(<ThreadView thread={detail()} {...props} folder="INBOX" />);
    await userEvent.click(screen.getByRole("button", { name: "Reply" }));
    // The composer is React.lazy (thread-view.tsx). Its first load transforms
    // a large module tree, which on a Windows PC takes longer than the 1 s
    // default wait; the assertions below are unchanged.
    const composer = await screen.findByLabelText("Subject", undefined, { timeout: 10_000 });
    const scroller = screen.getAllByRole("article")[0].closest(".overflow-y-auto");
    expect(scroller).not.toBeNull();
    expect(scroller!.contains(composer)).toBe(true);
    expect(composer.closest("footer")).toBeNull();
    const newest = screen.getAllByRole("article")[0];
    expect(composer.compareDocumentPosition(newest) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }, 20_000);

  it("does not offer a move to the folder already being read", async () => {
    // The same rule ThreadList's BULK list applies: moving a conversation to
    // the folder it is in is a no-op dressed as an action.
    renderView(<ThreadView thread={detail()} {...props} folder="ARCHIVE" />);
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
    await openMoreMenu();
    expect(screen.queryByRole("menuitem", { name: "Move to Archive" })).toBeNull();
    expect(
      screen.getByRole("menuitem", { name: "Move to Inbox" }),
    ).toBeInTheDocument();
  });

  it("puts the newest message on top, open, and leaves the history collapsed (MBX-02)", () => {
    renderView(<ThreadView thread={detail()} {...props} />);
    // Scoped to the message ARTICLES rather than the document: other
    // collapsed buttons on the pane would otherwise match too.
    const [newest, oldest] = screen.getAllByRole("article");
    expect(within(newest).getByText("The latest reply.")).toBeInTheDocument();
    expect(within(newest).getByRole("button", { expanded: true })).toBeInTheDocument();
    // The first message's body is not rendered, only its preview inside the
    // collapsed header, at the bottom.
    const folded = within(oldest).getByRole("button", { expanded: false });
    expect(within(folded).getByText("The first message.")).toBeInTheDocument();
  });

  it("opens every new email that arrived together, not only the newest", () => {
    const d = detail();
    d.messages = [
      { ...d.messages[0], email_message_id: "m0", body_text: "Read long ago.", body_preview: "Read long ago.", is_read: true },
      { ...d.messages[0], email_message_id: "m1", body_text: "New one.", body_preview: "New one.", is_read: false },
      { ...d.messages[0], email_message_id: "m2", body_text: "Newer one.", body_preview: "Newer one.", is_read: false },
    ];
    renderView(<ThreadView thread={d} {...props} />);
    const [a, b, c] = screen.getAllByRole("article");
    expect(within(a).getByRole("button", { expanded: true })).toBeInTheDocument();
    expect(within(b).getByRole("button", { expanded: true })).toBeInTheDocument();
    expect(within(c).getByRole("button", { expanded: false })).toBeInTheDocument();
  });

  it("SAYS WHERE A REPLY WAS ACTUALLY SENT FROM", () => {
    // PR-0's origin tag, surfaced. "Did anyone answer this?" should be
    // answerable from the thread rather than by asking in chat.
    renderView(<ThreadView thread={detail()} {...props} />);
    expect(screen.getByText("Sent from another device")).toBeInTheDocument();
  });

  it("does not label a message the product itself sent", () => {
    const d = detail();
    d.messages[1].sent_via = "PRAXIS";
    renderView(<ThreadView thread={d} {...props} />);
    expect(screen.queryByText("Sent from another device")).not.toBeInTheDocument();
  });

  it("names a sender who sent no name by the name our records have, with the address", () => {
    const d = detail();
    d.messages = [{ ...d.messages[0], from_address: "log1@cvci-export.com", from_party_name: "CVCI Export" }];
    renderView(<ThreadView thread={d} {...props} />);
    expect(screen.getByText("From CVCI Export <log1@cvci-export.com>")).toBeInTheDocument();
  });

  it("the name the mail carried wins over the name our records have", () => {
    const d = detail();
    d.messages = [{ ...d.messages[0], from_name: "Marie", from_party_name: "CVCI Export" }];
    renderView(<ThreadView thread={d} {...props} />);
    expect(screen.getByText("From Marie <client@maersk.cm>")).toBeInTheDocument();
  });

  it("says Unknown sender for a sender the sync could not read, never the placeholder", () => {
    const d = detail();
    d.messages = [{ ...d.messages[0], from_address: "unknown@unknown" }];
    renderView(<ThreadView thread={d} {...props} />);
    expect(screen.getByText("From Unknown sender")).toBeInTheDocument();
    expect(screen.queryByText(/unknown@unknown/)).not.toBeInTheDocument();
  });

  it("GIVES THE CLASSIFIER'S REASON NEXT TO THE CONTROL THAT OVERRIDES IT", async () => {
    renderView(
      <ThreadView
        thread={detail({
          stream: "SYSTEM",
          stream_reason: "Carries Auto-Submitted, which RFC 3834 reserves for automated mail.",
        })}
        {...props}
      />,
    );
    expect(screen.getByText(/RFC 3834/)).toBeInTheDocument();
    // The reason stays printed on the pane; the override moved into the `⋯`
    // menu, one item away, and says what it will do rather than asserting what
    // the conversation is ("This is a person" on a button).
    await openMoreMenu();
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Not a notice: move to Inbox" }),
    );
    expect(props.onStream).toHaveBeenCalledWith("HUMAN");
  });

  it("offers the read toggle in the direction that matches the state", () => {
    const { unmount } = renderView(<ThreadView thread={detail({ unread_count: 2 })} {...props} />);
    expect(screen.getByRole("button", { name: "Mark Read" })).toBeInTheDocument();
    unmount();
    renderView(<ThreadView thread={detail({ unread_count: 0 })} {...props} />);
    expect(screen.getByRole("button", { name: "Mark Unread" })).toBeInTheDocument();
  });

  it("invites a choice rather than showing an empty pane", () => {
    renderView(<ThreadView thread={null} {...props} />);
    expect(screen.getByText(/Choose a conversation/)).toBeInTheDocument();
  });

  it("SURVIVES MALFORMED ADDRESS FIELDS on a message", () => {
    // Same incident, the reading pane's half of it: `to_address.join` and
    // `cc_address.length` on a string would throw the same way.
    const d = detail();
    d.messages[0].to_address = "{ops@co.cm}" as never;
    d.messages[1].cc_address = null as never;
    d.participants = "{a@b.cm}" as never;
    expect(() => renderView(<ThreadView thread={d} {...props} />)).not.toThrow();
    expect(screen.getByText("The latest reply.")).toBeInTheDocument();
  });

  it("has no accessibility violations", async () => {
    const { container } = renderView(<ThreadView thread={detail()} {...props} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  /* ── WHAT IS LEFT OF THE WORK PANEL (tenant review, 16 Nov 2026) ────────────
   *
   * A 22rem column used to sit beside every conversation, or a spine marked
   * "Work panel" when it was shut: claim, assign, status, snooze, a record with
   * six tabs, action cards, document filing, team notes and sharing. The
   * review kept two things and asked for the rest off the screen:
   *
   *   1. LINKING the conversation to a file or a client, as two plain items in
   *      the `⋯` menu.
   *   2. THE SUMMARY, as one button.
   *
   * These pin both the two that stayed and the absence of what went, because a
   * panel removed by deleting its mount point comes back the first time
   * somebody finds the component and wonders why nothing renders it.
   */
  describe("what is left of the work panel", () => {
    it("THERE IS NO WORK PANEL, open or shut", () => {
      renderView(<ThreadView thread={detail({ entity_ref: null, sla_breached: true })} {...props} />);
      expect(document.getElementById("mail-work-rail")).toBeNull();
      expect(screen.queryByRole("button", { name: /Work panel/ })).toBeNull();
      for (const gone of [/Claim this/, /Hand over/, /Bring it back/, /Team Notes/, /The Record/, /What You Can Start/, /^Access$/]) {
        expect(screen.queryByText(gone)).toBeNull();
      }
      // Nothing scans the thread for a deadline any more, so nothing badges it.
      expect(screen.queryByTitle(/overdue|Not linked/)).toBeNull();
    });

    it("summarises ONLY when asked, and can be put away again", async () => {
      resetMailAiForTests();
      renderScreen(<ThreadView thread={detail()} {...props} />, {
        routes: {
          // Mail AI on for the tenant (audit M4): Summarise is drawn.
          "/mail/me": { can_view: true, mail_ai: true },
          "/mail/assist/summary": {
            email_thread_id: "t1", summary: "Maersk wants the demurrage waived.",
            language: "en", cached: false, message_count: 6,
          },
        },
      });
      // Opening a conversation spends no model call: the fixture above would
      // be on screen by now if anything had asked for it.
      await screen.findByText("The latest reply.");
      expect(screen.queryByText("Maersk wants the demurrage waived.")).toBeNull();
      await userEvent.click(await screen.findByRole("button", { name: "Summarise" }));
      expect(await screen.findByText("Maersk wants the demurrage waived.")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Hide" }));
      expect(screen.queryByText("Maersk wants the demurrage waived.")).toBeNull();
    });

    it("offers linking as TWO PLAIN ITEMS on a conversation that is not linked", async () => {
      renderView(<ThreadView thread={detail({ entity_ref: null })} {...props} />);
      await openMoreMenu();
      expect(screen.getByRole("menuitem", { name: "Link to a File or Client" })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: "Turn Into a Record" })).toBeInTheDocument();
    });

    it("opens the link dialog on the picker, not on a button that reveals it", async () => {
      renderView(<ThreadView thread={detail({ entity_ref: null })} {...props} />);
      await openMoreMenu();
      await userEvent.click(screen.getByRole("menuitem", { name: "Link to a File or Client" }));
      const dialog = await screen.findByRole("dialog", { name: "Link to a File or Client" });
      expect(within(dialog).getByLabelText("Other Record")).toBeInTheDocument();
    });

    it("a linked conversation offers to change the link, and not to become a second record", async () => {
      renderView(
        <ThreadView thread={detail({ entity_ref: "client:c-1", entity_label: "Maersk Cameroun" })} {...props} />,
      );
      // What it is linked to stays on the header, where it always was.
      expect(screen.getByText("Maersk Cameroun")).toBeInTheDocument();
      await openMoreMenu();
      expect(screen.getByRole("menuitem", { name: "Change the Linked Record" })).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "Turn Into a Record" })).toBeNull();
    });

    it("does not offer Archive twice", async () => {
      // It has its own button on the strip; "Move to Archive" one click away
      // in the menu was the same action a second time.
      renderView(<ThreadView thread={detail()} {...props} folder="INBOX" />);
      expect(screen.getByRole("button", { name: "Archive" })).toBeInTheDocument();
      await openMoreMenu();
      expect(screen.queryByRole("menuitem", { name: "Move to Archive" })).toBeNull();
      expect(screen.getByRole("menuitem", { name: "Move to Trash" })).toBeInTheDocument();
    });
  });
});

/**
 * ── THE SENDER'S EMAIL, AS THEY MADE IT (14410) ─────────────────────────────
 *
 * The reading pane flattened every message: the ingest sanitizer took the
 * styling off, and the pane drew what was left inside the app's own document
 * in the app's own fonts. These pin the four behaviours that replaced it, at
 * the level a person would notice them.
 */
describe("the reading pane draws the sender's email", () => {
  const BRANDED = '<style>.hd{color:#c9a227}</style><table width="600" style="background-color:#0b3d2e"><tr><td class="hd">DEMO BUILD BRIEF</td></tr></table><img src="https://track.example/p.gif">';

  const htmlThread = (over: Partial<ThreadDetail["messages"][number]> = {}): ThreadDetail => {
    const d = detail();
    d.messages = [{ ...d.messages[0], body_html: BRANDED, body_policy: 1, ...over }];
    return d;
  };

  const props = {
    loading: false,
    busy: false,
    onMove: vi.fn(),
    onStream: vi.fn(),
    onToggleRead: vi.fn(),
    onClose: vi.fn(),
  };

  const view = (d: ThreadDetail, routes: Record<string, unknown> = {}) =>
    renderScreen(<ThreadView thread={d} {...props} />, {
      routes: {
        "/mail/threads/t1/suggestions": [],
        "/mail/threads/t1/notes": [],
        "/mail/threads/t1/intake": [],
        "/mail/threads/t1/cards": { thread_id: "t1", cards: [] },
        ...routes,
      },
    });

  const frameOf = (name: RegExp) => screen.getByTitle(name) as HTMLIFrameElement;

  it("renders an HTML body in a sealed frame, with its styling, and not in the app's document", () => {
    view(htmlThread());
    const frame = frameOf(/Message from client@maersk\.cm/);
    const doc = frame.getAttribute("srcdoc") || "";
    expect(doc).toContain("background-color:#0b3d2e");
    expect(doc).toContain(".hd{color:#c9a227}");
    // Nothing in the message runs, and none of its CSS reaches the app.
    expect(frame.getAttribute("sandbox")).not.toContain("allow-scripts");
    expect(screen.queryByText("DEMO BUILD BRIEF")).toBeNull();
  });

  /**
   * Shown images come through OUR proxy as blob: URLs, never from the sender.
   *
   * The frame used to be handed the sender's https URL, and it drew a broken
   * image for every sender: it belongs to the PWA's service worker, which could
   * not fetch another site under its own CSP. These tests pin the replacement.
   * `fetch` answers only the proxy route, so a frame that still pointed at
   * track.example would show up as a srcdoc containing it.
   */
  const PROXIED = "/api/tenant/mail/thread/m1/remote-image?url=https%3A%2F%2Ftrack.example%2Fp.gif";
  let fetched: string[] = [];
  beforeEach(() => {
    fetched = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      fetched.push(String(url));
      return String(url).includes("/remote-image?")
        ? new Response(new Blob(["PNG"], { type: "image/png" }), { status: 200 })
        : new Response("", { status: 404 });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const proxiedSrc = async () => {
    await vi.waitFor(() => expect(frameOf(/Message from/).getAttribute("srcdoc")).toMatch(/ src="blob:/));
    return frameOf(/Message from/).getAttribute("srcdoc") || "";
  };

  it("holds remote images back and offers to trust a stranger", async () => {
    view(htmlThread(), { "/mail/image-trust": { email_image_trust_id: "x", sender_address: "client@maersk.cm" } });
    expect(frameOf(/Message from/).getAttribute("srcdoc")).not.toContain(' src="https://track.example/p.gif"');
    expect(fetched).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Always Show From client@maersk.cm" }));
    // Trusted from here on: the banner goes and the image arrives through our proxy.
    expect(await screen.findByTitle(/Message from/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show Images" })).toBeNull();
    const doc = await proxiedSrc();
    expect(fetched).toEqual([PROXIED]);
    expect(doc).not.toContain("https://track.example");
  });

  it("Show Images draws the picture from our proxy, and the frame still may not reach the sender", async () => {
    view(htmlThread());
    expect(screen.getByText("One image was not loaded. Remote images can tell the sender you opened this.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show Images" }));
    const doc = await proxiedSrc();
    expect(fetched).toEqual([PROXIED]);
    expect(doc).not.toContain("https://track.example");
    expect(doc).toContain("img-src data: blob:;");
    expect(screen.queryByRole("button", { name: "Show Images" })).toBeNull();
  });

  it("never offers permanent trust to a sender who failed verification", () => {
    view(htmlThread({ auth_verdict: "LIKELY_IMPERSONATION", image_trust: { trusted: false, reason: "held" } }));
    expect(screen.getByText("Images are held back: this sender could not be verified.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Always Show From/ })).toBeNull();
  });

  it("shows a trusted sender's images without asking, through the proxy", async () => {
    view(htmlThread({ image_trust: { trusted: true, reason: "party" } }));
    expect(screen.queryByRole("button", { name: "Show Images" })).toBeNull();
    const doc = await proxiedSrc();
    expect(fetched).toEqual([PROXIED]);
    expect(doc).not.toContain("https://track.example");
  });

  /* B-12 (owner decision 3 Dec 2026): a saved contact and anybody we have
     written to are known senders, so their signature logos load by themselves. */
  it.each(["contact", "written_to"] as const)("a %s sender's images load without asking", async (reason) => {
    view(htmlThread({ image_trust: { trusted: true, reason } }));
    expect(screen.queryByRole("button", { name: "Show Images" })).toBeNull();
    const doc = await proxiedSrc();
    expect(fetched).toEqual([PROXIED]);
    expect(doc).not.toContain("https://track.example");
  });

  it("a signature that came with the message (cid: or data:) is drawn with no Show Images offered", async () => {
    const inlineSig = '<p>Kind regards</p><img alt="logo" src="data:image/png;base64,iVBORw0KGgo=">';
    view(htmlThread({ body_html: inlineSig, image_trust: { trusted: false, reason: null } }));
    expect(frameOf(/Message from/).getAttribute("srcdoc")).toContain('src="data:image/png;base64,iVBORw0KGgo="');
    expect(screen.queryByRole("button", { name: "Show Images" })).toBeNull();
    expect(fetched).toEqual([]);
  });

  it("repairs a body stored before formatting was kept, and swaps it in", async () => {
    view(htmlThread({ body_html: "<p>flat copy</p>", body_policy: null }), {
      "/mail/thread/m1/body": {
        email_message_id: "m1", body_html: "<p style=\"color:#c9a227\">repaired copy</p>", body_policy: 1, source: "provider",
      },
    });
    // Drawn as stored at once, then replaced when the repair lands.
    await vi.waitFor(() => {
      expect(frameOf(/Message from/).getAttribute("srcdoc")).toContain("repaired copy");
    });
  });
});

const folder = (over: Partial<Folder> = {}): Folder => ({
  email_folder_id: "f1",
  email_connection_id: "c1",
  canonical: "INBOX",
  provider_path: "INBOX",
  display_name: "Inbox",
  is_syncable: true,
  total: 10,
  unread_count: 3,
  ...over,
});

const mailbox = (over: Partial<Mailbox> = {}): Mailbox =>
  ({
    email_connection_id: "c1",
    email_address: "billing@co.cm",
    provider: "imap_smtp",
    kind: "SHARED",
    status: "CONNECTED",
    health: { level: "OK", reason: "Syncing normally" },
    ...over,
  }) as Mailbox;

function RailHarness({
  folders,
  mailboxes = [mailbox()],
  outboxWaiting = 0,
}: {
  folders: Folder[];
  mailboxes?: Mailbox[];
  outboxWaiting?: number;
}) {
  const [sel, setSel] = React.useState<RailSelection>({ folder: "INBOX", stream: "HUMAN" });
  return (
    <FolderRail
      mailboxes={mailboxes}
      folders={folders}
      selection={sel}
      onChange={setSel}
      humanUnread={4}
      systemUnread={11}
      outboxWaiting={outboxWaiting}
    />
  );
}

describe("the folder rail", () => {
  const ALL = [
    folder(),
    folder({ email_folder_id: "f-d", canonical: "DRAFTS", display_name: "Drafts", unread_count: 0 }),
    folder({ email_folder_id: "f-s", canonical: "SENT", display_name: "Sent", unread_count: 0 }),
    folder({ email_folder_id: "f-a", canonical: "ARCHIVE", display_name: "Archive", unread_count: 0 }),
    folder({ email_folder_id: "f-j", canonical: "SPAM", display_name: "Junk", unread_count: 0 }),
    folder({ email_folder_id: "f-t", canonical: "TRASH", display_name: "Bin", unread_count: 0 }),
  ];
  const rows = () =>
    within(screen.getByRole("navigation", { name: "Mail folders" }))
      .getAllByRole("button")
      .map((b) => (b.textContent || "").replace(/\d+$/, ""));

  it("IS ONE FLAT LIST OF FOLDERS, and nothing else", () => {
    // Tenant review, 16 Nov 2026. The rail was five collapsible sections
    // holding sixteen rows. It is the folders, in the order every mail client
    // uses, with no section to open and nothing to expand.
    render(<RailHarness folders={ALL} />);
    expect(rows()).toEqual(["Inbox", "Notices", "Drafts", "Outbox", "Sent", "Archive", "Spam", "Trash"]);
    const nav = screen.getByRole("navigation", { name: "Mail folders" });
    expect(nav.querySelector("[aria-expanded]")).toBeNull();
  });

  it("HOLDS NO FILTERS: no views, no triage lanes, no labels", () => {
    // "These are filters, right?" They are, and they live behind the one
    // Filter control above the conversation list.
    render(<RailHarness folders={ALL} />);
    for (const gone of ["Triage", "Views", "Not Sent Yet", "Folders", "My Labels", "People", "Everything", "Unread", "Starred", "VIP", "With Attachments", "My drafts"]) {
      expect(screen.queryByRole("button", { name: gone })).toBeNull();
    }
  });

  it("draws ONE Drafts row, the composer's own, not the mail server's folder", async () => {
    // The server's DRAFTS folder is where our drafts are NOT (no provider
    // draft sync), so offering both was two rows called Drafts, one of them
    // always empty.
    render(<RailHarness folders={ALL} />);
    expect(screen.getAllByRole("button", { name: "Drafts" })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Drafts" }));
    expect(screen.getByRole("button", { name: "Drafts" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: /Inbox/ })).not.toHaveAttribute("aria-current");
  });

  it("shows the caller's unread counts on Inbox and Notices", () => {
    render(<RailHarness folders={[folder()]} />);
    expect(screen.getByRole("button", { name: /Inbox/ })).toHaveTextContent("4");
    expect(screen.getByRole("button", { name: /Notices/ })).toHaveTextContent("11");
  });

  it("does not ask someone with one mailbox to choose it", () => {
    const { unmount } = render(<RailHarness folders={[folder()]} />);
    expect(screen.queryByLabelText("Mailbox")).not.toBeInTheDocument();
    unmount();
    render(
      <RailHarness
        folders={[folder()]}
        mailboxes={[mailbox(), mailbox({ email_connection_id: "c2", email_address: "ops@co.cm" })]}
      />,
    );
    expect(screen.getByLabelText("Mailbox")).toBeInTheDocument();
  });

  it("OFFERS ONLY MAILBOXES — there is no 'no mailbox' to choose", () => {
    // The picker used to open with "All my mailboxes", which is not a rail this
    // component can draw: folders, their counts and the stream totals all
    // belong to one connection, so the option resolved to an empty list under
    // "No folders yet — sync the mailbox to discover them."
    render(
      <RailHarness
        folders={[folder()]}
        mailboxes={[mailbox(), mailbox({ email_connection_id: "c2", email_address: "ops@co.cm" })]}
      />,
    );
    const picker = screen.getByLabelText<HTMLButtonElement>("Mailbox");
    expect(optionsOf(picker)).toHaveLength(2);
    expect(picker.value).toBeTruthy();
  });

  it("A MAILBOX WITH NO FOLDERS EXPLAINS ITSELF RATHER THAN LEAVING A GAP", () => {
    render(<RailHarness folders={[]} />);
    // No "sync the mailbox": there is no sync button on Mail (audit M15).
    expect(screen.getByText(/appear after the mailbox's first sync/i)).toBeInTheDocument();
  });

  it("surfaces a folder the server refused, rather than leaving the list quietly short", () => {
    render(
      <RailHarness
        folders={[folder(), folder({ email_folder_id: "f2", canonical: "SPAM", display_name: "Junk", last_error: "SELECT failed" })]}
      />,
    );
    expect(screen.getByText("Some folders did not sync")).toBeInTheDocument();
    // Which folder, by the name the rail gives it, AND the server's reason: a
    // list of names said which and left nobody able to say why.
    expect(screen.getByText(/SELECT failed/).closest("li")).toHaveTextContent("Spam: SELECT failed");
  });

  it("ALWAYS SHOWS THE OUTBOX, with its count while something waits in it", () => {
    // MAI-04, 22/12/2026: hidden while empty, it read as missing, and the
    // tenant's CEO went looking for the row to find out which.
    const { rerender } = render(<RailHarness folders={[folder()]} />);
    expect(screen.getByRole("button", { name: "Outbox" })).toHaveTextContent(/^Outbox$/);
    rerender(<RailHarness folders={[folder()]} outboxWaiting={2} />);
    expect(screen.getByRole("button", { name: /Outbox/ })).toHaveTextContent("2");
  });

  it("the open folder wears the ground every open row in the app wears (MAI-06)", () => {
    render(<RailHarness folders={ALL} />);
    expect(screen.getByRole("button", { name: /Inbox/ })).toHaveClass("index-row-open");
    expect(screen.getByRole("button", { name: "Drafts" })).not.toHaveClass("index-row-open");
  });

  it("marks the selected entry for assistive technology, not just visually", async () => {
    render(<RailHarness folders={[folder()]} />);
    expect(screen.getByRole("button", { name: /Inbox/ })).toHaveAttribute("aria-current", "true");
    await userEvent.click(screen.getByRole("button", { name: /Notices/ }));
    expect(screen.getByRole("button", { name: /Notices/ })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: /Inbox/ })).not.toHaveAttribute("aria-current");
  });

  it("has no accessibility violations", async () => {
    const { container } = render(<RailHarness folders={[folder()]} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

/* ── Smart Comms audit, 09/12/2026 ─────────────────────────────────────────── */

describe("Mail AI off (M4)", () => {
  const props = {
    loading: false,
    busy: false,
    onMove: vi.fn(),
    onStream: vi.fn(),
    onToggleRead: vi.fn(),
    onClose: vi.fn(),
  };

  it("does not draw Summarise, and says nothing about AI being missing", async () => {
    resetMailAiForTests();
    renderScreen(<ThreadView thread={detail()} {...props} />, {
      routes: { "/mail/me": { can_view: true, mail_ai: false } },
    });
    await screen.findByText("The latest reply.");
    // Give the capability read a chance to land before asserting the absence.
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("button", { name: "Summarise" })).toBeNull();
    expect(screen.queryByText(/mail\.ai|AI is off|Feature/i)).toBeNull();
  });

  it("draws Summarise when it is on", async () => {
    resetMailAiForTests();
    renderScreen(<ThreadView thread={detail()} {...props} />, {
      routes: { "/mail/me": { can_view: true, mail_ai: true } },
    });
    expect(await screen.findByRole("button", { name: "Summarise" })).toBeInTheDocument();
  });

  it("A FAILED SUMMARY can be asked for again: the button does not stay grey", async () => {
    resetMailAiForTests();
    renderScreen(<ThreadView thread={detail()} {...props} />, {
      routes: {
        "/mail/me": { can_view: true, mail_ai: true },
        "/mail/assist/summary": { __error: { status: 503, message: "The model is busy." } },
      },
    });
    const button = await screen.findByRole("button", { name: "Summarise" });
    await userEvent.click(button);
    await waitForEnabled(() => screen.getByRole("button", { name: "Summarise" }));
    expect(screen.getByRole("button", { name: "Summarise" })).toBeEnabled();
  });
});

/** Poll until the element is enabled, or give up after a second. */
async function waitForEnabled(get: () => HTMLElement) {
  for (let i = 0; i < 50; i += 1) {
    if (!(get() as HTMLButtonElement).disabled) return;
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("the bulk verbs are verbs (M13)", () => {
  it.each(["SPAM", "TRASH"] as const)("offers Move to Inbox while reading %s", async (folder) => {
    const onBulk = vi.fn();
    render(<ListHarness threads={[thread()]} folder={folder} onBulk={onBulk} />);
    await userEvent.click(screen.getByLabelText("Select all conversations"));
    await userEvent.click(screen.getByRole("button", { name: "Move to Inbox" }));
    expect(onBulk).toHaveBeenCalledWith("move", "INBOX");
  });

  it("offers Move to Spam and Move to Trash in the Inbox, and no Move to Inbox there", async () => {
    render(<ListHarness threads={[thread()]} folder="INBOX" />);
    await userEvent.click(screen.getByLabelText("Select all conversations"));
    expect(screen.getByRole("button", { name: "Move to Spam" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move to Trash" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Move to Inbox" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Spam" })).toBeNull();
  });
});

describe("a partial bulk result (M11)", () => {
  it("says each reason once, however many conversations it refused", () => {
    render(
      <ListHarness
        threads={[thread()]}
        bulkFailures={[
          { email_thread_id: "a", error: "This conversation is no longer here." },
          { email_thread_id: "b", error: "This conversation is no longer here." },
        ]}
      />,
    );
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("2 conversations could not be updated: This conversation is no longer here.");
    expect(status.textContent?.match(/no longer here/g)).toHaveLength(1);
  });
});

describe("what a deletion reports (M8)", () => {
  it("names what it counted", () => {
    expect(deletionNote({ conversations: 3 })).toBe("3 conversations deleted.");
    expect(deletionNote({ conversations: 1 })).toBe("1 conversation deleted.");
    expect(deletionNote({ conversations: 2, kept: 2 })).toBe(
      "2 conversations deleted. 2 messages kept in the compliance archive.",
    );
    expect(deletionNote({ messages: 4, kept: 1 })).toBe(
      "4 messages deleted. 1 message kept in the compliance archive.",
    );
  });
});

describe("labels are gone (M7)", () => {
  it("the empty reading pane does not mention them", () => {
    renderScreen(
      <ThreadView thread={null} loading={false} busy={false} onMove={vi.fn()} onStream={vi.fn()} onToggleRead={vi.fn()} />,
    );
    expect(screen.queryByText(/label/i)).toBeNull();
  });
});
