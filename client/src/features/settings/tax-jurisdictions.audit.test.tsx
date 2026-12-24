/**
 * Master Data · Tax, the rows of the money audit of 15/12/2026
 * (doc/MASTER_DATA_MONEY_AUDIT_2026-12-15.md).
 *
 * One `it` per finding, named by its row, so a regression points at the row
 * that described it. The family names (TX-10, decision D7) are pinned in
 * tax-mapping.test.tsx beside the tenant's own request about them, and the
 * grants in tax-jurisdictions.access.test.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { optionsOf, valuesOf } from "@/test/choose";
import { useLocation } from "react-router-dom";

import {
  apiClientMock,
  authContextMock,
  fixtures,
  renderScreen,
} from "@/test/screen-harness";

/** Every call the screen makes, with its method and body. */
const calls = vi.hoisted(() => [] as { path: string; init?: { method?: string; body?: unknown } }[]);

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      calls.push({ path, init });
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { dateFmt } from "@/lib/format";
import { TaxJurisdictionsPage } from "./tax-jurisdictions";
import { amendMinDate } from "./tax-codes";

const CAMEROON = { jurisdiction_id: "tj1", country_code: "CM", name: "Cameroon", currency: "XAF", is_active: true };
const GABON = { jurisdiction_id: "tj2", country_code: "GA", name: "Gabon", currency: "XAF", is_active: true };

/** TVA_STD in force since 2026, with a version keyed for 2099 that has not started. */
const CODES = [
  {
    tax_code_id: "t1", code: "TVA_STD", kind: "VAT", rate_percent: 19.25,
    applies_to: "sales", base_rule: "service_ht",
    posts_debit_account: "4111", posts_credit_account: "4432",
    effective_from: "2026-01-01", effective_to: "2098-12-31", legal_reference: "CGI TVA",
  },
  {
    tax_code_id: "t9", code: "TVA_STD", kind: "VAT", rate_percent: 21,
    applies_to: "sales", base_rule: "service_ht",
    posts_debit_account: "4111", posts_credit_account: "4432",
    effective_from: "2099-01-01", effective_to: null, legal_reference: "LF 2099",
  },
  {
    tax_code_id: "t2", code: "OLD_VAT", kind: "VAT", rate_percent: 10,
    // A value stored before the pick list existed (D6).
    applies_to: "export_legacy", base_rule: null,
    posts_debit_account: "4111", posts_credit_account: "4432",
    effective_from: "2026-01-01", effective_to: null,
  },
];

const routes = (over: Record<string, unknown> = {}) => ({
  "/tax-jurisdictions": [CAMEROON, GABON],
  "/tax-jurisdictions/tj1": { ...CAMEROON, tax_codes: CODES, unmapped_codes: [] },
  "/tax-jurisdictions/tj2": { ...GABON, tax_codes: [], unmapped_codes: [] },
  "/currencies": [{ code: "XAF", is_active: true }, { code: "EUR", is_active: true }],
  ...over,
});

function LocationProbe() {
  const l = useLocation();
  return <output data-testid="url">{l.search}</output>;
}
const view = (path = "/", over: Record<string, unknown> = {}) =>
  renderScreen(
    <>
      <TaxJurisdictionsPage />
      <LocationProbe />
    </>,
    { routes: routes(over), path },
  );
const lastCall = (pred: (c: (typeof calls)[number]) => boolean) =>
  [...calls].reverse().find(pred);

beforeEach(() => {
  calls.length = 0;
  fixtures.current = {};
});

describe("Tax · the audit rows", () => {
  it("A-01: the page is called Tax, as the bar and ⌘K call it", async () => {
    view();
    expect(await screen.findByRole("heading", { name: /^Tax$/ })).toBeInTheDocument();
    expect(screen.queryByText(/Tax Rates & Jurisdictions/)).not.toBeInTheDocument();
  });

  it("A-05: the search box has a name, not just a placeholder", async () => {
    view();
    expect(await screen.findByRole("textbox", { name: "Search jurisdictions" })).toBeInTheDocument();
  });

  it("TX-12: an empty register and an empty search say different things", async () => {
    const user = userEvent.setup();
    view();
    await user.type(await screen.findByRole("textbox", { name: "Search jurisdictions" }), "zzz");
    expect(await screen.findByText("Nothing matches “zzz”.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear Search" }));
    expect(await screen.findByText("Gabon")).toBeInTheDocument();
  });

  it("TX-12: no jurisdictions at all reads as a start, not a failed search", async () => {
    view("/", { "/tax-jurisdictions": [] });
    expect(await screen.findByText("No jurisdictions yet")).toBeInTheDocument();
    expect(screen.queryByText(/Nothing matches/)).not.toBeInTheDocument();
  });

  it("TX-05: the open jurisdiction and its family are in the address", async () => {
    const user = userEvent.setup();
    view("/?open=tj1&tab=VAT");
    expect(await screen.findByRole("heading", { name: "Cameroon" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^VAT \(TVA\)/ })).toHaveAttribute("aria-current", "page");
    await user.click(screen.getByRole("button", { name: /^Withholding/ }));
    await waitFor(() => expect(screen.getByTestId("url").textContent).toContain("tab=WHT"));
    await user.click(screen.getByText("Gabon"));
    expect(await screen.findByRole("heading", { name: "Gabon" })).toBeInTheDocument();
    expect(screen.getByTestId("url").textContent).toContain("open=tj2");
  });

  it("TX-02 / D5: Deactivate is offered only with no codes, and is confirmed (A-04 toast)", async () => {
    const user = userEvent.setup();
    view("/?open=tj2");
    await screen.findByRole("heading", { name: "Gabon" });
    await user.click(screen.getByRole("button", { name: /^Deactivate$/ }));
    expect(await screen.findByText("Deactivate Gabon?")).toBeInTheDocument();
    expect(lastCall((c) => c.path.endsWith("/active"))).toBeUndefined();
    await user.click(screen.getByRole("button", { name: "Deactivate Jurisdiction" }));
    await waitFor(() =>
      expect(lastCall((c) => c.path === "/tax-jurisdictions/tj2/active")?.init?.body).toEqual({ active: false }),
    );
    expect(await screen.findByText("Jurisdiction Gabon deactivated.")).toBeInTheDocument();
  });

  it("TX-03: a version not started yet can be withdrawn, confirmed, naming what runs on", async () => {
    const user = userEvent.setup();
    view("/?open=tj1&tab=VAT");
    await screen.findByRole("heading", { name: "Cameroon" });
    await user.click(await screen.findByRole("button", { name: "History (2)" }));
    // Only the 2099 version: the one in force is history and is not offered.
    const withdraws = screen.getAllByRole("button", { name: "Withdraw" });
    expect(withdraws).toHaveLength(1);
    expect(screen.getByText("Upcoming")).toBeInTheDocument();
    await user.click(withdraws[0]);
    expect(
      await screen.findByText(`Withdraw the TVA_STD version from ${dateFmt("2099-01-01")}?`),
    ).toBeInTheDocument();
    expect(
      screen.getByText(`It is deleted. 19.25%, in force since ${dateFmt("2026-01-01")}, runs on in its place.`),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Withdraw Version" }));
    await waitFor(() =>
      expect(lastCall((c) => c.path === "/tax-jurisdictions/tj1/codes/t9")?.init?.method).toBe("DELETE"),
    );
    expect(
      await screen.findByText(`The TVA_STD version from ${dateFmt("2099-01-01")} was withdrawn.`),
    ).toBeInTheDocument();
  });

  it("TX-01: an amendment starts after the latest version, and the form says so", async () => {
    expect(
      amendMinDate({ current: CODES[0], versions: [CODES[1], CODES[0]] }),
    ).toBe("2099-01-02");
    // Without the versions (the Payroll page's Rates window), the current one.
    expect(amendMinDate({ current: CODES[0] })).toBe("2026-01-02");

    const user = userEvent.setup();
    view("/?open=tj1&tab=VAT");
    await screen.findByRole("heading", { name: "Cameroon" });
    await user.click((await screen.findAllByRole("button", { name: "Amend Rate" }))[0]);
    const dialog = await screen.findByRole("dialog", { name: /Amend Rate: TVA_STD/ });
    // The earliest day allowed is filled in, day-first.
    expect(within(dialog).getByDisplayValue("02/01/2099")).toBeInTheDocument();
  });

  it("A-04: Amend Rate says what it did, and posts the stored keys", async () => {
    const user = userEvent.setup();
    view("/?open=tj1&tab=VAT");
    await screen.findByRole("heading", { name: "Cameroon" });
    await user.click((await screen.findAllByRole("button", { name: "Amend Rate" }))[0]);
    const dialog = await screen.findByRole("dialog", { name: /Amend Rate: TVA_STD/ });
    await user.click(within(dialog).getByRole("button", { name: "Amend Rate" }));
    await waitFor(() =>
      expect(lastCall((c) => c.path.endsWith("/codes/supersede"))?.init?.body).toMatchObject({
        code: "TVA_STD",
        effective_from: "2099-01-02",
        applies_to: "sales",
        base_rule: "service_ht",
      }),
    );
    expect(
      await screen.findByText(`TVA_STD amended from ${dateFmt("2099-01-02")}.`),
    ).toBeInTheDocument();
  });

  it("TX-04 / D6: Applies To and Base Rule are pick lists with plain names", async () => {
    const user = userEvent.setup();
    view("/?open=tj1&tab=VAT");
    await screen.findByRole("heading", { name: "Cameroon" });
    // The table reads the plain name, not the stored key.
    expect(await screen.findAllByText("Sales")).not.toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Add Code" }));
    const dialog = await screen.findByRole("dialog", { name: /Add Tax Code/ });
    // Each plain name, against the key it stores.
    const stored = (list: HTMLElement) => {
      const keys = valuesOf(list);
      return Object.fromEntries(optionsOf(list).map((name, i) => [name, keys[i]]));
    };
    expect(stored(within(dialog).getByLabelText("Applies To"))).toMatchObject({
      Sales: "sales",
      "Non-Resident Suppliers": "nonresident",
    });
    expect(stored(within(dialog).getByLabelText("Base Rule"))).toMatchObject({
      "Net Taxable Pay": "net_taxable",
      "Services Before Tax": "service_ht",
    });
  });

  it("TX-04 / D6: a stored value that is not in the list is still shown, as itself", async () => {
    const user = userEvent.setup();
    view("/?open=tj1&tab=VAT");
    await screen.findByRole("heading", { name: "Cameroon" });
    expect(await screen.findByText("export_legacy")).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Amend Rate" })[1]);
    const dialog = await screen.findByRole("dialog", { name: /Amend Rate: OLD_VAT/ });
    expect((within(dialog).getByLabelText("Applies To") as HTMLButtonElement).value).toBe("export_legacy");
  });

  it("TX-07: New Jurisdiction picks country and currency and creates, with a toast (A-04)", async () => {
    const user = userEvent.setup();
    view("/?open=tj1");
    await user.click(await screen.findByRole("button", { name: "New Jurisdiction" }));
    const dialog = await screen.findByRole("dialog", { name: "New Jurisdiction" });
    // Pickers, not free text: the Smart Country Picker and the currency list.
    expect(within(dialog).getByRole("button", { name: "Country" })).toHaveTextContent("Cameroon");
    expect(within(dialog).getByRole("combobox", { name: "Currency" })).toBeInTheDocument();
    expect(within(dialog).queryAllByRole("textbox")).toHaveLength(1);
    const create = within(dialog).getByRole("button", { name: "Create Jurisdiction" });
    expect(create).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/^Name/), "Tchad");
    await user.click(create);
    await waitFor(() =>
      expect(lastCall((c) => c.path === "/tax-jurisdictions" && c.init?.method === "POST")?.init?.body).toEqual({
        country_code: "CM",
        name: "Tchad",
        currency: "XAF",
      }),
    );
    expect(await screen.findByText("Jurisdiction Tchad created.")).toBeInTheDocument();
  });

  it("TX-07: Edit renames a jurisdiction through the PATCH it already had", async () => {
    const user = userEvent.setup();
    view("/?open=tj1");
    await screen.findByRole("heading", { name: "Cameroon" });
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Jurisdiction" });
    const name = within(dialog).getByLabelText(/^Name/);
    await user.clear(name);
    await user.type(name, "Cameroun (CEMAC)");
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    await waitFor(() =>
      expect(lastCall((c) => c.init?.method === "PATCH")).toMatchObject({
        path: "/tax-jurisdictions/tj1",
        init: { body: { name: "Cameroun (CEMAC)" } },
      }),
    );
  });

  it("TX-08: Recoverable is the Checkbox primitive, not a native input", async () => {
    const user = userEvent.setup();
    view("/?open=tj1");
    await user.click(await screen.findByRole("button", { name: "Add Code" }));
    const dialog = await screen.findByRole("dialog", { name: /Add Tax Code/ });
    expect(within(dialog).getByRole("checkbox", { name: "Recoverable" })).toBeInTheDocument();
    expect(dialog.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it("TX-09: chrome is Title Case, and the header pill uses the list's words", async () => {
    const user = userEvent.setup();
    view("/?open=tj1&tab=VAT");
    await screen.findByRole("heading", { name: "Cameroon" });
    for (const name of ["Current Rate", "Applies To", "Posts (Debit → Credit)", "Effective Dates", "Legal Reference"]) {
      expect(screen.getByRole("columnheader", { name })).toBeInTheDocument();
    }
    await user.click(await screen.findByRole("button", { name: "History (2)" }));
    expect(screen.getByText("Version History")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide History" })).toBeInTheDocument();
    expect(screen.getByText("Current")).toBeInTheDocument();
    // "Active" in the header as in the list, never "active" or "Off".
    expect(screen.getAllByText("Active").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("active")).not.toBeInTheDocument();
  });

  it("TX-11: the unmapped banner joins a code and its gap without a dash", async () => {
    view("/?open=tj1", {
      "/tax-jurisdictions/tj1": {
        ...CAMEROON,
        tax_codes: CODES,
        unmapped_codes: [
          { tax_code_id: "t2", code: "OLD_VAT", kind: "VAT", reason: "MISSING", posts_debit_account: null, posts_credit_account: "4432" },
        ],
      },
    });
    const item = (await screen.findByText(/debit account missing/)).closest("li") as HTMLElement;
    expect(item.textContent).toBe("OLD_VAT: debit account missing");
  });
});

describe("Tax · on a phone (TX-06)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a family's codes as cards, with the rate in view", async () => {
    view("/?open=tj1&tab=VAT");
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findAllByText("TVA_STD")).not.toHaveLength(0);
    // No table to clip: one card per code, the rate inside it.
    expect(within(sheet).queryByRole("table")).toBeNull();
    const card = within(sheet).getAllByText("TVA_STD")[0].closest("li") as HTMLElement;
    expect(card).not.toBeNull();
    expect(within(card).getByText("19.25%")).toBeInTheDocument();
    // The strip shows the short names on a phone.
    expect(within(sheet).getByRole("button", { name: /^VAT \(TVA\)/ })).toBeInTheDocument();
  });
});
