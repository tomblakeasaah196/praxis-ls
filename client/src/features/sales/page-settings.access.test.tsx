/**
 * SET-08 and SET-09 (owner decisions of 10/12/2026): a setting that governs a
 * page left Settings for a button on it. Only a person who may APPROVE what the
 * button opens sees it:
 *
 *   Quotations  MOD-27 `approve`   (PUT /quotations/settings)
 *   Leads       MOD-00A `approve`  (Task Settings, LED-09: who a new lead is
 *               sent to; it replaced the default sales owner)
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { workspaceTask } from "@shared";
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
    "/quotations/settings": { terms_en: "Payment on receipt.", terms_fr: null },
    "PUT /quotations/settings": { terms_en: "Payment on receipt.", terms_fr: "Paiement à réception." },
    "/workspace/task-settings": {
      senders: [], default_senders: [],
      kinds: Object.fromEntries(workspaceTask.AUTO_KINDS.map((k) => [k, { on: true, receivers: "TEAM", people: [], priority: "HIGH" }])),
    },
  };
});

describe("Quotations: the standard terms (owner, 17/12/2026)", () => {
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

  it("an approver writes the French standard terms and saves both to the Quotations endpoint", async () => {
    const user = userEvent.setup();
    withAccess(<QuotationsPage />, { "MOD-27": ["view", "approve"] }, "/sales/quotations");
    await user.click(await screen.findByRole("button", { name: "Quotation Settings" }));
    const en = await screen.findByRole("textbox", { name: /Standard Terms in English/ });
    expect(en).toHaveValue("Payment on receipt.");
    fireEvent.change(screen.getByRole("textbox", { name: /Standard Terms in French/ }), { target: { value: "Paiement à réception." } });
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes("/quotations/settings")).toHaveLength(1));
    expect(writes("/quotations/settings")[0].body).toEqual({ terms_en: "Payment on receipt.", terms_fr: "Paiement à réception." });
  });

  it("offers no default margin any more (E2E-08)", async () => {
    withAccess(<QuotationsPage />, { "MOD-27": ["approve"] }, "/sales/quotations?settings=open");
    await screen.findByRole("textbox", { name: /Standard Terms in English/ });
    expect(screen.queryByRole("switch", { name: "Apply a Default Margin" })).not.toBeInTheDocument();
  });
});

describe("Leads: who a new lead is sent to (LED-09)", () => {
  it("draws no settings button for a role that cannot approve in My Workspace, whatever it holds on leads", async () => {
    withAccess(<LeadsPage />, { "MOD-20": ["view", "create", "edit", "approve"], "MOD-00A": ["view", "edit"] }, "/sales/leads");
    expect(await screen.findByRole("button", { name: "Capture Lead" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Task Settings" })).not.toBeInTheDocument();
  });

  it("an approver opens Task Settings from here, on the new lead's own line", async () => {
    const user = userEvent.setup();
    withAccess(<LeadsPage />, { "MOD-20": ["view"], "MOD-00A": ["approve"] }, "/sales/leads");
    await user.click(await screen.findByRole("button", { name: "Task Settings" }));
    expect(await screen.findByRole("listitem", { name: "New Lead" })).toBeInTheDocument();
  });
});
