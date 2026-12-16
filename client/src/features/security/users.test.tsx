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
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";

const posts: { path: string; init?: { method?: string; body?: unknown } }[] = [];
/** What GET /users?archived=1 answers (the harness matches paths without their query). */
const archivedRows: unknown[] = [];

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method) posts.push({ path, init });
      if (!init?.method && path.includes("archived=1")) return Promise.resolve(archivedRows);
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { UsersPage } from "./users";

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
        "/users/u-boss": { ...BOSS, role_ids: ["r-ceo"] },
      },
    });
  const openEdit = async (u: ReturnType<typeof setup>, name: string) => {
    renderEdit();
    // The list draws a table row and a phone card for each person: use the row.
    const row = (await screen.findAllByText(name))
      .map((el) => el.closest("tr"))
      .find(Boolean) as HTMLElement;
    await u.click(within(row).getByRole("button", { name: /^Edit$/ }));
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
 * D6 (owner, 15/12/2026, Control audit U-03): Remove. Behind the row's ⋮,
 * confirmed with what it does to THIS person, then DELETE /users/:id; the
 * server decides delete or archive. Archived people are listed under Archived.
 */
describe("Remove a user", () => {
  const SIGNED_IN = { user_id: "u-marie", email: "marie@tenant.cm", full_name: "Marie NGO", status: "ACTIVE", last_login_at: "2026-12-01T09:00:00Z" };
  const renderList = () =>
    renderScreen(<UsersPage />, {
      routes: {
        "/users": [SIGNED_IN],
        "/roles": [],
        "/users/employees": STAFF,
      },
    });

  it("says what happens to someone who has signed in, then removes them", async () => {
    const u = setup();
    renderList();
    const row = (await screen.findAllByText("Marie NGO")).map((el) => el.closest("tr")).find(Boolean) as HTMLElement;
    await u.click(within(row).getByRole("button", { name: "User Actions: Marie NGO" }));
    await u.click(await screen.findByRole("menuitem", { name: "Remove User" }));
    const confirm = await screen.findByRole("dialog", { name: /Remove Marie NGO/ });
    expect(within(confirm).getByText(/signed out and archived/i)).toBeInTheDocument();
    await u.click(within(confirm).getByRole("button", { name: "Remove User" }));
    expect(posts.some((p) => p.path === "/users/u-marie" && p.init?.method === "DELETE")).toBe(true);
  });

  it("lists removed people under Archived, with Restore", async () => {
    archivedRows.splice(0, archivedRows.length, { ...SIGNED_IN, user_id: "u-gone", full_name: "Paul Parti", status: "SUSPENDED", archived_at: "2026-12-10T09:00:00Z" });
    const u = setup();
    renderList();
    await screen.findAllByText("Marie NGO");
    await u.click(screen.getByRole("button", { name: "Archived" }));
    const row = (await screen.findAllByText("Paul Parti")).map((el) => el.closest("tr")).find(Boolean) as HTMLElement;
    // Their status says what happened to them, not how it is stored (filmed 16/12/2026).
    expect(within(row).getByText("Archived")).toBeInTheDocument();
    expect(within(row).queryByText(/Suspended/i)).not.toBeInTheDocument();
    await u.click(within(row).getByRole("button", { name: "Restore" }));
    expect(posts.some((p) => p.path === "/users/u-gone/restore" && p.init?.method === "POST")).toBe(true);
  });
});
