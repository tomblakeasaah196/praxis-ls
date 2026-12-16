/**
 * Expense Rates: the Master Data services audit (15/12/2026).
 *
 *   X-01   the rail is the whole dictionary a page at a time, with its total,
 *          and a ?focus line past the first page still opens;
 *   X-02   a search that leaves the open line out opens the first result;
 *   ER-04  Deactivate asks first and names what stops (decision D2);
 *   ER-05  a rate set for later shows in its cell;
 *   ER-06  an Any Type column, and an Other tab;
 *   ER-07  a tab with several kinds asks which; Authorities adds an authority;
 *   ER-08  a carrier added in the dialog shows on the tab at once;
 *   ER-10  the VAT review asks only an editor to set a rate again;
 *   ER-14  labels, not codes, under the name and over the columns;
 *   D7     the Import action, for a role that may create rates.
 *
 * The real screen; only the socket is faked.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const server = vi.hoisted(() => ({
  pagedCalls: [] as string[],
  patches: [] as { path: string; body: unknown }[],
  lines: [] as Record<string, unknown>[],
  total: 0,
  providerReads: 0,
}));

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: async (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method === "PATCH") {
        server.patches.push({ path, body: init.body });
        return {};
      }
      if (init?.method === "POST" && path === "/rate-providers") {
        server.patches.push({ path, body: init.body });
        return {};
      }
      if (path === "/rate-providers?active=true") server.providerReads += 1;
      return base.tenant(path);
    },
    tenantPaged: async (path: string) => {
      if (path.startsWith("/financial-dictionary?")) {
        server.pagedCalls.push(path);
        const q = new URLSearchParams(path.split("?")[1]).get("q");
        const rows = q
          ? server.lines.filter((l) => String(l.label_en).toLowerCase().includes(q.toLowerCase()))
          : server.lines;
        return { data: rows, total: q ? rows.length : server.total };
      }
      return base.tenantPaged(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ExpenseRatesPage } from "./expense-rates";

const line = (id: string, code: string, label: string, extra: Record<string, unknown> = {}) => ({
  dictionary_item_id: id,
  code,
  label_fr: label,
  label_en: label,
  direction: "EXPENSE",
  category: "ASSET",
  subcategory: "BANK_FINANCE",
  is_active: true,
  currency: "XAF",
  varies_by_equipment: false,
  pricing_mode: "FLAT",
  ...extra,
});
const provider = (id: string, name: string, kind = "SHIPPING_LINE", active = true) => ({
  rate_provider_id: id,
  kind,
  code: name.toUpperCase(),
  name,
  is_active: active,
});
const history = (series: unknown[] = []) => ({
  item: { dictionary_item_id: "x", code: "x", currency: "XAF" },
  series,
});

afterEach(cleanup);
beforeEach(() => {
  server.pagedCalls = [];
  server.patches = [];
  server.lines = [line("di1", "#E001", "Quay Fees"), line("di2", "#E002", "THC Import")];
  server.total = 215;
  server.providerReads = 0;
});

function renderAs(
  actions: string[] | undefined,
  routes: Record<string, unknown> = {},
  path = "/master/expense-rates",
) {
  const ui = <ExpenseRatesPage />;
  return renderScreen(
    actions ? (
      <ShellContext.Provider
        value={{
          access: {
            modules: ["MOD-10"],
            groups: [],
            byGroup: {},
            isCeo: false,
            version: "v",
            actions: { "MOD-10": actions },
          },
          ready: true,
          resolved: true,
          prefs: EMPTY_SHELL_PREFS,
          setPrefs: () => {},
          grantNotice: null,
          dismissGrantNotice: () => {},
        }}
      >
        {ui}
      </ShellContext.Provider>
    ) : (
      ui
    ),
    {
      path,
      routes: {
        "/financial-dictionary/di1/rate-history": history(),
        "/financial-dictionary/di2/rate-history": history(),
        "/financial-dictionary/refs": [],
        "/rate-providers": [provider("p1", "Maersk")],
        "/expense-rates/vat-review": { count: 0, rates: [] },
        ...routes,
      },
    },
  );
}

const heading = (re: RegExp) => screen.findByRole("heading", { level: 2, name: re });

describe("X-01: the rail is paged from the server", () => {
  it("asks for a page, shows the true total, and steps to the next page", async () => {
    const user = userEvent.setup();
    renderAs(undefined);
    await heading(/quay fees/i);
    expect(server.pagedCalls[0]).toMatch(/limit=50/);
    expect(server.pagedCalls[0]).toMatch(/offset=0/);
    expect(screen.getByText(/215/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /next/i }));
    await waitFor(() => expect(server.pagedCalls.some((p) => /offset=50/.test(p))).toBe(true));
  });

  it("opens a ?focus line that is not on the page", async () => {
    renderAs(
      undefined,
      {
        "/financial-dictionary/di9": line("di9", "#E160", "Storage Far Down"),
        "/financial-dictionary/di9/rate-history": history(),
      },
      "/master/expense-rates?focus=di9",
    );
    expect(await heading(/storage far down/i)).toBeInTheDocument();
  });
});

describe("X-02: a search that leaves the open line out opens the first result", () => {
  it("moves the pane to the result", async () => {
    const user = userEvent.setup();
    renderAs(undefined);
    await heading(/quay fees/i);
    await user.type(screen.getByRole("searchbox", { name: /search lines/i }), "THC");
    expect(await heading(/thc import/i)).toBeInTheDocument();
  });
});

describe("ER-14: labels, not codes", () => {
  it("names the category in words and drops the hard-coded default currency", async () => {
    renderAs(undefined);
    await heading(/quay fees/i);
    expect(screen.getByText("Asset · Bank finance")).toBeInTheDocument();
    expect(screen.queryByText(/default currency/i)).toBeNull();
  });

  it("heads the per-type columns with the type's name, after an Any Type column (ER-06)", async () => {
    const user = userEvent.setup();
    server.lines = [line("di1", "#E001", "Quay Fees", { varies_by_equipment: true })];
    renderAs(undefined, {
      "/financial-dictionary/refs": [
        { ref_id: "t20", kind: "CONTAINER_TYPE", code: "FT20", name_en: "20'", name_fr: "20'" },
      ],
    });
    await heading(/quay fees/i);
    // The standard grid carries the any-type rate as its first row.
    expect(screen.getByRole("cell", { name: "Any Type" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^sea carriers$/i }));
    const table = await screen.findByRole("table");
    const heads = within(table).getAllByRole("columnheader").map((h) => h.textContent);
    expect(heads).toEqual(["Carrier", "Any Type", "20'"]);
  });

  it("names a lower-case stored category too, as the data holds it", async () => {
    // The seeded lines store "disbursement"; the upper-case fixture above hid
    // that the header printed it as stored.
    server.lines = [line("di1", "#D081", "Ocean Freight", { category: "disbursement", subcategory: "OCEAN_FREIGHT" })];
    renderAs(undefined);
    await heading(/ocean freight/i);
    expect(screen.getByText("Disbursement · Ocean freight")).toBeInTheDocument();
  });

  it("names each rate cell by carrier and container type for a screen reader", async () => {
    const user = userEvent.setup();
    server.lines = [line("di1", "#E001", "Quay Fees", { varies_by_equipment: true })];
    renderAs(["view", "create", "edit"], {
      "/financial-dictionary/refs": [
        { ref_id: "t20", kind: "CONTAINER_TYPE", code: "FT20", name_en: "20'", name_fr: "20'" },
      ],
    });
    await heading(/quay fees/i);
    expect(screen.getByRole("button", { name: "20': Set" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^sea carriers$/i }));
    expect(await screen.findByRole("button", { name: "Maersk, 20': Set" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Maersk, Any Type: Set" })).toBeInTheDocument();
  });
});

describe("ER-18: Rate History opens the line's history", () => {
  it("links to the dictionary line on its Cost & Evolution tab", async () => {
    renderAs(undefined, { "/financial-dictionary/di1": line("di1", "#E001", "Quay Fees") }, "/master/expense-rates?focus=di1");
    await heading(/quay fees/i);
    const link = await screen.findByRole("link", { name: "Rate History" });
    // It opened the line's Overview, where no rate is drawn.
    expect(link.getAttribute("href")).toBe("/master/financial-dictionary?focus=di1&tab=Cost%20%26%20evolution");
  });
});

describe("ER-05: a rate set for later shows in its cell", () => {
  it("draws the day it starts beside today's figure", async () => {
    renderAs(undefined, {
      "/financial-dictionary/di1/rate-history": history([
        {
          key: "|",
          rate_provider_id: null,
          container_type_ref_id: null,
          currency: "XAF",
          points: [],
          current: { expense_rate_id: "r1", rate: 5000, currency: "XAF", effective_from: "2026-01-01", in_force: true, superseded: true },
          upcoming: { expense_rate_id: "r2", rate: 6000, currency: "XAF", effective_from: "2027-01-01", in_force: false, superseded: false },
          trend: null,
        },
      ]),
    });
    await heading(/quay fees/i);
    // dateFmt is the product's day-first display ("01 Jan 2027").
    expect(screen.getByText(/From 01 Jan 2027: 6\D?000/)).toBeInTheDocument();
    // Found filming the services video: in a narrow 20' column the figure and the day broke over four lines
    // ("1,720,000" / "XAF", "Jan" / "2027"). Their spaces do not break; the sentence still wraps between them.
    const next = screen.getByText(/^From 01\sJan\s2027/, { normalizer: (t) => t });
    expect(next.textContent).toMatch(/01\u00a0Jan\u00a02027/);
    expect(next.textContent).toMatch(/000\u00a0XAF$/);
    expect(next.textContent).toMatch(/^From 01/);
  });
});

describe("ER-06 and ER-07: every kind has a tab, and adding names the kind", () => {
  it("has an Other tab", async () => {
    renderAs(undefined);
    await heading(/quay fees/i);
    expect(screen.getByRole("button", { name: /^other$/i })).toBeInTheDocument();
  });

  it("asks which kind on Land, and adds an authority on Authorities", async () => {
    const user = userEvent.setup();
    renderAs(["create"]);
    await heading(/quay fees/i);
    await user.click(screen.getByRole("button", { name: /^land$/i }));
    await user.click(await screen.findByRole("button", { name: /^add carrier$/i }));
    const kind = screen.getByRole("combobox", { name: /kind/i });
    expect(within(kind).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Haulier", "Rail Operator", "Barge Operator", "Courier",
    ]);
    await user.selectOptions(kind, "RAIL");
    await user.type(screen.getByRole("textbox", { name: /^code$/i }), "CAMRAIL");
    await user.type(screen.getByRole("textbox", { name: /^name$/i }), "Camrail");
    await user.click(screen.getByRole("button", { name: /^add$/i }));
    await waitFor(() => expect(server.patches.at(-1)?.body).toMatchObject({ kind: "RAIL", code: "CAMRAIL" }));

    await user.click(screen.getByRole("button", { name: /^authorities$/i }));
    expect(await screen.findByRole("button", { name: /^add authority$/i })).toBeInTheDocument();
  });
});

describe("ER-08: the tabs read the carriers again after a change", () => {
  it("a carrier added in Carriers & Authorities is read again for the tabs", async () => {
    const user = userEvent.setup();
    renderAs(["create", "edit"]);
    await heading(/quay fees/i);
    const before = server.providerReads;
    await user.click(screen.getByRole("button", { name: /carriers & authorities/i }));
    await user.click(await screen.findByRole("button", { name: /^add new$/i }));
    await user.type(screen.getByRole("textbox", { name: /^code$/i }), "ONE");
    await user.type(screen.getByRole("textbox", { name: /^name$/i }), "Ocean Network Express");
    await user.click(screen.getByRole("button", { name: /^add$/i }));
    await waitFor(() => expect(server.providerReads).toBeGreaterThan(before));
  });
});

describe("ER-04: Deactivate asks first (decision D2)", () => {
  it("names what stops, and a cancel changes nothing", async () => {
    const user = userEvent.setup();
    renderAs(["edit"]);
    await heading(/quay fees/i);
    await user.click(screen.getByRole("button", { name: /carriers & authorities/i }));
    await user.click(await screen.findByRole("button", { name: /^deactivate$/i }));
    const dialog = await screen.findByRole("dialog", { name: /deactivate maersk/i });
    expect(within(dialog).getByText("New costings stop using its rates. Costings already made keep their figures.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /cancel/i }));
    expect(server.patches).toEqual([]);

    await user.click(screen.getByRole("button", { name: /^deactivate$/i }));
    const again = await screen.findByRole("dialog", { name: /deactivate maersk/i });
    await user.click(within(again).getByRole("button", { name: /^deactivate$/i }));
    await waitFor(() => expect(server.patches).toEqual([{ path: "/rate-providers/p1", body: { is_active: false } }]));
  });
});

describe("ER-10: the VAT review asks only an editor to set a rate again", () => {
  const REVIEW = {
    count: 1,
    rates: [{
      expense_rate_id: "r1", dictionary_item_id: "di1", rate: 72700, currency: "XAF",
      effective_from: "2026-01-01", note: "TTC", item_code: "#E001", item_label_fr: "Frais",
      item_label_en: "Quay Fees", is_disbursement: false, provider_name: null, container_type_code: null,
    }],
  };
  it("a reader is told what happened, not to set it again", async () => {
    renderAs([], { "/expense-rates/vat-review": REVIEW });
    await heading(/quay fees/i);
    expect(await screen.findByText("They are stored and costed as HT and were not changed.")).toBeInTheDocument();
    expect(screen.queryByText(/set it again/i)).toBeNull();
  });
  it("an editor is asked to", async () => {
    renderAs(["edit"], { "/expense-rates/vat-review": REVIEW });
    expect(await screen.findByText(/set it again/i)).toBeInTheDocument();
  });
});

describe("D7: the Import action", () => {
  it("is offered to a role that may create rates, and not to a reader", async () => {
    const user = userEvent.setup();
    renderAs(["create"]);
    await heading(/quay fees/i);
    await user.click(screen.getByRole("button", { name: /more actions/i }));
    await user.click(await screen.findByRole("menuitem", { name: /^import$/i }));
    expect(await screen.findByRole("dialog", { name: /import expense rates/i })).toBeInTheDocument();

    cleanup();
    renderAs([]);
    await heading(/quay fees/i);
    expect(screen.queryByRole("button", { name: /more actions/i })).toBeNull();
  });
});
