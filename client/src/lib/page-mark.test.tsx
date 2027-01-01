/** What a component says on `<html>` while it is on the page (`page-mark.ts`). */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { usePageMark } from "./page-mark";

const root = document.documentElement;
function Screen() {
  usePageMark("data-call-screen");
  return null;
}
afterEach(cleanup);

describe("a mark on the page", () => {
  it("is there while the screen is, and gone with it", () => {
    const { unmount } = render(<Screen />);
    expect(root.hasAttribute("data-call-screen")).toBe(true);
    unmount();
    expect(root.hasAttribute("data-call-screen")).toBe(false);
  });

  it("stays while a second one still holds it: one call screen takes the place of another", () => {
    const first = render(<Screen />);
    const second = render(<Screen />);
    first.unmount();
    expect(root.hasAttribute("data-call-screen")).toBe(true);
    second.unmount();
    expect(root.hasAttribute("data-call-screen")).toBe(false);
  });
});
