/**
 * Billing › Invoices › By File (BIL-01): one row for each operations file with
 * what its client accepted, what was billed and received, and what is left.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { choose } from "@/test/choose";
import { fixtures, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { FileBilling } from "@/lib/billing-by-file-api";
import type { NavAccess } from "@/lib/nav-access";
import { BillingHub } from "./billing-hub";

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());

const row = (over: Partial<FileBilling>): FileBilling => ({
  dossier_id: "f1", dossier_ref: "DEMO-SFI-2026-0007", client_name: "Example Trading", invoices: 1, quoted: 10385000,
  quotations: [{ quotation_id: "q1", doc_number: "DEMO-QT-2026-0031", currency: "XAF", total_ttc: 10385000 }],
  billed: 10385000, received: 9000000, left_to_pay: 1385000, paid_ahead: 0, ...over,
});
const ROWS = [
  row({}),
  row({ dossier_id: "f2", dossier_ref: "DEMO-SFI-2026-0008", invoices: 0, billed: 0, received: 300000, left_to_pay: 0, paid_ahead: 300000, quoted: null, quotations: [{ quotation_id: "q2", doc_number: null, currency: "USD", total_ttc: 4200 }] }),
];
const list = vi.fn((_path: string) => ROWS);
const totals = vi.fn((_path: string) => ({ files: 2, billed: 10385000, received: 9300000, left_to_pay: 1385000, paid_ahead: 300000 }));
const ROUTES: Record<string, RouteFixture> = { "/final-invoices/by-file": list, "/final-invoices/by-file/totals": totals, "/final-invoices": [] };

const access = (modules: string[]) =>
  ({ modules, groups: [], byGroup: {}, isCeo: false, version: "v", actions: Object.fromEntries(modules.map((m) => [m, ["view"]])) }) as unknown as NavAccess;

const show = (modules = ["MOD-51", "MOD-29"], path = "/billing/invoices?view=by-file") =>
  renderScreen(
    <ShellContext.Provider value={{ access: access(modules), ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      <BillingHub />
    </ShellContext.Provider>,
    { routes: ROUTES, path, pattern: "/billing/*" },
  );
const rowOf = async (words: string) => (await within(await screen.findByRole("table")).findByText(words)).closest("tr") as HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  fixtures.current = { routes: ROUTES };
});

describe("what each file was billed, received and has left", () => {
  it("says it on one row, and says nothing where there is nothing", async () => {
    const { container } = show();
    const one = within(await rowOf("DEMO-SFI-2026-0007")).getAllByRole("cell").map((c) => c.textContent);
    expect(one.slice(1)).toEqual(["Example Trading", "10,385,000 XAF", "10,385,000 XAF", "9,000,000 XAF", "1,385,000 XAF", ""].map((s) => expect.stringMatching(new RegExp(`^${s.replace(/,/g, "[,\\s]")}$`))));
    // Nothing billed yet, and a quotation in a currency nobody fixed a rate for keeps its own.
    const two = await rowOf("DEMO-SFI-2026-0008");
    expect(two).toHaveTextContent("Not billed yet");
    expect(two).toHaveTextContent(/4[,\s]200(\.00)? USD/);
    expect(within(two).getByRole("link", { name: "DEMO-SFI-2026-0008" })).toHaveAttribute("href", "/operations/files/f2");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("narrows the list and its totals together", async () => {
    show();
    await rowOf("DEMO-SFI-2026-0007");
    choose(screen.getByRole("combobox", { name: "Show" }), "left");
    await userEvent.setup().type(screen.getByRole("searchbox", { name: "Search files" }), "0007");
    for (const asked of [list, totals]) {
      await waitFor(() => expect(asked.mock.calls.some(([p]) => p.includes("q=0007") && p.includes("show=left"))).toBe(true));
    }
  });

  it("is offered beside All Invoices to who reads invoices, and to nobody else", async () => {
    const reader = show(["MOD-51"], "/billing/invoices");
    expect(await screen.findByText("By File")).toBeInTheDocument();
    reader.unmount();
    show(["MOD-52"]);
    await waitFor(() => expect(screen.queryByText("By File")).toBeNull());
    expect(list).not.toHaveBeenCalled();
  });
});
