/**
 * The costing worksheet — what it must not lose.
 *
 * WHAT THESE PIN, and why each is a defect waiting to happen.
 *
 * 1. THE SHEET NAMES ITSELF FROM THE RESPONSE ALONE. It is a route, so a sheet
 *    reached from a pasted link has a uuid and nothing else. If `GET
 *    /costings/:id` ever stops carrying `file`, the regression is silent — a
 *    header reading "CST-2026-0043 · undefined" still renders.
 *
 * 2. NATURE AND VAT COME FROM THE CATALOGUE. The legacy sheet asked the user to
 *    tick a VAT box that defaulted to ticked, which is why its sample sheet
 *    charges 19.25% VAT on a customs duty. A pass-through line must offer no VAT
 *    control at all, and must say why.
 *
 * 3. DÉBOURS VAT IS BUDGETED, AND SAID IN WORDS (12768, E2E-07). The débours
 *    net is in HT and the supplier's VAT is in the VAT total and TTC: a costing
 *    is a cash budget. The line says "Supplier VAT" and its amount under
 *    the rate; "(PT)" is gone from every screen (owner, 17/12/2026).
 *
 * 4. SUGGEST TOPS UP. A charge already on the sheet is offered as already
 *    present, never re-added — because re-adding it would silently duplicate a
 *    line somebody had already priced by hand.
 *
 * 5. THE REGISTER'S MONEY AND COUNTS ARE THE SERVER'S. Its Total column read two
 *    fields that were never columns, and its KPI strip counted the loaded page.
 */
import i18n from "i18next";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
  type RouteFixture,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { CostingSheet360Page } from "./costing-sheet-360";
import { CostingPage } from "./pages";

const ID = "c-1";

const OCEAN = {
  costing_line_id: "l-1",
  dictionary_item_id: "di-ocean",
  label: "Ocean Freight",
  item_code: "#E014",
  qty: 2,
  unit_cost: 500_000,
  is_disbursement: false,
  tax_code_id: "tc-std",
  tax_rate_percent: 19.25,
  line_no: 1,
};

/** The Maersk demurrage: net re-billed, supplier VAT budgeted on top (12768) —
 *  priced from a rate, so it loads in rate mode. */
const DEMURRAGE = {
  costing_line_id: "l-2",
  dictionary_item_id: "di-dem",
  label: "Demurrage",
  item_code: "#D077",
  qty: 1,
  unit_cost: 100_000,
  is_disbursement: true,
  upstream_vat_amount: 19_250,
  upstream_vat_rate_percent: 19.25,
  disbursement_vat_transparent: true,
  container_type_code: "45'HC",
  container_type_ref_id: "ct-45",
  line_no: 2,
};

const SHEET = {
  costing_id: ID,
  doc_number: "CST-2026-0043",
  dossier_id: "d-1",
  status: "DRAFT",
  currency: "XAF",
  exchange_rate_to_xaf: 1,
  remarks: "Carrier rate confirmed 25/07.",
  validator_id: "u-2",
  created_at: "2026-09-01T09:00:00Z",
  lines: [OCEAN, DEMURRAGE],
  totals: {
    service_cost: 1_000_000,
    disbursement_total: 100_000,
    total_ht: 1_100_000,
    vat_total: 19_250,
    total_ttc: 1_119_250,
    total_cost: 1_100_000,
    upstream_vat_total: 19_250,
    recoverable_vat: 0,
    cash_budget: 1_119_250,
    total_ttc_xaf: 1_119_250,
  },
  // The display fields the header renders from — a pasted link has nothing else.
  file: {
    dossier_id: "d-1",
    ref: "SLAS-2026-0001",
    client_name: "Example Services Construction International",
    service_type_id: "st-1",
    service_type_key: "SEA_FREIGHT_IMPORT",
    service_name_en: "Sea Freight Import",
    rate_provider_id: "rp-msc",
    rate_provider_name: "MSC",
  },
  containers: [{ container_type_ref_id: "ct-45", qty: 1, container_type_code: "45'HC" }],
  shipment_details: null,
  shipment_details_source: null,
  amendment: null,
};

/*
 * The sheet's tax codes come from the jurisdictions (listSalesTaxCodes). The
 * fixture used to answer "/tax-codes/sales", a path the screen never asks for,
 * so every test here ran with NO codes. The rate is TEXT, as Postgres sends
 * it: that is what broke a save straight after Suggest Charges (E2E-01).
 */
const TAX_ROUTES = {
  "/tax-jurisdictions": [{ jurisdiction_id: "j-cm", code: "CM", name: "Cameroon" }],
  "/tax-jurisdictions/j-cm/codes": [
    { tax_code_id: "tc-std", code: "TVA_STD", rate_percent: "19.2500", kind: "VAT" },
    { tax_code_id: "tc-exp", code: "TVA_EXPORT", rate_percent: "0.0000", kind: "VAT" },
  ],
};

const renderSheet = (sheet: RouteFixture = SHEET) =>
  renderScreen(<CostingSheet360Page />, {
    path: `/costing/costing/${ID}`,
    pattern: "/costing/costing/:costingId",
    routes: {
      [`/costings/${ID}`]: sheet,
      ...TAX_ROUTES,
      "/users": [
        { user_id: "u-2", full_name: "Jean Mballa" },
        { user_id: "u-3", full_name: "Awa Njoya" },
      ],
    },
  });

describe("the costing worksheet", () => {
  it("names its currency at the top, the base one too (COST-10)", async () => {
    renderSheet();
    expect(await screen.findByText("Currency XAF")).toBeInTheDocument();
  });

  it("names the file from the response alone — a pasted link has only a uuid", async () => {
    renderSheet();
    expect(await screen.findByText("CST-2026-0043")).toBeInTheDocument();
    // Reference, client, service and carrier all come from `file`.
    expect(
      screen.getByText(/SLAS-2026-0001/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Example Services Construction International/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Sea Freight Import/)).toBeInTheDocument();
    expect(screen.getByText(/MSC/)).toBeInTheDocument();
  });

  it("humanises the status — never the raw enum on screen", async () => {
    renderSheet({ ...SHEET, status: "SUBMITTED_FOR_VALIDATION" });
    expect(await screen.findByText("To Validate")).toBeInTheDocument();
    expect(screen.queryByText("SUBMITTED_FOR_VALIDATION")).not.toBeInTheDocument();
  });

  it.each([
    ["DRAFT", "Prepare"],
    ["SUBMITTED_FOR_APPROVAL", "Approve"],
    ["APPROVED_LOCKED", "Approved"],
    // Somebody asks to change it: it is approved until they are answered.
    ["UNLOCK_REQUESTED", "Approved"],
  ])("%s: its road says it is at %s", async (status, step) => {
    renderSheet({ ...SHEET, status });
    await screen.findByText("CST-2026-0043");
    expect(screen.getAllByRole("listitem").find((li) => li.querySelector('[aria-current="step"]'))).toHaveTextContent(step);
  });

  it("gives every line the box for its supplier's VAT, and none for ours (16640)", async () => {
    renderSheet();
    await screen.findByText("CST-2026-0043");
    // Sold at 19.25%, and nothing here says so: the quotation adds it.
    expect(screen.getByLabelText(/Supplier's VAT, Ocean Freight/i)).toHaveTextContent(/^No VAT$/);
    // The débours says in words which VAT it carries, with its amount (E2E-07).
    const demurrage = screen.getByLabelText(/Supplier's VAT, Demurrage/i);
    expect(demurrage).toHaveTextContent(/^VAT 19\.25%$/);
    expect(demurrage.closest("td")).toHaveTextContent(/Supplier VAT\s*19,250$/);
    // "(PT)" is on no screen any more (owner, 17/12/2026).
    expect(document.body.textContent).not.toMatch(/\(PT\)|Pass-through/);
  });

  it("budgets the supplier's VAT into the total, and names it", async () => {
    renderSheet();
    await screen.findByText("CST-2026-0043");
    // 1,000,000 service + 100,000 débours net = 1,100,000 HT.
    expect(screen.getAllByText(/1,100,000/).length).toBeGreaterThan(0);
    // The supplier's 19,250 is in the planned cost; the 192,500 we sell at is not.
    expect(screen.getByText("Supplier VAT on Disbursements").parentElement?.parentElement).toHaveTextContent(/19,250/);
    expect(screen.getAllByText(/1,119,250/).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/192,500|211,750/);
    // Nothing to recover: the cash is the cost, and is not said twice.
    expect(screen.queryByText("Cash Budget")).not.toBeInTheDocument();
  });

  it("a company that charges no VAT sees its suppliers' in the cost, and nothing to recover (16642)", async () => {
    const hired = { ...DEMURRAGE, costing_line_id: "l-3", label: "Truck Hire", item_code: "#E001", is_disbursement: false };
    renderSheet({ ...SHEET, lines: [OCEAN, hired], sales_vat: { charged: false, regime: "FRANCHISE", tax_code_id: null, rate_percent: null } });
    expect((await screen.findByText("Supplier VAT in the Cost")).parentElement?.parentElement).toHaveTextContent(/19,250/);
    expect(screen.getByText("Our own costs: in the cost")).toBeInTheDocument();
    expect(screen.getAllByText(/1,119,250/).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/Recovered, not in the cost|Cash Budget|we recover/);
  });

  it("says on what the suppliers charge that VAT, and which part is in the cost", async () => {
    renderSheet();
    await screen.findByText("CST-2026-0043");
    expect(screen.getByText("Paid for the client: in the cost").closest("tr")).toHaveTextContent(/100,000\s*19,250$/);
    expect(screen.queryByText("Our own costs: recovered")).not.toBeInTheDocument();
  });

  it("locks the sheet once it is approved, and drops the edit controls", async () => {
    renderSheet({ ...SHEET, status: "APPROVED_LOCKED" });
    expect(await screen.findByText("Approved", { selector: ".status" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Suggest charges/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Save$/i })).not.toBeInTheDocument();
    // …and offers the way out instead.
    expect(
      screen.getByRole("button", { name: /Request unlock/i }),
    ).toBeInTheDocument();
  });

  it("asks for the sheet in the reader's language, and shows the shipment as it comes", async () => {
    await i18n.changeLanguage("fr");
    try {
      const facet = (role: string, label: string, value: string) => ({ role, label, value, parts: [] });
      const french = {
        ...SHEET,
        status: "APPROVED_LOCKED",
        created_at: "2026-12-23T09:00:00.000Z",
        shipment_details_source: "SNAPSHOT",
        // As the server answers a French reader (shipment_details.rules inLanguage).
        shipment_details: {
          dossier: { dossier_id: "d-1", ref: "SLAS-2026-0001", status: "OPEN" },
          field_set: null,
          facet_order: ["ORIGIN", "DESTINATION", "WEIGHT"],
          facets: {
            ORIGIN: facet("ORIGIN", "Origine", "Marseille, France"),
            DESTINATION: facet("DESTINATION", "Destination", "Douala, Cameroun"),
            WEIGHT: facet("WEIGHT", "Poids", "24 500 kg"),
          },
          route_label: "Marseille, France → Douala, Cameroun",
          groups: [],
          containers: { enabled: false, lines: [], summary: { total: 0, teu: 0, by_type: [] } },
          completeness: { total: 3, filled: 3, percent: 100, required_total: 0, required_filled: 0, missing_required: [], is_complete: true },
        },
      };
      // A sheet asked for without its language shows none of this.
      renderSheet((path: string) => (path.endsWith("?lang=fr") ? french : SHEET));
      expect(await screen.findByText("Marseille, France → Douala, Cameroun")).toBeInTheDocument();
      expect(screen.getByText("Poids")).toBeInTheDocument();
      expect(screen.getByText("24 500 kg")).toBeInTheDocument();
      // "Un chiffrage" is masculine, and it is created, not issued.
      expect(screen.getByText(/Créé le 23 déc\. 2026/)).toBeInTheDocument();
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("asks for the unlock reason in a real dialog, never a browser prompt", async () => {
    const user = userEvent.setup();
    renderSheet({ ...SHEET, status: "APPROVED_LOCKED" });
    await screen.findByText("Approved", { selector: ".status" });
    await user.click(screen.getByRole("button", { name: /Request unlock/i }));
    // A labelled field, which `window.prompt` can never be: it is drawn by the
    // browser, cannot be translated, and blocks the event loop.
    expect(
      await screen.findByLabelText(/Why does it need reopening/i),
    ).toBeInTheDocument();
  });

  it("shows what moved since the last approval, and counts the rest", async () => {
    renderSheet({
      ...SHEET,
      status: "SUBMITTED_FOR_APPROVAL",
      amendment: {
        added: [
          {
            key: "di-storage|-",
            label: "Storage",
            qty: 3,
            unit_cost: 40_000,
            is_disbursement: false,
            amount: 120_000,
            delta: 120_000,
          },
        ],
        changed: [
          {
            key: "di-dem|ct-45",
            label: "Demurrage",
            qty: 1,
            unit_cost: 780_000,
            is_disbursement: true,
            amount: 780_000,
            was_amount: 450_000,
            delta: 330_000,
          },
        ],
        removed: [],
        unchanged_count: 12,
        total: { from: 1_000_000, to: 1_450_000 },
        since_revision: 1,
        approved_at: "2026-09-02T10:00:00Z",
      },
    });
    await screen.findByText("CST-2026-0043");
    expect(
      screen.getByText(/Changed Since It Was Approved/i),
    ).toBeInTheDocument();
    // The two lines that moved, each labelled by what happened to it.
    expect(screen.getByText("Changed")).toBeInTheDocument();
    expect(screen.getByText("Added")).toBeInTheDocument();
    // The roll-up, which is the figure an approver actually decides on: what the
    // sheet was, what it became, and the movement between them. `450,000` alone
    // is ambiguous — the changed line also carries it as its old amount.
    expect(
      screen.getByText("1,000,000 XAF → 1,450,000 XAF"),
    ).toBeInTheDocument();
    expect(screen.getByText("+450,000 XAF (+45%)")).toBeInTheDocument();
    // The whole point is that it is SHORT: unchanged lines are counted.
    expect(screen.getByText(/12 lines unchanged/i)).toBeInTheDocument();
  });
});

describe("the next version of an approved costing (15872)", () => {
  const next = {
    costing_version_id: "v-1", reason: "The gate-out moved", requested_at: "2026-12-26T10:00:00Z", requested_by: "Marie Atangana", total_ttc: 1_500_000,
    currency: "XAF", total: { from: 1_119_250, to: 433_068 }, added: [], removed: [], unchanged_count: 13,
    changed: [
      {
        key: "di-dem|-", label: "Demurrage", qty: 1, unit_cost: 161_580, is_disbursement: true, amount: 161_580, was_amount: 20_000, delta: 141_580,
        was: { qty: 1, unit_cost: 20_000, amount: 20_000, supplier_vat: 3_850, is_disbursement: true },
        is: { qty: 1, unit_cost: 161_580, amount: 161_580, supplier_vat: 31_104, is_disbursement: true },
      },
    ],
    // The sheet as it would be: the demurrage dearer, storage added, the ocean freight gone.
    lines: [
      {
        ...DEMURRAGE, qty: 2, unit_cost: 161_580, upstream_vat_amount: 62_208,
        change: { kind: "CHANGED", was: { qty: 1, unit_cost: 100_000, amount: 100_000, supplier_vat: 19_250, is_disbursement: true } },
      },
      { ...DEMURRAGE, costing_line_id: null, dictionary_item_id: "di-sto", label: "Port Storage", item_code: "#D078", unit_cost: 40_000, upstream_vat_amount: 7_700, line_no: 3, change: { kind: "ADDED" } },
    ],
    dropped: ["l-1"],
    totals: { ...SHEET.totals, service_cost: 0, disbursement_total: 363_160, total_ht: 363_160, vat_total: 69_908, total_ttc: 433_068, total_cost: 363_160, upstream_vat_total: 69_908, cash_budget: 433_068, total_ttc_xaf: 433_068 },
  };
  const waiting = {
    ...SHEET, status: "APPROVED_LOCKED", next_version: next,
    approval: { approval_task_id: "t-1", decision: "approve", on_record: true, waits_for: null, may_decide: false, can_override: false },
  };

  it("says the approved sheet stays in use, why it changes and what moves", async () => {
    renderSheet(waiting);
    expect(await screen.findByText("A new version of this costing is waiting for approval")).toBeVisible();
    expect(screen.getByText(/The approved costing stays in use until it is decided\./)).toBeVisible();
    expect(screen.getByText("The gate-out moved")).toBeVisible();
    expect(screen.getByText(/Proposed by Marie Atangana/)).toBeVisible();
    expect(screen.getByText("20,000 XAF → 161,580 XAF")).toBeVisible();
    // CST-39: the one total of a costing, as the top of the sheet has it, and the supplier's VAT no amount shows.
    const box = screen.getByRole("heading", { name: "New Version" }).closest<HTMLElement>(".p-5")!;
    expect(box).toHaveTextContent(/Planned Cost1,119,250 XAF → 433,068 XAF-686,182 XAF \(-61\.31%\)/);
    expect(box).toHaveTextContent(/Supplier's VAT was 3,850.*13 lines unchanged/);
    // It is still the approved costing, and it is not reopened under the decision.
    expect(screen.getByText("Approved", { selector: ".status" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Request Unlock/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Approve" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Reject" })).toBeVisible();
  });

  it("shows the new version first: its lines, what changed on each, and its total", async () => {
    const { container } = renderSheet(waiting);
    expect(await screen.findByRole("radio", { name: "New Version" })).toBeChecked();
    const said = () => container.textContent ?? "";
    expect(screen.getByText("Port Storage")).toBeVisible();
    expect(screen.queryByText("Ocean Freight")).toBeNull();
    for (const words of ["Quantity was 1", "Unit cost was 100,000", "Supplier's VAT was 19,250"]) expect(screen.getByText(words)).toBeVisible();
    // The planned cost, and the total beside the number, are those being decided.
    expect(said()).toContain("Total 433,068 XAF");
    expect(said()).toContain("433,068 XAFPlanned Cost");
    expect(said()).not.toMatch(/Total 1,119,250|1,119,250 XAFPlanned Cost/);
  });

  it("switches to the costing in use, where a line the version takes away says so", async () => {
    const { container } = renderSheet(waiting);
    fireEvent.click(await screen.findByRole("radio", { name: "In Use Now" }));
    const gone = await screen.findByText("Removed in the new version");
    expect(gone).toBeVisible();
    expect(screen.getByText("Ocean Freight")).toBeVisible();
    expect(screen.queryByText("Port Storage")).toBeNull();
    expect(container.textContent).toContain("Total 1,119,250 XAF");
    expect(container.textContent).toContain("1,119,250 XAFPlanned Cost");
    expect(container.textContent).not.toMatch(/Total 433,068|433,068 XAFPlanned Cost/);
    fireEvent.click(screen.getByRole("radio", { name: "New Version" }));
    expect(await screen.findByText("Port Storage")).toBeVisible();
  });

  it("has no switch on a costing with no version waiting", async () => {
    renderSheet({ ...SHEET, status: "APPROVED_LOCKED" });
    expect(await screen.findByText("Ocean Freight")).toBeVisible();
    expect(screen.queryByRole("radio", { name: "In Use Now" })).toBeNull();
  });

  it("asks why before it is refused, and says the approved one stays", async () => {
    renderSheet(waiting);
    fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
    const ask = await screen.findByRole("dialog");
    expect(ask).toHaveTextContent("Reject the new version?");
    expect(ask).toHaveTextContent("The approved costing stays as it is. Whoever proposed the version reads your reason.");
    expect(within(ask).getByLabelText(/Reason/)).toBeInTheDocument();
  });

  it("keeps a refused one in the Trail, with its reason", async () => {
    renderSheet({
      ...SHEET, status: "APPROVED_LOCKED", approved_at: "2026-12-20T09:00:00Z", approved_by_name: "Awa Njoya",
      versions_rejected: [{ at: "2026-12-26T11:00:00Z", by_name: "Diane Mbarga", reason: "Wait for the shipping line." }],
    });
    const trail = (await screen.findByText("Wait for the shipping line.")).closest("dl")!;
    expect(within(trail).getAllByRole("term").map((e) => e.textContent)).toEqual(["Approved", "New Version Rejected"]);
  });
});

describe("Suggest", () => {
  const SUGGESTION = {
    file: {
      dossier_id: "d-1",
      ref: "SLAS-2026-0001",
      client_name: "Example Services",
      service_type_id: "st-1",
      service_type_key: "SEA_FREIGHT_IMPORT",
      service_name_en: "Sea Freight Import",
      rate_provider_id: "rp-msc",
      rate_provider_name: "MSC",
      containers: [
        { container_type_ref_id: "ct-45", code: "45'HC", label: "45' High Cube", qty: 1 },
      ],
    },
    tier: "ADVANCED",
    bands: [
      {
        tier: "BASIC",
        lines: [
          {
            // Already on the sheet — must be offered as present, not re-added.
            dictionary_item_id: "di-ocean",
            item_code: "#E014",
            label: "Ocean Freight",
            is_disbursement: false,
            is_billable: true,
            disbursement_vat_transparent: false,
            tax_code_id: "tc-std",
            tax_code: "TVA_STD",
            tax_rate_percent: 19.25,
            tier: "BASIC",
            sort_order: 101,
            container_type_ref_id: null,
            container_type_code: null,
            container_type_label: null,
            qty: 1,
            qty_basis: "DEFAULT",
            unit_cost: 500_000,
            currency: "XAF",
            price_source: "EXPENSE_RATE",
            price_note: null,
            expense_rate_id: "r-1",
            effective_from: "2026-07-01",
            rate_scope: "CARRIER",
          },
          {
            dictionary_item_id: "di-thc",
            item_code: "#E021",
            label: "Terminal Handling",
            is_disbursement: false,
            is_billable: true,
            disbursement_vat_transparent: false,
            tax_code_id: "tc-std",
            tax_code: "TVA_STD",
            tax_rate_percent: 19.25,
            tier: "BASIC",
            sort_order: 102,
            container_type_ref_id: "ct-45",
            container_type_code: "45'HC",
            container_type_label: "45' High Cube",
            qty: 1,
            qty_basis: "CONTAINERS",
            unit_cost: null,
            currency: null,
            price_source: "NONE",
            price_note: null,
            expense_rate_id: null,
            effective_from: null,
            rate_scope: null,
          },
        ],
      },
    ],
    counts: {
      total: 2,
      priced: 1,
      needs_price: 1,
      needs_quantity: 0,
      disbursements: 0,
    },
    defaults: {
      tax_code_id: "tc-std",
      tax_code: "TVA_STD",
      tax_rate_percent: 19.25,
      vat_regime: "REEL",
      priced_on: "2026-09-03",
    },
  };

  const open = async () => {
    const user = userEvent.setup();
    renderScreen(<CostingSheet360Page />, {
      path: `/costing/costing/${ID}`,
      pattern: "/costing/costing/:costingId",
      routes: {
        [`/costings/${ID}`]: SHEET,
        "/costings/suggest": SUGGESTION,
        ...TAX_ROUTES,
        "/users": [],
      },
    });
    await screen.findByText("CST-2026-0043");
    // Until the lines arrive the empty sheet offers the button a second time.
    await waitFor(() => expect(screen.getAllByRole("button", { name: /Suggest charges/i })).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: /Suggest charges/i }));
    return user;
  };

  it("tops up — a charge already on the sheet is not offered again", async () => {
    await open();
    // Ocean Freight is line 1 of the sheet, so Suggest reports it rather than
    // offering a second copy for somebody to import by accident.
    expect(await screen.findByText(/Already on the sheet/i)).toBeInTheDocument();
    // …and the button counts only what would actually be added.
    expect(
      await screen.findByRole("button", { name: /Import 1 line/i }),
    ).toBeInTheDocument();
  });

  it("badges a line with no rate on file rather than pricing it at zero", async () => {
    await open();
    // Zero is a price; blank is an admission, and it is what makes the
    // "needs a price" count truthful.
    expect(await screen.findByText(/Needs a price/i)).toBeInTheDocument();
    expect(
      screen.getByText(/1 line has no rate on file/i),
    ).toBeInTheDocument();
  });

  it("shows the equipment a per-container charge was priced for", async () => {
    await open();
    expect(await screen.findAllByText(/45' High Cube/)).not.toHaveLength(0);
  });
});

describe("the costing register", () => {
  const ROWS = [
    {
      costing_id: ID,
      doc_number: "CST-2026-0043",
      dossier_ref: "SLAS-2026-0001",
      client_name: "Example Services",
      service_name_en: "Sea Freight Import",
      status: "APPROVED_LOCKED",
      currency: "XAF",
      total_ttc: 1_311_750,
      created_at: "2026-09-01T09:00:00Z",
    },
  ];
  const KPIS = {
    total: 9,
    draft: 2,
    to_validate: 3,
    to_approve: 1,
    approved: 3,
    unlock_requested: 0,
    total_ttc_xaf: 42_000_000,
  };

  it("shows the row's real money — the column used to read fields that were never columns", async () => {
    renderScreen(<CostingPage />, {
      routes: { "/costings/kpis": KPIS, "/costings": ROWS, "/operations": [] },
    });
    expect((await screen.findAllByText("CST-2026-0043")).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1,311,750/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Example Services").length).toBeGreaterThan(0);
  });

  // "Make Its Costing" and "Create the costing for this file" led to the bare list (INV-52).
  it("sent here for a file that has none, New Costing opens with that file chosen", async () => {
    const user = userEvent.setup();
    renderScreen(<CostingPage />, {
      path: "/costing/costing?dossier_id=d-9",
      pattern: "/costing/costing",
      routes: { "/costings/kpis": KPIS, "/costings": ROWS, "/operations/d-9": { dossier_id: "d-9", dossier_ref: "SLI-0042" }, "/operations": [] },
    });
    const form = await screen.findByRole("dialog", { name: "New Costing" });
    expect(within(form).getByRole("button", { name: "Open Worksheet" })).toBeEnabled();
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New Costing" })).toBeNull());
  });

  it("takes its counts from the server, not from the loaded page", async () => {
    renderScreen(<CostingPage />, {
      // One row on the page; nine matching the filter. Counting rows would
      // print "1", which is what the strip used to do.
      routes: { "/costings/kpis": KPIS, "/costings": ROWS, "/operations": [] },
    });
    await screen.findAllByText("CST-2026-0043");
    // 9 matching the filter, from /costings/kpis. Counting the one loaded row
    // would print "1", which is what the strip used to do.
    await waitFor(() =>
      expect(screen.getByTitle("9")).toBeInTheDocument(),
    );
    // "Waiting for Approval" is the server's to_approve (there is no "To
    // validate" tile since the validation step was retired, E2E-02).
    expect(screen.getByTitle("Waiting for Approval")).toBeInTheDocument();
  });
});

/*
 * THE PHONE TAP (28 Sep 2026). Tapping a costing on a phone did nothing: the
 * row navigated to the route, the route hands a phone back to `?focus=` on
 * the list, and the list never read it — so the tap landed where it started.
 */
describe("on a phone, a costing opens as a full-screen sheet", () => {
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

  it("one with no number yet goes by who it is for, in the list and on its sheet", async () => {
    const user = userEvent.setup();
    const waits = { doc_number: null, status: "SUBMITTED_FOR_APPROVAL" };
    renderScreen(<CostingPage />, {
      path: "/costing/costing",
      pattern: "/costing/costing",
      routes: {
        "/costings/kpis": { total: 2 },
        "/costings/validators": [],
        "/costings": [
          { costing_id: ID, client_name: "Example Services", currency: "XAF", total_ttc: 1_311_750, ...waits },
          { costing_id: "c-asked", client_name: null, request_ref: "SQ-2026-0012", currency: "XAF", total_ttc: 1, ...waits },
        ],
        [`/costings/${ID}`]: { ...SHEET, ...waits },
        ...TAX_ROUTES,
        "/operations": [],
      },
    });
    expect((await screen.findAllByText("Draft costing for SQ-2026-0012")).length).toBeGreaterThan(0);
    await user.click(screen.getAllByText("Draft costing for Example Services")[0]);
    expect(await screen.findByRole("dialog", { name: "Draft costing for Example Services" })).toBeInTheDocument();
  });

  it("a tap opens the worksheet over the register", async () => {
    const user = userEvent.setup();
    renderScreen(<CostingPage />, {
      path: "/costing/costing",
      pattern: "/costing/costing",
      routes: {
        "/costings/kpis": { total: 1 },
        "/costings/validators": [{ user_id: "u-2", full_name: "Jean Mballa" }],
        "/costings": [
          { costing_id: ID, doc_number: "CST-2026-0043", status: "DRAFT", client_name: "Example Services", currency: "XAF", total_ttc: 1_311_750 },
        ],
        [`/costings/${ID}`]: SHEET,
        ...TAX_ROUTES,
        "/operations": [],
      },
    });
    await user.click((await screen.findAllByText("CST-2026-0043"))[0]);
    const sheet = await screen.findByRole("dialog");
    expect(sheet).toHaveTextContent("CST-2026-0043");
    // The worksheet's own content, not an empty shell.
    expect(await screen.findByText(/Ocean Freight/)).toBeInTheDocument();
  });
});

/*
 * 6. PRINT / PREVIEW NEVER SHOWS A SHEET THE PRICER IS NOT LOOKING AT. The
 *    document page renders the SAVED costing and opening it leaves the
 *    worksheet, so with edits in the buffer the preview came up without them —
 *    on a new sheet, empty — and they were gone on the way back.
 */
describe("View", () => {
  function LocationProbe() {
    const loc = useLocation();
    return <output data-testid="loc">{loc.pathname}</output>;
  }

  const renderWithPreview = () =>
    renderScreen(
      <>
        <Routes>
          <Route
            path="/costing/costing/:costingId"
            element={<CostingSheet360Page />}
          />
          <Route path="/documents/:docType/:id" element={<p>document page</p>} />
        </Routes>
        <LocationProbe />
      </>,
      {
        path: `/costing/costing/${ID}`,
        routes: {
          [`/costings/${ID}`]: SHEET,
          ...TAX_ROUTES,
          "/users": [{ user_id: "u-2", full_name: "Jean Mballa" }],
        },
      },
    );

  afterEach(() => {
    // The edit below leaves an unsaved-work rescue behind (`useFormDraft`).
    localStorage.clear();
  });

  it("opens straight away when there is nothing unsaved", async () => {
    const user = userEvent.setup();
    renderWithPreview();
    await user.click(
      await screen.findByRole("button", { name: "View" }),
    );

    expect(await screen.findByText("document page")).toBeInTheDocument();
    expect(screen.getByTestId("loc")).toHaveTextContent(
      `/documents/COSTING/${ID}`,
    );
  });

  it("saves the edits first, then opens the preview", async () => {
    const user = userEvent.setup();
    renderWithPreview();
    await user.type(await screen.findByLabelText("Remarks"), " Rechecked.");
    await user.click(screen.getByRole("button", { name: "View" }));

    expect(
      await screen.findByText("Save your changes before previewing?"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save and Preview" }));

    // Saved BEFORE leaving — the document page reads the saved costing.
    expect(await screen.findByText("Costing saved")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId("loc")).toHaveTextContent(
        `/documents/COSTING/${ID}`,
      ),
    );
  });

  it("stays on the worksheet, edits intact, on Go back", async () => {
    const user = userEvent.setup();
    renderWithPreview();
    const remarks = await screen.findByLabelText("Remarks");
    await user.type(remarks, " Rechecked.");
    await user.click(screen.getByRole("button", { name: "View" }));
    await user.click(await screen.findByRole("button", { name: "Go Back" }));

    expect(screen.getByTestId("loc")).toHaveTextContent(
      `/costing/costing/${ID}`,
    );
    expect(screen.getByLabelText("Remarks")).toHaveValue(
      "Carrier rate confirmed 25/07. Rechecked.",
    );
  });
});

/*
 * Meeting 6, F1. A costing in EUR converts at the fixed parity 655.957 (BEAC):
 * the rate is shown, badged and NOT editable — whatever an old draft stored.
 */
describe("the fixed EUR parity", () => {
  it("shows 655.957 read-only with a Fixed parity (BEAC) badge", async () => {
    renderSheet({ ...SHEET, currency: "EUR", exchange_rate_to_xaf: 656.168 });
    expect(await screen.findByText("Fixed parity (BEAC)")).toBeInTheDocument();
    expect(screen.getByText("655.957 XAF")).toBeInTheDocument();
    // No number box to type another figure into.
    expect(
      screen.queryByRole("spinbutton", { name: /Exchange rate/ }),
    ).not.toBeInTheDocument();
  });

  it("a floating currency keeps its editable rate", async () => {
    renderSheet({ ...SHEET, currency: "USD", exchange_rate_to_xaf: 612.4 });
    expect(
      await screen.findByRole("spinbutton", { name: /Exchange rate/ }),
    ).toHaveValue(612.4);
    expect(screen.queryByText(/Fixed parity/)).not.toBeInTheDocument();
  });
});
