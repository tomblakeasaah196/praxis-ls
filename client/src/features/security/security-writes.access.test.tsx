/**
 * SECURITY: WHAT MAY BE DONE TO A LOGIN FOLLOWS MOD-67 `edit`.
 *
 * One real page, end to end: a person under Users. Edit is a button of it; Send
 * Invitation, Set Password and Reset Authenticator are behind its three dots
 * (they were the row's until 31/12/2026, and nobody may do more or less since).
 * Invite, Password, Reset MFA and Edit post
 * to `/users/:id/invite`, `/users/:id/password`, `/users/:id/2fa/reset` and
 * `PATCH /users/:id`, each guarded by `requirePermission("MOD-67", "edit")`
 * (app_user.routes.js). Opening the list needs `view`. Until 08/12/2026 all
 * four were drawn for a role that could only read. The row opens the person to
 * read, for everyone, and carries no button for anyone.
 */
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

// Hoisted above every import below, which is why the screen is imported after.
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { UsersPage } from "./users";
import { rowOffers } from "@/test/register-row";

const USER = {
  user_id: "u-1",
  full_name: "Awa Ndiaye",
  email: "awa@example.test",
  status: "ACTIVE",
  is_2fa_enabled: true,
  last_login_at: "2026-12-01T10:00:00Z",
};

const routesOf = (is_ceo: boolean) => ({
  "/users": [{ ...USER, is_ceo }],
  "/users/u-1": { ...USER, role_ids: [] },
  "/users/u-1/access": { user: USER, is_ceo, roles: [], personal_role_id: null, modules: [], capabilities: [], scopes: [] },
  "/roles": [],
});

function open(access: Partial<NavAccess>, { resolved = true, person = true, isCeoAccount = false } = {}) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-67"],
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
      <UsersPage />
    </ShellContext.Provider>,
    { path: `/control/users${person ? "?user=u-1" : ""}`, routes: routesOf(isCeoAccount) },
  );
}

/** The person, their login read: it says how they stand, and the actions follow it. */
const page = async () => {
  await screen.findByRole("heading", { level: 1, name: "Awa Ndiaye" });
  await screen.findByText("2FA On");
};
const has = (name: string) => screen.queryAllByRole("button", { name }).length > 0;
const WRITES = ["Edit", "User Actions: Awa Ndiaye"];

describe("Users: writes on a person follow MOD-67 edit", () => {
  it("DRAWS NONE of them for a role that can only read the list", async () => {
    open({ actions: {} });
    await page();
    for (const w of WRITES) expect(has(w), w).toBe(false);
  });

  it("opens the person from the row for everyone, and puts no button on it", async () => {
    for (const actions of [{}, { "MOD-67": ["edit", "delete"] }] as Record<string, string[]>[]) {
      const { unmount } = open({ actions }, { person: false });
      const row = await rowOffers("Awa Ndiaye");
      expect(row.buttons).toEqual([]);
      expect(row.open).toBeInTheDocument();
      expect(has("New User")).toBe(false);
      unmount();
    }
  });

  it("draws them all for a role holding edit", async () => {
    open({ actions: { "MOD-67": ["edit"] } });
    await page();
    for (const w of WRITES) expect(has(w), w).toBe(true);
  });

  it("is not satisfied by another action on the same module", async () => {
    // `approve` sets a person's extra grants; it does not edit them.
    open({ actions: { "MOD-67": ["approve", "create"] } });
    await page();
    for (const w of WRITES) expect(has(w), w).toBe(false);
  });

  it("draws them for the CEO", async () => {
    open({ isCeo: true, actions: {} });
    await page();
    for (const w of WRITES) expect(has(w), w).toBe(true);
  });

  it("draws them while access is still unknown", async () => {
    open({ actions: {} }, { resolved: false });
    await page();
    for (const w of WRITES) expect(has(w), w).toBe(true);
  });
});

describe("Users: what only a CEO may do to a CEO (D1, Control audit 15/12/2026)", () => {
  it("offers a non-CEO no Edit and no actions on a CEO's page", async () => {
    open({ actions: { "MOD-67": ["edit", "delete"] } }, { isCeoAccount: true });
    await page();
    for (const w of WRITES) expect(has(w), w).toBe(false);
  });

  it("offers them to a CEO", async () => {
    open({ isCeo: true, actions: {} }, { isCeoAccount: true });
    await page();
    for (const w of WRITES) expect(has(w), w).toBe(true);
  });
});

describe("Users: Remove follows MOD-67 delete", () => {
  it("is in the menu for a role that may delete, and not for one that may only edit", async () => {
    const u = userEvent.setup({ delay: null });
    for (const [held, offered] of [[["edit"], false], [["edit", "delete"], true]] as const) {
      const { unmount } = open({ actions: { "MOD-67": [...held] } });
      await page();
      await u.click(screen.getByRole("button", { name: "User Actions: Awa Ndiaye" }));
      await screen.findByRole("menuitem", { name: "Set Password" });
      expect(screen.queryByRole("menuitem", { name: "Remove User" }) !== null).toBe(offered);
      unmount();
    }
  });
});
