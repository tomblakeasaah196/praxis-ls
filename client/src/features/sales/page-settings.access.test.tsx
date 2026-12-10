/**
 * SET-08 and SET-09 (owner decisions of 10/12/2026): the default margin and
 * the default sales owner left Settings for a settings button on the page each
 * one governs. Only a person who may APPROVE there sees the button:
 *
 *   Quotations  MOD-27 `approve`  (PUT /quotations/settings)
 *   Leads       MOD-20 `approve`  (PUT /leads/settings)
 *
 * and the dialog behind it saves to that page's own endpoint, in the shared
 * shape the route parses with.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

type Call = { path: string; method: string; body: unknown };
const state = vi.hoisted(() => ({ calls: [] as { path: string; method: string; body: unknown }[], routes: {} as Record<string, unknown> }));

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const tenant = async (path: string, o: { method?: string; body?: unknown } = {}) => {
    const method = o.method || "GET";
    state.calls.push({ path, method, body: o.body });
    const bare = path.split("?")[0];
    const exact = state.routes[`${method} ${bare}`];
    if (exact !== undefined) return exact;
    return method === "GET" ? (state.routes[bare] ?? []) : {};
  };
  const paged = async (p: string) => ({ data: await tenant(p), total: 0, limit: null, offset: null, hasMore: false, meta: null });
  return { ...actual, tenant, api: tenant, tenantPaged: paged, apiPaged: paged };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { QuotationsPage } from "@/features/commercial/quotations";
import { LeadsPage } from "./leads";

function withAccess(ui: React.ReactElement, actions: NavAccess["actions"], path: string) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-20", "MOD-27"], groups: [], byGroup: {}, isCeo: false, version: "v", actions },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      {ui}
    </ShellContext.Provider>,
    { path },
  );
}

const writes = (path: string): Call[] => state.calls.filter((c) => c.method === "PUT" && c.path === path);

beforeEach(() => {
  state.calls.length = 0;
  state.routes = {
    "/quotations/settings": { enabled: true, target_margin_percent: 20 },
    "PUT /quotations/settings": { enabled: false, target_margin_percent: 20 },
    "/leads/settings": { user_id: "u-ada", name: "Ada Mbarga", active: true },
    "PUT /leads/settings": { user_id: null, name: null, active: false },
  };
});

describe("Quotations: the default margin (SET-08)", () => {
  it("draws no settings button for a role that cannot approve quotations", async () => {
    withAccess(<QuotationsPage />, { "MOD-27": ["view", "create", "edit"] }, "/sales/quotations");
    expect(await screen.findByRole("heading", { name: /Quotations/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quotation Settings" })).not.toBeInTheDocument();
  });

  it("ignores ?settings=open for a role that cannot approve", async () => {
    withAccess(<QuotationsPage />, { "MOD-27": ["view"] }, "/sales/quotations?settings=open");
    expect(await screen.findByRole("heading", { name: /Quotations/ })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/quotations/settings")).toBe(false);
  });

  it("an approver switches the margin off and saves it to the Quotations endpoint", async () => {
    const user = userEvent.setup();
    withAccess(<QuotationsPage />, { "MOD-27": ["view", "approve"] }, "/sales/quotations");
    await user.click(await screen.findByRole("button", { name: "Quotation Settings" }));
    const toggle = await screen.findByRole("switch", { name: "Apply a Default Margin" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("textbox", { name: /Margin on the Price/ })).toHaveValue("20");
    await user.click(toggle);
    expect(screen.queryByRole("textbox", { name: /Margin on the Price/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes("/quotations/settings")).toHaveLength(1));
    // OFF keeps the percentage, so switching it back on restores it.
    expect(writes("/quotations/settings")[0].body).toEqual({ enabled: false, target_margin_percent: 20 });
  });

  it("refuses a margin of 100 % before it reaches the server", async () => {
    const user = userEvent.setup();
    withAccess(<QuotationsPage />, { "MOD-27": ["approve"] }, "/sales/quotations?settings=open");
    const input = await screen.findByRole("textbox", { name: /Margin on the Price/ });
    fireEvent.change(input, { target: { value: "100" } });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "12,5" } });
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes("/quotations/settings")).toHaveLength(1));
    expect(writes("/quotations/settings")[0].body).toEqual({ enabled: true, target_margin_percent: 12.5 });
  });
});

describe("Leads: the default sales owner (SET-09)", () => {
  it("draws no settings button for a role that cannot approve leads", async () => {
    withAccess(<LeadsPage />, { "MOD-20": ["view", "create", "edit"] }, "/sales/leads");
    expect(await screen.findByRole("button", { name: "Capture Lead" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Lead Settings" })).not.toBeInTheDocument();
  });

  it("an approver clears the owner and saves it to the Leads endpoint", async () => {
    const user = userEvent.setup();
    withAccess(<LeadsPage />, { "MOD-20": ["view", "approve"] }, "/sales/leads");
    await user.click(await screen.findByRole("button", { name: "Lead Settings" }));
    expect(await screen.findByText("Ada Mbarga")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes("/leads/settings")).toHaveLength(1));
    expect(writes("/leads/settings")[0].body).toEqual({ user_id: null });
  });

  it("says so when the saved owner can no longer sign in", async () => {
    state.routes["/leads/settings"] = { user_id: "u-gone", name: "Old Hand", active: false };
    const user = userEvent.setup();
    withAccess(<LeadsPage />, { "MOD-20": ["approve"] }, "/sales/leads");
    await user.click(await screen.findByRole("button", { name: "Lead Settings" }));
    expect(await screen.findByText(/can no longer sign in/)).toBeInTheDocument();
  });
});
