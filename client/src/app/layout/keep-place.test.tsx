/**
 * A page gone back to stands where it was left; any other opens at its top
 * (click tests, 01/01/2027: a list scrolled down 928 px stood at its top again).
 *
 * jsdom lays nothing out, so the box is given the one thing that matters here:
 * it cannot be scrolled further than its rows reach. `e2e/back-arrow.spec.ts`
 * does the same in a real browser, on a real list.
 */
import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { BrowserRouter, Link, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IndexList } from "@/components/ui/index-pane";
import { BACK, forgetPlaces } from "@/lib/page-place";
import { KeepPlace } from "./keep-place";

const ROW = 100;
const page = () => document.getElementById("main-content")!;
const wait = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

/** What a box of no height can scroll: to its last row. */
function limited(el: HTMLElement) {
  let at = 0;
  const end = () => el.querySelectorAll("[data-row]").length * ROW;
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    // As a browser does: rows that go take the page up with them, for good.
    get: () => (at = Math.min(at, end())),
    set: (y: number) => void (at = Math.min(Math.max(y, 0), end())),
  });
}
function scroll(el: HTMLElement, y: number) {
  fireEvent.wheel(el, { deltaY: y });
  el.scrollTop = y;
}

/** When the rows of the list arrive, and what reads them again. */
let arrive: (n: number) => void = () => {};
const Rows = ({ n }: { n: number }) => <>{Array.from({ length: n }, (_, i) => <p key={i} data-row>row</p>)}</>;
function List() {
  const [n, setN] = React.useState(0);
  arrive = setN;
  return (
    <>
      <h1>List</h1>
      <Link to="/things/1">Open the record</Link>
      <Link to="/things?q=sea">Search</Link>
      <Rows n={n} />
    </>
  );
}
const Record = () => (
  <>
    <h1>Record</h1>
    <Link to="/things" state={BACK}>← Things</Link>
    <Rows n={30} />
  </>
);
const Split = () => (
  <>
    <h1>Split</h1>
    <Link to="/things/1">Its file</Link>
    <IndexList><Rows n={20} /></IndexList>
  </>
);
function Arrow() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(-1)}>Back</button>;
}

function app() {
  render(
    <BrowserRouter>
      <nav><Link to="/things">Menu: Things</Link><Link to="/split">Menu: Split</Link><Arrow /></nav>
      <main id="main-content" ref={(el) => void (el && limited(el))}>
        <KeepPlace />
        <Routes>
          <Route path="/things" element={<List />} />
          <Route path="/things/:id" element={<Record />} />
          <Route path="/split" element={<Split />} />
          <Route path="*" element={<h1>Home</h1>} />
        </Routes>
      </main>
    </BrowserRouter>,
  );
}
const press = async (name: string | RegExp) => {
  const target = screen.queryByRole("link", { name }) ?? screen.getByRole("button", { name });
  fireEvent.pointerDown(target);
  fireEvent.click(target);
  await wait();
};
/** The list, its rows there, scrolled down and a record opened from it. */
async function leaveTheListFarDown() {
  app();
  await press("Menu: Things");
  act(() => arrive(30));
  scroll(page(), 928);
  await press("Open the record");
  expect(screen.getByRole("heading", { name: "Record" })).toBeInTheDocument();
}

beforeEach(() => {
  forgetPlaces();
  window.history.replaceState(null, "", "/");
});
afterEach(() => forgetPlaces());

describe("a page that is opened", () => {
  it("starts at its top, however far down the page before it was", async () => {
    await leaveTheListFarDown();
    expect(page().scrollTop).toBe(0);
  });

  it("starts at its top from the menu, also one that was left far down", async () => {
    await leaveTheListFarDown();
    await press("Menu: Things");
    act(() => arrive(30));
    await wait();
    expect(page().scrollTop).toBe(0);
  });

  it("stays where it is when only its search changes", async () => {
    app();
    await press("Menu: Things");
    act(() => arrive(30));
    scroll(page(), 500);
    await press("Search");
    expect(page().scrollTop).toBe(500);
  });
});

describe("a page gone back to", () => {
  it.each([["the arrow", "Back"], ["the link at the top of the record", "← Things"]])(
    "stands where it was left once its rows are there, by %s",
    async (_by, name) => {
      await leaveTheListFarDown();
      await press(name);
      expect(screen.getByRole("heading", { name: "List" })).toBeInTheDocument();
      expect(page().scrollTop).toBe(0);
      act(() => arrive(30));
      await wait();
      expect(page().scrollTop).toBe(928);
    },
  );

  it("stands there again when its rows are read anew", async () => {
    await leaveTheListFarDown();
    await press("Back");
    act(() => arrive(30));
    await wait();
    act(() => arrive(0));
    expect(page().scrollTop).toBe(0);
    await wait();
    act(() => arrive(30));
    await wait();
    expect(page().scrollTop).toBe(928);
  });

  it("is left alone as soon as the person scrolls", async () => {
    await leaveTheListFarDown();
    await press("Back");
    scroll(page(), 0);
    act(() => arrive(30));
    await wait();
    expect(page().scrollTop).toBe(0);
  });

  it("still goes there while Alt+← is held down or two fingers sweep sideways", async () => {
    await leaveTheListFarDown();
    await press("Back");
    fireEvent.keyDown(document.body, { key: "ArrowLeft", altKey: true, repeat: true });
    fireEvent.wheel(document.body, { deltaX: -40, deltaY: 2 });
    act(() => arrive(30));
    await wait();
    expect(page().scrollTop).toBe(928);
  });

  it("is found again after a second look that never saw its rows", async () => {
    await leaveTheListFarDown();
    await press("Back");
    await press("Open the record");
    await press("Back");
    act(() => arrive(30));
    await wait();
    expect(page().scrollTop).toBe(928);
  });

  it("has the list beside its record where it was too", async () => {
    app();
    await press("Menu: Split");
    const list = () => document.querySelector<HTMLElement>("[data-keep-place]")!;
    scroll(list(), 640);
    await press("Its file");
    await press("Back");
    expect(list().scrollTop).toBe(640);
  });
});
