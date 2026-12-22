/**
 * A page translator must not crash the chat (SmartLS, Edge, 16 Dec 2026).
 *
 * Edge and Chrome translate a page by swapping each text node for `<font>`
 * elements of their own. React still holds the old text nodes, and when it
 * next removes one (the members arrive and a name becomes an @ chip) it
 * called `removeChild` on a node that was gone: NotFoundError, and the whole
 * Smart Comms screen came down. These tests do to the DOM what a translator
 * does, then make React redraw the message, and prove the screen survives.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import * as React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describeTranslated, translatePage } from "@/test/page-translator";
import { MessageText } from "./message-text";
import { MessageGuard } from "./message-guard";
import { MentionProvider, type MentionPerson } from "./mentions";

const mockReport = vi.fn();
vi.mock("@/lib/error-reporting", () => ({
  reportClientError: (...a: unknown[]) => mockReport(...a),
}));
vi.mock("@/lib/route-access", () => ({
  useCanOpenRoute: () => () => true,
  useCan: () => () => true,
}));

const people: MentionPerson[] = [{ user_id: "u-tim", name: "Timothee Massomba" }];

// The message that crashed was a list inside a list, so the test uses one.
const BODY = "- Shipments\n  - @Timothee Massomba please check the BL, see https://maersk.com\n  - then close it";

/** The page as the browser leaves it, in words of another language. */
const translate = (root: HTMLElement) => translatePage(root, (text) => `[fr] ${text}`);

function Thread({ members, body = BODY }: { members: MentionPerson[]; body?: string }) {
  return (
    <MemoryRouter>
      <MentionProvider value={{ people: members, meId: "u-joel" }}>
        <MessageText body={body} />
      </MentionProvider>
    </MemoryRouter>
  );
}

afterEach(() => {
  mockReport.mockReset();
});

describeTranslated("chat message text under a page translator", () => {
  it("keeps every run of words in an element, never a bare text node beside others", () => {
    const { container } = render(<Thread members={people} />);
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const parent = (walker.currentNode as Text).parentElement as HTMLElement;
      // A text node is only ever the sole child of its element, which React
      // updates by setting its text and removes by removing the element.
      expect(parent.childNodes).toHaveLength(1);
    }
  });

  it("survives the members arriving after the words were translated", () => {
    const { container, rerender } = render(<Thread members={[]} />);
    expect(translate(container)).toBeGreaterThan(0);

    // The members load: the name becomes a chip, and React swaps the pieces.
    expect(() => rerender(<Thread members={people} />)).not.toThrow();
    expect(screen.getByText("@Timothee Massomba")).toHaveAttribute("data-mention", "u-tim");
    expect(screen.getByRole("link", { name: "https://maersk.com" })).toBeInTheDocument();
  });

  it("survives an edit to a translated message", () => {
    const { container, rerender } = render(<Thread members={people} />);
    translate(container);
    expect(() =>
      rerender(<Thread members={people} body={"- Shipments\n  - @Timothee Massomba done, thanks"} />),
    ).not.toThrow();
    // The chip keeps whatever the translator wrote in it; it is still the chip.
    expect(container.querySelector('[data-mention="u-tim"]')).not.toBeNull();
    expect(container.textContent).toContain("done, thanks");
  });
});

describe("one message that cannot be drawn", () => {
  function Broken(): React.ReactElement {
    throw new DOMException("Failed to execute 'removeChild' on 'Node'", "NotFoundError");
  }

  it("becomes a short note, and the messages around it stay on screen", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <div>
        <MessageGuard resetKey="m1:">
          <p>First message</p>
        </MessageGuard>
        <MessageGuard resetKey="m2:">
          <Broken />
        </MessageGuard>
        <MessageGuard resetKey="m3:">
          <p>Third message</p>
        </MessageGuard>
      </div>,
    );
    expect(screen.getByText("First message")).toBeInTheDocument();
    expect(screen.getByText("Third message")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't show this message");
    // An open fault, not a fatal one: the screen stayed up.
    expect(mockReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "render", fatal: false }));
  });
});
