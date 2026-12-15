/**
 * Settings › Module Catalogue says what is on and off for the company
 * (decision D3; audit MC-05, MC-06, MC-07, 15/12/2026).
 *
 * It listed every module with an internal Order column and nothing about the
 * company's switch, read a MOD-67 endpoint under a MOD-70 tab, spelled a
 * family "Fulfill" where the ribbon says "Fulfil", and named every module in
 * English in the French build.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import i18n from "@/lib/i18n";
import { NO_ACCESS } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { ShellContext } from "@/app/layout/shell-context";

const tenant = vi.fn(async (_path: string) => [
  { module_key: "MOD-29", group_key: "fulfill", name: "Operation Files", name_fr: "Dossiers d'opération", state: "on" },
  { module_key: "MOD-39", group_key: "fulfill", name: "Vehicles", name_fr: "Véhicules", state: "off" },
  { module_key: "MOD-51", group_key: "transact", name: "Invoices", name_fr: "Factures", state: "on" },
]);
vi.mock("@/lib/api-client", () => ({ tenant: (path: string) => tenant(path) }));

import { ModuleCataloguePage } from "./catalogue-page";

function Page() {
  return (
    <MemoryRouter initialEntries={["/settings/catalogue"]}>
      <ShellContext.Provider
        value={{
          access: NO_ACCESS,
          ready: true,
          resolved: false,
          prefs: EMPTY_SHELL_PREFS,
          setPrefs: () => {},
          grantNotice: null,
          dismissGrantNotice: () => {},
        }}
      >
        <ModuleCataloguePage />
      </ShellContext.Provider>
    </MemoryRouter>
  );
}

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("Module Catalogue", () => {
  it("reads the MOD-70 status endpoint, the key its tab is registered under", async () => {
    render(<Page />);
    await screen.findAllByText("Vehicles");
    expect(tenant).toHaveBeenCalledWith("/catalogue/status");
  });

  it("has a Status column with On and Off, and no Order column", async () => {
    render(<Page />);
    // DataList draws a table and, for a phone, cards: the table row is the one asked about.
    const row = (await screen.findAllByText("Vehicles")).map((el) => el.closest("tr")).find(Boolean) as HTMLElement;
    expect(within(row).getByText("Off")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Order" })).toBeNull();
  });

  it("spells the family as the ribbon does", async () => {
    render(<Page />);
    await screen.findAllByText("Vehicles");
    expect(screen.getAllByText("Fulfil").length).toBeGreaterThan(0);
    expect(screen.queryByText("Fulfill")).toBeNull();
  });

  it("names each module in French in the French build", async () => {
    await i18n.changeLanguage("fr");
    render(<Page />);
    expect((await screen.findAllByText("Véhicules")).length).toBeGreaterThan(0);
    expect(screen.getByRole("columnheader", { name: "Statut" })).toBeInTheDocument();
  });
});
