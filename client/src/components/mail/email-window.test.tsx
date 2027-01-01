/**
 * The top of every email window (MAI-40): what it refuses before anything is sent.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { EmailChoice } from "@shared";
import { EmailWindowFields } from "./email-window";
import { useEmailWindow, type EmailOpening } from "./use-email-window";

vi.mock("@/lib/api-client", async (original) => ({ ...(await original<object>()), tenant: vi.fn().mockResolvedValue([]) }));

const BOX = "00000000-0000-4000-8000-0000000000b1";
const opening: EmailOpening = { from: { mailboxes: [], company: "documents@company.test", selected: null }, conversation: null, subject: "Documents we need from you" };

function Window({ sent, from = opening }: { sent: (choice: EmailChoice) => void; from?: EmailOpening }) {
  const email = useEmailWindow({ opening: from, to: "ama@home.test" });
  return (
    <div role="dialog">
      <EmailWindowFields email={email} refs="employee:e1" />
      <button
        type="button"
        onClick={() => {
          const choice = email.choice();
          if (choice) sent(choice);
        }}
      >
        Send
      </button>
    </div>
  );
}

describe("the subject of an email window", () => {
  it("cannot be left empty, and is said under its field", () => {
    const sent = vi.fn();
    render(<Window sent={sent} />);
    const subject = screen.getByLabelText(/^Subject/);
    fireEvent.change(subject, { target: { value: "  " } });
    fireEvent.click(screen.getByText("Send"));
    expect(screen.getByText("Write a subject.")).toBeInTheDocument();
    expect(sent).not.toHaveBeenCalled();

    fireEvent.change(subject, { target: { value: "Two papers" } });
    fireEvent.click(screen.getByText("Send"));
    expect(screen.queryByText("Write a subject.")).toBeNull();
    expect(sent).toHaveBeenCalledWith({ subject: "Two papers" });
  });

  it("is the server's own when nobody touched it", () => {
    const sent = vi.fn();
    render(<Window sent={sent} />);
    fireEvent.click(screen.getByText("Send"));
    expect(sent).toHaveBeenCalledWith({});
  });
});

/** On a phone the button is a screen or two under the field: the words were there, and nobody saw them (MAI-42). */
describe("a window that refuses to send", () => {
  const scrolled = vi.fn();
  Element.prototype.scrollIntoView = function (this: Element) { scrolled(this); };
  beforeEach(() => scrolled.mockClear());
  const withBox: EmailOpening = { ...opening, from: { mailboxes: [{ id: BOX, address: "ops@company.test", is_default: true }], company: null, selected: BOX } };

  it("shows the conversation that is missing, puts the caret there and says it there, at every press", async () => {
    render(<Window sent={vi.fn()} from={withBox} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Attach to an Existing Conversation" }));
    expect(scrolled).not.toHaveBeenCalled();
    for (const press of [1, 2]) {
      screen.getByText("Send").focus();
      fireEvent.click(screen.getByText("Send"));
      expect(scrolled).toHaveBeenCalledTimes(press);
      const field = scrolled.mock.lastCall?.[0] as HTMLElement;
      expect(field).toHaveTextContent("Choose a conversation, or untick the box to send a new email.");
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Conversation" }));
      expect(field).toContainElement(document.activeElement as HTMLElement);
    }
  });

  it("does the same for a subject that was emptied, and nothing when it is sent", () => {
    render(<Window sent={vi.fn()} />);
    const subject = screen.getByLabelText(/^Subject/);
    fireEvent.change(subject, { target: { value: "" } });
    fireEvent.click(screen.getByText("Send"));
    expect(document.activeElement).toBe(subject);
    expect(scrolled).toHaveBeenCalledTimes(1);
    fireEvent.change(subject, { target: { value: "Two papers" } });
    fireEvent.click(screen.getByText("Send"));
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it("is every window with these fields: none shows them without what it refuses", () => {
    const sources = import.meta.glob("/src/**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const windows = Object.entries(sources).filter(([file, text]) => !/\.test\.tsx$/.test(file) && /<SenderFields\s/.test(text));
    expect(windows.length).toBeGreaterThanOrEqual(7);
    for (const [file, text] of windows) {
      for (const [, props] of text.matchAll(/<SenderFields\s([^]*?)\/>/g)) expect([file, /\berrors=\{/.test(props)]).toEqual([file, true]);
    }
  });
});
