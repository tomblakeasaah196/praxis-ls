/**
 * Control > Portal Access (Control audit of 15/12/2026).
 *
 *   D8   whoever may edit Portal Access (MOD-67 edit, the Super Admin) adds,
 *        resends and removes client logins here, not only the client-portal
 *        team (MOD-29);
 *   P-02 the page carries the Hub › Control trail like its eight neighbours;
 *   P-03 a login's client is named from the grant itself, so a client past
 *        the first 50 is not read as "Client".
 */
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { rowOffers } from "@/test/register-row";
import { PortalAccessPage } from "./portal-access";

const GRANTS = [
  {
    portal_access_id: "pa-1",
    portal: "CLIENT",
    subject_email: "ines@client.test",
    client_id: "c-51",
    client_name: "Fifty-First Freight",
    is_active: true,
  },
  { portal_access_id: "pa-2", portal: "AUDITOR", subject_email: "paul@firm.test", client_id: null, expires_at: "2099-01-31T23:59:59.999Z", is_active: true },
];

function open(actions: Record<string, string[]>, clientPortal = true) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-67"], groups: [], byGroup: {}, isCeo: false, version: "v", actions } as NavAccess,
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <PortalAccessPage />
    </ShellContext.Provider>,
    {
      path: "/control/portal-access",
      routes: {
        "/portal/users/invite-options": { subject: "Your access to Acme Freight", from: { mailboxes: [], company: "portal@forwarder.test", selected: null }, conversation: null },
        "/portals/access/portals": { client: clientPortal, auditor: true },
        "/portals/access": GRANTS,
        "/portal/users": [],
        "/portal/users/invite": { emailed: true },
        "/portals/access/pa-2/auditor": {},
        "/portal/clients/c-51/people": {
          members: [{
            portal_access_id: "pa-1", email: "ines@client.test", client_id: "c-51", access_scope: "ALL", is_client_admin: true, invited_by_email: null,
            created_at: "2026-12-01T09:00:00Z", expires_at: null, full_name: null, last_login_at: null, sign_in: "NOT_INVITED", invited_at: null, invite_expires_at: null,
          }],
          defaults: { access_scope: "ALL", first_is_admin: true },
        },
      },
    },
  );
}

/** What the three dots of one login hold; opens them. */
async function menuOf(email: string) {
  await userEvent.click(within(await screen.findByRole("table")).getByRole("button", { name: `Actions for ${email}` }));
  return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
}
const has = (name: string) => screen.queryAllByRole("button", { name }).length > 0;

describe("Portal Access", () => {
  it("names a login's client from the grant (P-03)", async () => {
    open({ "MOD-67": ["view"] });
    expect((await screen.findAllByText("Fifty-First Freight")).length).toBeGreaterThan(0);
  });

  it("lets whoever may edit Portal Access manage client logins (D8)", async () => {
    open({ "MOD-67": ["view", "edit"] });
    await screen.findAllByText("Fifty-First Freight");
    expect(has("Add Client Login")).toBe(true);
    // One button on a row: the dots.
    expect((await rowOffers("ines@client.test")).buttons).toEqual(["Actions for ines@client.test"]);
    expect(await menuOf("ines@client.test")).toEqual(["Resend Invitation", "Remove Access"]);
  });

  it("opens the login from its row, for whoever may change it", async () => {
    const user = userEvent.setup();
    open({ "MOD-67": ["view", "edit"] });
    await user.click((await rowOffers("paul@firm.test")).open);
    expect(within(await screen.findByRole("dialog")).getByRole("textbox", { name: /Email/ })).toHaveValue("paul@firm.test");
  });

  it("filters by portal and finds a login by its client", async () => {
    const user = userEvent.setup();
    open({ "MOD-67": ["view"] });
    await rowOffers("paul@firm.test");
    await user.click(screen.getByRole("button", { name: "Auditors: 1" }));
    expect(screen.queryByText("Fifty-First Freight")).toBeNull();
    await user.click(screen.getByRole("button", { name: "All Logins: 2" }));
    await user.type(screen.getByRole("searchbox", { name: "Search logins" }), "freight");
    await waitFor(() => expect(screen.queryAllByText("paul@firm.test")).toEqual([]));
    expect(screen.getAllByText("ines@client.test").length).toBeGreaterThan(0);
  });

  it("still offers nothing to a reader", async () => {
    open({ "MOD-67": ["view"] });
    await screen.findAllByText("Fifty-First Freight");
    expect(has("Add Client Login")).toBe(false);
    expect((await rowOffers("ines@client.test")).open).toBeUndefined();
    expect(has("Actions for ines@client.test")).toBe(false);
  });

  it("carries the Hub › Control trail (P-02)", async () => {
    open({ "MOD-67": ["view"] });
    await screen.findAllByText("Fifty-First Freight");
    expect(screen.getAllByRole("link", { name: /Control/ }).length).toBeGreaterThan(0);
  });

  // POR-04: Resend said "add their name" and nothing here could add it.
  it("asks for a missing name in the window that sends the invitation, for a client and for an auditor", async () => {
    const user = userEvent.setup();
    open({ "MOD-67": ["view", "edit"] });
    await screen.findAllByText("Fifty-First Freight");
    await menuOf("ines@client.test");
    await user.click(screen.getByRole("menuitem", { name: "Resend Invitation" }));
    const client = within(await screen.findByRole("dialog"));
    expect(client.getByText("Enter their name.")).toBeInTheDocument();
    expect(client.getByRole("textbox", { name: /Email/ })).toHaveValue("ines@client.test");
    expect(client.getByRole("button", { name: "Save and Send Invitation" })).toBeDisabled();
    await user.click(client.getByRole("button", { name: "Cancel" }));

    expect(await menuOf("paul@firm.test")).toEqual(["Resend Invitation", "Read Conversations", "Remove Access"]);
    await user.click(screen.getByRole("menuitem", { name: "Resend Invitation" }));
    const auditor = within(await screen.findByRole("dialog"));
    expect(auditor.getByRole("textbox", { name: /Email/ })).toHaveValue("paul@firm.test");
    await user.type(auditor.getByRole("textbox", { name: /Name/ }), "Paul Audit");
    await user.click(auditor.getByRole("button", { name: "Save and Send Invitation" }));
    expect(await screen.findByText("Invitation sent to paul@firm.test.")).toBeInTheDocument();
  });

  // P-04: the client portal is off on a new company, and the client routes refuse.
  it("offers no client login when the client portal is off, and says why (P-04)", async () => {
    open({ "MOD-67": ["view", "edit"] }, false);
    expect(await screen.findByText("The client portal is off.")).toBeInTheDocument();
    expect(has("Add Client Login")).toBe(false);
    expect(has("Add Auditor")).toBe(true);
  });
});
