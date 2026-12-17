/**
 * CRM-02, ENG-07: Leads opened on My Next Steps, which was empty for the CEO,
 * and read as "no leads at all" while All Open had them. It now always opens on
 * All (the pipeline), Mine is one click, and an empty view counts the others.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { emptyViewHint, otherLeadViews } from "./leads-view-memory";

const state = vi.hoisted(() => ({ totals: {} as Record<string, number>, asked: [] as string[] }));

vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const row = (i: number) => ({
    lead_id: `l${i}`, company_name: `Company ${i}`, is_client: false, status: "OPEN",
    next_step_due_at: null, next_step_action: null, open_value: 0, open_currency: "XAF",
  });
  const tenantPaged = async (path: string) => {
    if (path.startsWith("/leads?")) {
      const p = new URLSearchParams(path.split("?")[1]);
      const view = p.get("view") || "";
      state.asked.push(view);
      const total = state.totals[view] ?? 0;
      const limit = Number(p.get("limit") || 50);
      return {
        data: Array.from({ length: Math.min(total, limit) }, (_, i) => row(i)),
        total, limit, offset: 0, hasMore: false,
        meta: { tiles: { due_today: 0, overdue: 0, open_value: null, money_visible: false } },
      };
    }
    return { data: [], total: 0, limit: null, offset: null, hasMore: false, meta: null };
  };
  const tenant = async () => ({});
  return { ...actual, tenant, api: tenant, tenantPaged, apiPaged: tenantPaged };
});

import { LeadsPage } from "./leads";

function renderLeads() {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-20"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-20": ["view", "create"] } },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <LeadsPage />
    </ShellContext.Provider>,
    { path: "/sales/leads" },
  );
}

beforeEach(() => {
  localStorage.clear();
  state.totals = {};
  state.asked = [];
});

describe("the view Leads opens on (CRM-02, ENG-07)", () => {
  it("is All, every time, even after another view was chosen", async () => {
    state.totals = { open: 3, prospects: 2 };
    const user = userEvent.setup();
    const first = renderLeads();
    await waitFor(() => expect(state.asked[0]).toBe("open"));
    await user.click(await screen.findByRole("radio", { name: "Prospects" }));
    first.unmount();
    state.asked = [];
    renderLeads();
    await waitFor(() => expect(state.asked[0]).toBe("open"));
  });

  it("offers All, Mine, Prospects and Clients as chips; Archived is under More Views", async () => {
    state.totals = { open: 1 };
    renderLeads();
    for (const name of ["All", "Mine", "Prospects", "Clients"]) {
      expect(await screen.findByRole("radio", { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole("radio", { name: "Archived" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More Views" })).toBeInTheDocument();
  });
});

describe("an empty view says where the companies are (CRM-02)", () => {
  it("names the other views' counts and switches in one click", async () => {
    state.totals = { mine: 0, open: 3, prospects: 2, clients: 1 };
    const user = userEvent.setup();
    renderLeads();
    await user.click(await screen.findByRole("radio", { name: "Mine" }));
    expect(await screen.findByText("Nothing in Mine")).toBeInTheDocument();
    expect(screen.getByText("3 in All, 2 in Prospects, 1 in Clients.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show All" }));
    expect((await screen.findAllByText("Company 0")).length).toBeGreaterThan(0);
  });

  it("keeps the ordinary empty state when every view is empty", async () => {
    renderLeads();
    expect(await screen.findByText("The pipeline is empty")).toBeInTheDocument();
    expect(screen.queryByText(/^Nothing in /)).not.toBeInTheDocument();
  });

  it("a narrower view with nothing anywhere says so, and offers Capture Lead rather than another empty list", async () => {
    const user = userEvent.setup();
    renderLeads();
    await user.click(await screen.findByRole("radio", { name: "Mine" }));
    expect(await screen.findByText("Nothing in Mine")).toBeInTheDocument();
    expect(screen.getByText("No companies in any view yet.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Capture Lead" }).length).toBe(2); // the header's and the empty view's
    expect(screen.queryByRole("button", { name: "Show All" })).not.toBeInTheDocument();
  });

  it("points at All first, and never at Archived", () => {
    expect(otherLeadViews("mine", ["mine", "open", "prospects", "clients", "archived"])).toEqual(["open", "prospects", "clients"]);
    expect(emptyViewHint("prospects", { open: 0, clients: 4 }, ["open", "mine", "clients"])).toEqual(
      expect.objectContaining({ switchTo: "clients", hint: "4 in Clients." }),
    );
    expect(emptyViewHint("mine", { open: 0 }, ["open"])).toBeNull();
  });
});
