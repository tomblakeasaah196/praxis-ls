import { afterEach, describe, expect, it } from "vitest";
import { isConversationOnScreen, markConversationOpen } from "./open-conversation";

describe("a notification about the conversation on screen", () => {
  let close: (() => void) | null = null;
  afterEach(() => {
    close?.();
    close = null;
  });

  it("is on screen only for the open conversation's own link", () => {
    close = markConversationOpen("g1");
    expect(isConversationOnScreen("/comms?channel=g1")).toBe(true);
    expect(isConversationOnScreen("/comms?channel=g2")).toBe(false);
    expect(isConversationOnScreen("/workspace/tasks?channel=g1")).toBe(false);
    expect(isConversationOnScreen(null)).toBe(false);
  });

  it("stops once the thread closes, and a later thread's cleanup does not clear an earlier one", () => {
    const first = markConversationOpen("g1");
    close = markConversationOpen("g2");
    first(); // the old thread's cleanup runs after the new one mounted
    expect(isConversationOnScreen("/comms?channel=g2")).toBe(true);
    close();
    close = null;
    expect(isConversationOnScreen("/comms?channel=g2")).toBe(false);
  });

  it("pops up again while the tab is hidden", () => {
    close = markConversationOpen("g1");
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState");
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      expect(isConversationOnScreen("/comms?channel=g1")).toBe(false);
    } finally {
      if (desc) Object.defineProperty(document, "visibilityState", desc);
      delete (document as unknown as Record<string, unknown>).visibilityState;
    }
  });
});
