/**
 * CONTROL › ROLES: the rule of every list (owner, 31/12/2026). The row opens
 * the role and carries no button; Delete is on the role's page, for the same
 * people and the same roles as when it was on the row.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { rowOffers } from "@/test/register-row";

const posts: { path: string; method: string }[] = [];
vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string }) => {
      if (init?.method) posts.push({ path, method: init.method });
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
// The Control Tower band has its own tests; here it is only below the fold.
vi.mock("./role-kpi-panel", () => ({ RoleKpiPanel: () => null }));
let held: string[] = [];
vi.mock("@/lib/route-access", async (orig) => ({
  ...(await orig<typeof import("@/lib/route-access")>()),
  useCan: () => (action: string) => held.includes(action),
}));

import { RolesPage } from "./roles";

const ROLES = [
  { role_id: "r-ops", code: "OPERATIONS", name: "Operations", description: "Files and transit", is_system: true },
  { role_id: "r-dock", code: "DOCK", name: "Dock Team", description: "Receives goods", is_system: false },
];
const open = (path = "/control/roles") =>
  renderScreen(<RolesPage />, { path, routes: { "/roles": ROLES, "/roles/r-dock/access": [], "/roles/r-ops/access": [] } });
const names = () =>
  within(screen.getByRole("table")).getAllByRole("row").slice(1).map((r) => r.querySelector("td")?.textContent);

beforeEach(() => {
  posts.length = 0;
  held = ["create", "edit", "delete"];
});

describe("the list of roles", () => {
  it("opens the role from the row, which carries no button", async () => {
    const u = userEvent.setup({ delay: null });
    open();
    const { open: name, buttons } = await rowOffers("Dock Team");
    expect(buttons).toEqual([]);
    await u.click(name);
    expect(await screen.findByRole("heading", { level: 1, name: "Dock Team" })).toBeInTheDocument();
  });

  it("is searched, and filtered by its totals", async () => {
    const u = userEvent.setup({ delay: null });
    open();
    await rowOffers("Dock Team");
    await u.click(screen.getByRole("button", { name: "Yours: 1" }));
    expect(names()).toEqual(["Dock Team"]);
    await u.click(screen.getByRole("button", { name: "Starter: 1" }));
    expect(names()).toEqual(["Operations"]);
    await u.click(screen.getByRole("button", { name: "Roles: 2" }));
    await u.type(screen.getByRole("searchbox", { name: "Search roles" }), "receives");
    expect(await screen.findByRole("button", { name: "Roles: 1" })).toBeInTheDocument();
    expect(names()).toEqual(["Dock Team"]);
  });
});

describe("Delete, on the role's page", () => {
  it("asks, deletes, and comes back to the list", async () => {
    const u = userEvent.setup({ delay: null });
    open("/control/roles?role=r-dock");
    await u.click(await screen.findByRole("button", { name: "Role Actions: Dock Team" }));
    await u.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const ask = within(await screen.findByRole("dialog", { name: "Delete Role" }));
    expect(posts).toEqual([]);
    await u.click(ask.getByRole("button", { name: "Delete" }));
    expect(posts).toEqual([{ path: "/roles/r-dock", method: "DELETE" }]);
    expect(await screen.findByRole("heading", { level: 1, name: "Roles" })).toBeInTheDocument();
  });

  it("is not offered for a starter role, nor to somebody who may not delete", async () => {
    const { unmount } = open("/control/roles?role=r-ops");
    expect(await screen.findByRole("button", { name: "Edit Role" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Role Actions/ })).toBeNull();
    unmount();
    held = ["create", "edit"];
    open("/control/roles?role=r-dock");
    expect(await screen.findByRole("button", { name: "Edit Role" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Role Actions/ })).toBeNull();
  });
});
