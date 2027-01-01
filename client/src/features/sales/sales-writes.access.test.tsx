/**
 * A SUCCESS STORY OFFERS ONLY THE STEPS THE ROLE MAY TAKE.
 *
 * A story is written under MOD-26 `edit` (`PATCH /success-stories/:id`) and
 * signed off, published and unpublished under `approve`
 * (`/:id/sign-off`, `/:id/publish`, `/:id/unpublish`). Until 08/12/2026 every
 * card drew Edit and the next lifecycle step for every role that could read
 * the list, so a reader was offered a sign-off the server refuses.
 *
 * The enquiry, lead, meeting and quote request surfaces
 * follow the same predicate.
 *
 * ONE BUTTON A CARD (owner, 31/12/2026): pressing the card opens the story, the
 * next decision stays on it, Unpublish is behind the dots, and each asks first.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { apiClientMock, authContextMock, pageOf, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

// Hoisted above every import below, which is why the screen is imported after.
const posts: string[] = [];
const asked: string[] = [];
vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string }) => {
      if (init?.method) posts.push(`${init.method} ${path}`);
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { SuccessStoriesPage } from "./success-stories";

const STORIES = [
  {
    success_story_id: "s-draft",
    title: "Reefer cargo through Kribi",
    is_published: false,
    signed_off_by: null,
    created_at: "2026-11-20T09:00:00Z",
  },
  { success_story_id: "s-signed", title: "Transformers to Ndjamena", is_published: false, signed_off_by: "u-1", created_at: "2026-11-21T09:00:00Z" },
  {
    success_story_id: "s-live",
    title: "Project cargo to Bangui",
    is_published: true,
    signed_off_by: "u-1",
    published_at: "2026-11-25T09:00:00Z",
    kpis: [{ label: "Days", value: "Nine" }],
  },
];

function open(access: Partial<NavAccess>) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-26"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          ...access,
        },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <SuccessStoriesPage />
    </ShellContext.Provider>,
    {
      path: "/sales/success-stories",
      routes: {
        ...Object.fromEntries(STORIES.map((s) => [`/success-stories/${s.success_story_id}`, { ...s, dossiers: [{ dossier_id: "d-1", ref: "SLS-2026-0007" }] }])),
        "/success-stories/eligible-dossiers": { rows: [], total: 0, limit: 25, offset: 0 },
        "/success-stories": (path: string) => {
          asked.push(path);
          return pageOf(STORIES, { all: 3, draft: 1, signed_off: 1, published: 1 });
        },
      },
    },
  );
}

const cards = () => screen.findAllByText("Reefer cargo through Kribi");
const btn = (name: string) => screen.queryAllByRole("button", { name })[0] ?? null;
const DOTS = "Success story actions";

describe("Success Stories: each step follows its own grant", () => {
  it("draws none of the writes for a role that can only read the stories", async () => {
    open({ actions: {} });
    await cards();
    for (const name of ["New Story", "Sign Off", "Publish", DOTS]) expect(btn(name)).not.toBeInTheDocument();
  });

  it("draws them all for a role that holds every action", async () => {
    open({ actions: { "MOD-26": ["create", "edit", "approve"] } });
    await cards();
    for (const name of ["New Story", "Sign Off", "Publish", DOTS]) expect(btn(name)).toBeInTheDocument();
  });

  it("a writer changes a draft by opening it, and is not offered the decisions", async () => {
    open({ actions: { "MOD-26": ["edit"] } });
    await cards();
    for (const name of ["Sign Off", "Publish", DOTS]) expect(btn(name)).not.toBeInTheDocument();
    await userEvent.setup().click(btn("Reefer cargo through Kribi")!);
    const form = within(await screen.findByRole("dialog", { name: "Edit Success Story" }));
    expect(form.getByRole("button", { name: "Save Changes" })).toBeInTheDocument();
  });

  it("an approver decides, and opens a story only to read it", async () => {
    open({ actions: { "MOD-26": ["approve"] } });
    await cards();
    for (const name of ["Sign Off", "Publish", DOTS]) expect(btn(name)).toBeInTheDocument();
    await userEvent.setup().click(btn("Reefer cargo through Kribi")!);
    const form = within(await screen.findByRole("dialog", { name: "Success Story" }));
    expect(form.getByText("SLS-2026-0007")).toBeInTheDocument();
    expect(form.getByLabelText(/^Title/)).toBeDisabled();
    expect(form.queryByRole("button", { name: /Save|Create|Generate|Remove/ })).toBeNull();
  });

  it("draws them for the CEO, who holds everything", async () => {
    open({ isCeo: true, actions: {} });
    await cards();
    expect(btn("Sign Off")).toBeInTheDocument();
  });
});

describe("Success Stories: one button a card", () => {
  const all = () => open({ isCeo: true, actions: {} });

  it("asks before each decision", async () => {
    const user = userEvent.setup();
    all();
    await cards();
    for (const [name, path] of [["Sign Off", "s-draft/sign-off"], ["Publish", "s-signed/publish"]]) {
      posts.length = 0;
      await user.click(btn(name)!);
      const ask = within(await screen.findByRole("dialog"));
      expect(posts).toEqual([]);
      await user.click(ask.getByRole("button", { name }));
      await waitFor(() => expect(posts).toEqual([`POST /success-stories/${path}`]));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    posts.length = 0;
    await user.click(btn(DOTS)!);
    await user.click(await screen.findByRole("menuitem", { name: "Unpublish" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Unpublish" }));
    await waitFor(() => expect(posts).toEqual(["POST /success-stories/s-live/unpublish"]));
  });

  it("opens a published one to read, and says how to change it", async () => {
    all();
    await cards();
    await userEvent.setup().click(btn("Project cargo to Bangui")!);
    const form = within(await screen.findByRole("dialog", { name: "Success Story" }));
    expect(form.getByText("It is on the website, so it cannot be changed. Unpublish it first.")).toBeInTheDocument();
    expect(form.getByDisplayValue("Nine")).toBeDisabled();
    expect(form.queryByRole("button", { name: /Add KPI|Remove|Save/ })).toBeNull();
  });

  it("is searched, and narrowed by its totals", async () => {
    const { container } = all();
    await cards();
    expect(await axe(container)).toHaveNoViolations();
    await userEvent.setup().click(screen.getByRole("button", { name: "Signed Off: 1" }));
    await waitFor(() => expect(asked.some((p) => p.includes("status=SIGNED_OFF"))).toBe(true));
    await userEvent.setup().type(screen.getByRole("searchbox", { name: "Search success stories" }), "kribi");
    await waitFor(() => expect(asked.some((p) => p.includes("q=kribi"))).toBe(true));
  });
});
