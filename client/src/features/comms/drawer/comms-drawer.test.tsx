/**
 * The Chat and Mail drawer (COMMS-02): over any screen, two tabs, minimise to
 * a bar with the unread counts, enlarge back as it was, close. The screens in
 * it have an address of their own, so the page underneath never moves.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route, Link, useLocation, useSearchParams } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";

const mock = vi.hoisted(() => ({ canOpen: ((_: string) => true) as (to: string) => boolean, phase: "idle" }));

vi.mock("@/lib/route-access", () => ({ useCanOpenRoute: () => (to: string) => mock.canOpen(to) }));
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, tenant: async () => [{ group_id: "g1", unread: 2 }, { group_id: "g2", unread: 1 }] };
});
vi.mock("@/lib/mail-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mail-api")>("@/lib/mail-api");
  return {
    ...actual,
    listFolders: async () => ({ folders: [{ canonical: "INBOX", unread_count: 5 }, { canonical: "SENT", unread_count: 9 }], streams: { HUMAN: 0, SYSTEM: 0 } }),
  };
});
vi.mock("../call/call-session", () => ({ useCall: () => ({ phase: mock.phase }) }));
// The real screens are tested on their own pages; here a stand-in that uses
// the address the way they do.
vi.mock("../team-chat", () => ({
  TeamChatPage: () => {
    const [params, setParams] = useSearchParams();
    return (
      <div>
        <p>Chat screen {params.get("channel") || "list"}</p>
        <button type="button" onClick={() => setParams({ channel: "c42" })}>Open c42</button>
        <Link to="/comms/mail">Where is my email?</Link>
        <Link to="/comms/calls/k1">Open the call</Link>
        <Dialog open={params.get("ask") === "1"} onClose={() => {}} title="Ask">
          <button type="button">In the drawer's own window</button>
        </Dialog>
        <button type="button" onClick={() => setParams({ ask: "1" })}>Ask</button>
      </div>
    );
  },
}));
vi.mock("../inbox", () => ({ InboxPage: () => <p>Mail screen</p> }));

import { CommsDrawer } from "./comms-drawer";
import { useImmersive } from "@/lib/immersive";
import { holdDrawerOpen, openCommsDrawer, resetCommsDrawerForTest, getDrawerState } from "./drawer-store";
import { Dialog } from "@/components/ui/dialog";

function Where() {
  const loc = useLocation();
  return <p data-testid="page">{`${loc.pathname}${loc.search}`}</p>;
}

function Immersive() {
  useImmersive(true);
  return null;
}

/** The page under the drawer: a row that stops its own click, as many do. */
const saved = vi.fn();
function Page() {
  return (
    <main>
      <h1>Page title</h1>
      <button type="button" onClick={(e) => { e.stopPropagation(); saved(); }}>Save row</button>
      <input aria-label="Amount" />
      <button type="button" data-comms-toggle="">Messages</button>
      <div data-transient=""><button type="button">Dismiss notice</button></div>
      <div data-call-surface="bar"><button type="button">Mute</button></div>
    </main>
  );
}

/** jsdom has no PointerEvent, and drops the button and the place from fireEvent's. */
function pressDown(el: Element, button = 0) {
  fireEvent(el, new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button, clientX: 40, clientY: 40 }));
}

/** A real press: down, up and click at one place, focus moving as it does. */
function click(el: Element, to = { clientX: 40, clientY: 40 }) {
  pressDown(el);
  if (el instanceof HTMLElement && el.matches("input, button")) el.focus();
  fireEvent.click(el, { detail: 1, ...to });
}

function renderAt(path: string, opts: { immersive?: boolean } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="*" element={<><Where /><Page />{opts.immersive && <Immersive />}<CommsDrawer /></>} />
        </Routes>
      </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  resetCommsDrawerForTest();
  mock.canOpen = () => true;
  mock.phase = "idle";
  saved.mockClear();
});

describe("the Chat and Mail drawer (COMMS-02)", () => {
  it("opens over the screen in view, with Chat and Mail tabs", async () => {
    renderAt("/sales/leads");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => openCommsDrawer());
    expect(screen.getByRole("dialog", { name: "Chat and Mail" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Chat/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Chat screen list")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /Mail/ }));
    expect(screen.getByText("Mail screen")).toBeInTheDocument();
    expect(screen.getByTestId("page")).toHaveTextContent("/sales/leads");
  });

  it("an open conversation changes the drawer's address, never the page's", () => {
    renderAt("/billing/invoices?status=open");
    act(() => openCommsDrawer("chat"));
    fireEvent.click(screen.getByRole("button", { name: "Open c42" }));
    expect(screen.getByText("Chat screen c42")).toBeInTheDocument();
    expect(screen.getByTestId("page")).toHaveTextContent("/billing/invoices?status=open");
    expect(getDrawerState().entries.chat).toBe("/comms?channel=c42");
  });

  it("Esc minimises to a bar with the unread counts; Enlarge brings it back as it was", async () => {
    renderAt("/wms");
    act(() => openCommsDrawer("chat"));
    fireEvent.click(screen.getByRole("button", { name: "Open c42" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const bar = screen.getByRole("region", { name: "Chat and Mail" });
    await waitFor(() => expect(bar).toHaveTextContent("Chat3"));
    expect(bar).toHaveTextContent("Mail5");
    fireEvent.click(screen.getByRole("button", { name: "Enlarge" }));
    expect(screen.getByText("Chat screen c42")).toBeInTheDocument();
  });

  it("Esc still minimises once focus has fallen back to the page (the row picked was replaced)", () => {
    renderAt("/wms");
    act(() => openCommsDrawer("chat"));
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(getDrawerState().mode).toBe("minimised");
  });

  it("Esc on something of the page's own leaves the drawer open", () => {
    renderAt("/wms");
    act(() => openCommsDrawer("chat"));
    fireEvent.keyDown(screen.getByTestId("page"), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("starts under the app's top bar, so an installed window's own buttons never cover its header", () => {
    renderAt("/");
    act(() => openCommsDrawer());
    const panel = screen.getByRole("dialog");
    expect(panel.className).toContain("top-[var(--titlebar-h)]");
    expect(panel.className).not.toMatch(/(^|\s)(inset-0|top-0)(\s|$)/);
  });

  it("in immersive mode the page says so on <html>, where CSS sets the hidden bar's height to 0", () => {
    renderAt("/", { immersive: true });
    act(() => openCommsDrawer());
    expect(document.documentElement.hasAttribute("data-immersive")).toBe(true);
    expect(screen.getByRole("dialog").className).toContain("top-[var(--titlebar-h)]");
  });

  it("puts focus in the drawer when it opens", () => {
    renderAt("/");
    act(() => openCommsDrawer());
    expect(screen.getByRole("dialog")).toHaveFocus();
  });

  it("Close removes it until it is opened again", () => {
    renderAt("/");
    act(() => openCommsDrawer());
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Chat and Mail" })).not.toBeInTheDocument();
  });

  it("the other tab's address switches tabs; any other page is opened on the page itself", () => {
    renderAt("/sales/leads");
    act(() => openCommsDrawer("chat"));
    fireEvent.click(screen.getByRole("link", { name: "Where is my email?" }));
    expect(screen.getByText("Mail screen")).toBeInTheDocument();
    expect(screen.getByTestId("page")).toHaveTextContent("/sales/leads");
    fireEvent.click(screen.getByRole("tab", { name: /Chat/ }));
    fireEvent.click(screen.getByRole("link", { name: "Open the call" }));
    expect(screen.getByTestId("page")).toHaveTextContent("/comms/calls/k1");
    // It steps aside, minimised, rather than covering where it sent the reader.
    expect(getDrawerState().mode).toBe("minimised");
  });

  it("stands aside on the full Chat and Mail pages", () => {
    renderAt("/comms");
    act(() => openCommsDrawer());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("offers only the tabs this person may open", () => {
    mock.canOpen = (to) => to === "/comms/mail";
    renderAt("/");
    act(() => openCommsDrawer("chat"));
    expect(screen.queryByRole("tab", { name: /Chat/ })).not.toBeInTheDocument();
    expect(screen.getByText("Mail screen")).toBeInTheDocument();
  });

  it("the bar sits above the in-call bar while a call runs", () => {
    mock.phase = "in_call";
    renderAt("/");
    act(() => openCommsDrawer());
    fireEvent.click(screen.getByRole("button", { name: "Minimise" }));
    expect(screen.getByRole("region", { name: "Chat and Mail" }).className).toMatch(/bottom-\[5\.5rem\]/);
  });
});

describe("a click on the page (the CEO, 24/12/2026)", () => {
  const isOpen = () => getDrawerState().mode === "open";
  beforeEach(() => {
    renderAt("/finance/invoices");
    act(() => openCommsDrawer("chat"));
  });

  it("minimises, and the same click still does what it was for", () => {
    click(screen.getByRole("button", { name: "Save row" }));
    expect(getDrawerState().mode).toBe("minimised");
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("leaves the caret in the field that was clicked", () => {
    const field = screen.getByLabelText("Amount");
    click(field);
    expect(getDrawerState().mode).toBe("minimised");
    expect(field).toHaveFocus();
  });

  it("in the drawer, or in a window the drawer opened, it changes nothing", () => {
    click(screen.getByText("Chat screen list"));
    expect(isOpen()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    click(screen.getByRole("button", { name: "In the drawer's own window" }));
    expect(isOpen()).toBe(true);
  });

  it("on a notice, a running call or the Messages shortcut is not a click on the page", () => {
    for (const name of ["Dismiss notice", "Mute", "Messages"]) {
      click(screen.getByRole("button", { name }));
      expect(isOpen(), name).toBe(true);
    }
  });

  it("a drag, the right button and the keyboard are not a click", () => {
    const title = screen.getByText("Page title");
    click(title, { clientX: 200, clientY: 44 });
    pressDown(title, 2);
    fireEvent.click(title, { detail: 1, clientX: 40, clientY: 40 });
    fireEvent.click(screen.getByRole("button", { name: "Save row" }), { detail: 0 });
    expect(isOpen()).toBe(true);
  });

  it("text selected out of the drawer onto the page keeps it open", () => {
    pressDown(screen.getByText("Chat screen list"));
    fireEvent.click(document.body, { detail: 1, clientX: 40, clientY: 40 });
    expect(isOpen()).toBe(true);
  });

  it("pinned, it stays open until it is unpinned, and the pin outlives the visit", () => {
    const pin = screen.getByRole("button", { name: "Keep Open" });
    expect(pin).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(pin);
    expect(pin).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem("praxis.comms.drawer.pinned")).toBe("1");
    click(screen.getByRole("button", { name: "Save row" }));
    expect(isOpen()).toBe(true);
    expect(saved).toHaveBeenCalledTimes(1);
    fireEvent.click(pin);
    click(screen.getByRole("button", { name: "Save row" }));
    expect(getDrawerState().mode).toBe("minimised");
  });

  it("work a draft would not bring back holds it open; Minimise still works", () => {
    const release = holdDrawerOpen();
    click(screen.getByRole("button", { name: "Save row" }));
    expect(isOpen()).toBe(true);
    release();
    release(); // twice is once
    click(screen.getByRole("button", { name: "Save row" }));
    expect(isOpen()).toBe(false);
    act(() => openCommsDrawer());
    holdDrawerOpen();
    fireEvent.click(screen.getByRole("button", { name: "Minimise" }));
    expect(getDrawerState().mode).toBe("minimised");
  });

  it("offers minimise, full page and close in that order, with the pin before them", () => {
    const names = [...screen.getByRole("dialog", { name: "Chat and Mail" }).querySelectorAll("header button:not([role=tab])")]
      .map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(["Keep Open", "Minimise", "Open Full Page", "Close"]);
  });
});
