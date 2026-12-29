/**
 * Operating Standards: every list a form picks from, on one page (MOD-84).
 *
 * What this pins, against the real screen with only the socket faked: each list
 * has its address, everybody reads, and only a role with the right adds, edits or
 * deactivates. Deactivating asks first.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { choose } from "@/test/choose";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const server = vi.hoisted(() => ({ sent: [] as { path: string; body: unknown }[] }));
vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: async (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method) {
        server.sent.push({ path, body: init.body });
        return { ref_id: "new", ...(init.body as object) };
      }
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { OperatingStandardsPage } from "./operating-standards";

const ref = (id: string, kind: string, code: string, name_fr: string, name_en: string, extra = {}, more = {}) => ({
  ref_id: id, kind, code, name_fr, name_en, extra, sort_order: 10, is_system: true, is_active: true, ...more,
});
const LISTS: Record<string, unknown[]> = {
  CUSTOMS_REGIME: [
    ref("c1", "CUSTOMS_REGIME", "IM4", "Mise à la consommation", "Home Use", { camcis: "IMP", direction: "IMPORT", when_en: "The goods stay in the country." }),
    ref("c2", "CUSTOMS_REGIME", "EX2", "Exportation temporaire", "Temporary Export", { camcis: "EXT", direction: "EXPORT" }, { is_active: false }),
  ],
  INCOTERM: [ref("i1", "INCOTERM", "FOB", "Franco à bord", "Free On Board", { sea_only: true, when_en: "The buyer pays the sea freight." })],
  WEIGHT_UNIT: [ref("w1", "WEIGHT_UNIT", "LB", "livre (lb)", "pound (lb)", { kg: 0.45359237, symbol: "lb" })],
  CONTAINER_TYPE: [
    ref("t1", "CONTAINER_TYPE", "FT40HC", "40' HC", "40' High Cube", { teu: 2, size: "40HC", family: "DRY" }),
    ref("t2", "CONTAINER_TYPE", "LEGACY", "Ancien", "Old", {}, { is_system: false }),
  ],
  CLIENT_HEADING: [
    ref("h1", "CLIENT_HEADING", "FREIGHT", "Fret", "Freight"),
    ref("h2", "CLIENT_HEADING", "CUSTOMS", "Douane", "Customs", {}, { sort_order: 20 }),
  ],
};
const CARRIERS = [
  { rate_provider_id: "p1", kind: "SHIPPING_LINE", code: "MAERSK", name: "Maersk", carrier_code: "MAEU", country_code: "DK", is_active: true },
  { rate_provider_id: "p2", kind: "AIRLINE", code: "BRU", name: "Brussels Airlines", is_active: false },
];

function show(tab: string, actions: string[]) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-84"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-84": actions } },
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      <OperatingStandardsPage />
    </ShellContext.Provider>,
    {
      path: `/master/operating-standards?tab=${tab}`,
      routes: {
        "/financial-dictionary/refs": (path: string) => LISTS[new URLSearchParams(path.split("?")[1]).get("kind") || ""] ?? [],
        "/rate-providers": CARRIERS,
      },
    },
  );
}
/** The list as a computer draws it. The phone's cards are in the page too, hidden by the stylesheet. */
const table = async () => within(await screen.findByRole("table"));
const seen = async (words: string) => (await table()).findByText(words);
const btn = (name: string | RegExp) => {
  const all = screen.queryAllByRole("button", { name });
  return all[0] ?? null;
};

afterEach(cleanup);
beforeEach(() => { server.sent = []; });

describe("each list by its address", () => {
  it("opens the customs regimes with both codes, and when to use each", async () => {
    show("customs-regimes", []);
    expect(await screen.findByRole("heading", { level: 2, name: "Customs Regimes" })).toBeInTheDocument();
    const row = (await seen("Home Use")).closest("tr")!;
    for (const words of ["IMP", "IM4", "Mise à la consommation", "The goods stay in the country."]) expect(within(row).getByText(words)).toBeInTheDocument();
  });

  it("opens another list, and one that is not in the address leads to it", async () => {
    show("incoterms", []);
    const row = (await seen("Free On Board")).closest("tr")!;
    expect(within(row).getByText("Sea and Inland Waterway Only")).toBeInTheDocument();
  });

  it("shows what a unit weighs to the last figure", async () => {
    show("weight-units", []);
    const row = (await seen("pound (lb)")).closest("tr")!;
    expect(within(row).getByText("0.45359237")).toBeInTheDocument();
  });

  it("calls out a container type nobody gave a TEU", async () => {
    show("container-types", []);
    expect(await seen("no TEU")).toBeInTheDocument();
  });

  it("finds a regime by its old code, its new one, or a name without its accents", async () => {
    const user = userEvent.setup();
    show("customs-regimes", []);
    await seen("Home Use");
    const box = screen.getByRole("searchbox", { name: /Customs Regimes/ });
    for (const typed of ["im4", "imp", "mise a la"]) {
      await user.clear(box);
      await user.type(box, typed);
      expect(await seen("Home Use")).toBeInTheDocument();
      expect(screen.queryAllByText("Temporary Export")).toEqual([]);
    }
    await user.clear(box);
    await user.type(box, "zzz");
    expect(screen.getByText("Nothing matches “zzz”.")).toBeInTheDocument();
  });

  it("has no accessibility defect", async () => {
    const { container } = show("customs-regimes", ["create", "edit"]);
    await seen("Home Use");
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("everyone reads, and the right to change is its own", () => {
  it("a reader has no Add, no Edit and no Deactivate, on any kind of list", async () => {
    for (const [tab, name] of [["customs-regimes", "Home Use"], ["carriers", "Maersk"]]) {
      show(tab, []);
      await seen(name);
      expect(btn(/^New /)).toBeNull();
      expect(btn(/^Edit/)).toBeNull();
      expect(btn(/activate/i)).toBeNull();
      cleanup();
    }
  });

  it("`create` adds and `edit` changes, each only its own", async () => {
    show("incoterms", ["create"]);
    await seen("Free On Board");
    expect(btn("New Incoterm")).not.toBeNull();
    expect(btn("Edit: Free On Board")).toBeNull();
    cleanup();
    show("incoterms", ["edit"]);
    await seen("Free On Board");
    expect(btn("New Incoterm")).toBeNull();
    expect(btn("Edit: Free On Board")).not.toBeNull();
  });
});

describe("changing a list", () => {
  it("asks before it deactivates, and does not before it brings one back", async () => {
    const user = userEvent.setup();
    show("customs-regimes", ["edit"]);
    await seen("Home Use");
    await user.click(btn("Deactivate: Home Use")!);
    const dialog = await screen.findByRole("dialog", { name: "Deactivate Home Use?" });
    await user.click(within(dialog).getByRole("button", { name: /cancel/i }));
    expect(server.sent).toEqual([]);
    await user.click(btn("Deactivate: Home Use")!);
    await user.click(within(await screen.findByRole("dialog", { name: "Deactivate Home Use?" })).getByRole("button", { name: "Deactivate" }));
    await waitFor(() => expect(server.sent).toEqual([{ path: "/financial-dictionary/refs/c1", body: { is_active: false } }]));
    await user.click(btn("Activate: Temporary Export")!);
    await waitFor(() => expect(server.sent[1]).toEqual({ path: "/financial-dictionary/refs/c2", body: { is_active: true } }));
  });

  it("a carrier says what stops when it is deactivated (services audit D2)", async () => {
    const user = userEvent.setup();
    show("carriers", ["edit"]);
    await seen("Maersk");
    await user.click(btn("Deactivate: Maersk")!);
    const dialog = await screen.findByRole("dialog", { name: "Deactivate Maersk?" });
    expect(within(dialog).getByText("New costings stop using its rates. Costings already made keep their figures.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Deactivate" }));
    await waitFor(() => expect(server.sent).toEqual([{ path: "/rate-providers/p1", body: { is_active: false } }]));
  });

  it("adds a carrier of the kind chosen, and an edit leaves its kind and code alone", async () => {
    const user = userEvent.setup();
    show("carriers", ["create", "edit"]);
    await seen("Maersk");
    await user.click(btn("New Carrier or Authority")!);
    let box = await screen.findByRole("dialog", { name: "New Carrier or Authority" });
    choose(within(box).getByRole("combobox", { name: "Kind" }), "RAIL");
    await user.type(within(box).getByRole("textbox", { name: /^Name/ }), "Camrail");
    await user.click(within(box).getByRole("button", { name: "Add to the List" }));
    await waitFor(() => expect(server.sent).toEqual([{ path: "/rate-providers", body: { kind: "RAIL", code: "CAMRAIL", name: "Camrail", carrier_code: null, country_code: null } }]));

    await user.click(btn("Edit: Maersk")!);
    box = await screen.findByRole("dialog", { name: "Edit Carrier or Authority" });
    expect(within(box).getByRole("textbox", { name: /^Code/ })).toBeDisabled();
    await user.type(within(box).getByRole("textbox", { name: /^Name/ }), " Line");
    await user.click(within(box).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(server.sent[1]).toEqual({ path: "/rate-providers/p1", body: { name: "Maersk Line", carrier_code: "MAEU", country_code: "DK" } }));
  });

  it("moves a client heading, the one list whose order a client reads", async () => {
    const user = userEvent.setup();
    show("client-headings", ["edit"]);
    await seen("Freight");
    await user.click(btn("Move Down: Freight")!);
    await waitFor(() => expect(server.sent).toEqual([
      { path: "/financial-dictionary/refs/h2", body: { sort_order: 10 } },
      { path: "/financial-dictionary/refs/h1", body: { sort_order: 20 } },
    ]));
    cleanup();
    show("customs-regimes", ["edit"]);
    await seen("Home Use");
    expect(btn(/^Move /)).toBeNull();
  });
});
