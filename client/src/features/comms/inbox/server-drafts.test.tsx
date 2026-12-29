/**
 * Drafts written in Outlook, in the Drafts folder and in Trash (MAI-33).
 *
 *   1. ONE ROW, and it says where the draft was written. Never "sent".
 *   2. IT CAN BE CONTINUED, and the composer gets its pictures with it.
 *   3. A COLLEAGUE WHO HAS IT IS SAID FIRST, by name, before it opens.
 *   4. SOMEBODY WHO MAY ONLY READ THE MAILBOX SEES IT and is offered nothing.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { DraftList } from "./pending";
import { OldDrafts } from "./server-drafts";
import { renderScreen, apiError } from "@/test/screen-harness";
import type { ContinuedDraft, Draft, ServerDraft } from "@/lib/mail-api";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});

const outside = (over: Partial<ServerDraft> = {}): ServerDraft => ({
  email_server_draft_id: "s1", email_connection_id: "c1", mailbox_address: "sales@example.org",
  subject: "RE: Container at the port", to_address: ["client@example.com"], cc_address: [],
  body_preview: "It leaves on Monday.", attachment_names: ["Packing list.pdf"], written_in: "Outlook",
  saved_at: new Date().toISOString(), status: "LIVE", sent_at: null, sent_by_name: null, continued_by: [],
  versions: 3, may_send: true, ...over,
});

const opened: ContinuedDraft = {
  draft: {
    email_draft_id: "d9", user_id: "u1", kind: "NEW", to_address: ["client@example.com"], cc_address: [], bcc_address: [],
    subject: "RE: Container at the port", body_html: "<p>It leaves on Monday.</p>",
  } as Draft,
  pictures: { "logo@x": "data:image/png;base64,AAAA" }, files_missing: 0, missing_names: [],
};

describe("a draft written in Outlook", () => {
  it("is one row in Drafts that says where it was written, and is never called sent", async () => {
    const { container } = renderScreen(<DraftList onOpen={vi.fn()} connectionId="c1" />, {
      routes: { "/mail/drafts": [], "/mail/server-drafts": [outside()] },
    });
    expect(await screen.findByText("RE: Container at the port")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("Written in Outlook")).toBeInTheDocument();
    expect(screen.getByText("1 file")).toBeInTheDocument();
    expect(screen.getByText("1 draft")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/sent/i);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("opens in the composer with its pictures", async () => {
    const onOpen = vi.fn();
    renderScreen(<DraftList onOpen={onOpen} connectionId="c1" />, {
      routes: { "/mail/drafts": [], "/mail/server-drafts": [outside()], "/mail/server-drafts/s1/continue": opened },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ email_draft_id: "d9" }), opened);
  });

  it("names the colleague who already has it, and opens nothing until told to", async () => {
    const onOpen = vi.fn();
    renderScreen(<DraftList onOpen={onOpen} connectionId="c1" />, {
      routes: {
        "/mail/drafts": [], "/mail/server-drafts": [outside({ continued_by: ["Ann"] })],
        "/mail/server-drafts/s1/continue": apiError(409, "Ann already opened this draft in Praxis to finish it.", "SERVER_DRAFT_TAKEN"),
      },
    });
    expect(await screen.findByText("Opened by Ann")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Ann already opened this draft/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Leave It" }));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("says so when it has gone from the mailbox since", async () => {
    renderScreen(<DraftList onOpen={vi.fn()} connectionId="c1" />, {
      routes: {
        "/mail/drafts": [], "/mail/server-drafts": [outside()],
        "/mail/server-drafts/s1/continue": apiError(409, "This draft is no longer in the mailbox. It was sent, changed or deleted in the program it was written in.", "SERVER_DRAFT_GONE"),
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("status")).toHaveTextContent("no longer in the mailbox");
  });

  it("is only read by somebody who may not write from the mailbox", async () => {
    renderScreen(<DraftList onOpen={vi.fn()} connectionId="c1" />, {
      routes: { "/mail/drafts": [], "/mail/server-drafts": [outside({ may_send: false, written_in: null })] },
    });
    expect(await screen.findByText("Written outside Praxis")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("Old Drafts in Trash", () => {
  it("is shut until asked for, then lists what was thrown away", async () => {
    const { container } = renderScreen(<OldDrafts connectionId="c1" onOpen={vi.fn()} />, {
      routes: { "/mail/server-drafts": [outside({ status: "TRASHED", sent_at: "2026-12-20T10:00:00Z", sent_by_name: "Ann" })] },
    });
    const toggle = await screen.findByRole("button", { name: /Old Drafts/, expanded: false });
    expect(screen.queryByText("RE: Container at the port")).toBeNull();
    await userEvent.click(toggle);
    expect(screen.getByText("RE: Container at the port")).toBeInTheDocument();
    expect(screen.getByText("Already sent by Ann")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("is not drawn when there are none", async () => {
    const { container } = renderScreen(<OldDrafts connectionId="c1" onOpen={vi.fn()} />, { routes: { "/mail/server-drafts": [] } });
    await vi.waitFor(() => expect(container.querySelector("section")).toBeNull());
  });
});
