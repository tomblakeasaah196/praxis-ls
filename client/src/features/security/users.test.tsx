/**
 * SECURITY › USERS — creating a login.
 *
 * WHAT THESE PIN
 *
 *   - The DEFAULT path can be submitted. "Create user" gated on
 *     `password.length < 8` whether or not a password was being set — and the
 *     default is an invitation, where the field is hidden and the password is
 *     necessarily "". So the form's own default could not be submitted at all,
 *     with a disabled button and nothing on screen saying why.
 *   - The password rules shown are the ones the SERVER enforces. The hint said
 *     eight characters and the gate agreed with it, but said nothing of the
 *     complexity `password-policy.js` also wants. An administrator could type
 *     eight letters, watch the form accept them, and get back a 422 naming the
 *     rules nobody had mentioned. (The server's minimum was twelve until
 *     3 Dec 2026; it is eight now and the form and the server agree.)
 *   - The employee list is a searchable picker over name, matricule and email,
 *     and it says who already has a login — `app_user.employee_id` has no
 *     unique constraint, so a second account is otherwise one silent click.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  pageOf,
  renderScreen,
} from "@/test/screen-harness";

const posts: { path: string; init?: { method?: string; body?: unknown } }[] = [];
let created: Record<string, unknown> | null = null;

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method) posts.push({ path, init });
      if (created && path === "/users" && init?.method === "POST") return Promise.resolve(created);
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { UsersPage } from "./users";
import { rowOffers } from "@/test/register-row";

const STAFF = [
  {
    employee_id: "e-1",
    full_name: "Marie NGO",
    staff_no: "SLAS-014",
    job_title: "Comptable",
    email: "marie@tenant.cm",
    status: "PENDING",
    has_account: false,
  },
  {
    employee_id: "e-2",
    full_name: "Paul ATANGANA",
    staff_no: "SLAS-002",
    job_title: "Chauffeur",
    email: "paul@tenant.cm",
    status: "ACTIVE",
    has_account: true,
  },
];

const setup = () => userEvent.setup({ delay: null });

const render = () =>
  renderScreen(<UsersPage />, {
    routes: {
      "/users": [],
      "/users/employees": STAFF,
      "/roles": [{ role_id: "r-1", name: "Accountant" }],
      "/capabilities": [],
    },
  });

/** The dialog, scoped — the page behind it has an "Email" column header and a
 *  search box of its own, so an unscoped query matches three things. */
const dialog = () => within(screen.getByRole("dialog"));

const openNew = async (u: ReturnType<typeof setup>) => {
  render();
  await u.click(await screen.findByRole("button", { name: /New User/i }));
  const d = dialog();
  await u.type(d.getByLabelText(/^Full Name/i), "Marie NGO");
  // By role, not by label: "Email them an invitation…" is a checkbox in the
  // same dialog whose accessible name also starts with "Email".
  await u.type(d.getByRole("textbox", { name: /^Email/i }), "marie@tenant.cm");
  return d;
};

beforeEach(() => {
  posts.length = 0;
  created = null;
  vi.clearAllMocks();
});

describe("creating a login by invitation", () => {
  it("can actually be submitted — the default path is not gated on a password", async () => {
    const u = setup();
    await openNew(u);
    const create = dialog().getByRole("button", { name: /Create user/i });
    expect(create).toBeEnabled();
    await u.click(create);
    expect(posts[0].init?.body).toMatchObject({
      email: "marie@tenant.cm",
      invite: true,
    });
    // Exactly one of the two ever reaches the API: a password riding along with
    // an invitation would be a second, unknown way in.
    expect(posts[0].init?.body).not.toHaveProperty("password");
  });
});

describe("the password path", () => {
  it("wants the server's eight, no more and no fewer", async () => {
    const u = setup();
    await openNew(u);
    await u.click(
      dialog().getByRole("checkbox", { name: /Email them an invitation/i }),
    );
    const box = dialog().getByLabelText(/^Password/i);
    await u.type(box, "Pw0rd!x");
    // Seven characters, and every other rule met: refused on length alone.
    expect(dialog().getByRole("button", { name: /Create user/i })).toBeDisabled();
    expect(dialog().getByText(/At least 8 characters/i)).toBeInTheDocument();
    await u.type(box, "y");
    // Exactly eight is enough.
    expect(dialog().getByRole("button", { name: /Create user/i })).toBeEnabled();
  });

  it("refuses a long password that misses a rule", async () => {
    const u = setup();
    await openNew(u);
    await u.click(
      dialog().getByRole("checkbox", { name: /Email them an invitation/i }),
    );
    await u.type(dialog().getByLabelText(/^Password/i), "abcdefghijklmnop");
    expect(dialog().getByRole("button", { name: /Create user/i })).toBeDisabled();
  });
});

describe("the employee picker", () => {
  it("finds somebody by matricule, not just by the start of their name", async () => {
    const u = setup();
    await openNew(u);
    await u.click(dialog().getByRole("button", { name: /Linked employee/i }));
    await u.type(screen.getByLabelText(/Search employees/i), "SLAS-014");
    const list = screen.getByRole("listbox", { name: /Linked employee/i });
    expect(within(list).getByText("Marie NGO")).toBeInTheDocument();
    expect(within(list).queryByText("Paul ATANGANA")).not.toBeInTheDocument();
  });

  it("offers somebody who has not started yet — that is who you provision", async () => {
    // PENDING employees were filtered out by `is_active = true`, which is
    // derived from status: the one moment you provision a new hire is the one
    // moment they were missing from the list.
    const u = setup();
    await openNew(u);
    await u.click(dialog().getByRole("button", { name: /Linked employee/i }));
    const list = screen.getByRole("listbox", { name: /Linked employee/i });
    expect(within(list).getByText("Marie NGO")).toBeInTheDocument();
    expect(within(list).getByText(/Not started/i)).toBeInTheDocument();
  });

  it("marks who already has a login, and warns when one is chosen", async () => {
    const u = setup();
    await openNew(u);
    await u.click(dialog().getByRole("button", { name: /Linked employee/i }));
    const list = screen.getByRole("listbox", { name: /Linked employee/i });
    expect(within(list).getByText(/Has a login/i)).toBeInTheDocument();
    await u.click(within(list).getByText("Paul ATANGANA"));
    expect(
      dialog().getByText(/already has a login/i),
    ).toBeInTheDocument();
  });

  it("carries the chosen employee onto the account", async () => {
    const u = setup();
    await openNew(u);
    await u.click(dialog().getByRole("button", { name: /Linked employee/i }));
    await u.click(
      within(screen.getByRole("listbox", { name: /Linked employee/i })).getByText(
        "Marie NGO",
      ),
    );
    await u.click(dialog().getByRole("button", { name: /Create user/i }));
    expect(posts[0].init?.body).toMatchObject({ employee_id: "e-1" });
  });
});

/** What `/users/:id/access` answers for somebody with these roles and nothing else. */
const accessOf = (user: Record<string, unknown>, roles: { role_id: string; name: string }[] = [], is_ceo = false) => ({
  user, is_ceo, roles, personal_role_id: null, modules: [], capabilities: [], scopes: [],
});
/** Press the row: the person opens. */
const openPerson = async (u: ReturnType<typeof setup>, name: string) => {
  const { open } = await rowOffers(name);
  await u.click(open);
  await screen.findByRole("heading", { level: 1, name });
};

/*
 * USR-01 (owner, 10/12/2026): Edit User shows and saves the person's roles,
 * through the same PATCH /users/:id the Access page's Save Roles uses, and the
 * CEO's roles (and your own) are shown but cannot be changed there.
 */
describe("Edit User carries the roles", () => {
  const ROLES = [
    { role_id: "r-ceo", code: "CEO", name: "CEO" },
    { role_id: "r-fin", code: "FINANCE", name: "Finance" },
    { role_id: "r-ops", code: "OPERATIONS", name: "Operations" },
  ];
  const MARIE = { user_id: "u-marie", email: "marie@tenant.cm", full_name: "Marie NGO", status: "ACTIVE" };
  const BOSS = { user_id: "u-boss", email: "boss@tenant.cm", full_name: "Le Patron", status: "ACTIVE" };
  const renderEdit = () =>
    renderScreen(<UsersPage />, {
      routes: {
        "/users": [MARIE, BOSS],
        "/users/employees": STAFF,
        "/roles": ROLES,
        "/capabilities": [],
        "/users/u-marie": { ...MARIE, role_ids: ["r-fin"] },
        "/users/u-marie/access": accessOf(MARIE, [{ role_id: "r-fin", name: "Finance" }]),
        "/users/u-boss": { ...BOSS, role_ids: ["r-ceo"] },
        // The page's own reading does not say CEO here: the form must see it by itself.
        "/users/u-boss/access": accessOf(BOSS, [{ role_id: "r-ceo", name: "CEO" }]),
      },
    });
  const openEdit = async (u: ReturnType<typeof setup>, name: string) => {
    renderEdit();
    await openPerson(u, name);
    await u.click(await screen.findByRole("button", { name: /^Edit$/ }));
    return dialog();
  };

  it("shows the roles the person holds and saves a change with the rest of the record", async () => {
    const u = setup();
    const d = await openEdit(u, "Marie NGO");
    const finance = await d.findByRole("button", { name: "Finance" });
    expect(finance).toHaveAttribute("aria-pressed", "true");
    await u.click(d.getByRole("button", { name: "Operations" }));
    await u.click(d.getByRole("button", { name: /Save Changes/i }));
    const patch = posts.find((p) => p.path === "/users/u-marie" && p.init?.method === "PATCH");
    expect(patch?.init?.body).toMatchObject({ role_ids: ["r-fin", "r-ops"] });
  });

  it("sends no role_ids when the roles did not change", async () => {
    const u = setup();
    const d = await openEdit(u, "Marie NGO");
    await d.findByRole("button", { name: "Finance" });
    await u.click(d.getByRole("button", { name: /Save Changes/i }));
    const patch = posts.find((p) => p.path === "/users/u-marie" && p.init?.method === "PATCH");
    expect(patch?.init?.body).not.toHaveProperty("role_ids");
  });

  it("shows the CEO's roles but does not let them be changed", async () => {
    const u = setup();
    const d = await openEdit(u, "Le Patron");
    expect(await d.findByRole("button", { name: "CEO" })).toBeDisabled();
    expect(d.getByRole("button", { name: "Finance" })).toBeDisabled();
    // D1 (Control audit, 15/12/2026): a non-CEO is told who may, and the
    // email and status a CEO's account is taken over by are locked.
    expect(d.getByText(/Only a CEO changes a CEO's email/i)).toBeInTheDocument();
    expect(d.getByLabelText(/^Email/)).toBeDisabled();
    await u.click(d.getByRole("button", { name: /Save Changes/i }));
    const patch = posts.find((p) => p.path === "/users/u-boss" && p.init?.method === "PATCH");
    expect(patch?.init?.body).not.toHaveProperty("role_ids");
  });
});

/*
 * D6 (owner, 15/12/2026, Control audit U-03): Remove. Behind the three dots of
 * the person's page, confirmed with what it does to THIS person, then DELETE
 * /users/:id; the server decides delete or archive, and the list comes back.
 * Archived people are listed under Archived.
 */
describe("Remove a user", () => {
  const SIGNED_IN = { user_id: "u-marie", email: "marie@tenant.cm", full_name: "Marie NGO", status: "ACTIVE", last_login_at: "2026-12-01T09:00:00Z" };
  const GONE = { ...SIGNED_IN, user_id: "u-gone", full_name: "Paul Parti", status: "SUSPENDED", archived_at: "2026-12-10T09:00:00Z" };
  const renderList = () =>
    renderScreen(<UsersPage />, {
      routes: {
        "/users": (path: string) =>
          pageOf([path.includes("archived=1") ? GONE : SIGNED_IN], { all: 1, active: 1, suspended: 0, locked: 0, with_2fa: 0, new_email: 0, archived: 1 }),
        "/users/u-marie": SIGNED_IN,
        "/users/u-marie/access": accessOf(SIGNED_IN),
        "/users/u-gone": GONE,
        "/users/u-gone/access": accessOf(GONE),
        "/roles": [],
        "/users/employees": STAFF,
      },
    });

  it("says what happens to someone who has signed in, then removes them", async () => {
    const u = setup();
    renderList();
    await openPerson(u, "Marie NGO");
    await u.click(await screen.findByRole("button", { name: "User Actions: Marie NGO" }));
    await u.click(await screen.findByRole("menuitem", { name: "Remove User" }));
    const confirm = await screen.findByRole("dialog", { name: /Remove Marie NGO/ });
    expect(within(confirm).getByText(/signed out and archived/i)).toBeInTheDocument();
    await u.click(within(confirm).getByRole("button", { name: "Remove User" }));
    expect(posts.some((p) => p.path === "/users/u-marie" && p.init?.method === "DELETE")).toBe(true);
    // Nothing is left on that page to act on: the list again.
    expect(await screen.findByRole("heading", { level: 1, name: "Users" })).toBeInTheDocument();
  });

  it("lists removed people under Archived, with Restore", async () => {
    const u = setup();
    renderList();
    await screen.findAllByText("Marie NGO");
    await u.click(screen.getByRole("button", { name: "Archived: 1" }));
    const row = (await screen.findAllByText("Paul Parti")).map((el) => el.closest("tr")).find(Boolean) as HTMLElement;
    // Their status says what happened to them, not how it is stored (filmed 16/12/2026).
    expect(within(row).getByText("Archived")).toBeInTheDocument();
    expect(within(row).queryByText(/Suspended/i)).not.toBeInTheDocument();
    await openPerson(u, "Paul Parti");
    // Restore is all there is to do to somebody who was removed.
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    await u.click(await screen.findByRole("button", { name: "Restore" }));
    expect(posts.some((p) => p.path === "/users/u-gone/restore" && p.init?.method === "POST")).toBe(true);
  });
});

/*
 * The rule of every list (owner, 31/12/2026): the row opens the person and
 * carries no button, the totals filter it, and a new login opens.
 */
describe("the list of users", () => {
  const MARIE = { user_id: "u-marie", email: "marie@tenant.cm", full_name: "Marie NGO", status: "ACTIVE", is_2fa_enabled: true, new_work_email: "marie@new.cm" };
  const asked: string[] = [];
  const renderList = (more: Record<string, unknown> = {}) =>
    renderScreen(<UsersPage />, {
      routes: {
        "/users": (path: string) => {
          asked.push(path);
          return pageOf([MARIE], { all: 9, active: 6, suspended: 2, locked: 1, with_2fa: 4, new_email: 1, archived: 3 });
        },
        "/users/employees": STAFF,
        "/roles": [{ role_id: "r-1", name: "Accountant" }],
        "/users/u-marie": { ...MARIE, role_ids: [] },
        "/users/u-marie/access": accessOf(MARIE),
        ...more,
      },
    });
  beforeEach(() => {
    asked.length = 0;
  });

  it("opens the person from the row, which carries no button", async () => {
    const u = setup();
    renderList();
    const { open, buttons } = await rowOffers("Marie NGO");
    expect(buttons).toEqual([]);
    await u.click(open);
    expect(await screen.findByRole("heading", { level: 1, name: "Marie NGO" })).toBeInTheDocument();
  });

  it("filters by the total that is pressed, and lets go of it when it is pressed again", async () => {
    const u = setup();
    renderList();
    for (const [total, word] of [
      ["Active: 6", "status=ACTIVE"],
      ["Suspended: 2", "status=SUSPENDED"],
      ["Locked: 1", "status=LOCKED"],
      ["2FA Enrolled: 4", "with_2fa=1"],
      ["Archived: 3", "archived=1"],
      ["Work Email Changed: 1", "new_email=1"],
    ]) {
      const tile = await screen.findByRole("button", { name: total });
      await u.click(tile);
      expect(tile).toHaveAttribute("aria-pressed", "true");
      await waitFor(() => expect(asked.at(-1)).toContain(word));
    }
    await u.click(screen.getByRole("button", { name: "Work Email Changed: 1" }));
    expect(screen.getByRole("button", { name: "Users: 9" })).toHaveAttribute("aria-pressed", "true");
  });

  it("has every action of the old row on the person's page", async () => {
    const u = setup();
    renderList();
    await openPerson(u, "Marie NGO");
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm New Email" })).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "User Actions: Marie NGO" }));
    expect((await screen.findAllByRole("menuitem")).map((i) => i.textContent)).toEqual([
      "Send Invitation", "Set Password", "Reset Authenticator", "Remove User",
    ]);
    await u.click(screen.getByRole("menuitem", { name: "Send Invitation" }));
    expect(posts).toEqual([{ path: "/users/u-marie/invite", init: { method: "POST", body: {} } }]);
    expect(await screen.findByText("Invitation sent to marie@tenant.cm.")).toBeInTheDocument();
  });

  it("asks before it clears an authenticator", async () => {
    const u = setup();
    renderList();
    await openPerson(u, "Marie NGO");
    await u.click(await screen.findByRole("button", { name: "User Actions: Marie NGO" }));
    await u.click(await screen.findByRole("menuitem", { name: "Reset Authenticator" }));
    const ask = within(await screen.findByRole("dialog", { name: "Reset this authenticator?" }));
    expect(posts).toEqual([]);
    await u.click(ask.getByRole("button", { name: "Reset Authenticator" }));
    expect(posts.map((p) => p.path)).toEqual(["/users/u-marie/2fa/reset"]);
  });

  it("keeps the roles pressed and not saved yet when something else on the page is written", async () => {
    const u = setup();
    renderList();
    await openPerson(u, "Marie NGO");
    await u.click(await screen.findByRole("button", { name: "Accountant" }));
    await u.click(screen.getByRole("button", { name: "User Actions: Marie NGO" }));
    await u.click(await screen.findByRole("menuitem", { name: "Reset Authenticator" }));
    await u.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Reset Authenticator" }));
    await screen.findByText("Authenticator reset for marie@tenant.cm.");
    expect(screen.getByRole("button", { name: "Accountant" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Save Roles" })).toBeEnabled();
  });

  it("opens the person a new login was made for", async () => {
    const u = setup();
    created = { ...MARIE };
    renderList();
    await u.click(await screen.findByRole("button", { name: "New User" }));
    await u.type(dialog().getByLabelText(/^Full Name/i), "Marie NGO");
    await u.type(dialog().getByRole("textbox", { name: /^Email/i }), "marie@tenant.cm");
    await u.click(dialog().getByRole("button", { name: "Create User" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Marie NGO" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
