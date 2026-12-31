/**
 * A minimised call is one round button, and the bar with its controls once it is
 * touched (owner, 31/12/2026). What waits for this person is never behind it.
 */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { TooltipProvider } from "@/components/ui/tooltip";

const S = vi.hoisted(() => ({ needsMe: false, ofTwo: null as null | { presenter_id: string | null; people: { user_id: string; name: string; state: "JOINED" }[] } }));
vi.mock("./call-needs-me", () => ({ useNeedsMe: () => S.needsMe }));
vi.mock("./pair-show", () => ({ usePairCall: () => S.ofTwo }));

import { DockedCall, READ_MS } from "./docked-call";

const keys = { onMute: vi.fn(), onHangup: vi.fn(), onExpand: vi.fn() };
type Over = Partial<React.ComponentProps<typeof DockedCall>>;
const tree = (over: Over = {}) => (
  <TooltipProvider>
    <button type="button">Page</button>
    <DockedCall design="route" name="Amina" phase="in_call" elapsedS={65} muted={false} recordingEnabled={false} {...keys} {...over} />
  </TooltipProvider>
);
const small = () => document.querySelector<HTMLElement>("[data-call-button]");
const bar = () => document.querySelector<HTMLElement>("section[data-call-surface='bar']");
/** What the browser says of this device: a finger on a narrow screen, or a mouse on a wide one. */
const device = (phone: boolean) => vi.stubGlobal("matchMedia", (query: string) => ({
  matches: query.includes("coarse") ? phone : query.includes("min-width") ? !phone : false,
  media: query, addEventListener: () => {}, removeEventListener: () => {},
}));

beforeEach(() => {
  localStorage.clear();
  S.needsMe = false;
  S.ofTwo = null;
  for (const key of Object.values(keys)) key.mockClear();
  device(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a minimised call", () => {
  it.each([["on a phone", true], ["on a computer", false]])("%s it is one button, which says what the bar says", async (_where, phone) => {
    device(phone);
    const view = render(tree({ muted: true, recordingEnabled: true }));
    expect(bar()).toBeNull();
    const button = screen.getByRole("button", { name: /On a call: Amina\. Muted\. This call is recorded\. Show the Call Controls/ });
    expect(button).toHaveTextContent("1:05");
    expect(button.querySelector("[data-call-recorded]")).not.toBeNull();
    expect(await axe(view.container)).toHaveNoViolations();
  });

  it("a press opens the bar, and Make Smaller puts it away; the keyboard follows both", async () => {
    render(tree());
    await userEvent.click(small()!);
    expect(small()).toBeNull();
    expect(bar()).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(keys.onMute).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Make Smaller" }));
    expect(bar()).toBeNull();
    expect(small()).toHaveFocus();
  });

  it("on a phone a press anywhere else puts the bar away; on a computer it stays, also next time", async () => {
    device(true);
    const phone = render(tree());
    await userEvent.click(small()!);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Mute" }));
    expect(bar()).not.toBeNull();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Page" }));
    expect(bar()).toBeNull();
    phone.unmount();

    device(false);
    const desk = render(tree());
    await userEvent.click(small()!);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Page" }));
    expect(bar()).not.toBeNull();
    desk.unmount();
    render(tree());
    expect(bar()).not.toBeNull();
  });
});

describe("what a minimised call does not hide", () => {
  it("something that waits for this person: the bar stands there, and cannot be put away", () => {
    S.needsMe = true;
    const view = render(tree());
    expect(bar()).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Make Smaller" })).toBeNull();
    S.needsMe = false;
    view.rerender(tree({ elapsedS: 66 }));
    expect(small()).not.toBeNull();
  });

  it("recording is turned on: the bar opens to say it, takes nobody out of a field, and goes again", () => {
    vi.useFakeTimers();
    const view = render(tree());
    screen.getByRole("button", { name: "Page" }).focus();
    view.rerender(tree({ recordingEnabled: true, recordingStarted: true }));
    expect(bar()).toHaveTextContent(/record/i);
    expect(screen.getByRole("button", { name: "Page" })).toHaveFocus();
    // The words are taken away before the time is up: that is no news either.
    act(() => { vi.advanceTimersByTime(READ_MS - 100); });
    view.rerender(tree({ recordingEnabled: true, recordingStarted: false }));
    act(() => { vi.advanceTimersByTime(100); });
    expect(small()).not.toBeNull();
    view.rerender(tree({ recordingEnabled: true, recordingStarted: false, elapsedS: 80 }));
    expect(small()).not.toBeNull();
  });

  it("the other one of a call of two begins to share: the bar opens to say it, and goes again", () => {
    vi.useFakeTimers();
    const people = [{ user_id: "amina", name: "Amina", state: "JOINED" as const }];
    S.ofTwo = { presenter_id: null, people };
    const view = render(tree());
    S.ofTwo = { presenter_id: "amina", people };
    view.rerender(tree({ shared: <p>Amina is sharing a screen</p> }));
    expect(bar()).toHaveTextContent("Amina is sharing a screen");
    act(() => { vi.advanceTimersByTime(READ_MS); });
    expect(small()).not.toBeNull();
  });

  it("a press in the bar while it only stood there to be read keeps it", () => {
    vi.useFakeTimers();
    const view = render(tree());
    view.rerender(tree({ group: { people: 3, status: "1:06", note: "5 minutes left" } }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "Mute" }));
    act(() => { vi.advanceTimersByTime(READ_MS * 2); });
    expect(bar()).not.toBeNull();
  });
});

describe("dragging it", () => {
  // jsdom knows no pointer events: a mouse's event under their name says the same.
  const pointer = (on: EventTarget, type: string, x: number, y: number) =>
    act(() => { on.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y })); });
  const drag = (to: { x: number; y: number }) => {
    const at = small()!;
    pointer(at, "pointerdown", 10, 10);
    pointer(window, "pointermove", to.x, to.y);
    pointer(window, "pointerup", to.x, to.y);
    fireEvent.click(at);
  };

  it("on a computer it stays where it is dropped, inside the window, and the drop is no press", () => {
    const view = render(tree());
    drag({ x: 210, y: 160 });
    expect(bar()).toBeNull();
    expect(small()!.style.left).toBe("200px");
    expect(small()!.style.top).toBe("150px");
    view.unmount();
    render(tree());
    expect(small()!.style.left).toBe("200px");
    drag({ x: 9_000, y: 9_000 });
    expect(small()!.style.left).toBe(`${window.innerWidth - 56 - 8}px`);
    expect(small()!.style.top).toBe(`${window.innerHeight - 56 - 8}px`);
  });

  it("a hand that shakes a little has pressed it", () => {
    render(tree());
    drag({ x: 12, y: 12 });
    expect(bar()).not.toBeNull();
  });

  it("on a phone it keeps its place, whatever a computer has remembered", () => {
    localStorage.setItem("praxis.call.place", JSON.stringify({ x: 300, y: 20 }));
    device(true);
    render(tree());
    drag({ x: 210, y: 160 });
    expect(small()).toBeNull();
    expect(bar()).not.toBeNull();
    cleanup();
    render(tree());
    expect(small()!.style.left).toBe("");
  });
});

describe("on a phone, over a sheet that comes up from the foot", () => {
  const sheet = (height: number, bottom = "0px") => {
    const el = document.createElement("div");
    el.setAttribute("role", "dialog");
    el.dataset.state = "open";
    el.style.bottom = bottom;
    Object.defineProperty(el, "offsetHeight", { value: height });
    document.body.append(el);
    return el;
  };

  it("it stands above it, and goes back when it is closed", async () => {
    device(true);
    render(tree());
    expect(small()!.style.bottom).toBe("");
    const el = sheet(300);
    await waitFor(() => expect(small()!.style.bottom).toBe("308px"));
    el.dataset.state = "closed";
    await waitFor(() => expect(small()!.style.bottom).toBe(""));
    el.remove();
  });

  it.each([
    ["nearly to the top: in the strip that is left of the page", window.innerHeight - 50, "0px", `${window.innerHeight - 56 - 4}px`],
    ["over the whole screen: it keeps its place", window.innerHeight, "0px", ""],
    ["a dialog in the middle: it keeps its place", 300, "200px", ""],
  ])("%s", async (_what, height, bottom, expected) => {
    device(true);
    const el = sheet(height, bottom);
    render(tree());
    expect(small()!.style.bottom).toBe(expected);
    el.remove();
  });
});
