import { afterEach, describe, expect, it, vi } from "vitest";
import { scrollWithinParent } from "./scroll-parent";

/** A box of `height`, holding `content`, its top edge at `top` on the screen. */
function box(parent: HTMLElement, { overflow, height, content, top }: { overflow: string; height: number; content: number; top: number }) {
  const el = document.createElement("div");
  el.style.overflowY = overflow;
  Object.defineProperty(el, "clientHeight", { value: height });
  Object.defineProperty(el, "scrollHeight", { value: content });
  el.getBoundingClientRect = () => ({ top }) as DOMRect;
  el.scrollTo = vi.fn() as unknown as typeof el.scrollTo;
  parent.appendChild(el);
  return el;
}

afterEach(() => { document.body.innerHTML = ""; });

describe("scrollWithinParent", () => {
  it("moves the pane that scrolls, and neither the clipped area around it nor the page", () => {
    const page = box(document.body, { overflow: "auto", height: 700, content: 900, top: 0 });
    const area = box(page, { overflow: "hidden", height: 420, content: 540, top: 286 });
    const pane = box(area, { overflow: "auto", height: 300, content: 2000, top: 400 });
    pane.scrollTop = 500;
    const reply = box(pane, { overflow: "visible", height: 200, content: 200, top: -88 });
    scrollWithinParent(reply, { gap: 12, behavior: "smooth" });
    // 500 already scrolled, and the reply is 488 above the top of the pane.
    expect(pane.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
    expect(area.scrollTo).not.toHaveBeenCalled();
    expect(page.scrollTo).not.toHaveBeenCalled();
  });

  it("moves the page on a phone, where the pane has nothing to scroll", () => {
    const page = box(document.body, { overflow: "auto", height: 700, content: 3000, top: 60 });
    page.scrollTop = 1000;
    const pane = box(page, { overflow: "auto", height: 2400, content: 2400, top: -700 });
    const reply = box(pane, { overflow: "visible", height: 200, content: 200, top: -600 });
    scrollWithinParent(reply, { gap: 12 });
    expect(page.scrollTo).toHaveBeenCalledWith({ top: 328, behavior: "auto" });
    expect(pane.scrollTo).not.toHaveBeenCalled();
  });

  it("does nothing where nothing scrolls", () => {
    const pane = box(document.body, { overflow: "auto", height: 300, content: 200, top: 0 });
    const reply = box(pane, { overflow: "visible", height: 100, content: 100, top: 20 });
    scrollWithinParent(reply);
    expect(pane.scrollTo).not.toHaveBeenCalled();
  });
});
