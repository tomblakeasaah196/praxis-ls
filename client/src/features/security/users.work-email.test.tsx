/**
 * PPL-01 and PPL-02 (owner decision D15) on the Users screen.
 *
 *   - A login linked to an employee record shows the record's name, and does
 *     not offer to change it here; one with no record stays editable.
 *   - A work email HR changed is shown as changed and nothing more. Somebody
 *     who runs the accounts reads both addresses and answers; the request
 *     carries the address they read, so the server can refuse a later one.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, pageOf, renderScreen } from "@/test/screen-harness";

const posts: { path: string; init?: { method?: string; body?: unknown } }[] = [];
let refusal: Error | null = null;

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method) {
        posts.push({ path, init });
        if (refusal) return Promise.reject(refusal);
      }
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
let mockCan = true;
vi.mock("@/lib/route-access", async (orig) => ({
  ...(await orig<typeof import("@/lib/route-access")>()),
  useCan: () => () => mockCan,
}));

import { UsersPage } from "./users";
import { rowOffers } from "@/test/register-row";

const LINKED = {
  user_id: "u-ada", email: "ada@old.test", full_name: "Ada Second", status: "ACTIVE", employee_id: "e-ada",
  employee_name: "Ada Second", work_email: "ada@new.test", new_work_email: "ada@new.test",
};
const DESK = { user_id: "u-desk", email: "desk@co.test", full_name: "Operations Desk", status: "ACTIVE", employee_id: null };
const STAFF = [{ employee_id: "e-ada", full_name: "Ada Second", staff_no: "EMP-001", email: "ada@new.test", status: "ACTIVE", has_account: true }];

const accessOf = (user: Record<string, unknown>) => ({
  user, is_ceo: false, roles: [], personal_role_id: null, modules: [], capabilities: [], scopes: [],
});

const render = () =>
  renderScreen(<UsersPage />, {
    routes: {
      // The server filters the list, and counts who is waiting whatever the filter.
      "/users": (path: string) =>
        pageOf(path.includes("new_email=1") ? [LINKED] : [LINKED, DESK], { all: 2, active: 2, suspended: 0, locked: 0, with_2fa: 0, new_email: 1, archived: 0 }),
      "/users/employees": STAFF,
      "/roles": [],
      "/capabilities": [],
      "/users/u-ada": { ...LINKED, role_ids: [] },
      "/users/u-ada/access": accessOf(LINKED),
      "/users/u-desk": { ...DESK, role_ids: [] },
      "/users/u-desk/access": accessOf(DESK),
    },
  });
const rowOf = async (name: string) =>
  (await screen.findAllByText(name)).map((el) => el.closest("tr")).find(Boolean) as HTMLElement;
const setup = () => userEvent.setup({ delay: null });
/** Press the row: the person opens, and the answer is given there. */
const openPerson = async (u: ReturnType<typeof setup>, name: string) => {
  await u.click((await rowOffers(name)).open);
  await screen.findByRole("heading", { level: 1, name });
};

beforeEach(() => {
  posts.length = 0;
  refusal = null;
  mockCan = true;
});

describe("a work email HR changed (PPL-02)", () => {
  it("is shown beside the address still in use, on that person's row alone", async () => {
    render();
    const ada = await rowOf("Ada Second");
    expect(within(ada).getByText("ada@old.test")).toBeInTheDocument();
    expect(within(ada).getByText("Work Email Changed")).toBeInTheDocument();
    const desk = await rowOf("Operations Desk");
    expect(within(desk).queryByText("Work Email Changed")).toBeNull();
    expect(within(desk).queryByRole("button", { name: "Confirm New Email" })).toBeNull();
  });

  it("shows both addresses, and sends the one that was read", async () => {
    const u = setup();
    render();
    await openPerson(u, "Ada Second");
    await u.click(await screen.findByRole("button", { name: "Confirm New Email" }));
    const d = within(await screen.findByRole("dialog", { name: /Work Email Changed/ }));
    expect(d.getByText("ada@old.test")).toBeInTheDocument();
    expect(d.getByText("ada@new.test")).toBeInTheDocument();
    expect(posts).toEqual([]);
    await u.click(d.getByRole("button", { name: "Use the New Email" }));
    expect(posts).toEqual([{ path: "/users/u-ada/work-email", init: { method: "POST", body: { email: "ada@new.test", use: true } } }]);
  });

  it("can keep the one in use instead", async () => {
    const u = setup();
    render();
    await openPerson(u, "Ada Second");
    await u.click(await screen.findByRole("button", { name: "Confirm New Email" }));
    const d = within(await screen.findByRole("dialog", { name: /Work Email Changed/ }));
    await u.click(d.getByRole("button", { name: "Keep the Current Email" }));
    expect(posts[0].init?.body).toEqual({ email: "ada@new.test", use: false });
  });

  it("stays open with the reason when the server refuses", async () => {
    const { ApiError } = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
    refusal = new ApiError("EMAIL_TAKEN", "Another login already uses ada@new.test. Change that one first.", 409);
    const u = setup();
    render();
    await openPerson(u, "Ada Second");
    await u.click(await screen.findByRole("button", { name: "Confirm New Email" }));
    const d = within(await screen.findByRole("dialog", { name: /Work Email Changed/ }));
    await u.click(d.getByRole("button", { name: "Use the New Email" }));
    expect(await d.findByText(/Another login already uses/)).toBeInTheDocument();
  });

  it("offers no answer to somebody who can only read Users", async () => {
    mockCan = false;
    const u = setup();
    render();
    expect(within(await rowOf("Ada Second")).getByText("Work Email Changed")).toBeInTheDocument();
    await openPerson(u, "Ada Second");
    // Both addresses are there to read.
    expect(await screen.findByText(/now says ada@new.test/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm New Email" })).toBeNull();
  });

  it("lists who is waiting for an answer", async () => {
    const u = setup();
    render();
    await rowOf("Operations Desk");
    await u.click(screen.getByRole("button", { name: "Work Email Changed: 1" }));
    await waitFor(() => expect(screen.queryByText("Operations Desk")).toBeNull());
    expect(await rowOf("Ada Second")).toBeTruthy();
  });
});

describe("the name of a login (PPL-01)", () => {
  const edit = async (u: ReturnType<typeof setup>, name: string) => {
    render();
    await openPerson(u, name);
    await u.click(await screen.findByRole("button", { name: /^Edit$/ }));
    return within(await screen.findByRole("dialog"));
  };

  it("is read from the employee record, and says where to change it", async () => {
    const u = setup();
    const d = await edit(u, "Ada Second");
    const name = d.getByLabelText(/^Full Name/);
    expect(name).toHaveValue("Ada Second");
    expect(name).toBeDisabled();
    expect(name).toHaveAccessibleDescription(/Change it there, in People & HR/);
    expect(d.getByLabelText(/^Email/)).toBeDisabled();
  });

  it("stays editable for a login with no employee record", async () => {
    const u = setup();
    const d = await edit(u, "Operations Desk");
    const name = d.getByLabelText(/^Full Name/);
    expect(name).toBeEnabled();
    expect(d.getByLabelText(/^Email/)).toBeEnabled();
    await u.clear(name);
    await u.type(name, "Front Desk");
    await u.click(d.getByRole("button", { name: /Save Changes/i }));
    expect(posts[0]).toMatchObject({ path: "/users/u-desk", init: { method: "PATCH", body: { full_name: "Front Desk" } } });
  });
});
