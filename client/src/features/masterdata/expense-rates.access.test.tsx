/**
 * Expense Rates · a write control is drawn only for a role that holds the
 * grant its route checks (MOD-10).
 *
 * THE GAP. Every rate cell was a button that opened "Set rate", "Apply one rate
 * to all…" and "+ Add carrier" were offered under every grid, for a role that
 * could read the rates and not change them. The server refused the save after
 * the form was filled in. The carriers themselves are a list of Operating
 * Standards since 29/12/2026, so adding one is a right of its own (MOD-84).
 *
 * What this pins, against the real screen with only the socket faked:
 *   - View only: a rate is plain text (no button, no "Set"), and there is no
 *     Apply to all or Add carrier anywhere;
 *   - `edit`: rate cells open Set rate and Apply to all returns; adding a
 *     carrier does not;
 *   - `create` on MOD-84: adding a carrier comes back, setting a rate does not;
 *   - the gear opens the list, and is not drawn for a role that cannot read it;
 *   - an API with no `actions` offers everything (absent means unknown).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ExpenseRatesPage } from "./expense-rates";

afterEach(cleanup);

const ITEM = {
  dictionary_item_id: "di1",
  code: "#E001",
  label_fr: "Frais de quai",
  label_en: "Quay Fees",
  direction: "EXPENSE",
  category: "expense",
  subcategory: "PORT",
  is_active: true,
  currency: "XAF",
  varies_by_equipment: false,
  pricing_mode: "FLAT",
};
const carrier = (id: string, name: string) => ({
  rate_provider_id: id,
  kind: "SHIPPING_LINE",
  code: name.toUpperCase(),
  name,
  is_active: true,
});
const HISTORY = {
  item: { dictionary_item_id: "di1", code: "#E001", currency: "XAF" },
  series: [
    {
      key: "default",
      rate_provider_id: null,
      container_type_ref_id: null,
      currency: "XAF",
      points: [],
      current: {
        rate: 5000,
        currency: "XAF",
        effective_from: "2026-01-01",
        effective_to: null,
      },
      trend: null,
    },
  ],
};

function renderAs(actions: string[] | undefined, standards: string[] | null = []) {
  const ui = <ExpenseRatesPage />;
  return renderScreen(
    actions ? (
      <ShellContext.Provider
        value={{
          access: {
            modules: standards ? ["MOD-10", "MOD-84"] : ["MOD-10"],
            groups: [],
            byGroup: {},
            isCeo: false,
            version: "v",
            actions: { "MOD-10": actions, ...(standards ? { "MOD-84": standards } : {}) },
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
      path: "/master/expense-rates",
      routes: {
        "/financial-dictionary": [ITEM],
        "/financial-dictionary/di1/rate-history": HISTORY,
        "/financial-dictionary/refs": [],
        "/rate-providers": [carrier("p1", "Maersk"), carrier("p2", "MSC")],
        "/expense-rates/vat-review": { count: 0, rates: [] },
      },
    },
  );
}

const btn = (re: RegExp) => screen.queryByRole("button", { name: re });

async function loaded() {
  await screen.findByRole("heading", { level: 2, name: /quay fees/i });
}
async function openSea() {
  await loaded();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /^sea carriers$/i }));
  await screen.findByText("Maersk");
  return user;
}

describe("Expense Rates · write controls follow the grant", () => {
  it("a View-only role sees the rate as text, not as a button that sets it", async () => {
    renderAs([]);
    await loaded();
    expect(screen.getByText(/5\D?000/)).toBeInTheDocument();
    expect(btn(/5\D?000/)).toBeNull();
    expect(btn(/: set$/i)).toBeNull();
  });

  it("a View-only role has no Apply to all and no Add carrier on a carrier tab", async () => {
    renderAs([]);
    await openSea();
    expect(btn(/apply one rate to all/i)).toBeNull();
    expect(btn(/^add carrier$/i)).toBeNull();
    // Each carrier's rate is not a button either ("Not set" is text).
    expect(btn(/: set$/i)).toBeNull();
    expect(screen.getAllByText(/not set/i).length).toBe(2);
  });

  it("`edit` sets rates and applies one to all, but cannot add a carrier", async () => {
    renderAs(["edit"]);
    await loaded();
    expect(btn(/5\D?000/)).not.toBeNull();
    cleanup();
    renderAs(["edit"]);
    await openSea();
    expect(btn(/apply one rate to all/i)).not.toBeNull();
    expect(btn(/^add carrier$/i)).toBeNull();
    expect(screen.getAllByRole("button", { name: /: set$/i }).length).toBe(2);
  });

  it("`create` on Operating Standards adds a carrier, but cannot set a rate", async () => {
    renderAs(["create"], []);
    await openSea();
    expect(btn(/^add carrier$/i)).toBeNull();
    cleanup();
    renderAs([], ["create"]);
    await openSea();
    expect(btn(/^add carrier$/i)).not.toBeNull();
    expect(btn(/apply one rate to all/i)).toBeNull();
    expect(btn(/: set$/i)).toBeNull();
  });

  it("the gear is there for whoever can open the list", async () => {
    renderAs([]);
    await loaded();
    expect(btn(/carriers & authorities/i)).not.toBeNull();
    cleanup();
    renderAs([], null);
    await loaded();
    expect(btn(/carriers & authorities/i)).toBeNull();
  });

  it("an API that sends no `actions` still offers everything", async () => {
    renderAs(undefined);
    await openSea();
    expect(btn(/apply one rate to all/i)).not.toBeNull();
    expect(btn(/^add carrier$/i)).not.toBeNull();
  });
});
