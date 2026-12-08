/**
 * SMART COMMS OFFERS A WRITE ONLY TO A ROLE THAT HOLDS ITS GRANT.
 *
 * Email Setup's Company Mail tab drew "New Shared Mailbox" for a role that
 * could read the mailboxes and not create one, and the row menu offered Test,
 * Sync Now, Limits and Retire to a role that could not change any of them
 * (access audit, 08/12/2026). Since the owner's decision of 8 Dec 2026, company
 * mail administration is MOD-72 `approve`: `POST /mail/mailboxes/shared` and
 * every row action need it, and Work (view, create, edit) holds none of them.
 * The server's `/mail/me` answer still decides `canCreate`; the shell's grant is
 * asked as well, so neither answer alone draws a write.
 *
 * Chat's quick phrases are the second screen here: adding, changing and
 * deleting your own phrases are `POST/PATCH/DELETE /smartcomm/quick-replies`,
 * all MOD-64T `create`, while reading and inserting them are `view`.
 */
import type * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

vi.mock("@/lib/api-client", async () => apiClientMock());

import { MailboxesTab } from "./setup/mailboxes";
import { QuickPhrases } from "./chat/quick-phrases";

function shell(access: Partial<NavAccess>, ui: React.ReactElement, resolved = true) {
  return (
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-72", "MOD-64S", "MOD-64T"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          ...access,
        },
        ready: true,
        resolved,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      {ui}
    </ShellContext.Provider>
  );
}

const inventory = {
  routes: {
    "/mail/mailboxes": [
      {
        email_connection_id: "box-1",
        email_address: "billing@example.test",
        kind: "SHARED",
        status: "CONNECTED",
        provider: "imap_smtp",
        member_count: 2,
        catalogue_label: "Billing",
      },
    ],
    "/mail/catalogue": [
      {
        catalogue_key: "OPS",
        label_en: "Operations",
        suggested_local_part: "operations",
        configured: false,
        is_enabled: true,
        feeds: [],
      },
    ],
    "/mail/connections": [],
  },
};

const NEW = /new shared mailbox/i;

async function openMailboxes(access: Partial<NavAccess>, resolved = true) {
  renderScreen(shell(access, <MailboxesTab canCreate />, resolved), inventory);
  // The list draws a table and a phone card list; either is the row.
  await screen.findAllByText("billing@example.test");
}

async function rowMenu() {
  await userEvent.click(screen.getAllByRole("button", { name: /mailbox actions/i })[0]);
  return screen.queryAllByRole("menuitem").map((m) => m.textContent?.trim() || "");
}

describe("Email Setup: New Shared Mailbox follows MOD-72 approve", () => {
  it("draws it for a role that may approve", async () => {
    await openMailboxes({ actions: { "MOD-72": ["view", "create", "edit", "approve"] } });
    expect(screen.getAllByText(NEW).length).toBeGreaterThan(0);
    expect(screen.getByText(/not set up yet/i)).toBeInTheDocument();
  });

  it("DOES NOT DRAW IT for a View role, even when the server's answer says create", async () => {
    await openMailboxes({ actions: {} });
    expect(screen.queryByText(NEW)).not.toBeInTheDocument();
    // The catalogue slots open the same form: the same door.
    expect(screen.queryByText(/not set up yet/i)).not.toBeInTheDocument();
  });

  it("is not satisfied by Work (view, create and edit): that is why the tab is closed to it", async () => {
    await openMailboxes({ actions: { "MOD-72": ["view", "create", "edit"] } });
    expect(screen.queryByText(NEW)).not.toBeInTheDocument();
    expect(screen.queryByText(/not set up yet/i)).not.toBeInTheDocument();
  });

  it("is not satisfied by `create` on another Smart Comms switch", async () => {
    await openMailboxes({ actions: { "MOD-64S": ["create"], "MOD-64T": ["create"] } });
    expect(screen.queryByText(NEW)).not.toBeInTheDocument();
  });

  it("draws it for the CEO, who holds everything", async () => {
    await openMailboxes({ isCeo: true, actions: {} });
    expect(screen.getAllByText(NEW).length).toBeGreaterThan(0);
  });

  it("draws it while access is still unknown", async () => {
    await openMailboxes({ actions: {} }, false);
    expect(screen.getAllByText(NEW).length).toBeGreaterThan(0);
  });
});

describe("Email Setup: the mailbox row menu follows MOD-72 approve", () => {
  it("offers the row actions to a role that may approve", async () => {
    await openMailboxes({ actions: { "MOD-72": ["view", "edit", "approve"] } });
    const items = await rowMenu();
    expect(items).toEqual(expect.arrayContaining(["People", "Test", "Sync Now", "Limits", "Retire"]));
  });

  it("offers a View role only who has access, and no write", async () => {
    await openMailboxes({ actions: {} });
    const items = await rowMenu();
    expect(items).toEqual(["People"]);
  });

  it("offers Work no write either: edit alone is not company administration", async () => {
    await openMailboxes({ actions: { "MOD-72": ["view", "create", "edit"] } });
    const items = await rowMenu();
    expect(items).toEqual(["People"]);
  });
});

describe("Chat: quick phrases follow MOD-64T create", () => {
  const phrases = {
    routes: {
      "/smartcomm/quick-replies": [
        { quick_reply_id: "q1", label: "Arrived", body: "The vessel has arrived." },
      ],
    },
  };

  it("lets a role that may create add, edit and delete its phrases", async () => {
    renderScreen(
      shell({ actions: { "MOD-64T": ["create"] } }, <QuickPhrases onInsert={() => {}} />),
      phrases,
    );
    await screen.findByText("Arrived");
    expect(screen.getByRole("button", { name: "Add phrase" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("lets a View role insert a phrase and offers no write", async () => {
    renderScreen(shell({ actions: {} }, <QuickPhrases onInsert={() => {}} />), phrases);
    await screen.findByText("Arrived");
    expect(screen.queryByRole("button", { name: "Add phrase" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  });
});
