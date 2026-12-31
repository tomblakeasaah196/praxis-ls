/**
 * The Financial Dictionary's rail and dossier (services audit X-01, FD-08,
 * FD-11).
 *
 *   - X-01: the rail reads the server a page at a time (limit/offset), says
 *     how many lines there are, and pages with <Pagination>.
 *   - FD-08: "Show Inactive" asks the server for retired lines too and marks
 *     them; Deactivate asks first, naming what uses the line.
 *   - FD-11: a usage tile opens only for a reader who holds its module.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const patches: { path: string; body?: unknown }[] = [];
vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method === "PATCH" || init?.method === "PUT") {
        patches.push({ path, body: init.body });
        return Promise.resolve({});
      }
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import * as apiClient from "@/lib/api-client";
import { FinancialDictionaryPage } from "./financial-dictionary";

const line = (n: number, over: Record<string, unknown> = {}) => ({
  dictionary_item_id: `di${n}`,
  code: `#E${String(n).padStart(3, "0")}`,
  label_fr: `Ligne ${n}`,
  label_en: `Line ${n}`,
  direction: "EXPENSE",
  category: "service",
  applicability_mode: "ANY_OPERATIONS",
  is_active: true,
  currency: "XAF",
  posting_rules: [],
  service_tiers: [],
  ...over,
});

const DOSSIER = {
  item: line(1),
  posting_rules: [],
  service_tiers: [],
  usage: {
    costing_lines: 4,
    cash_request_lines: 2,
    purchase_order_items: 1,
    invoice_lines: 3,
    supplier_invoice_lines: 0,
    cost_entries: 0,
    expense_rates: 0,
  },
  compliance: {
    requires_justification: false,
    receipt_requirement: "NOT_REQUIRED",
    proof_source: null,
    is_disbursement: false,
    disbursement_vat_transparent: false,
    needs_attention: false,
  },
  capabilities: { edit_rates: false },
};

let listPaths: string[] = [];
beforeEach(() => {
  listPaths = [];
  patches.length = 0;
  vi.spyOn(apiClient, "tenantPaged").mockImplementation((async (path: string) => {
    if (!path.startsWith("/financial-dictionary?")) {
      return { data: [], total: 0, limit: 20, offset: 0, hasMore: false, meta: null };
    }
    listPaths.push(path);
    const inactive = path.includes("include_inactive=true");
    const offset = Number(new URLSearchParams(path.split("?")[1]).get("offset") || 0);
    const rows = inactive
      ? [line(1), line(2, { is_active: false, label_en: "Retired Line" })]
      : Array.from({ length: 50 }, (_, i) => line(offset + i + 1));
    return { data: rows, total: inactive ? 2 : 120, limit: 50, offset, hasMore: !inactive, meta: null };
  }) as typeof apiClient.tenantPaged);
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

function mount(modules: string[] = ["MOD-05"]) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules,
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          actions: { "MOD-05": ["view", "create", "edit"] },
        },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <FinancialDictionaryPage />
    </ShellContext.Provider>,
    {
      path: "/master/financial-dictionary?focus=di1",
      routes: {
        "/financial-dictionary/di1/360": DOSSIER,
        "/financial-dictionary/di1": line(1),
        "/financial-dictionary/refs": [],
      },
    },
  );
}

describe("Financial Dictionary rail, services audit", () => {
  it("X-01: reads a page at a time and pages with Pagination", async () => {
    const user = userEvent.setup();
    mount();
    expect((await screen.findAllByText("Line 50")).length).toBeGreaterThan(0);
    expect(listPaths[0]).toMatch(/limit=50&offset=0/);
    const nav = screen.getByRole("navigation", { name: /pagination/i });
    await user.click(within(nav).getByRole("button", { name: /next/i }));
    await waitFor(() => expect(listPaths.some((p) => /offset=50/.test(p))).toBe(true));
    expect((await screen.findAllByText("Line 51")).length).toBeGreaterThan(0);
  });

  it("FD-08: Show Inactive asks for retired lines and marks them", async () => {
    const user = userEvent.setup();
    mount();
    await screen.findAllByText("Line 50");
    await user.click(screen.getByLabelText("Show Inactive"));
    await waitFor(() => expect(listPaths.some((p) => p.includes("include_inactive=true"))).toBe(true));
    const retired = (await screen.findByText("Retired Line")).closest("button, a, li") as HTMLElement;
    expect(within(retired).getByText("Inactive")).toBeInTheDocument();
  });

  it("FD-08: Deactivate asks first and names what uses the line", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole("button", { name: "Deactivate" }));
    expect(await screen.findByText("Deactivate this line?")).toBeInTheDocument();
    expect(screen.getByText(/It is on 4 costing lines, 2 payment request lines, 3 invoice lines and 1 purchase order lines/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep It Active" }));
    expect(patches).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Deactivate" }));
    await user.click(await screen.findByRole("button", { name: "Deactivate Line" }));
    await waitFor(() => expect(patches[0]).toMatchObject({ path: "/financial-dictionary/di1", body: { is_active: false } }));
  });

  it("FD-11: a usage tile opens only with its module", async () => {
    mount(["MOD-05", "MOD-46"]);
    expect(await screen.findByRole("button", { name: /^open costings/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^open purchase orders/i })).not.toBeInTheDocument();
    expect(screen.getByText("Purchase Orders")).toBeInTheDocument();
  });
});
