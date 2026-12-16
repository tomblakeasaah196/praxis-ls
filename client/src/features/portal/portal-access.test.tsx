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
import { screen } from "@testing-library/react";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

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
        "/portals/access/portals": { client: clientPortal, auditor: true },
        "/portals/access": GRANTS,
        "/portal/users": [],
      },
    },
  );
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
    expect(has("Resend Invitation")).toBe(true);
    expect(has("Actions for ines@client.test")).toBe(true);
  });

  it("still offers nothing to a reader", async () => {
    open({ "MOD-67": ["view"] });
    await screen.findAllByText("Fifty-First Freight");
    expect(has("Add Client Login")).toBe(false);
    expect(has("Resend Invitation")).toBe(false);
    expect(has("Actions for ines@client.test")).toBe(false);
  });

  it("carries the Hub › Control trail (P-02)", async () => {
    open({ "MOD-67": ["view"] });
    await screen.findAllByText("Fifty-First Freight");
    expect(screen.getAllByRole("link", { name: /Control/ }).length).toBeGreaterThan(0);
  });

  // P-04: the client portal is off on a new company, and the client routes refuse.
  it("offers no client login when the client portal is off, and says why (P-04)", async () => {
    open({ "MOD-67": ["view", "edit"] }, false);
    expect(await screen.findByText("The client portal is off.")).toBeInTheDocument();
    expect(has("Add Client Login")).toBe(false);
    expect(has("Add Auditor")).toBe(true);
  });
});
