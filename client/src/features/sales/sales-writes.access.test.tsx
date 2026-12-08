/**
 * A SUCCESS STORY OFFERS ONLY THE STEPS THE ROLE MAY TAKE.
 *
 * A story is written under MOD-26 `edit` (`PATCH /success-stories/:id`) and
 * signed off, published and unpublished under `approve`
 * (`/:id/sign-off`, `/:id/publish`, `/:id/unpublish`). Until 08/12/2026 every
 * card drew Edit and the next lifecycle step for every role that could read
 * the list, so a reader was offered a sign-off the server refuses.
 *
 * The Company Profile, the enquiry, lead, meeting and quote request surfaces
 * follow the same predicate.
 */
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

// Hoisted above every import below, which is why the screen is imported after.
vi.mock("@/lib/api-client", async () => apiClientMock());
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
  {
    success_story_id: "s-live",
    title: "Project cargo to Bangui",
    is_published: true,
    signed_off_by: "u-1",
    published_at: "2026-11-25T09:00:00Z",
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
    { path: "/sales/success-stories", routes: { "/success-stories": STORIES } },
  );
}

const cards = () => screen.findAllByText("Reefer cargo through Kribi");
const btn = (name: string) => screen.queryAllByRole("button", { name })[0] ?? null;

describe("Success Stories: each step follows its own grant", () => {
  it("draws none of the writes for a role that can only read the stories", async () => {
    open({ actions: {} });
    await cards();
    expect(btn("New story")).not.toBeInTheDocument();
    expect(btn("Edit")).not.toBeInTheDocument();
    expect(btn("Sign off")).not.toBeInTheDocument();
    expect(btn("Unpublish")).not.toBeInTheDocument();
  });

  it("draws them all for a role that holds every action", async () => {
    open({ actions: { "MOD-26": ["create", "edit", "approve"] } });
    await cards();
    expect(btn("New story")).toBeInTheDocument();
    expect(btn("Edit")).toBeInTheDocument();
    expect(btn("Sign off")).toBeInTheDocument();
    expect(btn("Unpublish")).toBeInTheDocument();
  });

  it("a writer may edit a draft and is not offered the decisions", async () => {
    open({ actions: { "MOD-26": ["edit"] } });
    await cards();
    expect(btn("Edit")).toBeInTheDocument();
    expect(btn("Sign off")).not.toBeInTheDocument();
    expect(btn("Unpublish")).not.toBeInTheDocument();
  });

  it("an approver decides and is not offered the writer's Edit", async () => {
    open({ actions: { "MOD-26": ["approve"] } });
    await cards();
    expect(btn("Sign off")).toBeInTheDocument();
    expect(btn("Unpublish")).toBeInTheDocument();
    expect(btn("Edit")).not.toBeInTheDocument();
  });

  it("draws them for the CEO, who holds everything", async () => {
    open({ isCeo: true, actions: {} });
    await cards();
    expect(btn("Sign off")).toBeInTheDocument();
  });
});
