/**
 * The top of every email window (MAI-40): what it refuses before anything is sent.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { EmailChoice } from "@shared";
import { EmailWindowFields } from "./email-window";
import { useEmailWindow, type EmailOpening } from "./use-email-window";

vi.mock("@/lib/api-client", async (original) => ({ ...(await original<object>()), tenant: vi.fn().mockResolvedValue([]) }));

const opening: EmailOpening = { from: { mailboxes: [], company: "documents@company.test", selected: null }, conversation: null, subject: "Documents we need from you" };

function Window({ sent }: { sent: (choice: EmailChoice) => void }) {
  const email = useEmailWindow({ opening, to: "ama@home.test" });
  return (
    <>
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
    </>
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
