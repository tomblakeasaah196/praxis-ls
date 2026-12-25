/**
 * A reader with Mail at View and nothing else (Smart Comms audit M3, M12, M5).
 *
 * The server is the boundary; these pin that the screen offers such a reader
 * only what the server will do for them. Every grant is refused here: `useCan`
 * answers no to everything, as it does for a role holding MOD-72 at View.
 */
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { optionsOf } from "@/test/choose";
import { renderScreen } from "@/test/screen-harness";
import type { Thread, ThreadDetail } from "@/lib/mail-api";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});

const { granted } = vi.hoisted(() => ({ granted: new Set<string>() }));
vi.mock("@/lib/route-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/route-access")>();
  return {
    ...actual,
    useCan: (moduleKey: string) => (action: string, other?: string) =>
      granted.has(`${other || moduleKey}:${action}`),
    useCanOpenRoute: () => () => false,
  };
});

import { ThreadList } from "./thread-list";
import { ThreadView } from "./thread-view";
import { ConvertDialog } from "./work/convert";

const thread: Thread = {
  email_thread_id: "t1",
  email_connection_id: "c1",
  thread_key: "<r>",
  subject: "Demurrage",
  participants: ["client@maersk.cm"],
  message_count: 1,
  has_attachment: false,
  stream: "HUMAN",
  is_vip: false,
  entity_ref: null,
  last_message_at: new Date().toISOString(),
  mailbox_address: "billing@co.cm",
  unread_count: 1,
  is_starred: false,
  preview: "Please confirm.",
  last_from: "client@maersk.cm",
};

const detail: ThreadDetail = {
  ...thread,
  messages: [
    {
      email_message_id: "m1",
      email_thread_id: "t1",
      email_connection_id: "c1",
      direction: "IN",
      folder: "INBOX",
      from_address: "client@maersk.cm",
      to_address: ["billing@co.cm"],
      cc_address: [],
      subject: "Demurrage",
      body_text: "Please confirm the charges.",
      body_preview: "Please confirm the charges.",
      has_attachment: false,
      received_at: new Date("2026-08-01").toISOString(),
      is_read: false,
      is_starred: false,
    },
  ],
} as ThreadDetail;

describe("a reader with Mail at View", () => {
  it("is not handed checkboxes with nothing to do (M12)", () => {
    granted.clear();
    render(
      <ThreadList
        threads={[thread]}
        loading={false}
        selected={new Set()}
        onSelectedChange={vi.fn()}
        onOpen={vi.fn()}
        onStar={vi.fn()}
        onBulk={vi.fn()}
        folder="INBOX"
        bulkBusy={false}
        bulkFailures={[]}
        onLoadMore={vi.fn()}
        hasMore={false}
        emptyHint=""
      />,
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("Demurrage")).toBeInTheDocument();
  });

  it("may mark a conversation read or unread: it is their own state (M3)", async () => {
    granted.clear();
    const onToggleRead = vi.fn();
    renderScreen(
      <ThreadView
        thread={detail}
        loading={false}
        busy={false}
        onMove={vi.fn()}
        onStream={vi.fn()}
        onToggleRead={onToggleRead}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Mark Read" }));
    expect(onToggleRead).toHaveBeenCalledWith(true);
    // …and nothing that writes is offered beside it.
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
  });
});

describe("Make a Certified Copy is Export on Mail's (15785)", () => {
  const offered = async (grants: string[]) => {
    granted.clear();
    grants.forEach((g) => granted.add(g));
    const { unmount } = renderScreen(
      <ThreadView thread={detail} loading={false} busy={false} onMove={vi.fn()} onStream={vi.fn()} onToggleRead={vi.fn()} />,
    );
    const open = screen.queryByRole("button", { name: "Conversation actions" });
    if (open) await userEvent.click(open);
    const found = screen.queryByRole("menuitem", { name: "Make a Certified Copy" }) !== null;
    unmount();
    return found;
  };

  it("offers it to a role that may export, and not to one that may only edit", async () => {
    expect(await offered(["MOD-72:edit"])).toBe(false);
    expect(await offered(["MOD-72:export"])).toBe(true);
  });
});

describe("Turn Into a Record lists only what the person may create (M5)", () => {
  const routes = {
    "/mail/threads/t1/convert": {
      target: "lead", target_module: "MOD-20", target_route: "/sales/leads/new",
      prefill: {}, duplicates: [], primary_action: "CREATE_NEW", hint: null,
    },
  };

  it("offers a support ticket to anyone, and nothing they cannot create", async () => {
    granted.clear();
    renderScreen(<ConvertDialog threadId="t1" onClose={vi.fn()} onConverted={vi.fn()} />, { routes });
    expect(optionsOf(await screen.findByRole("combobox"))).toEqual(["A Support Ticket"]);
  });

  it("calls a purchase request a Purchase Request, under Procurement's grant", async () => {
    granted.clear();
    granted.add("MOD-62:create");
    granted.add("MOD-20:create");
    renderScreen(<ConvertDialog threadId="t1" onClose={vi.fn()} onConverted={vi.fn()} />, { routes });
    expect(optionsOf(await screen.findByRole("combobox"))).toEqual(["A New Lead", "A Quote Request", "A Support Ticket", "A Purchase Request"]);
    // The module's name, never its key, and no printed line about it.
    expect(screen.queryByText(/MOD-\d/)).toBeNull();
  });
});

// Keeps React in scope for the JSX transform in this file's older config.
void React;
