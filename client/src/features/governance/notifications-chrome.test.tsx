/**
 * Notifications (My Workspace audit, items 62 to 65).
 *
 *   62  A title links to its screen only for someone who may open it, the
 *       same question the bell asks. The words stay either way.
 *   63  Priority and category are words ("High", "Finance"), with the category
 *       named as the Category filter names it. The Event column, which could
 *       only print the raw event key, is gone.
 *   64  No SMS column: nothing sends one.
 *   65  The description does not name an internal subsystem, and the
 *       preferences grid uses the Checkbox primitive.
 */
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";
import { NotificationsPage } from "./notifications";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const access = (modules: string[]): NavAccess => ({
  modules,
  groups: [],
  byGroup: {},
  isCeo: false,
  version: modules.join("|"),
});

function show(modules: string[]) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: access(modules),
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <NotificationsPage />
    </ShellContext.Provider>,
    {
      path: "/workspace/notifications",
      routes: {
        "/notifications/summary": { total: 1, unread: 1, high: 1 },
        "/notifications/categories": [
          { key: "security", label: "Security", security: true },
          { key: "sales", label: "Sales & CRM", security: false },
        ],
        "/notifications/preferences": [],
        "/notifications": [
          {
            notification_id: "n1",
            title: "A client was updated",
            category: "sales",
            priority: "HIGH",
            event_type_key: "hr_query.responded",
            link_url: "/master/clients",
            created_at: "2026-12-03T10:00:00Z",
            read_at: null,
          },
        ],
      },
    },
  );
}

describe("Notifications", () => {
  it("links the title only for someone who can open its screen", async () => {
    show(["MOD-03"]);
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("link", { name: "A client was updated" })).toHaveAttribute("href", "/master/clients");
  });

  it("keeps the title as words, with no link, for someone who cannot", async () => {
    show(["MOD-27"]);
    const table = await screen.findByRole("table");
    expect(within(table).getByText("A client was updated")).toBeInTheDocument();
    expect(within(table).queryByRole("link")).not.toBeInTheDocument();
  });

  it("names the priority and the category in words, and has no event column", async () => {
    show(["MOD-03"]);
    const table = await screen.findByRole("table");
    expect(within(table).getByText("High")).toBeInTheDocument();
    expect(within(table).getByText("Sales & CRM")).toBeInTheDocument();
    expect(within(table).queryByText("HIGH")).not.toBeInTheDocument();
    expect(within(table).queryByText("sales")).not.toBeInTheDocument();
    expect(within(table).queryByRole("columnheader", { name: "Event" })).not.toBeInTheDocument();
    expect(within(table).queryByText(/Hr query/)).not.toBeInTheDocument();
  });

  it("uses Title Case on its buttons", async () => {
    show(["MOD-03"]);
    expect(await screen.findByRole("button", { name: "Mark All Read" })).toBeInTheDocument();
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("button", { name: "Mark Read" })).toBeInTheDocument();
  });

  it("sits under My Workspace and does not name an internal subsystem", async () => {
    const { container } = show(["MOD-03"]);
    await screen.findByRole("table");
    expect(container.querySelector("header")?.textContent).toMatch(/Hub › My Workspace/);
    expect(container.textContent).not.toMatch(/Watch-the-Watcher/);
  });

  it("offers no SMS column, and draws the grid with the Checkbox primitive", async () => {
    const user = userEvent.setup();
    show(["MOD-03"]);
    await user.click(await screen.findByRole("radio", { name: "Preferences" }));
    const tasksEmail = await screen.findByRole("checkbox", { name: "Email: Sales & CRM" });
    // The primitive is a Radix button carrying the checkbox role, not a bare input.
    expect(tasksEmail.tagName).toBe("BUTTON");
    expect(screen.queryByRole("columnheader", { name: "SMS" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /^SMS:/ })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "In-app: Security" })).toBeDisabled();
  });
});
