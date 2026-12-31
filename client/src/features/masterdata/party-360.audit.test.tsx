/**
 * Client and Supplier 360 rows of the parties audit (14/12/2026).
 *
 *   P-02  a masked bank row offers no Reveal: it is masked exactly when the
 *         reader may not reveal it, so the button only ever failed.
 *   P-04  a KPI drill row links only into a screen the reader may open.
 *   P-05  a failed upload after Add Document turns the dialog into that
 *         row's Edit: the second Save does not create a second document.
 *   P-06  registrations and owners have Edit and Remove; Kind is a list.
 *   P-03  a supplier bill prints in its own currency.
 *   P-11  the scorecard prints only measured sub-scores; the saved terms
 *         (rating, payment methods, withholding, non-resident) are shown.
 *   P-13  a register capped at 25 rows says so.
 *   P-07  a flag's severity reads as words.
 *   P-12  chrome is Title Case; X-05 it is translated in the French build.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { optionsOf } from "@/test/choose";

import {
  apiClientMock,
  authContextMock,
  fixtures,
  renderScreen,
} from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { setLang } from "@/lib/i18n";

const calls = vi.hoisted(() => ({
  writes: [] as { method: string; path: string; body?: unknown }[],
  uploadsFail: 0,
}));

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: async (
      path: string,
      opts?: { method?: string; body?: unknown },
    ) => {
      if (opts?.method && opts.method !== "GET") {
        calls.writes.push({ method: opts.method, path, body: opts.body });
        if (opts.method === "POST" && path === "/clients/c1/documents")
          return { document_id: "d1" };
        return {};
      }
      return base.tenant(path);
    },
    tenantWithProgress: async (path: string) => {
      calls.writes.push({ method: "UPLOAD", path });
      if (calls.uploadsFail > 0) {
        calls.uploadsFail -= 1;
        throw new Error("The upload was interrupted.");
      }
      return { doc_id: "v1" };
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { PartyDossier } from "./party-360";
import { KpiDetailsModal } from "@/components/kpi-details-modal";

const CLIENT_360 = {
  party: {
    client_id: "c1",
    name: "Kribi Freight",
    legal_name: "Kribi Freight SARL",
    ref: "CLI-001",
    is_active: true,
    country_code: "CM",
    compliance_state: "OK",
    registration_status: "ACTIVE",
    verification_status: "VERIFIED",
    hard_blocked_at: null,
  },
  kpis: {
    outstanding: 0,
    overdue: 0,
    oldest_due_date: null,
    credit_limit: 0,
    credit_available: 0,
    ytd_revenue: 0,
    dossiers_in_progress: 0,
    aging: { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 },
  },
  compliance: { compliance_state: "OK", can_verify: false, flags: [] },
  gl_parity: { ok: true, ledger: 0, subledger: 0, delta: 0 },
  contacts: [],
  addresses: [],
  banks: [
    {
      bank_account_id: "b1",
      beneficiary_name: "Kribi Freight SARL",
      bank_name: "Afriland",
      account_number: "••••1234",
      masked: true,
    },
  ],
  documents: [],
  registrations: [
    { registration_id: "r1", kind: "NIU", number: "M0123", country_code: "CM" },
  ],
  beneficial_owners: [
    {
      owner_id: "o1",
      full_name: "Awa Mbarga",
      nationality: "CM",
      ownership_percent: 60,
    },
  ],
  dossiers: [],
  invoices: [],
  receipts: [],
  advances: [],
  aliases: [],
  duplicate_candidates: [],
  pending_changes: [],
};

function mount(
  tab: string,
  grants: Record<string, string[]> = { "MOD-03": ["create", "edit", "delete"] },
  data: Record<string, unknown> = CLIENT_360,
) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: Object.keys(grants),
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          actions: grants,
        },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <PartyDossier kind="client" partyId="c1" onEdit={() => {}} />
    </ShellContext.Provider>,
    {
      routes: {
        "/clients/c1/360": data,
        "/party-document-types": [
          { document_type_id: "dt1", code: "NIU", name: "Tax ID (NIU)" },
        ],
      },
      path: `/?tab=${tab}`,
    },
  );
}

beforeEach(() => {
  calls.writes.length = 0;
  calls.uploadsFail = 0;
  fixtures.current = {};
});

describe("P-02 masked bank rows", () => {
  it("shows the masked number and no Reveal", async () => {
    mount("Banks");
    expect(await screen.findByText("••••1234")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reveal/ })).toBeNull();
  });
});

describe("P-06 registrations and owners", () => {
  it("a registration has Edit and Remove, Remove is confirmed, Kind is a list", async () => {
    const user = userEvent.setup();
    mount("Registrations");
    await user.click(
      await screen.findByRole("button", { name: "Registration Actions" }),
    );
    const menu = await screen.findByRole("menu");
    expect(
      within(menu).getByRole("menuitem", { name: "Edit" }),
    ).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Remove" }));
    expect(
      await screen.findByText("Remove this registration?"),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Remove Registration" }),
    );
    await waitFor(() =>
      expect(calls.writes).toContainEqual(
        expect.objectContaining({
          method: "DELETE",
          path: "/clients/c1/registrations/r1",
        }),
      ),
    );

    await user.click(screen.getByRole("button", { name: "+ Add" }));
    const kind = await screen.findByRole("combobox", { name: "Kind" });
    expect(optionsOf(kind)).toContain("RCCM");
  });

  it("an owner has Edit, which sends only what changed", async () => {
    const user = userEvent.setup();
    mount("Owners");
    expect(await screen.findByText("Cameroon")).toBeInTheDocument();
    await user.click(
      await screen.findByRole("button", { name: "Owner Actions" }),
    );
    await user.click(
      within(await screen.findByRole("menu")).getByRole("menuitem", {
        name: "Edit",
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: /Edit Owner/ });
    const pct = within(dialog).getByDisplayValue("60");
    await user.clear(pct);
    await user.type(pct, "55");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls.writes).toContainEqual(
        expect.objectContaining({
          method: "PATCH",
          path: "/clients/c1/beneficial-owners/o1",
        }),
      ),
    );
    const patch = calls.writes.find((w) => w.method === "PATCH")!
      .body as Record<string, unknown>;
    expect(Object.keys(patch)).toEqual(["ownership_percent"]);
  });

  it("a View-only role gets no row menu", async () => {
    mount("Registrations", { "MOD-03": [] });
    await screen.findByText("M0123");
    expect(
      screen.queryByRole("button", { name: "Registration Actions" }),
    ).toBeNull();
  });
});

describe("P-05 Add Document after a failed upload", () => {
  it("the second Save updates the row it created and retries the file", async () => {
    calls.uploadsFail = 1;
    const user = userEvent.setup();
    mount("Documents", { "MOD-03": ["create", "edit"], "MOD-64": ["create"] });
    await user.click(await screen.findByRole("button", { name: "+ Add" }));
    const dialog = await screen.findByRole("dialog", { name: /Add Document/ });
    await user.upload(
      within(dialog).getByLabelText("Document File"),
      new File([new Uint8Array(1024)], "niu.pdf", { type: "application/pdf" }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Add Document" }),
    );
    await waitFor(() =>
      expect(calls.writes.some((w) => w.method === "UPLOAD")).toBe(true),
    );
    // The dialog is now the created row's Edit.
    const again = await screen.findByRole("dialog", { name: /Edit Document/ });
    expect(
      within(again).queryByRole("button", { name: /Save & Add Another/ }),
    ).toBeNull();
    await user.click(
      within(again).getByRole("button", { name: "Save Changes" }),
    );
    await waitFor(() =>
      expect(calls.writes.filter((w) => w.method === "UPLOAD")).toHaveLength(2),
    );
    expect(
      calls.writes.filter(
        (w) => w.method === "POST" && w.path === "/clients/c1/documents",
      ),
    ).toHaveLength(1);
    // Saved, the dialog shows its tick for 450 ms and closes. Left before that,
    // it finished after the last test, with no page: "window is not defined"
    // failed the run on main, now and then, with every test passing.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), {
      timeout: 5000,
    });
  });
});

describe("P-04 KPI drill rows", () => {
  it("a row links only into a screen the reader may open", async () => {
    const user = userEvent.setup();
    renderScreen(
      <ShellContext.Provider
        value={{
          access: {
            modules: ["MOD-03"],
            groups: [],
            byGroup: {},
            isCeo: false,
            version: "v",
            actions: { "MOD-03": [] },
          },
          ready: true,
          resolved: true,
          prefs: EMPTY_SHELL_PREFS,
          setPrefs: () => {},
          grantNotice: null,
          dismissGrantNotice: () => {},
        }}
      >
        <KpiDetailsModal
          open
          onClose={() => {}}
          title="Outstanding"
          headers={[{ label: "Invoice" }]}
          rows={[
            { id: "i1", cells: ["INV-1"], href: "/billing/invoices?focus=i1" },
          ]}
          emptyLabel="None"
          viewAll={{ label: "Open Invoices", href: "/billing/invoices" }}
        />
      </ShellContext.Provider>,
    );
    expect(await screen.findByText("INV-1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /INV-1/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /INV-1/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open Invoices" })).toBeNull();
    void user;
  });
});

const SUPPLIER_360 = {
  party: {
    supplier_id: "s1",
    name: "Douala Tyres",
    legal_name: "Douala Tyres SA",
    ref: "SUP-001",
    is_active: true,
    country_code: "CM",
    compliance_state: "OK",
    registration_status: "ACTIVE",
    verification_status: "VERIFIED",
    hard_blocked_at: null,
    payment_methods: ["BANK", "MOBILE_MONEY"],
    momo_network: "MTN",
    momo_number: "670000000",
    rating: 4,
    withholding_rate: 5.5,
    is_non_resident: true,
  },
  kpis: {
    payables: 0,
    overdue_payables: 0,
    oldest_due_date: null,
    ytd_spend: 0,
    open_purchase_orders: 0,
    aging: { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 },
  },
  compliance: { compliance_state: "OK", can_verify: false, flags: [] },
  gl_parity: { ok: true, ledger: 0, subledger: 0, delta: 0 },
  contacts: [],
  addresses: [],
  banks: [],
  documents: [],
  registrations: [],
  beneficial_owners: [],
  purchase_orders: [
    { po_id: "po-eur", doc_number: "PO-EUR", total_ttc: 3200, currency: "EUR", status: "APPROVED", created_at: "2026-12-01" },
    { po_id: "po-xaf", doc_number: "PO-XAF", total_ttc: 3200, currency: "XAF", status: "APPROVED", created_at: "2026-12-02" },
  ],
  supplier_invoices: Array.from({ length: 25 }, (_, n) => ({
    supplier_invoice_id: `si${n}`,
    doc_number: `BILL-${n}`,
    amount_ttc: 1000,
    wht_total: 0,
    currency: n === 0 ? "EUR" : "XAF",
    fx_rate: n === 0 ? 655.957 : 1,
    status: "POSTED_LOCKED",
    due_on: "2026-12-30",
  })),
  scorecard: {
    score_on_time: 80,
    score_claims: 90,
    score_disputes: 90,
    score_responsiveness: 75,
    score_safety: 85,
    score_compliance: 100,
    score_overall: 88,
    estimated: [
      "score_on_time",
      "score_claims",
      "score_disputes",
      "score_responsiveness",
      "score_safety",
    ],
  },
  aliases: [],
  duplicate_candidates: [],
  pending_changes: [],
};

function mountSupplier(tab: string) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-04", "MOD-61"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          actions: { "MOD-04": ["view"], "MOD-61": ["view"] },
        },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <PartyDossier kind="supplier" partyId="s1" onEdit={() => {}} />
    </ShellContext.Provider>,
    { routes: { "/suppliers/s1/360": SUPPLIER_360 }, path: `/?tab=${tab}` },
  );
}

describe("P-03 a bill is shown in its own currency", () => {
  it("prints a EUR bill as EUR on the Financial tab", async () => {
    mountSupplier("Financial");
    const row = (await screen.findByText("BILL-0")).closest(
      "tr",
    ) as HTMLElement;
    expect(within(row).getByText(/1,000\.00 EUR/)).toBeInTheDocument();
    const other = screen.getByText("BILL-1").closest("tr") as HTMLElement;
    expect(within(other).getByText(/1,000 XAF/)).toBeInTheDocument();
  });

  it("and so is a purchase order, in the list behind Open POs", async () => {
    const user = userEvent.setup();
    mountSupplier("Overview");
    await user.click(await screen.findByRole("button", { name: /Open POs/ }));
    const row = (await screen.findByText("PO-EUR")).closest("tr") as HTMLElement;
    expect(within(row).getByText(/^3,200\.00\sEUR$/)).toBeInTheDocument();
    const other = screen.getByText("PO-XAF").closest("tr") as HTMLElement;
    expect(within(other).getByText(/^3,200\sXAF$/)).toBeInTheDocument();
  });
});

describe("P-13 a capped register says so", () => {
  it("the Financial tab names the 25-row cap when it is full", async () => {
    mountSupplier("Financial");
    expect(await screen.findByText("BILL-24")).toBeInTheDocument();
    expect(screen.getByTestId("recent-cap-note")).toHaveTextContent(
      "Showing the 25 most recent. Open Procurement for the full list.",
    );
  });
});

describe("P-11 scorecard and saved terms", () => {
  it("prints only measured sub-scores and names the rest once", async () => {
    mountSupplier("Overview");
    expect(await screen.findByText("AVL Scorecard")).toBeInTheDocument();
    expect(
      screen.getByText("Compliance", { selector: "span" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Safety", { selector: "span" })).toBeNull();
    expect(screen.queryByText("Claims", { selector: "span" })).toBeNull();
    expect(
      screen.getByText(
        /No data yet: Fulfilment, Claims, Disputes, Responsiveness, Safety\./,
      ),
    ).toBeInTheDocument();
  });

  it("shows rating, payment methods, Mobile Money, withholding and non-resident", async () => {
    mountSupplier("Overview");
    const card = (await screen.findByText("Supplier Terms")).closest(
      "div",
    ) as HTMLElement;
    expect(
      within(card).getByText("Bank Transfer, Mobile Money"),
    ).toBeInTheDocument();
    expect(within(card).getByText("MTN 670000000")).toBeInTheDocument();
    expect(within(card).getByText("4 / 5")).toBeInTheDocument();
    expect(within(card).getByText("5.5%")).toBeInTheDocument();
    expect(within(card).getByText("Yes")).toBeInTheDocument();
  });
});

describe("YTD Revenue counts after credit notes (30/12/2026)", () => {
  const year = new Date().getUTCFullYear();
  const paper = (n: string, over: Record<string, unknown>) => ({
    invoice_id: n,
    doc_number: n,
    type: "FINAL",
    status: "POSTED_LOCKED",
    total_ttc: 1000,
    payment_due_on: `${year}-12-31`,
    invoice_date: `${year}-03-04`,
    ...over,
  });

  it("lists in its window the papers the figure counts, a credit note taking its amount off", async () => {
    const user = userEvent.setup();
    mount("Overview", { "MOD-03": ["view"] }, {
      ...CLIENT_360,
      kpis: { ...CLIENT_360.kpis, ytd_revenue: 600 },
      invoices: [
        paper("INV-POSTED", {}),
        paper("CN-POSTED", { type: "CREDIT_NOTE", total_ttc: "400.00" }),
        paper("INV-DRAFT", { status: "DRAFT" }),
        paper("PROFORMA", { type: "PROFORMA" }),
        // Due this year, and billed the year before.
        paper("INV-LAST-YEAR", { invoice_date: `${year - 1}-12-30` }),
      ],
    });
    await user.click((await screen.findByText("YTD Revenue")).closest("button")!);
    const box = await screen.findByRole("dialog", { name: /^YTD Revenue/ });
    const row = (name: string) => within(box).queryByText(name)?.closest("tr,li,button,a");
    expect(row("INV-POSTED")).toHaveTextContent(/1,000/);
    expect(row("CN-POSTED")).toHaveTextContent(/-\s*400/);
    for (const other of ["INV-DRAFT", "PROFORMA", "INV-LAST-YEAR"]) expect(row(other)).toBeFalsy();
  });
});

describe("P-12 and X-05: Title Case chrome, translated", () => {
  afterEach(() => setLang("en"));

  const WITH_QUOTES = { "MOD-03": ["view"], "MOD-20": ["view"] };

  it("reads Title Case in English: KPI tiles and the Quote Requests tab", async () => {
    mount("Overview", WITH_QUOTES);
    expect(await screen.findByText("Credit Available")).toBeInTheDocument();
    expect(screen.getByText("YTD Revenue")).toBeInTheDocument();
    expect(screen.getAllByText("Quote Requests").length).toBeGreaterThan(0);
    expect(screen.queryByText("Quote requests")).toBeNull();
  });

  it("reads French in the French build: KPI tiles and tabs", async () => {
    setLang("fr");
    mount("Overview", WITH_QUOTES);
    expect(await screen.findByText("Crédit disponible")).toBeInTheDocument();
    expect(
      screen.getByText("Chiffre d'affaires de l'année"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Demandes de devis").length).toBeGreaterThan(0);
    expect(screen.queryByText("Credit Available")).toBeNull();
  });
});

describe("P-07 a flag reads as words", () => {
  it("names a severity, never its code", async () => {
    mount("Overview", undefined, {
      ...CLIENT_360,
      compliance: {
        compliance_state: "SOFT_BLOCK_RECOMMENDATION",
        can_verify: false,
        flags: [
          {
            flag_id: "f1",
            rule_key: "kyc_expired",
            severity: "SOFT_BLOCK_RECOMMENDATION",
            message: "The trade register extract has expired",
          },
        ],
      },
    });
    expect(await screen.findByText("Review Before Use")).toBeInTheDocument();
    expect(screen.queryByText(/SOFT_BLOCK_RECOMMENDATION/)).toBeNull();
    expect(screen.queryByText(/kyc_expired/)).toBeNull();
  });
});
