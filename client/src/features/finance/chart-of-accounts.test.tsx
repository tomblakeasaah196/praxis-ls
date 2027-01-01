/**
 * The chart of accounts: no button on a row (owner, 31 December 2026). Pressing
 * it opens the account, to change for whoever may, to read for everybody else.
 * The totals, the classes and the search narrow it and stay in the address.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { ShellContext } from "@/app/layout/shell-context";
import type { GrantAction } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { renderScreen } from "@/test/screen-harness";

const sent: { path: string; body?: unknown }[] = [];
vi.mock("@/lib/api-client", async () => {
  const base = await (await import("@/test/screen-harness")).apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method) sent.push({ path: `${init.method} ${path}`, body: init.body });
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());

import { ChartOfAccountsPage } from "./chart-of-accounts";

const account = (code: string, label_fr: string, label_en: string, more: object = {}) => ({
  code, label_fr, label_en, class: Number(code[0]), normal_balance: "D", is_postable: true, requires_analytic: false, parent_code: null, ...more,
});
const CHART = [
  account("40", "Fournisseurs", "Suppliers", { is_postable: false }),
  account("6224", "Location de conteneurs", "Container hire"),
  account("4731", "Débours clients", "Client disbursements", { requires_analytic: true }),
  account("7061", "Services vendus", "Services sold", { requires_analytic: true }),
];

function open(grants: GrantAction[] = ["create", "edit"], path = "/accounting/chart-of-accounts") {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-06"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-06": grants } },
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      <ChartOfAccountsPage />
    </ShellContext.Provider>,
    { path, routes: { "/chart-of-accounts": CHART } },
  );
}
/** The row's own button, for the keyboard. Its first column is the tick that exports it. */
const rowOf = async (code: string) => within((await within(await screen.findByRole("table")).findByText(code)).closest("tr") as HTMLElement);
const codes = () => within(screen.getByRole("table")).getAllByRole("row").slice(1).map((r) => CHART.find((a) => within(r).queryByText(a.code))?.code);

describe("the chart of accounts", () => {
  beforeEach(() => {
    sent.length = 0;
  });

  it("has no button on a row: pressing it opens the account", async () => {
    const user = userEvent.setup();
    const { container } = open();
    const row = await rowOf("6224");
    expect(row.getAllByRole("button").map((b) => b.textContent)).toEqual(["6224"]);
    expect(await axe(container)).toHaveNoViolations();
    await user.click(row.getByRole("button"));
    const form = within(await screen.findByRole("dialog", { name: "Account 6224" }));
    const label = form.getByLabelText(/^Label \(EN\)/);
    await user.clear(label);
    await user.type(label, "Container rental");
    await user.click(form.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(sent[0]).toMatchObject({ path: "PATCH /chart-of-accounts/6224", body: { label_en: "Container rental" } }));
  });

  it("is opened to read by whoever may not change it", async () => {
    open([]);
    await userEvent.setup().click((await rowOf("6224")).getByRole("button"));
    const form = within(await screen.findByRole("dialog", { name: "Account 6224" }));
    expect(form.getByLabelText(/^Label \(EN\)/)).toBeDisabled();
    expect(form.queryByRole("button", { name: "Save Changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New Account" })).toBeNull();
  });

  it("is narrowed by a total, a class and a word, each counted under the others", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Ask for a File: 2" }));
    expect(codes()).toEqual(["4731", "7061"]);
    await user.click(screen.getByRole("button", { name: "Class 4 1" }));
    expect(codes()).toEqual(["4731"]);
    expect(screen.getByRole("button", { name: "All Accounts: 2" })).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: "Search accounts" }), "hire");
    expect(await screen.findByText("No Matching Accounts")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear Filters" }));
    await waitFor(() => expect(codes()).toHaveLength(4));
  });

  it("finds what it was narrowed to in its address", async () => {
    open(undefined, "/accounting/chart-of-accounts?show=file&class=7");
    await screen.findByRole("table");
    expect(codes()).toEqual(["7061"]);
  });
});
