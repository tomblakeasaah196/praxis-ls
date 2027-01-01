/**
 * The Back arrow asks before it drops what was typed (click tests, 01/01/2027:
 * a date typed on a new leg of a file's Itinerary went with one press of Back,
 * where a tab, a link and the menu all asked).
 */
import * as React from "react";
import { getConfig, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter, Link, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeepPlace } from "@/app/layout/keep-place";
import { Dialog } from "@/components/ui/dialog";
import { agreeToLeave, standHere } from "@/lib/back-guard";
import { BACK } from "@/lib/page-place";
import { useLeaveGuard } from "@/lib/use-leave-guard";

function Sheet() {
  const [text, setText] = React.useState("");
  const [note, setNote] = React.useState("");
  const inner = useLeaveGuard(note !== "");
  return (
    <>
      <h1>Sheet</h1>
      <Link to="/list" state={BACK}>All sheets</Link>
      <input aria-label="Notes" value={text} onChange={(e) => setText(e.target.value)} />
      <input aria-label="Line" value={note} onChange={(e) => setNote(e.target.value)} />
      {/* As the money box: the page knows when the cursor leaves it. */}
      <input aria-label="Price" onBlur={(e) => setNote(e.target.value)} />
      {useLeaveGuard(text !== "")}
      {inner}
    </>
  );
}
function ListWithWindow() {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <h1>List</h1>
      <output>{JSON.stringify(useLocation().state)}</output>
      <Link to="/sheet">Open</Link>
      <button type="button" onClick={() => setOpen(true)}>New</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="New Client"><input aria-label="Name" /></Dialog>
    </>
  );
}
function app() {
  render(
    <BrowserRouter>
      {/* The shell's: it says which step each page is. */}
      <KeepPlace />
      <Routes>
        <Route path="/list" element={<ListWithWindow />} />
        <Route path="/sheet" element={<Sheet />} />
        <Route path="*" element={<Link to="/list">Go to the list</Link>} />
      </Routes>
    </BrowserRouter>,
  );
  return userEvent.setup();
}
/** Not `act`: it holds every drawing back until the wait is over, and a browser draws the question meanwhile. */
const settle = () => getConfig().asyncWrapper(() => new Promise<void>((r) => setTimeout(r, 300)));
/** What the browser's arrow, a phone's gesture and the app's own arrow all come to. */
const back = async () => {
  window.history.back();
  await settle();
};
const page = (name: string) => screen.queryByRole("heading", { name, hidden: true });
const QUESTION = "Leave without saving?";

async function openSheet() {
  const user = app();
  await user.click(screen.getByRole("link", { name: "Go to the list" }));
  await user.click(screen.getByRole("link", { name: "Open" }));
  return user;
}

/** Each test a while after the one before: an answer given there is forgotten. */
let now = Date.now();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: (now += 60_000) });
  window.history.replaceState(null, "", "/");
  // A browser takes its time over a step, and the question is on screen by then.
  const go = window.history.go.bind(window.history);
  vi.spyOn(window.history, "go").mockImplementation((n) => void setTimeout(() => go(n), 60));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the Back arrow on a page", () => {
  it("goes back at once when nothing was typed", async () => {
    await openSheet();
    await back();
    expect(page("List")).toBeInTheDocument();
    expect(screen.queryByText(QUESTION)).toBeNull();
  });

  it("asks, keeps the page and its address while it asks, and stays on Keep Editing", async () => {
    const user = await openSheet();
    await user.type(screen.getByLabelText("Notes"), "Gate 2");
    await back();
    expect(await screen.findByText(QUESTION)).toBeInTheDocument();
    expect(window.location.pathname).toBe("/sheet");
    await user.click(screen.getByRole("button", { name: "Keep Editing" }));
    await settle();
    expect(screen.getByLabelText("Notes")).toHaveValue("Gate 2");
    expect(window.location.pathname).toBe("/sheet");
    // And it asks again the next time.
    await back();
    expect(await screen.findByText(QUESTION)).toBeInTheDocument();
  });

  it("goes back on Leave Without Saving, asked once though two forms hold something", async () => {
    const user = await openSheet();
    await user.type(screen.getByLabelText("Notes"), "Gate 2");
    await user.type(screen.getByLabelText("Line"), "Crane");
    await back();
    await user.click(await screen.findByRole("button", { name: "Leave Without Saving" }));
    await waitFor(() => expect(page("List")).toBeInTheDocument());
    await settle();
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(window.location.pathname).toBe("/list");
  });

  it("asks about the box the cursor is still in", async () => {
    const user = await openSheet();
    await user.type(screen.getByLabelText("Price"), "1500");
    await back();
    await user.click(await screen.findByRole("button", { name: "Keep Editing" }));
    await waitFor(() => expect(screen.getByLabelText("Price")).toHaveFocus());
    expect(screen.getByLabelText("Price")).toHaveValue("1500");
  });

  it("asks one question, however often Back is pressed meanwhile", async () => {
    const user = await openSheet();
    await user.type(screen.getByLabelText("Notes"), "Gate 2");
    await back();
    await back();
    expect(screen.getAllByText(QUESTION)).toHaveLength(1);
    expect(window.location.pathname).toBe("/sheet");
    await user.click(screen.getByRole("button", { name: "Leave Without Saving" }));
    await waitFor(() => expect(window.location.pathname).toBe("/list"));
  });

  it("comes back to the page by its name, where the browser has forgotten some steps", async () => {
    const user = await openSheet();
    // Chrome keeps 50 steps and drops some from the middle of a long visit: the
    // sheet is the 7th step, and the list right behind it the 1st.
    const sheet = window.history.state as { key: string };
    window.history.replaceState({ ...sheet, idx: 7 }, "");
    const name = () => (window.history.state as { key: string }).key;
    const traverseTo = vi.fn((key: string) => {
      setTimeout(() => (key === sheet.key ? window.history.forward() : window.history.back()), 60);
      return { committed: Promise.resolve() };
    });
    vi.stubGlobal("navigation", { traverseTo, get currentEntry() { return { key: name() }; } });
    standHere();
    await user.type(screen.getByLabelText("Notes"), "Gate 2");
    await back();
    expect(window.location.pathname).toBe("/sheet");
    await user.click(await screen.findByRole("button", { name: "Leave Without Saving" }));
    await waitFor(() => expect(page("List")).toBeInTheDocument());
    expect(window.location.pathname).toBe("/list");
  });

  it("does not ask about a step the app takes itself, once its ✕ was answered", async () => {
    const user = await openSheet();
    await user.type(screen.getByLabelText("Notes"), "Gate 2");
    agreeToLeave();
    await back();
    expect(page("List")).toBeInTheDocument();
  });
});

describe("a link on a page", () => {
  it("is still the link it was after Leave Without Saving: a way back stays one", async () => {
    const user = await openSheet();
    await user.type(screen.getByLabelText("Notes"), "Gate 2");
    await user.type(screen.getByLabelText("Line"), "Crane");
    await user.click(screen.getByRole("link", { name: "All sheets" }));
    await user.click(await screen.findByRole("button", { name: "Leave Without Saving" }));
    await waitFor(() => expect(page("List")).toBeInTheDocument());
    expect(screen.getByRole("status")).toHaveTextContent(JSON.stringify(BACK));
    expect(screen.queryByText(QUESTION)).toBeNull();
  });
});

describe("the Back arrow over an open window", () => {
  async function openWindow() {
    const user = app();
    await user.click(screen.getByRole("link", { name: "Go to the list" }));
    await user.click(screen.getByRole("button", { name: "New" }));
    return user;
  }

  it("asks as the ✕ does when something was typed in it", async () => {
    const user = await openWindow();
    await user.type(screen.getByLabelText("Name"), "Port services");
    await back();
    await user.click(await screen.findByRole("button", { name: "Keep Editing" }));
    await settle();
    expect(screen.getByLabelText("Name")).toHaveValue("Port services");
    await back();
    await user.click(await screen.findByRole("button", { name: "Close Without Saving" }));
    await waitFor(() => expect(window.location.pathname).toBe("/"));
  });

  it("goes back at once when nothing was typed in it", async () => {
    await openWindow();
    await back();
    expect(window.location.pathname).toBe("/");
  });
});
