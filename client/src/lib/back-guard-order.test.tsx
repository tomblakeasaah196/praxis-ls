/**
 * The guard hears of a step before the router does, as Chrome runs them.
 *
 * What listens on the window itself is called in the order it was added there,
 * `capture` or not; jsdom calls the captured ones first. The guard was added
 * with the first page, after the router: it asked, and the page went all the
 * same as soon as the next one was quick to draw (real app, 01/01/2027).
 *
 * One test, in its own file: the order is decided once, as the app loads.
 */
import * as React from "react";
import { getConfig, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";

vi.hoisted(() => {
  const add = window.addEventListener.bind(window);
  window.addEventListener = ((type: string, run: EventListener, how?: boolean | AddEventListenerOptions) =>
    add(type, run, type === "popstate" ? false : how)) as typeof window.addEventListener;
});

import { KeepPlace } from "@/app/layout/keep-place";
import { useLeaveGuard } from "@/lib/use-leave-guard";

function Sheet() {
  const [text, setText] = React.useState("");
  return (
    <>
      <h1>Sheet</h1>
      <input aria-label="Notes" value={text} onChange={(e) => setText(e.target.value)} />
      {useLeaveGuard(text !== "")}
    </>
  );
}
/** As the app's: drawn once the session is read, so after the router has started. */
function Shell() {
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => setReady(true), []);
  return ready ? (
    <>
      <KeepPlace />
      <Routes>
        <Route path="/sheet" element={<Sheet />} />
        <Route path="*" element={<Link to="/sheet">Open</Link>} />
      </Routes>
    </>
  ) : null;
}

it("keeps the page and what was typed when Back is pressed", async () => {
  const user = userEvent.setup();
  render(<BrowserRouter><Shell /></BrowserRouter>);
  await user.click(await screen.findByRole("link", { name: "Open" }));
  await user.type(screen.getByLabelText("Notes"), "A leg");
  window.history.back();
  // Not `act`: it holds every drawing back until the wait is over.
  await getConfig().asyncWrapper(() => new Promise<void>((r) => setTimeout(r, 300)));
  expect(window.location.pathname).toBe("/sheet");
  expect(screen.getByRole("dialog")).toHaveTextContent("Leave without saving?");
  expect(screen.getByLabelText("Notes")).toHaveValue("A leg");
});
