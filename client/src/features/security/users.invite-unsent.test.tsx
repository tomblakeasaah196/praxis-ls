/**
 * SECURITY › USERS — an account made whose invitation did not go.
 *
 * Met while filming the Control video (16/12/2026): the server created Amina's
 * account and could not send her invitation. The New User window stayed open
 * (on purpose, so the notice is read) with Create User still pressable, so a
 * second press tried to create the same person again, and the notice named a
 * "Resend invitation" that no screen has: the row's menu says Send Invitation.
 *
 * And on Edit User, an empty Username showed the example "andoumbe" under
 * another person's name, read as theirs.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const posts: { path: string; init?: { method?: string; body?: unknown } }[] = [];

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method) {
        posts.push({ path, init });
        if (path === "/users" && init.method === "POST") {
          return Promise.resolve({
            user_id: "u-new",
            email: "amina.ndoumbe@smartls.test",
            full_name: "Amina Ndoumbe",
            status: "ACTIVE",
            invitation: {
              sent: false,
              error: "The account was created, but the invitation email could not be sent. Send it again with Send Invitation, in the menu on their page.",
            },
          });
        }
      }
      if (path === "/users/u-serge") {
        return Promise.resolve({ user_id: "u-serge", full_name: "Serge Ndzana", email: "serge@smartls.test", username: null, status: "ACTIVE", role_ids: [] });
      }
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { UsersPage } from "./users";
import { rowOffers } from "@/test/register-row";

const accessOf = (user_id: string, full_name: string) => ({
  user: { user_id, full_name, email: "", status: "ACTIVE" }, is_ceo: false, roles: [], personal_role_id: null, modules: [], capabilities: [], scopes: [],
});

const render = () =>
  renderScreen(<UsersPage />, {
    routes: {
      "/users": [{ user_id: "u-serge", full_name: "Serge Ndzana", email: "serge@smartls.test", username: null, status: "ACTIVE" }],
      "/users/employees": [],
      "/roles": [{ role_id: "r-1", name: "Warehouse (WMS)" }],
      "/users/u-serge/access": accessOf("u-serge", "Serge Ndzana"),
      "/users/u-new": { user_id: "u-new", full_name: "Amina Ndoumbe", email: "amina.ndoumbe@smartls.test", status: "ACTIVE", role_ids: [] },
      "/users/u-new/access": accessOf("u-new", "Amina Ndoumbe"),
      "/capabilities": [],
    },
  });

const dialog = () => within(screen.getByRole("dialog"));

beforeEach(() => {
  posts.length = 0;
  vi.clearAllMocks();
});

describe("an account made whose invitation did not go", () => {
  it("says so, names the menu item there is, and cannot create the person twice", async () => {
    const u = userEvent.setup({ delay: null });
    render();
    await u.click(await screen.findByRole("button", { name: /New User/i }));
    await u.type(dialog().getByLabelText(/^Full Name/i), "Amina Ndoumbe");
    const email = dialog().getByRole("textbox", { name: /^Email/i });
    await u.type(email, "amina.ndoumbe@smartls.test");
    await u.click(dialog().getByRole("button", { name: /^Create User$/i }));

    expect(await dialog().findByText(/Send it again with Send Invitation/)).toBeInTheDocument();
    expect(dialog().queryByText(/Resend invitation/i)).not.toBeInTheDocument();
    expect(dialog().queryByRole("button", { name: /^Create User$/i })).not.toBeInTheDocument();
    // The window's own button, beside the corner ✕ that shares its name.
    expect(dialog().getAllByRole("button", { name: /^Close$/i }).some((b) => b.textContent?.trim() === "Close")).toBe(true);

    // Enter in a field submits the form: it must not post the person again.
    await u.type(email, "{Enter}");
    expect(posts.filter((p) => p.path === "/users" && p.init?.method === "POST")).toHaveLength(1);

    // Closing the window opens the person, where the menu it names is.
    await u.click(dialog().getAllByRole("button", { name: /^Close$/i }).find((b) => b.textContent?.trim() === "Close") as HTMLElement);
    expect(await screen.findByRole("heading", { level: 1, name: "Amina Ndoumbe" })).toBeInTheDocument();
    await u.click(await screen.findByRole("button", { name: "User Actions: Amina Ndoumbe" }));
    expect(await screen.findByRole("menuitem", { name: "Send Invitation" })).toBeInTheDocument();
  });
});

describe("Edit User", () => {
  it("shows no example username under a real person's name", async () => {
    const u = userEvent.setup({ delay: null });
    render();
    await u.click((await rowOffers("Serge Ndzana")).open);
    await u.click(await screen.findByRole("button", { name: /^Edit$/i }));
    expect(dialog().getByLabelText(/^Username/i)).not.toHaveAttribute("placeholder", "andoumbe");
  });
});
